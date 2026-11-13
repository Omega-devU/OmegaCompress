use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tempfile::NamedTempFile;

use crate::archive::pack::{
    common_ancestor_dir, execute_7z_pack, ArchiveProgress, PackOptions,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FinalizeItemResult {
    pub original_path: String,
    pub final_path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FinalizeResult {
    pub archive_path: Option<String>,
    pub archive_size_bytes: Option<u64>,
    pub items: Vec<FinalizeItemResult>,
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
    let stem = strip_archive_ext(file_name);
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
    tmp.persist(dst).map_err(|e| ArchiveError::Io(e.error))?;
    Ok(())
}

fn move_file_atomic_or_copy(src: &Path, dst: &Path) -> Result<(), ArchiveError> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::rename(src, dst).is_ok() {
        return Ok(());
    }
    atomic_copy_file(src, dst)?;
    let _ = std::fs::remove_file(src);
    Ok(())
}

fn trash_or_delete(path: &Path, allow_permanent_delete: bool) -> Result<(), ArchiveError> {
    if !path.exists() {
        return Ok(());
    }
    match trash::delete(path) {
        Ok(()) => Ok(()),
        Err(err) => {
            if allow_permanent_delete {
                std::fs::remove_file(path)?;
                Ok(())
            } else {
                Err(ArchiveError::TrashUnavailable {
                    path: path.to_string_lossy().into_owned(),
                    reason: err.to_string(),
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

fn finalize_loose_files(
    items: &[BatchItemInput],
    mode: &DestinationMode,
) -> Result<FinalizeResult, ArchiveError> {
    let orig_paths: Vec<PathBuf> = items.iter().map(|i| PathBuf::from(&i.original_path)).collect();
    let common_base = common_ancestor_dir(&orig_paths);
    let mut results = Vec::with_capacity(items.len());

    match mode {
        DestinationMode::AnotherFolder { target_dir } => {
            let target_root = PathBuf::from(target_dir);
            std::fs::create_dir_all(&target_root)?;

            for item in items {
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
                    });
                } else {
                    let ext = orig.extension().and_then(OsStr::to_str);
                    let dest = unique_suffixed_path(&dest_dir, orig_stem, ext);
                    atomic_copy_file(orig, &dest)?;
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: dest.to_string_lossy().into_owned(),
                        status: "copied".to_string(),
                    });
                }
            }
        }

        DestinationMode::RenameOmega => {
            for item in items {
                let orig = Path::new(&item.original_path);
                if let Some(opt) = validated_optimized_path(item)? {
                    let new_ext = opt.extension().and_then(OsStr::to_str);
                    let dest = unique_omega_path(orig, new_ext);
                    move_file_atomic_or_copy(&opt, &dest)?;
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: dest.to_string_lossy().into_owned(),
                        status: "moved".to_string(),
                    });
                } else {
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: item.original_path.clone(),
                        status: "kept_original".to_string(),
                    });
                }
            }
        }

        DestinationMode::ReplaceOriginals {
            allow_permanent_delete,
        } => {
            for item in items {
                if item.kept_original || item.optimized_path.is_none() {
                    // Spec 8.3: items where Anti-Inflation kept the original are never touched.
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: item.original_path.clone(),
                        status: "kept_original".to_string(),
                    });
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

                // Support idempotent retry after `TrashUnavailable` for earlier items already moved.
                if !opt.exists() && desired_target.is_file() && !orig.exists() {
                    results.push(FinalizeItemResult {
                        original_path: item.original_path.clone(),
                        final_path: desired_target.to_string_lossy().into_owned(),
                        status: "moved".to_string(),
                    });
                    continue;
                }

                let valid_opt = validated_optimized_path(item)?.ok_or_else(|| {
                    ArchiveError::InvalidInput("Missing optimized path".to_string())
                })?;

                let final_target = if desired_target != orig && desired_target.exists() {
                    unique_suffixed_path(orig_dir, orig_stem, opt_ext)
                } else {
                    desired_target
                };

                // Trash original ONLY after validated temp exists, and BEFORE moving temp into place.
                trash_or_delete(orig, *allow_permanent_delete)?;
                move_file_atomic_or_copy(&valid_opt, &final_target)?;

                results.push(FinalizeItemResult {
                    original_path: item.original_path.clone(),
                    final_path: final_target.to_string_lossy().into_owned(),
                    status: "moved".to_string(),
                });
            }
        }
    }

    Ok(FinalizeResult {
        archive_path: None,
        archive_size_bytes: None,
        items: results,
    })
}

fn finalize_packed_archive<F>(
    items: &[BatchItemInput],
    pack_opts: &PackOptions,
    mode: &DestinationMode,
    on_progress: F,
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

    let (base_stem, ext): (String, &str) = match pack_opts.format {
        crate::archive::pack::ArchiveFormat::Zstd => {
            let single_file = pack_inputs.len() == 1 && pack_inputs[0].is_file();
            if single_file {
                let inner_ext = pack_inputs[0].extension().and_then(OsStr::to_str);
                let user_named_with_zst = pack_opts
                    .archive_name
                    .as_deref()
                    .map(str::trim)
                    .is_some_and(|s| s.to_ascii_lowercase().ends_with(".zst"));
                let stem_base = pack_opts
                    .archive_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(strip_archive_ext)
                    .unwrap_or(&default_stem);
                let full_stem = match (user_named_with_zst, inner_ext) {
                    (false, Some(e)) if !e.is_empty() && !stem_base.ends_with(&format!(".{e}")) => {
                        format!("{stem_base}.{e}")
                    }
                    _ => stem_base.to_string(),
                };
                (full_stem, "zst")
            } else {
                let stem_base = pack_opts
                    .archive_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(strip_archive_ext)
                    .unwrap_or(&default_stem)
                    .to_string();
                (stem_base, "tar.zst")
            }
        }
        _ => {
            let stem_base = pack_opts
                .archive_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(strip_archive_ext)
                .unwrap_or(&default_stem)
                .to_string();
            (stem_base, pack_opts.format.extension())
        }
    };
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

    execute_7z_pack(&pack_inputs, &tmp_archive, pack_opts, on_progress)?;

    let archive_len = std::fs::metadata(&tmp_archive)?.len();
    if archive_len == 0 {
        let _ = std::fs::remove_file(&tmp_archive);
        return Err(ArchiveError::SevenZipFailed {
            code: None,
            message: "Created archive is empty".to_string(),
        });
    }

    if let DestinationMode::ReplaceOriginals {
        allow_permanent_delete,
    } = mode
    {
        for orig in &orig_paths {
            if let Err(err) = trash_or_delete(orig, *allow_permanent_delete) {
                let _ = std::fs::remove_file(&tmp_archive);
                return Err(err);
            }
        }
    }

    std::fs::rename(&tmp_archive, &final_archive_path)?;

    for tmp in temp_to_cleanup {
        let _ = std::fs::remove_file(tmp);
    }

    let final_archive_str = final_archive_path.to_string_lossy().into_owned();
    let item_results = items
        .iter()
        .map(|item| FinalizeItemResult {
            original_path: item.original_path.clone(),
            final_path: final_archive_str.clone(),
            status: "packed".to_string(),
        })
        .collect();

    Ok(FinalizeResult {
        archive_path: Some(final_archive_str),
        archive_size_bytes: Some(archive_len),
        items: item_results,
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
        Some(opts) => finalize_packed_archive(items, opts, destination_mode, on_progress),
        None => finalize_loose_files(items, destination_mode),
    }
}

/// Finalizes a batch: optionally packs into `.7z`/`.zip`, then applies the chosen atomic destination mode.
#[tauri::command]
pub async fn finalize_batch_output(
    app: tauri::AppHandle,
    items: Vec<BatchItemInput>,
    pack_options: Option<PackOptions>,
    destination_mode: DestinationMode,
) -> Result<FinalizeResult, ArchiveError> {
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || {
        finalize_batch_output_blocking(&items, pack_options.as_ref(), &destination_mode, |percent| {
            let _ = app_handle.emit("archive-progress", ArchiveProgress { percent });
        })
    })
    .await
    .map_err(|e| ArchiveError::Execution(format!("finalize task panicked: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::browser::inspect_archive_blocking;
    use crate::archive::pack::ArchiveFormat;
    use tempfile::TempDir;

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

        let res = finalize_batch_output_blocking(
            &items,
            None,
            &DestinationMode::AnotherFolder {
                target_dir: out.to_string_lossy().into_owned(),
            },
            |_| {},
        )
        .unwrap();

        assert!(res.archive_path.is_none());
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
        assert!(matches!(err, Err(ArchiveError::InvalidInput(_))));
        assert!(missing_opt_orig.is_file());
    }
}
