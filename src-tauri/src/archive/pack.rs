use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tempfile::{NamedTempFile, TempDir, TempPath};

use crate::archive::{configure_no_window, resolve_7z_binary, ArchiveError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ArchiveFormat {
    #[serde(rename = "zst")]
    Zstd,
    #[serde(rename = "7z")]
    SevenZip,
    #[serde(rename = "7z_lzma2")]
    SevenZipLzma2,
    #[serde(rename = "zip")]
    Zip,
}

impl ArchiveFormat {
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Zstd => "zst",
            Self::SevenZip | Self::SevenZipLzma2 => "7z",
            Self::Zip => "zip",
        }
    }

    pub const fn supports_password(self) -> bool {
        !matches!(self, Self::Zstd)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackOptions {
    pub format: ArchiveFormat,
    /// Compression level: `1..=19` for `.7z` Zstd / `.zst` (default `7`); `1..=9` for `.7z` LZMA2 (default `5`); ignored for `.zip` (`-mx=5`).
    pub level: Option<u8>,
    /// Optional AES-256 encryption password (not supported for `.zst`). Passed via stdin, never on CLI.
    pub password: Option<String>,
    /// Optional base filename or full filename for the created archive.
    pub archive_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveProgress {
    pub percent: u8,
}

/// Validates pack options and constructs `7z a` CLI arguments without putting any password on the command line.
/// Note: For multi-file `ArchiveFormat::Zstd` (`.tar.zst`), use `execute_7z_pack` which runs the 2-step `.tar` + `.zst` pipeline.
pub fn build_pack_args(
    archive_path: &Path,
    target_arg: &Path,
    is_listfile: bool,
    opts: &PackOptions,
) -> Result<Vec<String>, ArchiveError> {
    let has_password = opts
        .password
        .as_deref()
        .is_some_and(|pw| !pw.is_empty());

    if has_password && !opts.format.supports_password() {
        return Err(ArchiveError::InvalidInput(
            "O formato .zst não suporta senha; use .7z ou .zip".to_string(),
        ));
    }

    let mut args = vec!["a".to_string()];

    match opts.format {
        ArchiveFormat::Zstd => {
            let level = opts.level.unwrap_or(7);
            if !(1..=19).contains(&level) {
                return Err(ArchiveError::InvalidInput(format!(
                    "Zstd compression level must be between 1 and 19 (got {level})"
                )));
            }
            args.push("-tzstd".to_string());
            args.push(format!("-mx={level}"));
        }
        ArchiveFormat::SevenZip => {
            let level = opts.level.unwrap_or(7);
            if !(1..=19).contains(&level) {
                return Err(ArchiveError::InvalidInput(format!(
                    "Zstd compression level must be between 1 and 19 (got {level})"
                )));
            }
            args.push("-t7z".to_string());
            args.push("-m0=zstd".to_string());
            args.push(format!("-mx={level}"));
        }
        ArchiveFormat::SevenZipLzma2 => {
            let level = opts.level.unwrap_or(5).clamp(1, 9);
            args.push("-t7z".to_string());
            args.push("-m0=lzma2".to_string());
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

    if has_password {
        match opts.format {
            ArchiveFormat::SevenZip | ArchiveFormat::SevenZipLzma2 => {
                args.push("-mhe=on".to_string());
            }
            ArchiveFormat::Zip => {
                args.push("-mem=AES256".to_string());
            }
            ArchiveFormat::Zstd => unreachable!(),
        }
        // Verified in docs/sidecars.md §3c.5: `7z a` reads `<pw>\n<pw>\n` from stdin when bare `-p` is passed.
        args.push("-p".to_string());
    }

    args.push(archive_path.to_string_lossy().into_owned());
    if is_listfile {
        args.push(format!("@{}", target_arg.to_string_lossy()));
    } else {
        args.push(target_arg.to_string_lossy().into_owned());
    }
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

fn run_7z_command<F>(
    bin: &Path,
    args: &[String],
    working_dir: Option<&Path>,
    password: Option<&str>,
    cleanup_on_fail: Option<&Path>,
    mut on_progress: F,
) -> Result<(), ArchiveError>
where
    F: FnMut(u8),
{
    let mut cmd = Command::new(bin);
    configure_no_window(&mut cmd);
    cmd.args(args);
    if let Some(dir) = working_dir {
        cmd.current_dir(dir);
    }
    if password.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| ArchiveError::Execution(format!("failed to spawn 7z: {e}")))?;

    if let Some(pw) = password {
        if let Some(mut stdin) = child.stdin.take() {
            let payload = format!("{pw}\n{pw}\n");
            stdin.write_all(payload.as_bytes())?;
            stdin.flush()?;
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
        if let Some(path) = cleanup_on_fail {
            let _ = std::fs::remove_file(path);
        }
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
    if input_paths.is_empty() {
        return Err(ArchiveError::InvalidInput(
            "No input files provided for archiving".to_string(),
        ));
    }

    if let Some(pw) = opts.password.as_deref() {
        if !pw.is_empty() && !opts.format.supports_password() {
            return Err(ArchiveError::InvalidInput(
                "O formato .zst não suporta senha; use .7z ou .zip".to_string(),
            ));
        }
    }

    if let Some(parent) = output_archive.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let bin = resolve_7z_binary()?;

    if opts.format == ArchiveFormat::Zstd {
        let single_file = input_paths.len() == 1 && input_paths[0].is_file();
        if single_file {
            let args = build_pack_args(output_archive, &input_paths[0], false, opts)?;
            return run_7z_command(
                &bin,
                &args,
                input_paths[0].parent(),
                None,
                Some(output_archive),
                |pct| on_progress(pct),
            );
        }

        // Multiple files or directory: Step A create temporary .tar, Step B compress with -tzstd
        let (listfile, working_dir) = prepare_utf8_listfile(input_paths)?;
        let tar_tmp_dir = TempDir::new()?;
        let tar_stem = output_archive
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|s| s.strip_suffix(".zst").or(Some(s)))
            .unwrap_or("archive.tar");
        let tar_name = if tar_stem.ends_with(".tar") {
            tar_stem.to_string()
        } else {
            format!("{tar_stem}.tar")
        };
        let tar_path = tar_tmp_dir.path().join(tar_name);

        let tar_args = vec![
            "a".to_string(),
            "-ttar".to_string(),
            "-y".to_string(),
            "-sccUTF-8".to_string(),
            "-bsp1".to_string(),
            tar_path.to_string_lossy().into_owned(),
            format!("@{}", listfile.to_string_lossy()),
        ];

        run_7z_command(
            &bin,
            &tar_args,
            working_dir.as_deref(),
            None,
            Some(&tar_path),
            |pct| on_progress(pct / 2),
        )?;

        let zst_args = build_pack_args(output_archive, &tar_path, false, opts)?;
        let res = run_7z_command(
            &bin,
            &zst_args,
            tar_tmp_dir.path().into(),
            None,
            Some(output_archive),
            |pct| on_progress(50 + pct / 2),
        );
        let _ = std::fs::remove_file(&tar_path);
        return res;
    }

    let (listfile, working_dir) = prepare_utf8_listfile(input_paths)?;
    let args = build_pack_args(output_archive, &listfile, true, opts)?;
    let password = opts
        .password
        .as_deref()
        .filter(|s| !s.is_empty());

    run_7z_command(
        &bin,
        &args,
        working_dir.as_deref(),
        password,
        Some(output_archive),
        |pct| on_progress(pct),
    )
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
    use crate::archive::browser::{extract_archive_blocking, inspect_archive_blocking};
    use tempfile::TempDir;

    #[test]
    fn build_pack_args_zstd_7z_lzma2_and_zip_rules() {
        let arc = Path::new("out.7z");
        let list = Path::new("lista.txt");

        let err = build_pack_args(
            arc,
            list,
            true,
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
            true,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(0),
                password: None,
                archive_name: None,
            },
        );
        assert!(matches!(err_low, Err(ArchiveError::InvalidInput(_))));

        let zst_lvl1 = build_pack_args(
            Path::new("file.txt.zst"),
            Path::new("file.txt"),
            false,
            &PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(1),
                password: None,
                archive_name: None,
            },
        )
        .unwrap();
        assert!(zst_lvl1.contains(&"-mx=1".to_string()));

        let z7_lvl1 = build_pack_args(
            arc,
            list,
            true,
            &PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(1),
                password: None,
                archive_name: None,
            },
        )
        .unwrap();
        assert!(z7_lvl1.contains(&"-mx=1".to_string()));

        // .zst rejects password
        let err_zst_pw = build_pack_args(
            Path::new("out.zst"),
            Path::new("file.txt"),
            false,
            &PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(7),
                password: Some("Secret".into()),
                archive_name: None,
            },
        );
        assert!(matches!(err_zst_pw, Err(ArchiveError::InvalidInput(_))));

        let zst_args = build_pack_args(
            Path::new("file.txt.zst"),
            Path::new("file.txt"),
            false,
            &PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(9),
                password: None,
                archive_name: None,
            },
        )
        .unwrap();
        assert!(zst_args.contains(&"-tzstd".to_string()));
        assert!(zst_args.contains(&"-mx=9".to_string()));
        assert!(zst_args.contains(&"file.txt".to_string()));

        let lzma_args = build_pack_args(
            arc,
            list,
            true,
            &PackOptions {
                format: ArchiveFormat::SevenZipLzma2,
                level: Some(15), // clamped to 9
                password: Some("Pw123".into()),
                archive_name: None,
            },
        )
        .unwrap();
        assert!(lzma_args.contains(&"-t7z".to_string()));
        assert!(lzma_args.contains(&"-m0=lzma2".to_string()));
        assert!(lzma_args.contains(&"-mx=9".to_string()));
        assert!(lzma_args.contains(&"-mhe=on".to_string()));
        assert!(lzma_args.contains(&"-p".to_string()));
        assert!(!lzma_args.iter().any(|a| a.contains("Pw123")));

        let z7_args = build_pack_args(
            arc,
            list,
            true,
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
            true,
            &PackOptions {
                format: ArchiveFormat::Zip,
                level: Some(19),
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
    fn real_7z_packs_zstd_mhe_lzma2_zip_and_tar_zst() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        let f1 = dir.path().join("olá_mundo.txt");
        let f2 = sub.join("dados.log");
        std::fs::write(&f1, "Conteúdo UTF-8 OmegaCompress").unwrap();
        std::fs::write(&f2, "linha repetida\n".repeat(200)).unwrap();

        let inputs = vec![f1.clone(), f2.clone()];

        // 1. Single-file .zst
        let out_single_zst = dir.path().join("olá_mundo.txt.zst");
        execute_7z_pack(
            &[f1.clone()],
            &out_single_zst,
            &PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(7),
                password: None,
                archive_name: None,
            },
            |_| {},
        )
        .unwrap();
        assert!(out_single_zst.is_file());
        let zst_listing = inspect_archive_blocking(&out_single_zst, None).unwrap();
        assert_eq!(zst_listing.entries.len(), 1);
        assert_eq!(zst_listing.entries[0].name, "olá_mundo.txt");
        assert!(zst_listing.entries[0].packed_size.unwrap_or(0) > 0);

        let ext_single = dir.path().join("ext_single");
        extract_archive_blocking(&out_single_zst, &ext_single, None, None, |_| {}).unwrap();
        assert_eq!(
            std::fs::read_to_string(ext_single.join("olá_mundo.txt")).unwrap(),
            "Conteúdo UTF-8 OmegaCompress"
        );

        // 2. Multi-file .tar.zst
        let out_tar_zst = dir.path().join("bundle.tar.zst");
        execute_7z_pack(
            &inputs,
            &out_tar_zst,
            &PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(7),
                password: None,
                archive_name: None,
            },
            |_| {},
        )
        .unwrap();
        assert!(out_tar_zst.is_file());
        let tar_zst_listing = inspect_archive_blocking(&out_tar_zst, None).unwrap();
        assert!(tar_zst_listing.entries.iter().any(|e| e.path == "sub/dados.log"));

        let ext_tar_zst = dir.path().join("ext_tar_zst");
        extract_archive_blocking(
            &out_tar_zst,
            &ext_tar_zst,
            Some(&["sub/dados.log".to_string()]),
            None,
            |_| {},
        )
        .unwrap();
        assert!(!ext_tar_zst.join("olá_mundo.txt").exists());
        assert!(ext_tar_zst.join("sub").join("dados.log").is_file());

        // 3. .7z LZMA2
        let out_lzma2 = dir.path().join("pack_lzma2.7z");
        execute_7z_pack(
            &inputs,
            &out_lzma2,
            &PackOptions {
                format: ArchiveFormat::SevenZipLzma2,
                level: Some(5),
                password: None,
                archive_name: None,
            },
            |_| {},
        )
        .unwrap();
        let lzma_listing = inspect_archive_blocking(&out_lzma2, None).unwrap();
        assert!(lzma_listing
            .entries
            .iter()
            .any(|e| e.method.as_deref().unwrap_or("").contains("LZMA2")));

        // 4. .7z Zstd mx=3 unencrypted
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

        // 5. .7z Zstd mx=7 encrypted (-mhe=on) via stdin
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

        // 6. .zip Deflate AES-256 via stdin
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
