#![allow(dead_code)]

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::media::probe::{scale_target, Category, ProbeResult, ScaleMode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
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
    HevcCpu,
    HevcNvenc,
    HevcQsv,
    HevcAmf,
    Vp9,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoRateControl {
    Basic(QualityTier),
    ConstantQuality(u8),
    VbrKbps(u32),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoOptions {
    pub enabled: bool,
    pub codec: VideoCodec,
    pub rate_control: VideoRateControl,
    pub preset: Option<u8>,
    pub scale: ScaleMode,
    pub denoise_enabled: bool,
    pub strip_metadata: bool,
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
    pub strip_metadata: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageCodec {
    Avif,
    Webp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageOptions {
    pub enabled: bool,
    pub codec: ImageCodec,
    pub tier: QualityTier,
    pub strip_metadata: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaCompressionOptions {
    pub video: VideoOptions,
    pub audio: AudioOptions,
    pub image: ImageOptions,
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchEstimate {
    pub items: Vec<ItemEstimate>,
    pub total_original_bytes: u64,
    pub total_min_bytes: u64,
    pub total_max_bytes: u64,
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

    let factor = match channels {
        0 | 1 => 0.5,
        2 => 1.0,
        6 => 2.5,
        8 => 3.0,
        c => (c as f64 / 2.0).clamp(0.5, 4.0),
    };

    (base_stereo * factor).round().max(16.0) as u32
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
        .any(|t| matches!(t.as_str(), "gif" | "apng" | "webp_pipe" | "jpegxl_pipe" | "jxl_pipe"));

    if is_animated_or_modern_fmt {
        return false;
    }

    matches!(ext.as_str(), "jpg" | "jpeg" | "png")
}

fn total_audio_kbps_for_probe(probe: &ProbeResult, audio: &AudioOptions) -> u32 {
    probe
        .info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
        .map(|s| audio_target_kbps(audio.codec, audio.tier, s.channels.unwrap_or(2)))
        .sum()
}

fn effective_crf_for_estimate(codec: VideoCodec, rate_control: VideoRateControl) -> f64 {
    match (codec, rate_control) {
        (VideoCodec::Av1Cpu, VideoRateControl::Basic(QualityTier::Low)) => 34.0,
        (VideoCodec::Av1Cpu, VideoRateControl::Basic(QualityTier::Medium)) => 40.0,
        (VideoCodec::Av1Cpu, VideoRateControl::Basic(QualityTier::High)) => 46.0,
        (
            VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf,
            VideoRateControl::Basic(QualityTier::Low),
        ) => 24.0,
        (
            VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf,
            VideoRateControl::Basic(QualityTier::Medium),
        ) => 28.0,
        (
            VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf,
            VideoRateControl::Basic(QualityTier::High),
        ) => 32.0,
        (VideoCodec::Vp9, VideoRateControl::Basic(QualityTier::Low)) => 32.0,
        (VideoCodec::Vp9, VideoRateControl::Basic(QualityTier::Medium)) => 36.0,
        (VideoCodec::Vp9, VideoRateControl::Basic(QualityTier::High)) => 40.0,
        (_, VideoRateControl::Basic(QualityTier::Low)) => 30.0,
        (_, VideoRateControl::Basic(QualityTier::Medium)) => 34.0,
        (_, VideoRateControl::Basic(QualityTier::High)) => 38.0,
        (VideoCodec::Av1Cpu, VideoRateControl::ConstantQuality(q)) => q.clamp(28, 48) as f64,
        (
            VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf,
            VideoRateControl::ConstantQuality(q),
        ) => q.clamp(20, 36) as f64,
        (VideoCodec::Vp9, VideoRateControl::ConstantQuality(q)) => q.clamp(30, 42) as f64,
        (_, VideoRateControl::ConstantQuality(q)) => q.clamp(28, 40) as f64,
        (_, VideoRateControl::VbrKbps(_)) => 40.0,
    }
}

/// Estimates output byte range for a single probed file under the selected options.
/// Never predicts above `probe.info.size_bytes`.
pub fn estimate_item(probe: &ProbeResult, opts: &MediaCompressionOptions) -> ItemEstimate {
    let orig = probe.info.size_bytes;
    let passthrough_result = ItemEstimate {
        path: probe.info.path.clone(),
        category: probe.category,
        original_bytes: orig,
        min_bytes: orig,
        max_bytes: orig,
        is_exact_vbr: false,
        passthrough: true,
    };

    match probe.category {
        Category::Other => passthrough_result,
        Category::Video => {
            if !opts.video.enabled {
                return passthrough_result;
            }
            let duration_s = probe.info.duration_s.unwrap_or(0.0);
            let a_kbps = total_audio_kbps_for_probe(probe, &opts.audio);

            if let VideoRateControl::VbrKbps(v_kbps) = opts.video.rate_control {
                if duration_s > 0.0 {
                    // Spec 5 exact VBR formula: ((v_kbps + a_kbps) * 1000 / 8) * duration_s * 1.02
                    let raw = (((v_kbps as f64) + (a_kbps as f64)) * 1000.0 / 8.0)
                        * duration_s
                        * 1.02;
                    let est = (raw.round().max(0.0) as u64).min(orig);
                    return ItemEstimate {
                        path: probe.info.path.clone(),
                        category: Category::Video,
                        original_bytes: orig,
                        min_bytes: est,
                        max_bytes: est,
                        is_exact_vbr: true,
                        passthrough: false,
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
                    if let Some((nw, nh)) = scale_target(w, h, opts.video.scale) {
                        ((nw as f64) * (nh as f64)) / ((w as f64) * (h as f64))
                    } else {
                        1.0
                    }
                })
                .unwrap_or(1.0);

            let crf = effective_crf_for_estimate(opts.video.codec, opts.video.rate_control);
            let (base_low, base_high) = match opts.video.codec {
                VideoCodec::Av1Cpu => {
                    // CRF 34 (~0.42..0.60), CRF 40 (~0.25..0.40), CRF 46 (~0.14..0.26)
                    let center = 0.32 * 0.91_f64.powf(crf - 40.0);
                    (center * 0.78, center * 1.25)
                }
                VideoCodec::Vp9 => {
                    let center = 0.40 * 0.90_f64.powf(crf - 36.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::Av1Nvenc | VideoCodec::Av1Qsv | VideoCodec::Av1Amf => {
                    let center = 0.42 * 0.91_f64.powf(crf - 34.0);
                    (center * 0.80, center * 1.25)
                }
                VideoCodec::HevcCpu => {
                    // ~10% larger than AV1 CPU at equivalent tier
                    let center = 0.352 * 0.91_f64.powf(crf - 28.0);
                    (center * 0.78, center * 1.25)
                }
                VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf => {
                    // ~10% larger than AV1 GPU at equivalent tier
                    let center = 0.462 * 0.91_f64.powf(crf - 28.0);
                    (center * 0.80, center * 1.25)
                }
            };

            let scaled_mult = scale_factor.powf(0.85);
            let audio_bytes = if duration_s > 0.0 {
                ((a_kbps as f64) * 1000.0 / 8.0) * duration_s * 1.02
            } else {
                0.0
            };
            let orig_video_bytes = (orig as f64 - audio_bytes).max(orig as f64 * 0.5);

            let min_bytes = ((orig_video_bytes * base_low * scaled_mult + audio_bytes)
                .round()
                .max(1.0) as u64)
                .min(orig);
            let max_bytes = ((orig_video_bytes * base_high * scaled_mult + audio_bytes)
                .round()
                .max(1.0) as u64)
                .min(orig)
                .max(min_bytes);

            ItemEstimate {
                path: probe.info.path.clone(),
                category: Category::Video,
                original_bytes: orig,
                min_bytes,
                max_bytes,
                is_exact_vbr: false,
                passthrough: false,
            }
        }
        Category::Audio => {
            if !opts.audio.enabled {
                return passthrough_result;
            }
            let duration_s = probe.info.duration_s.unwrap_or(0.0);
            let a_kbps = total_audio_kbps_for_probe(probe, &opts.audio);
            if duration_s > 0.0 && a_kbps > 0 {
                let est = ((a_kbps as f64) * 1000.0 / 8.0) * duration_s * 1.02;
                let min_bytes = ((est * 0.90).round().max(1.0) as u64).min(orig);
                let max_bytes = ((est * 1.10).round().max(1.0) as u64)
                    .min(orig)
                    .max(min_bytes);
                ItemEstimate {
                    path: probe.info.path.clone(),
                    category: Category::Audio,
                    original_bytes: orig,
                    min_bytes,
                    max_bytes,
                    is_exact_vbr: false,
                    passthrough: false,
                }
            } else {
                passthrough_result
            }
        }
        Category::Image => {
            if !opts.image.enabled
                || !is_optimizable_image(&probe.info.path, &probe.info.format_name)
            {
                return passthrough_result;
            }
            let is_png = Path::new(&probe.info.path)
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("png"))
                || probe.info.format_name.contains("png");

            let (r_min, r_max) = match (is_png, opts.image.codec, opts.image.tier) {
                (true, ImageCodec::Avif, QualityTier::Low) => (0.14, 0.30),
                (true, ImageCodec::Avif, QualityTier::Medium) => (0.08, 0.20),
                (true, ImageCodec::Avif, QualityTier::High) => (0.04, 0.12),
                (true, ImageCodec::Webp, QualityTier::Low) => (0.18, 0.38),
                (true, ImageCodec::Webp, QualityTier::Medium) => (0.12, 0.26),
                (true, ImageCodec::Webp, QualityTier::High) => (0.06, 0.16),
                (false, ImageCodec::Avif, QualityTier::Low) => (0.40, 0.65),
                (false, ImageCodec::Avif, QualityTier::Medium) => (0.25, 0.45),
                (false, ImageCodec::Avif, QualityTier::High) => (0.14, 0.30),
                (false, ImageCodec::Webp, QualityTier::Low) => (0.50, 0.78),
                (false, ImageCodec::Webp, QualityTier::Medium) => (0.35, 0.58),
                (false, ImageCodec::Webp, QualityTier::High) => (0.20, 0.40),
            };

            let min_bytes = ((orig as f64 * r_min).round().max(1.0) as u64).min(orig);
            let max_bytes = ((orig as f64 * r_max).round().max(1.0) as u64)
                .min(orig)
                .max(min_bytes);

            ItemEstimate {
                path: probe.info.path.clone(),
                category: Category::Image,
                original_bytes: orig,
                min_bytes,
                max_bytes,
                is_exact_vbr: false,
                passthrough: false,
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::probe::{classify, parse_ffprobe_json};

    fn default_opts() -> MediaCompressionOptions {
        MediaCompressionOptions {
            video: VideoOptions {
                enabled: true,
                codec: VideoCodec::Av1Cpu,
                rate_control: VideoRateControl::Basic(QualityTier::Medium),
                preset: Some(7),
                scale: ScaleMode::Original,
                denoise_enabled: true,
                strip_metadata: false,
            },
            audio: AudioOptions {
                enabled: true,
                codec: AudioCodec::Opus,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
            image: ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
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
    }

    #[test]
    fn audio_channel_scaling_matches_spec_4_4() {
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 1), 48);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 2), 96);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 6), 240);
        assert_eq!(audio_target_kbps(AudioCodec::Opus, QualityTier::Medium, 8), 288);
        assert_eq!(audio_target_kbps(AudioCodec::Mp3, QualityTier::Low, 2), 192);
        assert_eq!(audio_target_kbps(AudioCodec::Mp3, QualityTier::High, 6), 240);
    }

    #[test]
    fn image_passthrough_for_modern_and_animated_formats() {
        assert!(is_optimizable_image("photo.jpg", "image2"));
        assert!(is_optimizable_image("photo.PNG", "png_pipe"));
        assert!(!is_optimizable_image("photo.avif", "mov,mp4,m4a,3gp,3g2,mj2"));
        assert!(!is_optimizable_image("photo.webp", "webp_pipe"));
        assert!(!is_optimizable_image("anim.gif", "gif"));
        assert!(!is_optimizable_image("anim.png", "apng"));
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
}
