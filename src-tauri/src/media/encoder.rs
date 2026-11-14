#![allow(dead_code)]

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::media::estimate::{
    audio_target_kbps, AudioCodec, AudioOptions, ImageCodec, ImageOptions, QualityTier,
    VideoCodec, VideoOptions, VideoRateControl,
};
use crate::media::probe::{
    has_bitmap_subs_or_attachments, is_interlaced, output_container, scale_target, MediaInfo,
    OutputContainer,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaProgressEvent {
    pub path: String,
    pub percent: f64,
    pub out_time_us: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageCommandSpec {
    pub sidecar: &'static str,
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpusCoverInput {
    None,
    InlineBase64(String),
    FfmetadataFile(String),
}

pub fn video_output_container(info: &MediaInfo) -> (OutputContainer, bool) {
    let src_ext = Path::new(&info.path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    let has_bitmap = has_bitmap_subs_or_attachments(info);
    let container = output_container(src_ext, has_bitmap);
    let normalized_ext = src_ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let switched_to_mkv =
        matches!(normalized_ext.as_str(), "mp4" | "mov" | "m4v") && container == OutputContainer::Mkv;
    (container, switched_to_mkv)
}

pub fn video_output_ext_for_probe(info: &MediaInfo) -> (&'static str, bool) {
    let (container, switched) = video_output_container(info);
    (container.as_str(), switched)
}

pub fn audio_output_ext(codec: AudioCodec) -> &'static str {
    match codec {
        AudioCodec::Opus => "opus",
        AudioCodec::Mp3 => "mp3",
    }
}

pub fn image_output_ext(codec: ImageCodec) -> &'static str {
    match codec {
        ImageCodec::Avif => "avif",
        ImageCodec::Webp => "webp",
    }
}

fn gpu_ref_quality(rate_control: VideoRateControl) -> u8 {
    match rate_control {
        VideoRateControl::Basic(QualityTier::Low) => 30,
        VideoRateControl::Basic(QualityTier::Medium) => 34,
        VideoRateControl::Basic(QualityTier::High) => 38,
        VideoRateControl::ConstantQuality(n) => n.clamp(28, 40),
        VideoRateControl::VbrKbps(_) => 34,
    }
}

fn hevc_ref_quality(rate_control: VideoRateControl) -> u8 {
    match rate_control {
        VideoRateControl::Basic(QualityTier::Low) => 24,
        VideoRateControl::Basic(QualityTier::Medium) => 28,
        VideoRateControl::Basic(QualityTier::High) => 32,
        VideoRateControl::ConstantQuality(n) => n.clamp(20, 36),
        VideoRateControl::VbrKbps(_) => 28,
    }
}

fn push_vbv_cap(args: &mut Vec<String>, ref_kbps: Option<u32>) {
    if let Some(rk) = ref_kbps {
        let maxrate = ((rk as f64) * 1.6).round().max(1.0) as u32;
        let bufsize = ((rk as f64) * 3.0).round().max(1.0) as u32;
        args.extend([
            "-maxrate".to_string(),
            format!("{maxrate}k"),
            "-bufsize".to_string(),
            format!("{bufsize}k"),
        ]);
    }
}

fn qsv_preset(preset: Option<u8>) -> &'static str {
    match preset {
        Some(5) => "slow",
        Some(6 | 7) | None => "medium",
        Some(8) => "fast",
        Some(_) => "veryfast",
    }
}

fn nvenc_preset(preset: Option<u8>) -> &'static str {
    match preset {
        Some(5) => "p7",
        Some(6) => "p6",
        Some(7) | None => "p5",
        Some(8) => "p4",
        Some(_) => "p3",
    }
}

fn amf_preset(preset: Option<u8>) -> &'static str {
    match preset {
        Some(5 | 6) => "quality",
        Some(7) | None => "balanced",
        Some(_) => "speed",
    }
}

fn is_51_side(layout: Option<&str>) -> bool {
    layout
        .map(|l| l.trim().eq_ignore_ascii_case("5.1(side)"))
        .unwrap_or(false)
}

/// Builds the full `ffmpeg` argument list for encoding a video file per Spec 4.2, 4.3, and 4.4.
/// Uses `p010le` when `prefer_10bit_gpu` is true and the source video stream is 10-bit; otherwise `nv12`.
pub fn build_video_ffmpeg_args(
    info: &MediaInfo,
    output_path: &str,
    video_opts: &VideoOptions,
    audio_opts: &AudioOptions,
    prefer_10bit_gpu: bool,
) -> Vec<String> {
    let mut args = vec![
        "-hide_banner".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        info.path.clone(),
        "-map".to_string(),
        "0:V?".to_string(),
        "-map".to_string(),
        "0:a?".to_string(),
        "-map".to_string(),
        "0:s?".to_string(),
    ];

    // Metadata & chapters (Spec 4.2: chapters always preserved)
    if video_opts.strip_metadata {
        args.extend([
            "-map_metadata".to_string(),
            "-1".to_string(),
            "-fflags".to_string(),
            "+bitexact".to_string(),
            "-map_chapters".to_string(),
            "0".to_string(),
        ]);
    } else {
        args.extend([
            "-map_metadata".to_string(),
            "0".to_string(),
            "-map_chapters".to_string(),
            "0".to_string(),
        ]);
    }

    // Spec 4.3 Rule 1: Single -vf chain in order [deinterlace] -> [scale] -> [denoise]
    let mut vf_chain: Vec<String> = Vec::new();
    if let Some(v) = info.primary_video_stream() {
        if is_interlaced(v.field_order.as_deref()) {
            vf_chain.push("bwdif=mode=send_frame:parity=auto:deint=interlaced".to_string());
        }
        if let (Some(w), Some(h)) = (v.width, v.height) {
            if let Some((tw, th)) = scale_target(w, h, video_opts.scale) {
                vf_chain.push(format!("scale={tw}:{th}:flags=lanczos"));
            }
        }
    }
    if video_opts.denoise_enabled {
        vf_chain.push("hqdn3d=1.5:1.5:3:3".to_string());
    }
    if !vf_chain.is_empty() {
        args.push("-vf".to_string());
        args.push(vf_chain.join(","));
    }

    // Reference bitrate for VBV cap (Rule 6)
    let orig_video_kbps = info.video_bit_rate().map(|bps| (bps / 1000).max(1) as u32);
    let ref_kbps = match video_opts.rate_control {
        VideoRateControl::VbrKbps(k) => Some(k.max(1)),
        _ => orig_video_kbps,
    };

    let source_is_10bit = info
        .primary_video_stream()
        .and_then(|s| s.pix_fmt.as_deref())
        .is_some_and(|pf| pf.contains("10"));
    let gpu_pix_fmt = if prefer_10bit_gpu && source_is_10bit {
        "p010le"
    } else {
        "nv12"
    };

    match video_opts.codec {
        VideoCodec::Av1Cpu => {
            let preset = video_opts.preset.unwrap_or(7).clamp(5, 9);
            args.extend([
                "-c:v".to_string(),
                "libsvtav1".to_string(),
                "-preset".to_string(),
                preset.to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::Basic(tier) => {
                    let crf = match tier {
                        QualityTier::Low => 34,
                        QualityTier::Medium => 40,
                        QualityTier::High => 46,
                    };
                    args.extend(["-crf".to_string(), crf.to_string()]);
                }
                VideoRateControl::ConstantQuality(n) => {
                    args.extend(["-crf".to_string(), n.clamp(28, 48).to_string()]);
                }
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
            }
            args.extend([
                "-pix_fmt".to_string(),
                "yuv420p10le".to_string(),
                "-svtav1-params".to_string(),
                "tune=2".to_string(),
            ]);
            if let Some(rk) = ref_kbps {
                let maxrate = ((rk as f64) * 1.6).round().max(1.0) as u32;
                let bufsize = ((rk as f64) * 3.0).round().max(1.0) as u32;
                args.extend([
                    "-maxrate".to_string(),
                    format!("{maxrate}k"),
                    "-bufsize".to_string(),
                    format!("{bufsize}k"),
                ]);
            }
        }
        VideoCodec::Vp9 => {
            let default_cpu_used = match video_opts.rate_control {
                VideoRateControl::Basic(QualityTier::High) => 4,
                _ => 3,
            };
            let cpu_used = video_opts.preset.unwrap_or(default_cpu_used).clamp(2, 4);
            args.extend(["-c:v".to_string(), "libvpx-vp9".to_string()]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    let rk = kbps.max(1);
                    let maxrate = ((rk as f64) * 1.6).round().max(1.0) as u32;
                    let bufsize = ((rk as f64) * 3.0).round().max(1.0) as u32;
                    args.extend([
                        "-b:v".to_string(),
                        format!("{rk}k"),
                        "-maxrate".to_string(),
                        format!("{maxrate}k"),
                        "-bufsize".to_string(),
                        format!("{bufsize}k"),
                    ]);
                }
                VideoRateControl::Basic(tier) => {
                    let crf = match tier {
                        QualityTier::Low => 32,
                        QualityTier::Medium => 36,
                        QualityTier::High => 40,
                    };
                    let cap = orig_video_kbps
                        .map(|rk| ((rk as f64) * 1.6).round().max(1.0) as u32)
                        .unwrap_or(0);
                    args.extend([
                        "-crf".to_string(),
                        crf.to_string(),
                        "-b:v".to_string(),
                        if cap == 0 {
                            "0".to_string()
                        } else {
                            format!("{cap}k")
                        },
                    ]);
                }
                VideoRateControl::ConstantQuality(n) => {
                    let crf = n.clamp(30, 42);
                    let cap = orig_video_kbps
                        .map(|rk| ((rk as f64) * 1.6).round().max(1.0) as u32)
                        .unwrap_or(0);
                    args.extend([
                        "-crf".to_string(),
                        crf.to_string(),
                        "-b:v".to_string(),
                        if cap == 0 {
                            "0".to_string()
                        } else {
                            format!("{cap}k")
                        },
                    ]);
                }
            }
            args.extend([
                "-deadline".to_string(),
                "good".to_string(),
                "-cpu-used".to_string(),
                cpu_used.to_string(),
                "-row-mt".to_string(),
                "1".to_string(),
            ]);
        }
        VideoCodec::Av1Nvenc => {
            args.extend([
                "-c:v".to_string(),
                "av1_nvenc".to_string(),
                "-preset".to_string(),
                nvenc_preset(video_opts.preset).to_string(),
                "-tune".to_string(),
                "hq".to_string(),
                "-rc".to_string(),
                "vbr".to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let cq = gpu_ref_quality(video_opts.rate_control);
                    args.extend([
                        "-cq".to_string(),
                        cq.to_string(),
                        "-b:v".to_string(),
                        "0".to_string(),
                    ]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            if let Some(rk) = ref_kbps {
                let maxrate = ((rk as f64) * 1.6).round().max(1.0) as u32;
                let bufsize = ((rk as f64) * 3.0).round().max(1.0) as u32;
                args.extend([
                    "-maxrate".to_string(),
                    format!("{maxrate}k"),
                    "-bufsize".to_string(),
                    format!("{bufsize}k"),
                ]);
            }
        }
        VideoCodec::Av1Qsv => {
            args.extend([
                "-c:v".to_string(),
                "av1_qsv".to_string(),
                "-preset".to_string(),
                qsv_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let gq = gpu_ref_quality(video_opts.rate_control);
                    args.extend(["-global_quality:v".to_string(), gq.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            if matches!(video_opts.rate_control, VideoRateControl::VbrKbps(_)) {
                push_vbv_cap(&mut args, ref_kbps);
            }
        }
        VideoCodec::Av1Amf => {
            args.extend([
                "-c:v".to_string(),
                "av1_amf".to_string(),
                "-quality".to_string(),
                amf_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend([
                        "-rc".to_string(),
                        "vbr_peak".to_string(),
                        "-b:v".to_string(),
                        format!("{}k", kbps.max(1)),
                    ]);
                }
                _ => {
                    let n = gpu_ref_quality(video_opts.rate_control) as u32;
                    let qp = (n * 4).min(255);
                    args.extend([
                        "-rc".to_string(),
                        "cqp".to_string(),
                        "-qp_i".to_string(),
                        qp.to_string(),
                        "-qp_p".to_string(),
                        qp.to_string(),
                        "-qp_b".to_string(),
                        qp.to_string(),
                    ]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
        VideoCodec::HevcCpu => {
            let preset_str = match video_opts.rate_control {
                VideoRateControl::Basic(_) => "medium",
                _ => match video_opts.preset.unwrap_or(7) {
                    5 => "slow",
                    6 | 7 => "medium",
                    8 => "fast",
                    _ => "faster",
                },
            };
            args.extend([
                "-c:v".to_string(),
                "libx265".to_string(),
                "-preset".to_string(),
                preset_str.to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let crf = hevc_ref_quality(video_opts.rate_control);
                    args.extend(["-crf".to_string(), crf.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), "yuv420p10le".to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
        VideoCodec::HevcQsv => {
            args.extend([
                "-c:v".to_string(),
                "hevc_qsv".to_string(),
                "-preset".to_string(),
                qsv_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let gq = hevc_ref_quality(video_opts.rate_control);
                    args.extend(["-global_quality:v".to_string(), gq.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            if matches!(video_opts.rate_control, VideoRateControl::VbrKbps(_)) {
                push_vbv_cap(&mut args, ref_kbps);
            }
        }
        VideoCodec::HevcNvenc => {
            args.extend([
                "-c:v".to_string(),
                "hevc_nvenc".to_string(),
                "-preset".to_string(),
                nvenc_preset(video_opts.preset).to_string(),
                "-tune".to_string(),
                "hq".to_string(),
                "-rc".to_string(),
                "vbr".to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let cq = hevc_ref_quality(video_opts.rate_control);
                    args.extend([
                        "-cq".to_string(),
                        cq.to_string(),
                        "-b:v".to_string(),
                        "0".to_string(),
                    ]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
        VideoCodec::HevcAmf => {
            args.extend([
                "-c:v".to_string(),
                "hevc_amf".to_string(),
                "-quality".to_string(),
                amf_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend([
                        "-rc".to_string(),
                        "vbr_peak".to_string(),
                        "-b:v".to_string(),
                        format!("{}k", kbps.max(1)),
                    ]);
                }
                _ => {
                    let qp = hevc_ref_quality(video_opts.rate_control);
                    args.extend([
                        "-rc".to_string(),
                        "cqp".to_string(),
                        "-qp_i".to_string(),
                        qp.to_string(),
                        "-qp_p".to_string(),
                        qp.to_string(),
                    ]);
                }
            }
            args.extend(["-pix_fmt".to_string(), gpu_pix_fmt.to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
    }

    // Audio tracks inside video (Spec 4.3 Rule 7 + 4.4)
    let audio_streams: Vec<_> = info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
        .collect();

    if audio_streams.len() == 1 {
        let s = audio_streams[0];
        let kbps = audio_target_kbps(audio_opts.codec, audio_opts.tier, s.channels.unwrap_or(2));
        match audio_opts.codec {
            AudioCodec::Opus => {
                if is_51_side(s.channel_layout.as_deref()) {
                    args.extend(["-af".to_string(), "aformat=channel_layouts=5.1".to_string()]);
                }
                args.extend([
                    "-c:a".to_string(),
                    "libopus".to_string(),
                    "-b:a".to_string(),
                    format!("{kbps}k"),
                    "-vbr".to_string(),
                    "on".to_string(),
                ]);
            }
            AudioCodec::Mp3 => {
                args.extend([
                    "-c:a".to_string(),
                    "libmp3lame".to_string(),
                    "-b:a".to_string(),
                    format!("{kbps}k"),
                ]);
            }
        }
    } else if audio_streams.len() > 1 {
        for (idx, s) in audio_streams.iter().enumerate() {
            let kbps =
                audio_target_kbps(audio_opts.codec, audio_opts.tier, s.channels.unwrap_or(2));
            match audio_opts.codec {
                AudioCodec::Opus => {
                    if is_51_side(s.channel_layout.as_deref()) {
                        args.extend([
                            format!("-filter:a:{idx}"),
                            "aformat=channel_layouts=5.1".to_string(),
                        ]);
                    }
                    args.extend([
                        format!("-c:a:{idx}"),
                        "libopus".to_string(),
                        format!("-b:a:{idx}"),
                        format!("{kbps}k"),
                        format!("-vbr:a:{idx}"),
                        "on".to_string(),
                    ]);
                }
                AudioCodec::Mp3 => {
                    args.extend([
                        format!("-c:a:{idx}"),
                        "libmp3lame".to_string(),
                        format!("-b:a:{idx}"),
                        format!("{kbps}k"),
                    ]);
                }
            }
        }
    }

    // Container, subtitles, and movflags (Spec 4.3 Rule 8)
    let has_subs = info
        .streams
        .iter()
        .any(|s| s.codec_type.eq_ignore_ascii_case("subtitle"));
    let is_hevc = matches!(
        video_opts.codec,
        VideoCodec::HevcCpu | VideoCodec::HevcNvenc | VideoCodec::HevcQsv | VideoCodec::HevcAmf
    );
    let (container, _) = video_output_container(info);
    match container {
        OutputContainer::Mp4 => {
            if is_hevc {
                args.extend(["-tag:v".to_string(), "hvc1".to_string()]);
            }
            if has_subs {
                args.extend(["-c:s".to_string(), "mov_text".to_string()]);
            }
            let movflags = if video_opts.strip_metadata {
                "+faststart"
            } else {
                "+use_metadata_tags+faststart"
            };
            args.extend(["-movflags".to_string(), movflags.to_string()]);
        }
        OutputContainer::Mkv => {
            if has_subs {
                args.extend(["-c:s".to_string(), "copy".to_string()]);
            }
        }
    }

    args.extend([
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-nostats".to_string(),
        output_path.to_string(),
    ]);

    args
}

/// Builds the full `ffmpeg` argument list for encoding a standalone audio file per Spec 4.4.
pub fn build_audio_ffmpeg_args(
    info: &MediaInfo,
    output_path: &str,
    audio_opts: &AudioOptions,
    opus_cover: &OpusCoverInput,
) -> Vec<String> {
    let mut args = vec![
        "-hide_banner".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        info.path.clone(),
    ];

    if let OpusCoverInput::FfmetadataFile(meta_path) = opus_cover {
        args.extend(["-i".to_string(), meta_path.clone()]);
    }

    let first_audio = info
        .streams
        .iter()
        .find(|s| s.codec_type.eq_ignore_ascii_case("audio"));
    let channels = first_audio.and_then(|s| s.channels).unwrap_or(2);
    let layout = first_audio.and_then(|s| s.channel_layout.as_deref());
    let kbps = audio_target_kbps(audio_opts.codec, audio_opts.tier, channels);
    let has_cover = info.streams.iter().any(|s| s.attached_pic);

    match audio_opts.codec {
        AudioCodec::Opus => {
            args.extend(["-map".to_string(), "0:a".to_string()]);
            if audio_opts.strip_metadata {
                args.extend([
                    "-map_metadata".to_string(),
                    "-1".to_string(),
                    "-fflags".to_string(),
                    "+bitexact".to_string(),
                ]);
            } else {
                args.extend(["-map_metadata".to_string(), "0".to_string()]);
                match opus_cover {
                    OpusCoverInput::None => {}
                    OpusCoverInput::InlineBase64(b64) => {
                        args.extend([
                            "-metadata:s:a:0".to_string(),
                            format!("METADATA_BLOCK_PICTURE={b64}"),
                        ]);
                    }
                    OpusCoverInput::FfmetadataFile(_) => {
                        args.extend([
                            "-map_metadata:s:a:0".to_string(),
                            "1:s:0".to_string(),
                        ]);
                    }
                }
            }
            if is_51_side(layout) {
                args.extend(["-af".to_string(), "aformat=channel_layouts=5.1".to_string()]);
            }
            args.extend([
                "-c:a".to_string(),
                "libopus".to_string(),
                "-b:a".to_string(),
                format!("{kbps}k"),
                "-vbr".to_string(),
                "on".to_string(),
            ]);
        }
        AudioCodec::Mp3 => {
            args.extend(["-map".to_string(), "0:a".to_string()]);
            if audio_opts.strip_metadata {
                args.extend([
                    "-map_metadata".to_string(),
                    "-1".to_string(),
                    "-fflags".to_string(),
                    "+bitexact".to_string(),
                ]);
            } else {
                args.extend(["-map_metadata".to_string(), "0".to_string()]);
                if has_cover {
                    args.extend([
                        "-map".to_string(),
                        "0:v?".to_string(),
                        "-c:v".to_string(),
                        "copy".to_string(),
                        "-disposition:v".to_string(),
                        "attached_pic".to_string(),
                    ]);
                }
            }
            args.extend([
                "-c:a".to_string(),
                "libmp3lame".to_string(),
                "-b:a".to_string(),
                format!("{kbps}k"),
                "-id3v2_version".to_string(),
                "3".to_string(),
            ]);
        }
    }

    args.extend([
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-nostats".to_string(),
        output_path.to_string(),
    ]);

    args
}

/// Builds the sidecar command (`avifenc` or `cwebp`) for image compression per Spec 4.5.
pub fn build_image_args(
    input_path: &str,
    output_path: &str,
    image_opts: &ImageOptions,
) -> ImageCommandSpec {
    match image_opts.codec {
        ImageCodec::Avif => {
            let q = match image_opts.tier {
                QualityTier::Low => "80",
                QualityTier::Medium => "68",
                QualityTier::High => "52",
            };
            let mut args = vec![
                "-q".to_string(),
                q.to_string(),
                "-s".to_string(),
                "6".to_string(),
                "--jobs".to_string(),
                "all".to_string(),
            ];
            if image_opts.strip_metadata {
                args.push("--ignore-exif".to_string());
                args.push("--ignore-xmp".to_string());
            }
            args.push(input_path.to_string());
            args.push(output_path.to_string());
            ImageCommandSpec {
                sidecar: "avifenc",
                args,
            }
        }
        ImageCodec::Webp => {
            let q = match image_opts.tier {
                QualityTier::Low => "85",
                QualityTier::Medium => "75",
                QualityTier::High => "60",
            };
            let metadata_flag = if image_opts.strip_metadata {
                "icc"
            } else {
                "all"
            };
            let args = vec![
                "-q".to_string(),
                q.to_string(),
                "-m".to_string(),
                "6".to_string(),
                "-mt".to_string(),
                "-metadata".to_string(),
                metadata_flag.to_string(),
                input_path.to_string(),
                "-o".to_string(),
                output_path.to_string(),
            ];
            ImageCommandSpec {
                sidecar: "cwebp",
                args,
            }
        }
    }
}

/// Standard RFC 4648 base64 encoder (avoids adding external base64 dependency).
pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub fn detect_cover_mime(image_bytes: &[u8], codec_name: Option<&str>) -> &'static str {
    if image_bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if image_bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if image_bytes.starts_with(b"RIFF") && image_bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if codec_name.is_some_and(|c| c.eq_ignore_ascii_case("png")) {
        "image/png"
    } else {
        "image/jpeg"
    }
}

/// Builds an RFC-compliant FLAC `METADATA_BLOCK_PICTURE` (type 3 = front cover) encoded as Base64.
pub fn build_flac_picture_block_b64(
    image_bytes: &[u8],
    mime: &str,
    width: u32,
    height: u32,
) -> String {
    let mime_bytes = mime.as_bytes();
    let mut buf = Vec::with_capacity(32 + mime_bytes.len() + image_bytes.len());
    buf.extend_from_slice(&3u32.to_be_bytes()); // Picture type 3: Cover (front)
    buf.extend_from_slice(&(mime_bytes.len() as u32).to_be_bytes());
    buf.extend_from_slice(mime_bytes);
    buf.extend_from_slice(&0u32.to_be_bytes()); // Description length = 0
    buf.extend_from_slice(&width.to_be_bytes());
    buf.extend_from_slice(&height.to_be_bytes());
    buf.extend_from_slice(&24u32.to_be_bytes()); // Color depth
    buf.extend_from_slice(&0u32.to_be_bytes()); // Indexed colors (0 for non-indexed)
    buf.extend_from_slice(&(image_bytes.len() as u32).to_be_bytes());
    buf.extend_from_slice(image_bytes);
    base64_encode(&buf)
}

/// Parses a line from `ffmpeg -progress pipe:1`, returning `Some((out_time_us, is_end))`.
pub fn parse_ffmpeg_progress_line(line: &str) -> Option<(Option<u64>, bool)> {
    let trimmed = line.trim();
    if let Some(val) = trimmed.strip_prefix("out_time_us=") {
        let us = val.trim().parse::<u64>().ok();
        return Some((us, false));
    }
    if trimmed == "progress=end" {
        return Some((None, true));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::probe::{parse_ffprobe_json, ScaleClass, ScaleMode};

    fn base_video_opts() -> VideoOptions {
        VideoOptions {
            enabled: true,
            codec: VideoCodec::Av1Cpu,
            rate_control: VideoRateControl::Basic(QualityTier::Medium),
            preset: Some(7),
            scale: ScaleMode::Original,
            denoise_enabled: true,
            strip_metadata: false,
        }
    }

    fn base_audio_opts() -> AudioOptions {
        AudioOptions {
            enabled: true,
            codec: AudioCodec::Opus,
            tier: QualityTier::Medium,
            strip_metadata: false,
        }
    }

    #[test]
    fn progressive_mp4_reference_command_has_no_bwdif_and_has_single_vf() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();
        let args = build_video_ffmpeg_args(
            &info,
            "tmp.mp4",
            &base_video_opts(),
            &base_audio_opts(),
            true,
        );
        let vf_idx = args.iter().position(|a| a == "-vf").expect("has -vf");
        assert_eq!(args[vf_idx + 1], "hqdn3d=1.5:1.5:3:3");
        assert!(!args[vf_idx + 1].contains("bwdif"));
        assert!(args.windows(2).any(|w| w == ["-c:v", "libsvtav1"]));
        assert!(args.windows(2).any(|w| w == ["-preset", "7"]));
        assert!(args.windows(2).any(|w| w == ["-crf", "40"]));
        assert!(args.windows(2).any(|w| w == ["-pix_fmt", "yuv420p10le"]));
        assert!(args.windows(2).any(|w| w == ["-svtav1-params", "tune=2"]));
        assert!(args.windows(2).any(|w| w == ["-map", "0:V?"]));
        assert!(args.windows(2).any(|w| w == ["-map_metadata", "0"]));
        assert!(args.windows(2).any(|w| w == ["-map_chapters", "0"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["-movflags", "+use_metadata_tags+faststart"]));
    }

    #[test]
    fn interlaced_scaled_chain_order_and_51_side_remap() {
        let info =
            parse_ffprobe_json("broadcast.ts", include_str!("fixtures/interlaced_tt.json"))
                .unwrap();
        let mut vopts = base_video_opts();
        vopts.scale = ScaleMode::MaxClass(ScaleClass::P720);
        vopts.strip_metadata = true;
        let args = build_video_ffmpeg_args(&info, "tmp.mkv", &vopts, &base_audio_opts(), true);
        let vf_idx = args.iter().position(|a| a == "-vf").expect("has -vf");
        assert_eq!(
            args[vf_idx + 1],
            "bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=1280:720:flags=lanczos,hqdn3d=1.5:1.5:3:3"
        );
        assert!(args
            .windows(2)
            .any(|w| w == ["-af", "aformat=channel_layouts=5.1"]));
        assert!(args.windows(2).any(|w| w == ["-b:a", "240k"]));
        assert!(args.windows(2).any(|w| w == ["-map_metadata", "-1"]));
        assert!(args.windows(2).any(|w| w == ["-map_chapters", "0"]));
    }

    #[test]
    fn gpu_and_vp9_commands_match_spec_table() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        let mut vp9 = base_video_opts();
        vp9.codec = VideoCodec::Vp9;
        let vp9_args = build_video_ffmpeg_args(&info, "tmp.mp4", &vp9, &base_audio_opts(), true);
        assert!(vp9_args.windows(2).any(|w| w == ["-c:v", "libvpx-vp9"]));
        assert!(vp9_args.windows(2).any(|w| w == ["-deadline", "good"]));
        assert!(vp9_args.windows(2).any(|w| w == ["-row-mt", "1"]));
        assert!(vp9_args.windows(2).any(|w| w == ["-crf", "36"]));

        let mut nv = base_video_opts();
        nv.codec = VideoCodec::Av1Nvenc;
        let nv_args = build_video_ffmpeg_args(&info, "tmp.mp4", &nv, &base_audio_opts(), true);
        assert!(nv_args.windows(2).any(|w| w == ["-c:v", "av1_nvenc"]));
        assert!(nv_args.windows(2).any(|w| w == ["-tune", "hq"]));
        assert!(nv_args.windows(2).any(|w| w == ["-rc", "vbr"]));
        assert!(nv_args.windows(2).any(|w| w == ["-cq", "34"]));
        // progressive_mp4.json has no 10-bit pix_fmt, so GPU selects native nv12
        assert!(nv_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));

        let mut qsv = base_video_opts();
        qsv.codec = VideoCodec::Av1Qsv;
        let qsv_args = build_video_ffmpeg_args(&info, "tmp.mp4", &qsv, &base_audio_opts(), false);
        assert!(qsv_args.windows(2).any(|w| w == ["-global_quality:v", "34"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
        assert!(!qsv_args.contains(&"-maxrate".to_string()));

        let mut amf = base_video_opts();
        amf.codec = VideoCodec::Av1Amf;
        let amf_args = build_video_ffmpeg_args(&info, "tmp.mp4", &amf, &base_audio_opts(), true);
        assert!(amf_args.windows(2).any(|w| w == ["-rc", "cqp"]));
        assert!(amf_args.windows(2).any(|w| w == ["-qp_i", "136"]));
        assert!(amf_args.windows(2).any(|w| w == ["-qp_p", "136"]));
        assert!(amf_args.windows(2).any(|w| w == ["-qp_b", "136"]));
    }

    #[test]
    fn hevc_cpu_and_gpu_builders_match_spec() {
        let mp4_info =
            parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
                .unwrap();
        let mkv_info =
            parse_ffprobe_json("cinema.mkv", include_str!("fixtures/cinemascope_1920x800.json"))
                .unwrap();

        let mut x265_basic = base_video_opts();
        x265_basic.codec = VideoCodec::HevcCpu;
        x265_basic.preset = Some(9); // Basic mode must ignore slider preset and use medium
        let x265_args =
            build_video_ffmpeg_args(&mp4_info, "tmp.mp4", &x265_basic, &base_audio_opts(), true);
        assert!(x265_args.windows(2).any(|w| w == ["-c:v", "libx265"]));
        assert!(x265_args.windows(2).any(|w| w == ["-preset", "medium"]));
        assert!(x265_args.windows(2).any(|w| w == ["-crf", "28"]));
        assert!(x265_args.windows(2).any(|w| w == ["-pix_fmt", "yuv420p10le"]));
        assert!(x265_args.windows(2).any(|w| w == ["-tag:v", "hvc1"]));

        let mut x265_adv = base_video_opts();
        x265_adv.codec = VideoCodec::HevcCpu;
        x265_adv.rate_control = VideoRateControl::ConstantQuality(22);
        x265_adv.preset = Some(5);
        let x265_mkv_args =
            build_video_ffmpeg_args(&mkv_info, "tmp.mkv", &x265_adv, &base_audio_opts(), true);
        assert!(x265_mkv_args.windows(2).any(|w| w == ["-preset", "slow"]));
        assert!(x265_mkv_args.windows(2).any(|w| w == ["-crf", "22"]));
        assert!(!x265_mkv_args.windows(2).any(|w| w == ["-tag:v", "hvc1"]));

        let mut qsv = base_video_opts();
        qsv.codec = VideoCodec::HevcQsv;
        qsv.rate_control = VideoRateControl::Basic(QualityTier::Low);
        let qsv_args =
            build_video_ffmpeg_args(&mp4_info, "tmp.mp4", &qsv, &base_audio_opts(), true);
        assert!(qsv_args.windows(2).any(|w| w == ["-c:v", "hevc_qsv"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-preset", "medium"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-global_quality:v", "24"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
        assert!(!qsv_args.contains(&"-maxrate".to_string()));
        assert!(qsv_args.windows(2).any(|w| w == ["-tag:v", "hvc1"]));

        let mut nv = base_video_opts();
        nv.codec = VideoCodec::HevcNvenc;
        nv.rate_control = VideoRateControl::Basic(QualityTier::High);
        let nv_args =
            build_video_ffmpeg_args(&mp4_info, "tmp.mp4", &nv, &base_audio_opts(), false);
        assert!(nv_args.windows(2).any(|w| w == ["-c:v", "hevc_nvenc"]));
        assert!(nv_args.windows(2).any(|w| w == ["-cq", "32"]));
        assert!(nv_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
        assert!(nv_args.windows(2).any(|w| w == ["-tag:v", "hvc1"]));

        let mut amf = base_video_opts();
        amf.codec = VideoCodec::HevcAmf;
        amf.rate_control = VideoRateControl::ConstantQuality(26);
        let amf_args =
            build_video_ffmpeg_args(&mp4_info, "tmp.mp4", &amf, &base_audio_opts(), true);
        assert!(amf_args.windows(2).any(|w| w == ["-c:v", "hevc_amf"]));
        assert!(amf_args.windows(2).any(|w| w == ["-rc", "cqp"]));
        assert!(amf_args.windows(2).any(|w| w == ["-qp_i", "26"]));
        assert!(amf_args.windows(2).any(|w| w == ["-qp_p", "26"]));
        assert!(amf_args.windows(2).any(|w| w == ["-tag:v", "hvc1"]));
    }

    #[test]
    fn gpu_uses_p010le_only_for_10bit_sources() {
        let mut info10 =
            parse_ffprobe_json("tenbit.mkv", include_str!("fixtures/progressive_mp4.json"))
                .unwrap();
        info10.streams[0].pix_fmt = Some("yuv420p10le".to_string());

        let mut info8 = info10.clone();
        info8.streams[0].pix_fmt = Some("yuv420p".to_string());

        let mut opts = base_video_opts();
        opts.codec = VideoCodec::HevcNvenc;

        let args10 = build_video_ffmpeg_args(&info10, "out.mp4", &opts, &base_audio_opts(), true);
        assert!(args10.windows(2).any(|w| w == ["-pix_fmt", "p010le"]));

        let args10_fallback =
            build_video_ffmpeg_args(&info10, "out.mp4", &opts, &base_audio_opts(), false);
        assert!(args10_fallback
            .windows(2)
            .any(|w| w == ["-pix_fmt", "nv12"]));

        let args8 = build_video_ffmpeg_args(&info8, "out.mp4", &opts, &base_audio_opts(), true);
        assert!(args8.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
    }

    #[test]
    fn qsv_vbv_cap_only_in_vbr_mode() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        for codec in [VideoCodec::Av1Qsv, VideoCodec::HevcQsv] {
            for rc in [
                VideoRateControl::Basic(QualityTier::Medium),
                VideoRateControl::ConstantQuality(26),
            ] {
                let mut opts = base_video_opts();
                opts.codec = codec;
                opts.rate_control = rc;
                let args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), true);
                assert!(!args.contains(&"-maxrate".to_string()));
                assert!(!args.contains(&"-bufsize".to_string()));
            }

            let mut vbr_opts = base_video_opts();
            vbr_opts.codec = codec;
            vbr_opts.rate_control = VideoRateControl::VbrKbps(2500);
            let vbr_args =
                build_video_ffmpeg_args(&info, "out.mp4", &vbr_opts, &base_audio_opts(), true);
            assert!(vbr_args.windows(2).any(|w| w == ["-b:v", "2500k"]));
            assert!(vbr_args.windows(2).any(|w| w == ["-maxrate", "4000k"]));
            assert!(vbr_args.windows(2).any(|w| w == ["-bufsize", "7500k"]));
        }
    }

    #[test]
    fn gpu_preset_mappings_nvenc_qsv_amf() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        let qsv_cases = [
            (Some(5), "slow"),
            (Some(6), "medium"),
            (Some(7), "medium"),
            (None, "medium"),
            (Some(8), "fast"),
            (Some(9), "veryfast"),
        ];
        for codec in [VideoCodec::Av1Qsv, VideoCodec::HevcQsv] {
            for (preset, expected) in qsv_cases {
                let mut opts = base_video_opts();
                opts.codec = codec;
                opts.preset = preset;
                let args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), true);
                assert!(args.windows(2).any(|w| w == ["-preset", expected]));
            }
        }

        let nvenc_cases = [
            (Some(5), "p7"),
            (Some(6), "p6"),
            (Some(7), "p5"),
            (None, "p5"),
            (Some(8), "p4"),
            (Some(9), "p3"),
        ];
        for codec in [VideoCodec::Av1Nvenc, VideoCodec::HevcNvenc] {
            for (preset, expected) in nvenc_cases {
                let mut opts = base_video_opts();
                opts.codec = codec;
                opts.preset = preset;
                let args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), true);
                assert!(args.windows(2).any(|w| w == ["-preset", expected]));
            }
        }

        let amf_cases = [
            (Some(5), "quality"),
            (Some(6), "quality"),
            (Some(7), "balanced"),
            (None, "balanced"),
            (Some(8), "speed"),
            (Some(9), "speed"),
        ];
        for codec in [VideoCodec::Av1Amf, VideoCodec::HevcAmf] {
            for (preset, expected) in amf_cases {
                let mut opts = base_video_opts();
                opts.codec = codec;
                opts.preset = preset;
                let args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), true);
                assert!(args.windows(2).any(|w| w == ["-quality", expected]));
            }
        }
    }

    #[test]
    fn image_builders_preserve_and_strip_metadata() {
        let avif_keep = build_image_args(
            "in.jpg",
            "out.avif",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
        );
        assert_eq!(avif_keep.sidecar, "avifenc");
        assert!(!avif_keep.args.contains(&"--ignore-exif".to_string()));

        let avif_strip = build_image_args(
            "in.jpg",
            "out.avif",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::High,
                strip_metadata: true,
            },
        );
        assert!(avif_strip.args.contains(&"--ignore-exif".to_string()));
        assert!(avif_strip.args.contains(&"--ignore-xmp".to_string()));

        let webp_keep = build_image_args(
            "in.png",
            "out.webp",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Webp,
                tier: QualityTier::Medium,
                strip_metadata: false,
            },
        );
        assert_eq!(webp_keep.sidecar, "cwebp");
        assert!(webp_keep.args.windows(2).any(|w| w == ["-metadata", "all"]));

        let webp_strip = build_image_args(
            "in.png",
            "out.webp",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Webp,
                tier: QualityTier::Low,
                strip_metadata: true,
            },
        );
        assert!(webp_strip.args.windows(2).any(|w| w == ["-metadata", "icc"]));
    }

    #[test]
    fn flac_picture_block_base64_and_audio_cmds() {
        let b64 = build_flac_picture_block_b64(b"\xFF\xD8\xFF\xE0", "image/jpeg", 600, 600);
        assert!(!b64.is_empty());
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_encode(b"Ma"), "TWE=");
        assert_eq!(base64_encode(b"M"), "TQ==");

        let mp3_info =
            parse_ffprobe_json("song.mp3", include_str!("fixtures/mp3_with_cover.json")).unwrap();
        let opus_args = build_audio_ffmpeg_args(
            &mp3_info,
            "tmp.opus",
            &base_audio_opts(),
            &OpusCoverInput::InlineBase64(b64),
        );
        assert!(!opus_args.contains(&"0:v?".to_string()));
        assert!(opus_args
            .iter()
            .any(|a| a.starts_with("METADATA_BLOCK_PICTURE=")));

        let mp3_args = build_audio_ffmpeg_args(
            &mp3_info,
            "tmp.mp3",
            &AudioOptions {
                enabled: true,
                codec: AudioCodec::Mp3,
                tier: QualityTier::Low,
                strip_metadata: false,
            },
            &OpusCoverInput::None,
        );
        assert!(mp3_args.windows(2).any(|w| w == ["-map", "0:v?"]));
        assert!(mp3_args
            .windows(2)
            .any(|w| w == ["-disposition:v", "attached_pic"]));
        assert!(mp3_args
            .windows(2)
            .any(|w| w == ["-id3v2_version", "3"]));
    }

    #[test]
    fn progress_line_parser_extracts_out_time_us() {
        assert_eq!(
            parse_ffmpeg_progress_line("out_time_us=1250000"),
            Some((Some(1_250_000), false))
        );
        assert_eq!(parse_ffmpeg_progress_line("out_time_us=N/A"), Some((None, false)));
        assert_eq!(parse_ffmpeg_progress_line("progress=end"), Some((None, true)));
        assert_eq!(parse_ffmpeg_progress_line("fps=60.0"), None);
    }
}
