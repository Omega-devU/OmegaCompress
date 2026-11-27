use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;

const LOG_FILE_NAME: &str = "omegacompress_errors.log";
const OLD_LOG_FILE_NAME: &str = "omegacompress_errors.old.log";
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB rotation threshold

static LOG_PATH_CELL: OnceLock<PathBuf> = OnceLock::new();
static LOG_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn write_lock() -> &'static Mutex<()> {
    LOG_WRITE_LOCK.get_or_init(|| Mutex::new(()))
}

/// Initializes the persistent error log path inside the app's local data directory.
pub fn init_error_log(app: &tauri::AppHandle) {
    use tauri::Manager;
    let base_dir = app
        .path()
        .app_local_data_dir()
        .ok()
        .unwrap_or_else(|| std::env::temp_dir().join("OmegaCompress"));
    let _ = fs::create_dir_all(&base_dir);
    let _ = LOG_PATH_CELL.set(base_dir.join(LOG_FILE_NAME));
}

pub fn log_file_path() -> PathBuf {
    if let Some(p) = LOG_PATH_CELL.get() {
        return p.clone();
    }
    std::env::temp_dir()
        .join("OmegaCompress")
        .join(LOG_FILE_NAME)
}

/// Redacts password arguments (e.g. `-pSecret`) before persisting CLI commands to disk.
pub fn format_cli_args(program: &str, args: &[String]) -> String {
    let archive_tool = matches!(program, "7z" | "7zz" | "7z.exe");
    args.iter()
        .map(|arg| {
            let formatted = if archive_tool && arg.starts_with("-p") && arg.len() > 2 {
                "-p***".to_string()
            } else {
                arg.clone()
            };
            if formatted.contains(' ') {
                format!("\"{formatted}\"")
            } else {
                formatted
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Extracts the most relevant trailing lines from FFmpeg/sidecar stderr for concise UI display.
pub fn summarize_stderr(reason: &str, stderr: &str) -> String {
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return reason.to_string();
    }
    let tail_start = lines.len().saturating_sub(6);
    let tail = lines[tail_start..].join(" | ");
    let mut summary = format!("{reason}: {tail}");
    const MAX_LEN: usize = 650;
    if summary.len() > MAX_LEN {
        let mut cut = MAX_LEN;
        while cut > 0 && !summary.is_char_boundary(cut) {
            cut -= 1;
        }
        summary.truncate(cut);
        summary.push_str("...");
    }
    summary
}

fn format_timestamp_now() -> String {
    crate::format_system_time_seconds(std::time::SystemTime::now())
        .unwrap_or_else(|| "0000-00-00 00:00:00".to_string())
}

pub fn append_entry_to_path(
    path: &Path,
    level: &str,
    context: &str,
    file_path: Option<&str>,
    command: Option<&str>,
    detail: &str,
) {
    let _guard = write_lock().lock().ok();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    if let Ok(meta) = fs::metadata(path) {
        if meta.len() >= MAX_LOG_BYTES {
            let rotated = path.with_file_name(OLD_LOG_FILE_NAME);
            let _ = fs::remove_file(&rotated);
            let _ = fs::rename(path, &rotated);
        }
    }

    let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) else {
        return;
    };

    let ts = format_timestamp_now();
    let _ = writeln!(file, "[{ts}] [{level}] {context}");
    if let Some(fp) = file_path.map(str::trim).filter(|s| !s.is_empty()) {
        let _ = writeln!(file, "Arquivo: {fp}");
    }
    if let Some(cmd) = command.map(str::trim).filter(|s| !s.is_empty()) {
        let _ = writeln!(file, "Comando: {cmd}");
    }
    let clean_detail = detail.trim();
    if !clean_detail.is_empty() {
        let _ = writeln!(file, "Detalhes:\n{clean_detail}");
    }
    let _ = writeln!(file, "----------------------------------------");
}

pub fn append_entry(
    level: &str,
    context: &str,
    file_path: Option<&str>,
    command: Option<&str>,
    detail: &str,
) {
    let path = log_file_path();
    append_entry_to_path(&path, level, context, file_path, command, detail);
}

#[derive(Debug, Clone, Serialize)]
pub struct ErrorLogSnapshot {
    pub path: String,
    pub content: String,
    pub size_bytes: u64,
    pub line_count: usize,
}

fn read_snapshot_from_path(path: &Path, max_lines: Option<usize>) -> Result<ErrorLogSnapshot, String> {
    let _guard = write_lock().lock().ok();
    if !path.is_file() {
        return Ok(ErrorLogSnapshot {
            path: path.to_string_lossy().into_owned(),
            content: String::new(),
            size_bytes: 0,
            line_count: 0,
        });
    }

    let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Não foi possível ler o log de erros: {e}"))?;

    let all_lines: Vec<&str> = raw.lines().collect();
    let total_lines = all_lines.len();
    let limit = max_lines.unwrap_or(500).max(1);
    let slice = if total_lines > limit {
        &all_lines[total_lines - limit..]
    } else {
        &all_lines[..]
    };

    Ok(ErrorLogSnapshot {
        path: path.to_string_lossy().into_owned(),
        content: slice.join("\n"),
        size_bytes,
        line_count: total_lines,
    })
}

#[tauri::command]
pub async fn get_error_log(max_lines: Option<usize>) -> Result<ErrorLogSnapshot, String> {
    let path = log_file_path();
    tokio::task::spawn_blocking(move || read_snapshot_from_path(&path, max_lines))
        .await
        .map_err(|e| format!("Erro ao carregar log: {e}"))?
}

#[tauri::command]
pub async fn clear_error_log() -> Result<(), String> {
    let path = log_file_path();
    tokio::task::spawn_blocking(move || {
        let _guard = write_lock().lock().ok();
        if path.is_file() {
            fs::write(&path, "").map_err(|e| format!("Falha ao limpar log: {e}"))?;
        }
        let rotated = path.with_file_name(OLD_LOG_FILE_NAME);
        match fs::remove_file(rotated) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("Falha ao limpar log anterior: {err}")),
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro ao limpar log: {e}"))?
}

#[tauri::command]
pub fn open_error_log_folder() -> Result<(), String> {
    let path = log_file_path();
    let dir = path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(std::env::temp_dir);
    let _ = fs::create_dir_all(&dir);
    crate::open_folder_in_explorer(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn append_frontend_error_log(context: String, message: String) {
    append_entry("ERROR", &context, None, None, &message);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn redacts_password_flags_without_touching_normal_args() {
        let args = vec![
            "a".to_string(),
            "-t7z".to_string(),
            "-pMinhaSenha123".to_string(),
            "out pack.7z".to_string(),
        ];
        assert_eq!(format_cli_args("7z", &args), "a -t7z -p*** \"out pack.7z\"");
    }

    #[test]
    fn summarize_stderr_keeps_trailing_error_lines() {
        let stderr = "ffmpeg version 7.0\nbuilt with gcc\nconfiguration: --enable-gpl\nInput #0, mov\nStream #0:0 -> h264\nMore headers\nSide data\n[vost#0:0] Invalid argument\nConversion failed!";
        let summary = summarize_stderr("Processo falhou", stderr);
        assert!(summary.contains("Processo falhou:"));
        assert!(summary.contains("[vost#0:0] Invalid argument"));
        assert!(summary.contains("Conversion failed!"));
        assert!(!summary.contains("ffmpeg version 7.0"));
    }

    #[test]
    fn appends_and_reads_error_log_tail() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("errors.log");
        append_entry_to_path(
            &path,
            "ERROR",
            "media::video",
            Some("C:\\clip.mp4"),
            Some("ffmpeg -i clip.mp4"),
            "width not divisible by 2",
        );
        let snap = read_snapshot_from_path(&path, Some(50)).unwrap();
        assert!(snap.size_bytes > 0);
        assert!(snap.content.contains("[ERROR] media::video"));
        assert!(snap.content.contains("Arquivo: C:\\clip.mp4"));
        assert!(snap.content.contains("width not divisible by 2"));
    }
}
