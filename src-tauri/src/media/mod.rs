pub mod gpu;
pub mod probe;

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
