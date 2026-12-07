use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tauri_plugin_opener::OpenerExt;
use tempfile::{NamedTempFile, TempDir, TempPath};

use crate::archive::destination::unique_extract_dir;
use crate::archive::pack::{parse_7z_progress_percent, ArchiveProgress};
use crate::archive::{configure_no_window, resolve_7z_binary, ArchiveError};

static PREVIEW_TEMP_DIRS: OnceLock<Mutex<Vec<TempDir>>> = OnceLock::new();
static TAR_CACHE: Mutex<Option<CachedTar>> = Mutex::new(None);
static ACTIVE_EXTRACTION: Mutex<Option<(u64, Arc<ExtractionJob>)>> = Mutex::new(None);

#[derive(Default)]
struct ExtractionJob(AtomicU8);

impl ExtractionJob {
    const CANCELLED: u8 = 1;
    const PUBLISHING: u8 = 2;

    fn check(&self) -> Result<(), ArchiveError> {
        if self.0.load(Ordering::Acquire) == Self::CANCELLED {
            return Err(ArchiveError::Cancelled);
        }
        Ok(())
    }

    fn begin_publish(&self) -> Result<(), ArchiveError> {
        self.0.compare_exchange(0, Self::PUBLISHING, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| ())
            .map_err(|_| ArchiveError::Cancelled)
    }
}

#[tauri::command]
pub fn cancel_archive_extraction(request_id: u64) -> bool {
    let active = ACTIVE_EXTRACTION.lock().unwrap_or_else(|err| err.into_inner());
    active.as_ref().is_some_and(|(id, job)| {
        *id == request_id && job.0.compare_exchange(
            0, ExtractionJob::CANCELLED, Ordering::AcqRel, Ordering::Acquire,
        ).is_ok()
    })
}

struct ActiveExtractionGuard;

impl Drop for ActiveExtractionGuard {
    fn drop(&mut self) {
        *ACTIVE_EXTRACTION.lock().unwrap_or_else(|err| err.into_inner()) = None;
    }
}

fn run_7z(
    cmd: &mut Command,
    password: Option<&str>,
    job: &ExtractionJob,
    mut on_stdout: impl FnMut(&[u8]),
) -> Result<(ExitStatus, String), ArchiveError> {
    job.check()?;
    cmd.stdin(if password.is_some() { Stdio::piped() } else { Stdio::null() });
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn()
        .map_err(|err| ArchiveError::Execution(format!("failed to spawn 7z: {err}")))?;
    if let (Some(secret), Some(mut stdin)) = (password, child.stdin.take()) {
        if let Err(err) = writeln!(stdin, "{secret}") {
            let _ = child.kill();
            let _ = child.wait();
            return Err(err.into());
        }
    }

    let mut stdout = child.stdout.take().expect("piped stdout");
    let mut stderr = child.stderr.take().expect("piped stderr");
    std::thread::scope(|scope| {
        let (sender, receiver) = sync_channel(8);
        let reader = scope.spawn(move || {
            let mut buf = [0_u8; 8192];
            loop {
                match stdout.read(&mut buf)? {
                    0 => return Ok::<_, std::io::Error>(()),
                    n => if sender.send(buf[..n].to_vec()).is_err() { return Ok(()); },
                }
            }
        });
        let errors = scope.spawn(move || {
            let mut bytes = Vec::new();
            stderr.read_to_end(&mut bytes).map(|_| bytes)
        });
        let result = (|| -> Result<ExitStatus, ArchiveError> {
            loop {
                job.check()?;
                match receiver.recv_timeout(Duration::from_millis(50)) {
                    Ok(chunk) => on_stdout(&chunk),
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
            reader.join().map_err(|_| ArchiveError::Execution("7z stdout reader failed".into()))??;
            loop {
                job.check()?;
                if let Some(status) = child.try_wait()? { return Ok(status); }
                std::thread::sleep(Duration::from_millis(25));
            }
        })();
        if result.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        drop(receiver);
        let errors = errors.join().map_err(|_| ArchiveError::Execution("7z stderr reader failed".into()))?;
        Ok((result?, String::from_utf8_lossy(&errors?).into_owned()))
    })
}

struct CachedTar {
    archive: PathBuf,
    length: u64,
    modified: std::time::SystemTime,
    data: Arc<(TempDir, PathBuf)>,
}

fn cached_tar(bin: &Path, archive: &Path, job: &ExtractionJob) -> Result<Arc<(TempDir, PathBuf)>, ArchiveError> {
    if archive.extension().is_some_and(|ext| ext == "001") {
        // The cache keys one file. Any member of this volume set could change.
        return Ok(Arc::new(decompress_zst_to_temp_tar(bin, archive, job)?));
    }
    const MAX_CACHED_TAR_BYTES: u64 = 4 * 1024 * 1024 * 1024;
    let path = archive.canonicalize()?;
    let metadata = std::fs::metadata(&path)?;
    let modified = metadata.modified()?;
    let mut cache = TAR_CACHE.lock().map_err(|_| ArchiveError::Execution("TAR cache unavailable".into()))?;
    if let Some(entry) = cache.as_ref().filter(|entry|
        entry.archive == path && entry.length == metadata.len() && entry.modified == modified
    ) {
        return Ok(Arc::clone(&entry.data));
    }
    *cache = None;
    let data = Arc::new(decompress_zst_to_temp_tar(bin, &path, job)?);
    let current = std::fs::metadata(&path)?;
    if current.len() != metadata.len() || current.modified()? != modified {
        return Err(ArchiveError::InvalidInput("Archive changed while reading".into()));
    }
    if std::fs::metadata(&data.1)?.len() <= MAX_CACHED_TAR_BYTES {
        *cache = Some(CachedTar { archive: path, length: metadata.len(), modified, data: Arc::clone(&data) });
    }
    Ok(data)
}

fn preview_store() -> &'static Mutex<Vec<TempDir>> {
    PREVIEW_TEMP_DIRS.get_or_init(|| Mutex::new(Vec::new()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    /// `None` when `Packed Size =` is empty (solid `.7z` blocks); UI renders `—`.
    pub packed_size: Option<u64>,
    pub modified: Option<String>,
    pub encrypted: bool,
    pub method: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveListing {
    pub archive_path: String,
    pub entries: Vec<ArchiveEntry>,
    pub requires_password: bool,
    pub is_solid: bool,
    pub format: Option<String>,
}

fn normalize_archive_path(raw: &str) -> String {
    raw.trim().replace('\\', "/")
}

fn entry_name_from_path(normalized_path: &str) -> String {
    let trimmed = normalized_path.trim_end_matches('/');
    trimmed
        .rsplit('/')
        .next()
        .unwrap_or(trimmed)
        .to_string()
}

/// Pure parser for `7z l -slt -sccUTF-8 -y <archive>` output.
pub fn parse_7z_slt(archive_path: &str, stdout: &str) -> ArchiveListing {
    let mut format: Option<String> = None;
    let mut header_solid = false;
    let mut entries = Vec::new();

    let mut in_entries = false;

    // Current entry fields
    let mut cur_path: Option<String> = None;
    let mut cur_is_dir = false;
    let mut cur_size: u64 = 0;
    let mut cur_packed: Option<u64> = None;
    let mut cur_modified: Option<String> = None;
    let mut cur_encrypted = false;
    let mut cur_method: Option<String> = None;

    let flush_entry = |entries: &mut Vec<ArchiveEntry>,
                       cur_path: &mut Option<String>,
                       cur_is_dir: &mut bool,
                       cur_size: &mut u64,
                       cur_packed: &mut Option<u64>,
                       cur_modified: &mut Option<String>,
                       cur_encrypted: &mut bool,
                       cur_method: &mut Option<String>| {
        if let Some(raw_path) = cur_path.take() {
            let norm = normalize_archive_path(&raw_path);
            if !norm.is_empty() {
                let name = entry_name_from_path(&norm);
                entries.push(ArchiveEntry {
                    path: norm,
                    name,
                    is_dir: *cur_is_dir,
                    size: *cur_size,
                    packed_size: *cur_packed,
                    modified: cur_modified.take(),
                    encrypted: *cur_encrypted,
                    method: cur_method.take(),
                });
            }
        }
        *cur_is_dir = false;
        *cur_size = 0;
        *cur_packed = None;
        *cur_modified = None;
        *cur_encrypted = false;
        *cur_method = None;
    };

    for raw_line in stdout.lines() {
        let line = raw_line.trim_end_matches('\r');

        if !in_entries {
            if line.starts_with("----------") {
                in_entries = true;
                continue;
            }
            if let Some((k, v)) = line.split_once(" = ") {
                match k.trim() {
                    "Type" => {
                        let val = v.trim();
                        if !val.is_empty() {
                            format = Some(val.to_string());
                        }
                    }
                    "Solid" => {
                        header_solid = v.trim() == "+";
                    }
                    _ => {}
                }
            }
            continue;
        }

        if line.trim().is_empty() {
            flush_entry(
                &mut entries,
                &mut cur_path,
                &mut cur_is_dir,
                &mut cur_size,
                &mut cur_packed,
                &mut cur_modified,
                &mut cur_encrypted,
                &mut cur_method,
            );
            continue;
        }

        let (k, v) = if let Some((k, v)) = line.split_once(" = ") {
            (k.trim(), v.trim())
        } else if let Some(k) = line.strip_suffix(" =") {
            (k.trim(), "")
        } else {
            continue;
        };

        match k {
            "Path" => cur_path = Some(v.to_string()),
            "Folder" => {
                if v == "+" {
                    cur_is_dir = true;
                }
            }
            "Attributes" => {
                if v.starts_with('D') {
                    cur_is_dir = true;
                }
            }
            "Size" => {
                if let Ok(n) = v.parse::<u64>() {
                    cur_size = n;
                }
            }
            "Packed Size" => {
                cur_packed = if v.is_empty() {
                    None
                } else {
                    v.parse::<u64>().ok()
                };
            }
            "Modified" => {
                if !v.is_empty() {
                    cur_modified = Some(v.to_string());
                }
            }
            "Encrypted" => {
                cur_encrypted = v == "+";
            }
            "Method" => {
                if !v.is_empty() {
                    cur_method = Some(v.to_string());
                }
            }
            _ => {}
        }
    }

    flush_entry(
        &mut entries,
        &mut cur_path,
        &mut cur_is_dir,
        &mut cur_size,
        &mut cur_packed,
        &mut cur_modified,
        &mut cur_encrypted,
        &mut cur_method,
    );

    let is_solid = header_solid || entries.iter().any(|e| !e.is_dir && e.packed_size.is_none());

    ArchiveListing {
        archive_path: archive_path.to_string(),
        entries,
        requires_password: false,
        is_solid,
        format,
    }
}

fn is_password_failure(combined_output: &str) -> bool {
    let lower = combined_output.to_ascii_lowercase();
    lower.contains("enter password")
        || lower.contains("wrong password")
        || lower.contains("cannot open encrypted archive")
        || lower.contains("data error in encrypted file")
        || lower.contains("break signaled")
}

fn logical_archive_name(path: &Path) -> &str {
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default();
    name.strip_suffix(".001").unwrap_or(name)
}

fn is_tar_zst(path: &Path) -> bool {
    let lower = logical_archive_name(path).to_ascii_lowercase();
    lower.ends_with(".tar.zst")
        || lower.ends_with(".tar.zstd")
        || lower.ends_with(".tzst")
        || lower.ends_with(".tzstd")
}

fn is_plain_zst(path: &Path) -> bool {
    let lower = logical_archive_name(path).to_ascii_lowercase();
    (lower.ends_with(".zst") || lower.ends_with(".zstd")) && !is_tar_zst(path)
}

fn strip_zst_suffix(filename: &str) -> String {
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".zstd") && filename.len() > 5 {
        filename[..filename.len() - 5].to_string()
    } else if lower.ends_with(".zst") && filename.len() > 4 {
        filename[..filename.len() - 4].to_string()
    } else {
        filename.to_string()
    }
}

fn parse_zst_uncompressed_size(stdout: &str) -> u64 {
    for raw_line in stdout.lines() {
        let line = raw_line.trim();
        if let Some(val) = line.strip_prefix("Size = ") {
            if let Ok(n) = val.trim().parse::<u64>() {
                return n;
            }
        }
    }
    0
}

fn decompress_zst_to_temp_tar(
    bin: &Path,
    archive_path: &Path,
    job: &ExtractionJob,
) -> Result<(TempDir, PathBuf), ArchiveError> {
    let tmp_dir = TempDir::new()?;
    let mut cmd = Command::new(bin);
    configure_no_window(&mut cmd);
    cmd.args(["x", "-y", "-sccUTF-8"])
        .arg(format!("-o{}", tmp_dir.path().to_string_lossy()))
        .arg(archive_path);
    let mut stdout = Vec::new();
    let (status, stderr) = run_7z(&mut cmd, None, job, |chunk| stdout.extend_from_slice(chunk))?;
    if !status.success() {
        return Err(ArchiveError::SevenZipFailed {
            code: status.code(),
            message: format!("{}\n{stderr}", String::from_utf8_lossy(&stdout)).trim().to_string(),
        });
    }

    let mut extracted_files = Vec::new();
    for entry in std::fs::read_dir(tmp_dir.path())? {
        let p = entry?.path();
        if p.is_file() {
            extracted_files.push(p);
        }
    }

    let tar_path = extracted_files
        .iter()
        .find(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("tar"))
        })
        .cloned()
        .or_else(|| extracted_files.into_iter().next())
        .ok_or_else(|| ArchiveError::SevenZipFailed {
            code: None,
            message: "Decompressing .tar.zst produced no inner archive file".to_string(),
        })?;

    Ok((tmp_dir, tar_path))
}

/// Runs `7z l -slt -sccUTF-8 -y <archive>` safely (never hangs when password is missing).
pub fn inspect_archive_blocking(
    archive_path: &Path,
    password: Option<&str>,
) -> Result<ArchiveListing, ArchiveError> {
    inspect_archive_for_job(archive_path, password, &ExtractionJob::default())
}

fn inspect_archive_for_job(
    archive_path: &Path,
    password: Option<&str>,
    job: &ExtractionJob,
) -> Result<ArchiveListing, ArchiveError> {
    if !archive_path.is_file() {
        return Err(ArchiveError::InvalidInput(format!(
            "Archive does not exist: {}",
            archive_path.display()
        )));
    }

    let bin = resolve_7z_binary()?;

    if is_tar_zst(archive_path) {
        let inner = cached_tar(&bin, archive_path, job)?;
        let mut listing = inspect_archive_for_job(&inner.1, None, job)?;
        listing.archive_path = archive_path.to_string_lossy().into_owned();
        listing.format = Some("tar.zst".to_string());
        for entry in &mut listing.entries {
            entry.packed_size = None;
        }
        listing.is_solid = true;
        return Ok(listing);
    }

    let pw = password.filter(|s| !s.is_empty());

    // Verified in docs/sidecars.md §3c.5: omit `-p` when listing/extracting.
    let mut cmd = Command::new(&bin);
    configure_no_window(&mut cmd);
    cmd.args(["l", "-slt", "-sccUTF-8", "-y"])
        .arg(archive_path);
    let mut stdout = Vec::new();
    let (status, stderr) = run_7z(&mut cmd, pw, job, |chunk| stdout.extend_from_slice(chunk))?;
    let stdout_str = String::from_utf8_lossy(&stdout);
    let stderr_str = stderr;
    let combined = format!("{stdout_str}\n{stderr_str}");

    if !status.success() {
        if is_password_failure(&combined) {
            if pw.is_none() {
                return Ok(ArchiveListing {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    entries: Vec::new(),
                    requires_password: true,
                    is_solid: false,
                    format: None,
                });
            }
            return Err(ArchiveError::WrongPassword);
        }
        return Err(ArchiveError::SevenZipFailed {
            code: status.code(),
            message: combined.trim().to_string(),
        });
    }

    let mut listing = parse_7z_slt(&archive_path.to_string_lossy(), &stdout_str);
    if is_plain_zst(archive_path) && listing.entries.is_empty() {
        let inner_name = strip_zst_suffix(logical_archive_name(archive_path));
        let split = archive_path.extension().is_some_and(|ext| ext == "001");
        let split_size = stdout_str.lines().find_map(|line|
            line.strip_prefix("Total Physical Size = ").and_then(|size| size.trim().parse().ok())
        );
        let disk_size = split_size.unwrap_or(std::fs::metadata(archive_path)?.len());
        let file_details = if split {
            stdout_str.split_once("----------").map_or("", |(_, details)| details)
        } else {
            stdout_str.as_ref()
        };
        let uncompressed_size = parse_zst_uncompressed_size(file_details);

        listing.entries.push(ArchiveEntry {
            path: inner_name.clone(),
            name: inner_name,
            is_dir: false,
            size: uncompressed_size,
            packed_size: Some(disk_size),
            modified: None,
            encrypted: false,
            method: Some("ZSTD".to_string()),
        });
        listing.is_solid = false;
        listing.format = Some("zstd".to_string());
    }

    Ok(listing)
}

fn validate_safe_entry_path(entry: &str) -> Result<(), ArchiveError> {
    let p = Path::new(entry);
    for comp in p.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err(ArchiveError::InvalidInput(format!(
                "Unsafe archive entry path: {entry}"
            )));
        }
    }
    Ok(())
}

/// Runs `7z x` into `dest_dir`, extracting all entries or only `selected_entries`.
pub fn extract_archive_blocking<F>(
    archive_path: &Path,
    dest_dir: &Path,
    selected_entries: Option<&[String]>,
    password: Option<&str>,
    mut on_progress: F,
) -> Result<(), ArchiveError>
where
    F: FnMut(u8) + Send,
{
    extract_archive_inner(
        archive_path, dest_dir, selected_entries, password,
        ExtractConflictPolicy::KeepBoth, &ExtractionJob::default(), &mut on_progress,
    ).map(|_| ())
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExtractConflictPolicy {
    KeepBoth,
    Skip,
    Replace,
}

impl ExtractConflictPolicy {
    fn flag(self) -> &'static str {
        match self {
            Self::KeepBoth => "-aou",
            Self::Skip => "-aos",
            Self::Replace => "-aoa",
        }
    }
}

fn extract_archive_inner(
    archive_path: &Path,
    dest_dir: &Path,
    selected_entries: Option<&[String]>,
    password: Option<&str>,
    conflict_policy: ExtractConflictPolicy,
    job: &ExtractionJob,
    on_progress: &mut dyn FnMut(u8),
) -> Result<Vec<String>, ArchiveError> {
    if !archive_path.is_file() {
        return Err(ArchiveError::InvalidInput(format!(
            "Archive does not exist: {}",
            archive_path.display()
        )));
    }

    if let Some(entries) = selected_entries {
        if entries.is_empty() {
            return Err(ArchiveError::InvalidInput(
                "No entries selected for extraction".to_string(),
            ));
        }
        for e in entries {
            validate_safe_entry_path(e)?;
        }
    }

    std::fs::create_dir_all(dest_dir)?;

    let bin = resolve_7z_binary()?;

    if is_tar_zst(archive_path) {
        on_progress(15);
        let inner = cached_tar(&bin, archive_path, job)?;
        return extract_archive_inner(
            &inner.1,
            dest_dir,
            selected_entries,
            None,
            conflict_policy,
            job,
            &mut |pct| on_progress(25 + ((u16::from(pct) * 3) / 4) as u8),
        );
    }

    let pw = password.filter(|s| !s.is_empty());

    let mut listfile_guard: Option<TempPath> = None;

    let mut cmd = Command::new(&bin);
    configure_no_window(&mut cmd);
    cmd.args(["x", "-y", conflict_policy.flag(), "-sccUTF-8", "-bsp1", "-bb1", "-spd"])
        .arg(format!("-o{}", dest_dir.to_string_lossy()))
        .arg(archive_path);

    if let Some(entries) = selected_entries.filter(|_| !is_plain_zst(archive_path)) {
        let mut tmp = NamedTempFile::new()?;
        let body = entries.join("\n");
        tmp.write_all(body.as_bytes())?;
        tmp.flush()?;
        let temp_path = tmp.into_temp_path();
        cmd.arg(format!("@{}", temp_path.to_string_lossy()));
        listfile_guard = Some(temp_path);
    }

    let mut last_percent = None;
    let mut stdout_tail = String::new();
    let mut pending = Vec::new();
    let mut written = Vec::new();
    let is_delimiter = |byte: &u8| matches!(byte, b'\r' | b'\n' | b'\x08');
    let result = run_7z(&mut cmd, pw, job, |chunk| {
        let text = String::from_utf8_lossy(chunk);
        pending.extend_from_slice(chunk);
        if let Some(end) = pending.iter().rposition(is_delimiter) {
            for line in pending[..=end].split(is_delimiter) {
                let line = String::from_utf8_lossy(line);
                if let Some(path) = line.strip_prefix("- ") {
                    written.push(normalize_archive_path(path));
                }
                if let Some(pct) = parse_7z_progress_percent(&line) {
                    if last_percent != Some(pct) {
                        last_percent = Some(pct);
                        on_progress(pct);
                    }
                }
            }
            pending.drain(..=end);
        }
        if stdout_tail.len() > 8192 {
            let mut drain = stdout_tail.len() - 4096;
            while !stdout_tail.is_char_boundary(drain) {
                drain += 1;
            }
            stdout_tail.drain(..drain);
        }
        stdout_tail.push_str(&text);
    });
    drop(listfile_guard);
    let (status, stderr_text) = result?;
    if let Some(path) = String::from_utf8_lossy(&pending).strip_prefix("- ") {
        written.push(normalize_archive_path(path));
    }
    let combined = format!("{stdout_tail}\n{stderr_text}");

    if !status.success() {
        if is_password_failure(&combined) {
            return if pw.is_none() {
                Err(ArchiveError::PasswordRequired)
            } else {
                Err(ArchiveError::WrongPassword)
            };
        }
        return Err(ArchiveError::SevenZipFailed {
            code: status.code(),
            message: combined.trim().to_string(),
        });
    }

    if last_percent != Some(100) {
        on_progress(100);
    }

    Ok(written)
}

/// Inspects a `.7z` or `.zip` archive header without extracting files to disk.
#[tauri::command]
pub async fn inspect_archive(
    _app: tauri::AppHandle,
    path: String,
    password: Option<String>,
) -> Result<ArchiveListing, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        inspect_archive_blocking(Path::new(&path), password.as_deref())
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("inspect task panicked: {e}")))?
}

/// Extracts all entries (into `<stem>` / `<stem> (2)` when `target_dir` is `None`) or selected entries.
#[derive(Serialize)]
pub struct ExtractionResult {
    directory: String,
    extracted: usize,
    skipped: usize,
    renamed: usize,
}

fn validate_extraction_listing(listing: &ArchiveListing) -> Result<(), ArchiveError> {
    for entry in &listing.entries {
        validate_safe_entry_path(&entry.path)?;
    }
    Ok(())
}

fn is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn collect_staged_entries(
    source: &Path,
    destination: &Path,
    entries: &mut Vec<(PathBuf, PathBuf, bool)>,
    job: &ExtractionJob,
) -> Result<(), ArchiveError> {
    job.check()?;
    for item in std::fs::read_dir(source)? {
        job.check()?;
        let item = item?;
        let src = item.path();
        let dst = destination.join(item.file_name());
        let metadata = std::fs::symlink_metadata(&src)?;
        if is_link(&metadata) || (!metadata.is_file() && !metadata.is_dir()) {
            return Err(ArchiveError::InvalidInput(format!(
                "Unsupported link or special file in archive: {}", item.file_name().to_string_lossy()
            )));
        }
        if metadata.is_dir() {
            if let Ok(existing) = std::fs::symlink_metadata(&dst) {
                if !existing.is_dir() || is_link(&existing) {
                    return Err(ArchiveError::InvalidInput(format!(
                        "Cannot extract a directory over: {}", dst.display()
                    )));
                }
            }
            entries.push((src.clone(), dst.clone(), true));
            collect_staged_entries(&src, &dst, entries, job)?;
        } else {
            entries.push((src, dst, false));
        }
    }
    Ok(())
}

fn publish_extraction(
    entries: Vec<(PathBuf, PathBuf, bool)>,
    policy: ExtractConflictPolicy,
    result: &mut ExtractionResult,
) -> Result<(), ArchiveError> {
    for (source, destination, is_dir) in entries {
        if is_dir {
            std::fs::create_dir_all(destination)?;
            continue;
        }
        if matches!(policy, ExtractConflictPolicy::Replace) {
            std::fs::rename(source, destination)?;
        } else {
            let mut temporary = TempPath::try_from_path(source)?;
            let mut candidate = destination.clone();
            let mut suffix = 2;
            let published = loop {
                match temporary.persist_noclobber(&candidate) {
                    Ok(()) => {
                        if candidate != destination { result.renamed += 1; }
                        break true;
                    }
                    Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => {
                        temporary = err.path;
                        if matches!(policy, ExtractConflictPolicy::Skip) {
                            result.skipped += 1;
                            break false;
                        }
                        let stem = destination.file_stem().unwrap_or_default().to_string_lossy();
                        let mut name = format!("{stem} ({suffix})");
                        if let Some(extension) = destination.extension() {
                            name.push('.');
                            name.push_str(&extension.to_string_lossy());
                        }
                        candidate.set_file_name(name);
                        suffix += 1;
                    }
                    Err(err) => return Err(err.error.into()),
                }
            };
            if !published { continue; }
        }
        result.extracted += 1;
    }
    Ok(())
}

#[tauri::command]
pub async fn extract_archive(
    app: tauri::AppHandle,
    request_id: u64,
    path: String,
    target_dir: Option<String>,
    selected_entries: Option<Vec<String>>,
    password: Option<String>,
    conflict_policy: Option<ExtractConflictPolicy>,
) -> Result<ExtractionResult, ArchiveError> {
    let job = Arc::new(ExtractionJob::default());
    {
        let mut active = ACTIVE_EXTRACTION.lock().unwrap_or_else(|err| err.into_inner());
        if active.is_some() {
            return Err(ArchiveError::Execution("An extraction is already running".into()));
        }
        *active = Some((request_id, job.clone()));
    }
    let _taskbar_guard = crate::TaskbarProgressGuard::new(&app, "viewer");
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = ActiveExtractionGuard;
        let archive_path = PathBuf::from(&path);
        let dest = match target_dir {
            Some(dir) if !dir.trim().is_empty() => PathBuf::from(dir),
            _ => unique_extract_dir(&archive_path),
        };
        let policy = conflict_policy.unwrap_or(ExtractConflictPolicy::KeepBoth);
        let listing = inspect_archive_for_job(&archive_path, password.as_deref(), &job)?;
        if listing.requires_password {
            return Err(ArchiveError::PasswordRequired);
        }
        validate_extraction_listing(&listing)?;
        let parent = if dest.is_dir() { &dest } else {
            dest.parent().filter(|parent| !parent.as_os_str().is_empty()).unwrap_or(Path::new("."))
        };
        let staged = tempfile::Builder::new().prefix(".omega-extract-").tempdir_in(parent)?;
        let report = |percent| {
            let _ = app_handle.emit_to("viewer", "archive-progress", ArchiveProgress { percent });
            crate::update_taskbar_progress(&app_handle, "viewer", Some(f64::from(percent)));
        };
        extract_archive_inner(
            &archive_path, staged.path(), selected_entries.as_deref(),
            password.as_deref(), ExtractConflictPolicy::KeepBoth, &job,
            &mut |percent| report(percent.min(98)),
        )?;
        let mut entries = Vec::new();
        collect_staged_entries(staged.path(), &dest, &mut entries, &job)?;
        job.begin_publish()?;
        report(99);
        std::fs::create_dir_all(&dest)?;
        let mut result = ExtractionResult {
            directory: dest.to_string_lossy().into_owned(), extracted: 0, skipped: 0, renamed: 0,
        };
        if let Err(err) = publish_extraction(entries, policy, &mut result) {
            return Err(ArchiveError::Execution(format!(
                "Extraction stopped after saving {} file(s) in {}: {err}", result.extracted, result.directory
            )));
        }
        report(100);
        Ok(result)
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("extract task panicked: {e}")))?
}

/// Extracts a single entry to a tracked volatile temp directory and opens it in the OS default app.
#[tauri::command]
pub async fn preview_archive_entry(
    app: tauri::AppHandle,
    archive_path: String,
    entry_path: String,
    password: Option<String>,
) -> Result<String, ArchiveError> {
    let extracted_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, ArchiveError> {
        validate_safe_entry_path(&entry_path)?;
        let temp_dir = tempfile::Builder::new()
            .prefix("omegacom-preview-")
            .tempdir()?;
        let archive_p = Path::new(&archive_path);
        let entries = [entry_path.clone()];
        let filter = if is_plain_zst(archive_p) {
            None
        } else {
            Some(entries.as_slice())
        };
        extract_archive_blocking(
            archive_p,
            temp_dir.path(),
            filter,
            password.as_deref(),
            |_| {},
        )?;

        let mut candidate = temp_dir.path().to_path_buf();
        for part in entry_path.split(['/', '\\']).filter(|s| !s.is_empty()) {
            candidate.push(part);
        }
        if !candidate.is_file() && is_plain_zst(archive_p) {
            if let Ok(mut rd) = std::fs::read_dir(temp_dir.path()) {
                if let Some(Ok(first)) = rd.find(|e| e.as_ref().is_ok_and(|x| x.path().is_file())) {
                    candidate = first.path();
                }
            }
        }
        if !candidate.is_file() {
            return Err(ArchiveError::InvalidInput(format!(
                "Extracted entry not found for preview: {entry_path}"
            )));
        }

        let mut guard = preview_store()
            .lock()
            .map_err(|_| ArchiveError::Execution("preview temp store lock poisoned".into()))?;
        guard.push(temp_dir);
        Ok(candidate)
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("preview task panicked: {e}")))??;

    let path_str = extracted_path.to_string_lossy().into_owned();
    app.opener()
        .open_path(path_str.as_str(), None::<&str>)
        .map_err(|e| ArchiveError::Execution(format!("failed to open preview: {e}")))?;

    Ok(path_str)
}

/// Deletes all volatile preview temporary directories created during this session.
pub fn cleanup_preview_temp_sync() {
    if let Ok(mut guard) = preview_store().lock() {
        guard.clear();
    }
    if let Ok(mut cache) = TAR_CACHE.lock() {
        *cache = None;
    }
}

/// Tauri command to clear volatile preview temporary files when closing the archive browser or app.
#[tauri::command]
pub async fn cleanup_preview_temp() -> Result<(), ArchiveError> {
    cleanup_preview_temp_sync();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::pack::{execute_7z_pack, ArchiveFormat, PackOptions};

    #[test]
    fn cancelled_extraction_does_not_publish_and_collision_policies_preserve_existing_files() {
        let directory = TempDir::new().unwrap();
        let destination = directory.path().join("destination");
        std::fs::create_dir(&destination).unwrap();
        let existing = destination.join("arquivo.txt");
        std::fs::write(&existing, "original").unwrap();

        let cancelled = ExtractionJob::default();
        cancelled.0.store(ExtractionJob::CANCELLED, Ordering::Release);
        assert!(matches!(cancelled.begin_publish(), Err(ArchiveError::Cancelled)));
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "original");

        for (policy, extracted, skipped, renamed) in [
            (ExtractConflictPolicy::Skip, 0, 1, 0),
            (ExtractConflictPolicy::KeepBoth, 1, 0, 1),
            (ExtractConflictPolicy::Replace, 1, 0, 0),
        ] {
            let staged = TempDir::new_in(directory.path()).unwrap();
            std::fs::write(staged.path().join("arquivo.txt"), "extraído").unwrap();
            let mut entries = Vec::new();
            let job = ExtractionJob::default();
            collect_staged_entries(staged.path(), &destination, &mut entries, &job).unwrap();
            job.begin_publish().unwrap();
            let mut result = ExtractionResult {
                directory: destination.to_string_lossy().into_owned(),
                extracted: 0,
                skipped: 0,
                renamed: 0,
            };
            publish_extraction(entries, policy, &mut result).unwrap();
            assert_eq!((result.extracted, result.skipped, result.renamed), (extracted, skipped, renamed));
            if matches!(policy, ExtractConflictPolicy::Replace) {
                assert_eq!(std::fs::read_to_string(&existing).unwrap(), "extraído");
            } else {
                assert_eq!(std::fs::read_to_string(&existing).unwrap(), "original");
            }
        }
        assert_eq!(std::fs::read_to_string(destination.join("arquivo (2).txt")).unwrap(), "extraído");
    }

    #[test]
    fn parses_7z_slt_with_solid_empty_packed_sizes_and_encrypted_entries() {
        let sample = "\
7-Zip 26.05 ZS v1.5.7 R1 (x64)

Listing archive: test.7z

--
Path = test.7z
Type = 7z
Physical Size = 366
Headers Size = 195
Method = ZSTD 7zAES
Solid = +
Blocks = 1

----------
Path = sub
Folder = +
Size = 0
Packed Size = 0
Modified = 2026-11-12 18:16:00
Attributes = D
Encrypted = -
Method = 

Path = arquivo_teste.txt
Size = 53
Packed Size = 108
Modified = 2026-11-12 18:16:00
Attributes = A
Encrypted = +
Method = ZSTD:v1.5,l7 7zAES:19

Path = sub\\dados.log
Size = 4205
Packed Size = 
Modified = 2026-11-12 18:16:00
Attributes = A
Encrypted = +
Method = ZSTD:v1.5,l7 7zAES:19
";

        let listing = parse_7z_slt("test.7z", sample);
        assert!(listing.is_solid);
        assert_eq!(listing.format.as_deref(), Some("7z"));
        assert_eq!(listing.entries.len(), 3);

        assert!(listing.entries[0].is_dir);
        assert_eq!(listing.entries[0].path, "sub");

        assert_eq!(listing.entries[1].path, "arquivo_teste.txt");
        assert_eq!(listing.entries[1].size, 53);
        assert_eq!(listing.entries[1].packed_size, Some(108));
        assert!(listing.entries[1].encrypted);

        assert_eq!(listing.entries[2].path, "sub/dados.log");
        assert_eq!(listing.entries[2].name, "dados.log");
        assert_eq!(listing.entries[2].size, 4205);
        assert_eq!(listing.entries[2].packed_size, None);
    }

    #[test]
    fn real_7z_extract_all_and_selective_with_password() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("pasta");
        std::fs::create_dir_all(&sub).unwrap();
        let f1 = dir.path().join("alpha.txt");
        let f2 = sub.join("beta.txt");
        std::fs::write(&f1, "alpha body").unwrap();
        std::fs::write(&f2, "beta body").unwrap();

        let archive = dir.path().join("bundle.7z");
        execute_7z_pack(
            &[f1, f2],
            &archive,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(3),
                password: Some("Pw!123".into()),
                archive_name: None,
                threads: None,
                volume_size_bytes: None,
            },
            |_| {},
        )
        .unwrap();

        // Wrong password must fail with WrongPassword
        let out_wrong = dir.path().join("out_wrong");
        let err = extract_archive_blocking(&archive, &out_wrong, None, Some("BadPw"), |_| {});
        assert!(matches!(err, Err(ArchiveError::WrongPassword)));

        // Missing password must fail with PasswordRequired
        let err2 = extract_archive_blocking(&archive, &out_wrong, None, None, |_| {});
        assert!(matches!(err2, Err(ArchiveError::PasswordRequired)));

        // Selective extraction of normalized path "pasta/beta.txt"
        let out_sel = dir.path().join("out_sel");
        let selected = vec!["pasta/beta.txt".to_string()];
        extract_archive_blocking(&archive, &out_sel, Some(&selected), Some("Pw!123"), |_| {})
            .unwrap();
        assert!(!out_sel.join("alpha.txt").exists());
        assert_eq!(
            std::fs::read_to_string(out_sel.join("pasta").join("beta.txt")).unwrap(),
            "beta body"
        );

        // Exercise all three collision policies against real staged files.
        let original = out_sel.join("pasta").join("beta.txt");
        std::fs::write(&original, "existing").unwrap();
        let extract_selected = |policy| {
            extract_archive_inner(
                &archive, &out_sel, Some(&selected), Some("Pw!123"), policy, &ExtractionJob::default(), &mut |_| {},
            )
            .unwrap()
        };
        assert!(extract_selected(ExtractConflictPolicy::Skip).is_empty());
        assert_eq!(std::fs::read_to_string(&original).unwrap(), "existing");
        assert_eq!(std::fs::read_dir(original.parent().unwrap()).unwrap().count(), 1);
        assert_eq!(extract_selected(ExtractConflictPolicy::KeepBoth), ["pasta/beta.txt"]);
        assert_eq!(std::fs::read_to_string(&original).unwrap(), "existing");
        let renamed = std::fs::read_dir(original.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .find(|path| *path != original)
            .unwrap();
        assert_eq!(std::fs::read_to_string(renamed).unwrap(), "beta body");
        assert_eq!(extract_selected(ExtractConflictPolicy::Replace), ["pasta/beta.txt"]);
        assert_eq!(std::fs::read_to_string(&original).unwrap(), "beta body");

        crate::archive::pack::verify_archive(&archive, Some("Pw!123"), |_| {}).unwrap();

        // Full extraction into unique_extract_dir ("bundle" then "bundle (2)")
        let dest1 = unique_extract_dir(&archive);
        assert_eq!(dest1.file_name().unwrap(), "bundle");
        extract_archive_blocking(&archive, &dest1, None, Some("Pw!123"), |_| {}).unwrap();
        assert!(dest1.join("alpha.txt").is_file());

        let dest2 = unique_extract_dir(&archive);
        assert_eq!(dest2.file_name().unwrap(), "bundle (2)");
    }
}
