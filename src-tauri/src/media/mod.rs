pub mod anti_inflation;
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
    audio_output_ext, build_audio_ffmpeg_args, build_flac_picture_block_b64, build_image_args,
    build_video_ffmpeg_args, image_output_ext, parse_ffmpeg_progress_line, video_output_container,
    video_output_ext_for_probe, ImageCommandSpec, MediaProgressEvent, OpusCoverInput,
};
#[allow(unused_imports)]
pub use estimate::{
    audio_target_kbps, estimate_batch, estimate_item, is_optimizable_image, AudioCodec,
    AudioOptions, BatchEstimate, ImageCodec, ImageOptions, ItemEstimate, MediaCompressionOptions,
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
