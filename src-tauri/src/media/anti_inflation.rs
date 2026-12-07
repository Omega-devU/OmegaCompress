#![allow(dead_code)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::sync::{watch, Mutex, Semaphore};
use tokio::task::JoinSet;

use crate::media::encoder::{
    animated_avif_command, audio_output_ext, build_audio_ffmpeg_args,
    build_flac_picture_block_b64, build_image_args_with_scale,
    build_static_image_decode_png_args_with_denoise,
    build_video_ffmpeg_args_with_pass_and_upscale, build_video_ffmpeg_args_with_upscale,
    detect_cover_mime, image_output_ext, needs_intermediate_png_for_image,
    parse_ffmpeg_progress_line, supports_cpu_two_pass_vbr, video_output_ext_for_video_options,
    TwoPassMode,
};
use crate::media::encoder::{MediaProgressEvent, OpusCoverInput};
use crate::media::estimate::{
    is_animated_gif, is_optimizable_probed_image, AudioCodec, ImageCodec, ImageDenoiseLevel,
    MediaCompressionOptions, VideoCodec,
};
use crate::media::probe::{
    animated_avif_stream_ordinal, is_animated_webp_file,
    parse_ffprobe_json, scale_target_with_upscale, Category, MediaInfo, ProbeResult,
};
use crate::media::MediaError;
use super::metadata_edit::MetadataEdit;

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
    children: Mutex<HashMap<u64, watch::Sender<bool>>>,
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

pub fn is_processing_cancelled() -> bool {
    cancel_registry().cancelled.load(Ordering::SeqCst)
}

pub fn reset_processing_cancelled() {
    cancel_registry().cancelled.store(false, Ordering::SeqCst);
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static PENDING_MEDIA_TEMPS: OnceLock<std::sync::Mutex<Vec<PathBuf>>> = OnceLock::new();

fn pending_media_temps() -> &'static std::sync::Mutex<Vec<PathBuf>> {
    PENDING_MEDIA_TEMPS.get_or_init(|| std::sync::Mutex::new(Vec::new()))
}

pub(crate) fn is_pending_media_temp(path: &Path) -> bool {
    pending_media_temps().lock().is_ok_and(|paths| paths.iter().any(|temp| temp == path))
}

fn track_temp_path(path: &Path) {
    if let Ok(mut guard) = pending_media_temps().lock() {
        guard.push(path.to_path_buf());
    }
}

/// Removes any unfinalized `.omega_tmp_*` files tracked by `optimize_media_batch`.
pub fn cleanup_media_temps_sync() {
    if let Ok(mut guard) = pending_media_temps().lock() {
        guard.retain(|path| match std::fs::remove_file(path) {
            Ok(()) => false,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => false,
            Err(err) => {
                crate::error_log::append_entry(
                    "WARN", "media::cleanup", path.to_str(), None, &err.to_string(),
                );
                true
            }
        });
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
    allow_larger: bool,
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
    if allow_larger || temp_size < original_bytes {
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

struct BatchTaskbarTracker {
    completed: AtomicUsize,
    total: usize,
}

impl BatchTaskbarTracker {
    fn new(total: usize) -> Arc<Self> {
        Arc::new(Self {
            completed: AtomicUsize::new(0),
            total: total.max(1),
        })
    }

    fn update_item_percent(&self, app: &tauri::AppHandle, item_pct: f64) {
        let done = self.completed.load(Ordering::Relaxed).min(self.total) as f64;
        let overall = ((done + item_pct.clamp(0.0, 100.0) / 100.0) / self.total as f64) * 100.0;
        crate::update_taskbar_progress(app, "main", Some(overall));
    }

    fn mark_item_done(&self, app: &tauri::AppHandle) {
        let done = (self.completed.fetch_add(1, Ordering::Relaxed) + 1).min(self.total) as f64;
        let overall = (done / self.total as f64) * 100.0;
        crate::update_taskbar_progress(app, "main", Some(overall));
    }
}

async fn wait_for_cancel_signal(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|&c| c).await;
}

/// Empirical Pass 1 fraction of total CPU two-pass encode duration (measured in 1080p tests):
/// - SVT-AV1: ~55.9% Pass 1 / 44.1% Pass 2
/// - x265:    ~55.3% Pass 1 / 44.7% Pass 2
/// - libvpx-vp9: ~8.2% Pass 1 / 91.8% Pass 2
fn two_pass_analysis_share(codec: VideoCodec) -> f64 {
    match codec {
        VideoCodec::Av1Cpu => 35.0,
        VideoCodec::HevcCpu => 50.0,
        VideoCodec::H264Cpu => 35.0,
        VideoCodec::Vp9 => 10.0,
        _ => 40.0,
    }
}

async fn run_sidecar_monitored(
    app: &tauri::AppHandle,
    sidecar: &str,
    args: &[String],
    source_path: &str,
    duration_s: Option<f64>,
    emit_progress: bool,
    tracker: Option<&Arc<BatchTaskbarTracker>>,
    cpu_threads: Option<usize>,
) -> Result<SidecarRunOutput, MediaError> {
    run_sidecar_monitored_ranged(
        app,
        sidecar,
        args,
        source_path,
        duration_s,
        emit_progress,
        tracker,
        cpu_threads,
        (0.0, 100.0),
    )
    .await
}

async fn run_sidecar_monitored_ranged(
    app: &tauri::AppHandle,
    sidecar: &str,
    args: &[String],
    source_path: &str,
    duration_s: Option<f64>,
    emit_progress: bool,
    tracker: Option<&Arc<BatchTaskbarTracker>>,
    cpu_threads: Option<usize>,
    progress_range: (f64, f64),
) -> Result<SidecarRunOutput, MediaError> {
    let reg = cancel_registry();
    if reg.cancelled.load(Ordering::SeqCst) {
        return Ok(SidecarRunOutput {
            exit_code: None,
            stderr: String::new(),
            cancelled: true,
        });
    }

    let sidecar_bin = crate::media::resolve_media_sidecar(sidecar)?;
    let mut cmd = tokio::process::Command::new(sidecar_bin);
    crate::media::configure_tokio_no_window(&mut cmd);
    super::animation::set_sidecar_args(&mut cmd, sidecar, args);
    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = super::cpu_limit::spawn(&mut cmd, cpu_threads)
        .await
        .map_err(|e| MediaError::Execution(e.to_string()))?;

    let id = reg.next_id.fetch_add(1, Ordering::Relaxed);
    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    {
        let mut guard = reg.children.lock().await;
        if reg.cancelled.load(Ordering::SeqCst) {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return Ok(SidecarRunOutput {
                exit_code: None,
                stderr: String::new(),
                cancelled: true,
            });
        }
        guard.insert(id, cancel_tx);
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let app_out = app.clone();
    let source_out = source_path.to_string();
    let tracker_out = tracker.cloned();
    let stdout_task = tokio::spawn(async move {
        let Some(out) = stdout_pipe else {
            return;
        };
        let mut reader = BufReader::new(out);
        let mut line_bytes = Vec::with_capacity(256);
        while let Ok(n) = reader.read_until(b'\n', &mut line_bytes).await {
            if n == 0 {
                break;
            }
            if emit_progress {
                let line = String::from_utf8_lossy(&line_bytes);
                if let Some((out_us, is_end)) = parse_ffmpeg_progress_line(&line) {
                    if is_end {
                        let end_pct = (progress_range.0 + progress_range.1).clamp(0.0, 99.9);
                        let _ = app_out.emit(
                            "media-progress",
                            MediaProgressEvent {
                                path: source_out.clone(),
                                percent: end_pct,
                                out_time_us: duration_s
                                    .map(|d| (d * 1_000_000.0) as u64)
                                    .unwrap_or(0),
                            },
                        );
                        if let Some(ref t) = tracker_out {
                            t.update_item_percent(&app_out, end_pct);
                        } else {
                            crate::update_taskbar_progress(&app_out, "main", Some(end_pct));
                        }
                    } else if let Some(us) = out_us {
                        let raw_pct = duration_s
                            .filter(|d| *d > 0.0)
                            .map(|d| ((us as f64 / 1_000_000.0) / d * 100.0).clamp(0.0, 99.9))
                            .unwrap_or(0.0);
                        let pct = (progress_range.0 + (raw_pct / 100.0) * progress_range.1)
                            .clamp(0.0, 99.9);
                        let _ = app_out.emit(
                            "media-progress",
                            MediaProgressEvent {
                                path: source_out.clone(),
                                percent: pct,
                                out_time_us: us,
                            },
                        );
                        if let Some(ref t) = tracker_out {
                            t.update_item_percent(&app_out, pct);
                        } else {
                            crate::update_taskbar_progress(&app_out, "main", Some(pct));
                        }
                    }
                }
            }
            line_bytes.clear();
        }
    });

    let stderr_task = tokio::spawn(async move {
        let mut stderr_buf = String::new();
        let Some(mut err) = stderr_pipe else {
            return stderr_buf;
        };
        let mut chunk = [0u8; 4096];
        while let Ok(n) = err.read(&mut chunk).await {
            if n == 0 {
                break;
            }
            let text = String::from_utf8_lossy(&chunk[..n]);
            stderr_buf.push_str(&text);
            if stderr_buf.len() > 8192 {
                let mut excess = stderr_buf.len() - 8192;
                while excess < stderr_buf.len() && !stderr_buf.is_char_boundary(excess) {
                    excess += 1;
                }
                stderr_buf.drain(..excess);
            }
        }
        stderr_buf
    });

    let mut exit_code: Option<i32> = None;
    let mut exec_err: Option<MediaError> = None;
    tokio::select! {
        wait_res = child.wait() => {
            match wait_res {
                Ok(status) => exit_code = status.code(),
                Err(e) => exec_err = Some(MediaError::Execution(e.to_string())),
            }
        }
        _ = wait_for_cancel_signal(&mut cancel_rx) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }

    let _ = stdout_task.await;
    let stderr_buf = stderr_task.await.unwrap_or_default();
    reg.children.lock().await.remove(&id);

    if let Some(err) = exec_err {
        return Err(err);
    }

    let cancelled = reg.cancelled.load(Ordering::SeqCst);
    Ok(SidecarRunOutput {
        exit_code,
        stderr: stderr_buf,
        cancelled,
    })
}

async fn probe_duration_via_ffprobe(
    _app: &tauri::AppHandle,
    path: &Path,
) -> Result<Option<f64>, MediaError> {
    let path_str = path.to_string_lossy().into_owned();
    let ffprobe_bin = crate::media::resolve_media_sidecar("ffprobe")?;
    let mut cmd = tokio::process::Command::new(ffprobe_bin);
    crate::media::configure_tokio_no_window(&mut cmd);
    let output = cmd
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
    _app: &tauri::AppHandle,
    info: &MediaInfo,
    temp_dir: Option<&str>,
) -> (OpusCoverInput, Option<PathBuf>, bool) {
    let cover_stream = info.streams.iter().find(|s| s.attached_pic);
    let Some(cs) = cover_stream else {
        return (OpusCoverInput::None, None, false);
    };

    let Ok(ffmpeg_bin) = crate::media::resolve_media_sidecar("ffmpeg") else {
        return (OpusCoverInput::None, None, true);
    };

    let mut cmd = tokio::process::Command::new(ffmpeg_bin);
    crate::media::configure_tokio_no_window(&mut cmd);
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

fn record_media_failure(
    context: &str,
    file_path: &str,
    sidecar: &str,
    args: &[String],
    exit_code: Option<i32>,
    reason: &str,
    stderr: &str,
) -> String {
    let cmd_str = format!(
        "{sidecar} {}",
        crate::error_log::format_cli_args(sidecar, args)
    );
    let log_detail = if stderr.trim().is_empty() {
        format!("{reason} (exit_code={exit_code:?})")
    } else {
        format!("{reason} (exit_code={exit_code:?})\n{}", stderr.trim())
    };
    crate::error_log::append_entry(
        "ERROR",
        context,
        Some(file_path),
        Some(&cmd_str),
        &log_detail,
    );
    crate::error_log::summarize_stderr(reason, stderr)
}

fn gpu_to_cpu_video_codec(codec: VideoCodec) -> Option<VideoCodec> {
    match codec {
        VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf | VideoCodec::Av1Vaapi => Some(VideoCodec::Av1Cpu),
        VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf => {
            Some(VideoCodec::HevcCpu)
        }
        VideoCodec::H264Nvenc | VideoCodec::H264Qsv | VideoCodec::H264Amf => {
            Some(VideoCodec::H264Cpu)
        }
        VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi => Some(VideoCodec::Vp9),
        _ => None,
    }
}

async fn process_single_item(
    app: &tauri::AppHandle,
    probe: &ProbeResult,
    opts: &MediaCompressionOptions,
    temp_dir: Option<&str>,
    tracker: Option<&Arc<BatchTaskbarTracker>>,
    metadata_edit: Option<&MetadataEdit>,
) -> OptimizedMediaItem {
    let _ = app.emit(
        "media-progress",
        MediaProgressEvent {
            path: probe.info.path.clone(),
            percent: 0.0,
            out_time_us: 0,
        },
    );
    let result = if let Some(edit) = metadata_edit {
        process_metadata_edit(app, probe, edit, temp_dir, tracker).await
    } else {
        process_single_item_inner(app, probe, opts, temp_dir, tracker).await
    };
    let _ = app.emit(
        "media-progress",
        MediaProgressEvent {
            path: probe.info.path.clone(),
            percent: 100.0,
            out_time_us: probe
                .info
                .duration_s
                .map(|d| (d.max(0.0) * 1_000_000.0) as u64)
                .unwrap_or(0),
        },
    );
    if let Some(t) = tracker {
        t.mark_item_done(app);
    }
    result
}

async fn process_metadata_edit(
    app: &tauri::AppHandle,
    probe: &ProbeResult,
    edit: &MetadataEdit,
    temp_dir: Option<&str>,
    tracker: Option<&Arc<BatchTaskbarTracker>>,
) -> OptimizedMediaItem {
    let source = &probe.info.path;
    let ext = Path::new(source).extension().and_then(|ext| ext.to_str()).unwrap_or_default();
    let format = ext.to_ascii_lowercase();
    let supported = match probe.category {
        Category::Image => matches!(format.as_str(), "jpg" | "jpeg" | "png" | "webp"),
        Category::Video => matches!(format.as_str(), "mp4" | "mov" | "mkv" | "webm"),
        Category::Audio => matches!(format.as_str(), "mp3" | "m4a" | "flac" | "ogg" | "opus"),
        Category::Other => false,
    };
    let failed = |detail| build_kept_original_item(
        probe, OptimizationStatus::Failed, None, Some(detail));
    if !supported {
        return failed(format!("Formato não suportado para alterar só metadados: .{ext}"));
    }
    if is_processing_cancelled() {
        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
    }

    let temp = make_temp_path(source, temp_dir, ext);
    let write = async {
        if probe.category == Category::Image {
            let (src, output, edit) = (PathBuf::from(source), temp.clone(), edit.clone());
            tokio::task::spawn_blocking(move || super::image_metadata::rewrite_original(
                &src, &output, &format, edit.strip, &edit.fields))
                .await.map_err(|err| MediaError::Execution(err.to_string()))??;
        } else {
            let args = super::metadata_edit::remux_args(&probe.info, &temp, &format, edit);
            let run = run_sidecar_monitored(app, "ffmpeg", &args, source, probe.info.duration_s, true, tracker, None).await?;
            if run.exit_code != Some(0) {
                return Err(MediaError::Execution(record_media_failure(
                    "media::metadata", source, "ffmpeg", &args, run.exit_code,
                    "Falha ao alterar metadados sem recodificar", &run.stderr)));
            }
            super::metadata_edit::verify_remux(&probe.info, &temp, edit).await?;
        }
        let bytes = tokio::fs::metadata(&temp).await?.len();
        if bytes == 0 {
            return Err(MediaError::Execution("Saída de metadados vazia".into()));
        }
        Ok::<u64, MediaError>(bytes)
    }.await;

    if is_processing_cancelled() {
        let _ = tokio::fs::remove_file(&temp).await;
        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
    }
    let final_bytes = match write {
        Ok(bytes) => bytes,
        Err(error) => {
            let _ = tokio::fs::remove_file(&temp).await;
            return failed(error.to_string());
        }
    };
    let original_bytes = probe.info.size_bytes;
    OptimizedMediaItem {
        original_path: source.clone(),
        output_path: temp.to_string_lossy().into_owned(),
        category: probe.category,
        status: OptimizationStatus::Optimized,
        original_bytes,
        final_bytes,
        saved_bytes: original_bytes.saturating_sub(final_bytes),
        saved_percent: 100.0 * (1.0 - final_bytes as f64 / original_bytes.max(1) as f64),
        output_ext: ext.to_owned(),
        notice: None,
        error_detail: None,
    }
}

fn remove_passlog_files(passlog_prefix: &Path) {
    let Some(parent) = passlog_prefix.parent() else {
        return;
    };
    let Some(prefix_name) = passlog_prefix.file_name().and_then(|s| s.to_str()) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if let Some(name_str) = name.to_str() {
            if name_str.starts_with(prefix_name) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

async fn process_single_item_inner(
    app: &tauri::AppHandle,
    probe: &ProbeResult,
    opts: &MediaCompressionOptions,
    temp_dir: Option<&str>,
    tracker: Option<&Arc<BatchTaskbarTracker>>,
) -> OptimizedMediaItem {
    if cancel_registry().cancelled.load(Ordering::SeqCst) {
        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
    }

    match probe.category {
        Category::Other => {
            build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None)
        }
        Category::Video => {
            let eff_video = opts.effective_video(&probe.info.path);
            let eff_audio = opts.effective_audio(&probe.info.path);
            if !eff_video.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            let (out_ext, switched_to_mkv) =
                video_output_ext_for_video_options(&probe.info, eff_video);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();

            let is_gpu = matches!(
                eff_video.codec,
                VideoCodec::Av1Nvenc
                    | VideoCodec::Av1Qsv
                    | VideoCodec::Av1Amf
                    | VideoCodec::Av1Vaapi
                    | VideoCodec::HevcNvenc
                    | VideoCodec::HevcQsv
                    | VideoCodec::HevcAmf
                    | VideoCodec::H264Nvenc
                    | VideoCodec::H264Qsv
                    | VideoCodec::H264Amf
                    | VideoCodec::Vp9Qsv
                    | VideoCodec::Vp9Vaapi
            );
            if eff_video.codec == VideoCodec::Av1Cpu && eff_video.max_fps.is_none()
                && probe.info.primary_video_stream().and_then(|s|s.fps).is_some_and(|fps|fps > 240.0) {
                return build_kept_original_item(probe, OptimizationStatus::Failed, Some(BADGE_FAILED.into()),
                    Some("AV1 por CPU aceita até 240 fps. Selecione um limite de FPS para converter esta mídia.".into()));
            }
            let use_two_pass =
                eff_video.multipass && !is_gpu && supports_cpu_two_pass_vbr(eff_video.codec, eff_video.rate_control);
            // Pass 1 vs Pass 2 duration split calibrated by codec.
            let analysis_share = two_pass_analysis_share(eff_video.codec);
            let passlog_prefix = temp_path.with_extension("passlog");
            let passlog_str = passlog_prefix.to_string_lossy().into_owned();

            let (mut active_args, mut run) = if use_two_pass {
                let pass1_args = build_video_ffmpeg_args_with_pass_and_upscale(
                    &probe.info,
                    &temp_str,
                    &eff_video,
                    &eff_audio,
                    true,
                    TwoPassMode::Pass1,
                    Some(&passlog_str),
                    opts.allow_upscale,
                );
                let pass1_ok = match run_sidecar_monitored_ranged(
                    app,
                    "ffmpeg",
                    &pass1_args,
                    &probe.info.path,
                    probe.info.duration_s,
                    true,
                    tracker,
                    opts.cpu_threads,
                    (0.0, analysis_share),
                )
                .await
                {
                    Ok(r1) if r1.cancelled => {
                        remove_passlog_files(&passlog_prefix);
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        return build_kept_original_item(
                            probe,
                            OptimizationStatus::Cancelled,
                            None,
                            None,
                        );
                    }
                    Ok(r1) => r1.exit_code == Some(0),
                    Err(_) => false,
                };

                let (pass2_args, pass2_range) = if pass1_ok {
                    let _ = app.emit(
                        "media-progress",
                        MediaProgressEvent {
                            path: probe.info.path.clone(),
                            percent: analysis_share,
                            out_time_us: 0,
                        },
                    );
                    if let Some(t) = tracker {
                        t.update_item_percent(app, analysis_share);
                    }
                    (
                        build_video_ffmpeg_args_with_pass_and_upscale(
                            &probe.info,
                            &temp_str,
                            &eff_video,
                            &eff_audio,
                            true,
                            TwoPassMode::Pass2,
                            Some(&passlog_str),
                            opts.allow_upscale,
                        ),
                        (analysis_share, 100.0 - analysis_share),
                    )
                } else {
                    remove_passlog_files(&passlog_prefix);
                    (
                        build_video_ffmpeg_args_with_upscale(
                            &probe.info,
                            &temp_str,
                            &eff_video,
                            &eff_audio,
                            true,
                            opts.allow_upscale,
                        ),
                        (0.0, 100.0),
                    )
                };

                let r2_res = run_sidecar_monitored_ranged(
                    app,
                    "ffmpeg",
                    &pass2_args,
                    &probe.info.path,
                    probe.info.duration_s,
                    true,
                    tracker,
                    opts.cpu_threads,
                    pass2_range,
                )
                .await;
                remove_passlog_files(&passlog_prefix);
                match r2_res {
                    Ok(r) => (pass2_args, r),
                    Err(e) => {
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        let detail = record_media_failure(
                            "media::video",
                            &probe.info.path,
                            "ffmpeg",
                            &pass2_args,
                            None,
                            &e.to_string(),
                            "",
                        );
                        return build_kept_original_item(
                            probe,
                            OptimizationStatus::Failed,
                            Some(BADGE_FAILED.to_string()),
                            Some(detail),
                        );
                    }
                }
            } else {
                let args = build_video_ffmpeg_args_with_upscale(
                    &probe.info,
                    &temp_str,
                    &eff_video,
                    &eff_audio,
                    true,
                    opts.allow_upscale,
                );
                let r = match run_sidecar_monitored(
                    app,
                    "ffmpeg",
                    &args,
                    &probe.info.path,
                    probe.info.duration_s,
                    true,
                    tracker,
                    opts.cpu_threads,
                )
                .await
                {
                    Ok(r) => r,
                    Err(e) => {
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        let detail = record_media_failure(
                            "media::video",
                            &probe.info.path,
                            "ffmpeg",
                            &args,
                            None,
                            &e.to_string(),
                            "",
                        );
                        return build_kept_original_item(
                            probe,
                            OptimizationStatus::Failed,
                            Some(BADGE_FAILED.to_string()),
                            Some(detail),
                        );
                    }
                };
                (args, r)
            };

            // Spec 4.3 Rule 5: GPU 8-bit nv12 fallback if 10-bit p010le failed
            if !run.cancelled && is_gpu && run.exit_code != Some(0) {
                let _ = tokio::fs::remove_file(&temp_path).await;
                let _ = app.emit(
                    "media-progress",
                    MediaProgressEvent {
                        path: probe.info.path.clone(),
                        percent: 0.0,
                        out_time_us: 0,
                    },
                );
                let fallback_args = build_video_ffmpeg_args_with_upscale(
                    &probe.info,
                    &temp_str,
                    &eff_video,
                    &eff_audio,
                    false,
                    opts.allow_upscale,
                );
                if let Ok(r2) = run_sidecar_monitored(
                    app,
                    "ffmpeg",
                    &fallback_args,
                    &probe.info.path,
                    probe.info.duration_s,
                    true,
                    tracker,
                    opts.cpu_threads,
                )
                .await
                {
                    active_args = fallback_args;
                    run = r2;
                }
            }

            // Automatic GPU -> CPU fallback if hardware encoding failed on both 10-bit and 8-bit
            if !run.cancelled && is_gpu && run.exit_code != Some(0) {
                if let Some(cpu_codec) = gpu_to_cpu_video_codec(eff_video.codec) {
                    let gpu_cmd = format!(
                        "ffmpeg {}",
                        crate::error_log::format_cli_args("ffmpeg", &active_args)
                    );
                    crate::error_log::append_entry(
                        "WARN",
                        "media::video_gpu_fallback",
                        Some(&probe.info.path),
                        Some(&gpu_cmd),
                        &format!(
                            "Encoder GPU falhou (exit={:?}); tentando fallback automático em CPU ({cpu_codec:?}).\n{}",
                            run.exit_code,
                            run.stderr.trim()
                        ),
                    );
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let _ = app.emit(
                        "media-progress",
                        MediaProgressEvent {
                            path: probe.info.path.clone(),
                            percent: 0.0,
                            out_time_us: 0,
                        },
                    );
                    let mut cpu_opts = eff_video.clone();
                    cpu_opts.codec = cpu_codec;
                    let (min_preset, default_preset) = if cpu_codec == VideoCodec::Av1Cpu {
                        (
                            crate::media::encoder::SVT_AV1_MIN_PRESET,
                            crate::media::encoder::svt_av1_default_preset_for_output(
                                &probe.info,
                                cpu_opts.scale,
                                opts.allow_upscale,
                            ),
                        )
                    } else {
                        (5, 7)
                    };
                    cpu_opts.preset = Some(cpu_opts.preset.unwrap_or(default_preset).clamp(min_preset, 9));
                    let cpu_args = build_video_ffmpeg_args_with_upscale(
                        &probe.info,
                        &temp_str,
                        &cpu_opts,
                        &eff_audio,
                        false,
                        opts.allow_upscale,
                    );
                    if let Ok(r_cpu) = run_sidecar_monitored(
                        app,
                        "ffmpeg",
                        &cpu_args,
                        &probe.info.path,
                        probe.info.duration_s,
                        true,
                        tracker,
                        opts.cpu_threads,
                    )
                    .await
                    {
                        active_args = cpu_args;
                        run = r_cpu;
                    }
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
                opts.allow_larger,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes.saturating_sub(temp_size);
                    let pct = if probe.info.size_bytes > 0 {
                        (1.0 - temp_size as f64 / probe.info.size_bytes as f64) * 100.0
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
                    let detail = record_media_failure(
                        "media::video",
                        &probe.info.path,
                        "ffmpeg",
                        &active_args,
                        run.exit_code,
                        &reason,
                        &run.stderr,
                    );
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
            let eff_audio = opts.effective_audio(&probe.info.path);
            if !eff_audio.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            let out_ext = audio_output_ext(eff_audio.codec);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();
            let source_duration = super::estimate::audio_output_source_duration(&probe.info, eff_audio);

            let (opus_cover, meta_tmp, cover_lost) =
                if eff_audio.codec == AudioCodec::Opus && !eff_audio.strip_metadata {
                    prepare_opus_cover(app, &probe.info, temp_dir).await
                } else {
                    (OpusCoverInput::None, None, false)
                };

            let args =
                build_audio_ffmpeg_args(&probe.info, &temp_str, &eff_audio, &opus_cover);
            let run_res = run_sidecar_monitored(
                app,
                "ffmpeg",
                &args,
                &probe.info.path,
                source_duration,
                true,
                tracker,
                opts.cpu_threads,
            )
            .await;

            if let Some(mp) = meta_tmp {
                let _ = tokio::fs::remove_file(mp).await;
            }

            let run = match run_res {
                Ok(r) => r,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = record_media_failure(
                        "media::audio",
                        &probe.info.path,
                        "ffmpeg",
                        &args,
                        None,
                        &e.to_string(),
                        "",
                    );
                    return build_kept_original_item(
                        probe,
                        OptimizationStatus::Failed,
                        Some(BADGE_FAILED.to_string()),
                        Some(detail),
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
                source_duration,
                new_dur,
                true,
                opts.allow_larger,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes.saturating_sub(temp_size);
                    let pct = if probe.info.size_bytes > 0 {
                        (1.0 - temp_size as f64 / probe.info.size_bytes as f64) * 100.0
                    } else {
                        0.0
                    };
                    let had_multichannel = probe
                        .info
                        .streams
                        .iter()
                        .find(|s| s.codec_type.eq_ignore_ascii_case("audio"))
                        .and_then(|s| s.channels)
                        .is_some_and(|ch| ch > 2);
                    let has_multiple_tracks = probe.info.streams.iter()
                        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
                        .nth(1).is_some();
                    let notice = if cover_lost {
                        Some(WARNING_COVER_LOST.to_string())
                    } else if eff_audio.codec == AudioCodec::Mp3 && has_multiple_tracks {
                        Some("mp3_first_track_only".to_string())
                    } else if eff_audio.codec == AudioCodec::Mp3 && had_multichannel && !eff_audio.mono {
                        Some("mp3_multichannel_downmix".to_string())
                    } else {
                        None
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
                        notice,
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
                    let detail = record_media_failure(
                        "media::audio",
                        &probe.info.path,
                        "ffmpeg",
                        &args,
                        run.exit_code,
                        &reason,
                        &run.stderr,
                    );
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
            let eff_image = opts.effective_image(&probe.info.path);
            if !eff_image.enabled {
                return build_kept_original_item(probe, OptimizationStatus::Passthrough, None, None);
            }
            let is_anim_gif = matches!(eff_image.codec, ImageCodec::Avif | ImageCodec::Webp)
                && is_animated_gif(&probe.info.path, &probe.info.format_name);
            let anim_avif_ord = animated_avif_stream_ordinal(&probe.info);
            let is_anim_webp = is_animated_webp_file(Path::new(&probe.info.path));
            let target_dims = probe
                .info
                .effective_image_dimensions()
                .and_then(|(w, h)| scale_target_with_upscale(w, h, eff_image.scale, opts.allow_upscale));
            if (anim_avif_ord.is_some() && eff_image.codec == ImageCodec::Jpeg) || !is_optimizable_probed_image(&probe.info, eff_image) {
                return build_kept_original_item(
                    probe,
                    OptimizationStatus::Passthrough,
                    Some(BADGE_PASSTHROUGH_IMAGE.to_string()),
                    None,
                );
            }
            let out_ext = image_output_ext(eff_image.codec);
            let temp_path = make_temp_path(&probe.info.path, temp_dir, out_ext);
            let temp_str = temp_path.to_string_lossy().into_owned();

            let uses_frame_plan = is_anim_webp || is_anim_gif
                || (anim_avif_ord.is_some() && eff_image.transforms_animation());
            if uses_frame_plan {
                let result = async {
                    let plan = super::animation::prepare_async(&probe.info, &temp_path,
                        eff_image, target_dims, None, opts.cpu_threads, is_processing_cancelled).await?;
                    for spec in &plan.commands {
                        let run = run_sidecar_monitored(app, spec.sidecar, &spec.args, &probe.info.path,
                            None, false, tracker, opts.cpu_threads).await?;
                        if run.cancelled || run.exit_code != Some(0) {
                            return Err(MediaError::Execution(run.stderr));
                        }
                    }
                    plan.finish(&temp_path)?;
                    Ok::<(), MediaError>(())
                }.await;
                if let Err(error) = result {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    if is_processing_cancelled() {
                        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
                    }
                    let detail = record_media_failure("media::animation", &probe.info.path,
                        "image-encoder", &[], None, &error.to_string(), "");
                    return build_kept_original_item(probe, OptimizationStatus::Failed,
                        Some(BADGE_FAILED.into()), Some(detail));
                }
            } else {
                let is_anim_avif = anim_avif_ord.is_some();
                let effective_denoise = if eff_image.avif_lossless || eff_image.codec == ImageCodec::Png {
                    ImageDenoiseLevel::Off
                } else {
                    eff_image.denoise
                };
                let mut inter_png_path: Option<PathBuf> = None;
                let use_inter_png = !is_anim_gif
                    && !is_anim_avif
                    && (needs_intermediate_png_for_image(&probe.info.path, eff_image.codec)
                        || (eff_image.codec == ImageCodec::Avif && target_dims.is_some())
                        || (effective_denoise != ImageDenoiseLevel::Off
                            && matches!(eff_image.codec, ImageCodec::Avif | ImageCodec::Webp)));
                let effective_in = if use_inter_png {
                    let inter = make_temp_path(&probe.info.path, temp_dir, "png");
                    let inter_str = inter.to_string_lossy().into_owned();
                    let dec_args = build_static_image_decode_png_args_with_denoise(
                        &probe.info,
                        &inter_str,
                        target_dims,
                        effective_denoise,
                    );
                    let dec_run = match run_sidecar_monitored(
                        app,
                        "ffmpeg",
                        &dec_args,
                        &probe.info.path,
                        None,
                        false,
                        tracker,
                        opts.cpu_threads,
                    )
                    .await
                    {
                        Ok(r) => r,
                        Err(e) => {
                            let _ = tokio::fs::remove_file(&inter).await;
                            let _ = tokio::fs::remove_file(&temp_path).await;
                            let detail = record_media_failure(
                                "media::image_decode",
                                &probe.info.path,
                                "ffmpeg",
                                &dec_args,
                               None,
                                &e.to_string(),
                                "",
                            );
                            return build_kept_original_item(
                                probe,
                                OptimizationStatus::Failed,
                                Some(BADGE_FAILED.to_string()),
                                Some(detail),
                            );
                        }
                    };
                    if dec_run.cancelled || is_processing_cancelled() {
                        let _ = tokio::fs::remove_file(&inter).await;
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None);
                    }
                    if dec_run.exit_code != Some(0) || !inter.is_file() {
                        let _ = tokio::fs::remove_file(&inter).await;
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        let detail = record_media_failure(
                            "media::image_decode",
                            &probe.info.path,
                            "ffmpeg",
                            &dec_args,
                            dec_run.exit_code,
                            "Falha ao decodificar imagem intermediária",
                            &dec_run.stderr,
                        );
                        return build_kept_original_item(
                            probe,
                            OptimizationStatus::Failed,
                            Some(BADGE_FAILED.to_string()),
                            Some(detail),
                        );
                    }
                    inter_png_path = Some(inter);
                    inter_str
                } else {
                    probe.info.path.clone()
                };

                let spec = if let Some(ord) = anim_avif_ord {
                    let plays = if eff_image.codec == ImageCodec::Avif {
                        let source = PathBuf::from(&probe.info.path);
                        let timing = tokio::task::spawn_blocking(move || {
                            super::animation_timing::read_avif_timing(&source)
                        }).await.map_err(std::io::Error::other).and_then(|result| result);
                        match timing {
                            Ok(Some(timing)) if timing.plays <= i32::MAX as u32 => Some(timing.plays),
                            other => {
                                let reason = match other {
                                    Ok(Some(_)) => "Repetições excedem o limite do codificador AVIF".to_owned(),
                                    Ok(None) => "Tempos dos quadros AVIF indisponíveis".to_owned(),
                                    Err(error) => error.to_string(),
                                };
                                let detail = record_media_failure("media::animation", &probe.info.path,
                                    "animation-timing", &[], None, &reason, "");
                                return build_kept_original_item(probe, OptimizationStatus::Failed,
                                    Some(BADGE_FAILED.into()), Some(detail));
                            }
                        }
                    } else { None };
                    animated_avif_command(&probe.info, ord, &temp_str, eff_image, target_dims, plays)
                } else {
                    let rem_scale = if use_inter_png { None } else { target_dims };
                    build_image_args_with_scale(&effective_in, &temp_str, &eff_image, rem_scale)
                };

                let run_res = run_sidecar_monitored(
                    app,
                    spec.sidecar,
                    &spec.args,
                    &probe.info.path,
                    probe.info.duration_s,
                    is_anim_gif || is_anim_avif,
                    tracker,
                    opts.cpu_threads,
                )
                .await;

                if let Some(ip) = inter_png_path {
                    let _ = tokio::fs::remove_file(ip).await;
                }

                let run = match run_res {
                    Ok(r) => r,
                    Err(e) => {
                        let _ = tokio::fs::remove_file(&temp_path).await;
                        let detail = record_media_failure(
                            "media::image",
                            &probe.info.path,
                            spec.sidecar,
                            &spec.args,
                            None,
                            &e.to_string(),
                            "",
                        );
                        return build_kept_original_item(
                            probe,
                            OptimizationStatus::Failed,
                            Some(BADGE_FAILED.to_string()),
                            Some(detail),
                        );
                    }
                };

                if run.cancelled || run.exit_code != Some(0) {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    if run.cancelled { return build_kept_original_item(probe, OptimizationStatus::Cancelled, None, None); }
                    let detail = record_media_failure("media::image", &probe.info.path, spec.sidecar,
                        &spec.args, run.exit_code, "Falha no codificador", &run.stderr);
                    return build_kept_original_item(probe, OptimizationStatus::Failed, Some(BADGE_FAILED.into()), Some(detail));
                }
            }

            if !uses_frame_plan && anim_avif_ord.is_some() && matches!(eff_image.codec, ImageCodec::Webp | ImageCodec::Png) {
                let source = PathBuf::from(&probe.info.path);
                let output = temp_path.clone();
                let codec = eff_image.codec;
                let timing_result = tokio::task::spawn_blocking(move || {
                    super::animation_timing::restore_avif_timing(&source, &output, codec)
                }).await.map_err(std::io::Error::other).and_then(|result| result);
                if let Err(error) = timing_result {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = record_media_failure("media::animation", &probe.info.path,
                        "animation-timing", &[], None, &error.to_string(), "");
                    return build_kept_original_item(probe, OptimizationStatus::Failed,
                        Some(BADGE_FAILED.into()), Some(detail));
                }
            }

            if let Err(error) = super::image_metadata::write_fields(&temp_path, eff_image.codec, &eff_image.metadata_overrides) {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return build_kept_original_item(probe, OptimizationStatus::Failed,
                    Some(BADGE_FAILED.into()), Some(error.to_string()));
            }
            let temp_size = tokio::fs::metadata(&temp_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0);
            let exit_ok = temp_size > 0;

            match evaluate_anti_inflation(
                probe.info.size_bytes,
                temp_size,
                exit_ok,
                None,
                None,
                false,
                opts.allow_larger,
            ) {
                GuardVerdict::Accept => {
                    let saved = probe.info.size_bytes.saturating_sub(temp_size);
                    let pct = if probe.info.size_bytes > 0 {
                        (1.0 - temp_size as f64 / probe.info.size_bytes as f64) * 100.0
                    } else {
                        0.0
                    };
                    let is_16bit_src = probe
                        .info
                        .primary_video_stream()
                        .and_then(|s| s.pix_fmt.as_deref())
                        .is_some_and(|p| {
                            p.contains("48") || p.contains("64") || p.starts_with("gray16")
                        });
                    let img_notice = (eff_image.codec == ImageCodec::Avif
                        && eff_image.avif_lossless
                        && is_16bit_src)
                        .then(|| "avif_lossless_12bit_limit".to_string());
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
                        notice: img_notice,
                        error_detail: None,
                    }
                }
                GuardVerdict::RejectInflated => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let notice = if target_dims.is_some() && matches!(eff_image.scale, super::probe::ScaleMode::MaxPixels(_)) {
                        "image_pixel_ceiling_inflated"
                    } else {
                        BADGE_ALREADY_OPTIMAL
                    };
                    build_kept_original_item(
                        probe,
                        OptimizationStatus::KeptOriginal,
                        Some(notice.to_string()),
                        None,
                    )
                }
                GuardVerdict::RejectInvalid(reason) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    let detail = record_media_failure(
                        "media::image",
                        &probe.info.path,
                        "image-encoder",
                        &[],
                        None,
                        &reason,
                        "",
                    );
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
pub async fn cancel_media_batch(app: tauri::AppHandle) -> Result<(), MediaError> {
    let reg = cancel_registry();
    reg.cancelled.store(true, Ordering::SeqCst);
    let mut children = reg.children.lock().await;
    for (_, cancel_tx) in children.drain() {
        let _ = cancel_tx.send(true);
    }
    crate::update_taskbar_progress(&app, "main", None);
    Ok(())
}

#[tauri::command]
pub async fn optimize_media_batch(
    app: tauri::AppHandle,
    items: Vec<ProbeResult>,
    mut options: MediaCompressionOptions,
    temp_dir: Option<String>,
    metadata_only: Option<HashMap<String, MetadataEdit>>,
) -> Result<OptimizeBatchResult, MediaError> {
    let metadata_only = metadata_only.unwrap_or_default();
    cleanup_media_temps_sync();
    cancel_registry().cancelled.store(false, Ordering::SeqCst);
    let _taskbar_guard = crate::TaskbarProgressGuard::new(&app, "main");
    let tracker = BatchTaskbarTracker::new(items.len());

    if let Some(ref td) = temp_dir {
        if !td.trim().is_empty() {
            tokio::fs::create_dir_all(td).await?;
        }
    }

    let mut results: Vec<Option<OptimizedMediaItem>> = vec![None; items.len()];

    // Non-video encodes normally run concurrently. With a CPU limit, run one
    // at a time so their combined work stays within the selected budget.
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    options.cpu_threads = options.cpu_threads.map(|n| n.clamp(1, cpus));
    let max_parallel = if options.cpu_threads.is_some() {
        1
    } else {
        (cpus / 2).max(1)
    };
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
        let tracker_c = tracker.clone();
        let metadata_edit = metadata_only.get(&item.info.path).cloned();
        join_set.spawn(async move {
            let _permit = permit;
            let res =
                process_single_item(&app_c, &item_c, &opts_c, td_c.as_deref(), Some(&tracker_c), metadata_edit.as_ref())
                    .await;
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
        let res = process_single_item(
            &app,
            item,
            &options,
            temp_dir.as_deref(),
            Some(&tracker),
            metadata_only.get(&item.info.path),
        )
        .await;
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
    use crate::media::encoder::{
        build_image_args, build_video_ffmpeg_args,
        build_video_ffmpeg_args_with_pass,
    };
    use crate::media::estimate::{
        AudioOptions, ImageCodec, ImageOptions, QualityTier, VideoOptions, VideoRateControl,
    };
    use crate::media::probe::classify;

    #[test]
    fn anti_inflation_guard_verdicts() {
        assert_eq!(evaluate_anti_inflation(10, 20, true, None, None, false, true), GuardVerdict::Accept);
        assert!(matches!(evaluate_anti_inflation(10, 20, false, None, None, false, true), GuardVerdict::RejectInvalid(_)));

        assert_eq!(
            evaluate_anti_inflation(1000, 700, true, Some(10.0), Some(10.2), true, false),
            GuardVerdict::Accept
        );
        // Exact tie or larger => RejectInflated
        assert_eq!(
            evaluate_anti_inflation(1000, 1000, true, Some(10.0), Some(10.0), true, false),
            GuardVerdict::RejectInflated
        );
        assert_eq!(
            evaluate_anti_inflation(1000, 1200, true, Some(10.0), Some(10.0), false, false),
            GuardVerdict::RejectInflated
        );
        // Zero bytes => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 0, true, Some(10.0), Some(10.0), true, false),
            GuardVerdict::RejectInvalid(_)
        ));
        // Duration mismatch > 1.0s => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 500, true, Some(10.0), Some(11.5), true, false),
            GuardVerdict::RejectInvalid(_)
        ));
        // Exit failed => RejectInvalid
        assert!(matches!(
            evaluate_anti_inflation(1000, 500, false, Some(10.0), Some(10.0), true, false),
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
            multipass: true,
            enabled: true,
            codec: VideoCodec::Av1Cpu,
            rate_control: VideoRateControl::Basic(QualityTier::Medium),
            preset: Some(7),
            scale: crate::media::probe::ScaleMode::Original,
            denoise_enabled: true,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            output_container: Default::default(),
            max_fps: None,
            audio_codec: None,
            audio_bitrate_kbps: None,
        };
        let aopts = AudioOptions {
            mono: false,
            enabled: true,
            codec: AudioCodec::Opus,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            bitrate_kbps: None,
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
                true,
                false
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
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: crate::media::probe::ScaleMode::Original,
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
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: crate::media::probe::ScaleMode::Original,
            },
        );
        let webp_run = Command::new(&cwebp).args(&webp_spec.args).output().unwrap();
        assert!(webp_run.status.success());
        assert!(std::fs::metadata(&out_webp).unwrap().len() > 0);

        let out_jpg = tmp.path().join("test.jpg");
        let jpg_spec = build_image_args(
            src_png.to_str().unwrap(),
            out_jpg.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Jpeg,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: crate::media::probe::ScaleMode::Original,
            },
        );
        let jpg_run = Command::new(&ffmpeg).args(&jpg_spec.args).output().unwrap();
        assert!(
            jpg_run.status.success(),
            "ffmpeg jpeg failed: {}",
            String::from_utf8_lossy(&jpg_run.stderr)
        );
        assert!(std::fs::metadata(&out_jpg).unwrap().len() > 0);

        let out_png_re = tmp.path().join("test_out.png");
        let png_spec = build_image_args(
            src_png.to_str().unwrap(),
            out_png_re.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Png,
                tier: QualityTier::High,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: crate::media::probe::ScaleMode::Original,
            },
        );
        let png_run = Command::new(&ffmpeg).args(&png_spec.args).output().unwrap();
        assert!(
            png_run.status.success(),
            "ffmpeg png failed: {}",
            String::from_utf8_lossy(&png_run.stderr)
        );
        assert!(std::fs::metadata(&out_png_re).unwrap().len() > 0);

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

        // 7. Test real animated GIF -> animated AVIF via ffmpeg + libsvtav1
        let src_gif = tmp.path().join("anim.gif");
        let make_gif = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=160x120:r=10:d=1",
                "-vf",
                "split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
                src_gif.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            make_gif.status.success(),
            "gif gen failed: {}",
            String::from_utf8_lossy(&make_gif.stderr)
        );
        let gif_probe = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                src_gif.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let gif_info = parse_ffprobe_json(
            src_gif.to_str().unwrap(),
            &String::from_utf8_lossy(&gif_probe.stdout),
        )
        .unwrap();
        assert_eq!(classify(&gif_info), Category::Image);
        let avif_img_opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            quality: Some(70),
            avif_lossless: false,
            animation: Default::default(),
            png_color_bits: None,
            speed: None,
            denoise: ImageDenoiseLevel::Off,
            keep_optimized_formats: true,
            scale: crate::media::probe::ScaleMode::Original,
        };
        assert!(crate::media::estimate::is_optimizable_image_for_options(
            &gif_info.path,
            &gif_info.format_name,
            &avif_img_opts
        ));
        let out_anim_avif = tmp.path().join("anim_out.avif");
        let plan = crate::media::animation::prepare(Path::new(&gif_info.path), &out_anim_avif,
            &avif_img_opts, None, None, || false).unwrap();
        let anim_run = Command::new(&avifenc).args(&plan.commands[0].args).output().unwrap();
        assert!(
            anim_run.status.success(),
            "gif->avif failed: {}",
            String::from_utf8_lossy(&anim_run.stderr)
        );
        assert!(std::fs::metadata(&out_anim_avif).unwrap().len() > 0);
        let avif_probe = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                out_anim_avif.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let avif_info = parse_ffprobe_json(
            out_anim_avif.to_str().unwrap(),
            &String::from_utf8_lossy(&avif_probe.stdout),
        )
        .unwrap();
        assert!(avif_info.streams.iter().any(|s| s.codec_type == "video"));

        // 8. Test real 2-pass VBR for CPU encoders (libsvtav1, libx265, libvpx-vp9)
        for (tag, codec, ext) in [
            ("svtav1", VideoCodec::Av1Cpu, "mp4"),
            ("x265", VideoCodec::HevcCpu, "mp4"),
            ("vp9", VideoCodec::Vp9, "webm"),
        ] {
            let mut vbr_opts = vopts.clone();
            vbr_opts.codec = codec;
            vbr_opts.rate_control = VideoRateControl::VbrKbps(450);
            let out_2p = tmp.path().join(format!("out_2p_{tag}.{ext}"));
            let passlog = out_2p.with_extension("passlog");
            let passlog_str = passlog.to_string_lossy().into_owned();

            let p1_args = build_video_ffmpeg_args_with_pass(
                &src_info,
                out_2p.to_str().unwrap(),
                &vbr_opts,
                &aopts,
                true,
                TwoPassMode::Pass1,
                Some(&passlog_str),
            );
            let p1_run = Command::new(&ffmpeg).args(&p1_args).output().unwrap();
            assert!(
                p1_run.status.success(),
                "{tag} 2-pass pass1 failed: {}",
                String::from_utf8_lossy(&p1_run.stderr)
            );

            let p2_args = build_video_ffmpeg_args_with_pass(
                &src_info,
                out_2p.to_str().unwrap(),
                &vbr_opts,
                &aopts,
                true,
                TwoPassMode::Pass2,
                Some(&passlog_str),
            );
            let p2_run = Command::new(&ffmpeg).args(&p2_args).output().unwrap();
            assert!(
                p2_run.status.success(),
                "{tag} 2-pass pass2 failed: {}",
                String::from_utf8_lossy(&p2_run.stderr)
            );
            assert!(std::fs::metadata(&out_2p).unwrap().len() > 0);
            remove_passlog_files(&passlog);
        }
    }

    #[test]
    fn two_pass_progress_shares_reflect_real_encoder_ratios() {
        assert_eq!(two_pass_analysis_share(VideoCodec::Av1Cpu), 35.0);
        assert_eq!(two_pass_analysis_share(VideoCodec::HevcCpu), 50.0);
        assert_eq!(two_pass_analysis_share(VideoCodec::Vp9), 10.0);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn real_sidecar_image_denoise_and_speed_execute_cleanly() {
        use crate::media::encoder::{
            build_image_args, build_static_image_decode_png_args_with_denoise,
        };
        use crate::media::estimate::ImageDenoiseLevel;
        use crate::media::probe::{parse_ffprobe_json, ScaleMode};
        use std::process::Command;

        let bin_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
        let ffmpeg = bin_dir.join("ffmpeg-x86_64-pc-windows-msvc.exe");
        let ffprobe = bin_dir.join("ffprobe-x86_64-pc-windows-msvc.exe");
        let avifenc = bin_dir.join("avifenc-x86_64-pc-windows-msvc.exe");
        let cwebp = bin_dir.join("cwebp-x86_64-pc-windows-msvc.exe");
        if !ffmpeg.exists() || !ffprobe.exists() || !avifenc.exists() || !cwebp.exists() {
            return;
        }

        let tmp = tempfile::tempdir().expect("tempdir");
        let src_png = tmp.path().join("src_noisy.png");
        let dn_png = tmp.path().join("dn_static.png");
        let out_avif = tmp.path().join("out_s5.avif");
        let out_webp = tmp.path().join("out_m4.webp");

        let gen = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=64x64:rate=1:duration=1",
                "-frames:v",
                "1",
                src_png.to_str().unwrap(),
            ])
            .output()
            .expect("generate src png");
        assert!(
            gen.status.success(),
            "png gen failed: {}",
            String::from_utf8_lossy(&gen.stderr)
        );

        let pr = Command::new(&ffprobe)
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                src_png.to_str().unwrap(),
            ])
            .output()
            .expect("ffprobe src png");
        assert!(pr.status.success());
        let src_info = parse_ffprobe_json(
            src_png.to_str().unwrap(),
            &String::from_utf8_lossy(&pr.stdout),
        )
        .unwrap();

        let dn_args = build_static_image_decode_png_args_with_denoise(
            &src_info,
            dn_png.to_str().unwrap(),
            None,
            ImageDenoiseLevel::Light,
        );
        let dn_run = Command::new(&ffmpeg).args(&dn_args).output().expect("run bilateral denoise");
        assert!(
            dn_run.status.success(),
            "static bilateral denoise failed: {}",
            String::from_utf8_lossy(&dn_run.stderr)
        );
        assert!(std::fs::metadata(&dn_png).unwrap().len() > 0);

        let avif_spec = build_image_args(
            dn_png.to_str().unwrap(),
            out_avif.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                quality: Some(78),
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: Some(5),
                denoise: ImageDenoiseLevel::Light,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        let avif_run = Command::new(&avifenc).args(&avif_spec.args).output().expect("run avifenc");
        assert!(
            avif_run.status.success(),
            "avifenc speed 5 failed: {}",
            String::from_utf8_lossy(&avif_run.stderr)
        );
        assert!(std::fs::metadata(&out_avif).unwrap().len() > 0);

        let webp_spec = build_image_args(
            dn_png.to_str().unwrap(),
            out_webp.to_str().unwrap(),
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Webp,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                quality: Some(82),
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: Some(4),
                denoise: ImageDenoiseLevel::Moderate,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        let webp_run = Command::new(&cwebp).args(&webp_spec.args).output().expect("run cwebp");
        assert!(
            webp_run.status.success(),
            "cwebp method 4 failed: {}",
            String::from_utf8_lossy(&webp_run.stderr)
        );
        assert!(std::fs::metadata(&out_webp).unwrap().len() > 0);
    }
}
