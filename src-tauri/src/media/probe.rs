#![allow(dead_code)]

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri_plugin_shell::ShellExt;

use crate::media::MediaError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Category {
    Image,
    Video,
    Audio,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScaleClass {
    P2160,
    P1440,
    P1080,
    P900,
    P720,
    P540,
}

impl ScaleClass {
    pub const fn long_side(self) -> u32 {
        match self {
            Self::P2160 => 3840,
            Self::P1440 => 2560,
            Self::P1080 => 1920,
            Self::P900 => 1600,
            Self::P720 => 1280,
            Self::P540 => 960,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScaleMode {
    Original,
    MaxClass(ScaleClass),
    StepDown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputContainer {
    Mp4,
    Mkv,
}

impl OutputContainer {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamInfo {
    pub index: u32,
    pub codec_type: String,
    pub codec_name: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub field_order: Option<String>,
    pub bit_rate: Option<u64>,
    pub channels: Option<u32>,
    pub channel_layout: Option<String>,
    pub attached_pic: bool,
    pub nb_frames: Option<u64>,
    #[serde(default)]
    pub pix_fmt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaInfo {
    pub path: String,
    pub size_bytes: u64,
    pub format_name: String,
    pub duration_s: Option<f64>,
    pub bit_rate: Option<u64>,
    pub streams: Vec<StreamInfo>,
    pub chapters: usize,
}

impl MediaInfo {
    /// Returns the primary non-attached video stream bit rate, or falls back to container bit rate.
    pub fn video_bit_rate(&self) -> Option<u64> {
        self.streams
            .iter()
            .find(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
            .and_then(|s| s.bit_rate)
            .or(self.bit_rate)
    }

    /// Returns the primary non-attached video stream, if any.
    pub fn primary_video_stream(&self) -> Option<&StreamInfo> {
        self.streams
            .iter()
            .find(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProbeResult {
    #[serde(flatten)]
    pub info: MediaInfo,
    pub category: Category,
}

#[derive(Debug, Deserialize)]
struct RawFfprobeOutput {
    #[serde(default)]
    streams: Vec<RawStream>,
    #[serde(default)]
    chapters: Vec<serde_json::Value>,
    format: Option<RawFormat>,
}

#[derive(Debug, Deserialize)]
struct RawFormat {
    filename: Option<String>,
    format_name: Option<String>,
    duration: Option<serde_json::Value>,
    size: Option<serde_json::Value>,
    bit_rate: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct RawStream {
    index: Option<u32>,
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    field_order: Option<String>,
    bit_rate: Option<serde_json::Value>,
    channels: Option<u32>,
    channel_layout: Option<String>,
    nb_frames: Option<serde_json::Value>,
    duration: Option<serde_json::Value>,
    pix_fmt: Option<String>,
    disposition: Option<RawDisposition>,
}

#[derive(Debug, Deserialize)]
struct RawDisposition {
    attached_pic: Option<serde_json::Value>,
}

fn parse_opt_u64(v: Option<&serde_json::Value>) -> Option<u64> {
    match v? {
        serde_json::Value::Number(n) => n.as_u64(),
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("N/A") {
                None
            } else {
                trimmed.parse::<u64>().ok()
            }
        }
        _ => None,
    }
}

fn parse_opt_f64(v: Option<&serde_json::Value>) -> Option<f64> {
    let parsed = match v? {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("N/A") {
                None
            } else {
                trimmed.parse::<f64>().ok()
            }
        }
        _ => None,
    };
    parsed.filter(|f| f.is_finite() && *f >= 0.0)
}

fn parse_bool_flag(v: Option<&serde_json::Value>) -> bool {
    match v {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::Number(n)) => n.as_u64().unwrap_or(0) != 0,
        Some(serde_json::Value::String(s)) => matches!(s.trim(), "1" | "true" | "TRUE"),
        _ => false,
    }
}

/// Pure parser from `ffprobe -v quiet -print_format json -show_format -show_streams -show_chapters` output.
pub fn parse_ffprobe_json(path: &str, json: &str) -> Result<MediaInfo, MediaError> {
    let raw: RawFfprobeOutput = serde_json::from_str(json)?;
    let fmt = raw.format.as_ref();

    let resolved_path = if !path.is_empty() {
        path.to_string()
    } else {
        fmt.and_then(|f| f.filename.clone()).unwrap_or_default()
    };

    let size_bytes = fmt.and_then(|f| parse_opt_u64(f.size.as_ref())).unwrap_or(0);
    let format_name = fmt
        .and_then(|f| f.format_name.clone())
        .unwrap_or_default();

    let format_duration = fmt.and_then(|f| parse_opt_f64(f.duration.as_ref()));
    let format_bit_rate = fmt.and_then(|f| parse_opt_u64(f.bit_rate.as_ref()));

    let mut max_stream_duration: Option<f64> = None;
    let mut streams = Vec::with_capacity(raw.streams.len());

    for (pos, rs) in raw.streams.into_iter().enumerate() {
        let attached_pic = rs
            .disposition
            .as_ref()
            .is_some_and(|d| parse_bool_flag(d.attached_pic.as_ref()));

        if !attached_pic {
            if let Some(d) = parse_opt_f64(rs.duration.as_ref()) {
                max_stream_duration = Some(match max_stream_duration {
                    Some(prev) => prev.max(d),
                    None => d,
                });
            }
        }

        streams.push(StreamInfo {
            index: rs.index.unwrap_or(pos as u32),
            codec_type: rs.codec_type.unwrap_or_default(),
            codec_name: rs.codec_name,
            width: rs.width,
            height: rs.height,
            field_order: rs.field_order,
            bit_rate: parse_opt_u64(rs.bit_rate.as_ref()),
            channels: rs.channels,
            channel_layout: rs.channel_layout,
            attached_pic,
            nb_frames: parse_opt_u64(rs.nb_frames.as_ref()),
            pix_fmt: rs.pix_fmt,
        });
    }

    let duration_s = format_duration.or(max_stream_duration);

    Ok(MediaInfo {
        path: resolved_path,
        size_bytes,
        format_name,
        duration_s,
        bit_rate: format_bit_rate,
        streams,
        chapters: raw.chapters.len(),
    })
}

fn is_image_format_name(format_name: &str) -> bool {
    format_name
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|token| {
            matches!(
                token.as_str(),
                "image2"
                    | "image2pipe"
                    | "gif"
                    | "apng"
                    | "ico"
                    | "png_pipe"
                    | "jpeg_pipe"
                    | "jpegls_pipe"
                    | "webp_pipe"
                    | "bmp_pipe"
                    | "tiff_pipe"
                    | "psd_pipe"
                    | "svg_pipe"
                    | "j2k_pipe"
                    | "jpegxl_pipe"
                    | "jxl_pipe"
                    | "qoi_pipe"
                    | "dds_pipe"
                    | "exr_pipe"
                    | "hdr_pipe"
                    | "ppm_pipe"
                    | "pgm_pipe"
                    | "pbm_pipe"
                    | "pam_pipe"
                    | "pgmyuv_pipe"
                    | "pcx_pipe"
                    | "pictor_pipe"
                    | "sgi_pipe"
                    | "sunrast_pipe"
                    | "targa_pipe"
                    | "xbm_pipe"
                    | "xpm_pipe"
            ) || token.ends_with("_pipe")
        })
}

/// Spec 4.1 category classification:
/// - Image: recognized by `format_name` (`image2`, `png_pipe`, `jpeg_pipe`, `webp_pipe`, ...) or
///   single-frame video stream without audio.
/// - Video: non-`attached_pic` video stream with duration > 0.
/// - Audio: audio stream(s) only (embedded `attached_pic` cover art does not turn audio into video).
/// - Other: everything else.
pub fn classify(info: &MediaInfo) -> Category {
    let has_audio = info
        .streams
        .iter()
        .any(|s| s.codec_type.eq_ignore_ascii_case("audio"));

    if !has_audio && is_image_format_name(&info.format_name) {
        return Category::Image;
    }

    let non_attached_videos: Vec<&StreamInfo> = info
        .streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
        .collect();

    if !non_attached_videos.is_empty() {
        // Single-frame containers such as AVIF / HEIC (reported as mov,mp4,... with nb_frames == 1)
        if !has_audio && non_attached_videos.iter().all(|s| s.nb_frames == Some(1)) {
            return Category::Image;
        }
        if info.duration_s.unwrap_or(0.0) > 0.0 {
            return Category::Video;
        }
        return Category::Other;
    }

    if has_audio {
        return Category::Audio;
    }

    Category::Other
}

/// Spec 4.3 rule 2:
/// Only explicitly interlaced field orders (`tt`, `bb`, `tb`, `bt`) trigger deinterlacing.
/// `progressive`, `unknown`, `None`, or unrecognized values return `false`.
pub fn is_interlaced(field_order: Option<&str>) -> bool {
    let Some(fo) = field_order else {
        return false;
    };
    matches!(
        fo.trim().to_ascii_lowercase().as_str(),
        "tt" | "bb" | "tb" | "bt"
    )
}

fn scale_to_long_side(w: u32, h: u32, target_long: u32) -> Option<(u32, u32)> {
    if w == 0 || h == 0 || target_long < 2 {
        return None;
    }
    let long = w.max(h);
    let short = w.min(h);
    if target_long >= long {
        return None;
    }

    let target_long = (target_long / 2) * 2;
    let raw_short = (short as f64) * (target_long as f64) / (long as f64);
    let mut target_short = ((raw_short / 2.0).round() as u32).saturating_mul(2);
    if target_short < 2 {
        target_short = 2;
    }
    if target_short > short {
        target_short = ((short / 2) * 2).max(2);
    }

    let (new_w, new_h) = if w >= h {
        (target_long, target_short)
    } else {
        (target_short, target_long)
    };

    if new_w >= w && new_h >= h {
        None
    } else {
        Some((new_w, new_h))
    }
}

/// Spec 4.3 scale calculation:
/// - Classes measured by long side: 3840 / 2560 / 1920 / 1600 / 1280 / 960.
/// - Never upscales.
/// - Always outputs even dimensions (4:2:0 requirement), preserving aspect ratio and portrait orientation.
/// - `StepDown`: maps nearest tier down 1 step; below 720p stays unchanged (`None`).
pub fn scale_target(w: u32, h: u32, mode: ScaleMode) -> Option<(u32, u32)> {
    if w == 0 || h == 0 {
        return None;
    }
    let long = w.max(h);
    match mode {
        ScaleMode::Original => None,
        ScaleMode::MaxClass(class) => {
            let max_long = class.long_side();
            if long <= max_long {
                None
            } else {
                scale_to_long_side(w, h, max_long)
            }
        }
        ScaleMode::StepDown => {
            // Nearest class by long side:
            // >= 3200 -> 3840 (4K) -> 2560 (1440p)
            // >= 2240 -> 2560 (QHD) -> 1920 (1080p)
            // >= 1760 -> 1920 (FHD) -> 1600 (900p)
            // >= 1440 -> 1600 (900p) -> 1280 (720p)
            // >= 1120 -> 1280 (HD) -> 960 (540p)
            // <  1120 -> below 720p: keep original (never upscale, no lower tier)
            let target_long = if long >= 3200 {
                2560
            } else if long >= 2240 {
                1920
            } else if long >= 1760 {
                1600
            } else if long >= 1440 {
                1280
            } else if long >= 1120 {
                960
            } else {
                return None;
            };
            scale_to_long_side(w, h, target_long)
        }
    }
}

/// Spec 4.3 rule 8:
/// Checks if `MediaInfo` has bitmap subtitles (PGS/VobSub/DVB/XSUB) or attachment streams.
pub fn has_bitmap_subs_or_attachments(info: &MediaInfo) -> bool {
    info.streams.iter().any(|s| {
        if s.codec_type.eq_ignore_ascii_case("attachment") {
            return true;
        }
        if s.codec_type.eq_ignore_ascii_case("subtitle") {
            if let Some(codec) = s.codec_name.as_deref() {
                return matches!(
                    codec.to_ascii_lowercase().as_str(),
                    "hdmv_pgs_subtitle"
                        | "pgssub"
                        | "dvd_subtitle"
                        | "dvdsub"
                        | "dvb_subtitle"
                        | "dvbsub"
                        | "xsub"
                );
            }
        }
        false
    })
}

/// Spec 4.3 rule 8:
/// `.mp4`/`.mov`/`.m4v` -> `.mp4`, unless it contains bitmap subtitles or attachments (-> `.mkv`).
/// All other source extensions -> `.mkv`.
pub fn output_container(src_ext: &str, has_bitmap_subs_or_attachments: bool) -> OutputContainer {
    if has_bitmap_subs_or_attachments {
        return OutputContainer::Mkv;
    }
    let ext = src_ext.trim().trim_start_matches('.').to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "mov" | "m4v" => OutputContainer::Mp4,
        _ => OutputContainer::Mkv,
    }
}

#[tauri::command]
pub async fn probe_file(app: tauri::AppHandle, path: String) -> Result<ProbeResult, MediaError> {
    let file_meta = tokio::fs::metadata(&path).await?;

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
            &path,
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
    let mut info = parse_ffprobe_json(&path, &stdout)?;
    if info.size_bytes == 0 {
        info.size_bytes = file_meta.len();
    }
    if info.path.is_empty() {
        info.path = Path::new(&path).to_string_lossy().into_owned();
    }
    let category = classify(&info);

    Ok(ProbeResult { info, category })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixture_progressive_mp4() {
        let json = include_str!("fixtures/progressive_mp4.json");
        let info = parse_ffprobe_json("sample.mp4", json).expect("valid progressive mp4 json");
        assert_eq!(info.path, "sample.mp4");
        assert_eq!(info.size_bytes, 35_000_000);
        assert_eq!(info.format_name, "mov,mp4,m4a,3gp,3g2,mj2");
        assert_eq!(info.duration_s, Some(60.0));
        assert_eq!(info.bit_rate, Some(4_666_666));
        assert_eq!(info.chapters, 2);
        assert_eq!(info.streams.len(), 2);
        assert_eq!(classify(&info), Category::Video);

        let v = info.primary_video_stream().expect("video stream");
        assert_eq!(v.width, Some(1920));
        assert_eq!(v.height, Some(1080));
        assert!(!is_interlaced(v.field_order.as_deref()));
        assert!(!has_bitmap_subs_or_attachments(&info));
        assert_eq!(
            output_container("mp4", has_bitmap_subs_or_attachments(&info)),
            OutputContainer::Mp4
        );
        assert_eq!(
            scale_target(1920, 1080, ScaleMode::StepDown),
            Some((1600, 900))
        );
    }

    #[test]
    fn fixture_interlaced_tt() {
        let json = include_str!("fixtures/interlaced_tt.json");
        let info = parse_ffprobe_json("broadcast.ts", json).expect("valid interlaced json");
        assert_eq!(classify(&info), Category::Video);
        let v = info.primary_video_stream().expect("video stream");
        assert_eq!(v.field_order.as_deref(), Some("tt"));
        assert!(is_interlaced(v.field_order.as_deref()));
        assert_eq!(output_container("ts", false), OutputContainer::Mkv);
    }

    #[test]
    fn fixture_mp3_with_cover_art() {
        let json = include_str!("fixtures/mp3_with_cover.json");
        let info = parse_ffprobe_json("song.mp3", json).expect("valid mp3 json");
        assert_eq!(classify(&info), Category::Audio);
        assert_eq!(info.streams.len(), 2);
        assert!(!info.streams[0].attached_pic);
        assert!(info.streams[1].attached_pic);
        assert_eq!(info.streams[1].codec_type, "video");
        assert!(info.primary_video_stream().is_none());
    }

    #[test]
    fn fixture_png_and_jpeg() {
        let png_json = include_str!("fixtures/png_image.json");
        let png = parse_ffprobe_json("photo.png", png_json).expect("valid png json");
        assert_eq!(classify(&png), Category::Image);
        assert_eq!(png.duration_s, None);

        let jpg_json = include_str!("fixtures/jpeg_image.json");
        let jpg = parse_ffprobe_json("photo.jpg", jpg_json).expect("valid jpeg json");
        assert_eq!(classify(&jpg), Category::Image);
    }

    #[test]
    fn fixture_portrait_1080x1920() {
        let json = include_str!("fixtures/portrait_1080x1920.json");
        let info = parse_ffprobe_json("reel.mp4", json).expect("valid portrait json");
        assert_eq!(classify(&info), Category::Video);
        let v = info.primary_video_stream().unwrap();
        let w = v.width.unwrap();
        let h = v.height.unwrap();
        assert_eq!((w, h), (1080, 1920));
        assert_eq!(scale_target(w, h, ScaleMode::StepDown), Some((900, 1600)));
        assert_eq!(
            scale_target(w, h, ScaleMode::MaxClass(ScaleClass::P720)),
            Some((720, 1280))
        );
        assert_eq!(
            scale_target(w, h, ScaleMode::MaxClass(ScaleClass::P1080)),
            None
        );
    }

    #[test]
    fn fixture_480p_step_down_unchanged() {
        let json = include_str!("fixtures/video_480p.json");
        let info = parse_ffprobe_json("clip_480p.mp4", json).expect("valid 480p json");
        assert_eq!(classify(&info), Category::Video);
        let v = info.primary_video_stream().unwrap();
        let w = v.width.unwrap();
        let h = v.height.unwrap();
        assert_eq!((w, h), (854, 480));
        assert_eq!(scale_target(w, h, ScaleMode::StepDown), None);
        assert_eq!(
            scale_target(w, h, ScaleMode::MaxClass(ScaleClass::P540)),
            None
        );
    }

    #[test]
    fn fixture_cinemascope_1920x800() {
        let json = include_str!("fixtures/cinemascope_1920x800.json");
        let info = parse_ffprobe_json("cinema.mkv", json).expect("valid cinemascope json");
        assert_eq!(classify(&info), Category::Video);
        let v = info.primary_video_stream().unwrap();
        let (w, h) = (v.width.unwrap(), v.height.unwrap());
        assert_eq!((w, h), (1920, 800));
        let scaled = scale_target(w, h, ScaleMode::StepDown).expect("should step down from 1080p");
        assert_eq!(scaled, (1600, 666));
        assert_eq!(scaled.0 % 2, 0);
        assert_eq!(scaled.1 % 2, 0);
    }

    #[test]
    fn fixture_4k_video() {
        let json = include_str!("fixtures/video_4k.json");
        let info = parse_ffprobe_json("uhd.mov", json).expect("valid 4k json");
        assert_eq!(classify(&info), Category::Video);
        let v = info.primary_video_stream().unwrap();
        let (w, h) = (v.width.unwrap(), v.height.unwrap());
        assert_eq!((w, h), (3840, 2160));
        assert_eq!(scale_target(w, h, ScaleMode::StepDown), Some((2560, 1440)));
        assert_eq!(
            scale_target(w, h, ScaleMode::MaxClass(ScaleClass::P1080)),
            Some((1920, 1080))
        );
        assert_eq!(output_container("mov", false), OutputContainer::Mp4);
        assert_eq!(output_container("mov", true), OutputContainer::Mkv);
    }

    #[test]
    fn test_interlaced_variants() {
        assert!(!is_interlaced(None));
        assert!(!is_interlaced(Some("")));
        assert!(!is_interlaced(Some("progressive")));
        assert!(!is_interlaced(Some("unknown")));
        assert!(is_interlaced(Some("tt")));
        assert!(is_interlaced(Some("bb")));
        assert!(is_interlaced(Some("tb")));
        assert!(is_interlaced(Some("bt")));
        assert!(is_interlaced(Some("TT")));
    }

    #[test]
    fn test_output_container_rule_8() {
        assert_eq!(output_container("mp4", false), OutputContainer::Mp4);
        assert_eq!(output_container("mp4", false).as_str(), "mp4");
        assert_eq!(output_container(".MOV", false), OutputContainer::Mp4);
        assert_eq!(output_container("m4v", false), OutputContainer::Mp4);
        assert_eq!(output_container("mp4", true), OutputContainer::Mkv);
        assert_eq!(output_container("mkv", false), OutputContainer::Mkv);
        assert_eq!(output_container("mkv", false).as_str(), "mkv");
        assert_eq!(output_container("webm", false), OutputContainer::Mkv);
        assert_eq!(output_container("avi", false), OutputContainer::Mkv);

        let pgs_json = r#"{
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "duration": "10.0" },
                { "index": 1, "codec_type": "subtitle", "codec_name": "hdmv_pgs_subtitle" }
            ],
            "chapters": [],
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "duration": "10.0", "size": "1000000" }
        }"#;
        let pgs = parse_ffprobe_json("movie.mp4", pgs_json).unwrap();
        assert!(has_bitmap_subs_or_attachments(&pgs));
        assert_eq!(pgs.video_bit_rate(), None);

        let att_json = r#"{
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "duration": "10.0" },
                { "index": 1, "codec_type": "attachment", "codec_name": "ttf" }
            ],
            "chapters": [],
            "format": { "format_name": "matroska,webm", "duration": "10.0", "size": "1000000", "bit_rate": "800000" }
        }"#;
        let att = parse_ffprobe_json("movie.mkv", att_json).unwrap();
        assert!(has_bitmap_subs_or_attachments(&att));
        assert_eq!(att.video_bit_rate(), Some(800_000));
    }

    #[test]
    fn test_classify_avif_single_frame_and_other() {
        let avif_json = r#"{
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "av1", "width": 1600, "height": 1200, "nb_frames": "1", "disposition": { "attached_pic": 0 } }
            ],
            "chapters": [],
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "size": "120000", "duration": "0.040000" }
        }"#;
        let avif = parse_ffprobe_json("pic.avif", avif_json).unwrap();
        assert_eq!(classify(&avif), Category::Image);

        let srt_json = r#"{
            "streams": [
                { "index": 0, "codec_type": "subtitle", "codec_name": "subrip" }
            ],
            "chapters": [],
            "format": { "format_name": "srt", "size": "2048" }
        }"#;
        let srt = parse_ffprobe_json("subs.srt", srt_json).unwrap();
        assert_eq!(classify(&srt), Category::Other);
    }

    #[test]
    fn test_scale_step_down_full_ladder() {
        assert_eq!(scale_target(3840, 2160, ScaleMode::StepDown), Some((2560, 1440)));
        assert_eq!(scale_target(2560, 1440, ScaleMode::StepDown), Some((1920, 1080)));
        assert_eq!(scale_target(1920, 1080, ScaleMode::StepDown), Some((1600, 900)));
        assert_eq!(scale_target(1600, 900, ScaleMode::StepDown), Some((1280, 720)));
        assert_eq!(scale_target(1280, 720, ScaleMode::StepDown), Some((960, 540)));
        assert_eq!(scale_target(960, 540, ScaleMode::StepDown), None);
        assert_eq!(scale_target(640, 480, ScaleMode::StepDown), None);
        assert_eq!(scale_target(1280, 720, ScaleMode::Original), None);
        // Never upscale
        assert_eq!(
            scale_target(1280, 720, ScaleMode::MaxClass(ScaleClass::P1080)),
            None
        );
    }
}
