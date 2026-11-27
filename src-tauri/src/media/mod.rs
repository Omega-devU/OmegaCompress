mod animation;
mod avif_density;
mod image_metadata;
mod metadata_edit;
pub mod anti_inflation;
mod cpu_limit;
pub mod encoder;
pub mod estimate;
pub mod gpu;
pub mod probe;

#[allow(unused_imports)]
pub use anti_inflation::{
    cancel_media_batch, cleanup_media_temps, cleanup_media_temps_sync, evaluate_anti_inflation,
    optimize_media_batch, GuardVerdict, OptimizationStatus, OptimizeBatchResult,
    OptimizedMediaItem,
};
#[allow(unused_imports)]
pub use encoder::{
    audio_output_ext, build_audio_ffmpeg_args,
    build_flac_picture_block_b64, build_image_args, build_video_ffmpeg_args,
    build_video_ffmpeg_args_with_pass, image_output_ext, parse_ffmpeg_progress_line,
    resolve_video_output_container, supports_cpu_two_pass_vbr, video_output_container,
    video_output_ext_for_options, video_output_ext_for_probe, ImageCommandSpec, MediaProgressEvent,
    OpusCoverInput, TwoPassMode,
};
#[allow(unused_imports)]
pub use estimate::{
    audio_effective_kbps, audio_target_kbps, basic_video_effective_crf, estimate_batch,
    estimate_item, is_animated_gif, is_optimizable_image, is_optimizable_image_for_options,
    video_resolution_crf_offset, AudioCodec, AudioOptions, BatchEstimate, FileMediaOverride,
    ImageCodec, ImageOptions, ItemEstimate, MediaCompressionOptions, OutputContainerOverride,
    QualityTier, VideoCodec, VideoOptions, VideoRateControl,
};
#[allow(unused_imports)]
pub use gpu::detect_gpu;
#[allow(unused_imports)]
pub use probe::{
    classify, has_bitmap_subs_or_attachments, is_interlaced, output_container, parse_ffprobe_json,
    probe_file, scale_target, Category, MediaInfo, OutputContainer, ProbeResult, ScaleClass,
    ScaleMode, StreamInfo,
};

use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    #[error("sidecar error: {0}")]
    Sidecar(String),
    #[error("process execution error: {0}")]
    Execution(String),
    #[error("ffprobe failed (exit {code:?}): {stderr}")]
    FfprobeFailed { code: Option<i32>, stderr: String },
    #[error("ffmpeg failed (exit {code:?}): {stderr}")]
    FfmpegFailed { code: Option<i32>, stderr: String },
    #[error("failed to parse ffprobe JSON: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

impl serde::Serialize for MediaError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

fn bundled_media_filename(name: &str) -> String {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        format!("{name}-x86_64-pc-windows-msvc.exe")
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        format!("{name}-aarch64-pc-windows-msvc.exe")
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        format!("{name}-x86_64-unknown-linux-gnu")
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        format!("{name}-aarch64-unknown-linux-gnu")
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        format!("{name}-x86_64-apple-darwin")
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        format!("{name}-aarch64-apple-darwin")
    }
}

/// Resolves a bundled media sidecar (`ffprobe`, `ffmpeg`, `avifenc`, `cwebp`) across:
/// 1. Same directory as `current_exe()` (NSIS/portable release layout)
/// 2. Triple-suffixed binary alongside `current_exe()`
/// 3. `OmegaCompress_Portatil/Programa/`, `src-tauri/target/release/`, `src-tauri/binaries/`
/// 4. Parent / grandparent directories of `current_exe()` (for `target/debug/deps` tests)
/// 5. `CARGO_MANIFEST_DIR/binaries/<triple-filename>`
pub fn resolve_media_sidecar(name: &str) -> Result<PathBuf, MediaError> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    if cfg!(feature = "public-edition") && matches!(name, "ffmpeg" | "ffprobe") {
        let sidecar = std::env::current_exe()?.with_file_name(&exe_name);
        return if sidecar.is_file() {
            Ok(sidecar)
        } else {
            Err(MediaError::Sidecar(format!("Public edition sidecar missing: {}", sidecar.display())))
        };
    }
    let triple_name = bundled_media_filename(name);

    if let Ok(current) = std::env::current_exe() {
        if let Some(dir) = current.parent() {
            let candidates = [
                dir.join(&exe_name),
                dir.join(&triple_name),
                dir.join("OmegaCompress_Portatil")
                    .join("Programa")
                    .join(&exe_name),
                dir.join("src-tauri")
                    .join("target")
                    .join("release")
                    .join(&exe_name),
                dir.join("src-tauri").join("binaries").join(&triple_name),
            ];
            for candidate in candidates {
                if candidate.is_file() {
                    return Ok(candidate);
                }
            }
            if let Some(parent) = dir.parent() {
                for candidate in [parent.join(&exe_name), parent.join(&triple_name)] {
                    if candidate.is_file() {
                        return Ok(candidate);
                    }
                }
                if let Some(grandparent) = parent.parent() {
                    for candidate in [
                        grandparent.join(&exe_name),
                        grandparent.join(&triple_name),
                    ] {
                        if candidate.is_file() {
                            return Ok(candidate);
                        }
                    }
                }
            }
        }
    }

    let manifest_bin = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(&triple_name);
    if manifest_bin.is_file() {
        return Ok(manifest_bin);
    }

    Err(MediaError::Sidecar(format!(
        "Could not locate bundled '{name}' sidecar (checked current_exe dirs and {})",
        manifest_bin.display()
    )))
}

#[cfg(windows)]
pub(crate) fn configure_tokio_no_window(cmd: &mut tokio::process::Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub(crate) fn configure_tokio_no_window(_cmd: &mut tokio::process::Command) {}
