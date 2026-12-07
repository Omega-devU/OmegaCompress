#![allow(dead_code)]

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::media::estimate::{
    adaptive_video_effective_crf_with_upscale, audio_effective_kbps,
    basic_video_effective_crf_with_upscale, effective_video_audio_spec, AudioCodec, AudioOptions,
    ImageCodec, ImageDenoiseLevel, ImageOptions, MetadataOverrides, OutputContainerOverride,
    QualityTier, VideoAudioCodec, VideoCodec, VideoOptions, VideoRateControl,
};
use crate::media::probe::{
    has_bitmap_subs_or_attachments, is_interlaced, output_container, scale_target_with_upscale,
    MediaInfo, OutputContainer,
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

pub(crate) const SVT_AV1_MIN_PRESET: u8 = 4;
pub(crate) const SVT_AV1_SD_HD_DEFAULT_PRESET: u8 = 5;
pub(crate) const SVT_AV1_DEFAULT_PRESET: u8 = 6;

/// Chooses the adaptive SVT-AV1 default preset when the user didn't force one:
/// `5` for `<= 720p` (`long_side < 1760`, fast & sharper on text/details) and `6` for `>= 1080p`.
pub(crate) fn svt_av1_default_preset_for_output(
    info: &MediaInfo,
    scale: crate::media::probe::ScaleMode,
    allow_upscale: bool,
) -> u8 {
    let Some((w, h)) = info.primary_video_stream().and_then(|s| Some((s.width?, s.height?))) else {
        return SVT_AV1_DEFAULT_PRESET;
    };
    let (ow, oh) = scale_target_with_upscale(w, h, scale, allow_upscale).unwrap_or((w, h));
    let long = ow.max(oh);
    if long > 0 && long < 1760 {
        SVT_AV1_SD_HD_DEFAULT_PRESET
    } else {
        SVT_AV1_DEFAULT_PRESET
    }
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

pub fn resolve_video_output_container(
    info: &MediaInfo,
    override_mode: OutputContainerOverride,
) -> (OutputContainer, bool) {
    match override_mode {
        OutputContainerOverride::Auto => video_output_container(info),
        OutputContainerOverride::Mp4 => (OutputContainer::Mp4, false),
        OutputContainerOverride::Mkv => (OutputContainer::Mkv, false),
        OutputContainerOverride::Webm => (OutputContainer::Webm, false),
    }
}

pub fn resolve_video_output_container_for_codec(
    info: &MediaInfo,
    codec: VideoCodec,
    override_mode: OutputContainerOverride,
) -> (OutputContainer, bool) {
    let (container, switched) = resolve_video_output_container(info, override_mode);
    if override_mode == OutputContainerOverride::Auto
        && matches!(codec, VideoCodec::Vp9 | VideoCodec::Vp9Qsv | VideoCodec::Vp9Vaapi)
        && container == OutputContainer::Mp4
    {
        if has_bitmap_subs_or_attachments(info) {
            return (OutputContainer::Mkv, true);
        }
        return (OutputContainer::Webm, false);
    }
    (container, switched)
}

pub fn video_output_ext_for_options(
    info: &MediaInfo,
    override_mode: OutputContainerOverride,
) -> (&'static str, bool) {
    let (container, switched) = resolve_video_output_container(info, override_mode);
    (container.as_str(), switched)
}

pub fn video_output_ext_for_video_options(
    info: &MediaInfo,
    video_opts: &VideoOptions,
) -> (&'static str, bool) {
    let (container, switched) =
        resolve_video_output_container_for_codec(info, video_opts.codec, video_opts.output_container);
    (container.as_str(), switched)
}

pub fn video_output_ext_for_probe(info: &MediaInfo) -> (&'static str, bool) {
    video_output_ext_for_options(info, OutputContainerOverride::Auto)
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
        ImageCodec::Jpeg => "jpg",
        ImageCodec::Png => "png",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TwoPassMode {
    None,
    Pass1,
    Pass2,
}

pub fn supports_cpu_two_pass_vbr(codec: VideoCodec, rate_control: VideoRateControl) -> bool {
    matches!(rate_control, VideoRateControl::VbrKbps(_))
        && matches!(
            codec,
            VideoCodec::Av1Cpu | VideoCodec::HevcCpu | VideoCodec::H264Cpu | VideoCodec::Vp9
        )
}

fn gpu_ref_quality(
    codec: VideoCodec,
    rate_control: VideoRateControl,
    info: &MediaInfo,
    scale: crate::media::probe::ScaleMode,
    allow_upscale: bool,
) -> u8 {
    match rate_control {
        VideoRateControl::Basic(tier) => {
            basic_video_effective_crf_with_upscale(codec, tier, info, scale, allow_upscale)
        }
        VideoRateControl::Adaptive(effort) => {
            adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, allow_upscale)
        }
        VideoRateControl::ConstantQuality(n) => n.clamp(28, 40),
        VideoRateControl::VbrKbps(_) => 34,
    }
}

fn hevc_ref_quality(
    codec: VideoCodec,
    rate_control: VideoRateControl,
    info: &MediaInfo,
    scale: crate::media::probe::ScaleMode,
    allow_upscale: bool,
) -> u8 {
    match rate_control {
        VideoRateControl::Basic(tier) => {
            basic_video_effective_crf_with_upscale(codec, tier, info, scale, allow_upscale)
        }
        VideoRateControl::Adaptive(effort) => {
            adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, allow_upscale)
        }
        VideoRateControl::ConstantQuality(n) => n.clamp(20, 36),
        VideoRateControl::VbrKbps(_) => 28,
    }
}

fn h264_ref_quality(
    codec: VideoCodec,
    rate_control: VideoRateControl,
    info: &MediaInfo,
    scale: crate::media::probe::ScaleMode,
    allow_upscale: bool,
) -> u8 {
    match rate_control {
        VideoRateControl::Basic(tier) => {
            basic_video_effective_crf_with_upscale(codec, tier, info, scale, allow_upscale)
        }
        VideoRateControl::Adaptive(effort) => {
            adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, allow_upscale)
        }
        VideoRateControl::ConstantQuality(n) => n.clamp(18, 32),
        VideoRateControl::VbrKbps(_) => 24,
    }
}

fn vp9_ref_quality(
    codec: VideoCodec,
    rate_control: VideoRateControl,
    info: &MediaInfo,
    scale: crate::media::probe::ScaleMode,
    allow_upscale: bool,
) -> u8 {
    match rate_control {
        VideoRateControl::Basic(tier) => {
            basic_video_effective_crf_with_upscale(codec, tier, info, scale, allow_upscale)
        }
        VideoRateControl::Adaptive(effort) => {
            adaptive_video_effective_crf_with_upscale(codec, effort, info, scale, allow_upscale)
        }
        VideoRateControl::ConstantQuality(n) => n.clamp(30, 42),
        VideoRateControl::VbrKbps(_) => 36,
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
        Some(n) if n <= 5 => "slower",
        Some(6) => "slow",
        Some(7) | None => "medium",
        Some(8) => "fast",
        Some(_) => "veryfast",
    }
}

fn nvenc_preset(preset: Option<u8>) -> &'static str {
    match preset {
        Some(n) if n <= 5 => "p7",
        Some(6) => "p6",
        Some(7) | None => "p5",
        Some(8) => "p4",
        Some(_) => "p3",
    }
}

fn amf_preset(preset: Option<u8>) -> &'static str {
    match preset {
        Some(n) if n <= 5 => "high_quality",
        Some(6) => "quality",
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
    build_video_ffmpeg_args_with_pass_and_upscale(
        info,
        output_path,
        video_opts,
        audio_opts,
        prefer_10bit_gpu,
        TwoPassMode::None,
        None,
        false,
    )
}

pub fn build_video_ffmpeg_args_with_upscale(
    info: &MediaInfo,
    output_path: &str,
    video_opts: &VideoOptions,
    audio_opts: &AudioOptions,
    prefer_10bit_gpu: bool,
    allow_upscale: bool,
) -> Vec<String> {
    build_video_ffmpeg_args_with_pass_and_upscale(
        info,
        output_path,
        video_opts,
        audio_opts,
        prefer_10bit_gpu,
        TwoPassMode::None,
        None,
        allow_upscale,
    )
}

/// Same as `build_video_ffmpeg_args`, with explicit 2-pass VBR control (`Pass1` / `Pass2`).
pub fn build_video_ffmpeg_args_with_pass(
    info: &MediaInfo,
    output_path: &str,
    video_opts: &VideoOptions,
    audio_opts: &AudioOptions,
    prefer_10bit_gpu: bool,
    two_pass: TwoPassMode,
    passlog_prefix: Option<&str>,
) -> Vec<String> {
    build_video_ffmpeg_args_with_pass_and_upscale(
        info,
        output_path,
        video_opts,
        audio_opts,
        prefer_10bit_gpu,
        two_pass,
        passlog_prefix,
        false,
    )
}

pub fn build_video_ffmpeg_args_with_pass_and_upscale(
    info: &MediaInfo,
    output_path: &str,
    video_opts: &VideoOptions,
    audio_opts: &AudioOptions,
    prefer_10bit_gpu: bool,
    two_pass: TwoPassMode,
    passlog_prefix: Option<&str>,
    allow_upscale: bool,
) -> Vec<String> {
    let (container, _) = resolve_video_output_container_for_codec(info, video_opts.codec, video_opts.output_container);
    let mut args = vec![
        "-hide_banner".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
    ];
    if matches!(video_opts.codec, VideoCodec::Av1Vaapi | VideoCodec::Vp9Vaapi) {
        args.extend(super::gpu::vaapi_device_args(None));
    }
    args.extend([
        "-i".to_string(),
        info.path.clone(),
        "-map".to_string(),
        "0:V?".to_string(),
    ]);
    if two_pass == TwoPassMode::Pass1 {
        args.extend(["-an".to_string(), "-sn".to_string(), "-dn".to_string()]);
    } else {
        args.extend(["-map".to_string(), "0:a?".to_string()]);
        if container == OutputContainer::Mkv {
            args.extend(["-map", "0:s?", "-map", "0:t?", "-c:t", "copy"].map(String::from));
            // Attachment filename and MIME type are required even when user tags are stripped.
            if video_opts.strip_metadata {
                for (ordinal, track) in info.streams.iter().filter(|s| s.codec_type == "attachment").enumerate() {
                    let name = track.attachment_name.as_deref().and_then(|s|s.rsplit(['/', '\\']).next()).filter(|s|!s.is_empty()).unwrap_or("attachment");
                    let mime = track.attachment_mime.as_deref().unwrap_or("application/octet-stream");
                    args.extend([format!("-metadata:s:t:{ordinal}"), format!("filename={name}"),
                                 format!("-metadata:s:t:{ordinal}"), format!("mimetype={mime}")]);
                }
            }
        } else {
            for track in info.streams.iter().filter(|s| s.codec_type == "subtitle" && !super::probe::is_bitmap_subtitle(s)) {
                args.extend(["-map".into(), format!("0:{}", track.index)]);
            }
        }
    }

    // Metadata & chapters (Spec 4.2: chapters always preserved)
    if two_pass != TwoPassMode::Pass1 {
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
        append_metadata_overrides(&mut args, &video_opts.metadata_overrides);
    }

    // Spec 4.3 Rule 1: Single -vf chain in order [deinterlace] -> [scale] -> [denoise]
    let mut vf_chain: Vec<String> = Vec::new();
    if let Some(v) = info.primary_video_stream() {
        if is_interlaced(v.field_order.as_deref()) {
            vf_chain.push("bwdif=mode=send_frame:parity=auto:deint=interlaced".to_string());
        }
        if let (Some(w), Some(h)) = (v.width, v.height) {
            if let Some((tw, th)) = scale_target_with_upscale(w, h, video_opts.scale, allow_upscale)
            {
                vf_chain.push(format!("scale={tw}:{th}:flags=lanczos"));
            } else if w % 2 != 0 || h % 2 != 0 {
                vf_chain.push("scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos".to_string());
            }
        }
    }
    if let Some(max_fps) = video_opts.max_fps {
        if max_fps > 0 {
            let should_limit = info
                .primary_video_stream()
                .and_then(|v| v.fps)
                .map(|src| src > (max_fps as f64) + 0.5)
                .unwrap_or(true);
            if should_limit {
                vf_chain.push(format!("fps={max_fps}"));
            }
        }
    }
    if video_opts.denoise_enabled {
        vf_chain.push("hqdn3d=1.5:1.5:3:3".to_string());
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
    let amf_codec = matches!(
        video_opts.codec,
        VideoCodec::Av1Amf | VideoCodec::HevcAmf | VideoCodec::H264Amf
    );
    let is_h264_gpu = matches!(
        video_opts.codec,
        VideoCodec::H264Nvenc | VideoCodec::H264Qsv | VideoCodec::H264Amf
    );
    let is_vaapi_vp9 = video_opts.codec == VideoCodec::Vp9Vaapi;
    let gpu_pix_fmt = if !is_h264_gpu && !is_vaapi_vp9 && prefer_10bit_gpu && source_is_10bit && !amf_codec {
        "p010le"
    } else {
        "nv12"
    };

    if matches!(video_opts.codec, VideoCodec::Av1Vaapi | VideoCodec::Vp9Vaapi) {
        vf_chain.extend([format!("format={gpu_pix_fmt}"), "hwupload".to_string()]);
    }
    if !vf_chain.is_empty() {
        args.push("-vf".to_string());
        args.push(vf_chain.join(","));
    }

    args.extend(["-fps_mode".into(), "vfr".into()]);

    match video_opts.codec {
        VideoCodec::Av1Cpu => {
            let default_preset =
                svt_av1_default_preset_for_output(info, video_opts.scale, allow_upscale);
            let preset = video_opts
                .preset
                .unwrap_or(default_preset)
                .clamp(SVT_AV1_MIN_PRESET, 9);
            args.extend([
                "-c:v".to_string(),
                "libsvtav1".to_string(),
                "-preset".to_string(),
                preset.to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::Basic(tier) => {
                    let crf = basic_video_effective_crf_with_upscale(
                        video_opts.codec,
                        tier,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend(["-crf".to_string(), crf.to_string()]);
                }
                VideoRateControl::Adaptive(effort) => {
                    let crf = adaptive_video_effective_crf_with_upscale(
                        video_opts.codec,
                        effort,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend(["-crf".to_string(), crf.to_string()]);
                }
                VideoRateControl::ConstantQuality(n) => {
                    args.extend(["-crf".to_string(), n.clamp(28, 48).to_string()]);
                }
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
            }
            let is_vbr = matches!(video_opts.rate_control, VideoRateControl::VbrKbps(_));
            let mut svt_params = if is_vbr { "tune=0" } else { "tune=2" }.to_string();
            if let Some(stream) = info.primary_video_stream().filter(|s| {
                s.nominal_fps.is_some_and(|nominal| nominal > 240.0 ||
                    s.fps.is_some_and(|actual| (nominal - actual).abs() > actual * 0.10))
            }) {
                let fps = video_opts.max_fps.map(f64::from).unwrap_or_else(||stream.fps.unwrap_or(30.0));
                if fps > 0.0 && fps <= 240.0 {
                    // SVT validates the sequence's nominal rate, independent of its real packet timestamps.
                    svt_params.push_str(&format!(":fps-num={}:fps-denom=1000", (fps*1000.0).round() as u32));
                }
            }
            args.extend([
                "-pix_fmt".to_string(),
                "yuv420p10le".to_string(),
                "-svtav1-params".to_string(),
                svt_params,
            ]);
            if two_pass != TwoPassMode::None {
                let pass_num = if two_pass == TwoPassMode::Pass1 { "1" } else { "2" };
                args.extend(["-pass".to_string(), pass_num.to_string()]);
                if let Some(prefix) = passlog_prefix {
                    args.extend(["-passlogfile".to_string(), prefix.to_string()]);
                }
            }
            if !is_vbr {
                if let Some(rk) = ref_kbps {
                    let maxrate = ((rk as f64) * 1.6).round().clamp(1.0, 100_000.0) as u32;
                    let bufsize = ((rk as f64) * 3.0).round().max(1.0) as u32;
                    args.extend([
                        "-maxrate".to_string(),
                        format!("{maxrate}k"),
                        "-bufsize".to_string(),
                        format!("{bufsize}k"),
                    ]);
                }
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
                    let crf = basic_video_effective_crf_with_upscale(
                        video_opts.codec,
                        tier,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                VideoRateControl::Adaptive(effort) => {
                    let crf = adaptive_video_effective_crf_with_upscale(
                        video_opts.codec,
                        effort,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
            if two_pass != TwoPassMode::None {
                let pass_num = if two_pass == TwoPassMode::Pass1 { "1" } else { "2" };
                args.extend(["-pass".to_string(), pass_num.to_string()]);
                if let Some(prefix) = passlog_prefix {
                    args.extend(["-passlogfile".to_string(), prefix.to_string()]);
                }
            }
        }
        VideoCodec::Vp9Qsv => {
            args.extend([
                "-c:v".to_string(),
                "vp9_qsv".to_string(),
                "-preset".to_string(),
                qsv_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let gq = vp9_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend(["-global_quality:v".to_string(), gq.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), "nv12".to_string()]);
            if matches!(video_opts.rate_control, VideoRateControl::VbrKbps(_)) {
                push_vbv_cap(&mut args, ref_kbps);
            }
        }
        VideoCodec::Vp9Vaapi => {
            args.extend(["-c:v".into(), "vp9_vaapi".into()]);
            if let VideoRateControl::VbrKbps(kbps) = video_opts.rate_control {
                args.extend(["-b:v".into(), format!("{}k", kbps.max(1))]);
                push_vbv_cap(&mut args, ref_kbps);
            } else {
                let qp = vp9_ref_quality(
                    video_opts.codec,
                    video_opts.rate_control,
                    info,
                    video_opts.scale,
                    allow_upscale,
                );
                args.extend([
                    "-rc_mode".into(),
                    "CQP".into(),
                    "-global_quality".into(),
                    qp.to_string(),
                ]);
            }
        }
        VideoCodec::Av1Vaapi => {
            args.extend(["-c:v".into(), "av1_vaapi".into()]);
            if let VideoRateControl::VbrKbps(kbps) = video_opts.rate_control {
                args.extend(["-b:v".into(), format!("{}k", kbps.max(1))]);
                push_vbv_cap(&mut args, ref_kbps);
            } else {
                let qp = gpu_ref_quality(
                    video_opts.codec, video_opts.rate_control, info, video_opts.scale, allow_upscale,
                ) as u32 * 4;
                args.extend(["-rc_mode".into(), "CQP".into(), "-global_quality".into(), qp.to_string()]);
            }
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
                    if video_opts.multipass {
                        args.extend(["-multipass".to_string(), "fullres".to_string()]);
                    }
                    args.extend([
                        "-b:v".to_string(),
                        format!("{}k", kbps.max(1)),
                    ]);
                }
                _ => {
                    let cq = gpu_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                    let gq = gpu_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                    let n = gpu_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    ) as u32;
                    let qp = (n * 4).min(255);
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
        VideoCodec::HevcCpu => {
            let preset_str = match video_opts.rate_control {
                VideoRateControl::Basic(_) => "medium",
                _ => match video_opts.preset.unwrap_or(7) {
                    n if n <= 5 => "slower",
                    6 => "slow",
                    7 => "medium",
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
                    if two_pass != TwoPassMode::None {
                        let pass_num = if two_pass == TwoPassMode::Pass1 { "1" } else { "2" };
                        if let Some(prefix) = passlog_prefix {
                            // Escape Windows paths so ':' in drive letters does not split x265-params pairs.
                            let escaped_stats = format!("{prefix}.stats")
                                .replace('\\', "/")
                                .replace(':', "\\:");
                            args.extend([
                                "-x265-params".to_string(),
                                format!("pass={pass_num}:stats={escaped_stats}"),
                            ]);
                        } else {
                            args.extend(["-pass".to_string(), pass_num.to_string()]);
                        }
                    }
                }
                _ => {
                    let crf = hevc_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                    let gq = hevc_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                    if video_opts.multipass {
                        args.extend(["-multipass".to_string(), "fullres".to_string()]);
                    }
                    args.extend([
                        "-b:v".to_string(),
                        format!("{}k", kbps.max(1)),
                    ]);
                }
                _ => {
                    let cq = hevc_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
                    let qp = hevc_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
        VideoCodec::H264Cpu => {
            let preset_str = match video_opts.rate_control {
                VideoRateControl::Basic(_) => "medium",
                _ => match video_opts.preset.unwrap_or(7) {
                    n if n <= 5 => "slower",
                    6 => "slow",
                    7 => "medium",
                    8 => "fast",
                    _ => "faster",
                },
            };
            args.extend([
                "-c:v".to_string(),
                "libx264".to_string(),
                "-preset".to_string(),
                preset_str.to_string(),
                "-profile:v".to_string(),
                "high".to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                    if two_pass != TwoPassMode::None {
                        let pass_num = if two_pass == TwoPassMode::Pass1 { "1" } else { "2" };
                        args.extend(["-pass".to_string(), pass_num.to_string()]);
                        if let Some(prefix) = passlog_prefix {
                            args.extend(["-passlogfile".to_string(), prefix.to_string()]);
                        }
                    }
                }
                _ => {
                    let crf = h264_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend(["-crf".to_string(), crf.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), "yuv420p".to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
        VideoCodec::H264Qsv => {
            args.extend([
                "-c:v".to_string(),
                "h264_qsv".to_string(),
                "-preset".to_string(),
                qsv_preset(video_opts.preset).to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let gq = h264_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend(["-global_quality:v".to_string(), gq.to_string()]);
                }
            }
            args.extend(["-pix_fmt".to_string(), "nv12".to_string()]);
            if matches!(video_opts.rate_control, VideoRateControl::VbrKbps(_)) {
                push_vbv_cap(&mut args, ref_kbps);
            }
        }
        VideoCodec::H264Nvenc => {
            args.extend([
                "-c:v".to_string(),
                "h264_nvenc".to_string(),
                "-preset".to_string(),
                nvenc_preset(video_opts.preset).to_string(),
                "-tune".to_string(),
                "hq".to_string(),
                "-rc".to_string(),
                "vbr".to_string(),
            ]);
            match video_opts.rate_control {
                VideoRateControl::VbrKbps(kbps) => {
                    if video_opts.multipass {
                        args.extend(["-multipass".to_string(), "fullres".to_string()]);
                    }
                    args.extend(["-b:v".to_string(), format!("{}k", kbps.max(1))]);
                }
                _ => {
                    let cq = h264_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
                    args.extend([
                        "-cq".to_string(),
                        cq.to_string(),
                        "-b:v".to_string(),
                        "0".to_string(),
                    ]);
                }
            }
            args.extend(["-pix_fmt".to_string(), "nv12".to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
        VideoCodec::H264Amf => {
            args.extend([
                "-c:v".to_string(),
                "h264_amf".to_string(),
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
                    let qp = h264_ref_quality(
                        video_opts.codec,
                        video_opts.rate_control,
                        info,
                        video_opts.scale,
                        allow_upscale,
                    );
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
            args.extend(["-pix_fmt".to_string(), "nv12".to_string()]);
            push_vbv_cap(&mut args, ref_kbps);
        }
    }

    if two_pass == TwoPassMode::Pass1 {
        args.extend([
            "-progress".to_string(),
            "pipe:1".to_string(),
            "-nostats".to_string(),
            "-f".to_string(),
            "null".to_string(),
            if cfg!(windows) {
                "NUL".to_string()
            } else {
                "/dev/null".to_string()
            },
        ]);
        return args;
    }

    // Audio tracks inside video (Spec 4.3 Rule 7 + 4.4 + VideoAudioCodec overrides)
    let audio_streams: Vec<_> = info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("audio"))
        .collect();

    if audio_streams.len() == 1 {
        let s = audio_streams[0];
        let (eff_acodec, kbps) =
            effective_video_audio_spec(video_opts, audio_opts, container, s.channels.unwrap_or(2));
        match eff_acodec {
            VideoAudioCodec::Copy => {
                args.extend(["-c:a".to_string(), "copy".to_string()]);
            }
            VideoAudioCodec::Opus => {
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
            VideoAudioCodec::Aac => {
                args.extend([
                    "-c:a".to_string(),
                    "aac".to_string(),
                    "-b:a".to_string(),
                    format!("{kbps}k"),
                ]);
            }
            VideoAudioCodec::Mp3 => {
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
            let (eff_acodec, kbps) =
                effective_video_audio_spec(video_opts, audio_opts, container, s.channels.unwrap_or(2));
            match eff_acodec {
                VideoAudioCodec::Copy => {
                    args.extend([format!("-c:a:{idx}"), "copy".to_string()]);
                }
                VideoAudioCodec::Opus => {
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
                VideoAudioCodec::Aac => {
                    args.extend([
                        format!("-c:a:{idx}"),
                        "aac".to_string(),
                        format!("-b:a:{idx}"),
                        format!("{kbps}k"),
                    ]);
                }
                VideoAudioCodec::Mp3 => {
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
        OutputContainer::Webm => {
            if has_subs {
                args.extend(["-c:s".to_string(), "webvtt".to_string()]);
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
    let kbps = audio_effective_kbps(audio_opts, if audio_opts.mono { 1 } else { channels });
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
            if !audio_opts.mono && is_51_side(layout) {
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
            args.extend(["-map".to_string(), "0:a:0".to_string()]);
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

    if audio_opts.mono {
        args.extend(["-ac".to_string(), "1".to_string()]);
    }

    append_metadata_overrides(&mut args, &audio_opts.metadata_overrides);

    args.extend([
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-nostats".to_string(),
        output_path.to_string(),
    ]);

    args
}

/// Builds the sidecar command (`avifenc`, `cwebp`, or `ffmpeg`) for image compression.
pub fn build_image_args(
    input_path: &str,
    output_path: &str,
    image_opts: &ImageOptions,
) -> ImageCommandSpec {
    build_image_args_with_scale(input_path, output_path, image_opts, None)
}

/// Builds the sidecar command (`avifenc`, `cwebp`, or `ffmpeg`) for image compression with optional target dimensions.
pub fn static_image_denoise_filter(denoise: ImageDenoiseLevel) -> Option<&'static str> {
    match denoise {
        ImageDenoiseLevel::Off => None,
        ImageDenoiseLevel::Light => Some("bilateral=sigmaS=1.8:sigmaR=0.04:planes=7"),
        ImageDenoiseLevel::Moderate => Some("bilateral=sigmaS=3.2:sigmaR=0.07:planes=7"),
    }
}

pub fn animated_image_denoise_filter(denoise: ImageDenoiseLevel) -> Option<&'static str> {
    match denoise {
        ImageDenoiseLevel::Off => None,
        ImageDenoiseLevel::Light => Some("hqdn3d=1.2:1.0:2.0:1.5"),
        ImageDenoiseLevel::Moderate => Some("hqdn3d=2.5:2.0:4.0:3.0"),
    }
}

fn png_filter(dims: Option<(u32, u32)>, color_bits: Option<u8>) -> Option<String> {
    let mut filters = Vec::new();
    if let Some((width, height)) = dims {
        filters.push(format!("scale={width}:{height}:flags=lanczos"));
    }
    if let Some(bits) = color_bits {
        let steps = (1u16 << bits.clamp(2, 7)) - 1;
        let channel = format!("'floor(val*{steps}/maxval+0.5)*maxval/{steps}'");
        filters.push(format!("lutrgb=r={channel}:g={channel}:b={channel}"));
    }
    (!filters.is_empty()).then(|| filters.join(","))
}

pub fn build_image_args_with_scale(
    input_path: &str,
    output_path: &str,
    image_opts: &ImageOptions,
    scale_dims: Option<(u32, u32)>,
) -> ImageCommandSpec {
    match image_opts.codec {
        ImageCodec::Avif => {
            let mut args = if image_opts.avif_lossless {
                vec!["-l".to_string(), "--cicp".to_string(), "1/13/0".to_string()]
            } else {
                let q = match image_opts.quality {
                    Some(val) => val.clamp(40, 99).to_string(),
                    None => match image_opts.tier {
                        QualityTier::Low => "86".to_string(),
                        QualityTier::Medium => "78".to_string(),
                        QualityTier::High => "68".to_string(),
                    },
                };
                vec!["-q".to_string(), q]
            };
            let speed = image_opts.speed.unwrap_or(6).clamp(3, 8).to_string();
            args.extend([
                "-s".to_string(),
                speed,
                "--jobs".to_string(),
                "all".to_string(),
            ]);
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
            let is_lossless = image_opts.avif_lossless
                || image_opts.quality.is_some_and(|val| val >= 100);
            let q = if is_lossless {
                "100".to_string()
            } else {
                match image_opts.quality {
                    Some(val) => val.clamp(1, 99).to_string(),
                    None => match image_opts.tier {
                        QualityTier::Low => "90".to_string(),
                        QualityTier::Medium => "82".to_string(),
                        QualityTier::High => "74".to_string(),
                    },
                }
            };
            let metadata_flag = if image_opts.strip_metadata {
                "icc"
            } else {
                "all"
            };
            let method = image_opts.speed.unwrap_or(6).clamp(2, 6).to_string();
            let mut args = Vec::new();
            if is_lossless {
                args.extend(["-lossless".to_string(), "-exact".to_string()]);
            }
            args.extend([
                "-q".to_string(),
                q,
                "-m".to_string(),
                method,
                "-mt".to_string(),
                "-metadata".to_string(),
                metadata_flag.to_string(),
            ]);
            if let Some((sw, sh)) = scale_dims {
                args.extend(["-resize".to_string(), sw.to_string(), sh.to_string()]);
            }
            args.extend([
                input_path.to_string(),
                "-o".to_string(),
                output_path.to_string(),
            ]);
            ImageCommandSpec {
                sidecar: "cwebp",
                args,
            }
        }
        ImageCodec::Jpeg => {
            let qv = match image_opts.quality {
                Some(val) => {
                    let q_clamped = val.clamp(40, 95) as f64;
                    let mapped = (2.0 + (95.0 - q_clamped) * (13.0 / 55.0))
                        .round()
                        .clamp(2.0, 15.0) as u8;
                    mapped.to_string()
                }
                None => match image_opts.tier {
                    QualityTier::Low => "3".to_string(),
                    QualityTier::Medium => "5".to_string(),
                    QualityTier::High => "8".to_string(),
                },
            };
            let mut args = vec![
                "-hide_banner".to_string(),
                "-nostdin".to_string(),
                "-y".to_string(),
                "-i".to_string(),
                input_path.to_string(),
            ];
            if image_opts.strip_metadata {
                args.extend(["-map_metadata".to_string(), "-1".to_string()]);
            } else {
                args.extend(["-map_metadata".to_string(), "0".to_string()]);
            }
            append_metadata_overrides(&mut args, &image_opts.metadata_overrides);
            let mut jpeg_filters = Vec::new();
            if let Some((sw, sh)) = scale_dims {
                jpeg_filters.push(format!("scale={sw}:{sh}:flags=lanczos"));
            }
            if let Some(dn) = static_image_denoise_filter(image_opts.denoise) {
                jpeg_filters.push(dn.to_string());
            }
            if !jpeg_filters.is_empty() {
                args.extend(["-vf".to_string(), jpeg_filters.join(",")]);
            }
            args.extend([
                "-frames:v".to_string(),
                "1".to_string(),
                "-c:v".to_string(),
                "mjpeg".to_string(),
                "-q:v".to_string(),
                qv,
                "-pix_fmt".to_string(),
                "yuvj420p".to_string(),
                output_path.to_string(),
            ]);
            ImageCommandSpec {
                sidecar: "ffmpeg",
                args,
            }
        }
        ImageCodec::Png => {
            let level = match image_opts.quality {
                Some(val) => val.clamp(1, 9).to_string(),
                None => match image_opts.tier {
                    QualityTier::Low => "6".to_string(),
                    QualityTier::Medium => "8".to_string(),
                    QualityTier::High => "9".to_string(),
                },
            };
            let mut args = vec![
                "-hide_banner".to_string(),
                "-nostdin".to_string(),
                "-y".to_string(),
                "-i".to_string(),
                input_path.to_string(),
            ];
            if image_opts.strip_metadata {
                args.extend(["-map_metadata".to_string(), "-1".to_string()]);
            } else {
                args.extend(["-map_metadata".to_string(), "0".to_string()]);
            }
            append_metadata_overrides(&mut args, &image_opts.metadata_overrides);
            if let Some(filter) = png_filter(scale_dims, image_opts.png_color_bits) {
                args.extend(["-vf".to_string(), filter]);
            }
            args.extend([
                "-frames:v".to_string(),
                "1".to_string(),
                "-c:v".to_string(),
                "png".to_string(),
                "-compression_level".to_string(),
                level,
                "-pred".to_string(),
                "mixed".to_string(),
                output_path.to_string(),
            ]);
            ImageCommandSpec {
                sidecar: "ffmpeg",
                args,
            }
        }
    }
}

pub(super) fn avif_alpha_ordinal(info: &MediaInfo, ordinal: usize) -> Option<usize> {
    info.streams.iter().filter(|s| s.codec_type == "video" && !s.attached_pic)
        .enumerate().find(|(i, s)| *i != ordinal && s.nb_frames.unwrap_or(0) > 1
            && s.pix_fmt.as_deref().is_some_and(|p| p.starts_with("gray")))
        .map(|(i, _)| i)
}

/// The primary item of an AVIF sequence can be a one-frame preview.
pub fn animated_avif_command(info: &MediaInfo, ordinal: usize, output: &str, opts: &ImageOptions,
                            dims: Option<(u32,u32)>, plays: Option<u32>) -> ImageCommandSpec {
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-y"].map(String::from).to_vec();
    // Decode one full cycle. The destination stores playback count in its header.
    args.extend(["-ignore_editlist", "1"].map(String::from));
    args.extend(["-i", &info.path].map(String::from));
    let alpha = avif_alpha_ordinal(info, ordinal);
    let color_bits = if opts.codec == ImageCodec::Png { opts.png_color_bits } else { None };
    let scale = png_filter(dims, color_bits);
    let denoise = if opts.avif_lossless || opts.codec == ImageCodec::Png {
        None
    } else {
        animated_image_denoise_filter(opts.denoise)
    };
    let mut color_filters = Vec::new();
    if let Some(s) = &scale {
        color_filters.push(s.clone());
    }
    if let Some(dn) = denoise {
        color_filters.push(dn.to_string());
    }
    let color_filter = (!color_filters.is_empty()).then(|| color_filters.join(","));

    if let Some(mask) = alpha.filter(|_| opts.codec != ImageCodec::Avif) {
        let filter = if let Some(dn) = denoise {
            let mut merged = format!("[0:v:{ordinal}]{dn}[dn];[dn][0:v:{mask}]alphamerge");
            if let Some(s) = &scale {
                merged.push(',');
                merged.push_str(s);
            }
            merged
        } else {
            let mut merged = format!("[0:v:{ordinal}][0:v:{mask}]alphamerge");
            if let Some(s) = &scale {
                merged.push(',');
                merged.push_str(s);
            }
            merged
        };
        args.extend(["-filter_complex".into(), format!("{filter}[out]"), "-map".into(), "[out]".into()]);
    } else {
        args.extend(["-map".into(), format!("0:v:{ordinal}")]);
        if let Some(mask) = alpha {
            args.extend(["-map".into(), format!("0:v:{mask}")]);
            if let Some(cf) = &color_filter {
                args.extend(["-filter:v:0".into(), cf.clone()]);
            }
            if let Some(s) = &scale {
                args.extend(["-filter:v:1".into(), s.clone()]);
            }
        } else if let Some(cf) = &color_filter {
            args.extend(["-filter:v".into(), cf.clone()]);
        }
    }
    args.extend(["-fps_mode".into(),"passthrough".into(),"-map_metadata".into(),
        if opts.strip_metadata {"-1".into()} else {"0".into()}]);
    let q = opts.quality.unwrap_or(match opts.tier {QualityTier::Low=>86,QualityTier::Medium=>78,QualityTier::High=>68});
    match opts.codec {
        ImageCodec::Avif => {
            let crf=if opts.avif_lossless {0} else {63u32.saturating_sub(u32::from(q)*63/100)};
            let speed = opts.speed.unwrap_or(6).clamp(3, 8).to_string();
            args.extend(["-c:v","libaom-av1","-cpu-used",&speed,"-b:v","0","-crf"].map(String::from));
            args.push(crf.to_string());
            if opts.avif_lossless {args.extend(["-aom-params".into(),"lossless=1".into()]);}
            if let Some(plays) = plays {
                args.extend(["-loop".into(), plays.to_string()]);
            }
            args.extend(["-f".into(),"avif".into()]);
        }
        ImageCodec::Webp => {
            let is_lossless =
                opts.avif_lossless || opts.quality.is_some_and(|val| val >= 100);
            let method = opts.speed.unwrap_or(6).clamp(2, 6).to_string();
            args.extend([
                // Encode each frame independently so the muxer cannot merge adjacent frames.
                "-c:v".into(), "libwebp".into(),
                "-enc_time_base".into(), "1:1000".into(),
                "-compression_level".into(), method,
                "-quality".into(), if is_lossless { "100".into() } else { q.to_string() },
                "-loop".into(), "0".into(),
            ]);
            if is_lossless {
                args.extend(["-lossless".into(), "1".into()]);
            }
        }
        ImageCodec::Png => {args.extend(["-c:v","apng","-enc_time_base","1:1000","-plays","0","-f","apng"].map(String::from));}
        ImageCodec::Jpeg => unreachable!("Single-frame JPEG cannot represent an animation"),
    }
    args.push(output.into());
    ImageCommandSpec {sidecar:"ffmpeg",args}
}

pub fn needs_intermediate_png_for_image(input_path: &str, codec: ImageCodec) -> bool {
    let ext = Path::new(input_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match codec {
        ImageCodec::Avif => matches!(
            ext.as_str(),
            "webp" | "bmp" | "tif" | "tiff" | "avif" | "heic" | "heif"
        ),
        ImageCodec::Webp => matches!(
            ext.as_str(),
            "bmp" | "tif" | "tiff" | "avif" | "heic" | "heif"
        ),
        ImageCodec::Jpeg | ImageCodec::Png => matches!(ext.as_str(), "avif" | "heic" | "heif"),
    }
}

/// Builds FFmpeg arguments to decode a static image (including AVIF/HEIF with auxiliary gray alpha track)
/// into a lossless intermediate PNG, preserving transparency and optional Lanczos scaling / denoise.
pub fn build_static_image_decode_png_args(
    info: &MediaInfo,
    output_png: &str,
    scale_dims: Option<(u32, u32)>,
) -> Vec<String> {
    build_static_image_decode_png_args_with_denoise(
        info,
        output_png,
        scale_dims,
        ImageDenoiseLevel::Off,
    )
}

pub fn build_static_image_decode_png_args_with_denoise(
    info: &MediaInfo,
    output_png: &str,
    scale_dims: Option<(u32, u32)>,
    denoise: ImageDenoiseLevel,
) -> Vec<String> {
    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        info.path.clone(),
    ];
    let dn_filter = static_image_denoise_filter(denoise);

    if let Some(grid) = &info.tile_grid {
        if !grid.tile_streams.is_empty() {
            if let Some((tw, th)) = info
                .streams
                .iter()
                .find(|s| s.index == grid.tile_streams[0])
                .and_then(|s| Some((s.width?, s.height?)))
            {
                if tw > 0 && th > 0 && grid.coded_width % tw == 0 && grid.coded_height % th == 0 {
                    let cols = grid.coded_width / tw;
                    let rows = grid.coded_height / th;
                    if (cols * rows) as usize == grid.tile_streams.len() {
                        let inputs: String = grid
                            .tile_streams
                            .iter()
                            .map(|idx| format!("[0:{idx}]"))
                            .collect();
                        let mut filter = format!(
                            "{inputs}concat=n={}:v=1:a=0,tile={cols}x{rows},crop={}:{}:0:0",
                            grid.tile_streams.len(),
                            grid.width,
                            grid.height
                        );
                        if let Some((sw, sh)) = scale_dims {
                            filter.push_str(&format!(",scale={sw}:{sh}:flags=lanczos"));
                        }
                        if let Some(dn) = dn_filter {
                            filter.push(',');
                            filter.push_str(dn);
                        }
                        args.extend([
                            "-filter_complex".to_string(),
                            format!("{filter}[out]"),
                            "-map".to_string(),
                            "[out]".to_string(),
                            "-frames:v".to_string(),
                            "1".to_string(),
                            "-update".to_string(),
                            "1".to_string(),
                            output_png.to_string(),
                        ]);
                        return args;
                    }
                }
            }
        }
    }

    let is_avif_or_heif = Path::new(&info.path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "avif" | "heic" | "heif"));

    if is_avif_or_heif {
        let videos: Vec<_> = info
            .streams
            .iter()
            .filter(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
            .collect();
        let primary_ord = videos
            .iter()
            .enumerate()
            .max_by_key(|(_, s)| {
                let area = u64::from(s.width.unwrap_or(0)) * u64::from(s.height.unwrap_or(0));
                let not_gray = !s.pix_fmt.as_deref().is_some_and(|p| p.starts_with("gray"));
                (not_gray, area)
            })
            .map(|(idx, _)| idx)
            .unwrap_or(0);
        let alpha_ord = videos.get(primary_ord).and_then(|primary| {
            videos
                .iter()
                .enumerate()
                .find(|(idx, s)| {
                    *idx != primary_ord
                        && s.pix_fmt.as_deref().is_some_and(|p| p.starts_with("gray"))
                        && primary.width.is_some()
                        && s.width == primary.width
                        && primary.height.is_some()
                        && s.height == primary.height
                })
                .map(|(idx, _)| idx)
        });

        if let Some(alpha) = alpha_ord {
            let mut filter = format!("[0:v:{primary_ord}][0:v:{alpha}]alphamerge");
            if let Some((sw, sh)) = scale_dims {
                filter.push_str(&format!(",scale={sw}:{sh}:flags=lanczos"));
            }
            if let Some(dn) = dn_filter {
                filter.push(',');
                filter.push_str(dn);
            }
            args.extend([
                "-filter_complex".to_string(),
                format!("{filter}[out]"),
                "-map".to_string(),
                "[out]".to_string(),
            ]);
            args.extend(["-frames:v".to_string(), "1".to_string(), "-update".to_string(), "1".to_string(), output_png.to_string()]);
            return args;
        }
    }

    let mut vf_parts = Vec::new();
    if let Some((sw, sh)) = scale_dims {
        vf_parts.push(format!("scale={sw}:{sh}:flags=lanczos"));
    }
    if let Some(dn) = dn_filter {
        vf_parts.push(dn.to_string());
    }
    if !vf_parts.is_empty() {
        args.extend(["-vf".to_string(), vf_parts.join(",")]);
    }
    args.extend([
        "-frames:v".to_string(),
        "1".to_string(),
        "-update".to_string(),
        "1".to_string(),
        output_png.to_string(),
    ]);
    args
}

/// Reassembles an animated WebP file by replacing each `ANMF` frame's bitstream with the
/// re-encoded single-frame WebP files in `reencoded_frames`.
pub fn repack_animated_webp_chunks(
    orig_path: &Path,
    reencoded_frames: &[std::path::PathBuf],
    delays: &[u32],
    output_path: &Path,
    (width, height): (u32, u32),
    strip_metadata: bool,
) -> bool {
    let Ok(bytes) = std::fs::read(orig_path) else {
        return false;
    };
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return false;
    }
    let mut body = Vec::with_capacity(bytes.len() / 2);
    let mut pos = 12usize;
    let mut wrote_frames = false;
    if reencoded_frames.is_empty() || reencoded_frames.len() != delays.len() {
        return false;
    }

    while pos + 8 <= bytes.len() {
        let fourcc = &bytes[pos..pos + 4];
        let sz = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        let payload = pos + 8;
        if payload + sz > bytes.len() {
            break;
        }
        if pos + 8 + sz + sz % 2 > bytes.len() { return false; }
        if fourcc == b"VP8X" && sz == 10 {
            let mut header = bytes[pos..payload + sz].to_vec();
            if strip_metadata { header[8] &= !0x0c; }
            header[12..15].copy_from_slice(&(width - 1).to_le_bytes()[..3]);
            header[15..18].copy_from_slice(&(height - 1).to_le_bytes()[..3]);
            body.extend(header);
        } else if fourcc == b"ANIM" || fourcc == b"ICCP" || (!strip_metadata && matches!(fourcc, b"EXIF" | b"XMP ")) {
            let chunk_total = 8 + sz + (sz % 2);
            body.extend_from_slice(&bytes[pos..pos + chunk_total]);
        } else if fourcc == b"ANMF" && sz > 16 && !wrote_frames {
            for (frame, delay) in reencoded_frames.iter().zip(delays) {
                if !append_webp_frame(&mut body, frame, width, height, &delay.to_le_bytes()[..3]) {
                    return false;
                }
            }
            wrote_frames = true;
        }
        pos = payload + sz + (sz % 2);
    }

    wrote_frames && write_webp_animation(output_path, &body).is_ok()
}

fn write_webp_animation(path: &Path, body: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let size = u32::try_from(body.len() + 4)
        .map_err(|_| std::io::Error::other("WebP excede o limite de 4 GiB"))?;
    let mut out = std::io::BufWriter::new(std::fs::File::create(path)?);
    out.write_all(b"RIFF")?;
    out.write_all(&size.to_le_bytes())?;
    out.write_all(b"WEBP")?;
    out.write_all(body)?;
    out.flush()
}

fn append_webp_frame(body: &mut Vec<u8>, path: &Path, width: u32, height: u32, delay: &[u8]) -> bool {
    let Ok(bytes) = std::fs::read(path) else { return false };
    if bytes.get(..4) != Some(b"RIFF") || bytes.get(8..12) != Some(b"WEBP") { return false; }
    let start = body.len();
    body.extend_from_slice(b"ANMF");
    body.extend_from_slice(&[0; 10]); // Size placeholder and zero canvas offsets.
    body.extend_from_slice(&(width - 1).to_le_bytes()[..3]);
    body.extend_from_slice(&(height - 1).to_le_bytes()[..3]);
    body.extend_from_slice(delay);
    body.push(2); // Composited full frame replaces the canvas.
    let mut pos = 12;
    let mut has_image = false;
    while let Some(header) = bytes.get(pos..pos + 8) {
        let size = u32::from_le_bytes(header[4..8].try_into().unwrap()) as usize;
        let end = pos + 8 + size + size % 2;
        let Some(chunk) = bytes.get(pos..end) else { return false };
        if matches!(&header[..4], b"ALPH" | b"VP8 " | b"VP8L") {
            body.extend_from_slice(chunk);
            has_image |= &header[..4] != b"ALPH";
        }
        pos = end;
    }
    let Ok(size) = u32::try_from(body.len() - start - 8) else { return false };
    body[start + 4..start + 8].copy_from_slice(&size.to_le_bytes());
    has_image
}

pub fn pack_animation_as_webp(
    frames: &[std::path::PathBuf], delays: &[u32], loops: u16, (width, height): (u32, u32),
    output: &Path,
) -> std::io::Result<()> {
    let mut body = Vec::new();
    body.extend_from_slice(b"VP8X");
    body.extend_from_slice(&10u32.to_le_bytes());
    body.extend_from_slice(&[0x12, 0, 0, 0]); // Alpha and animation.
    body.extend_from_slice(&(width - 1).to_le_bytes()[..3]);
    body.extend_from_slice(&(height - 1).to_le_bytes()[..3]);
    body.extend_from_slice(b"ANIM");
    body.extend_from_slice(&6u32.to_le_bytes());
    body.extend_from_slice(&[0; 4]); // Transparent background.
    body.extend_from_slice(&loops.to_le_bytes());
    for (frame, delay) in frames.iter().zip(delays) {
        if !append_webp_frame(&mut body, frame, width, height, &delay.to_le_bytes()[..3]) {
            return Err(std::io::Error::other("Quadro WebP inválido"));
        }
    }
    write_webp_animation(output, &body)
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

pub(super) fn append_metadata_overrides(args: &mut Vec<String>, meta: &MetadataOverrides) {
    let pairs = [
        ("title", meta.title.as_deref()),
        ("artist", meta.artist.as_deref()),
        ("album", meta.album.as_deref()),
        ("date", meta.date.as_deref()),
        ("comment", meta.comment.as_deref()),
    ];
    for (key, raw) in pairs {
        if let Some(val) = raw.map(str::trim).filter(|v| !v.is_empty()) {
            args.push("-metadata".to_string());
            args.push(format!("{key}={val}"));
        }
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
        }
    }

    fn base_audio_opts() -> AudioOptions {
        AudioOptions {
            mono: false,
            enabled: true,
            codec: AudioCodec::Opus,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            bitrate_kbps: None,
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
        assert!(!amf_args.contains(&"-qp_b".to_string()));
    }

    #[test]
    fn svtav1_preset_allows_4_clamps_below_4_and_defaults_to_6() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        let mut p4 = base_video_opts();
        p4.preset = Some(4);
        let p4_args = build_video_ffmpeg_args(&info, "tmp.mp4", &p4, &base_audio_opts(), true);
        assert!(p4_args.windows(2).any(|w| w == ["-preset", "4"]));

        let mut p2 = base_video_opts();
        p2.preset = Some(2);
        let p2_args = build_video_ffmpeg_args(&info, "tmp.mp4", &p2, &base_audio_opts(), true);
        assert!(p2_args.windows(2).any(|w| w == ["-preset", "4"]));

        let mut pnone = base_video_opts();
        pnone.preset = None;
        let pnone_args = build_video_ffmpeg_args(&info, "tmp.mp4", &pnone, &base_audio_opts(), true);
        assert!(pnone_args.windows(2).any(|w| w == ["-preset", "6"]));

        // If preset=4 reaches non-SVT codecs after switching codec families, it maps safely to slowest supported preset
        let mut x265_p4 = base_video_opts();
        x265_p4.codec = VideoCodec::HevcCpu;
        x265_p4.rate_control = VideoRateControl::ConstantQuality(26);
        x265_p4.preset = Some(4);
        let x265_args = build_video_ffmpeg_args(&info, "tmp.mp4", &x265_p4, &base_audio_opts(), true);
        assert!(x265_args.windows(2).any(|w| w == ["-preset", "slower"]));

        // Adaptive SVT-AV1 default preset: <= 720p uses 5, >= 1080p uses 6, explicit Some(6) is respected
        let mut hd_info = info.clone();
        hd_info.streams[0].width = Some(1280);
        hd_info.streams[0].height = Some(720);
        let hd_auto = build_video_ffmpeg_args(&hd_info, "tmp.mp4", &pnone, &base_audio_opts(), true);
        assert!(hd_auto.windows(2).any(|w| w == ["-preset", "5"]));

        let mut hd_explicit = base_video_opts();
        hd_explicit.preset = Some(6);
        let hd_p6 = build_video_ffmpeg_args(&hd_info, "tmp.mp4", &hd_explicit, &base_audio_opts(), true);
        assert!(hd_p6.windows(2).any(|w| w == ["-preset", "6"]));
    }

    #[test]
    fn h264_cpu_and_gpu_commands_emit_8bit_legacy_flags() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        let mut h264_cpu = base_video_opts();
        h264_cpu.codec = VideoCodec::H264Cpu;
        let cpu_args = build_video_ffmpeg_args(&info, "tmp.mp4", &h264_cpu, &base_audio_opts(), true);
        assert!(cpu_args.windows(2).any(|w| w == ["-c:v", "libx264"]));
        assert!(cpu_args.windows(2).any(|w| w == ["-profile:v", "high"]));
        assert!(cpu_args.windows(2).any(|w| w == ["-pix_fmt", "yuv420p"]));
        assert!(cpu_args.windows(2).any(|w| w == ["-crf", "24"]));

        let mut h264_2pass = h264_cpu.clone();
        h264_2pass.rate_control = VideoRateControl::VbrKbps(1800);
        let pass2_args = build_video_ffmpeg_args_with_pass(
            &info,
            "tmp.mp4",
            &h264_2pass,
            &base_audio_opts(),
            false,
            TwoPassMode::Pass2,
            Some("C:/tmp/log"),
        );
        assert!(pass2_args.windows(2).any(|w| w == ["-pass", "2"]));
        assert!(pass2_args.windows(2).any(|w| w == ["-passlogfile", "C:/tmp/log"]));
        assert!(pass2_args.windows(2).any(|w| w == ["-b:v", "1800k"]));

        for gpu_codec in [VideoCodec::H264Nvenc, VideoCodec::H264Qsv, VideoCodec::H264Amf] {
            let mut gpu_opts = base_video_opts();
            gpu_opts.codec = gpu_codec;
            let gpu_args =
                build_video_ffmpeg_args(&info, "tmp.mp4", &gpu_opts, &base_audio_opts(), true);
            assert!(gpu_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
        }
    }

    #[test]
    fn av1_vaapi_uploads_frames_after_software_filters() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();
        let mut video = base_video_opts();
        video.codec = VideoCodec::Av1Vaapi;
        video.denoise_enabled = true;
        let args = build_video_ffmpeg_args(&info, "tmp.mp4", &video, &base_audio_opts(), true);
        let init = args.iter().position(|arg| arg == "-init_hw_device").unwrap();
        let input = args.iter().position(|arg| arg == "-i").unwrap();
        assert!(init < input);
        assert!(args.windows(2).any(|pair| pair == ["-c:v", "av1_vaapi"]));
        assert!(args.windows(2).any(|pair| pair == ["-rc_mode", "CQP"]));
        assert!(args.windows(2).any(|pair| pair == ["-vf", "hqdn3d=1.5:1.5:3:3,format=nv12,hwupload"]));

        video.rate_control = VideoRateControl::VbrKbps(1500);
        let args = build_video_ffmpeg_args(&info, "tmp.mp4", &video, &base_audio_opts(), true);
        assert!(args.windows(2).any(|pair| pair == ["-b:v", "1500k"]));
        assert!(!args.iter().any(|arg| arg == "-rc_mode"));
    }

    #[test]
    fn vp9_gpu_builders_use_expected_qsv_and_vaapi_flags() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();
        let (ext, _) = video_output_ext_for_video_options(
            &info,
            &VideoOptions {
                codec: VideoCodec::Vp9Qsv,
                ..base_video_opts()
            },
        );
        assert_eq!(ext, "webm");

        let mut qsv_cq = base_video_opts();
        qsv_cq.codec = VideoCodec::Vp9Qsv;
        qsv_cq.rate_control = VideoRateControl::ConstantQuality(34);
        qsv_cq.preset = Some(8);
        let qsv_args = build_video_ffmpeg_args(&info, "tmp.webm", &qsv_cq, &base_audio_opts(), true);
        assert!(qsv_args.windows(2).any(|w| w == ["-c:v", "vp9_qsv"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-preset", "fast"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-global_quality:v", "34"]));
        assert!(qsv_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));

        let mut qsv_vbr = base_video_opts();
        qsv_vbr.codec = VideoCodec::Vp9Qsv;
        qsv_vbr.rate_control = VideoRateControl::VbrKbps(1600);
        let qsv_vbr_args =
            build_video_ffmpeg_args(&info, "tmp.webm", &qsv_vbr, &base_audio_opts(), true);
        assert!(qsv_vbr_args.windows(2).any(|w| w == ["-b:v", "1600k"]));
        assert!(qsv_vbr_args.windows(2).any(|w| w == ["-maxrate", "2560k"]));

        let mut vaapi_opts = base_video_opts();
        vaapi_opts.codec = VideoCodec::Vp9Vaapi;
        vaapi_opts.denoise_enabled = true;
        let vaapi_args =
            build_video_ffmpeg_args(&info, "tmp.webm", &vaapi_opts, &base_audio_opts(), true);
        assert!(vaapi_args.windows(2).any(|w| w == ["-c:v", "vp9_vaapi"]));
        assert!(vaapi_args.windows(2).any(|w| w == ["-rc_mode", "CQP"]));
        assert!(vaapi_args
            .windows(2)
            .any(|w| w == ["-vf", "hqdn3d=1.5:1.5:3:3,format=nv12,hwupload"]));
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
        assert!(x265_mkv_args.windows(2).any(|w| w == ["-preset", "slower"]));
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

        for amf_codec in [VideoCodec::Av1Amf, VideoCodec::HevcAmf] {
            let mut amf_opts = base_video_opts();
            amf_opts.codec = amf_codec;
            let amf_args =
                build_video_ffmpeg_args(&info10, "out.mp4", &amf_opts, &base_audio_opts(), true);
            assert!(amf_args.windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
            assert!(!amf_args.windows(2).any(|w| w == ["-pix_fmt", "p010le"]));
        }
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
            (Some(5), "slower"),
            (Some(6), "slow"),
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
            (Some(5), "high_quality"),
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
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        assert_eq!(avif_keep.sidecar, "avifenc");
        assert!(!avif_keep.args.contains(&"--ignore-exif".to_string()));

        let avif_lossless = build_image_args(
            "in.png",
            "out.avif",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::Medium,
                strip_metadata: true,
                metadata_overrides: Default::default(),
                quality: Some(80),
                avif_lossless: true,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        assert!(avif_lossless.args.contains(&"-l".to_string()));
        assert!(!avif_lossless.args.contains(&"-q".to_string()));

        let avif_strip = build_image_args(
            "in.jpg",
            "out.avif",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Avif,
                tier: QualityTier::High,
                strip_metadata: true,
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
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
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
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
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        assert!(webp_strip.args.windows(2).any(|w| w == ["-metadata", "icc"]));
        assert!(webp_strip.args.windows(2).any(|w| w == ["-q", "90"]));
        assert!(avif_keep.args.windows(2).any(|w| w == ["-q", "78"]));

        let jpg_strip = build_image_args(
            "in.png",
            "out.jpg",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Jpeg,
                tier: QualityTier::Medium,
                strip_metadata: true,
                metadata_overrides: Default::default(),
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        );
        assert_eq!(jpg_strip.sidecar, "ffmpeg");
        assert!(jpg_strip.args.windows(2).any(|w| w == ["-c:v", "mjpeg"]));
        assert!(jpg_strip.args.windows(2).any(|w| w == ["-q:v", "5"]));
        assert!(jpg_strip.args.windows(2).any(|w| w == ["-map_metadata", "-1"]));

        let png_keep = build_image_args(
            "in.png",
            "out.png",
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
                scale: ScaleMode::Original,
            },
        );
        assert_eq!(png_keep.sidecar, "ffmpeg");
        assert!(png_keep.args.windows(2).any(|w| w == ["-c:v", "png"]));
        assert!(png_keep.args.windows(2).any(|w| w == ["-compression_level", "9"]));
        assert!(png_keep.args.windows(2).any(|w| w == ["-map_metadata", "0"]));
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
                mono: false,
                enabled: true,
                codec: AudioCodec::Mp3,
                tier: QualityTier::Low,
                strip_metadata: false,
                metadata_overrides: Default::default(),
                bitrate_kbps: None,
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
    fn forced_mp4_and_mkv_container_override_rules() {
        let mut info =
            parse_ffprobe_json("movie.mkv", include_str!("fixtures/progressive_mp4.json")).unwrap();
        info.streams.push(crate::media::probe::StreamInfo {
            index: 2,
            codec_type: "subtitle".to_string(),
            codec_name: Some("hdmv_pgs_subtitle".to_string()),
            width: None,
            height: None,
            field_order: None,
            bit_rate: None,
            channels: None,
            channel_layout: None,
            duration_s: None,
            attached_pic: false,
            nb_frames: None,
            attachment_bytes: 0,
            nominal_fps: None,
            attachment_name: None,
            attachment_mime: None,
            pix_fmt: None,
            color_transfer: None,
            fps: None,
        });

        let mut opts = base_video_opts();
        opts.output_container = OutputContainerOverride::Mp4;
        let mp4_args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), false);
        assert!(mp4_args.iter().all(|a| a != "0:s?"));
        assert!(mp4_args.windows(2).any(|w| w == ["-movflags", "+use_metadata_tags+faststart"]));

        opts.output_container = OutputContainerOverride::Mkv;
        let mkv_args = build_video_ffmpeg_args(&info, "out.mkv", &opts, &base_audio_opts(), false);
        assert!(mkv_args.windows(2).any(|w| w == ["-c:s", "copy"]));

        opts.output_container = OutputContainerOverride::Webm;
        opts.codec = VideoCodec::Vp9;
        let mut mp3_audio = base_audio_opts();
        mp3_audio.codec = AudioCodec::Mp3;
        let webm_args = build_video_ffmpeg_args(&info, "out.webm", &opts, &mp3_audio, false);
        assert!(webm_args.windows(2).any(|w| w == ["-c:a", "libopus"]));
    }

    #[test]
    fn fps_cap_only_applies_when_source_exceeds_target() {
        let mut info =
            parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
                .unwrap();
        info.streams[0].fps = Some(60.0);

        let mut opts = base_video_opts();
        opts.max_fps = Some(30);
        let args = build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), false);
        let vf_val = args
            .windows(2)
            .find(|w| w[0] == "-vf")
            .map(|w| w[1].as_str())
            .unwrap_or("");
        assert!(vf_val.contains("fps=30"));

        // Never insert fps filter if source is already <= target
        info.streams[0].fps = Some(24.0);
        let args_no_upscale =
            build_video_ffmpeg_args(&info, "out.mp4", &opts, &base_audio_opts(), false);
        let vf_val_24 = args_no_upscale
            .windows(2)
            .find(|w| w[0] == "-vf")
            .map(|w| w[1].as_str())
            .unwrap_or("");
        assert!(!vf_val_24.contains("fps="));
    }

    #[test]
    fn odd_video_dimensions_auto_even_scale_filter() {
        let mut info =
            parse_ffprobe_json("odd.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();
        if let Some(v) = info.streams.iter_mut().find(|s| s.codec_type == "video") {
            v.width = Some(1281);
            v.height = Some(720);
        }
        let args = build_video_ffmpeg_args(
            &info,
            "out.mp4",
            &base_video_opts(),
            &base_audio_opts(),
            false,
        );
        let vf_val = args
            .windows(2)
            .find(|w| w[0] == "-vf")
            .map(|w| w[1].as_str())
            .unwrap_or("");
        assert!(vf_val.contains("scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos"));
    }

    #[test]
    fn metadata_overrides_append_cleaned_ffmpeg_tags() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();
        let mut vopts = base_video_opts();
        vopts.strip_metadata = true;
        vopts.metadata_overrides = MetadataOverrides {
            title: Some("  Clip Final ".to_string()),
            artist: Some("Pedro".to_string()),
            album: Some("   ".to_string()),
            date: Some("2026".to_string()),
            comment: None,
        };
        let args = build_video_ffmpeg_args(&info, "out.mp4", &vopts, &base_audio_opts(), false);
        assert!(args.windows(2).any(|w| w == ["-map_metadata", "-1"]));
        assert!(args.windows(2).any(|w| w == ["-metadata", "title=Clip Final"]));
        assert!(args.windows(2).any(|w| w == ["-metadata", "artist=Pedro"]));
        assert!(args.windows(2).any(|w| w == ["-metadata", "date=2026"]));
        assert!(!args.iter().any(|a| a.starts_with("album=")));

        let jpg_args = build_image_args(
            "in.png",
            "out.jpg",
            &ImageOptions {
                enabled: true,
                codec: ImageCodec::Jpeg,
                tier: QualityTier::Medium,
                strip_metadata: false,
                metadata_overrides: MetadataOverrides {
                    comment: Some("Edited".to_string()),
                    ..Default::default()
                },
                quality: None,
                avif_lossless: false,
                animation: Default::default(),
                png_color_bits: None,
                speed: None,
                denoise: ImageDenoiseLevel::Off,
                keep_optimized_formats: true,
                scale: ScaleMode::Original,
            },
        )
        .args;
        assert!(jpg_args.windows(2).any(|w| w == ["-metadata", "comment=Edited"]));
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

    #[test]
    fn resolution_adaptive_basic_crf_varies_by_resolution_and_tier() {
        use crate::media::estimate::basic_video_effective_crf;

        let make_info = |w: u32, h: u32| {
            let mut info =
                parse_ffprobe_json("clip.mp4", include_str!("fixtures/progressive_mp4.json"))
                    .unwrap();
            info.streams[0].width = Some(w);
            info.streams[0].height = Some(h);
            info
        };

        let info_sd = make_info(640, 360);
        let info_hd = make_info(1280, 720);
        let info_fhd = make_info(1920, 1080);
        let info_4k = make_info(3840, 2160);

        let crf_sd = basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &info_sd, ScaleMode::Original);
        let crf_hd = basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &info_hd, ScaleMode::Original);
        let crf_fhd = basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &info_fhd, ScaleMode::Original);
        let crf_4k = basic_video_effective_crf(VideoCodec::Av1Cpu, QualityTier::Medium, &info_4k, ScaleMode::Original);

        assert!(crf_sd < crf_hd && crf_hd < crf_fhd && crf_fhd < crf_4k);
        assert_eq!((crf_sd, crf_hd, crf_fhd, crf_4k), (36, 38, 40, 43));

        // Tier (Low compression = lowest CRF / highest quality -> High compression = highest CRF)
        let low_4k = basic_video_effective_crf(VideoCodec::HevcCpu, QualityTier::Low, &info_4k, ScaleMode::Original);
        let med_4k = basic_video_effective_crf(VideoCodec::HevcCpu, QualityTier::Medium, &info_4k, ScaleMode::Original);
        let high_4k = basic_video_effective_crf(VideoCodec::HevcCpu, QualityTier::High, &info_4k, ScaleMode::Original);
        assert!(low_4k < med_4k && med_4k < high_4k);
    }

    #[test]
    fn two_pass_vbr_args_for_cpu_and_nvenc_multipass() {
        let info =
            parse_ffprobe_json("clip.mp4", include_str!("fixtures/progressive_mp4.json")).unwrap();

        let mut svt = base_video_opts();
        svt.codec = VideoCodec::Av1Cpu;
        svt.rate_control = VideoRateControl::VbrKbps(1800);
        assert!(supports_cpu_two_pass_vbr(svt.codec, svt.rate_control));

        let p1 = build_video_ffmpeg_args_with_pass(
            &info,
            "out.mp4",
            &svt,
            &base_audio_opts(),
            true,
            TwoPassMode::Pass1,
            Some("C:\\temp\\pass.log"),
        );
        assert!(p1.windows(2).any(|w| w == ["-svtav1-params", "tune=0"]));
        assert!(!p1.contains(&"-maxrate".to_string()));
        assert!(p1.windows(2).any(|w| w == ["-pass", "1"]));
        assert!(p1.windows(2).any(|w| w == ["-passlogfile", "C:\\temp\\pass.log"]));
        assert!(p1.contains(&"-an".to_string()));
        assert!(p1.windows(2).any(|w| w == ["-f", "null"]));

        let p2 = build_video_ffmpeg_args_with_pass(
            &info,
            "out.mp4",
            &svt,
            &base_audio_opts(),
            true,
            TwoPassMode::Pass2,
            Some("C:\\temp\\pass.log"),
        );
        assert!(p2.windows(2).any(|w| w == ["-svtav1-params", "tune=0"]));
        assert!(!p2.contains(&"-maxrate".to_string()));
        assert!(p2.windows(2).any(|w| w == ["-pass", "2"]));
        assert!(p2.windows(2).any(|w| w == ["-passlogfile", "C:\\temp\\pass.log"]));
        assert_eq!(p2.last().unwrap(), "out.mp4");

        let mut hevc = base_video_opts();
        hevc.codec = VideoCodec::HevcCpu;
        hevc.rate_control = VideoRateControl::VbrKbps(2200);
        let hp1 = build_video_ffmpeg_args_with_pass(
            &info,
            "out.mp4",
            &hevc,
            &base_audio_opts(),
            true,
            TwoPassMode::Pass1,
            Some("C:\\temp\\x265"),
        );
        assert!(hp1.windows(2).any(|w| w[0] == "-x265-params" && w[1] == "pass=1:stats=C\\:/temp/x265.stats"));

        let mut nv = base_video_opts();
        nv.codec = VideoCodec::HevcNvenc;
        nv.rate_control = VideoRateControl::VbrKbps(2500);
        assert!(!supports_cpu_two_pass_vbr(nv.codec, nv.rate_control));
        let nv_args = build_video_ffmpeg_args(&info, "out.mp4", &nv, &base_audio_opts(), true);
        assert!(nv_args.windows(2).any(|w| w == ["-multipass", "fullres"]));
        nv.multipass = false;
        let single = build_video_ffmpeg_args(&info, "out.mp4", &nv, &base_audio_opts(), true);
        assert!(!single.iter().any(|arg| arg == "-multipass"));
        assert!(single.windows(2).any(|w| w == ["-b:v", "2500k"]));
    }

    #[test]
    fn animated_avif_reencode_maps_sequence_and_preserves_timestamps() {
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::Medium,
            strip_metadata: false,
            metadata_overrides: Default::default(),
            quality: Some(74),
            avif_lossless: false,
            animation: Default::default(),
            png_color_bits: None,
            speed: None,
            denoise: ImageDenoiseLevel::Off,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let info = parse_ffprobe_json("image.avif", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let spec = animated_avif_command(&info, 0, "out.avif", &opts, None, Some(3));
        assert!(spec.args.windows(2).any(|w| w == ["-map", "0:v:0"]));
        assert!(spec.args.windows(2).any(|w| w == ["-fps_mode", "passthrough"]));
        assert!(spec.args.windows(2).any(|w| w == ["-f", "avif"]));
    }

    #[test]
    fn avif_lossless_emits_lossless_and_rgb_cicp_args() {
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::High,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(100),
            avif_lossless: true,
            animation: Default::default(),
            png_color_bits: None,
            speed: None,
            denoise: ImageDenoiseLevel::Off,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let spec = build_image_args_with_scale("in.png", "out.avif", &opts, None);
        assert_eq!(spec.sidecar, "avifenc");
        assert!(spec.args.iter().any(|a| a == "-l"));
        assert!(spec.args.windows(2).any(|w| w == ["--cicp", "1/13/0"]));
    }

    #[test]
    fn webp_lossless_static_emits_lossless_flag() {
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Webp,
            tier: QualityTier::High,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(100),
            avif_lossless: true,
            animation: Default::default(),
            png_color_bits: None,
            speed: Some(6),
            denoise: ImageDenoiseLevel::Off,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let spec = build_image_args_with_scale("in.png", "out.webp", &opts, None);
        assert_eq!(spec.sidecar, "cwebp");
        assert!(spec.args.iter().any(|a| a == "-lossless"));
        assert!(spec.args.windows(2).any(|w| w == ["-q", "100"]));
    }

    #[test]
    fn webp_lossless_animated_emits_lossless_flag() {
        let info = crate::media::probe::MediaInfo {
            path: "anim.gif".into(),
            size_bytes: 8000,
            format_name: "gif".into(),
            duration_s: Some(1.0),
            bit_rate: None,
            chapters: 0,
            avif_density: None,
            tile_grid: None,
            streams: vec![crate::media::probe::StreamInfo {
                index: 0,
                codec_type: "video".into(),
                codec_name: Some("gif".into()),
                width: Some(64),
                height: Some(64),
                field_order: None,
                bit_rate: None,
                channels: None,
                channel_layout: None,
                duration_s: None,
                attached_pic: false,
                nb_frames: Some(10),
                pix_fmt: Some("bgra".into()),
                color_transfer: None,
                attachment_bytes: 0,
                nominal_fps: None,
                attachment_name: None,
                attachment_mime: None,
                fps: None,
            }],
        };
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Webp,
            tier: QualityTier::High,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(100),
            avif_lossless: true,
            animation: Default::default(),
            png_color_bits: None,
            speed: Some(6),
            denoise: ImageDenoiseLevel::Off,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let spec = animated_avif_command(&info, 0, "out.webp", &opts, None, None);
        assert_eq!(spec.sidecar, "ffmpeg");
        assert!(spec.args.windows(2).any(|w| w == ["-c:v", "libwebp"]));
        assert!(spec.args.windows(2).any(|w| w == ["-lossless", "1"]));
        assert!(spec.args.windows(2).any(|w| w == ["-quality", "100"]));
    }

    #[test]
    fn static_image_decode_png_merges_avif_alpha_stream() {
        let info = crate::media::probe::MediaInfo {
            path: "alpha.avif".into(),
            size_bytes: 12000,
            format_name: "avif".into(),
            duration_s: None,
            bit_rate: None,
            chapters: 0,
            avif_density: None,
            tile_grid: None,
            streams: vec![
                crate::media::probe::StreamInfo {
                    index: 0,
                    codec_type: "video".into(),
                    codec_name: Some("av1".into()),
                    width: Some(64),
                    height: Some(64),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("yuv420p".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
                crate::media::probe::StreamInfo {
                    index: 1,
                    codec_type: "video".into(),
                    codec_name: Some("av1".into()),
                    width: Some(64),
                    height: Some(64),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("gray".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
            ],
        };
        let args = build_static_image_decode_png_args(&info, "inter.png", None);
        assert!(args
            .windows(2)
            .any(|w| w == ["-filter_complex", "[0:v:0][0:v:1]alphamerge[out]"]));
        assert!(args.windows(2).any(|w| w == ["-map", "[out]"]));
    }

    #[test]
    fn video_audio_codec_and_vp9_auto_container_resolution() {
        let info = parse_ffprobe_json("sample.mp4", include_str!("fixtures/progressive_mp4.json"))
            .unwrap();

        let mut vp9_opts = base_video_opts();
        vp9_opts.codec = VideoCodec::Vp9;
        vp9_opts.output_container = OutputContainerOverride::Auto;
        assert_eq!(video_output_ext_for_video_options(&info, &vp9_opts), ("webm", false));

        let mut aac_opts = base_video_opts();
        aac_opts.audio_codec = Some(crate::media::estimate::VideoAudioCodec::Aac);
        aac_opts.audio_bitrate_kbps = Some(160);
        let aac_args = build_video_ffmpeg_args(&info, "out.mp4", &aac_opts, &base_audio_opts(), false);
        assert!(aac_args.windows(2).any(|w| w == ["-c:a", "aac"]));
        assert!(aac_args.windows(2).any(|w| w == ["-b:a", "160k"]));

        let mut copy_opts = base_video_opts();
        copy_opts.audio_codec = Some(crate::media::estimate::VideoAudioCodec::Copy);
        let copy_args = build_video_ffmpeg_args(&info, "out.mp4", &copy_opts, &base_audio_opts(), false);
        assert!(copy_args.windows(2).any(|w| w == ["-c:a", "copy"]));

        let mut mp3_opts = base_video_opts();
        mp3_opts.codec = VideoCodec::Vp9;
        mp3_opts.output_container = OutputContainerOverride::Webm;
        mp3_opts.audio_codec = Some(crate::media::estimate::VideoAudioCodec::Mp3);
        let webm_args = build_video_ffmpeg_args(&info, "out.webm", &mp3_opts, &base_audio_opts(), false);
        assert!(webm_args.windows(2).any(|w| w == ["-c:a", "libopus"]));

        let mut av1_auto_audio = base_video_opts();
        av1_auto_audio.codec = VideoCodec::Av1Cpu;
        av1_auto_audio.audio_codec = None;
        let mut fallback_mp3 = base_audio_opts();
        fallback_mp3.codec = AudioCodec::Mp3;
        fallback_mp3.tier = QualityTier::High;
        let av1_args = build_video_ffmpeg_args(&info, "out.mp4", &av1_auto_audio, &fallback_mp3, false);
        assert!(av1_args.windows(2).any(|w| w == ["-c:a", "libopus"]));
        assert!(av1_args.windows(2).any(|w| w == ["-b:a", "96k"]));
    }

    #[test]
    fn static_image_decode_png_stitches_heic_tile_grid_and_skips_mismatched_gray() {
        let tiled = crate::media::probe::MediaInfo {
            path: "photo.heic".into(),
            size_bytes: 2_800_000,
            format_name: "mov,mp4,m4a,3gp,3g2,mj2".into(),
            duration_s: None,
            bit_rate: None,
            chapters: 0,
            avif_density: None,
            tile_grid: Some(crate::media::probe::TileGridInfo {
                width: 1000,
                height: 800,
                coded_width: 1024,
                coded_height: 1024,
                tile_streams: vec![0, 1, 2, 3],
            }),
            streams: vec![
                crate::media::probe::StreamInfo {
                    index: 0,
                    codec_type: "video".into(),
                    codec_name: Some("hevc".into()),
                    width: Some(512),
                    height: Some(512),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("yuvj420p".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
                crate::media::probe::StreamInfo {
                    index: 5,
                    codec_type: "video".into(),
                    codec_name: Some("hevc".into()),
                    width: Some(2016),
                    height: Some(1512),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("gray".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
            ],
        };
        let args = build_static_image_decode_png_args(&tiled, "out.png", None);
        assert!(args.windows(2).any(|w| {
            w == [
                "-filter_complex",
                "[0:0][0:1][0:2][0:3]concat=n=4:v=1:a=0,tile=2x2,crop=1000:800:0:0[out]",
            ]
        }));
        assert!(args.windows(2).any(|w| w == ["-map", "[out]"]));

        // Non-tiled HEIC with a half-res gain map (gray 1000x800 vs primary 2000x1600) must NOT run alphamerge
        let mismatched = crate::media::probe::MediaInfo {
            path: "gainmap.heic".into(),
            size_bytes: 1_500_000,
            format_name: "heic".into(),
            duration_s: None,
            bit_rate: None,
            chapters: 0,
            avif_density: None,
            tile_grid: None,
            streams: vec![
                crate::media::probe::StreamInfo {
                    index: 0,
                    codec_type: "video".into(),
                    codec_name: Some("hevc".into()),
                    width: Some(2000),
                    height: Some(1600),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("yuvj420p".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
                crate::media::probe::StreamInfo {
                    index: 1,
                    codec_type: "video".into(),
                    codec_name: Some("hevc".into()),
                    width: Some(1000),
                    height: Some(800),
                    field_order: None,
                    bit_rate: None,
                    channels: None,
                    channel_layout: None,
                    duration_s: None,
                    attached_pic: false,
                    nb_frames: Some(1),
                    pix_fmt: Some("gray".into()),
                    color_transfer: None,
                    attachment_bytes: 0,
                    nominal_fps: None,
                    attachment_name: None,
                    attachment_mime: None,
                    fps: None,
                },
            ],
        };
        let mm_args = build_static_image_decode_png_args(&mismatched, "out.png", None);
        assert!(!mm_args.iter().any(|a| a.contains("alphamerge")));
    }

    #[test]
    fn image_speed_presets_and_denoise_filters_match_rules() {
        let mut opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::Medium,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(78),
            speed: Some(1), // below min -> clamps to 3
            denoise: ImageDenoiseLevel::Light,
            avif_lossless: false,
            animation: Default::default(),
            png_color_bits: None,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let avif_spec = build_image_args("in.png", "out.avif", &opts);
        assert!(avif_spec.args.windows(2).any(|w| w == ["-s", "3"]));

        opts.codec = ImageCodec::Webp;
        opts.speed = Some(9); // above max -> clamps to 6
        let webp_spec = build_image_args("in.png", "out.webp", &opts);
        assert!(webp_spec.args.windows(2).any(|w| w == ["-m", "6"]));

        opts.codec = ImageCodec::Jpeg;
        opts.denoise = ImageDenoiseLevel::Moderate;
        let jpg_spec = build_image_args("in.png", "out.jpg", &opts);
        assert!(jpg_spec.args.iter().any(|a| a.contains("bilateral=sigmaS=3.2:sigmaR=0.07:planes=7")));

        opts.codec = ImageCodec::Png;
        let png_spec = build_image_args("in.png", "out.png", &opts);
        assert!(!png_spec.args.iter().any(|a| a.contains("bilateral")));

        let info = parse_ffprobe_json("image.avif", include_str!("fixtures/progressive_mp4.json")).unwrap();
        let dec_args = build_static_image_decode_png_args_with_denoise(
            &info,
            "out.png",
            Some((1280, 720)),
            ImageDenoiseLevel::Light,
        );
        assert!(dec_args.windows(2).any(|w| {
            w[0] == "-vf" && w[1].contains("scale=1280:720:flags=lanczos,bilateral=sigmaS=1.8:sigmaR=0.04:planes=7")
        }));

        // Quality 96..99 is preserved for AVIF and WebP without silent clamping to 95
        opts.codec = ImageCodec::Avif;
        opts.quality = Some(98);
        let avif_q98 = build_image_args("in.png", "out.avif", &opts);
        assert!(avif_q98.args.windows(2).any(|w| w == ["-q", "98"]));

        opts.codec = ImageCodec::Webp;
        let webp_q98 = build_image_args("in.png", "out.webp", &opts);
        assert!(webp_q98.args.windows(2).any(|w| w == ["-q", "98"]));
    }
}
