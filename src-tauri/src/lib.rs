mod archive;
mod error_log;
mod media;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ViewerTarget {
    pub archive_path: String,
    pub password: Option<String>,
}

static VIEWER_PENDING_TARGET: OnceLock<Mutex<Option<ViewerTarget>>> = OnceLock::new();
static STARTUP_CLI_PATHS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();

fn viewer_pending_store() -> &'static Mutex<Option<ViewerTarget>> {
    VIEWER_PENDING_TARGET.get_or_init(|| Mutex::new(None))
}

fn startup_cli_store() -> &'static Mutex<Vec<String>> {
    STARTUP_CLI_PATHS.get_or_init(|| Mutex::new(Vec::new()))
}

fn clean_windows_path(p: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let raw = p.to_string_lossy();
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    p.to_path_buf()
}

fn has_archive_extension(path: &Path) -> bool {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let lower = lower.strip_suffix(".001").unwrap_or(&lower);
    [
        ".tar.zst",
        ".tar.zstd",
        ".tzst",
        ".tzstd",
        ".zst",
        ".zstd",
        ".7z",
        ".zip",
        ".tar",
        ".rar",
        ".gz",
        ".tgz",
        ".bz2",
        ".tbz2",
        ".xz",
        ".txz",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext))
}

fn is_archive_file_path(path: &Path) -> bool {
    path.is_file() && has_archive_extension(path)
}

fn collect_cli_request() -> (Vec<PathBuf>, bool) {
    let cwd = std::env::current_dir().ok();
    resolve_cli_request(std::env::args_os().skip(1).map(PathBuf::from), cwd.as_deref())
}

fn resolve_cli_request(args: impl IntoIterator<Item = PathBuf>, cwd: Option<&Path>) -> (Vec<PathBuf>, bool) {
    let mut args = args.into_iter().peekable();
    let queue = args.peek().is_some_and(|first| first == Path::new("--queue"));
    if queue {
        args.next();
    }
    (resolve_cli_paths(args, cwd), queue)
}

fn resolve_cli_paths(args: impl IntoIterator<Item = PathBuf>, cwd: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for candidate in args {
        let lossy = candidate.to_string_lossy();
        if lossy.is_empty() || lossy.starts_with('-') {
            continue;
        }
        let abs = if candidate.is_absolute() {
            candidate
        } else if let Some(base) = cwd {
            base.join(candidate)
        } else {
            candidate
        };
        let normalized = clean_windows_path(&std::fs::canonicalize(&abs).unwrap_or(abs));
        if normalized.exists() {
            out.push(normalized);
        }
    }
    out
}

const WINDOW_DARK_BG: tauri::window::Color = tauri::window::Color(30, 32, 38, 255);
#[cfg(all(not(target_os = "linux"), feature = "public-edition"))]
const SINGLE_INSTANCE_ADDR: &str = "127.0.0.1:47832";
#[cfg(all(not(target_os = "linux"), not(feature = "public-edition")))]
const SINGLE_INSTANCE_ADDR: &str = "127.0.0.1:47831";
#[cfg(any(not(target_os = "linux"), test))]
const SINGLE_INSTANCE_HEADER: &str = "OMEGACOMPRESS_SINGLE_INSTANCE_V1";
#[cfg(not(target_os = "linux"))]
const SINGLE_INSTANCE_ACK: &[u8] = b"OMEGACOMPRESS_ACCEPTED\n";

pub(crate) fn update_taskbar_progress(
    app: &tauri::AppHandle,
    window_label: &str,
    percent: Option<f64>,
) {
    if let Some(win) = app.get_webview_window(window_label) {
        let state = match percent {
            Some(pct) => tauri::window::ProgressBarState {
                status: Some(tauri::window::ProgressBarStatus::Normal),
                progress: Some(pct.clamp(0.0, 100.0) as u64),
            },
            None => tauri::window::ProgressBarState {
                status: Some(tauri::window::ProgressBarStatus::None),
                progress: None,
            },
        };
        let _ = win.set_progress_bar(state);
    }
}

pub(crate) struct TaskbarProgressGuard {
    app: tauri::AppHandle,
    window_label: &'static str,
}

impl TaskbarProgressGuard {
    pub(crate) fn new(app: &tauri::AppHandle, window_label: &'static str) -> Self {
        Self {
            app: app.clone(),
            window_label,
        }
    }
}

impl Drop for TaskbarProgressGuard {
    fn drop(&mut self) {
        update_taskbar_progress(&self.app, self.window_label, None);
    }
}

fn schedule_window_reveal_fallback(app: &tauri::AppHandle, label: &str) {
    let app_handle = app.clone();
    let target_label = label.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        if let Some(win) = app_handle.get_webview_window(&target_label) {
            if !win.is_visible().unwrap_or(true) {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }
    });
}

#[tauri::command]
fn reveal_window(window: tauri::WebviewWindow) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

#[tauri::command]
async fn force_close_main_window(app: tauri::AppHandle) {
    let _ = media::anti_inflation::cancel_media_batch(app.clone()).await;
    archive::cleanup_preview_temp_sync();
    media::anti_inflation::cleanup_media_temps_sync();
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.destroy();
    }
}

fn create_or_focus_viewer_window(app: &tauri::AppHandle) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("viewer") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        return Ok(false);
    }

    WebviewWindowBuilder::new(
        app,
        "viewer",
        WebviewUrl::App("index.html?window=viewer".into()),
    )
    .title("OmegaCompress — Visualizador de Pacotes")
    .inner_size(1020.0, 720.0)
    .min_inner_size(760.0, 500.0)
    .center()
    .visible(false)
    .background_color(WINDOW_DARK_BG)
    .build()
    .map_err(|e| format!("Falha ao abrir janela do visualizador: {e}"))?;

    schedule_window_reveal_fallback(app, "viewer");
    Ok(true)
}

#[tauri::command]
async fn open_archive_viewer_window(
    app: tauri::AppHandle,
    archive_path: Option<String>,
    password: Option<String>,
) -> Result<(), String> {
    let cleaned_path = archive_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let target = cleaned_path.as_ref().map(|path| ViewerTarget {
        archive_path: path.clone(),
        password: password.clone(),
    });

    if let Some(win) = app.get_webview_window("viewer") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        if let Some(t) = target {
            let _ = app.emit_to("viewer", "viewer-open-archive", t);
        }
        return Ok(());
    }

    if let Some(ref t) = target {
        if let Ok(mut guard) = viewer_pending_store().lock() {
            *guard = Some(t.clone());
        }
    }

    create_or_focus_viewer_window(&app)?;
    Ok(())
}

#[tauri::command]
fn take_pending_viewer_target() -> Option<ViewerTarget> {
    viewer_pending_store()
        .lock()
        .ok()
        .and_then(|mut g| g.take())
}

#[tauri::command]
fn take_startup_cli_paths() -> Vec<String> {
    startup_cli_store()
        .lock()
        .ok()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default()
}

#[tauri::command]
fn get_system_threads() -> u32 {
    std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4)
        .max(1)
}

#[tauri::command]
async fn open_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
        .title("OmegaCompress")
        .inner_size(1220.0, 820.0)
        .min_inner_size(900.0, 640.0)
        .center()
        .visible(false)
        .background_color(WINDOW_DARK_BG)
        .build()
        .map_err(|e| format!("Falha ao abrir janela principal: {e}"))?;

    schedule_window_reveal_fallback(&app, "main");
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FsEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub is_archive: bool,
    pub size: u64,
    pub modified: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FsListing {
    pub current_path: Option<String>,
    pub parent_path: Option<String>,
    pub entries: Vec<FsEntry>,
}

fn local_time_parts(st: std::time::SystemTime) -> Option<(i64, u16, u16, u16, u16, u16)> {
    let secs = st.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = (rem / 3600) as u16;
    let min = ((rem % 3600) / 60) as u16;
    let sec = (rem % 60) as u16;

    // Howard Hinnant civil-from-days algorithm (UTC)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u16;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u16;
    let y = y + if m <= 2 { 1 } else { 0 };

    #[cfg(target_os = "windows")]
    if (1601..=30827).contains(&y) {
        #[repr(C)]
        struct SystemTimeWin {
            w_year: u16,
            w_month: u16,
            w_day_of_week: u16,
            w_day: u16,
            w_hour: u16,
            w_minute: u16,
            w_second: u16,
            w_milliseconds: u16,
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn SystemTimeToTzSpecificLocalTime(
                lp_time_zone_information: *const std::ffi::c_void,
                lp_universal_time: *const SystemTimeWin,
                lp_local_time: *mut SystemTimeWin,
            ) -> i32;
        }

        let utc_st = SystemTimeWin {
            w_year: y as u16,
            w_month: m,
            w_day_of_week: 0,
            w_day: d,
            w_hour: hour,
            w_minute: min,
            w_second: sec,
            w_milliseconds: 0,
        };
        let mut local_st = SystemTimeWin {
            w_year: 0,
            w_month: 0,
            w_day_of_week: 0,
            w_day: 0,
            w_hour: 0,
            w_minute: 0,
            w_second: 0,
            w_milliseconds: 0,
        };
        // Safety: both structs are valid repr(C) SYSTEMTIME buffers and null requests current TZ.
        let ok = unsafe {
            SystemTimeToTzSpecificLocalTime(std::ptr::null(), &utc_st, &mut local_st)
        };
        if ok != 0 {
            return Some((
                local_st.w_year as i64,
                local_st.w_month,
                local_st.w_day,
                local_st.w_hour,
                local_st.w_minute,
                local_st.w_second,
            ));
        }
    }

    Some((y, m, d, hour, min, sec))
}

fn format_system_time(st: std::time::SystemTime) -> Option<String> {
    let (y, m, d, hour, min, _) = local_time_parts(st)?;
    Some(format!("{y:04}-{m:02}-{d:02} {hour:02}:{min:02}"))
}

pub(crate) fn format_system_time_seconds(st: std::time::SystemTime) -> Option<String> {
    let (y, m, d, hour, min, sec) = local_time_parts(st)?;
    Some(format!("{y:04}-{m:02}-{d:02} {hour:02}:{min:02}:{sec:02}"))
}

fn normalize_browse_input(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    #[cfg(target_os = "windows")]
    {
        if trimmed.len() == 2
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':'
        {
            return clean_windows_path(Path::new(&format!("{trimmed}\\")));
        }
    }
    clean_windows_path(Path::new(trimmed))
}

pub fn list_fs_directory_sync(path: Option<String>) -> Result<FsListing, String> {
    let requested = path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let Some(raw_dir) = requested else {
        let mut entries = Vec::new();
        #[cfg(target_os = "windows")]
        {
            if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
                for (sub, label) in [
                    ("Desktop", "Área de Trabalho"),
                    ("Downloads", "Downloads"),
                    ("Documents", "Documentos"),
                ] {
                    let candidate = home.join(sub);
                    if candidate.is_dir() {
                        let modified = std::fs::metadata(&candidate)
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(format_system_time);
                        entries.push(FsEntry {
                            path: candidate.to_string_lossy().into_owned(),
                            name: label.to_string(),
                            is_dir: true,
                            is_archive: false,
                            size: 0,
                            modified,
                        });
                    }
                }
            }
            for letter in b'A'..=b'Z' {
                let drive = format!("{}:\\", letter as char);
                if Path::new(&drive).exists() {
                    entries.push(FsEntry {
                        path: drive,
                        name: format!("Disco Local ({}:)", letter as char),
                        is_dir: true,
                        is_archive: false,
                        size: 0,
                        modified: None,
                    });
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            entries.push(FsEntry {
                path: "/".to_string(),
                name: "Sistema de Arquivos (/)".to_string(),
                is_dir: true,
                is_archive: false,
                size: 0,
                modified: None,
            });
            if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
                if home.is_dir() {
                    entries.push(FsEntry {
                        path: home.to_string_lossy().into_owned(),
                        name: "Pasta Pessoal".to_string(),
                        is_dir: true,
                        is_archive: false,
                        size: 0,
                        modified: None,
                    });
                }
            }
        }

        return Ok(FsListing {
            current_path: None,
            parent_path: None,
            entries,
        });
    };

    let dir = normalize_browse_input(&raw_dir);
    let canonical_dir = clean_windows_path(&std::fs::canonicalize(&dir).unwrap_or(dir));
    if !canonical_dir.is_dir() {
        return Err(format!(
            "Diretório não encontrado: {}",
            canonical_dir.display()
        ));
    }

    let parent_path = match canonical_dir.parent() {
        Some(p) if !p.as_os_str().is_empty() && p != canonical_dir => {
            Some(clean_windows_path(p).to_string_lossy().into_owned())
        }
        _ => Some(String::new()),
    };

    let rd = std::fs::read_dir(&canonical_dir)
        .map_err(|e| format!("Não foi possível abrir {}: {e}", canonical_dir.display()))?;

    let mut entries = Vec::new();
    for entry in rd.flatten() {
        let entry_path = clean_windows_path(&entry.path());
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.is_empty()
            || name.eq_ignore_ascii_case("desktop.ini")
            || name.eq_ignore_ascii_case("thumbs.db")
        {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&entry_path)
            .or_else(|_| std::fs::symlink_metadata(&entry_path))
        else {
            continue;
        };
        let is_dir = meta.is_dir();
        let is_archive = !is_dir && has_archive_extension(&entry_path);
        let size = if is_dir { 0 } else { meta.len() };
        let modified = meta.modified().ok().and_then(format_system_time);

        entries.push(FsEntry {
            path: entry_path.to_string_lossy().into_owned(),
            name,
            is_dir,
            is_archive,
            size,
            modified,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(FsListing {
        current_path: Some(canonical_dir.to_string_lossy().into_owned()),
        parent_path,
        entries,
    })
}

#[tauri::command]
async fn list_fs_directory(path: Option<String>) -> Result<FsListing, String> {
    tokio::task::spawn_blocking(move || list_fs_directory_sync(path))
        .await
        .map_err(|e| format!("Falha ao listar diretório: {e}"))?
}

#[tauri::command]
fn get_default_browse_dir() -> String {
    #[cfg(target_os = "windows")]
    {
        if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            let desktop = home.join("Desktop");
            if desktop.is_dir() {
                return desktop.to_string_lossy().into_owned();
            }
            if home.is_dir() {
                return home.to_string_lossy().into_owned();
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            if home.is_dir() {
                return home.to_string_lossy().into_owned();
            }
        }
    }
    std::env::current_dir()
        .map(|p| clean_windows_path(&p).to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[tauri::command]
fn open_file_with_os(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path.as_str(), None::<&str>)
        .map_err(|e| format!("Falha ao abrir arquivo no sistema: {e}"))
}

#[tauri::command]
async fn send_paths_to_compressor(app: tauri::AppHandle, paths: Vec<String>) -> Result<(), String> {
    let cleaned: Vec<String> = paths
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if cleaned.is_empty() {
        return Ok(());
    }

    if app.get_webview_window("main").is_some() {
        open_main_window(app.clone()).await?;
        let _ = app.emit_to("main", "main-add-paths", cleaned);
    } else {
        if let Ok(mut guard) = startup_cli_store().lock() {
            guard.extend(cleaned);
        }
        open_main_window(app).await?;
    }
    Ok(())
}

#[derive(Debug, serde::Serialize)]
pub struct CollectedInput {
    pub path: String,
    pub relative_path: String,
    pub size_bytes: u64,
    pub modified_at_ms: Option<i64>,
    pub archive_sample_ratio: Option<f64>,
    pub known_document: bool,
}

// Bound disk reads and compression work when importing a directory.
fn archive_sample_ratio(path: &Path, len: u64) -> Option<f64> {
    use std::io::{Read, Seek, SeekFrom, Write};
    if len < 1024 || media::probe::classify_by_extension(path.to_str()?) != media::probe::Category::Other {
        return None;
    }
    let mut file = std::fs::File::open(path).ok()?;
    let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
    let count = len.min(32768) as usize;
    if count as u64 == len {
        let mut buf = vec![0; count];
        file.read_exact(&mut buf).ok()?;
        encoder.write_all(&buf).ok()?;
    } else {
        let mut block = [0;4096];
        for i in 0..8 {
            file.seek(SeekFrom::Start((len - 4096) / 7 * i)).ok()?;
            file.read_exact(&mut block).ok()?;
            encoder.write_all(&block).ok()?;
        }
    }
    Some(encoder.finish().ok()?.len() as f64 / count as f64)
}

fn modified_at_ms(metadata: &std::fs::Metadata) -> Option<i64> {
    let modified = metadata.modified().ok()?;
    match modified.duration_since(std::time::UNIX_EPOCH) {
        Ok(elapsed) => i64::try_from(elapsed.as_millis()).ok(),
        Err(error) => i64::try_from(error.duration().as_millis()).ok().map(|ms| -ms),
    }
}

#[derive(Default, serde::Serialize)]
struct InputCollection {
    files: Vec<CollectedInput>,
    skipped: Vec<SkippedInput>,
}

#[derive(serde::Serialize)]
struct SkippedInput {
    path: String,
    reason: String,
}

impl InputCollection {
    fn skip(&mut self, path: &Path, reason: impl ToString) {
        self.skipped.push(SkippedInput {
            path: path.to_string_lossy().into_owned(),
            reason: reason.to_string(),
        });
    }
}

fn collect_recursive(
    root_label: &str,
    base_dir: &Path,
    dir: &Path,
    out: &mut InputCollection,
) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) => return out.skip(dir, err),
    };
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                out.skip(dir, err);
                continue;
            }
        };
        let path = entry.path();
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(err) => {
                out.skip(&path, err);
                continue;
            }
        };
        let file_type = metadata.file_type();
        if file_type.is_symlink() {
            out.skip(&path, "symbolic_link");
            continue;
        }
        if file_type.is_dir() {
            collect_recursive(root_label, base_dir, &path, out);
        } else if file_type.is_file() {
            let rel = path
                .strip_prefix(base_dir)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let relative_path = if root_label.is_empty() {
                rel
            } else {
                format!("{root_label}/{rel}")
            };
            out.files.push(CollectedInput {
                path: path.to_string_lossy().into_owned(),
                relative_path,
                size_bytes: metadata.len(),
                modified_at_ms: modified_at_ms(&metadata),
                archive_sample_ratio: archive_sample_ratio(&path, metadata.len()),
                known_document: media::probe::is_known_document_or_text_extension(&path.to_string_lossy()),
            });
        } else {
            out.skip(&path, "unsupported_type");
        }
    }
}

#[tauri::command]
async fn collect_input_files(paths: Vec<String>) -> Result<InputCollection, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = InputCollection::default();
        for raw in paths {
            let p = PathBuf::from(&raw);
            let meta = match std::fs::symlink_metadata(&p) {
                Ok(meta) => meta,
                Err(err) => {
                    out.skip(&p, err);
                    continue;
                }
            };
            if meta.is_file() {
                let rel = p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| raw.clone());
                out.files.push(CollectedInput {
                    known_document: media::probe::is_known_document_or_text_extension(&raw),
                    path: raw,
                    relative_path: rel,
                    size_bytes: meta.len(),
                    modified_at_ms: modified_at_ms(&meta),
                    archive_sample_ratio: archive_sample_ratio(&p, meta.len()),
                });
            } else if meta.is_dir() {
                let root_label = p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                collect_recursive(&root_label, &p, &p, &mut out);
            } else {
                let reason = if meta.file_type().is_symlink() { "symbolic_link" } else { "unsupported_type" };
                out.skip(&p, reason);
            }
        }
        out.files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        Ok(out)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
fn open_folder_in_explorer(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let dir: PathBuf = if p.is_file() || (!p.exists() && p.extension().is_some()) {
        p.parent().map(|parent| parent.to_path_buf()).unwrap_or(p)
    } else {
        p
    };

    if !dir.is_dir() {
        return Err(format!("Pasta não encontrada: {}", dir.display()));
    }

    #[cfg(target_os = "windows")]
    {
        let raw = dir.to_string_lossy().replace('/', "\\");
        let win_dir = raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string();
        std::process::Command::new("explorer.exe")
            .arg(&win_dir)
            .spawn()
            .map_err(|e| format!("Falha ao abrir pasta no Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Falha ao abrir pasta: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        let (program, action) = if Path::new("/.flatpak-info").is_file() {
            ("gio", Some("open"))
        } else {
            ("xdg-open", None)
        };
        std::process::Command::new(program)
            .args(action)
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Falha ao abrir pasta: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    Err("Plataforma não suportada para abrir pastas.".to_string())
}

#[tauri::command]
fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("URL inválida: apenas http:// ou https:// são permitidos.".to_string());
    }

    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|e| format!("Falha ao abrir URL: {e}"))
}

#[cfg(not(target_os = "linux"))]
enum SingleInstanceRole {
    Primary(std::net::TcpListener),
    ForwardedToPrimary,
    FallbackWithoutLock,
}

#[cfg(not(target_os = "linux"))]
fn acquire_single_instance() -> SingleInstanceRole {
    match std::net::TcpListener::bind(SINGLE_INSTANCE_ADDR) {
        Ok(listener) => SingleInstanceRole::Primary(listener),
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {
            if let Ok(addr) = SINGLE_INSTANCE_ADDR.parse::<std::net::SocketAddr>() {
                if let Ok(mut stream) = std::net::TcpStream::connect_timeout(
                    &addr,
                    std::time::Duration::from_millis(500),
                ) {
                    use std::io::{Read, Write};
                    let _ = stream
                        .set_write_timeout(Some(std::time::Duration::from_millis(500)));
                    let mut payload = String::from(SINGLE_INSTANCE_HEADER);
                    payload.push('\n');
                    let (paths, queue) = collect_cli_request();
                    if queue {
                        payload.push_str("--queue\n");
                    }
                    for path in paths {
                        payload.push_str(&path.to_string_lossy());
                        payload.push('\n');
                    }
                    let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(1000)));
                    let mut ack = [0; SINGLE_INSTANCE_ACK.len()];
                    if stream.write_all(payload.as_bytes()).is_ok()
                        && stream.shutdown(std::net::Shutdown::Write).is_ok()
                        && stream.read_exact(&mut ack).is_ok()
                        && ack == SINGLE_INSTANCE_ACK
                    {
                        return SingleInstanceRole::ForwardedToPrimary;
                    }
                }
            }
            SingleInstanceRole::FallbackWithoutLock
        }
        Err(_) => SingleInstanceRole::FallbackWithoutLock,
    }
}

#[cfg(any(not(target_os = "linux"), test))]
fn parse_single_instance_payload(raw: &str) -> Option<(Vec<PathBuf>, bool)> {
    let mut lines = raw.lines();
    let header = lines.next()?.trim_end_matches('\r');
    if header != SINGLE_INSTANCE_HEADER {
        return None;
    }
    let mut lines = lines.peekable();
    let queue = lines.next_if_eq(&"--queue").is_some();
    let paths = lines
        .map(|line| line.trim_end_matches('\r').trim())
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .collect();
    Some((paths, queue))
}

async fn handle_single_instance_paths(app: tauri::AppHandle, paths: Vec<PathBuf>, queue: bool) {
    if !queue && !paths.is_empty() && paths.iter().all(|p| is_archive_file_path(p)) {
        let archive_path = paths[0].to_string_lossy().into_owned();
        let _ = open_archive_viewer_window(app, Some(archive_path), None).await;
        return;
    }

    if !paths.is_empty() {
        let string_paths: Vec<String> = paths
            .into_iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let _ = send_paths_to_compressor(app, string_paths).await;
        return;
    }

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    } else if let Some(win) = app.get_webview_window("viewer") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    } else {
        let _ = open_main_window(app).await;
    }
}

#[cfg(not(target_os = "linux"))]
fn run_single_instance_listener(listener: std::net::TcpListener, app: tauri::AppHandle) {
    use std::io::{Read, Write};
    for stream_res in listener.incoming() {
        let Ok(mut stream) = stream_res else {
            continue;
        };
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(1000)));
        let mut buf = String::new();
        if (&mut stream).take(1_048_577).read_to_string(&mut buf).is_err() || buf.len() > 1_048_576 {
            continue;
        }
        let Some((paths, queue)) = parse_single_instance_payload(&buf) else {
            continue;
        };
        let _ = stream.set_write_timeout(Some(std::time::Duration::from_millis(500)));
        if stream.write_all(SINGLE_INSTANCE_ACK).is_err() {
            continue;
        }
        let app_c = app.clone();
        tauri::async_runtime::spawn(async move {
            handle_single_instance_paths(app_c, paths, queue).await;
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(target_os = "linux"))]
    let listener = match acquire_single_instance() {
        SingleInstanceRole::Primary(l) => Some(l),
        SingleInstanceRole::ForwardedToPrimary => return,
        SingleInstanceRole::FallbackWithoutLock => None,
    };

    let builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let (paths, queue) = resolve_cli_request(
            args.into_iter().skip(1).map(PathBuf::from),
            Some(Path::new(&cwd)),
        );
        let app = app.clone();
        tauri::async_runtime::spawn(handle_single_instance_paths(app, paths, queue));
    }));

    let app = builder
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            error_log::init_error_log(app.handle());
            #[cfg(not(target_os = "linux"))]
            if let Some(l) = listener {
                let app_handle = app.handle().clone();
                std::thread::spawn(move || {
                    run_single_instance_listener(l, app_handle);
                });
            }

            let (cli_paths, queue) = collect_cli_request();
            if !cli_paths.is_empty() {
                if !queue && cli_paths.iter().all(|p| is_archive_file_path(p)) {
                    let archive_path = cli_paths[0].to_string_lossy().into_owned();
                    if let Ok(mut guard) = viewer_pending_store().lock() {
                        *guard = Some(ViewerTarget {
                            archive_path,
                            password: None,
                        });
                    }
                    let _ = create_or_focus_viewer_window(app.handle());
                    if let Some(main_win) = app.get_webview_window("main") {
                        let _ = main_win.close();
                    }
                } else if let Ok(mut guard) = startup_cli_store().lock() {
                    *guard = cli_paths
                        .into_iter()
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    schedule_window_reveal_fallback(app.handle(), "main");
                }
            } else {
                schedule_window_reveal_fallback(app.handle(), "main");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            collect_input_files,
            open_folder_in_explorer,
            open_external_url,
            open_archive_viewer_window,
            take_pending_viewer_target,
            take_startup_cli_paths,
            get_system_threads,
            open_main_window,
            reveal_window,
            force_close_main_window,
            list_fs_directory,
            get_default_browse_dir,
            open_file_with_os,
            send_paths_to_compressor,
            media::probe::probe_file,
            media::probe::cancel_file_probe,
            media::probe::verify_output_metadata,
            media::probe::get_media_thumbnail,
            media::gpu::detect_gpu,
            media::estimate::estimate_batch,
            media::estimate::sample_estimate_batch,
            media::estimate::sample_estimate_single,
            media::estimate::cancel_sample_estimate,
            media::anti_inflation::optimize_media_batch,
            media::anti_inflation::cancel_media_batch,
            media::anti_inflation::cleanup_media_temps,
            archive::destination::finalize_batch_output,
            archive::progressive_zip::get_progressive_zip,
            archive::progressive_zip::begin_progressive_zip,
            archive::progressive_zip::resume_progressive_zip,
            archive::progressive_zip::append_progressive_zip,
            archive::progressive_zip::finish_progressive_zip,
            archive::destination::permanently_delete_recoverable_originals,
            archive::destination::snapshot_batch_sources,
            archive::destination::preview_archive_name,
            archive::pack::sample_archive_estimate,
            archive::browser::inspect_archive,
            archive::browser::extract_archive,
            archive::browser::cancel_archive_extraction,
            archive::browser::preview_archive_entry,
            archive::browser::cleanup_preview_temp,
            error_log::get_error_log,
            error_log::clear_error_log,
            error_log::open_error_log_folder,
            error_log::append_frontend_error_log
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            archive::cleanup_preview_temp_sync();
            media::anti_inflation::cleanup_media_temps_sync();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn import_reports_missing_paths_and_keeps_readable_files() {
        let dir = tempfile::tempdir().unwrap();
        let present = dir.path().join("readable.txt");
        let missing = dir.path().join("missing.txt");
        std::fs::write(&present, b"sample").unwrap();
        let result = collect_input_files(vec![
            missing.to_string_lossy().into_owned(),
            dir.path().to_string_lossy().into_owned(),
        ]).await.unwrap();
        assert_eq!(result.files.len(), 1);
        assert_eq!(Path::new(&result.files[0].path), present);
        assert!(result.files[0].known_document);
        let modified = result.files[0].modified_at_ms.expect("folder import includes the modification time");
        let direct = collect_input_files(vec![present.to_string_lossy().into_owned()]).await.unwrap();
        assert_eq!(direct.files[0].modified_at_ms, Some(modified));
        assert!(direct.files[0].known_document);
        assert_eq!(result.skipped.len(), 1);
        assert_eq!(Path::new(&result.skipped[0].path), missing);
        assert!(!result.skipped[0].reason.is_empty());
    }

    #[test]
    fn recognizes_supported_archive_extensions_case_insensitively() {
        for sample in [
            "C:\\Dados\\pacote.ZIP",
            "C:\\Dados\\backup.7z",
            "C:\\Dados\\bundle.tar.zst",
            "C:\\Dados\\bundle.zstd",
            "C:\\Dados\\arquivo.rar",
            "C:\\Dados\\logs.tar.xz",
        ] {
            assert!(
                has_archive_extension(Path::new(sample)),
                "Expected archive extension match for {sample}"
            );
        }

        for non_archive in ["C:\\Dados\\video.mp4", "C:\\Dados\\foto.png", "C:\\Dados\\pasta"] {
            assert!(
                !has_archive_extension(Path::new(non_archive)),
                "Did not expect archive match for {non_archive}"
            );
        }
    }

    #[test]
    fn lists_pc_directory_with_dirs_first_and_archive_flags() {
        let dir = tempfile::TempDir::new().unwrap();
        let sub = dir.path().join("pasta_b");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(dir.path().join("arquivo_c.zip"), b"zip").unwrap();
        std::fs::write(dir.path().join("nota_a.txt"), b"txt").unwrap();

        let listing =
            list_fs_directory_sync(Some(dir.path().to_string_lossy().into_owned())).unwrap();
        assert!(listing.current_path.is_some());
        assert!(listing.parent_path.is_some());
        assert_eq!(listing.entries.len(), 3);

        // Directories sorted first, then case-insensitive alphabetical files
        assert_eq!(listing.entries[0].name, "pasta_b");
        assert!(listing.entries[0].is_dir);
        assert!(!listing.entries[0].is_archive);

        assert_eq!(listing.entries[1].name, "arquivo_c.zip");
        assert!(!listing.entries[1].is_dir);
        assert!(listing.entries[1].is_archive);
        assert_eq!(listing.entries[1].size, 3);

        assert_eq!(listing.entries[2].name, "nota_a.txt");
        assert!(!listing.entries[2].is_dir);
        assert!(!listing.entries[2].is_archive);
    }

    #[test]
    fn parses_single_instance_header_and_existing_paths() {
        let dir = tempfile::TempDir::new().unwrap();
        let file_a = dir.path().join("teste.zip");
        std::fs::write(&file_a, b"pk").unwrap();
        let missing = dir.path().join("inexistente.txt");

        let payload = format!(
            "{SINGLE_INSTANCE_HEADER}\n{}\n{}\n\n",
            file_a.display(),
            missing.display()
        );
        let (parsed, queue) = parse_single_instance_payload(&payload).unwrap();
        assert!(!queue);
        assert_eq!(parsed, vec![file_a]);

        assert!(parse_single_instance_payload("WRONG_HEADER\nC:\\foo\n").is_none());
        assert_eq!(
            parse_single_instance_payload(&format!("{SINGLE_INSTANCE_HEADER}\n")),
            Some((Vec::new(), false))
        );
    }

    #[test]
    fn formats_system_time_in_expected_shape() {
        let formatted = format_system_time(std::time::SystemTime::now()).unwrap();
        assert_eq!(formatted.len(), 16);
        assert_eq!(&formatted[4..5], "-");
        assert_eq!(&formatted[7..8], "-");
        assert_eq!(&formatted[10..11], " ");
        assert_eq!(&formatted[13..14], ":");
    }
}
