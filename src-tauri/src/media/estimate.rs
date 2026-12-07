#![allow(dead_code)]

use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tokio::sync::watch;

use crate::media::encoder::{
    animated_avif_command, audio_output_ext, build_audio_ffmpeg_args, build_image_args_with_scale,
    build_static_image_decode_png_args_with_denoise, build_video_ffmpeg_args_with_upscale,
    image_output_ext, needs_intermediate_png_for_image, resolve_video_output_container_for_codec,
    video_output_ext_for_video_options, OpusCoverInput,
};
use crate::media::probe::{
    animated_avif_stream_ordinal, inspect_webp_riff,
    is_animated_webp_file, scale_target_with_upscale, Category, MediaInfo, ProbeResult, ScaleMode,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
// The serialized tier represents compression strength and is shared with the frontend.
pub enum QualityTier {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoCodec {
    Av1Cpu,
    Av1Nvenc,
    Av1Qsv,
    Av1Amf,
    Av1Vaapi,
    HevcCpu,
    HevcNvenc,
    HevcQsv,
    HevcAmf,
    H264Cpu,
    H264Nvenc,
    H264Qsv,
    H264Amf,
    Vp9,
    Vp9Qsv,
    Vp9Vaapi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoRateControl {
    Basic(QualityTier),
    ConstantQuality(u8),
    VbrKbps(u32),
    Adaptive(u8),
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MetadataOverrides {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutputContainerOverride {
    #[default]
    Auto,
    Mp4,
    Mkv,
    Webm,
}

fn default_multipass() -> bool { true }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoAudioCodec {
    Opus,
    Aac,
    Mp3,
    Copy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoOptions {
    #[serde(default = "default_multipass")]
    pub multipass: bool,
    pub enabled: bool,
    pub codec: VideoCodec,
    pub rate_control: VideoRateControl,
    pub preset: Option<u8>,
    pub scale: ScaleMode,
    pub denoise_enabled: bool,
    pub strip_metadata: bool,
    #[serde(default)]
    pub metadata_overrides: MetadataOverrides,
    #[serde(default)]
    pub output_container: OutputContainerOverride,
    #[serde(default)]
    pub max_fps: Option<u32>,
    #[serde(default)]
    pub audio_codec: Option<VideoAudioCodec>,
    #[serde(default)]
    pub audio_bitrate_kbps: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioCodec {
    Opus,
    Mp3,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioOptions {
    pub enabled: bool,
    pub codec: AudioCodec,
    pub tier: QualityTier,
    #[serde(default)]
    pub mono: bool,
    pub strip_metadata: bool,
    #[serde(default)]
    pub metadata_overrides: MetadataOverrides,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageCodec {
    Avif,
    Webp,
    Jpeg,
    Png,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageDenoiseLevel {
    #[default]
    Off,
    Light,
    Moderate,
}

fn default_keep_optimized_formats() -> bool {
    true
}

fn default_image_scale() -> ScaleMode {
    ScaleMode::Original
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageOptions {
    pub enabled: bool,
    pub codec: ImageCodec,
    pub tier: QualityTier,
    pub strip_metadata: bool,
    #[serde(default)]
    pub metadata_overrides: MetadataOverrides,
    #[serde(default)]
    pub quality: Option<u8>,
    #[serde(default)]
    pub speed: Option<u8>,
    #[serde(default)]
    pub denoise: ImageDenoiseLevel,
    #[serde(default)]
    pub animation: AnimationOptions,
    #[serde(default)]
    pub avif_lossless: bool,
    #[serde(default)]
    pub png_color_bits: Option<u8>,
    #[serde(default = "default_keep_optimized_formats")]
    pub keep_optimized_formats: bool,
    #[serde(default = "default_image_scale")]
    pub scale: ScaleMode,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnimationOptions {
    pub max_fps: Option<u32>,
    pub deflicker: bool,
}

impl ImageOptions {
    pub fn animation_fps(&self) -> Option<u32> {
        matches!(self.codec, ImageCodec::Avif | ImageCodec::Webp)
            .then_some(self.animation.max_fps)
            .flatten()
            .filter(|fps| (1..=60).contains(fps))
    }

    pub fn animation_deflicker(&self) -> bool {
        matches!(self.codec, ImageCodec::Avif | ImageCodec::Webp)
            && !self.avif_lossless && self.quality.is_none_or(|q| q < 100)
            && self.animation.deflicker
    }

    pub fn transforms_animation(&self) -> bool {
        self.animation_fps().is_some() || self.animation_deflicker()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileMediaOverride {
    #[serde(default)]
    pub video: Option<VideoOptions>,
    #[serde(default)]
    pub audio: Option<AudioOptions>,
    #[serde(default)]
    pub image: Option<ImageOptions>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaCompressionOptions {
    #[serde(default)]
    pub allow_larger: bool,
    #[serde(default)]
    pub allow_upscale: bool,
    #[serde(default)]
    pub cpu_threads: Option<usize>,
    pub video: VideoOptions,
    pub audio: AudioOptions,
    pub image: ImageOptions,
    #[serde(default)]
    pub file_overrides: HashMap<String, FileMediaOverride>,
}

impl MediaCompressionOptions {
    pub fn effective_video<'a>(&'a self, path: &str) -> &'a VideoOptions {
        self.file_overrides
            .get(path)
            .and_then(|ov| ov.video.as_ref())
            .unwrap_or(&self.video)
    }

    pub fn effective_audio<'a>(&'a self, path: &str) -> &'a AudioOptions {
        self.file_overrides
            .get(path)
            .and_then(|ov| ov.audio.as_ref())
            .unwrap_or(&self.audio)
    }

    pub fn effective_image<'a>(&'a self, path: &str) -> &'a ImageOptions {
        self.file_overrides
            .get(path)
            .and_then(|ov| ov.image.as_ref())
            .unwrap_or(&self.image)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemEstimate {
    pub path: String,
    pub category: Category,
    pub original_bytes: u64,
    pub min_bytes: u64,
    pub max_bytes: u64,
    pub is_exact_vbr: bool,
    pub passthrough: bool,
    #[serde(default)]
    pub is_sampled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchEstimate {
    pub items: Vec<ItemEstimate>,
    pub total_original_bytes: u64,
    pub total_min_bytes: u64,
    pub total_max_bytes: u64,
    #[serde(default)]
    pub is_sampled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleEstimateProgressEvent {
    pub completed: usize,
    pub total: usize,
    pub current_path: String,
}

/// Spec 4.4 channel-scaled audio bitrate in kbps.
pub fn audio_target_kbps(codec: AudioCodec, tier: QualityTier, channels: u32) -> u32 {
    let base_stereo = match (codec, tier) {
        (AudioCodec::Opus, QualityTier::Low) => 128.0,
        (AudioCodec::Opus, QualityTier::Medium) => 96.0,
        (AudioCodec::Opus, QualityTier::High) => 64.0,
        (AudioCodec::Mp3, QualityTier::Low) => 192.0,
        (AudioCodec::Mp3, QualityTier::Medium) => 128.0,
        (AudioCodec::Mp3, QualityTier::High) => 96.0,
    };

    let eff_ch = if codec == AudioCodec::Mp3 { channels.min(2) } else { channels };
    scale_stereo_kbps(base_stereo, eff_ch)
}

fn scale_stereo_kbps(base_stereo: f64, channels: u32) -> u32 {
    let factor = match channels {
        0 | 1 => 0.5,
        2 => 1.0,
        6 => 2.5,
        8 => 3.0,
        c => (c as f64 / 2.0).clamp(0.5, 4.0),
    };

    (base_stereo * factor).round().max(16.0) as u32
}

/// Resolves channel-scaled audio bitrate in kbps, honoring explicit Advanced Mode `bitrate_kbps`
/// when provided (clamping Opus stereo to 32..=192 kbps and MP3 stereo to 32..=320 kbps).
pub fn audio_effective_kbps(audio: &AudioOptions, channels: u32) -> u32 {
    let eff_ch = if audio.codec == AudioCodec::Mp3 { channels.min(2) } else { channels };
    match audio.bitrate_kbps {
        Some(custom) => {
            let capped = match audio.codec {
                AudioCodec::Opus => custom.clamp(32, 192),
                AudioCodec::Mp3 => custom.clamp(32, 320),
            };
            scale_stereo_kbps(capped as f64, eff_ch)
        }
        None => audio_target_kbps(audio.codec, audio.tier, eff_ch),
    }
}

/// Resolves the effective audio codec and stereo-baseline bitrate for video tracks.
pub fn effective_video_audio_spec(
    video: &VideoOptions,
    fallback_audio: &AudioOptions,
    container: crate::media::probe::OutputContainer,
    channels: u32,
) -> (VideoAudioCodec, u32) {
    let is_av1 = matches!(
        video.codec,
        VideoCodec::Av1Cpu | VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf | VideoCodec::Av1Vaapi
    );
    let raw_codec = video.audio_codec.unwrap_or_else(|| {
        if is_av1 {
            VideoAudioCodec::Opus
        } else {
            match fallback_audio.codec {
                AudioCodec::Opus => VideoAudioCodec::Opus,
                AudioCodec::Mp3 => VideoAudioCodec::Mp3,
            }
        }
    });
    let codec = if container == crate::media::probe::OutputContainer::Webm {
        VideoAudioCodec::Opus
    } else {
        raw_codec
    };
    let kbps = match codec {
        VideoAudioCodec::Copy => 0,
        VideoAudioCodec::Opus => {
            if let Some(custom) = video.audio_bitrate_kbps {
                scale_stereo_kbps(custom.clamp(32, 192) as f64, channels)
            } else if is_av1 && video.audio_codec.is_none() {
                scale_stereo_kbps(96.0, channels)
            } else if video.audio_codec.is_none() {
                audio_effective_kbps(
                    &AudioOptions {
                        codec: AudioCodec::Opus,
                        ..fallback_audio.clone()
                    },
                    channels,
                )
            } else {
                audio_target_kbps(AudioCodec::Opus, fallback_audio.tier, channels)
            }
        }
        VideoAudioCodec::Aac => {
            let base = video.audio_bitrate_kbps.map(|b| b.clamp(64, 320)).unwrap_or(128);
            scale_stereo_kbps(base as f64, channels)
        }
        VideoAudioCodec::Mp3 => {
            let eff_ch = channels.min(2);
            if let Some(custom) = video.audio_bitrate_kbps {
                scale_stereo_kbps(custom.clamp(32, 320) as f64, eff_ch)
            } else if video.audio_codec.is_none() {
                audio_effective_kbps(
                    &AudioOptions {
                        codec: AudioCodec::Mp3,
                        ..fallback_audio.clone()
                    },
                    eff_ch,
                )
            } else {
                audio_target_kbps(AudioCodec::Mp3, fallback_audio.tier, eff_ch)
            }
        }
    };
    (codec, kbps)
}

pub fn is_animated_gif(path: &str, format_name: &str) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    ext == "gif"
        || format_name
            .split(',')
            .map(|s| s.trim().to_ascii_lowercase())
            .any(|t| t == "gif")
}

/// Spec 4.5: only JPEG and non-animated PNG are optimizable; modern/animated images pass through.
pub fn is_optimizable_image(path: &str, format_name: &str) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let is_animated_or_modern_fmt = format_name
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|t| {
            matches!(
                t.as_str(),
                "gif" | "apng" | "webp_pipe" | "webp_anim" | "jpegxl_pipe" | "jpegxl_anim" | "jxl_pipe"
            )
        });

    if is_animated_or_modern_fmt {
        return false;
    }

    matches!(ext.as_str(), "jpg" | "jpeg" | "png")
}

pub fn is_optimizable_probed_image(info: &MediaInfo, options: &ImageOptions) -> bool {
    let resize_optimized = matches!(options.scale, ScaleMode::MaxPixels(_))
        && info.effective_image_dimensions().is_some_and(|(w, h)| {
            scale_target_with_upscale(w, h, options.scale, false).is_some()
        });
    if is_already_optimized_image_format(&info.path, &info.format_name) {
        let large_heic = Path::new(&info.path).extension().and_then(|ext| ext.to_str())
            .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "heic" | "heif"))
            && matches!(info.streams.as_slice(), [stream] if
                stream.codec_name.as_deref() == Some("hevc") && stream.nb_frames == Some(1)
                && matches!(stream.pix_fmt.as_deref(), Some("yuv420p" | "yuv422p" | "yuv444p" | "yuvj420p" | "yuvj422p" | "yuvj444p"))
                && !matches!(stream.color_transfer.as_deref(), Some("smpte2084" | "arib-std-b67")))
            && info.effective_image_dimensions().is_some_and(|(w, h)| {
                w > 0 && h > 0 && u128::from(info.size_bytes) * 32 > 15 * u128::from(w) * u128::from(h)
            });
        return resize_optimized || !options.keep_optimized_formats
            || info.avif_density == Some(super::avif_density::AvifDensity::Recompress) || large_heic;
    }
    is_optimizable_image_for_options(&info.path, &info.format_name, options)
}

pub fn is_already_optimized_image_format(path: &str, format_name: &str) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if matches!(ext.as_str(), "avif" | "heic" | "heif") {
        return true;
    }
    format_name
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|t| matches!(t.as_str(), "avif" | "heic" | "heif"))
}

/// Checks optimizability for a given image codec option, supporting JPEG, PNG, WebP (static & animated),
/// BMP, TIFF, animated GIF -> animated AVIF, and (when `keep_optimized_formats` is false) AVIF and HEIC/HEIF.
pub fn is_optimizable_image_for_options(
    path: &str,
    format_name: &str,
    image_opts: &ImageOptions,
) -> bool {
    if is_animated_gif(path, format_name) {
        return matches!(image_opts.codec, ImageCodec::Avif | ImageCodec::Webp);
    }
    if is_already_optimized_image_format(path, format_name) {
        return !image_opts.keep_optimized_formats;
    }
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let is_unsupported_fmt = format_name
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|t| matches!(t.as_str(), "apng" | "jpegxl_pipe" | "jpegxl_anim" | "jxl_pipe"));
    if is_unsupported_fmt {
        return false;
    }
    if ext == "webp" || format_name.contains("webp") {
        if is_animated_webp_file(Path::new(path)) {
            return matches!(image_opts.codec, ImageCodec::Avif | ImageCodec::Webp);
        }
        return true;
    }
    is_optimizable_image(path, format_name)
        || matches!(ext.as_str(), "bmp" | "tif" | "tiff")
}

fn retained_attachment_bytes(probe: &ProbeResult, video: &VideoOptions) -> u64 {
    if video_output_ext_for_video_options(&probe.info, video).0 != "mkv" {
        return 0;
    }
    probe
        .info
        .streams
        .iter()
        .filter(|s| s.codec_type == "attachment")
        .map(|s| s.attachment_bytes)
        .sum()
}

fn total_audio_kbps_for_probe(probe: &ProbeResult, audio: &AudioOptions) -> u32 {
    probe
        .info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
        .take(if audio.codec == AudioCodec::Mp3 { 1 } else { usize::MAX })
        .map(|s| audio_effective_kbps(audio, if audio.mono { 1 } else { s.channels.unwrap_or(2) }))
        .sum()
}

pub(super) fn audio_output_source_duration(info: &MediaInfo, audio: &AudioOptions) -> Option<f64> {
    let mut tracks = info.streams.iter().filter(|stream| stream.codec_type.eq_ignore_ascii_case("audio"));
    let first = tracks.next();
    if audio.codec == AudioCodec::Mp3 && tracks.next().is_some() {
        return first.and_then(|stream| stream.duration_s).filter(|&seconds| seconds > 0.0);
    }
    info.duration_s
}

fn total_video_audio_kbps_for_probe(
    probe: &ProbeResult,
    video: &VideoOptions,
    fallback_audio: &AudioOptions,
) -> u32 {
    let (container, _) = resolve_video_output_container_for_codec(
        &probe.info,
        video.codec,
        video.output_container,
    );
    probe
        .info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
        .map(|s| {
            let ch = s.channels.unwrap_or(2);
            let (codec, kbps) = effective_video_audio_spec(video, fallback_audio, container, ch);
            if codec == VideoAudioCodec::Copy {
                s.bit_rate
                    .map(|b| (b / 1000).max(32) as u32)
                    .unwrap_or_else(|| scale_stereo_kbps(128.0, ch))
            } else {
                kbps
            }
        })
        .sum()
}

/// Resolution-based CRF/CQ offset around 1080p baseline for Standard Mode.
/// Higher resolutions tolerate higher CRF cleanly; lower resolutions receive lower CRF to preserve detail.
pub fn video_resolution_crf_offset(info: &MediaInfo, scale: ScaleMode) -> i8 {
    video_resolution_crf_offset_with_upscale(info, scale, false)
}

pub fn video_resolution_crf_offset_with_upscale(
    info: &MediaInfo,
    scale: ScaleMode,
    allow_upscale: bool,
) -> i8 {
    let Some((w, h)) = info.primary_video_stream().and_then(|s| Some((s.width?, s.height?))) else {
        return 0;
    };
    let (ow, oh) = scale_target_with_upscale(w, h, scale, allow_upscale).unwrap_or((w, h));
    let long = ow.max(oh);
    if long == 0 {
        0
    } else if long >= 3200 {
        3
    } else if long >= 2240 {
        2
    } else if long >= 1760 {
        0
    } else if long >= 1120 {
        -2
    } else {
        -4
    }
}

/// Computes Standard Mode effective CRF/CQ combining user `QualityTier` and output resolution.
pub fn basic_video_effective_crf(
    codec: VideoCodec,
    tier: QualityTier,
    info: &MediaInfo,
    scale: ScaleMode,
) -> u8 {
    basic_video_effective_crf_with_upscale(codec, tier, info, scale, false)
}

pub fn basic_video_effective_crf_with_upscale(
    codec: VideoCodec,
    tier: QualityTier,
    info: &MediaInfo,
    scale: ScaleMode,
    allow_upscale: bool,
) -> u8 {
    let offset = video_resolution_crf_offset_with_upscale(info, scale, allow_upscale) as i16;
    let (base, min_crf, max_crf): (i16, i16, i16) = match codec {
        VideoCodec::Av1Cpu => (
            match tier {
                QualityTier::Low => 34,
                QualityTier::Medium => 40,
                QualityTier::High => 46,
            },
            24,
            52,
        ),
        VideoCodec::HevcCpu
        | VideoCodec::HevcNvenc
        | VideoCodec::HevcQsv
        | VideoCodec::HevcAmf => (
            match tier {
                QualityTier::Low => 24,
                QualityTier::Medium => 28,
                QualityTier::High => 32,
            },
            16,
            38,
        ),
        VideoCodec::H264Cpu
        | VideoCodec::H264Nvenc
        | VideoCodec::H264Qsv
        | VideoCodec::H264Amf => (
            match tier {
                QualityTier::Low => 20,
                QualityTier::Medium => 24,
                QualityTier::High => 28,
            },
            16,
            34,
        ),
        VideoCodec::Vp9 | VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi => (
            match tier {
                QualityTier::Low => 32,
                QualityTier::Medium => 36,
                QualityTier::High => 40,
            },
            26,
            44,
        ),
        VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf | VideoCodec::Av1Vaapi => (
            match tier {
                QualityTier::Low => 30,
                QualityTier::Medium => 34,
                QualityTier::High => 38,
            },
            24,
            44,
        ),
    };
    (base + offset).clamp(min_crf, max_crf) as u8
}

/// Computes Weighted Adaptive effective CRF/CQ for heterogeneous video batches:
/// - Weighs output resolution (`video_resolution_crf_offset`)
/// - Weighs source bitrate density (`BPP`): low-bitrate videos compress gently (lower CRF); high-bitrate videos compress more
/// - Weighs total byte size and duration: short clips (e.g. <= 4.5s) or small files where absolute MB gain is low compress gently
/// - Scales by user `effort` metric (`10..=90`, default `50` = balanced center).
pub fn adaptive_video_effective_crf(
    codec: VideoCodec,
    effort: u8,
    info: &MediaInfo,
    scale: ScaleMode,
) -> u8 {
    adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, false)
}

pub fn adaptive_video_effective_crf_with_upscale(
    codec: VideoCodec,
    effort: u8,
    info: &MediaInfo,
    scale: ScaleMode,
    allow_upscale: bool,
) -> u8 {
    let base_ideal = basic_video_effective_crf_with_upscale(
        codec,
        QualityTier::Medium,
        info,
        scale,
        allow_upscale,
    ) as f64;
    let dur = info.duration_s.unwrap_or(15.0).max(0.2);
    let size_mb = (info.size_bytes as f64) / (1024.0 * 1024.0);
    let vs = info.primary_video_stream();
    let w = vs.and_then(|s| s.width).unwrap_or(1920).max(1) as f64;
    let h = vs.and_then(|s| s.height).unwrap_or(1080).max(1) as f64;
    let fps = vs
        .and_then(|s| s.fps)
        .unwrap_or(30.0)
        .clamp(1.0, 240.0);
    let bps = info
        .video_bit_rate()
        .map(|b| b as f64)
        .unwrap_or_else(|| (info.size_bytes as f64 * 8.0) / dur);
    let bpp = bps / (w * h * fps);

    // 1. Source bitrate density offset: light videos get negative CRF shift (gentler); dense videos get positive shift
    let bpp_delta: f64 = if bpp < 0.032 {
        -3.0
    } else if bpp < 0.052 {
        -1.8
    } else if bpp > 0.16 {
        2.5
    } else if bpp > 0.105 {
        1.4
    } else {
        0.0
    };

    // 2. Duration & total file size weight: short clips or tiny files have low absolute MB gain, so spare them
    let (size_delta, responsiveness): (f64, f64) = if dur <= 4.5 || size_mb <= 3.0 {
        (-2.2, 0.45)
    } else if dur <= 9.0 || size_mb <= 7.5 {
        (-1.0, 0.70)
    } else if size_mb >= 35.0 && dur >= 15.0 {
        (1.2, 1.20)
    } else if size_mb >= 18.0 {
        (0.5, 1.05)
    } else {
        (0.0, 0.90)
    };

    // If a clip is short/small, do not apply positive BPP penalty even if its bitrate is high
    let effective_bpp_delta = if dur <= 4.5 || size_mb <= 3.0 {
        bpp_delta.min(0.0)
    } else {
        bpp_delta
    };

    // 3. User slider metric (10..=90, center 50)
    let clamped_effort = effort.clamp(10, 90) as f64;
    let raw_user_delta = (clamped_effort - 50.0) * 0.15; // -6.0 .. +6.0
    let weighted_user_delta = if raw_user_delta > 0.0 {
        raw_user_delta * responsiveness
    } else {
        raw_user_delta
    };

    let target = (base_ideal + effective_bpp_delta + size_delta + weighted_user_delta).round() as i16;
    let (min_crf, max_crf): (i16, i16) = match codec {
        VideoCodec::Av1Cpu => (24, 50),
        VideoCodec::HevcCpu
        | VideoCodec::HevcNvenc
        | VideoCodec::HevcQsv
        | VideoCodec::HevcAmf => (18, 36),
        VideoCodec::H264Cpu
        | VideoCodec::H264Nvenc
        | VideoCodec::H264Qsv
        | VideoCodec::H264Amf => (18, 32),
        VideoCodec::Vp9 | VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi => (26, 43),
        VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf | VideoCodec::Av1Vaapi => (24, 42),
    };
    target.clamp(min_crf, max_crf) as u8
}

fn effective_crf_for_estimate(
    codec: VideoCodec,
    rate_control: VideoRateControl,
    info: &MediaInfo,
    scale: ScaleMode,
    allow_upscale: bool,
) -> f64 {
    match (codec, rate_control) {
        (_, VideoRateControl::Basic(tier)) => {
            basic_video_effective_crf_with_upscale(codec, tier, info, scale, allow_upscale) as f64
        }
        (_, VideoRateControl::Adaptive(effort)) => {
            adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, allow_upscale)
                as f64
        }
        (VideoCodec::Av1Cpu, VideoRateControl::ConstantQuality(q)) => q.clamp(28, 48) as f64,
        (
            VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf,
            VideoRateControl::ConstantQuality(q),
        ) => q.clamp(20, 36) as f64,
        (
            VideoCodec::H264Cpu | VideoCodec::H264Nvenc | VideoCodec::H264Qsv | VideoCodec::H264Amf,
            VideoRateControl::ConstantQuality(q),
        ) => q.clamp(18, 32) as f64,
        (
            VideoCodec::Vp9 | VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi,
            VideoRateControl::ConstantQuality(q),
        ) => q.clamp(30, 42) as f64,
        (_, VideoRateControl::ConstantQuality(q)) => q.clamp(28, 40) as f64,
        (_, VideoRateControl::VbrKbps(_)) => 40.0,
    }
}

fn video_source_bpp_adjustment(probe: &ProbeResult, orig_video_bytes: f64, duration_s: f64) -> f64 {
    if duration_s <= 0.0 {
        return 1.0;
    }
    let Some(vs) = probe.info.primary_video_stream() else {
        return 1.0;
    };
    let (Some(w), Some(h)) = (vs.width, vs.height) else {
        return 1.0;
    };
    if w == 0 || h == 0 {
        return 1.0;
    }
    let in_pixels = (w as f64) * (h as f64);
    let in_fps = vs
        .fps
        .unwrap_or_else(|| {
            vs.nb_frames
                .filter(|&n| n > 0)
                .map(|n| (n as f64) / duration_s)
                .unwrap_or(30.0)
        })
        .clamp(1.0, 240.0);
    let src_video_bps = probe
        .info
        .video_bit_rate()
        .map(|b| b as f64)
        .unwrap_or_else(|| (orig_video_bytes * 8.0) / duration_s.max(0.1));
    let src_bpp = src_video_bps / (in_pixels * in_fps);
    let src_codec_efficiency = match vs
        .codec_name
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "av1" => 1.30,
        "hevc" | "h265" | "vp9" => 1.18,
        "mpeg4" | "msmpeg4v3" | "wmv2" | "wmv3" | "mpeg2video" | "flv1" | "theora" => 0.82,
        _ => 1.00,
    };
    let effective_src_bpp = src_bpp / src_codec_efficiency;
    let ref_bpp = 0.07234;
    let bpp_ratio = (ref_bpp / effective_src_bpp.max(0.003)).clamp(0.10, 8.0);
    if bpp_ratio > 1.0 {
        // Starved/low-BPP SD sources (< 0.038 BPP) are already near codec quantization floor,
        // so ramp the exponent smoothly instead of promising large heuristic savings.
        let exp = if effective_src_bpp < 0.038 {
            0.55 + 0.30 * ((0.038 - effective_src_bpp) / 0.022).clamp(0.0, 1.0)
        } else {
            0.55
        };
        bpp_ratio.powf(exp)
    } else if bpp_ratio < 1.0 {
        bpp_ratio.powf(0.18)
    } else {
        1.0
    }
}

/// Estimates output byte range for a single probed file under the selected options.
/// Never predicts above `probe.info.size_bytes`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SourceImageKind {
    Avif,
    Heic,
    Webp,
    Png,
    Uncompressed,
    LossyLegacy,
}

fn classify_source_image(path: &str, format_name: &str) -> SourceImageKind {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let fmt = format_name.to_ascii_lowercase();
    match ext.as_str() {
        "avif" => SourceImageKind::Avif,
        "heic" | "heif" => SourceImageKind::Heic,
        "webp" => SourceImageKind::Webp,
        "png" | "apng" => SourceImageKind::Png,
        "bmp" | "tif" | "tiff" | "tga" | "ppm" | "pgm" | "pbm" => SourceImageKind::Uncompressed,
        _ => {
            if fmt.contains("png") {
                SourceImageKind::Png
            } else if fmt.contains("webp") {
                SourceImageKind::Webp
            } else if fmt.contains("avif") {
                SourceImageKind::Avif
            } else if fmt.contains("bmp") || fmt.contains("tiff") {
                SourceImageKind::Uncompressed
            } else {
                SourceImageKind::LossyLegacy
            }
        }
    }
}

/// Replaces `-q`/`-m` (WebP lossless) or `-s` (AVIF lossless) during quick sample
/// estimation so large images don't stall on exhaustive compression effort.
/// Returns a conservative size multiplier correcting for the faster preset.
fn apply_fast_lossless_sample_args(
    codec: ImageCodec,
    is_lossless: bool,
    args: &mut [String],
) -> f64 {
    if !is_lossless {
        return 1.0;
    }
    match codec {
        ImageCodec::Webp => {
            let mut i = 0;
            while i + 1 < args.len() {
                if args[i] == "-q" {
                    args[i + 1] = "25".to_string();
                    i += 2;
                } else if args[i] == "-m" {
                    args[i + 1] = "1".to_string();
                    i += 2;
                } else {
                    i += 1;
                }
            }
            0.95
        }
        ImageCodec::Avif => {
            let mut i = 0;
            while i + 1 < args.len() {
                if args[i] == "-s" {
                    if let Ok(speed) = args[i + 1].parse::<u8>() {
                        if speed < 6 {
                            args[i + 1] = "6".to_string();
                        }
                    }
                    i += 2;
                } else {
                    i += 1;
                }
            }
            0.97
        }
        _ => 1.0,
    }
}

pub fn estimate_item(probe: &ProbeResult, opts: &MediaCompressionOptions) -> ItemEstimate {
    let orig = probe.info.size_bytes;
    let size_limit = if opts.allow_larger { u64::MAX } else { orig };
    let passthrough_result = ItemEstimate {
        path: probe.info.path.clone(),
        category: probe.category,
        original_bytes: orig,
        min_bytes: orig,
        max_bytes: orig,
        is_exact_vbr: false,
        passthrough: true,
        is_sampled: false,
    };

    let eff_video = opts.effective_video(&probe.info.path);
    let eff_audio = opts.effective_audio(&probe.info.path);
    let eff_image = opts.effective_image(&probe.info.path);

    match probe.category {
        Category::Other => passthrough_result,
        Category::Video => {
            if !eff_video.enabled {
                return passthrough_result;
            }
            let duration_s = probe.info.duration_s.unwrap_or(0.0);
            let a_kbps = total_video_audio_kbps_for_probe(probe, eff_video, eff_audio);

            if let VideoRateControl::VbrKbps(v_kbps) = eff_video.rate_control {
                if duration_s > 0.0 {
                    // Spec 5 exact VBR formula: ((v_kbps + a_kbps) * 1000 / 8) * duration_s * 1.02
                    let raw = retained_attachment_bytes(probe, eff_video) as f64 + (((v_kbps as f64) + (a_kbps as f64)) * 1000.0 / 8.0)
                        * duration_s
                        * 1.02;
                    let est = (raw.round().max(0.0) as u64).min(size_limit);
                    return ItemEstimate {
                        path: probe.info.path.clone(),
                        category: Category::Video,
                        original_bytes: orig,
                        min_bytes: est,
                        max_bytes: est,
                        is_exact_vbr: true,
                        passthrough: false,
                        is_sampled: false,
                    };
                }
            }

            if orig == 0 {
                return ItemEstimate {
                    passthrough: false,
                    ..passthrough_result
                };
            }

            let scale_factor = probe
                .info
                .primary_video_stream()
                .and_then(|s| Some((s.width?, s.height?)))
                .map(|(w, h)| {
                    if let Some((nw, nh)) =
                        scale_target_with_upscale(w, h, eff_video.scale, opts.allow_upscale)
                    {
                        ((nw as f64) * (nh as f64)) / ((w as f64) * (h as f64))
                    } else {
                        1.0
                    }
                })
                .unwrap_or(1.0);

            let crf = effective_crf_for_estimate(
                eff_video.codec,
                eff_video.rate_control,
                &probe.info,
                eff_video.scale,
                opts.allow_upscale,
            );
            let (base_low, base_high) = match eff_video.codec {
                VideoCodec::Av1Cpu => {
                    // CRF 34 (~0.48..0.75), CRF 40 (~0.25..0.40), CRF 46 (~0.13..0.21)
                    let center = 0.32 * 0.90_f64.powf(crf - 40.0);
                    (center * 0.78, center * 1.25)
                }
                VideoCodec::Vp9 => {
                    let center = 0.40 * 0.90_f64.powf(crf - 36.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi => {
                    let center = 0.48 * 0.90_f64.powf(crf - 36.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf | VideoCodec::Av1Vaapi => {
                    let center = 0.42 * 0.90_f64.powf(crf - 34.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::HevcCpu => {
                    // ~10% larger than AV1 CPU at equivalent tier; steeper 0..51 CRF slope
                    let center = 0.352 * 0.865_f64.powf(crf - 28.0);
                    (center * 0.78, center * 1.25)
                }
                VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf => {
                    // ~10% larger than AV1 GPU at equivalent tier; steeper 0..51 ICQ/QP slope
                    let center = 0.462 * 0.865_f64.powf(crf - 28.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::H264Cpu => {
                    let center = 0.48 * 0.87_f64.powf(crf - 24.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::H264Nvenc | VideoCodec::H264Qsv | VideoCodec::H264Amf => {
                    let center = 0.56 * 0.87_f64.powf(crf - 24.0);
                    (center * 0.82, center * 1.25)
                }
            };

            let fps_mult = match eff_video.max_fps {
                Some(target_fps) if target_fps > 0 => probe
                    .info
                    .primary_video_stream()
                    .and_then(|s| s.fps)
                    .filter(|&src_fps| src_fps > (target_fps as f64) + 0.5)
                    .map(|src_fps| ((target_fps as f64) / src_fps).clamp(0.2, 1.0).powf(0.65))
                    .unwrap_or(1.0),
                _ => 1.0,
            };

            let audio_bytes = if duration_s > 0.0 {
                ((a_kbps as f64) * 1000.0 / 8.0) * duration_s * 1.02
            } else {
                0.0
            };
            let attachments = retained_attachment_bytes(probe, eff_video) as f64;
            let source_payload = orig.saturating_sub(probe.info.streams.iter().filter(|s|s.codec_type == "attachment").map(|s|s.attachment_bytes).sum()) as f64;
            let orig_video_bytes = (source_payload - audio_bytes).max(source_payload * 0.5);
            let bpp_adj = video_source_bpp_adjustment(probe, orig_video_bytes, duration_s);
            let scaled_mult = scale_factor.powf(0.85) * fps_mult * bpp_adj;

            let min_bytes = ((orig_video_bytes * base_low * scaled_mult + audio_bytes + attachments)
                .round()
                .max(1.0) as u64)
                .min(size_limit);
            let max_bytes = ((orig_video_bytes * base_high * scaled_mult + audio_bytes + attachments)
                .round()
                .max(1.0) as u64)
                .min(size_limit)
                .max(min_bytes);

            ItemEstimate {
                path: probe.info.path.clone(),
                category: Category::Video,
                original_bytes: orig,
                min_bytes,
                max_bytes,
                is_exact_vbr: false,
                passthrough: false,
                is_sampled: false,
            }
        }
        Category::Audio => {
            if !eff_audio.enabled {
                return passthrough_result;
            }
            let duration_s = audio_output_source_duration(&probe.info, eff_audio)
                .or(probe.info.duration_s).unwrap_or(0.0);
            let a_kbps = total_audio_kbps_for_probe(probe, eff_audio);
            if duration_s > 0.0 && a_kbps > 0 {
                let est = ((a_kbps as f64) * 1000.0 / 8.0) * duration_s * 1.02;
                let min_bytes = ((est * 0.90).round().max(1.0) as u64).min(size_limit);
                let max_bytes = ((est * 1.10).round().max(1.0) as u64)
                    .min(size_limit)
                    .max(min_bytes);
                ItemEstimate {
                    path: probe.info.path.clone(),
                    category: Category::Audio,
                    original_bytes: orig,
                    min_bytes,
                    max_bytes,
                    is_exact_vbr: false,
                    passthrough: false,
                    is_sampled: false,
                }
            } else {
                passthrough_result
            }
        }
        Category::Image => {
            if !eff_image.enabled
                || (eff_image.codec == ImageCodec::Jpeg && animated_avif_stream_ordinal(&probe.info).is_some())
                || !is_optimizable_probed_image(&probe.info, eff_image)
            {
                return passthrough_result;
            }
            let is_gif = is_animated_gif(&probe.info.path, &probe.info.format_name);
            let source_kind = classify_source_image(&probe.info.path, &probe.info.format_name);
            let is_png = source_kind == SourceImageKind::Png;

            let is_lossless_img = matches!(eff_image.codec, ImageCodec::Avif | ImageCodec::Webp)
                && (eff_image.avif_lossless || eff_image.quality.is_some_and(|v| v >= 100));
            let (r_min, mut r_max) = if is_lossless_img {
                if is_png || is_gif {
                    (0.62, 0.90)
                } else if source_kind == SourceImageKind::Uncompressed {
                    (0.25, 0.50)
                } else {
                    // Lossy source -> mathematical lossless almost always expands pixels
                    (1.55, 2.80)
                }
            } else if is_gif {
                let (base_min, base_max) = match eff_image.tier {
                    QualityTier::Low => (0.22, 0.45),
                    QualityTier::Medium => (0.15, 0.35),
                    QualityTier::High => (0.10, 0.25),
                };
                if let Some(q) = eff_image.quality {
                    let min_q = if eff_image.codec == ImageCodec::Webp { 1 } else { 40 };
                    let mult = 1.025_f64.powf(q.clamp(min_q, 95) as f64 - 78.0);
                    (
                        (0.15 * mult).clamp(0.05, 0.90),
                        (0.35 * mult).clamp(0.08, 0.95),
                    )
                } else {
                    (base_min, base_max)
                }
            } else if matches!(source_kind, SourceImageKind::Png | SourceImageKind::Uncompressed) {
                let scale_raw = if source_kind == SourceImageKind::Uncompressed { 0.48 } else { 1.0 };
                if let Some(q) = eff_image.quality {
                    let (base_min, base_max) = match eff_image.codec {
                        ImageCodec::Avif => (0.02 * scale_raw, 0.20 * scale_raw),
                        ImageCodec::Webp => (0.11 * scale_raw, 0.25 * scale_raw),
                        ImageCodec::Jpeg => (0.02 * scale_raw, 0.35 * scale_raw),
                        ImageCodec::Png => {
                            if is_png { (0.62, 0.85) } else { (0.30, 0.55) }
                        }
                    };
                    let mult = match eff_image.codec {
                        ImageCodec::Avif => 1.028_f64.powf(q.clamp(40, 95) as f64 - 78.0),
                        ImageCodec::Webp => 1.025_f64.powf(q.clamp(1, 99) as f64 - 82.0),
                        ImageCodec::Jpeg => 1.025_f64.powf(q.clamp(40, 95) as f64 - 85.0),
                        ImageCodec::Png => (1.0 - (q.clamp(1, 9) as f64 - 8.0) * 0.035).clamp(0.85, 1.25),
                    };
                    (
                        (base_min * mult).clamp(0.015, 0.98),
                        (base_max * mult).clamp(0.025, 0.99),
                    )
                } else {
                    let (bmin, bmax) = match (eff_image.codec, eff_image.tier) {
                        (ImageCodec::Avif, QualityTier::Low) => (0.03 * scale_raw, 0.28 * scale_raw),
                        (ImageCodec::Avif, QualityTier::Medium) => (0.02 * scale_raw, 0.20 * scale_raw),
                        (ImageCodec::Avif, QualityTier::High) => (0.015 * scale_raw, 0.14 * scale_raw),
                        (ImageCodec::Webp, QualityTier::Low) => (0.16 * scale_raw, 0.34 * scale_raw),
                        (ImageCodec::Webp, QualityTier::Medium) => (0.11 * scale_raw, 0.25 * scale_raw),
                        (ImageCodec::Webp, QualityTier::High) => (0.08 * scale_raw, 0.18 * scale_raw),
                        (ImageCodec::Jpeg, QualityTier::Low) => (0.03 * scale_raw, 0.45 * scale_raw),
                        (ImageCodec::Jpeg, QualityTier::Medium) => (0.02 * scale_raw, 0.35 * scale_raw),
                        (ImageCodec::Jpeg, QualityTier::High) => (0.015 * scale_raw, 0.26 * scale_raw),
                        (ImageCodec::Png, QualityTier::Low) => if is_png { (0.68, 0.90) } else { (0.34, 0.62) },
                        (ImageCodec::Png, QualityTier::Medium) => if is_png { (0.62, 0.85) } else { (0.30, 0.55) },
                        (ImageCodec::Png, QualityTier::High) => if is_png { (0.58, 0.82) } else { (0.26, 0.48) },
                    };
                    (bmin.max(0.01), bmax.max(0.02))
                }
            } else {
                // Already lossy source (JPEG, WebP, HEIC, AVIF): factor both codec relative efficiency
                // and source bits-per-pixel so already compact images don't promise -70%..-80% falsely.
                let q_eff = match eff_image.quality {
                    Some(q) => match eff_image.codec {
                        ImageCodec::Png => q.clamp(1, 9) as f64,
                        ImageCodec::Webp => q.clamp(1, 99) as f64,
                        _ => q.clamp(40, 95) as f64,
                    },
                    None => match (eff_image.codec, eff_image.tier) {
                        (ImageCodec::Avif, QualityTier::Low) => 86.0,
                        (ImageCodec::Avif, QualityTier::Medium) => 78.0,
                        (ImageCodec::Avif, QualityTier::High) => 68.0,
                        (ImageCodec::Webp, QualityTier::Low) => 90.0,
                        (ImageCodec::Webp, QualityTier::Medium) => 82.0,
                        (ImageCodec::Webp, QualityTier::High) => 74.0,
                        (ImageCodec::Jpeg, QualityTier::Low) => 92.0,
                        (ImageCodec::Jpeg, QualityTier::Medium) => 85.0,
                        (ImageCodec::Jpeg, QualityTier::High) => 75.0,
                        (ImageCodec::Png, QualityTier::Low) => 6.0,
                        (ImageCodec::Png, QualityTier::Medium) => 8.0,
                        (ImageCodec::Png, QualityTier::High) => 9.0,
                    },
                };
                let (base_min, base_max) = match (source_kind, eff_image.codec) {
                    (SourceImageKind::LossyLegacy, ImageCodec::Avif) => (0.38, 0.58),
                    (SourceImageKind::LossyLegacy, ImageCodec::Webp) => (0.48, 0.72),
                    (SourceImageKind::LossyLegacy, ImageCodec::Jpeg) => (0.55, 0.92),
                    (SourceImageKind::Webp, ImageCodec::Avif) => (0.62, 0.86),
                    (SourceImageKind::Webp, ImageCodec::Webp) => (0.85, 1.06),
                    (SourceImageKind::Webp, ImageCodec::Jpeg) => (1.05, 1.35),
                    (SourceImageKind::Heic, ImageCodec::Avif) => (0.80, 1.02),
                    (SourceImageKind::Heic, ImageCodec::Webp) => (0.95, 1.25),
                    (SourceImageKind::Heic, ImageCodec::Jpeg) => (1.15, 1.45),
                    (SourceImageKind::Avif, ImageCodec::Avif) => (0.92, 1.12),
                    (SourceImageKind::Avif, ImageCodec::Webp) => (1.05, 1.34),
                    (SourceImageKind::Avif, ImageCodec::Jpeg) => (1.25, 1.55),
                    (_, ImageCodec::Png) => (1.40, 2.20),
                    _ => (0.80, 1.05),
                };
                let mult = match eff_image.codec {
                    ImageCodec::Avif => 1.022_f64.powf(q_eff - 78.0),
                    ImageCodec::Webp => 1.022_f64.powf(q_eff - 82.0),
                    ImageCodec::Jpeg => 1.022_f64.powf(q_eff - 85.0),
                    ImageCodec::Png => (1.0 - (q_eff - 8.0) * 0.035).clamp(0.85, 1.25),
                };
                let mut lo = (base_min * mult).clamp(0.12, 3.0);
                let mut hi = (base_max * mult).clamp(lo.max(0.18), 3.5);

                if eff_image.codec != ImageCodec::Png {
                    if let Some((w, h)) = probe.info.effective_image_dimensions() {
                        let pixels = (w as f64) * (h as f64);
                        if pixels > 0.0 && orig > 0 {
                            let source_bpp = (orig as f64 * 8.0) / pixels;
                            let ref_bpp = match eff_image.codec {
                                ImageCodec::Avif => 0.75,
                                ImageCodec::Webp => 1.15,
                                ImageCodec::Jpeg => 1.65,
                                ImageCodec::Png => 6.0,
                            };
                            let target_bpp = ref_bpp * mult;
                            let bpp_ratio = (target_bpp / source_bpp.max(0.05)).clamp(0.10, 4.0);
                            lo = lo.max(bpp_ratio * 0.55);
                            hi = hi.max(bpp_ratio * 0.80).max(lo);
                        }
                    }
                }
                (lo, hi)
            };

            if r_max < r_min {
                r_max = r_min;
            }

            let image_scale_mult = probe
                .info
                .effective_image_dimensions()
                .and_then(|(w, h)| {
                    let (sw, sh) =
                        scale_target_with_upscale(w, h, eff_image.scale, opts.allow_upscale)?;
                    let orig_area = (w as f64) * (h as f64);
                    let new_area = (sw as f64) * (sh as f64);
                    if orig_area > 0.0
                        && new_area > 0.0
                        && (new_area < orig_area || opts.allow_upscale)
                    {
                        Some((new_area / orig_area).powf(0.82).clamp(0.05, 8.0))
                    } else {
                        None
                    }
                })
                .unwrap_or(1.0);

            let source_frames = probe.info.streams.iter()
                .filter(|stream| stream.codec_type == "video" && !stream.attached_pic)
                .filter_map(|stream| stream.nb_frames)
                .max().filter(|&count| count > 1);
            let estimated_frames = source_frames.map(|frames| {
                let cap = eff_image.animation_fps().zip(probe.info.duration_s.filter(|&sec| sec > 0.0))
                    .map(|(fps, seconds)| (seconds * f64::from(fps)).ceil().max(2.0) as u64);
                frames.min(cap.unwrap_or(frames))
            });
            let fps_multiplier = source_frames.zip(estimated_frames)
                .map_or(1.0, |(input, output)| output as f64 / input as f64);
            // Relative quality and FPS predict frame data. The animation header and
            // sample tables still consume space, especially in a very short sequence.
            let container_bytes = |frames: u64| match eff_image.codec {
                ImageCodec::Avif => 1024.0 + 12.0 * frames as f64,
                ImageCodec::Webp => 44.0 + 24.0 * frames as f64,
                _ => 0.0,
            };
            let (estimated_min, estimated_max) = if opts.allow_larger && eff_image.codec == ImageCodec::Png && !is_png {
                let pixels = probe.info.effective_image_dimensions().map(|(w, h)| u64::from(w) * u64::from(h));
                pixels.filter(|&n| n > 0).map_or((orig as f64 * r_min * image_scale_mult, orig as f64 * r_max * image_scale_mult), |n| (n as f64 * 0.5 * image_scale_mult, n as f64 * 3.0 * image_scale_mult))
            } else {
                (orig as f64 * r_min * image_scale_mult, orig as f64 * r_max * image_scale_mult)
            };
            let estimate_bytes = |bytes: f64| {
                let reference_header = source_frames.map_or(0.0, container_bytes);
                let output_header = estimated_frames.map_or(0.0, container_bytes);
                ((bytes - reference_header).max(0.0) * fps_multiplier + output_header)
                    .round().max(1.0) as u64
            };
            let min_bytes = estimate_bytes(estimated_min).min(size_limit);
            let max_bytes = estimate_bytes(estimated_max)
                .min(size_limit)
                .max(min_bytes);

            ItemEstimate {
                path: probe.info.path.clone(),
                category: Category::Image,
                original_bytes: orig,
                min_bytes,
                max_bytes,
                is_exact_vbr: false,
                passthrough: false,
                is_sampled: false,
            }
        }
    }
}

#[tauri::command]
pub fn estimate_batch(
    items: Vec<ProbeResult>,
    options: MediaCompressionOptions,
) -> BatchEstimate {
    let mut estimated = Vec::with_capacity(items.len());
    let mut total_original_bytes = 0u64;
    let mut total_min_bytes = 0u64;
    let mut total_max_bytes = 0u64;

    for item in &items {
        let e = estimate_item(item, &options);
        total_original_bytes = total_original_bytes.saturating_add(e.original_bytes);
        total_min_bytes = total_min_bytes.saturating_add(e.min_bytes);
        total_max_bytes = total_max_bytes.saturating_add(e.max_bytes);
        estimated.push(e);
    }

    BatchEstimate {
        items: estimated,
        total_original_bytes,
        total_min_bytes,
        total_max_bytes,
        is_sampled: false,
    }
}

struct SampleCancelState {
    cancelled: AtomicBool,
    tx: watch::Sender<bool>,
}

fn sample_cancel_state() -> &'static SampleCancelState {
    static STATE: OnceLock<SampleCancelState> = OnceLock::new();
    STATE.get_or_init(|| {
        let (tx, _rx) = watch::channel(false);
        SampleCancelState {
            cancelled: AtomicBool::new(false),
            tx,
        }
    })
}

#[tauri::command]
pub fn cancel_sample_estimate() {
    let st = sample_cancel_state();
    st.cancelled.store(true, Ordering::SeqCst);
    let _ = st.tx.send(true);
}

pub(crate) fn reset_sample_cancel() -> watch::Receiver<bool> {
    let st = sample_cancel_state();
    st.cancelled.store(false, Ordering::SeqCst);
    let _ = st.tx.send(false);
    st.tx.subscribe()
}

pub(crate) fn is_sample_cancelled() -> bool {
    sample_cancel_state().cancelled.load(Ordering::SeqCst)
}

fn inject_ffmpeg_slice_args(
    args: Vec<String>,
    start_s: Option<f64>,
    clip_dur_s: Option<f64>,
    force_fps_if_missing: bool,
) -> Vec<String> {
    let mut out = Vec::with_capacity(args.len() + 6);
    let mut inserted_i = false;
    let mut i = 0;
    while i < args.len() {
        if !inserted_i && args[i] == "-i" && i + 1 < args.len() {
            if let Some(ss) = start_s.filter(|&s| s > 0.01) {
                out.push("-ss".to_string());
                out.push(format!("{ss:.2}"));
            }
            out.push("-i".to_string());
            out.push(args[i + 1].clone());
            if let Some(dur) = clip_dur_s.filter(|&d| d > 0.05) {
                out.push("-t".to_string());
                out.push(format!("{dur:.2}"));
            }
            inserted_i = true;
            i += 2;
            continue;
        }
        if args[i] == "-progress" && i + 1 < args.len() {
            i += 2;
            continue;
        }
        if args[i] == "-nostats" {
            i += 1;
            continue;
        }
        if force_fps_if_missing && i + 1 == args.len() && !args.iter().any(|a| a == "-fps_mode") {
            out.push("-r".to_string());
            out.push("30".to_string());
        }
        out.push(args[i].clone());
        i += 1;
    }
    out
}

async fn wait_for_sample_cancel(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|&c| c).await;
}

async fn run_sample_sidecar(
    sidecar: &str,
    args: &[String],
    cpu_threads: Option<usize>,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Option<bool> {
    if is_sample_cancelled() {
        return None;
    }
    let bin = crate::media::resolve_media_sidecar(sidecar).ok()?;
    let mut cmd = tokio::process::Command::new(bin);
    crate::media::configure_tokio_no_window(&mut cmd);
    super::animation::set_sidecar_args(&mut cmd, sidecar, args);
    cmd.stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let mut child = super::cpu_limit::spawn(&mut cmd, cpu_threads).await.ok()?;
    tokio::select! {
        status = child.wait() => {
            Some(status.map(|s| s.success()).unwrap_or(false))
        }
        _ = wait_for_sample_cancel(cancel_rx) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            None
        }
    }
}

fn inject_fast_video_sample_args(
    args: Vec<String>,
    start_s: Option<f64>,
    clip_dur_s: Option<f64>,
    force_fps_if_missing: bool,
) -> (Vec<String>, f64) {
    let sliced = inject_ffmpeg_slice_args(args, start_s, clip_dur_s, force_fps_if_missing);
    let mut out = Vec::with_capacity(sliced.len() + 2);
    let mut preset_factor = 1.0f64;
    let mut current_vcodec = String::new();
    let mut i = 0;

    while i < sliced.len() {
        let tok = &sliced[i];
        if tok == "-c:v" && i + 1 < sliced.len() {
            current_vcodec = sliced[i + 1].clone();
            out.push(tok.clone());
            out.push(sliced[i + 1].clone());
            i += 2;
            continue;
        }
        // Speed up CPU presets during sample estimation while compensating estimated size
        if tok == "-preset" && i + 1 < sliced.len() {
            let p_val = &sliced[i + 1];
            out.push(tok.clone());
            if current_vcodec == "libsvtav1" {
                let p_num = p_val
                    .parse::<i32>()
                    .unwrap_or(crate::media::encoder::SVT_AV1_DEFAULT_PRESET as i32);
                if p_num < 9 {
                    out.push("9".to_string());
                    preset_factor = (1.0 - (9 - p_num) as f64 * 0.025).clamp(0.86, 1.0);
                } else {
                    out.push(p_val.clone());
                }
            } else if current_vcodec == "libx265" {
                if matches!(p_val.as_str(), "slow" | "medium" | "fast") {
                    out.push("veryfast".to_string());
                    preset_factor = 0.92;
                } else {
                    out.push(p_val.clone());
                }
            } else {
                out.push(p_val.clone());
            }
            i += 2;
            continue;
        }
        if tok == "-cpu-used" && i + 1 < sliced.len() && current_vcodec == "libvpx-vp9" {
            out.push(tok.clone());
            out.push("5".to_string());
            preset_factor = 0.94;
            i += 2;
            continue;
        }
        // Skip audio & subtitle streams in video sample slices (audio bitrate is added analytically)
        if tok == "-map" && i + 1 < sliced.len() && sliced[i + 1] != "0:V?" {
            i += 2;
            continue;
        }
        if (matches!(tok.as_str(), "-c:a" | "-b:a" | "-vbr" | "-af" | "-c:s" | "-c:t") || tok.starts_with("-metadata:s:t:")) && i + 1 < sliced.len() {
            i += 2;
            continue;
        }
        if i + 1 == sliced.len() {
            out.push("-an".to_string());
            out.push("-sn".to_string());
            out.push("-dn".to_string());
        }
        out.push(tok.clone());
        i += 1;
    }
    (out, preset_factor)
}

pub async fn sample_estimate_item_in_dir(
    probe: &ProbeResult,
    opts: &MediaCompressionOptions,
    temp_dir: &Path,
    item_idx: usize,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Option<ItemEstimate> {
    if is_sample_cancelled() {
        return None;
    }
    let base = estimate_item(probe, opts);
    if base.passthrough || base.is_exact_vbr || base.original_bytes == 0 || !Path::new(&probe.info.path).is_file() {
        return Some(base);
    }
    let orig = base.original_bytes;
    let size_limit = if opts.allow_larger { u64::MAX } else { orig };

    match probe.category {
        Category::Other => Some(base),
        Category::Image => {
            let eff_image = opts.effective_image(&probe.info.path);
            let ext = image_output_ext(eff_image.codec);
            let out_path = temp_dir.join(format!("img_{item_idx}.{ext}"));
            let out_str = out_path.to_string_lossy().into_owned();
            let is_gif = is_animated_gif(&probe.info.path, &probe.info.format_name);
            let is_anim_webp = is_animated_webp_file(Path::new(&probe.info.path));
            let anim_avif_ord = animated_avif_stream_ordinal(&probe.info);
            let target_dims = probe
                .info
                .effective_image_dimensions()
                .and_then(|(w, h)| {
                    scale_target_with_upscale(w, h, eff_image.scale, opts.allow_upscale)
                });

            if is_anim_webp || is_gif || (anim_avif_ord.is_some() && eff_image.transforms_animation()) {
                let total = if is_anim_webp {
                    inspect_webp_riff(Path::new(&probe.info.path)).map(|(_, _, n, _)| n)
                } else {
                    probe.info.primary_video_stream().and_then(|s| s.nb_frames)
                };
                let plan = super::animation::prepare_async(&probe.info, &out_path,
                    eff_image, target_dims, Some(6), opts.cpu_threads, is_sample_cancelled).await;
                if let Ok(plan) = plan {
                    for spec in &plan.commands {
                        if !run_sample_sidecar(spec.sidecar, &spec.args, opts.cpu_threads, cancel_rx).await? {
                            return Some(base);
                        }
                    }
                    if plan.finish(&out_path).is_ok() {
                        let source_ms = plan.source_duration_ms.or_else(|| probe.info.duration_s
                            .filter(|sec| *sec > 0.0).map(|sec| (sec * 1000.0).round() as u64));
                        let scale = if plan.count < 6 {
                            Some((1, 1))
                        } else if eff_image.animation_fps().is_some() && plan.duration_ms > 0 {
                            source_ms.map(|ms| (ms.max(plan.duration_ms), plan.duration_ms))
                        } else {
                            total.filter(|&total| total >= plan.count as u64).map(|total| (total, plan.count as u64))
                        };
                        if let Some((numerator, denominator)) = scale {
                            if let Ok(stat) = std::fs::metadata(&out_path) {
                                let est = stat.len().saturating_mul(numerator) / denominator;
                                return Some(ItemEstimate { min_bytes: est.min(size_limit), max_bytes: est.min(size_limit), is_sampled: true, ..base });
                            }
                        }
                    }
                }
                return Some(base);
            }

            if let Some(ord) = anim_avif_ord {
                let spec = animated_avif_command(&probe.info, ord, &out_str, eff_image, target_dims, None);
                let dur = probe.info.duration_s.unwrap_or(0.0);
                let (args, scale) = if dur > 1.5 {
                    (inject_ffmpeg_slice_args(spec.args, None, Some(1.0), false), dur / 1.0)
                } else {
                    (spec.args, 1.0)
                };
                let ok = run_sample_sidecar(spec.sidecar, &args, opts.cpu_threads, cancel_rx).await?;
                let bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
                let _ = std::fs::remove_file(&out_path);
                if ok && bytes > 0 {
                    let est = ((bytes as f64) * scale * 0.95).round().max(1.0) as u64;
                    let capped = est.min(size_limit);
                    return Some(ItemEstimate {
                        min_bytes: capped,
                        max_bytes: capped,
                        is_sampled: true,
                        ..base
                    });
                }
            } else {
                let effective_denoise = if eff_image.avif_lossless || eff_image.codec == ImageCodec::Png {
                    ImageDenoiseLevel::Off
                } else {
                    eff_image.denoise
                };
                let mut tmp_png_opt: Option<std::path::PathBuf> = None;
                let use_inter_png = needs_intermediate_png_for_image(&probe.info.path, eff_image.codec)
                    || (eff_image.codec == ImageCodec::Avif && target_dims.is_some())
                    || (effective_denoise != ImageDenoiseLevel::Off
                        && matches!(eff_image.codec, ImageCodec::Avif | ImageCodec::Webp));
                let effective_in = if use_inter_png {
                    let tmp_png = temp_dir.join(format!("inter_{item_idx}.png"));
                    let tmp_png_str = tmp_png.to_string_lossy().into_owned();
                    let dec_args = build_static_image_decode_png_args_with_denoise(
                        &probe.info,
                        &tmp_png_str,
                        target_dims,
                        effective_denoise,
                    );
                    let ok = run_sample_sidecar("ffmpeg", &dec_args, opts.cpu_threads, cancel_rx).await?;
                    if !ok || !tmp_png.is_file() {
                        let _ = std::fs::remove_file(&tmp_png);
                        return Some(base);
                    }
                    tmp_png_opt = Some(tmp_png);
                    tmp_png_str
                } else {
                    probe.info.path.clone()
                };

                let is_lossless = matches!(eff_image.codec, ImageCodec::Avif | ImageCodec::Webp)
                    && (eff_image.avif_lossless || eff_image.quality.is_some_and(|v| v >= 100));
                let rem_scale = if use_inter_png { None } else { target_dims };
                let mut spec = build_image_args_with_scale(&effective_in, &out_str, eff_image, rem_scale);
                let lossless_sample_mult = apply_fast_lossless_sample_args(
                    eff_image.codec,
                    is_lossless,
                    &mut spec.args,
                );
                let ok = run_sample_sidecar(spec.sidecar, &spec.args, opts.cpu_threads, cancel_rx).await;
                if let Some(tp) = tmp_png_opt {
                    let _ = std::fs::remove_file(tp);
                }
                let ok = ok?;
                let bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
                let _ = std::fs::remove_file(&out_path);
                if ok && bytes > 0 {
                    let adjusted = ((bytes as f64) * lossless_sample_mult).round().max(1.0) as u64;
                    let capped = adjusted.min(size_limit);
                    return Some(ItemEstimate {
                        min_bytes: capped,
                        max_bytes: capped,
                        is_sampled: true,
                        ..base
                    });
                }
            }
            Some(base)
        }
        Category::Audio => {
            let eff_audio = opts.effective_audio(&probe.info.path);
            let ext = audio_output_ext(eff_audio.codec);
            let out_path = temp_dir.join(format!("aud_{item_idx}.{ext}"));
            let out_str = out_path.to_string_lossy().into_owned();
            let dur = audio_output_source_duration(&probe.info, eff_audio).unwrap_or(0.0);
            let raw_args = build_audio_ffmpeg_args(&probe.info, &out_str, eff_audio, &OpusCoverInput::None);
            let (args, scale) = if dur > 3.5 {
                let clip_dur = 1.5;
                let start = (dur * 0.40).clamp(0.0, (dur - clip_dur).max(0.0));
                (inject_ffmpeg_slice_args(raw_args, Some(start), Some(clip_dur), false), dur / clip_dur)
            } else {
                (inject_ffmpeg_slice_args(raw_args, None, None, false), 1.0)
            };
            let ok = run_sample_sidecar("ffmpeg", &args, opts.cpu_threads, cancel_rx).await?;
            let bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
            let _ = std::fs::remove_file(&out_path);
            if ok && bytes > 0 {
                let est = ((bytes as f64) * scale).round().max(1.0) as u64;
                let capped = est.min(size_limit);
                return Some(ItemEstimate {
                    min_bytes: capped,
                    max_bytes: capped,
                    is_sampled: true,
                    ..base
                });
            }
            Some(base)
        }
        Category::Video => {
            let eff_video = opts.effective_video(&probe.info.path);
            let eff_audio = opts.effective_audio(&probe.info.path);
            let (ext, _) = video_output_ext_for_video_options(&probe.info, eff_video);
            let dur = probe.info.duration_s.unwrap_or(0.0);
            let a_kbps = total_video_audio_kbps_for_probe(probe, eff_video, eff_audio);
            let audio_bytes = retained_attachment_bytes(probe, eff_video) as f64 + if dur > 0.0 {
                ((a_kbps as f64) * 1000.0 / 8.0) * dur * 1.02
            } else {
                0.0
            };
            let missing_fps = probe
                .info
                .primary_video_stream()
                .and_then(|s| s.fps)
                .is_none();

            if dur <= 1.2 {
                let out_path = temp_dir.join(format!("vid_{item_idx}.{ext}"));
                let out_str = out_path.to_string_lossy().into_owned();
                let raw_args = build_video_ffmpeg_args_with_upscale(
                    &probe.info,
                    &out_str,
                    eff_video,
                    eff_audio,
                    false,
                    opts.allow_upscale,
                );
                let (args, preset_comp) = inject_fast_video_sample_args(raw_args, None, None, missing_fps);
                let ok = run_sample_sidecar("ffmpeg", &args, opts.cpu_threads, cancel_rx).await?;
                let bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
                let _ = std::fs::remove_file(&out_path);
                if ok && bytes > 0 {
                    let est = ((bytes as f64) * preset_comp + audio_bytes).round().max(1.0) as u64;
                    let capped = est.min(size_limit);
                    return Some(ItemEstimate {
                        min_bytes: capped,
                        max_bytes: capped,
                        is_sampled: true,
                        ..base
                    });
                }
            } else {
                let (fracs, clip_dur): (&[f64], f64) = if dur <= 4.5 {
                    (&[0.35], (dur * 0.5).clamp(0.8, 1.5))
                } else if dur <= 22.0 {
                    (&[0.40], 0.8)
                } else {
                    (&[0.30, 0.70], 0.6)
                };
                let mut total_sample_bytes = 0u64;
                let mut total_sample_dur = 0.0f64;
                let mut valid_slices = 0u64;
                let mut preset_comp = 1.0f64;

                for (s_idx, &frac) in fracs.iter().enumerate() {
                    let start = (dur * frac - clip_dur * 0.5).clamp(0.0, (dur - clip_dur).max(0.0));
                    let out_path = temp_dir.join(format!("vid_{item_idx}_{s_idx}.{ext}"));
                    let out_str = out_path.to_string_lossy().into_owned();
                    let raw_args = build_video_ffmpeg_args_with_upscale(
                        &probe.info,
                        &out_str,
                        eff_video,
                        eff_audio,
                        false,
                        opts.allow_upscale,
                    );
                    let (args, p_comp) = inject_fast_video_sample_args(raw_args, Some(start), Some(clip_dur), missing_fps);
                    preset_comp = p_comp;
                    let ok = run_sample_sidecar("ffmpeg", &args, opts.cpu_threads, cancel_rx).await?;
                    let bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
                    let _ = std::fs::remove_file(&out_path);
                    if ok && bytes > 0 {
                        total_sample_bytes = total_sample_bytes.saturating_add(bytes);
                        total_sample_dur += clip_dur;
                        valid_slices += 1;
                    }
                }

                if valid_slices > 0 && total_sample_dur > 0.0 {
                    let header_overhead = valid_slices * 2048;
                    let payload_bytes = total_sample_bytes
                        .saturating_sub(header_overhead)
                        .max(total_sample_bytes / 2);
                    let qsv_icq_comp = if eff_video.codec == VideoCodec::HevcQsv
                        && !matches!(eff_video.rate_control, VideoRateControl::VbrKbps(_))
                    {
                        0.78
                    } else {
                        1.0
                    };
                    // Short slice keyframe-density compensation (0.85) + QSV/preset compensation + analytical audio
                    let projected_video = (payload_bytes as f64)
                        * (dur / total_sample_dur)
                        * 0.85
                        * preset_comp
                        * qsv_icq_comp;
                    let projected = projected_video + audio_bytes + 4096.0;
                    let capped = (projected.round().max(1.0) as u64).min(size_limit);
                    return Some(ItemEstimate {
                        min_bytes: capped,
                        max_bytes: capped,
                        is_sampled: true,
                        ..base
                    });
                }
            }
            Some(base)
        }
    }
}

#[tauri::command]
pub async fn sample_estimate_single(
    item: ProbeResult,
    options: MediaCompressionOptions,
) -> Result<ItemEstimate, String> {
    let (_tx, mut rx) = watch::channel(false);
    let temp_dir = tempfile::tempdir().map_err(|e| format!("Falha ao criar diretório temporário: {e}"))?;
    Ok(sample_estimate_item_in_dir(&item, &options, temp_dir.path(), 0, &mut rx)
        .await
        .unwrap_or_else(|| estimate_item(&item, &options)))
}

#[tauri::command]
pub async fn sample_estimate_batch(
    app: tauri::AppHandle,
    items: Vec<ProbeResult>,
    options: MediaCompressionOptions,
) -> Result<BatchEstimate, String> {
    let mut cancel_rx = reset_sample_cancel();
    let temp_dir = tempfile::tempdir().map_err(|e| format!("Falha ao criar diretório temporário: {e}"))?;

    let convertible_total = items
        .iter()
        .filter(|p| {
            let base = estimate_item(p, &options);
            !base.passthrough && base.original_bytes > 0
        })
        .count();

    let mut estimated = Vec::with_capacity(items.len());
    let mut total_original_bytes = 0u64;
    let mut total_min_bytes = 0u64;
    let mut total_max_bytes = 0u64;
    let mut completed_convertible = 0usize;
    let mut any_sampled = false;

    for (idx, item) in items.iter().enumerate() {
        let base = estimate_item(item, &options);
        if !base.passthrough && base.original_bytes > 0 {
            let _ = app.emit(
                "sample-estimate-progress",
                SampleEstimateProgressEvent {
                    completed: completed_convertible,
                    total: convertible_total,
                    current_path: item.info.path.clone(),
                },
            );
        }

        let Some(e) = sample_estimate_item_in_dir(item, &options, temp_dir.path(), idx, &mut cancel_rx).await else {
            return Err("Estimativa por amostra cancelada.".to_string());
        };

        if !base.passthrough && base.original_bytes > 0 {
            completed_convertible += 1;
            let _ = app.emit(
                "sample-estimate-progress",
                SampleEstimateProgressEvent {
                    completed: completed_convertible,
                    total: convertible_total,
                    current_path: item.info.path.clone(),
                },
            );
        }

        if e.is_sampled {
            any_sampled = true;
        }
        total_original_bytes = total_original_bytes.saturating_add(e.original_bytes);
        total_min_bytes = total_min_bytes.saturating_add(e.min_bytes);
        total_max_bytes = total_max_bytes.saturating_add(e.max_bytes);
        estimated.push(e);
    }

    Ok(BatchEstimate {
        items: estimated,
        total_original_bytes,
        total_min_bytes,
        total_max_bytes,
        is_sampled: any_sampled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::probe::{classify, parse_ffprobe_json};

    fn default_opts() -> MediaCompressionOptions {
        MediaCompressionOptions {
            allow_larger: false,
            allow_upscale: false,
            cpu_threads: None,
            video: VideoOptions {
                multipass: true,
                enabled: true,
                codec: VideoCodec::Av1Cpu,
                rate_control: VideoRateControl::Basic(QualityTier::Medium),
                preset: Some(7),
                scale: ScaleMode::Original,
                denoise_enabled: true,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                output_container: Default::default(),
                max_fps: None,
                audio_codec: None,
                audio_bitrate_kbps: None,
            },
            audio: AudioOptions {
                mono: false,
                enabled: true,
                codec: AudioCodec::Opus,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                bitrate_kbps: None,
            },
            image: ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                quality: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
            file_overrides: Default::default(),
        }
    }

    #[test]
    fn vbr_formula_exact_per_spec_5() {
        let json = include_str!("fixtures/progressive_mp4.json");
        let info = parse_ffprobe_json("sample.mp4", json).unwrap();
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let mut opts = default_opts();
        opts.video.rate_control = VideoRateControl::VbrKbps(1000);
        // Video 1000 kbps + Audio stereo Opus Medium 96 kbps, duration 60s
        // ((1000 + 96) * 1000 / 8) * 60 * 1.02 = 8,384,400 bytes
        let est = estimate_item(&probe, &opts);
        assert!(est.is_exact_vbr);
        assert!(!est.passthrough);
        assert_eq!(est.min_bytes, 8_384_400);
        assert_eq!(est.max_bytes, 8_384_400);
    }

    #[test]
    fn estimate_never_exceeds_original_bytes() {
        let json = include_str!("fixtures/progressive_mp4.json");
        let info = parse_ffprobe_json("sample.mp4", json).unwrap();
        let orig = info.size_bytes;
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let mut opts = default_opts();
        opts.video.rate_control = VideoRateControl::VbrKbps(100_000);
        let est = estimate_item(&probe, &opts);
        assert_eq!(est.min_bytes, orig);
        assert_eq!(est.max_bytes, orig);
        opts.allow_larger = true;
        assert!(estimate_item(&probe, &opts).min_bytes > orig);
    }

    #[test]
    fn audio_channel_scaling_matches_spec_4_4() {
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 1), 48);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 2), 96);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 6), 240);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 8), 288);
        assert_eq!(audio_target_kbps(AudioCodec::Mp3, QualityTier::Low, 2), 192);
        assert_eq!(audio_target_kbps(AudioCodec::Mp3, QualityTier::High, 6), 96);
    }

    #[test]
    fn image_passthrough_for_modern_and_animated_formats() {
        assert!(is_optimizable_image("photo.jpg", "image2"));
        assert!(is_optimizable_image("photo.PNG", "png_pipe"));
        assert!(!is_optimizable_image("photo.avif", "mov,mp4,m4a,3gp,3g2,mj2"));
        assert!(!is_optimizable_image("photo.webp", "webp_pipe"));
        assert!(!is_optimizable_image("anim.webp", "webp_anim"));
        assert!(!is_optimizable_image("anim.jxl", "jpegxl_anim"));
        assert!(!is_optimizable_image("anim.gif", "gif"));
        assert!(!is_optimizable_image("anim.png", "apng"));

        let mut opts = default_opts();
        // By default, keep_optimized_formats is true so .avif and .heic stay as passthrough
        assert!(!is_optimizable_image_for_options(
            "photo.avif",
            "mov,mp4,m4a,3gp,3g2,mj2",
            &opts.image
        ));
        assert!(!is_optimizable_image_for_options(
            "photo.heic",
            "mov,mp4,m4a,3gp,3g2,mj2",
            &opts.image
        ));
        // When unchecked (false), .avif and .heic can be re-optimized
        opts.image.keep_optimized_formats = false;
        assert!(is_optimizable_image_for_options(
            "photo.avif",
            "mov,mp4,m4a,3gp,3g2,mj2",
            &opts.image
        ));
        assert!(is_optimizable_image_for_options(
            "photo.heic",
            "mov,mp4,m4a,3gp,3g2,mj2",
            &opts.image
        ));

        // Image scaling lowers estimated output size
        assert!(!is_optimizable_image_for_options(
            "anim.jxl",
            "jpegxl_anim",
            &opts.image
        ));
        let mut png_info = parse_ffprobe_json("photo.png", include_str!("fixtures/png_image.json")).unwrap();
        png_info.streams[0].width = Some(3840);
        png_info.streams[0].height = Some(2160);
        let probe = ProbeResult {
            category: Category::Image,
            info: png_info,
        };
        let est_orig = estimate_item(&probe, &opts);
        opts.image.scale = ScaleMode::StepDown;
        let est_stepdown = estimate_item(&probe, &opts);
        assert!(est_stepdown.min_bytes < est_orig.min_bytes);
        opts.image.scale = ScaleMode::MaxClass(crate::media::probe::ScaleClass::P720);
        let est_720 = estimate_item(&probe, &opts);
        assert!(est_720.min_bytes < est_stepdown.min_bytes);
    }

    #[test]
    fn batch_estimate_sums_all_items() {
        let mp4 = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let png = parse_ffprobe_json("photo.png", include_str!("fixtures/png_image.json")).unwrap();
        let mp3 = parse_ffprobe_json("song.mp3", include_str!("fixtures/mp3_with_cover.json")).unwrap();
        let items = vec![
            ProbeResult { category: classify(&mp4), info: mp4 },
            ProbeResult { category: classify(&png), info: png },
            ProbeResult { category: classify(&mp3), info: mp3 },
        ];
        let batch = estimate_batch(items, default_opts());
        assert_eq!(batch.items.len(), 3);
        assert_eq!(batch.total_original_bytes, 35_000_000 + 2_450_120 + 8_490_000);
        assert!(batch.total_min_bytes > 0);
        assert!(batch.total_min_bytes <= batch.total_max_bytes);
        assert!(batch.total_max_bytes <= batch.total_original_bytes);
    }

    #[test]
    fn hevc_estimates_roughly_ten_percent_larger_than_av1() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let av1_cpu = estimate_item(&probe, &default_opts());
        let mut hevc_opts = default_opts();
        hevc_opts.video.codec = VideoCodec::HevcCpu;
        let hevc_cpu = estimate_item(&probe, &hevc_opts);
        assert!(hevc_cpu.min_bytes > av1_cpu.min_bytes);
        assert!(hevc_cpu.max_bytes > av1_cpu.max_bytes);
        assert!(hevc_cpu.max_bytes <= probe.info.size_bytes);

        let mut av1_qsv_opts = default_opts();
        av1_qsv_opts.video.codec = VideoCodec::Av1Qsv;
        let av1_qsv = estimate_item(&probe, &av1_qsv_opts);
        let mut hevc_qsv_opts = default_opts();
        hevc_qsv_opts.video.codec = VideoCodec::HevcQsv;
        let hevc_qsv = estimate_item(&probe, &hevc_qsv_opts);
        assert!(hevc_qsv.min_bytes > av1_qsv.min_bytes);
        assert!(hevc_qsv.max_bytes > av1_qsv.max_bytes);
    }

    #[test]
    fn h264_estimates_larger_than_hevc_and_av1() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let av1_cpu = estimate_item(&probe, &default_opts());
        let mut hevc_opts = default_opts();
        hevc_opts.video.codec = VideoCodec::HevcCpu;
        let hevc_cpu = estimate_item(&probe, &hevc_opts);
        let mut h264_opts = default_opts();
        h264_opts.video.codec = VideoCodec::H264Cpu;
        let h264_cpu = estimate_item(&probe, &h264_opts);

        assert!(h264_cpu.min_bytes > hevc_cpu.min_bytes);
        assert!(h264_cpu.max_bytes > hevc_cpu.max_bytes);
        assert!(h264_cpu.min_bytes > av1_cpu.min_bytes);
        assert!(h264_cpu.max_bytes <= probe.info.size_bytes);
    }

    #[test]
    fn opus_custom_bitrate_clamped_to_192_and_res_adaptive_crf_scales_properly() {
        let opus_high = AudioOptions {
            mono: false,
            enabled: true,
            codec: AudioCodec::Opus,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            bitrate_kbps: Some(320),
        };
        assert_eq!(audio_effective_kbps(&opus_high, 2), 192);
        assert_eq!(audio_effective_kbps(&opus_high, 1), 96);

        let mp3_high = AudioOptions {
            codec: AudioCodec::Mp3,
            ..opus_high
        };
        assert_eq!(audio_effective_kbps(&mp3_high, 2), 320);

        let uhd = parse_ffprobe_json("uhd.mov", include_str!("fixtures/video_4k.json")).unwrap();
        let fhd = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let sd = parse_ffprobe_json("sd.mp4", include_str!("fixtures/video_480p.json")).unwrap();

        // Both resolution and user tier influence CRF monotonically
        assert!(
            basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &uhd, ScaleMode::Original)
                > basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &fhd, ScaleMode::Original)
        );
        assert!(
            basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &sd, ScaleMode::Original)
                < basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &fhd, ScaleMode::Original)
        );
        assert!(
            basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::High, &uhd, ScaleMode::Original)
                > basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Low, &uhd, ScaleMode::Original)
        );
    }

    #[test]
    fn gif_to_avif_options_and_file_overrides_work() {
        let mut opts = default_opts();
        assert!(is_optimizable_image_for_options("anim.gif", "gif", &opts.image));
        opts.image.codec = ImageCodec::Webp;
        assert!(is_optimizable_image_for_options("anim.gif", "gif", &opts.image));

        let mp4 = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let orig = mp4.size_bytes;
        let probe = ProbeResult {
            category: classify(&mp4),
            info: mp4,
        };
        let mut ov_video = opts.video.clone();
        ov_video.enabled = false;
        opts.file_overrides.insert(
            probe.info.path.clone(),
            FileMediaOverride {
                video: Some(ov_video),
                audio: None,
                image: None,
            },
        );
        let est = estimate_item(&probe, &opts);
        assert!(est.passthrough);
        assert_eq!(est.min_bytes, orig);
    }

    #[test]
    fn low_bpp_sd_video_avoids_false_savings_at_low_crf() {
        let mut info = parse_ffprobe_json("sd_low.mp4", include_str!("fixtures/video_480p.json")).unwrap();
        info.size_bytes = 1_583_764;
        info.duration_s = Some(30.01);
        info.bit_rate = Some(422_196);
        if let Some(vs) = info.streams.iter_mut().find(|s| s.codec_type == "video") {
            vs.bit_rate = Some(289_000);
            vs.nb_frames = Some(900);
            vs.fps = Some(30.0);
        }
        let orig = info.size_bytes;
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let mut opts = default_opts();
        opts.video.codec = VideoCodec::HevcQsv;
        opts.video.rate_control = VideoRateControl::ConstantQuality(24);
        let est = estimate_item(&probe, &opts);
        assert_eq!(est.min_bytes, orig);

        // High compression tier on already starved 480p SD should not promise >15% savings
        opts.video.rate_control = VideoRateControl::Basic(QualityTier::High);
        let est_high = estimate_item(&probe, &opts);
        assert!(est_high.min_bytes > (orig as f64 * 0.85) as u64);

        opts.video.rate_control = VideoRateControl::ConstantQuality(24);
        opts.allow_larger = true;
        let est_larger = estimate_item(&probe, &opts);
        assert!(est_larger.min_bytes > orig);
    }

    #[test]
    fn allow_upscale_scales_up_video_and_image_estimates() {
        let info = parse_ffprobe_json("sd.mp4", include_str!("fixtures/video_480p.json")).unwrap();
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let mut opts = default_opts();
        opts.allow_larger = true;
        opts.video.scale = ScaleMode::MaxClass(crate::media::probe::ScaleClass::P1080);

        opts.allow_upscale = false;
        let no_upscale = estimate_item(&probe, &opts);

        opts.allow_upscale = true;
        let with_upscale = estimate_item(&probe, &opts);
        assert!(with_upscale.min_bytes > no_upscale.min_bytes * 2);

        let mut png_info = parse_ffprobe_json("photo.png", include_str!("fixtures/png_image.json")).unwrap();
        png_info.streams[0].width = Some(640);
        png_info.streams[0].height = Some(480);
        let img_probe = ProbeResult {
            category: Category::Image,
            info: png_info,
        };
        opts.image.scale = ScaleMode::MaxClass(crate::media::probe::ScaleClass::P1080);
        opts.allow_upscale = false;
        let img_no_upscale = estimate_item(&img_probe, &opts);
        opts.allow_upscale = true;
        let img_upscale = estimate_item(&img_probe, &opts);
        assert!(img_upscale.min_bytes > img_no_upscale.min_bytes * 2);
    }

    #[test]
    fn high_bpp_4k_video_scales_and_compresses_realistically() {
        let mut info = parse_ffprobe_json("drone_4k.mov", include_str!("fixtures/video_4k.json")).unwrap();
        info.size_bytes = 51_485_559;
        info.duration_s = Some(6.27);
        info.bit_rate = Some(65_709_000);
        if let Some(vs) = info.streams.iter_mut().find(|s| s.codec_type == "video") {
            vs.codec_name = Some("h264".to_string());
            vs.bit_rate = Some(61_106_000);
            vs.fps = Some(29.97);
        }
        let orig = info.size_bytes;
        let probe = ProbeResult {
            category: classify(&info),
            info,
        };
        let mut opts = default_opts();
        opts.video.codec = VideoCodec::HevcQsv;
        opts.video.rate_control = VideoRateControl::ConstantQuality(31);
        let est = estimate_item(&probe, &opts);
        assert!(est.min_bytes < orig / 4);
        assert!(est.max_bytes < orig / 3);
    }

    #[test]
    fn inject_ffmpeg_slice_args_places_seek_and_duration_correctly() {
        let raw = vec![
            "-hide_banner".to_string(),
            "-nostdin".to_string(),
            "-y".to_string(),
            "-i".to_string(),
            "input.mp4".to_string(),
            "-c:v".to_string(),
            "libx265".to_string(),
            "-progress".to_string(),
            "pipe:1".to_string(),
            "-nostats".to_string(),
            "out.mp4".to_string(),
        ];
        let sliced = inject_ffmpeg_slice_args(raw, Some(12.5), Some(1.8), true);
        assert_eq!(
            sliced,
            vec![
                "-hide_banner",
                "-nostdin",
                "-y",
                "-ss",
                "12.50",
                "-i",
                "input.mp4",
                "-t",
                "1.80",
                "-c:v",
                "libx265",
                "-r",
                "30",
                "out.mp4",
            ]
        );
    }

    #[test]
    fn mp3_multichannel_caps_effective_bitrate_at_stereo() {
        let mp3_custom = AudioOptions {
            mono: false,
            enabled: true,
            codec: AudioCodec::Mp3,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            bitrate_kbps: Some(192),
        };
        assert_eq!(audio_effective_kbps(&mp3_custom, 6), 192);
        assert_eq!(audio_effective_kbps(&mp3_custom, 2), 192);
        assert_eq!(audio_effective_kbps(&mp3_custom, 1), 96);
    }

    #[test]
    fn fast_lossless_sample_args_speeds_up_webp_and_avif() {
        let mut webp_args = vec![
            "-lossless".to_string(),
            "-q".to_string(),
            "100".to_string(),
            "-m".to_string(),
            "6".to_string(),
            "in.png".to_string(),
            "-o".to_string(),
            "out.webp".to_string(),
        ];
        let mult = apply_fast_lossless_sample_args(ImageCodec::Webp, true, &mut webp_args);
        assert!((mult - 0.95).abs() < 1e-6);
        assert!(webp_args.windows(2).any(|w| w == ["-q", "25"]));
        assert!(webp_args.windows(2).any(|w| w == ["-m", "1"]));

        let mut avif_args = vec![
            "-l".to_string(),
            "-s".to_string(),
            "2".to_string(),
            "in.png".to_string(),
            "out.avif".to_string(),
        ];
        let avif_mult = apply_fast_lossless_sample_args(ImageCodec::Avif, true, &mut avif_args);
        assert!((avif_mult - 0.97).abs() < 1e-6);
        assert!(avif_args.windows(2).any(|w| w == ["-s", "6"]));
    }

    #[test]
    fn avif_to_webp_q57_estimate_is_not_overly_optimistic() {
        let mut info = parse_ffprobe_json("forest-path.avif", include_str!("fixtures/png_image.json")).unwrap();
        info.format_name = "mov,mp4,m4a,3gp,3g2,mj2".to_string();
        info.size_bytes = 459_000;
        info.streams[0].width = Some(1920);
        info.streams[0].height = Some(1280);
        let probe = ProbeResult {
            category: Category::Image,
            info,
        };
        let mut opts = default_opts();
        opts.image.keep_optimized_formats = false;
        opts.image.codec = ImageCodec::Webp;
        opts.image.quality = Some(57);
        let est = estimate_item(&probe, &opts);
        assert!(est.min_bytes >= 270_000, "expected >= 270000, got {}", est.min_bytes);
    }

    #[test]
    fn jpeg_to_webp_lossless_estimates_no_gain() {
        let mut info = parse_ffprobe_json("photo.jpeg", include_str!("fixtures/png_image.json")).unwrap();
        info.format_name = "image2".to_string();
        info.size_bytes = 1_150_000;
        info.streams[0].width = Some(3420);
        info.streams[0].height = Some(5130);
        let probe = ProbeResult {
            category: Category::Image,
            info,
        };
        let mut opts = default_opts();
        opts.image.codec = ImageCodec::Webp;
        opts.image.quality = Some(100);
        opts.image.avif_lossless = true;
        let est = estimate_item(&probe, &opts);
        assert_eq!(est.min_bytes, 1_150_000);
        assert_eq!(est.max_bytes, 1_150_000);
    }

    #[test]
    fn png_to_webp_lossless_still_estimates_savings() {
        let mut info = parse_ffprobe_json("ui.png", include_str!("fixtures/png_image.json")).unwrap();
        info.size_bytes = 2_000_000;
        info.streams[0].width = Some(1920);
        info.streams[0].height = Some(1080);
        let probe = ProbeResult {
            category: Category::Image,
            info,
        };
        let mut opts = default_opts();
        opts.image.codec = ImageCodec::Webp;
        opts.image.quality = Some(100);
        opts.image.avif_lossless = true;
        let est = estimate_item(&probe, &opts);
        assert!(est.min_bytes < 2_000_000);
        assert!(est.max_bytes < 2_000_000);
    }
}
