#![allow(dead_code)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::{Mutex, Semaphore};
use tokio::task::JoinSet;

use crate::media::encoder::{
    audio_output_ext, build_audio_ffmpeg_args, build_flac_picture_block_b64, build_image_args,
    build_video_ffmpeg_args, detect_cover_mime, image_output_ext, parse_ffmpeg_progress_line,
    video_output_ext_for_probe,
};
use crate::media::encoder::{MediaProgressEvent, OpusCoverInput};
use crate::media::estimate::{
    is_optimizable_image, AudioCodec, MediaCompressionOptions, VideoCodec,
};
use crate::media::probe::{parse_ffprobe_json, Category, MediaInfo, ProbeResult};
use crate::media::MediaError;

const BADGE_ALREADY_OPTIMAL: &str = "Já está no tamanho ideal (original mantido)";
const BADGE_FAILED: &str = "Não foi possível otimizar (Original mantido)";
const BADGE_PASSTHROUGH_IMAGE: &str = "Formato já otimizado ou não suportado (Original mantido)";
const WARNING_COVER_LOST: &str = "Capa não pôde ser mantida";
const NOTICE_CONTAINER_MKV: &str =
    "Extensão alterada para .mkv para preservar legendas em bitmap ou anexos";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OptimizationStatus {
    Optimized,
    KeptOriginal,
    Passthrough,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OptimizedMediaItem {
    pub original_path: String,
    pub output_path: String,
    pub category: Category,
    pub status: OptimizationStatus,
    pub original_bytes: u64,
    pub final_bytes: u64,
    pub saved_bytes: u64,
    pub saved_percent: f64,
    pub output_ext: String,
    pub notice: Option<String>,
    pub error_detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OptimizeBatchResult {
    pub items: Vec<OptimizedMediaItem>,
    pub total_original_bytes: u64,
    pub total_final_bytes: u64,
    pub total_saved_bytes: u64,
    pub cancelled: bool,
}

struct CancelRegistry {
    cancelled: AtomicBool,
    next_id: AtomicU64,
    children: Mutex<HashMap<u64, CommandChild>>,
}

impl CancelRegistry {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            next_id: AtomicU64::new(1),
            children: Mutex::new(HashMap::new()),
        }
    }
}

fn cancel_registry() -> &'static Arc<CancelRegistry> {
    static REGISTRY: OnceLock<Arc<CancelRegistry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Arc::new(CancelRegistry::new()))
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static PENDING_MEDIA_TEMPS: OnceLock<std::sync::Mutex<Vec<PathBuf>>> = OnceLock::new();

fn pending_media_temps() -> &'static std::sync::Mutex<Vec<PathBuf>> {
    PENDING_MEDIA_TEMPS.get_or_init(|| std::sync::Mutex::new(Vec::new()))
}

fn track_temp_path(path: &Path) {
    if let Ok(mut guard) = pending_media_temps().lock() {
        guard.push(path.to_path_buf());
    }
}

/// Removes any unfinalized `.omega_tmp_*` files tracked by `optimize_media_batch`.
pub fn cleanup_media_temps_sync() {
    if let Ok(mut guard) = pending_media_temps().lock() {
        for p in guard.drain(..) {
            if p.exists() {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
}

#[tauri::command]
pub async fn cleanup_media_temps() -> Result<(), MediaError> {
    tokio::task::spawn_blocking(cleanup_media_temps_sync)
        .await
        .map_err(|e| MediaError::Execution(format!("cleanup join error: {e}")))?;
    Ok(())
}

fn make_temp_path(source_path: &str, temp_dir: Option<&str>, new_ext: &str) -> PathBuf {
    let src = Path::new(source_path);
    let dir = temp_dir
        .filter(|d| !d.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            src.parent()
                .filter(|p| !p.as_os_str().is_empty())
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."))
        });

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("media")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();

    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let ext = new_ext.trim_start_matches('.');
    let path = dir.join(format!(".omega_tmp_{pid}_{seq}_{stem}.{ext}"));
    track_temp_path(&path);
    path
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardVerdict {
    Accept,
    RejectInflated,
    RejectInvalid(String),
}

/// Pure Section 6 Anti-Inflation Guard evaluation.
pub fn evaluate_anti_inflation(
    original_bytes: u64,
    temp_size: u64,
    exit_ok: bool,
    orig_duration_s: Option<f64>,
    new_duration_s: Option<f64>,
    is_av: bool,
) -> GuardVerdict {
    if !exit_ok {
        return GuardVerdict::RejectInvalid("Processo retornou código de erro".to_string());
    }
    if temp_size == 0 {
        return GuardVerdict::RejectInvalid("Arquivo gerado está vazio (0 bytes)".to_string());
    }
    if is_av {
        if let Some(od) = orig_duration_s.filter(|d| *d > 0.0) {
            match new_duration_s {
                Some(nd) if (nd - od).abs() <= 1.0 => {}
                Some(nd) => {
                    return GuardVerdict::RejectInvalid(format!(
                        "Duração divergente: original {od:.2}s vs saída {nd:.2}s"
                    ));
                }
                None => {
                    return GuardVerdict::RejectInvalid(
                        "Não foi possível confirmar a duração da saída".to_string(),
                    );
                }
            }
        }
    }
    if temp_size < original_bytes {
        GuardVerdict::Accept
    } else {
        GuardVerdict::RejectInflated
    }
}

struct SidecarRunOutput {
    exit_code: Option<i32>,
    stderr: String,
    cancelled: bool,
}

async fn run_sidecar_monitored(
    app: &tauri::AppHandle,
    sidecar: &str,
    args: &[String],
    source_path: &str,
    duration_s: Option<f64>,
    emit_progress: bool,
) -> Result<SidecarRunOutput, MediaError> {
    let reg = cancel_registry();
    if reg.cancelled.load(Ordering::SeqCst) {
        return Ok(SidecarRunOutput {
            exit_code: None,
            stderr: String::new(),
            cancelled: true,
        });
    }

    let cmd = app
        .shell()
        .sidecar(sidecar)
        .map_err(|e| MediaError::Sidecar(e.to_string()))?
        .args(args);

    let (mut rx, child) = cmd
        .spawn()
        .map_err(|e| MediaError::Execution(e.to_string()))?;

    let id = reg.next_id.fetch_add(1, Ordering::Relaxed);
    {
        let mut guard = reg.children.lock().await;
        if reg.cancelled.load(Ordering::SeqCst) {
            let _ = child.kill();
            return Ok(SidecarRunOutput {
                exit_code: None,
                stderr: String::new(),
                cancelled: true,
            });
        }
        guard.insert(id, child);
    }

    let mut exit_code: Option<i32> = None;
    let mut stderr_buf = String::new();
    let mut stdout_line_buf = String::new();

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                if emit_progress {
                    stdout_line_buf.push_str(&String::from_utf8_lossy(&bytes));
                    while let Some(nl) = stdout_line_buf.find('\n') {
                        let line = stdout_line_buf[..nl].to_string();
                        stdout_line_buf.drain(..=nl);
                        if let Some((out_us, is_end)) = parse_ffmpeg_progress_line(&line) {
                            if is_end {
                                let _ = app.emit(
                                    "media-progress",
                                    MediaProgressEvent {
                                        path: source_path.to_string(),
                                        percent: 100.0,
                                        out_time_us: duration_s
                                            .map(|d| (d * 1_000_000.0) as u64)
                                            .unwrap_or(0),
                                    },
                                );
                            } else if let Some(us) = out_us {
                                let pct = duration_s
                                    .filter(|d| *d > 0.0)
                                    .map(|d| ((us as f64 / 1_000_000.0) / d * 100.0).clamp(0.0, 99.9))
                                    .unwrap_or(0.0);
                                let _ = app.emit(
                                    "media-progress",
                                    MediaProgressEvent {
                                        path: source_path.to_string(),
                                        percent: pct,
                                        out_time_us: us,
                                    },
                                );
                            }
                        }
                    }
                }
            }
            CommandEvent::Stderr(bytes) => {
                let chunk = String::from_utf8_lossy(&bytes);
                stderr_buf.push_str(&chunk);
                if stderr_buf.len() > 8192 {
                    let excess = stderr_buf.len() - 8192;
                    stderr_buf.drain(..excess);
                }
            }
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            CommandEvent::Error(err) => {
                stderr_buf.push_str(&err);
            }
            _ => {}
        }
    }

    reg.children.lock().await.remove(&id);

    let cancelled = reg.cancelled.load(Ordering::SeqCst);
    Ok(SidecarRunOutput {
        exit_code,
        stderr: stderr_buf,
        cancelled,
    })
}

async fn probe_duration_via_ffprobe(
    app: &tauri::AppHandle,
    path: &Path,
) -> Result<Option<f64>, MediaError> {
    let path_str = path.to_string_lossy().into_owned();
    let output = app
        .shell()
        .sidecar("ffprobe")
        .map_err(|e| MediaError::Sidecar(e.to_string()))?
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            "-show_chapters",
            &path_str,
        ])
        .output()
        .await
        .map_err(|e| MediaError::Execution(e.to_string()))?;

    if !output.status.success() {
        return Err(MediaError::FfprobeFailed {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let info = parse_ffprobe_json(&path_str, &stdout)?;
    Ok(info.duration_s)
}

async fn prepare_opus_cover(
    app: &tauri::AppHandle,
    info: &MediaInfo,
    temp_dir: Option<&str>,
) -> (OpusCoverInput, Option<PathBuf>, bool) {
    let cover_stream = info.streams.iter().find(|s| s.attached_pic);
    let Some(cs) = cover_stream else {
        return (OpusCoverInput::None, None, false);
    };

    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| MediaError::Sidecar(e.to_string()));
    let Ok(cmd) = output else {
        return (OpusCoverInput::None, None, true);
    };

    let res = cmd
        .args([
            "-hide_banner",
            "-nostdin",
            "-y",
            "-i",
            &info.path,
            "-map",
            &format!("0:{}", cs.index),
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-c:v",
            "copy",
            "pipe:1",
        ])
        .output()
        .await;

    let Ok(out) = res else {
        return (OpusCoverInput::None, None, true);
    };
    if !out.status.success() || out.stdout.is_empty() {
        return (OpusCoverInput::None, None, true);
    }

    let mime = detect_cover_mime(&out.stdout, cs.codec_name.as_deref());
    let b64 = build_flac_picture_block_b64(
        &out.stdout,
        mime,
        cs.width.unwrap_or(0),
        cs.height.unwrap_or(0),
    );

    if b64.len() <= 8000 {
        (OpusCoverInput::InlineBase64(b64), None, false)
    } else {
        let meta_path = make_temp_path(&info.path, temp_dir, "ffmeta.txt");
        let content = format!(";FFMETADATA1\n[STREAM]\nMETADATA_BLOCK_PICTURE={b64}\n");
        if tokio::fs::write(&meta_path, content.as_bytes()).await.is_ok() {
            let meta_str = meta_path.to_string_lossy().into_owned();
            (OpusCoverInput::FfmetadataFile(meta_str), Some(meta_path), false)
        } else {
            (OpusCoverInput::None, None, true)
        }
    }
}

fn build_kept_original_item(
    probe: &ProbeResult,
    status: OptimizationStatus,
    notice: Option<String>,
    error_detail: Option<String>,
) -> OptimizedMediaItem {
    let ext = Path::new(&probe.info.path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    OptimizedMediaItem {
        original_path: probe.info.path.clone(),
        output_path: probe.info.path.clone(),
        category: probe.category,
        status,
        original_bytes: probe.info.size_bytes,
        final_bytes: probe.info.size_bytes,
        saved_bytes: 0,
        saved_percent: 0.0,
        output_ext: ext,
        notice,
        error_detail,
    }
}

async fn process_single_item(
    app: &tauri::AppHandle,
    probe: &ProbeResult,
    opts: &MediaCompressionOptions,
    temp_dir: Option<&str>,
) -> OptimizedMediaItem {
    if cancel_registry().cancelled.load(Ordering::SeqCst) {
        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
    }

    match probe.category {
        Category::Other => {
            build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None)
        }
        Category::Video => {
            if !opts.video.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            let (out_ext, switched_to_mkv) = video_output_ext_for_probe(&probe.info);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();

            let is_gpu = matches!(
                opts.video.codec,
                VideoCodec::Av1Nvenc
                    | VideoCodec::Av1Qsv
                    | VideoCodec::Av1Amf
                    | VideoCodec::HevcNvenc
                    | VideoCodec::HevcQsv
                    | VideoCodec::HevcAmf
            );
            let args = build_video_ffmpeg_args(
                &probe.info,
                &temp_str,
                &opts.video,
                &opts.audio,
                true,
            );
            let mut run = match run_sidecar_monitored(
                app,
                "ffmpeg",
                &args,
                &probe.info.path,
                probe.info.duration_s,
                true,
            )
            .await
            {
                Ok(r) => r,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    return build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(e.to_string()),
                    );
                }
            };

            // Spec 4.3 Rule 5: GPU 8-bit nv12 fallback if 10-bit p010le failed
            if !run.cancelled && is_gpu && run.exit_code != Some(0) {
                let _ = tokio::fs::remove_file(&temp_path).await;
                let fallback_args = build_video_ffmpeg_args(
                    &probe.info,
                    &temp_str,
                    &opts.video,
                    &opts.audio,
                    false,
                );
                if let Ok(r2) = run_sidecar_monitored(
                    app,
                    "ffmpeg",
                    &fallback_args,
                    &probe.info.path,
                    probe.info.duration_s,
                    true,
                )
                .await
                {
                    run = r2;
                }
            }

            if run.cancelled {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
            }

            let exit_ok = run.exit_code == Some(0);
            let temp_size = tokio::fs::metadata(&temp_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0);
            let new_dur = if exit_ok && temp_size > 0 {
                probe_duration_via_ffprobe(app, &temp_path).await.ok().flatten()
            } else {
                None
            };

            match evaluate_anti_inflation(
                probe.info.size_bytes,
                temp_size,
                exit_ok,
                probe.info.duration_s,
                new_dur,
                true,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes - temp_size;
                    let pct = if probe.info.size_bytes > 0 {
                        (saved as f64 / probe.info.size_bytes as f64) * 100.0
                    } else {
                        0.0
                    };
                    OptimizedMediaItem {
                        original_path: probe.info.path.clone(),
                        output_path: temp_str,
                        category: Category::Video,
                        status: OptimizationStatus::Optimized,
                        original_bytes: probe.info.size_bytes,
                        final_bytes: temp_size,
                        saved_bytes: saved,
                        saved_percent: pct,
                        output_ext: out_ext.to_string(),
                        notice: switched_to_mkv.then(|| NOTICE_CONTAINER_MKV.to_string()),
                        error_detail: None,
                    }
                }
                GuardVerdict::RejectInflated => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::KeptOriginal,
                        Some(BADGE_ALREADY_OPTIMAL.to_string()),
                        None,
                    )
                }
                GuardVerdict::RejectInvalid(reason) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = if run.stderr.trim().is_empty() {
                        reason
                    } else {
                        format!("{reason}: {}", run.stderr.trim())
                    };
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(detail),
                    )
                }
            }
        }
        Category::Audio => {
            if !opts.audio.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            let out_ext = audio_output_ext(opts.audio.codec);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();

            let (opus_cover, meta_tmp, cover_lost) =
                if opts.audio.codec == AudioCodec::Opus && !opts.audio.strip_metadata {
                    prepare_opus_cover(app, &probe.info, temp_dir).await
                } else {
                    (OpusCoverInput::None, None, false)
                };

            let args =
                build_audio_ffmpeg_args(&probe.info, &temp_str, &opts.audio, &opus_cover);
            let run_res = run_sidecar_monitored(
                app,
                "ffmpeg",
                &args,
                &probe.info.path,
                probe.info.duration_s,
                true,
            )
            .await;

            if let Some(mp) = meta_tmp {
                let _ = tokio::fs::remove_file(mp).await;
            }

            let run = match run_res {
                Ok(r) => r,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    return build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(e.to_string()),
                    );
                }
            };

            if run.cancelled {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
            }

            let exit_ok = run.exit_code == Some(0);
            let temp_size = tokio::fs::metadata(&temp_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0);
            let new_dur = if exit_ok && temp_size > 0 {
                probe_duration_via_ffprobe(app, &temp_path).await.ok().flatten()
            } else {
                None
            };

            match evaluate_anti_inflation(
                probe.info.size_bytes,
                temp_size,
                exit_ok,
                probe.info.duration_s,
                new_dur,
                true,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes - temp_size;
                    let pct = if probe.info.size_bytes > 0 {
                        (saved as f64 / probe.info.size_bytes as f64) * 100.0
                    } else {
                        0.0
                    };
                    OptimizedMediaItem {
                        original_path: probe.info.path.clone(),
                        output_path: temp_str,
                        category: Category::Audio,
                        status: OptimizationStatus::Optimized,
                        original_bytes: probe.info.size_bytes,
                        final_bytes: temp_size,
                        saved_bytes: saved,
                        saved_percent: pct,
                        output_ext: out_ext.to_string(),
                        notice: cover_lost.then(|| WARNING_COVER_LOST.to_string()),
                        error_detail: None,
                    }
                }
                GuardVerdict::RejectInflated => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::KeptOriginal,
                        Some(BADGE_ALREADY_OPTIMAL.to_string()),
                        None,
                    )
                }
                GuardVerdict::RejectInvalid(reason) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = if run.stderr.trim().is_empty() {
                        reason
                    } else {
                        format!("{reason}: {}", run.stderr.trim())
                    };
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(detail),
                    )
                }
            }
        }
        Category::Image => {
            if !opts.image.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            if !is_optimizable_image(&probe.info.path, &probe.info.format_name) {
                return build_kept_original_item(
                    probe,
                    OptimizationStatus::Passthrough,
                    Some(BADGE_PASSTHROUGH_IMAGE.to_string()),
                    None,
                );
            }
            let out_ext = image_output_ext(opts.image.codec);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();
            let spec = build_image_args(&probe.info.path, &temp_str, &opts.image);

            let run = match run_sidecar_monitored(
                app,
                spec.sidecar,
                &spec.args,
                &probe.info.path,
                None,
                false,
            )
            .await
            {
                Ok(r) => r,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    return build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(e.to_string()),
                    );
                }
            };

            if run.cancelled {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
            }

            let exit_ok = run.exit_code == Some(0);
            let temp_size = tokio::fs::metadata(&temp_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0);

            let _ = app.emit(
                "media-progress",
                MediaProgressEvent {
                    path: probe.info.path.clone(),
                    percent: 100.0,
                    out_time_us: 0,
                },
            );

            match evaluate_anti_inflation(
                probe.info.size_bytes,
                temp_size,
                exit_ok,
                None,
                None,
                false,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes - temp_size;
                    let pct = if probe.info.size_bytes > 0 {
                        (saved as f64 / probe.info.size_bytes as f64) * 100.0
                    } else {
                        0.0
                    };
                    OptimizedMediaItem {
                        original_path: probe.info.path.clone(),
                        output_path: temp_str,
                        category: Category::Image,
                        status: OptimizationStatus::Optimized,
                        original_bytes: probe.info.size_bytes,
                        final_bytes: temp_size,
                        saved_bytes: saved,
                        saved_percent: pct,
                        output_ext: out_ext.to_string(),
                        notice: None,
                        error_detail: None,
                    }
                }
                GuardVerdict::RejectInflated => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::KeptOriginal,
                        Some(BADGE_ALREADY_OPTIMAL.to_string()),
                        None,
                    )
                }
                GuardVerdict::RejectInvalid(reason) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = if run.stderr.trim().is_empty() {
                        reason
                    } else {
                        format!("{reason}: {}", run.stderr.trim())
                    };
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(detail),
                    )
                }
            }
        }
    }
}

#[tauri::command]
pub async fn cancel_media_batch() -> Result<(), MediaError> {
    let reg = cancel_registry();
    reg.cancelled.store(true, Ordering::SeqCst);
    let mut children = reg.children.lock().await;
    for (_, child) in children.drain() {
        let _ = child.kill();
    }
    Ok(())
}

#[tauri::command]
pub async fn optimize_media_batch(
    app: tauri::AppHandle,
    items: Vec<ProbeResult>,
    options: MediaCompressionOptions,
    temp_dir: Option<String>,
) -> Result<OptimizeBatchResult, MediaError> {
    cleanup_media_temps_sync();
    cancel_registry().cancelled.store(false, Ordering::SeqCst);

    if let Some(ref td) = temp_dir {
        if !td.trim().is_empty() {
            tokio::fs::create_dir_all(td).await?;
        }
    }

    let mut results: Vec<Option<OptimizedMediaItem>> = vec![None; items.len()];

    // 1. Concurrent execution for Images, Audio, and Passthrough/Other (up to max(1, cpus/2))
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let max_parallel = (cpus / 2).max(1);
    let sem = Arc::new(Semaphore::new(max_parallel));
    let mut join_set = JoinSet::new();

    for (idx, item) in items.iter().enumerate() {
        if item.category == Category::Video {
            continue;
        }
        let permit = sem.clone().acquire_owned().await.map_err(|e| {
            MediaError::Execution(format!("semaphore closed unexpectedly: {e}"))
        })?;
        let app_c = app.clone();
        let item_c = item.clone();
        let opts_c = options.clone();
        let td_c = temp_dir.clone();
        join_set.spawn(async move {
            let _permit = permit;
            let res = process_single_item(&app_c, &item_c, &opts_c, td_c.as_deref()).await;
            (idx, res)
        });
    }

    while let Some(joined) = join_set.join_next().await {
        if let Ok((idx, res)) = joined {
            results[idx] = Some(res);
        }
    }

    // 2. Sequential execution for Videos (1 at a time per Spec 4.3 Rule 9)
    for (idx, item) in items.iter().enumerate() {
        if item.category != Category::Video {
            continue;
        }
        let res = process_single_item(&app, item, &options, temp_dir.as_deref()).await;
        results[idx] = Some(res);
    }

    let mut finalized: Vec<OptimizedMediaItem> = results.into_iter().flatten().collect();
    let cancelled = cancel_registry().cancelled.load(Ordering::SeqCst);
    if cancelled {
        cleanup_media_temps_sync();
        for item in &mut finalized {
            if item.status == OptimizationStatus::Optimized {
                item.status = OptimizationStatus::Cancelled;
                item.output_path = item.original_path.clone();
                item.final_bytes = item.original_bytes;
                item.saved_bytes = 0;
                item.saved_percent = 0.0;
                item.notice = None;
                item.error_detail = None;
            }
        }
    }

    let total_original_bytes = finalized.iter().map(|i| i.original_bytes).sum();
    let total_final_bytes = finalized.iter().map(|i| i.final_bytes).sum();
    let total_saved_bytes = finalized.iter().map(|i| i.saved_bytes).sum();

    Ok(OptimizeBatchResult {
        items: finalized,
        total_original_bytes,
        total_final_bytes,
        total_saved_bytes,
        cancelled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::estimate::{
        AudioOptions, ImageCodec, ImageOptions, QualityTier, VideoOptions, VideoRateControl,
    };
    use crate::media::probe::classify;

    #[test]
    fn anti_inflation_guard_verdicts() {
        assert_eq!(
            evaluate_anti_inflation(1000, 700, true, Some(10.0), Some(10.2), true),
            GuardVerdict::Accept
        );
        // Exact tie or larger => RejectInflated
        assert_eq!(
            evaluate_anti_inflation(1000, 1000, true, Some(10.0), Some(10.0), true),
            GuardVerdict::RejectInflated
        );
        assert_eq!(
            evaluate_anti_inflation(1000, 1200, true, Some(10.0), Some(10.0), false),
            GuardVerdict::RejectInflated
        );
        // Zero bytes => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 0, true, Some(10.0), Some(10.0), true),
            GuardVerdict::RejectInvalid(_)
        ));
        // Duration mismatch > 1.0s => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 500, true, Some(10.0), Some(11.5), true),
            GuardVerdict::RejectInvalid(_)
        ));
        // Exit failed => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 500, false, Some(10.0), Some(10.0), true),
            GuardVerdict::RejectInvalid(_)
        ));
    }

    #[test]
    fn cleanup_media_temps_removes_tracked_files_and_clears_registry() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("clip.mp4");
        let tmp_file = make_temp_path(src.to_str().unwrap(), None, "mp4");
        std::fs::write(&tmp_file, b"partial").unwrap();
        assert!(tmp_file.exists());

        cleanup_media_temps_sync();
        assert!(!tmp_file.exists());
        assert!(pending_media_temps().lock().unwrap().is_empty());
    }

    /// Real-binary integration tests against `src-tauri/binaries/` (Windows x86_64).
    #[cfg(target_os = "windows")]
    #[test]
    fn real_sidecars_encode_and_anti_inflation_e2e() {
        use std::process::Command;

        let bin_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
        let ffmpeg = bin_dir.join("ffmpeg-x86_64-pc-windows-msvc.exe");
        let ffprobe = bin_dir.join("ffprobe-x86_64-pc-windows-msvc.exe");
        let avifenc = bin_dir.join("avifenc-x86_64-pc-windows-msvc.exe");
        let cwebp = bin_dir.join("cwebp-x86_64-pc-windows-msvc.exe");

        assert!(ffmpeg.exists(), "ffmpeg sidecar missing");
        assert!(ffprobe.exists(), "ffprobe sidecar missing");
        assert!(avifenc.exists(), "avifenc sidecar missing");
        assert!(cwebp.exists(), "cwebp sidecar missing");

        let tmp = tempfile::tempdir().expect("tempdir");
        let src_mp4 = tmp.path().join("src_test.mp4");
        let out_mp4 = tmp.path().join("out_svtav1.mp4");
        let out_vp9 = tmp.path().join("out_vp9.mp4");

        // 1. Generate synthetic 2s 1280x720 video with H.264 high bitrate + stereo AAC
        let gen = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=1280x720:rate=30:duration=2",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
                "-c:v",
                "libx264",
                "-crf",
                "12",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                src_mp4.to_str().unwrap(),
            ])
            .output()
            .expect("generate src mp4");
        assert!(gen.status.success(), "src mp4 gen failed");

        // Probe generated MP4 with ffprobe
        let pr = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                src_mp4.to_str().unwrap(),
            ])
            .output()
            .expect("ffprobe src mp4");
        assert!(pr.status.success());
        let src_info =
            parse_ffprobe_json(src_mp4.to_str().unwrap(), &String::from_utf8_lossy(&pr.stdout))
                .unwrap();

        let vopts = VideoOptions {
            enabled: true,
            codec: VideoCodec::Av1Cpu,
            rate_control: VideoRateControl::Basic(QualityTier::Medium),
            preset: Some(7),
            scale: crate::media::probe::ScaleMode::Original,
            denoise_enabled: true,
            strip_metadata: false,
        };
        let aopts = AudioOptions {
            enabled: true,
            codec: AudioCodec::Opus,
            tier: QualityTier::Medium,
            strip_metadata: false,
        };

        // 2. Encode with our exact libsvtav1 builder
        let svt_args = build_video_ffmpeg_args(
            &src_info,
            out_mp4.to_str().unwrap(),
            &vopts,
            &aopts,
            true,
        );
        let svt_run = Command::new(&ffmpeg).args(&svt_args).output().unwrap();
        assert!(
            svt_run.status.success(),
            "libsvtav1 failed: {}",
            String::from_utf8_lossy(&svt_run.stderr)
        );
        let svt_size = std::fs::metadata(&out_mp4).unwrap().len();
        assert!(svt_size > 0 && svt_size < src_info.size_bytes);

        // Re-probe output duration
        let pr_out = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                out_mp4.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let out_info = parse_ffprobe_json(
            out_mp4.to_str().unwrap(),
            &String::from_utf8_lossy(&pr_out.stdout),
        )
        .unwrap();
        assert_eq!(
            evaluate_anti_inflation(
                src_info.size_bytes,
                svt_size,
                true,
                src_info.duration_s,
                out_info.duration_s,
                true
            ),
            GuardVerdict::Accept
        );

        // 3. Encode with our exact libvpx-vp9 builder
        let mut vp9_opts = vopts.clone();
        vp9_opts.codec = VideoCodec::Vp9;
        let vp9_args = build_video_ffmpeg_args(
            &src_info,
            out_vp9.to_str().unwrap(),
            &vp9_opts,
            &aopts,
            true,
        );
        let vp9_run = Command::new(&ffmpeg).args(&vp9_args).output().unwrap();
        assert!(
            vp9_run.status.success(),
            "libvpx-vp9 failed: {}",
            String::from_utf8_lossy(&vp9_run.stderr)
        );

        // 4. Test real avifenc + cwebp on a PNG
        let src_png = tmp.path().join("test.png");
        let out_avif = tmp.path().join("test.avif");
        let out_webp = tmp.path().join("test.webp");
        let png_gen = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=256x256:d=0.1",
                "-frames:v",
                "1",
                src_png.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(png_gen.status.success());

        let avif_spec = build_image_args(
            src_png.to_str().unwrap(),
            out_avif.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
        );
        let avif_run = Command::new(&avifenc).args(&avif_spec.args).output().unwrap();
        assert!(avif_run.status.success());
        assert!(std::fs::metadata(&out_avif).unwrap().len() > 0);

        let webp_spec = build_image_args(
            src_png.to_str().unwrap(),
            out_webp.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Webp,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
        );
        let webp_run = Command::new(&cwebp).args(&webp_spec.args).output().unwrap();
        assert!(webp_run.status.success());
        assert!(std::fs::metadata(&out_webp).unwrap().len() > 0);

        // 5. Test real libopus with METADATA_BLOCK_PICTURE cover art
        let cover_jpg = tmp.path().join("cover.jpg");
        let gen_jpg = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=blue:s=128x128:d=0.1",
                "-frames:v",
                "1",
                cover_jpg.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(gen_jpg.status.success());
        let cover_bytes = std::fs::read(&cover_jpg).unwrap();
        let b64 = build_flac_picture_block_b64(&cover_bytes, "image/jpeg", 128, 128);
        let src_wav = tmp.path().join("tone.wav");
        let gen_wav = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                src_wav.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(gen_wav.status.success());

        let pr_wav = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                src_wav.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let wav_info = parse_ffprobe_json(
            src_wav.to_str().unwrap(),
            &String::from_utf8_lossy(&pr_wav.stdout),
        )
        .unwrap();
        let out_opus = tmp.path().join("tone.opus");
        let opus_args = build_audio_ffmpeg_args(
            &wav_info,
            out_opus.to_str().unwrap(),
            &aopts,
            &OpusCoverInput::InlineBase64(b64),
        );
        let opus_run = Command::new(&ffmpeg).args(&opus_args).output().unwrap();
        assert!(
            opus_run.status.success(),
            "opus failed: {}",
            String::from_utf8_lossy(&opus_run.stderr)
        );
        let opus_probe = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                out_opus.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let opus_info = parse_ffprobe_json(
            out_opus.to_str().unwrap(),
            &String::from_utf8_lossy(&opus_probe.stdout),
        )
        .unwrap();
        assert_eq!(classify(&opus_info), Category::Audio);
        assert!(opus_info.streams.iter().any(|s| s.attached_pic));

        // 6. Test real libx265 (HevcCpu) and hevc_qsv (when available on host)
        let out_x265 = tmp.path().join("out_x265.mp4");
        let mut x265_opts = vopts.clone();
        x265_opts.codec = VideoCodec::HevcCpu;
        let x265_args = build_video_ffmpeg_args(
            &src_info,
            out_x265.to_str().unwrap(),
            &x265_opts,
            &aopts,
            true,
        );
        let x265_run = Command::new(&ffmpeg).args(&x265_args).output().unwrap();
        assert!(
            x265_run.status.success(),
            "libx265 failed: {}",
            String::from_utf8_lossy(&x265_run.stderr)
        );
        assert!(std::fs::metadata(&out_x265).unwrap().len() > 0);

        let qsv_probe = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-f",
                "lavfi",
                "-i",
                "color=black:s=256x256:d=0.1",
                "-frames:v",
                "1",
                "-c:v",
                "hevc_qsv",
                "-f",
                "null",
                "-",
            ])
            .output()
            .unwrap();
        if qsv_probe.status.success() {
            let out_qsv = tmp.path().join("out_hevc_qsv.mp4");
            let mut qsv_opts = vopts.clone();
            qsv_opts.codec = VideoCodec::HevcQsv;
            let qsv_args = build_video_ffmpeg_args(
                &src_info,
                out_qsv.to_str().unwrap(),
                &qsv_opts,
                &aopts,
                true,
            );
            let qsv_run = Command::new(&ffmpeg).args(&qsv_args).output().unwrap();
            assert!(
                qsv_run.status.success(),
                "hevc_qsv failed: {}",
                String::from_utf8_lossy(&qsv_run.stderr)
            );
            let qsv_size = std::fs::metadata(&out_qsv).unwrap().len();
            assert!(qsv_size > 0 && qsv_size < src_info.size_bytes);
        }
    }
}
