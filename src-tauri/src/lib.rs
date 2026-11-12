mod archive;
mod media;

use std::path::{Path, PathBuf};

#[derive(Debug, serde::Serialize)]
pub struct CollectedInput {
    pub path: String,
    pub relative_path: String,
    pub size_bytes: u64,
}

fn collect_recursive(
    root_label: &str,
    base_dir: &Path,
    dir: &Path,
    out: &mut Vec<CollectedInput>,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            collect_recursive(root_label, base_dir, &path, out)?;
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
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(CollectedInput {
                path: path.to_string_lossy().into_owned(),
                relative_path,
                size_bytes,
            });
        }
    }
    Ok(())
}

#[tauri::command]
async fn collect_input_files(paths: Vec<String>) -> Result<Vec<CollectedInput>, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        for raw in paths {
            let p = PathBuf::from(&raw);
            let Ok(meta) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            if meta.is_file() {
                let rel = p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| raw.clone());
                out.push(CollectedInput {
                    path: raw,
                    relative_path: rel,
                    size_bytes: meta.len(),
                });
            } else if meta.is_dir() {
                let root_label = p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                collect_recursive(&root_label, &p, &p, &mut out)
                    .map_err(|e| format!("failed to scan {}: {e}", p.display()))?;
            }
        }
        out.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        Ok(out)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            collect_input_files,
            media::probe::probe_file,
            media::gpu::detect_gpu,
            media::estimate::estimate_batch,
            media::anti_inflation::optimize_media_batch,
            media::anti_inflation::cancel_media_batch,
            media::anti_inflation::cleanup_media_temps,
            archive::destination::finalize_batch_output,
            archive::browser::inspect_archive,
            archive::browser::extract_archive,
            archive::browser::preview_archive_entry,
            archive::browser::cleanup_preview_temp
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
