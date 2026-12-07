use std::ffi::OsStr;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tempfile::{NamedTempFile, TempPath};

use crate::archive::pack::{
    common_ancestor_dir, execute_7z_pack, verify_archive, ArchiveFormat, ArchiveProgress,
    PackOptions,
};
use crate::archive::ArchiveError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum DestinationMode {
    AnotherFolder {
        target_dir: String,
    },
    RenameOmega,
    ReplaceOriginals {
        #[serde(default)]
        allow_permanent_delete: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchItemInput {
    pub original_path: String,
    /// Validated temp file from media optimization, or `None` if kept original / doc-only.
    pub optimized_path: Option<String>,
    /// `true` when Anti-Inflation or passthrough kept the original file intact.
    pub kept_original: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceStamp {
    canonical_path: PathBuf,
    bytes: u64,
    modified: std::time::SystemTime,
    created: Option<std::time::SystemTime>,
    #[cfg(unix)]
    inode: (u64, u64),
}

pub(super) fn source_stamp(path: &Path) -> std::io::Result<SourceStamp> {
    let metadata = std::fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Not a regular file"));
    }
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(SourceStamp {
        canonical_path: path.canonicalize()?,
        bytes: metadata.len(),
        modified: metadata.modified()?,
        created: metadata.created().ok(),
        #[cfg(unix)]
        inode: (metadata.dev(), metadata.ino()),
    })
}

#[tauri::command]
pub async fn snapshot_batch_sources(paths: Vec<String>) -> Result<HashMap<String, SourceStamp>, ArchiveError> {
    tokio::task::spawn_blocking(move || paths.into_iter().map(|path| {
        let stamp = source_stamp(Path::new(&path))
            .map_err(|err| ArchiveError::InvalidInput(format!("{path}: {err}")))?;
        Ok((path, stamp))
    }).collect())
    .await
    .map_err(|err| ArchiveError::Execution(err.to_string()))?
}

fn check_source(path: &Path, stamps: Option<&HashMap<String, SourceStamp>>) -> Result<(), ArchiveError> {
    if let Some(stamps) = stamps {
        let current = source_stamp(path).ok();
        if current.is_none() || stamps.get(path.to_string_lossy().as_ref()) != current.as_ref() {
            return Err(ArchiveError::InvalidInput(format!("Original changed during processing: {}", path.display())));
        }
    }
    Ok(())
}

pub(super) fn check_moved_source(original: &Path, backup: &Path, stamps: Option<&HashMap<String, SourceStamp>>) -> Result<(), ArchiveError> {
    let Some(expected) = stamps.and_then(|stamps| stamps.get(original.to_string_lossy().as_ref())) else {
        return Ok(());
    };
    let mut actual = source_stamp(backup)?;
    actual.canonical_path.clone_from(&expected.canonical_path);
    if &actual != expected {
        return Err(ArchiveError::InvalidInput(format!("Original changed during processing: {}", original.display())));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FinalizeItemResult {
    pub original_path: String,
    pub final_path: String,
    pub status: String,
    #[serde(default)]
    pub recovery_path: Option<String>,
    #[serde(default)]
    pub trash_unavailable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermanentDeleteRequestItem {
    pub original_path: String,
    pub final_path: String,
    pub recovery_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveOutputInfo {
    pub path: String,
    pub size_bytes: u64,
    pub format: ArchiveFormat,
    pub item_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveGroupInput {
    pub items: Vec<BatchItemInput>,
    pub pack_options: PackOptions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FinalizeResult {
    pub archive_path: Option<String>,
    pub archive_size_bytes: Option<u64>,
    #[serde(default)]
    pub archives: Vec<ArchiveOutputInfo>,
    pub items: Vec<FinalizeItemResult>,
    pub replacement_error: Option<String>,
}

/// Computes a non-colliding `<stem>_omega.<ext>` (then `_omega (2)`, `_omega (3)`, ...) in `original_path`'s directory.
pub fn unique_omega_path(original_path: &Path, new_ext: Option<&str>) -> PathBuf {
    let parent = original_path.parent().unwrap_or_else(|| Path::new("."));
    let stem = original_path
        .file_stem()
        .and_then(OsStr::to_str)
        .unwrap_or("output");
    let ext = new_ext
        .filter(|e| !e.is_empty())
        .or_else(|| original_path.extension().and_then(OsStr::to_str));

    let make_name = |suffix: &str| -> PathBuf {
        let filename = match ext {
            Some(e) => format!("{stem}{suffix}.{e}"),
            None => format!("{stem}{suffix}"),
        };
        parent.join(filename)
    };

    let first = make_name("_omega");
    if !first.exists() {
        return first;
    }

    let mut idx = 2u32;
    loop {
        let candidate = make_name(&format!("_omega ({idx})"));
        if !candidate.exists() {
            return candidate;
        }
        idx += 1;
    }
}

/// Computes a non-colliding path `<dir>/<stem>[.<ext>]`, appending ` (2)`, ` (3)`, ... if needed.
pub fn unique_suffixed_path(dir: &Path, stem: &str, ext: Option<&str>) -> PathBuf {
    let make_path = |suffix: &str| -> PathBuf {
        let filename = match ext.filter(|e| !e.is_empty()) {
            Some(e) => format!("{stem}{suffix}.{e}"),
            None => format!("{stem}{suffix}"),
        };
        dir.join(filename)
    };

    let first = make_path("");
    if !first.exists() {
        return first;
    }

    let mut idx = 2u32;
    loop {
        let candidate = make_path(&format!(" ({idx})"));
        if !candidate.exists() {
            return candidate;
        }
        idx += 1;
    }
}

/// Computes a non-colliding extraction folder `<archive_dir>/<archive_stem>` (or ` (2)`, ` (3)`).
pub fn unique_extract_dir(archive_path: &Path) -> PathBuf {
    let parent = archive_path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = archive_path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("extracted");
    let stem = strip_archive_ext(file_name.strip_suffix(".001").unwrap_or(file_name));
    unique_suffixed_path(parent, stem, None)
}

fn atomic_copy_file(src: &Path, dst: &Path) -> Result<(), ArchiveError> {
    let parent = dst.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let mut tmp = NamedTempFile::new_in(parent)?;
    {
        let mut reader = std::fs::File::open(src)?;
        std::io::copy(&mut reader, tmp.as_file_mut())?;
        tmp.as_file_mut().sync_all()?;
    }
    tmp.persist_noclobber(dst).map_err(|e| ArchiveError::Io(e.error))?;
    Ok(())
}

fn move_file_atomic_or_copy(src: &Path, dst: &Path) -> Result<(), ArchiveError> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::hard_link(src, dst).is_err() {
        atomic_copy_file(src, dst)?;
    }
    let _ = std::fs::remove_file(src);
    Ok(())
}

fn split_volume_name(archive: &Path, number: usize) -> PathBuf {
    let mut name = archive.as_os_str().to_os_string();
    name.push(format!(".{number:03}"));
    PathBuf::from(name)
}

fn volume_number(name: &str) -> Option<(&str, usize)> {
    let (base, suffix) = name.rsplit_once('.')?;
    if suffix.len() < 3 || !suffix.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    suffix.parse().ok().map(|number| (base, number))
}

fn unique_volume_base(dir: &Path, stem: &str, ext: &str, rename: bool) -> Result<PathBuf, ArchiveError> {
    let mut reserved = HashSet::new();
    match std::fs::read_dir(dir) {
        Ok(entries) => {
            for entry in entries {
                let name = entry?.file_name().to_string_lossy().to_lowercase();
                if let Some((base, _)) = volume_number(&name) {
                    reserved.insert(base.to_owned());
                }
                reserved.insert(name);
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let stem = if rename { format!("{stem}_omega") } else { stem.to_owned() };
    for index in 1.. {
        let name = if index == 1 { format!("{stem}.{ext}") } else { format!("{stem} ({index}).{ext}") };
        if !reserved.contains(&name.to_lowercase()) {
            return Ok(dir.join(name));
        }
    }
    unreachable!()
}

fn move_to_trash(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if Path::new("/.flatpak-info").is_file() {
        let output = std::process::Command::new("gio")
            .args(["trash", "--"])
            .arg(path)
            .output()
            .map_err(|err| err.to_string())?;
        if output.status.success() {
            return Ok(());
        }
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    trash::delete(path).map_err(|err| err.to_string())
}

fn trash_or_delete(path: &Path, allow_permanent_delete: bool) -> Result<&'static str, ArchiveError> {
    if !path.exists() {
        return Ok("original_missing");
    }
    match move_to_trash(path) {
        Ok(()) => Ok("original_trashed"),
        Err(err) => {
            if allow_permanent_delete {
                std::fs::remove_file(path)?;
                Ok("original_deleted")
            } else {
                Err(ArchiveError::TrashUnavailable {
                    path: path.to_string_lossy().into_owned(),
                    reason: err,
                })
            }
        }
    }
}

fn validated_optimized_path(item: &BatchItemInput) -> Result<Option<PathBuf>, ArchiveError> {
    if item.kept_original {
        return Ok(None);
    }
    let Some(opt_str) = item.optimized_path.as_deref() else {
        return Ok(None);
    };
    let opt = PathBuf::from(opt_str);
    if !opt.is_file() {
        return Err(ArchiveError::InvalidInput(format!(
            "Optimized output file missing: {}",
            opt.display()
        )));
    }
    if std::fs::metadata(&opt)?.len() == 0 {
        return Err(ArchiveError::InvalidInput(format!(
            "Optimized output file is empty: {}",
            opt.display()
        )));
    }
    Ok(Some(opt))
}

fn strip_archive_ext(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    for suffix in [".tar.zst", ".tzst", ".zst", ".7z", ".zip"] {
        if lower.ends_with(suffix) && name.len() > suffix.len() {
            return &name[..name.len() - suffix.len()];
        }
    }
    name
}

pub(super) fn archive_output_name(
    raw: Option<&str>,
    default_stem: &str,
    format: crate::archive::pack::ArchiveFormat,
    single: bool,
    inner_extension: Option<&str>,
) -> Result<(String, &'static str), ArchiveError> {
    use crate::archive::pack::ArchiveFormat;
    let raw = raw.map(str::trim).filter(|name| !name.is_empty());
    let mut stem = raw.map(strip_archive_ext).unwrap_or(default_stem).to_string();
    let device = stem.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            device.strip_prefix(prefix).is_some_and(|number| matches!(number, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"))
        });
    if stem.is_empty() || stem.ends_with(['.', ' ']) || reserved
        || stem.chars().any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
    {
        return Err(ArchiveError::InvalidInput("Invalid archive file name".into()));
    }
    let extension = if format == ArchiveFormat::Zstd && single {
        if let Some(inner) = inner_extension.filter(|value| !value.is_empty()) {
            if !raw.is_some_and(|value| value.to_ascii_lowercase().ends_with(".zst"))
                && !stem.ends_with(&format!(".{inner}"))
            {
                stem.push('.');
                stem.push_str(inner);
            }
        }
        "zst"
    } else if format == ArchiveFormat::Zstd {
        "tar.zst"
    } else {
        format.extension()
    };
    if stem.encode_utf16().count() + extension.len() + 1 > 240 {
        return Err(ArchiveError::InvalidInput("Archive file name is too long".into()));
    }
    Ok((stem, extension))
}

#[tauri::command]
pub fn preview_archive_name(
    name: String,
    format: crate::archive::pack::ArchiveFormat,
    single: bool,
    inner_extension: Option<String>,
    target_directory: Option<String>,
    volumes: Option<bool>,
) -> Result<String, ArchiveError> {
    let (stem, extension) = archive_output_name(
        Some(&name), "OmegaPack", format, single, inner_extension.as_deref(),
    )?;
    let target = match (target_directory, volumes.unwrap_or(false)) {
        (Some(dir), true) => split_volume_name(&unique_volume_base(Path::new(&dir), &stem, extension, false)?, 1),
        (Some(dir), false) => unique_suffixed_path(Path::new(&dir), &stem, Some(extension)),
        (None, true) => split_volume_name(Path::new(&format!("{stem}.{extension}")), 1),
        (None, false) => PathBuf::from(format!("{stem}.{extension}")),
    };
    Ok(target.file_name().unwrap_or_default().to_string_lossy().into_owned())
}

fn item_transfer_weight(item: &BatchItemInput) -> u64 {
    let path = if !item.kept_original {
        item.optimized_path
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&item.original_path)
    } else {
        &item.original_path
    };
    std::fs::metadata(path).map(|m| m.len().max(1)).unwrap_or(1)
}

fn emit_loose_step<F>(
    idx: usize,
    weights: &[u64],
    total_weight: u64,
    done_weight: &mut u64,
    last_pct: &mut u8,
    on_progress: &mut F,
) where
    F: FnMut(u8),
{
    *done_weight = done_weight.saturating_add(weights.get(idx).copied().unwrap_or(1));
    let pct = ((*done_weight * 100) / total_weight.max(1)).min(100) as u8;
    if pct != *last_pct {
        *last_pct = pct;
        on_progress(pct);
    }
}

fn finalize_loose_files<F>(
    items: &[BatchItemInput],
    mode: &DestinationMode,
    on_progress: F,
    stamps: Option<&HashMap<String, SourceStamp>>,
) -> Result<FinalizeResult, ArchiveError>
where
    F: FnMut(u8) + Send,
{
    finalize_loose_files_with_removal(items, mode, on_progress, stamps,
        |original, _, permanent| trash_or_delete(original, permanent))
}

fn finalize_loose_files_with_removal<F>(
    items: &[BatchItemInput],
    mode: &DestinationMode,
    mut on_progress: F,
    stamps: Option<&HashMap<String, SourceStamp>>,
    remove_original: impl Fn(&Path, &Path, bool) -> Result<&'static str, ArchiveError>,
) -> Result<FinalizeResult, ArchiveError>
where
    F: FnMut(u8) + Send,
{
    let orig_paths: Vec<PathBuf> = items.iter().map(|i| PathBuf::from(&i.original_path)).collect();
    let common_base = common_ancestor_dir(&orig_paths);
    let mut results = Vec::with_capacity(items.len());
    let mut replacement_error = None;
    let weights: Vec<u64> = items.iter().map(item_transfer_weight).collect();
    let total_weight = weights.iter().sum::<u64>().max(1);
    let mut done_weight = 0u64;
    let mut last_pct = 0u8;
    on_progress(0);

    match mode {
        DestinationMode::AnotherFolder { target_dir } => {
            let target_root = PathBuf::from(target_dir);
            std::fs::create_dir_all(&target_root)?;

            for (idx, item) in items.iter().enumerate() {
                let orig = Path::new(&item.original_path);
                let rel_parent = common_base
                    .as_ref()
                    .and_then(|base| orig.strip_prefix(base).ok())
                    .and_then(|rel| rel.parent())
                    .unwrap_or_else(|| Path::new(""));
                let dest_dir = if rel_parent.as_os_str().is_empty() {
                    target_root.clone()
                } else {
                    target_root.join(rel_parent)
                };

                let orig_stem = orig
                    .file_stem()
                    .and_then(OsStr::to_str)
                    .unwrap_or("file");

                if let Some(opt) = validated_optimized_path(item)? {
                    let ext = opt.extension().and_then(OsStr::to_str);
                    let dest = unique_suffixed_path(&dest_dir, orig_stem, ext);
                    move_file_atomic_or_copy(&opt, &dest)?;
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: dest.to_string_lossy().into_owned(),
                        status: "moved".to_string(),
                        recovery_path: None,
                        trash_unavailable: false,
                    });
                } else {
                    let ext = orig.extension().and_then(OsStr::to_str);
                    let dest = unique_suffixed_path(&dest_dir, orig_stem, ext);
                    atomic_copy_file(orig, &dest)?;
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: dest.to_string_lossy().into_owned(),
                        status: "copied".to_string(),
                        recovery_path: None,
                        trash_unavailable: false,
                    });
                }
                emit_loose_step(
                    idx,
                    &weights,
                    total_weight,
                    &mut done_weight,
                    &mut last_pct,
                    &mut on_progress,
                );
            }
        }

        DestinationMode::RenameOmega => {
            for (idx, item) in items.iter().enumerate() {
                let orig = Path::new(&item.original_path);
                if let Some(opt) = validated_optimized_path(item)? {
                    let new_ext = opt.extension().and_then(OsStr::to_str);
                    let dest = unique_omega_path(orig, new_ext);
                    move_file_atomic_or_copy(&opt, &dest)?;
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: dest.to_string_lossy().into_owned(),
                        status: "moved".to_string(),
                        recovery_path: None,
                        trash_unavailable: false,
                    });
                } else {
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: item.original_path.clone(),
                        status: "kept_original".to_string(),
                        recovery_path: None,
                        trash_unavailable: false,
                    });
                }
                emit_loose_step(
                    idx,
                    &weights,
                    total_weight,
                    &mut done_weight,
                    &mut last_pct,
                    &mut on_progress,
                );
            }
        }

        DestinationMode::ReplaceOriginals {
            allow_permanent_delete,
        } => {
            for (idx, item) in items.iter().enumerate() {
                if item.kept_original || item.optimized_path.is_none() {
                    // Spec 8.3: items where Anti-Inflation kept the original are never touched.
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: item.original_path.clone(),
                        status: "kept_original".to_string(),
                        recovery_path: None,
                        trash_unavailable: false,
                    });
                    emit_loose_step(
                        idx,
                        &weights,
                        total_weight,
                        &mut done_weight,
                        &mut last_pct,
                        &mut on_progress,
                    );
                    continue;
                }

                let orig = Path::new(&item.original_path);
                let opt_str = item.optimized_path.as_deref().unwrap_or_default();
                let opt = Path::new(opt_str);

                let orig_dir = orig.parent().unwrap_or_else(|| Path::new("."));
                let orig_stem = orig
                    .file_stem()
                    .and_then(OsStr::to_str)
                    .unwrap_or("output");
                let opt_ext = opt.extension().and_then(OsStr::to_str);
                let desired_target = match opt_ext {
                    Some(e) if !e.is_empty() => orig_dir.join(format!("{orig_stem}.{e}")),
                    _ => orig_dir.join(orig_stem),
                };

                let mut result = FinalizeItemResult {
                    original_path: item.original_path.clone(),
                    final_path: item.original_path.clone(),
                    status: "original_left".to_string(),
                    recovery_path: None,
                    trash_unavailable: false,
                };
                let attempt = (|| -> Result<(), ArchiveError> {
                    let valid_opt = validated_optimized_path(item)?.ok_or_else(|| {
                        ArchiveError::InvalidInput("Missing optimized path".to_string())
                    })?;
                    check_source(orig, stamps)?;
                    let same_target = desired_target == orig || (cfg!(windows) &&
                        desired_target.to_string_lossy().eq_ignore_ascii_case(&orig.to_string_lossy()));
                    if !same_target {
                        let final_target = unique_suffixed_path(orig_dir, orig_stem, opt_ext);
                        move_file_atomic_or_copy(&valid_opt, &final_target)?;
                        result.final_path = final_target.to_string_lossy().into_owned();
                        check_source(orig, stamps)?;
                        match remove_original(orig, &final_target, *allow_permanent_delete) {
                            Ok(status) => result.status = status.into(),
                            Err(err) => {
                                if matches!(err, ArchiveError::TrashUnavailable { .. }) {
                                    result.recovery_path = Some(item.original_path.clone());
                                    result.trash_unavailable = true;
                                }
                                return Err(err);
                            }
                        }
                    } else {
                        // Keep the original recoverable until the final name has been published.
                        let original_name = orig.file_name().ok_or_else(|| {
                            ArchiveError::InvalidInput(item.original_path.clone())
                        })?;
                        let recovery_dir = tempfile::Builder::new()
                            .prefix(".omega-recovery-").tempdir_in(orig_dir)?.keep();
                        let backup = recovery_dir.join(original_name);
                        if let Err(error) = std::fs::rename(orig, &backup) {
                            let _ = std::fs::remove_dir(&recovery_dir);
                            return Err(error.into());
                        }
                        let publish = check_moved_source(orig, &backup, stamps)
                            .and_then(|_| move_file_atomic_or_copy(&valid_opt, orig));
                        if let Err(error) = publish {
                            if move_file_atomic_or_copy(&backup, orig).is_err() {
                                result.status = "original_recoverable".into();
                                result.recovery_path = Some(backup.to_string_lossy().into_owned());
                                return Err(ArchiveError::Execution(format!(
                                    "{error}. Original saved in {}", recovery_dir.display()
                                )));
                            }
                            let _ = std::fs::remove_dir(&recovery_dir);
                            return Err(error);
                        }
                        match remove_original(&backup, orig, *allow_permanent_delete) {
                            Ok(status) => {
                                result.status = status.into();
                                let _ = std::fs::remove_dir(&recovery_dir);
                            }
                            Err(error) => {
                                result.status = "original_recoverable".into();
                                result.recovery_path = Some(backup.to_string_lossy().into_owned());
                                result.trash_unavailable =
                                    matches!(error, ArchiveError::TrashUnavailable { .. });
                                return Err(ArchiveError::Execution(format!(
                                    "{error}. Original saved in {}", recovery_dir.display()
                                )));
                            }
                        }
                    }
                    Ok(())
                })();
                if let Err(error) = attempt {
                    replacement_error.get_or_insert_with(String::new).push_str(
                        &format!("{}: {error}\n", item.original_path),
                    );
                }
                results.push(result);
                emit_loose_step(
                    idx,
                    &weights,
                    total_weight,
                    &mut done_weight,
                    &mut last_pct,
                    &mut on_progress,
                );
            }
        }
    }

    if last_pct != 100 {
        on_progress(100);
    }

    Ok(FinalizeResult {
        archive_path: None,
        archive_size_bytes: None,
        archives: Vec::new(),
        items: results,
        replacement_error,
    })
}

fn write_split_archive(
    inputs: &[PathBuf],
    base: &Path,
    extension: &str,
    opts: &PackOptions,
    max_size: u64,
    mut on_progress: impl FnMut(u8) + Send,
) -> Result<(u64, usize), ArchiveError> {
    let target = base.parent().unwrap_or_else(|| Path::new("."));
    let staging = tempfile::Builder::new().prefix(".omega-vol-").tempdir_in(target)?;
    let file_name = format!("archive.{extension}");
    let archive = staging.path().join(&file_name);
    execute_7z_pack(inputs, &archive, opts, |pct| {
        on_progress((u16::from(pct.min(100)) * 8 / 10) as u8);
    })?;

    let mut volumes = Vec::new();
    for entry in std::fs::read_dir(staging.path())? {
        let entry = entry?;
        if let Some((name, number)) = volume_number(&entry.file_name().to_string_lossy()) {
            if name == file_name {
                volumes.push((number, entry.path()));
            }
        }
    }
    volumes.sort_unstable_by_key(|(number, _)| *number);
    let mut size = 0;
    if volumes.is_empty() {
        return Err(ArchiveError::Execution("7-Zip produced no volumes".into()));
    }
    for (index, (number, path)) in volumes.iter().enumerate() {
        let file = std::fs::File::options().write(true).open(path)?;
        let len = file.metadata()?.len();
        if *number != index + 1 || len == 0 || len > max_size {
            return Err(ArchiveError::Execution("7-Zip produced an invalid volume set".into()));
        }
        file.sync_all()?;
        size += len;
    }
    verify_archive(&volumes[0].1, opts.password.as_deref().filter(|pw| !pw.is_empty()), |pct| {
        on_progress(80 + pct.min(100) / 6);
    })?;

    // Publish .001 last so the archive appears only once every other volume is ready.
    let mut published = Vec::with_capacity(volumes.len());
    let result = (|| -> Result<(), ArchiveError> {
        for (number, path) in volumes.iter().rev() {
            if crate::media::anti_inflation::is_processing_cancelled() {
                return Err(ArchiveError::Cancelled);
            }
            let dst = split_volume_name(base, *number);
            TempPath::try_from_path(path.clone())?
                .persist_noclobber(&dst)
                .map_err(|error| ArchiveError::Io(error.error))?;
            published.push(dst);
        }
        Ok(())
    })();
    if let Err(error) = result {
        for path in published {
            let _ = std::fs::remove_file(path);
        }
        return Err(error);
    }
    Ok((size, volumes.len()))
}

fn finalize_packed_archive<F>(
    items: &[BatchItemInput],
    pack_opts: &PackOptions,
    mode: &DestinationMode,
    mut on_progress: F,
    mut remove_original: impl FnMut(&Path, bool) -> Result<&'static str, ArchiveError>,
) -> Result<FinalizeResult, ArchiveError>
where
    F: FnMut(u8) + Send,
{
    if items.is_empty() {
        return Err(ArchiveError::InvalidInput(
            "No items provided for packaging".to_string(),
        ));
    }

    let orig_paths: Vec<PathBuf> = items.iter().map(|i| PathBuf::from(&i.original_path)).collect();
    let common_base = common_ancestor_dir(&orig_paths);
    let staging_dir = tempfile::Builder::new()
        .prefix("omegacom-pack-stage-")
        .tempdir()?;

    let mut pack_inputs = Vec::with_capacity(items.len());
    let mut temp_to_cleanup = Vec::new();

    for item in items {
        let orig = Path::new(&item.original_path);
        let rel_parent = common_base
            .as_ref()
            .and_then(|base| orig.strip_prefix(base).ok())
            .and_then(|rel| rel.parent())
            .unwrap_or_else(|| Path::new(""));
        let orig_stem = orig
            .file_stem()
            .and_then(OsStr::to_str)
            .unwrap_or("file");

        let (src_file, ext) = if let Some(opt) = validated_optimized_path(item)? {
            temp_to_cleanup.push(opt.clone());
            let ext = opt
                .extension()
                .and_then(OsStr::to_str)
                .map(str::to_owned);
            (opt, ext)
        } else {
            if !orig.exists() {
                return Err(ArchiveError::InvalidInput(format!(
                    "Input path does not exist: {}",
                    orig.display()
                )));
            }
            let ext = orig
                .extension()
                .and_then(OsStr::to_str)
                .map(str::to_owned);
            (orig.to_path_buf(), ext)
        };

        let stage_subdir = if rel_parent.as_os_str().is_empty() {
            staging_dir.path().to_path_buf()
        } else {
            staging_dir.path().join(rel_parent)
        };
        std::fs::create_dir_all(&stage_subdir)?;
        if src_file.is_dir() {
            pack_inputs.push(src_file);
        } else {
            let staged_path = unique_suffixed_path(&stage_subdir, orig_stem, ext.as_deref());
            if std::fs::hard_link(&src_file, &staged_path).is_err() {
                std::fs::copy(&src_file, &staged_path)?;
            }
            pack_inputs.push(staged_path);
        }
    }

    let default_stem = if items.len() == 1 {
        Path::new(&items[0].original_path)
            .file_stem()
            .and_then(OsStr::to_str)
            .unwrap_or("OmegaCompress_Pacote")
            .to_string()
    } else {
        "OmegaCompress_Pacote".to_string()
    };

    let single_file = pack_inputs.len() == 1 && pack_inputs[0].is_file();
    let inner_extension = if single_file {
        pack_inputs[0].extension().and_then(OsStr::to_str)
    } else {
        None
    };
    let (base_stem, ext) = archive_output_name(
        pack_opts.archive_name.as_deref(), &default_stem, pack_opts.format, single_file, inner_extension,
    )?;
    let default_parent = common_ancestor_dir(&orig_paths)
        .or_else(|| orig_paths.first().and_then(|p| p.parent().map(Path::to_path_buf)))
        .unwrap_or_else(|| PathBuf::from("."));

    let (target_dir, final_archive_path) = match mode {
        DestinationMode::AnotherFolder { target_dir } => {
            let dir = PathBuf::from(target_dir);
            let final_path = unique_suffixed_path(&dir, &base_stem, Some(ext));
            (dir, final_path)
        }
        DestinationMode::RenameOmega => {
            let dummy = default_parent.join(format!("{base_stem}.{ext}"));
            let final_path = unique_omega_path(&dummy, Some(ext));
            (default_parent.clone(), final_path)
        }
        DestinationMode::ReplaceOriginals { .. } => {
            let final_path = unique_suffixed_path(&default_parent, &base_stem, Some(ext));
            (default_parent.clone(), final_path)
        }
    };

    std::fs::create_dir_all(&target_dir)?;

    if crate::media::anti_inflation::is_processing_cancelled() {
        return Err(ArchiveError::Cancelled);
    }

    let replacing = matches!(mode, DestinationMode::ReplaceOriginals { .. });
    let (final_archive_path, archive_len, volume_count) = if let Some(max_size) = pack_opts.volume_size_bytes {
        let base = unique_volume_base(&target_dir, &base_stem, ext, matches!(mode, DestinationMode::RenameOmega))?;
        let (length, count) = write_split_archive(&pack_inputs, &base, ext, pack_opts, max_size, &mut on_progress)?;
        if !replacing {
            on_progress(100);
        }
        (split_volume_name(&base, 1), length, Some(count))
    } else {
        let length = write_single_archive(&pack_inputs, &final_archive_path, ext, pack_opts, replacing, &mut on_progress)?;
        (final_archive_path, length, None)
    };

    for tmp in temp_to_cleanup {
        let _ = std::fs::remove_file(tmp);
    }

    let final_archive_str = final_archive_path.to_string_lossy().into_owned();
    let mut replacement_error = None;
    let mut trash_unavailable_seen = false;
    let item_results = items
        .iter()
        .map(|item| {
            let (status, recovery_path, trash_unavailable) = match mode {
                DestinationMode::ReplaceOriginals { allow_permanent_delete }
                    if replacement_error.is_none() =>
                {
                    match remove_original(Path::new(&item.original_path), *allow_permanent_delete) {
                        Ok(status) => (status, None, false),
                        Err(err) => {
                            let is_trash_unavail =
                                matches!(err, ArchiveError::TrashUnavailable { .. });
                            if is_trash_unavail {
                                trash_unavailable_seen = true;
                            }
                            replacement_error = Some(format!("{}: {err}", item.original_path));
                            (
                                "original_left",
                                is_trash_unavail.then(|| item.original_path.clone()),
                                is_trash_unavail,
                            )
                        }
                    }
                }
                DestinationMode::ReplaceOriginals { .. } => (
                    "original_left",
                    trash_unavailable_seen.then(|| item.original_path.clone()),
                    trash_unavailable_seen,
                ),
                _ => ("packed", None, false),
            };
            FinalizeItemResult {
                original_path: item.original_path.clone(),
                final_path: final_archive_str.clone(),
                status: status.to_string(),
                recovery_path,
                trash_unavailable,
            }
        })
        .collect();

    if replacing {
        on_progress(100);
    }

    let archives = vec![ArchiveOutputInfo {
        path: final_archive_str.clone(),
        size_bytes: archive_len,
        format: pack_opts.format,
        item_count: items.len(),
        volume_count,
    }];

    Ok(FinalizeResult {
        archive_path: Some(final_archive_str),
        archive_size_bytes: Some(archive_len),
        archives,
        items: item_results,
        replacement_error,
    })
}

fn write_single_archive(
    pack_inputs: &[PathBuf],
    final_archive_path: &Path,
    ext: &str,
    pack_opts: &PackOptions,
    replacing: bool,
    mut on_progress: impl FnMut(u8) + Send,
) -> Result<u64, ArchiveError> {
    let target_dir = final_archive_path.parent().unwrap_or_else(|| Path::new("."));
    // Build archive at a temporary filename in the SAME directory, then rename atomically.
    let tmp_archive = target_dir.join(format!(
        ".omegacom_tmp_{}_{}.{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
        ext
    ));

    execute_7z_pack(pack_inputs, &tmp_archive, pack_opts, |percent| {
        on_progress(if replacing {
            (u16::from(percent.min(100)) * 9 / 10) as u8
        } else {
            percent
        });
    })?;

    if crate::media::anti_inflation::is_processing_cancelled() {
        let _ = std::fs::remove_file(&tmp_archive);
        return Err(ArchiveError::Cancelled);
    }

    let archive_len = std::fs::metadata(&tmp_archive)?.len();
    if archive_len == 0 {
        let _ = std::fs::remove_file(&tmp_archive);
        return Err(ArchiveError::SevenZipFailed {
            code: None,
            message: "Created archive is empty".to_string(),
        });
    }

    if replacing {
        let password = pack_opts.password.as_deref().filter(|password| {
            pack_opts.format.supports_password() && !password.is_empty()
        });
        if let Err(err) = verify_archive(&tmp_archive, password, |percent| {
            on_progress(90 + percent.min(100) / 11);
        }) {
            let _ = std::fs::remove_file(&tmp_archive);
            return Err(err);
        }
    }

    if crate::media::anti_inflation::is_processing_cancelled() {
        let _ = std::fs::remove_file(&tmp_archive);
        return Err(ArchiveError::Cancelled);
    }

    if let Err(err) = move_file_atomic_or_copy(&tmp_archive, final_archive_path) {
        let _ = std::fs::remove_file(&tmp_archive);
        return Err(err);
    }

    Ok(archive_len)
}

/// Finalizes a mixed batch containing optional loose items plus one or more archive groups.
pub fn finalize_mixed_batch_blocking<F>(
    loose_items: &[BatchItemInput],
    archive_groups: &[ArchiveGroupInput],
    destination_mode: &DestinationMode,
    mut on_progress: F,
    stamps: Option<&HashMap<String, SourceStamp>>,
) -> Result<FinalizeResult, ArchiveError>
where
    F: FnMut(u8) + Send,
{
    let non_empty_groups: Vec<&ArchiveGroupInput> = archive_groups
        .iter()
        .filter(|g| !g.items.is_empty())
        .collect();

    if loose_items.is_empty() && non_empty_groups.len() == 1 {
        let g = non_empty_groups[0];
        return if matches!(destination_mode, DestinationMode::ReplaceOriginals { .. }) {
            finalize_packed_archive(
                &g.items,
                &g.pack_options,
                destination_mode,
                on_progress,
                |path, permanent| {
                    check_source(path, stamps)?;
                    trash_or_delete(path, permanent)
                },
            )
        } else {
            finalize_packed_archive(&g.items, &g.pack_options, destination_mode, on_progress, trash_or_delete)
        };
    }

    if non_empty_groups.is_empty() {
        return finalize_loose_files(loose_items, destination_mode, on_progress, stamps);
    }

    let loose_weight: u64 = loose_items.iter().map(item_transfer_weight).sum();
    let group_weights: Vec<u64> = non_empty_groups
        .iter()
        .map(|g| g.items.iter().map(item_transfer_weight).sum::<u64>().max(1))
        .collect();
    let total_weight = loose_weight
        .saturating_add(group_weights.iter().sum::<u64>())
        .max(1);

    let mut done_weight = 0u64;
    let mut last_pct = 0u8;
    on_progress(0);

    let mut all_archives: Vec<ArchiveOutputInfo> = Vec::with_capacity(non_empty_groups.len());
    let mut all_items: Vec<FinalizeItemResult> =
        Vec::with_capacity(loose_items.len() + non_empty_groups.iter().map(|g| g.items.len()).sum::<usize>());
    let mut combined_replacement_error: Option<String> = None;

    if !loose_items.is_empty() {
        let slice_weight = loose_weight.max(1);
        let res = finalize_loose_files(
            loose_items,
            destination_mode,
            |pct| {
                let weighted = done_weight
                    .saturating_add(slice_weight.saturating_mul(u64::from(pct.min(100))) / 100);
                let overall = ((weighted.saturating_mul(100)) / total_weight).min(100) as u8;
                if overall != last_pct {
                    last_pct = overall;
                    on_progress(overall);
                }
            },
            stamps,
        )?;
        done_weight = done_weight.saturating_add(slice_weight);
        all_items.extend(res.items);
        if let Some(err) = res.replacement_error {
            combined_replacement_error
                .get_or_insert_with(String::new)
                .push_str(&err);
        }
    }

    for (g, g_weight) in non_empty_groups.iter().zip(group_weights.iter().copied()) {
        if crate::media::anti_inflation::is_processing_cancelled() {
            return Err(ArchiveError::Cancelled);
        }
        let mut group_cb = |pct: u8| {
            let weighted = done_weight
                .saturating_add(g_weight.saturating_mul(u64::from(pct.min(100))) / 100);
            let overall = ((weighted.saturating_mul(100)) / total_weight).min(100) as u8;
            if overall != last_pct {
                last_pct = overall;
                on_progress(overall);
            }
        };
        let res = if matches!(destination_mode, DestinationMode::ReplaceOriginals { .. }) {
            finalize_packed_archive(
                &g.items,
                &g.pack_options,
                destination_mode,
                &mut group_cb,
                |path, permanent| {
                    check_source(path, stamps)?;
                    trash_or_delete(path, permanent)
                },
            )?
        } else {
            finalize_packed_archive(&g.items, &g.pack_options, destination_mode, &mut group_cb, trash_or_delete)?
        };
        done_weight = done_weight.saturating_add(g_weight);
        all_archives.extend(res.archives);
        all_items.extend(res.items);
        if let Some(err) = res.replacement_error {
            let slot = combined_replacement_error.get_or_insert_with(String::new);
            if !slot.is_empty() && !slot.ends_with('\n') {
                slot.push('\n');
            }
            slot.push_str(&err);
        }
    }

    if last_pct != 100 {
        on_progress(100);
    }

    let archive_path = all_archives.first().map(|a| a.path.clone());
    let archive_size_bytes = if loose_items.is_empty() && !all_archives.is_empty() {
        Some(all_archives.iter().map(|a| a.size_bytes).sum())
    } else {
        None
    };

    Ok(FinalizeResult {
        archive_path,
        archive_size_bytes,
        archives: all_archives,
        items: all_items,
        replacement_error: combined_replacement_error,
    })
}

/// Blocking implementation of `finalize_batch_output` (callable directly in tests).
pub fn finalize_batch_output_blocking<F>(
    items: &[BatchItemInput],
    pack_options: Option<&PackOptions>,
    destination_mode: &DestinationMode,
    on_progress: F,
) -> Result<FinalizeResult, ArchiveError>
where
    F: FnMut(u8) + Send,
{
    match pack_options {
        Some(opts) => finalize_packed_archive(items, opts, destination_mode, on_progress, trash_or_delete),
        None => finalize_loose_files(items, destination_mode, on_progress, None),
    }
}

/// Permanently deletes originals/recovery backups whose Recycle Bin move failed.
pub fn permanently_delete_recoverable_originals_blocking(
    items: &[PermanentDeleteRequestItem],
    source_stamps: Option<&HashMap<String, SourceStamp>>,
) -> Result<Vec<FinalizeItemResult>, ArchiveError> {
    let mut results = Vec::with_capacity(items.len());
    for item in items {
        let orig = Path::new(&item.original_path);
        let rec = Path::new(&item.recovery_path);
        let same_path = rec == orig
            || (cfg!(windows)
                && rec
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&orig.to_string_lossy()));
        if same_path {
            check_source(orig, source_stamps)?;
        } else {
            check_moved_source(orig, rec, source_stamps)?;
        }
        if rec.exists() {
            std::fs::remove_file(rec)?;
        }
        if !same_path {
            if let Some(parent) = rec.parent() {
                if parent
                    .file_name()
                    .and_then(OsStr::to_str)
                    .is_some_and(|n| n.starts_with(".omega-recovery-"))
                {
                    let _ = std::fs::remove_dir(parent);
                }
            }
        }
        results.push(FinalizeItemResult {
            original_path: item.original_path.clone(),
            final_path: item.final_path.clone(),
            status: "original_deleted".to_string(),
            recovery_path: None,
            trash_unavailable: false,
        });
    }
    Ok(results)
}

#[tauri::command]
pub async fn permanently_delete_recoverable_originals(
    items: Vec<PermanentDeleteRequestItem>,
    source_stamps: Option<HashMap<String, SourceStamp>>,
) -> Result<Vec<FinalizeItemResult>, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        permanently_delete_recoverable_originals_blocking(&items, source_stamps.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("delete recovery task panicked: {e}")))?
}

/// Finalizes a batch: optionally packs into `.7z`/`.zip`/`.zst` (single or multiple archive groups + optional loose files), then applies the chosen atomic destination mode.
#[tauri::command]
pub async fn finalize_batch_output(
    app: tauri::AppHandle,
    items: Vec<BatchItemInput>,
    pack_options: Option<PackOptions>,
    archive_groups: Option<Vec<ArchiveGroupInput>>,
    destination_mode: DestinationMode,
    source_stamps: Option<HashMap<String, SourceStamp>>,
    delete_immediately: Option<bool>,
) -> Result<FinalizeResult, ArchiveError> {
    let immediate = delete_immediately.unwrap_or(false);
    if !immediate {
        crate::media::anti_inflation::reset_processing_cancelled();
    }
    let app_handle = app.clone();
    let res = tokio::task::spawn_blocking(move || {
        let progress = |percent| {
            let _ = app_handle.emit_to("main", "archive-progress", ArchiveProgress { percent });
        };
        if immediate {
            let stamps = source_stamps.as_ref().ok_or_else(|| {
                ArchiveError::InvalidInput("Missing original file snapshot".into())
            })?;
            if items.len() != 1 || pack_options.is_some() || archive_groups.is_some()
                || !matches!(destination_mode, DestinationMode::ReplaceOriginals { .. })
            {
                return Err(ArchiveError::InvalidInput("Immediate deletion requires one loose replacement".into()));
            }
            let item = &items[0];
            let temp = validated_optimized_path(item)?.ok_or_else(|| {
                ArchiveError::InvalidInput("Missing validated replacement file".into())
            })?;
            if !crate::media::anti_inflation::is_pending_media_temp(&temp)
                || !std::fs::symlink_metadata(&temp)?.is_file()
            {
                return Err(ArchiveError::InvalidInput("Invalid replacement file for immediate deletion".into()));
            }
            if crate::media::anti_inflation::is_processing_cancelled() {
                return Err(ArchiveError::Cancelled);
            }
            return finalize_loose_files_with_removal(&items, &destination_mode, progress, Some(stamps),
                |original, output, _| {
                    // Flush the published file before discarding the recoverable source.
                    std::fs::OpenOptions::new().write(true).open(output)?.sync_all()?;
                    if crate::media::anti_inflation::is_processing_cancelled() {
                        return Err(ArchiveError::Cancelled);
                    }
                    std::fs::remove_file(original)?;
                    Ok("original_deleted")
                });
        }
        if let Some(groups) = archive_groups.as_deref() {
            let stamps = if matches!(destination_mode, DestinationMode::ReplaceOriginals { .. }) {
                Some(source_stamps.as_ref().ok_or_else(|| {
                    ArchiveError::InvalidInput("Missing original file snapshot".into())
                })?)
            } else {
                source_stamps.as_ref()
            };
            return finalize_mixed_batch_blocking(&items, groups, &destination_mode, progress, stamps);
        }
        if let DestinationMode::ReplaceOriginals { .. } = destination_mode {
            let stamps = source_stamps.as_ref().ok_or_else(|| {
                ArchiveError::InvalidInput("Missing original file snapshot".into())
            })?;
            return match pack_options.as_ref() {
                Some(opts) => finalize_packed_archive(&items, opts, &destination_mode, progress, |path, permanent| {
                    check_source(path, Some(stamps))?;
                    trash_or_delete(path, permanent)
                }),
                None => finalize_loose_files(&items, &destination_mode, progress, Some(stamps)),
            };
        }
        finalize_batch_output_blocking(&items, pack_options.as_ref(), &destination_mode, progress)
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("finalize task panicked: {e}")))?;

    if let Err(ref err) = res {
        crate::error_log::append_entry("ERROR", "archive::finalize", None, None, &err.to_string());
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::browser::inspect_archive_blocking;
    use crate::archive::pack::ArchiveFormat;
    use tempfile::TempDir;

    #[test]
    fn changed_original_stays_in_place_during_loose_replacement() {
        let directory = TempDir::new().unwrap();
        let original = directory.path().join("original.jpg");
        let optimized = directory.path().join("optimized.jpg");
        std::fs::write(&original, b"previous contents").unwrap();
        std::fs::write(&optimized, b"smaller").unwrap();
        let original_path = original.to_string_lossy().into_owned();
        let stamps = HashMap::from([(original_path.clone(), source_stamp(&original).unwrap())]);
        std::fs::write(&original, b"new contents").unwrap();
        let item = BatchItemInput {
            original_path,
            optimized_path: Some(optimized.to_string_lossy().into_owned()),
            kept_original: false,
        };
        let result = finalize_loose_files(
            &[item],
            &DestinationMode::ReplaceOriginals { allow_permanent_delete: false },
            |_| {},
            Some(&stamps),
        ).unwrap();
        assert_eq!(result.items[0].status, "original_left");
        assert!(result.replacement_error.unwrap().contains("Original changed"));
        assert_eq!(std::fs::read(&original).unwrap(), b"new contents");
        assert!(optimized.is_file());
    }

    #[test]
    fn archive_preview_uses_final_name_rules() {
        assert_eq!(
            preview_archive_name("Fotos.zip".into(), ArchiveFormat::Zip, false, None, None, None).unwrap(),
            "Fotos.zip"
        );
        assert_eq!(
            preview_archive_name("Foto".into(), ArchiveFormat::Zstd, true, Some("jpg".into()), None, None).unwrap(),
            "Foto.jpg.zst"
        );
        assert!(preview_archive_name("NUL".into(), ArchiveFormat::Zip, false, None, None, None).is_err());
    }

    #[test]
    fn split_archive_preview_reserves_names_with_orphaned_volumes() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("Fotos.zip.002"), b"old volume").unwrap();
        std::fs::write(dir.path().join("Fotos (2).zip"), b"old unsplit archive").unwrap();
        let preview = preview_archive_name(
            "Fotos".into(),
            ArchiveFormat::Zip,
            false,
            None,
            Some(dir.path().to_string_lossy().into_owned()),
            Some(true),
        ).unwrap();
        assert_eq!(preview, "Fotos (3).zip.001");
    }

    #[test]
    fn packed_replacement_publishes_before_disposal_and_reports_partial_failure() {
        let dir = TempDir::new().unwrap();
        let archive = dir.path().join("backup.zip");
        let items = ["first.txt", "second.txt", "third.txt"].map(|name| {
            let path = dir.path().join(name);
            std::fs::write(&path, name).unwrap();
            BatchItemInput {
                original_path: path.to_string_lossy().into_owned(),
                optimized_path: None,
                kept_original: true,
            }
        });
        let mut attempts = 0;
        let result = finalize_packed_archive(
            &items,
            &PackOptions {
                format: ArchiveFormat::Zip,
                level: None,
                password: None,
                archive_name: Some("backup".into()),
                threads: None,
                volume_size_bytes: None,
            },
            &DestinationMode::ReplaceOriginals { allow_permanent_delete: false },
            |_| {},
            |path, permanent| {
                assert!(!permanent);
                assert!(archive.is_file());
                attempts += 1;
                if attempts == 1 {
                    assert_eq!(inspect_archive_blocking(&archive, None).unwrap().entries.len(), 3);
                    Ok("original_trashed")
                } else {
                    Err(ArchiveError::TrashUnavailable {
                        path: path.to_string_lossy().into_owned(),
                        reason: "simulated error".into(),
                    })
                }
            },
        ).unwrap();
        assert_eq!(attempts, 2);
        assert!(archive.is_file());
        assert_eq!(result.items[0].status, "original_trashed");
        assert_eq!(result.items[1].status, "original_left");
        assert_eq!(result.items[2].status, "original_left");
        assert!(result.replacement_error.unwrap().contains("second.txt"));
    }

    #[test]
    fn unique_omega_path_handles_collisions_and_new_extension() {
        let dir = TempDir::new().unwrap();
        let orig = dir.path().join("video.mp4");
        std::fs::write(&orig, b"orig").unwrap();

        let p1 = unique_omega_path(&orig, Some("mkv"));
        assert_eq!(p1.file_name().unwrap(), "video_omega.mkv");
        std::fs::write(&p1, b"1").unwrap();

        let p2 = unique_omega_path(&orig, Some("mkv"));
        assert_eq!(p2.file_name().unwrap(), "video_omega (2).mkv");
        std::fs::write(&p2, b"2").unwrap();

        let p3 = unique_omega_path(&orig, Some("mkv"));
        assert_eq!(p3.file_name().unwrap(), "video_omega (3).mkv");
    }

    #[test]
    fn another_folder_recreates_relative_structure_and_keeps_originals() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("src");
        let sub = src.join("sub");
        let out = dir.path().join("out");
        std::fs::create_dir_all(&sub).unwrap();

        let orig_a = src.join("foto.jpg");
        let opt_a = dir.path().join("tmp_foto.avif");
        let orig_b = sub.join("doc.txt");
        std::fs::write(&orig_a, b"jpg_bytes").unwrap();
        std::fs::write(&opt_a, b"avif_bytes").unwrap();
        std::fs::write(&orig_b, b"doc_bytes").unwrap();

        let items = vec![
            BatchItemInput {
                original_path: orig_a.to_string_lossy().into_owned(),
                optimized_path: Some(opt_a.to_string_lossy().into_owned()),
                kept_original: false,
            },
            BatchItemInput {
                original_path: orig_b.to_string_lossy().into_owned(),
                optimized_path: None,
                kept_original: true,
            },
        ];

        let mut seen_pcts = Vec::new();
        let res = finalize_batch_output_blocking(
            &items,
            None,
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |p| seen_pcts.push(p),
        )
        .unwrap();

        assert!(res.archive_path.is_none());
        assert_eq!(seen_pcts.first().copied(), Some(0));
        assert_eq!(seen_pcts.last().copied(), Some(100));
        assert!(seen_pcts.windows(2).all(|w| w[0] <= w[1]));
        assert!(out.join("foto.avif").is_file());
        assert!(out.join("sub").join("doc.txt").is_file());
        assert!(orig_a.is_file());
        assert!(orig_b.is_file());
    }

    #[test]
    fn rename_omega_skips_kept_original_and_renames_optimized() {
        let dir = TempDir::new().unwrap();
        let orig_opt = dir.path().join("clip.mp4");
        let opt_tmp = dir.path().join("tmp_clip.mkv");
        let orig_kept = dir.path().join("already_small.jpg");
        std::fs::write(&orig_opt, b"orig_mp4").unwrap();
        std::fs::write(&opt_tmp, b"smaller_mkv").unwrap();
        std::fs::write(&orig_kept, b"orig_jpg").unwrap();

        let items = vec![
            BatchItemInput {
                original_path: orig_opt.to_string_lossy().into_owned(),
                optimized_path: Some(opt_tmp.to_string_lossy().into_owned()),
                kept_original: false,
            },
            BatchItemInput {
                original_path: orig_kept.to_string_lossy().into_owned(),
                optimized_path: None,
                kept_original: true,
            },
        ];

        let res =
            finalize_batch_output_blocking(&items, None, &DestinationMode::RenameOmega, |_| {})
                .unwrap();

        assert!(dir.path().join("clip_omega.mkv").is_file());
        assert_eq!(res.items[1].status, "kept_original");
        assert_eq!(res.items[1].final_path, orig_kept.to_string_lossy());
    }

    #[test]
    fn pack_and_another_folder_creates_7z_and_cleans_temp() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("src");
        let out = dir.path().join("out");
        std::fs::create_dir_all(&src).unwrap();

        let orig = src.join("nota.txt");
        let opt = dir.path().join("tmp_media.avif");
        std::fs::write(&orig, b"texto original").unwrap();
        std::fs::write(&opt, b"avif_payload").unwrap();

        let items = vec![
            BatchItemInput {
                original_path: orig.to_string_lossy().into_owned(),
                optimized_path: None,
                kept_original: true,
            },
            BatchItemInput {
                original_path: src.join("foto.jpg").to_string_lossy().into_owned(),
                optimized_path: Some(opt.to_string_lossy().into_owned()),
                kept_original: false,
            },
        ];

        let res = finalize_batch_output_blocking(
            &items,
            Some(&PackOptions {
                format: ArchiveFormat::SevenZip,
                level: Some(7),
                password: None,
                archive_name: Some("meu_pacote".into()),
                threads: None,
                volume_size_bytes: None,
            }),
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |_| {},
        )
        .unwrap();

        let arc = PathBuf::from(res.archive_path.unwrap());
        assert!(arc.is_file());
        assert_eq!(res.archive_size_bytes, Some(std::fs::metadata(&arc).unwrap().len()));
        assert_eq!(arc.file_name().unwrap(), "meu_pacote.7z");
        assert!(!opt.exists());
        assert!(orig.is_file());

        let listing = inspect_archive_blocking(&arc, None).unwrap();
        assert!(listing.entries.iter().any(|e| e.name == "nota.txt"));
        assert!(listing.entries.iter().any(|e| e.name == "foto.avif"));
    }

    #[test]
    fn pack_zstd_single_preserves_inner_ext_and_multi_uses_tar_zst() {
        let dir = TempDir::new().unwrap();
        let out = dir.path().join("out");
        let pdf = dir.path().join("relatorio.pdf");
        let txt = dir.path().join("notas.txt");
        std::fs::write(&pdf, "PDF content ".repeat(100)).unwrap();
        std::fs::write(&txt, "TXT content ".repeat(100)).unwrap();

        let single_res = finalize_batch_output_blocking(
            &[BatchItemInput {
                original_path: pdf.to_string_lossy().into_owned(),
                optimized_path: None,
                kept_original: true,
            }],
            Some(&PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(7),
                password: None,
                archive_name: None,
                threads: None,
                volume_size_bytes: None,
            }),
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |_| {},
        )
        .unwrap();

        let single_arc = PathBuf::from(single_res.archive_path.unwrap());
        assert_eq!(single_arc.file_name().unwrap(), "relatorio.pdf.zst");
        assert!(single_res.archive_size_bytes.unwrap() > 0);

        let multi_res = finalize_batch_output_blocking(
            &[
                BatchItemInput {
                    original_path: pdf.to_string_lossy().into_owned(),
                    optimized_path: None,
                    kept_original: true,
                },
                BatchItemInput {
                    original_path: txt.to_string_lossy().into_owned(),
                    optimized_path: None,
                    kept_original: true,
                },
            ],
            Some(&PackOptions {
                format: ArchiveFormat::Zstd,
                level: Some(7),
                password: None,
                archive_name: Some("docs_lote".into()),
                threads: None,
                volume_size_bytes: None,
            }),
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |_| {},
        )
        .unwrap();

        let multi_arc = PathBuf::from(multi_res.archive_path.unwrap());
        assert_eq!(multi_arc.file_name().unwrap(), "docs_lote.tar.zst");
        assert!(multi_res.archive_size_bytes.unwrap() > 0);
    }

    #[test]
    fn replace_originals_leaves_kept_original_untouched_and_rejects_missing_temp() {
        let dir = TempDir::new().unwrap();
        let kept = dir.path().join("kept.mp4");
        let missing_opt_orig = dir.path().join("orig.jpg");
        std::fs::write(&kept, b"kept_bytes").unwrap();
        std::fs::write(&missing_opt_orig, b"orig_bytes").unwrap();

        let kept_only = vec![BatchItemInput {
            original_path: kept.to_string_lossy().into_owned(),
            optimized_path: None,
            kept_original: true,
        }];
        let res = finalize_batch_output_blocking(
            &kept_only,
            None,
            &DestinationMode::ReplaceOriginals {
                allow_permanent_delete: false,
            },
            |_| {},
        )
        .unwrap();
        assert_eq!(res.items[0].status, "kept_original");
        assert!(kept.is_file());

        let bad = vec![BatchItemInput {
            original_path: missing_opt_orig.to_string_lossy().into_owned(),
            optimized_path: Some(dir.path().join("does_not_exist.avif").to_string_lossy().into_owned()),
            kept_original: false,
        }];
        let err = finalize_batch_output_blocking(
            &bad,
            None,
            &DestinationMode::ReplaceOriginals {
                allow_permanent_delete: false,
            },
            |_| {},
        );
        let partial = err.unwrap();
        assert!(partial.replacement_error.unwrap().contains("Optimized output file missing"));
        assert_eq!(partial.items[0].status, "original_left");
        assert!(missing_opt_orig.is_file());
    }

    #[test]
    fn permanent_delete_cleans_recovery_dir_and_verifies_stamp() {
        let dir = TempDir::new().unwrap();
        let orig = dir.path().join("video.mp4");
        let recovery_dir = dir.path().join(".omega-recovery-test");
        std::fs::create_dir_all(&recovery_dir).unwrap();
        let backup = recovery_dir.join("video.mp4");
        std::fs::write(&orig, b"original_payload").unwrap();
        let stamp = source_stamp(&orig).unwrap();
        std::fs::rename(&orig, &backup).unwrap();
        std::fs::write(&orig, b"optimized").unwrap();

        let stamps = HashMap::from([(orig.to_string_lossy().into_owned(), stamp)]);
        let deleted = permanently_delete_recoverable_originals_blocking(
            &[PermanentDeleteRequestItem {
                original_path: orig.to_string_lossy().into_owned(),
                final_path: orig.to_string_lossy().into_owned(),
                recovery_path: backup.to_string_lossy().into_owned(),
            }],
            Some(&stamps),
        )
        .unwrap();

        assert_eq!(deleted.len(), 1);
        assert_eq!(deleted[0].status, "original_deleted");
        assert!(!backup.exists());
        assert!(!recovery_dir.exists());
        assert!(orig.is_file());
    }

    #[test]
    fn mixed_multi_archive_and_loose_another_folder() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("src");
        let out = dir.path().join("out");
        std::fs::create_dir_all(&src).unwrap();

        let doc = src.join("relatorio.txt");
        let img_orig = src.join("foto.png");
        let img_opt = dir.path().join("tmp_foto.avif");
        let loose_orig = src.join("solto.dat");
        std::fs::write(&doc, "Relatório repetido\n".repeat(40)).unwrap();
        std::fs::write(&img_orig, b"png_bytes").unwrap();
        std::fs::write(&img_opt, b"avif_payload").unwrap();
        std::fs::write(&loose_orig, b"loose_payload").unwrap();

        let loose_items = vec![BatchItemInput {
            original_path: loose_orig.to_string_lossy().into_owned(),
            optimized_path: None,
            kept_original: true,
        }];
        let groups = vec![
            ArchiveGroupInput {
                items: vec![BatchItemInput {
                    original_path: img_orig.to_string_lossy().into_owned(),
                    optimized_path: Some(img_opt.to_string_lossy().into_owned()),
                    kept_original: false,
                }],
                pack_options: PackOptions {
                    format: ArchiveFormat::Zip,
                    level: Some(5),
                    password: None,
                    archive_name: Some("Imagens".into()),
                    threads: None,
                    volume_size_bytes: None,
                },
            },
            ArchiveGroupInput {
                items: vec![BatchItemInput {
                    original_path: doc.to_string_lossy().into_owned(),
                    optimized_path: None,
                    kept_original: true,
                }],
                pack_options: PackOptions {
                    format: ArchiveFormat::SevenZip,
                    level: Some(7),
                    password: None,
                    archive_name: Some("Documentos".into()),
                    threads: None,
                    volume_size_bytes: None,
                },
            },
        ];

        let mut seen_pcts = Vec::new();
        let res = finalize_mixed_batch_blocking(
            &loose_items,
            &groups,
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |p| seen_pcts.push(p),
            None,
        )
        .unwrap();

        assert_eq!(seen_pcts.first().copied(), Some(0));
        assert_eq!(seen_pcts.last().copied(), Some(100));
        assert!(seen_pcts.windows(2).all(|w| w[0] <= w[1]));
        assert_eq!(res.archives.len(), 2);
        assert!(res.archive_size_bytes.is_none()); // because loose_items is non-empty
        assert!(out.join("solto.dat").is_file());

        let zip_arc = out.join("Imagens.zip");
        let sz_arc = out.join("Documentos.7z");
        assert!(zip_arc.is_file());
        assert!(sz_arc.is_file());
        assert_eq!(
            inspect_archive_blocking(&zip_arc, None)
                .unwrap()
                .entries
                .into_iter()
                .map(|e| e.name)
                .collect::<Vec<_>>(),
            vec!["foto.avif"]
        );
        assert_eq!(
            inspect_archive_blocking(&sz_arc, None)
                .unwrap()
                .entries
                .into_iter()
                .map(|e| e.name)
                .collect::<Vec<_>>(),
            vec!["relatorio.txt"]
        );
    }

    #[test]
    fn mixed_multi_archive_replace_originals_disposes_after_verify() {
        let dir = TempDir::new().unwrap();
        let f1 = dir.path().join("um.txt");
        let f2 = dir.path().join("dois.log");
        std::fs::write(&f1, "conteudo um ".repeat(30)).unwrap();
        std::fs::write(&f2, "conteudo dois ".repeat(30)).unwrap();

        let stamps = HashMap::from([
            (f1.to_string_lossy().into_owned(), source_stamp(&f1).unwrap()),
            (f2.to_string_lossy().into_owned(), source_stamp(&f2).unwrap()),
        ]);

        let groups = vec![
            ArchiveGroupInput {
                items: vec![BatchItemInput {
                    original_path: f1.to_string_lossy().into_owned(),
                    optimized_path: None,
                    kept_original: true,
                }],
                pack_options: PackOptions {
                    format: ArchiveFormat::SevenZipLzma2,
                    level: Some(5),
                    password: None,
                    archive_name: Some("GrupoA".into()),
                    threads: None,
                    volume_size_bytes: None,
                },
            },
            ArchiveGroupInput {
                items: vec![BatchItemInput {
                    original_path: f2.to_string_lossy().into_owned(),
                    optimized_path: None,
                    kept_original: true,
                }],
                pack_options: PackOptions {
                    format: ArchiveFormat::Zip,
                    level: Some(5),
                    password: None,
                    archive_name: Some("GrupoB".into()),
                    threads: None,
                    volume_size_bytes: None,
                },
            },
        ];

        let res = finalize_mixed_batch_blocking(
            &[],
            &groups,
            &DestinationMode::ReplaceOriginals {
                allow_permanent_delete: true,
            },
            |_| {},
            Some(&stamps),
        )
        .unwrap();

        assert_eq!(res.archives.len(), 2);
        assert!(res.archive_size_bytes.is_some());
        assert!(dir.path().join("GrupoA.7z").is_file());
        assert!(dir.path().join("GrupoB.zip").is_file());
        assert!(!f1.exists());
        assert!(!f2.exists());
    }
}
