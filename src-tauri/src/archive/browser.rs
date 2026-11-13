use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tauri_plugin_opener::OpenerExt;
use tempfile::{NamedTempFile, TempDir, TempPath};

use crate::archive::destination::unique_extract_dir;
use crate::archive::pack::{parse_7z_progress_percent, ArchiveProgress};
use crate::archive::{configure_no_window, resolve_7z_binary, ArchiveError};

static PREVIEW_TEMP_DIRS: OnceLock<Mutex<Vec<TempDir>>> = OnceLock::new();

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

fn is_tar_zst(path: &Path) -> bool {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    lower.ends_with(".tar.zst") || lower.ends_with(".tzst")
}

fn is_plain_zst(path: &Path) -> bool {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    lower.ends_with(".zst") && !is_tar_zst(path)
}

fn strip_zst_suffix(filename: &str) -> String {
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".zst") && filename.len() > 4 {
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
) -> Result<(TempDir, PathBuf), ArchiveError> {
    let tmp_dir = TempDir::new()?;
    let mut cmd = Command::new(bin);
    configure_no_window(&mut cmd);
    cmd.args(["x", "-y", "-sccUTF-8"])
        .arg(format!("-o{}", tmp_dir.path().to_string_lossy()))
        .arg(archive_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = cmd
        .output()
        .map_err(|e| ArchiveError::Execution(format!("failed to spawn 7z: {e}")))?;

    if !output.status.success() {
        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        return Err(ArchiveError::SevenZipFailed {
            code: output.status.code(),
            message: combined.trim().to_string(),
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
    if !archive_path.is_file() {
        return Err(ArchiveError::InvalidInput(format!(
            "Archive does not exist: {}",
            archive_path.display()
        )));
    }

    let bin = resolve_7z_binary()?;

    if is_tar_zst(archive_path) {
        let (_tmp_dir, inner_tar) = decompress_zst_to_temp_tar(&bin, archive_path)?;
        let mut listing = inspect_archive_blocking(&inner_tar, None)?;
        listing.archive_path = archive_path.to_string_lossy().into_owned();
        listing.format = Some("tar.zst".to_string());
        return Ok(listing);
    }

    let pw = password.filter(|s| !s.is_empty());

    // Verified in docs/sidecars.md §3c.5: omit `-p` when listing/extracting.
    let mut cmd = Command::new(&bin);
    configure_no_window(&mut cmd);
    cmd.args(["l", "-slt", "-sccUTF-8", "-y"])
        .arg(archive_path)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if pw.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| ArchiveError::Execution(format!("failed to spawn 7z: {e}")))?;

    if let Some(secret) = pw {
        if let Some(mut stdin) = child.stdin.take() {
            let payload = format!("{secret}\n");
            stdin.write_all(payload.as_bytes())?;
            stdin.flush()?;
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| ArchiveError::Execution(format!("failed waiting on 7z: {e}")))?;

    let stdout_str = String::from_utf8_lossy(&output.stdout);
    let stderr_str = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout_str}\n{stderr_str}");

    if !output.status.success() {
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
            code: output.status.code(),
            message: combined.trim().to_string(),
        });
    }

    let mut listing = parse_7z_slt(&archive_path.to_string_lossy(), &stdout_str);
    if is_plain_zst(archive_path) && listing.entries.is_empty() {
        let archive_name = archive_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("arquivo.zst");
        let inner_name = strip_zst_suffix(archive_name);
        let disk_size = std::fs::metadata(archive_path)?.len();
        let uncompressed_size = parse_zst_uncompressed_size(&stdout_str);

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
    extract_archive_inner(archive_path, dest_dir, selected_entries, password, &mut on_progress)
}

fn extract_archive_inner(
    archive_path: &Path,
    dest_dir: &Path,
    selected_entries: Option<&[String]>,
    password: Option<&str>,
    on_progress: &mut dyn FnMut(u8),
) -> Result<(), ArchiveError> {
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
        let (_tmp_dir, inner_tar) = decompress_zst_to_temp_tar(&bin, archive_path)?;
        return extract_archive_inner(
            &inner_tar,
            dest_dir,
            selected_entries,
            None,
            &mut |pct| on_progress(25 + ((u16::from(pct) * 3) / 4) as u8),
        );
    }

    let pw = password.filter(|s| !s.is_empty());

    let mut listfile_guard: Option<TempPath> = None;

    let mut cmd = Command::new(&bin);
    configure_no_window(&mut cmd);
    cmd.args(["x", "-y", "-sccUTF-8", "-bsp1"])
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

    if pw.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| ArchiveError::Execution(format!("failed to spawn 7z: {e}")))?;

    if let Some(secret) = pw {
        if let Some(mut stdin) = child.stdin.take() {
            let payload = format!("{secret}\n");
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
    drop(listfile_guard);

    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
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

    Ok(())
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
/// Returns the resolved extraction directory path.
#[tauri::command]
pub async fn extract_archive(
    app: tauri::AppHandle,
    path: String,
    target_dir: Option<String>,
    selected_entries: Option<Vec<String>>,
    password: Option<String>,
) -> Result<String, ArchiveError> {
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || {
        let archive_path = PathBuf::from(&path);
        let dest = match target_dir {
            Some(dir) if !dir.trim().is_empty() => PathBuf::from(dir),
            _ => unique_extract_dir(&archive_path),
        };
        extract_archive_blocking(
            &archive_path,
            &dest,
            selected_entries.as_deref(),
            password.as_deref(),
            |percent| {
                let _ = app_handle.emit("archive-progress", ArchiveProgress { percent });
            },
        )?;
        Ok(dest.to_string_lossy().into_owned())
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

        // Full extraction into unique_extract_dir ("bundle" then "bundle (2)")
        let dest1 = unique_extract_dir(&archive);
        assert_eq!(dest1.file_name().unwrap(), "bundle");
        extract_archive_blocking(&archive, &dest1, None, Some("Pw!123"), |_| {}).unwrap();
        assert!(dest1.join("alpha.txt").is_file());

        let dest2 = unique_extract_dir(&archive);
        assert_eq!(dest2.file_name().unwrap(), "bundle (2)");
    }
}
