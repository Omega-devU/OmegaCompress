use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tempfile::{NamedTempFile, TempPath};

use crate::archive::{configure_no_window, resolve_7z_binary, ArchiveError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ArchiveFormat {
    #[serde(rename = "7z")]
    SevenZip,
    #[serde(rename = "zip")]
    Zip,
}

impl ArchiveFormat {
    pub const fn extension(self) -> &'static str {
        match self {
            Self::SevenZip => "7z",
            Self::Zip => "zip",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackOptions {
    pub format: ArchiveFormat,
    /// Zstd compression level for `.7z` (must be in `3..=19`, defaults to `7`). Ignored for `.zip` (`-mx=5`).
    pub level: Option<u8>,
    /// Optional AES-256 encryption password. Passed via stdin, never on the command line.
    pub password: Option<String>,
    /// Optional base filename or full filename for the created archive.
    pub archive_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveProgress {
    pub percent: u8,
}

/// Validates pack options and constructs `7z a` CLI arguments without putting any password on the command line.
pub fn build_pack_args(
    archive_path: &Path,
    listfile_path: &Path,
    opts: &PackOptions,
) -> Result<Vec<String>, ArchiveError> {
    let mut args = vec!["a".to_string()];

    match opts.format {
        ArchiveFormat::SevenZip => {
            let level = opts.level.unwrap_or(7);
            if !(3..=19).contains(&level) {
                return Err(ArchiveError::InvalidInput(format!(
                    "Zstd compression level must be between 3 and 19 (got {level})"
                )));
            }
            args.push("-t7z".to_string());
            args.push("-m0=zstd".to_string());
            args.push(format!("-mx={level}"));
        }
        ArchiveFormat::Zip => {
            args.push("-tzip".to_string());
            args.push("-mm=Deflate".to_string());
            args.push("-mx=5".to_string());
        }
    }

    args.push("-mmt=on".to_string());
    args.push("-y".to_string());
    args.push("-sccUTF-8".to_string());
    args.push("-bsp1".to_string());

    if let Some(pw) = opts.password.as_deref() {
        if !pw.is_empty() {
            match opts.format {
                ArchiveFormat::SevenZip => args.push("-mhe=on".to_string()),
                ArchiveFormat::Zip => args.push("-mem=AES256".to_string()),
            }
            // Verified in docs/sidecars.md §3c.5: `7z a` reads `<pw>\n<pw>\n` from stdin when bare `-p` is passed.
            args.push("-p".to_string());
        }
    }

    args.push(archive_path.to_string_lossy().into_owned());
    args.push(format!("@{}", listfile_path.to_string_lossy()));
    Ok(args)
}

/// Extracts the latest percentage (`0..=100`) from a `7z -bsp1` stdout chunk.
pub fn parse_7z_progress_percent(chunk: &str) -> Option<u8> {
    let mut latest = None;
    for segment in chunk.split(['\r', '\n']) {
        let trimmed = segment.trim_start();
        if let Some(pct_idx) = trimmed.find('%') {
            let digits = trimmed[..pct_idx].trim();
            if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                if let Ok(val) = digits.parse::<u16>() {
                    latest = Some(val.min(100) as u8);
                }
            }
        }
    }
    latest
}

/// Computes the common parent directory of a set of paths (if deeper than just a drive/filesystem root).
pub fn common_ancestor_dir(paths: &[PathBuf]) -> Option<PathBuf> {
    let mut iter = paths.iter();
    let first = iter.next()?;
    let first_parent = if first.is_dir() {
        first.to_path_buf()
    } else {
        first.parent()?.to_path_buf()
    };

    let mut common: Vec<Component<'_>> = first_parent.components().collect();
    for path in iter {
        let parent = if path.is_dir() {
            path
        } else {
            path.parent()?
        };
        let comps: Vec<Component<'_>> = parent.components().collect();
        let match_len = common
            .iter()
            .zip(comps.iter())
            .take_while(|(a, b)| a == b)
            .count();
        common.truncate(match_len);
        if common.is_empty() {
            return None;
        }
    }

    let has_normal_component = common
        .iter()
        .any(|c| matches!(c, Component::Normal(_)));
    if !has_normal_component {
        return None;
    }

    let mut out = PathBuf::new();
    for c in common {
        out.push(c.as_os_str());
    }
    Some(out)
}

fn prepare_utf8_listfile(paths: &[PathBuf]) -> Result<(TempPath, Option<PathBuf>), ArchiveError> {
    if paths.is_empty() {
        return Err(ArchiveError::InvalidInput(
            "No input files provided for archiving".to_string(),
        ));
    }

    let base_dir = common_ancestor_dir(paths);
    let mut lines = Vec::with_capacity(paths.len());

    for path in paths {
        if let Some(base) = base_dir.as_ref() {
            if let Ok(rel) = path.strip_prefix(base) {
                let rel_str = if rel.as_os_str().is_empty() {
                    ".".to_string()
                } else {
                    rel.to_string_lossy().into_owned()
                };
                lines.push(rel_str);
                continue;
            }
        }
        lines.push(path.to_string_lossy().into_owned());
    }

    let mut tmp = NamedTempFile::new()?;
    let joined = lines.join("\n");
    tmp.write_all(joined.as_bytes())?;
    tmp.flush()?;

    // Close the open File handle immediately (into_temp_path) so Windows 7z.exe can open @listfile without sharing violation.
    Ok((tmp.into_temp_path(), base_dir))
}

/// Runs `7z a` synchronously inside a blocking task, streaming `-bsp1` progress via `on_progress`.
pub fn execute_7z_pack<F>(
    input_paths: &[PathBuf],
    output_archive: &Path,
    opts: &PackOptions,
    mut on_progress: F,
) -> Result<(), ArchiveError>
where
    F: FnMut(u8) + Send,
{
    if let Some(parent) = output_archive.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let bin = resolve_7z_binary()?;
    let (listfile, working_dir) = prepare_utf8_listfile(input_paths)?;
    let args = build_pack_args(output_archive, &listfile, opts)?;
    let password = opts
        .password
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let mut cmd = Command::new(&bin);
    configure_no_window(&mut cmd);
    cmd.args(&args);
    if let Some(dir) = working_dir.as_ref() {
        cmd.current_dir(dir);
    }
    if password.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| ArchiveError::Execution(format!("failed to spawn 7z: {e}")))?;

    if let Some(pw) = password {
        if let Some(mut stdin) = child.stdin.take() {
            let payload = format!("{pw}\n{pw}\n");
            stdin.write_all(payload.as_bytes())?;
            stdin.flush()?;
            // Drop stdin immediately so 7z sees EOF after password + confirmation.
        }
    }

    let stderr_handle = child.stderr.take().map(|mut err| {
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = err.read_to_string(&mut buf);
            buf
        })
    });

    let mut last_percent: Option<u8> = None;
    let mut stdout_tail = String::new();
    if let Some(mut out) = child.stdout.take() {
        let mut buf = [0u8; 4096];
        loop {
            let n = out.read(&mut buf)?;
            if n == 0 {
                break;
            }
            let text = String::from_utf8_lossy(&buf[..n]);
            if let Some(pct) = parse_7z_progress_percent(&text) {
                if last_percent != Some(pct) {
                    last_percent = Some(pct);
                    on_progress(pct);
                }
            }
            if stdout_tail.len() > 8192 {
                let drain = stdout_tail.len() - 4096;
                stdout_tail.drain(..drain);
            }
            stdout_tail.push_str(&text);
        }
    }

    let status = child
        .wait()
        .map_err(|e| ArchiveError::Execution(format!("failed waiting on 7z: {e}")))?;
    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if !status.success() {
        let _ = std::fs::remove_file(output_archive);
        let msg = format!("{}\n{}", stdout_tail.trim(), stderr_text.trim())
            .trim()
            .to_string();
        return Err(ArchiveError::SevenZipFailed {
            code: status.code(),
            message: msg,
        });
    }

    if last_percent != Some(100) {
        on_progress(100);
    }

    Ok(())
}

/// Async wrapper around `execute_7z_pack` that emits `"archive-progress"` events to the Tauri frontend.
#[allow(dead_code)]
pub async fn pack_files_async(
    app: &tauri::AppHandle,
    input_paths: Vec<PathBuf>,
    output_archive: PathBuf,
    opts: PackOptions,
) -> Result<(), ArchiveError> {
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || {
        execute_7z_pack(&input_paths, &output_archive, &opts, |percent| {
            let _ = app_handle.emit("archive-progress", ArchiveProgress { percent });
        })
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("pack task panicked: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::browser::inspect_archive_blocking;
    use tempfile::TempDir;

    #[test]
    fn build_pack_args_zstd_and_zip_rules() {
        let arc = Path::new("out.7z");
        let list = Path::new("lista.txt");

        let err = build_pack_args(
            arc,
            list,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(20),
                password: None,
                archive_name: None,
            },
        );
        assert!(matches!(err, Err(ArchiveError::InvalidInput(_))));

        let err_low = build_pack_args(
            arc,
            list,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(2),
                password: None,
                archive_name: None,
            },
        );
        assert!(matches!(err_low, Err(ArchiveError::InvalidInput(_))));

        let z7_args = build_pack_args(
            arc,
            list,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(15),
                password: Some("Secret123".into()),
                archive_name: None,
            },
        )
        .unwrap();
        assert!(z7_args.contains(&"-t7z".to_string()));
        assert!(z7_args.contains(&"-m0=zstd".to_string()));
        assert!(z7_args.contains(&"-mx=15".to_string()));
        assert!(z7_args.contains(&"-mhe=on".to_string()));
        assert!(z7_args.contains(&"-p".to_string()));
        assert!(!z7_args.iter().any(|a| a.contains("Secret123")));

        let zip_args = build_pack_args(
            Path::new("out.zip"),
            list,
            &PackOptions {
                format: ArchiveFormat::Zip,
                level: Some(19), // ignored for zip
                password: Some("Secret123".into()),
                archive_name: None,
            },
        )
        .unwrap();
        assert!(zip_args.contains(&"-tzip".to_string()));
        assert!(zip_args.contains(&"-mm=Deflate".to_string()));
        assert!(zip_args.contains(&"-mx=5".to_string()));
        assert!(zip_args.contains(&"-mem=AES256".to_string()));
        assert!(zip_args.contains(&"-p".to_string()));
        assert!(!zip_args.iter().any(|a| a.contains("Secret123")));
    }

    #[test]
    fn parses_bsp1_progress_percentages() {
        assert_eq!(parse_7z_progress_percent("  0%"), Some(0));
        assert_eq!(parse_7z_progress_percent("\r 42% 3 - video.mkv"), Some(42));
        assert_eq!(parse_7z_progress_percent("10%\r 99%\r100%"), Some(100));
        assert_eq!(parse_7z_progress_percent("Everything is Ok"), None);
    }

    #[test]
    fn real_7z_packs_zstd_mhe_and_zip_aes256_via_stdin_password() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        let f1 = dir.path().join("olá_mundo.txt");
        let f2 = sub.join("dados.log");
        std::fs::write(&f1, "Conteúdo UTF-8 OmegaCompress").unwrap();
        std::fs::write(&f2, "linha repetida\n".repeat(200)).unwrap();

        let inputs = vec![f1, f2];

        // 1. .7z Zstd mx=3 unencrypted
        let out_7z = dir.path().join("pack_zstd.7z");
        let mut seen_pcts = Vec::new();
        execute_7z_pack(
            &inputs,
            &out_7z,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(3),
                password: None,
                archive_name: None,
            },
            |p| seen_pcts.push(p),
        )
        .unwrap();
        assert!(out_7z.is_file());
        assert_eq!(seen_pcts.last().copied(), Some(100));

        let listing = inspect_archive_blocking(&out_7z, None).unwrap();
        assert!(!listing.requires_password);
        assert!(listing.entries.iter().any(|e| e.path == "sub/dados.log"));
        assert!(listing
            .entries
            .iter()
            .any(|e| e.method.as_deref().unwrap_or("").contains("ZSTD")));

        // 2. .7z Zstd mx=7 encrypted (-mhe=on) via stdin
        let out_enc = dir.path().join("pack_enc.7z");
        execute_7z_pack(
            &inputs,
            &out_enc,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(7),
                password: Some("OmegaPw#2026".into()),
                archive_name: None,
            },
            |_| {},
        )
        .unwrap();

        let no_pw = inspect_archive_blocking(&out_enc, None).unwrap();
        assert!(no_pw.requires_password);
        assert!(no_pw.entries.is_empty());

        let wrong_pw = inspect_archive_blocking(&out_enc, Some("WrongPw"));
        assert!(matches!(wrong_pw, Err(ArchiveError::WrongPassword)));

        let right_pw = inspect_archive_blocking(&out_enc, Some("OmegaPw#2026")).unwrap();
        assert!(!right_pw.requires_password);
        assert!(right_pw.entries.iter().any(|e| e.encrypted));

        // 3. .zip Deflate AES-256 via stdin
        let out_zip = dir.path().join("pack_aes.zip");
        execute_7z_pack(
            &inputs,
            &out_zip,
            &PackOptions {
                format: ArchiveFormat::Zip,
                level: None,
                password: Some("ZipSecret99".into()),
                archive_name: None,
            },
            |_| {},
        )
        .unwrap();

        let zip_listing = inspect_archive_blocking(&out_zip, None).unwrap();
        assert!(!zip_listing.requires_password);
        assert!(zip_listing.entries.iter().any(|e| e.encrypted));
        assert!(zip_listing
            .entries
            .iter()
            .any(|e| e.method.as_deref().unwrap_or("").contains("AES-256")));
    }
}
