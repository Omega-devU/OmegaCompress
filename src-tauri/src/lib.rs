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
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Falha ao abrir pasta: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    Err("Plataforma não suportada para abrir pastas.".to_string())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("URL inválida: apenas http:// ou https:// são permitidos.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Falha ao abrir URL: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Falha ao abrir URL: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Falha ao abrir URL: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    Err("Plataforma não suportada para abrir URLs externas.".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            collect_input_files,
            open_folder_in_explorer,
            open_external_url,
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
