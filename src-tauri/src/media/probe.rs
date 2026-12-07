#![allow(dead_code)]

use std::path::Path;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tokio::sync::oneshot;

use serde::{Deserialize, Serialize};

use crate::media::MediaError;

fn active_probes() -> &'static Mutex<HashMap<String, oneshot::Sender<()>>> {
    static ACTIVE: OnceLock<Mutex<HashMap<String, oneshot::Sender<()>>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[tauri::command]
pub fn cancel_file_probe(request_id: String) {
    if let Ok(mut probes) = active_probes().lock() {
        if let Some(cancel) = probes.remove(&request_id) {
            let _ = cancel.send(());
        }
    }
}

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
    MaxPixels(u32),
    StepDown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputContainer {
    Mp4,
    Mkv,
    Webm,
}

impl OutputContainer {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
            Self::Webm => "webm",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_s: Option<f64>,
    pub attached_pic: bool,
    pub nb_frames: Option<u64>,
    #[serde(default)]
    pub pix_fmt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_transfer: Option<String>,
    #[serde(default)]
    pub attachment_bytes: u64,
    #[serde(default)]
    pub nominal_fps: Option<f64>,
    #[serde(default)]
    pub attachment_name: Option<String>,
    #[serde(default)]
    pub attachment_mime: Option<String>,
    #[serde(default)]
    pub fps: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TileGridInfo {
    pub width: u32,
    pub height: u32,
    pub coded_width: u32,
    pub coded_height: u32,
    pub tile_streams: Vec<u32>,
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
    #[serde(default)]
    pub tile_grid: Option<TileGridInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avif_density: Option<super::avif_density::AvifDensity>,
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
    /// For multi-stream image containers (such as HEIC tile grids or animated AVIF with preview tracks),
    /// prefers the stream with the largest resolution and frame count.
    pub fn primary_video_stream(&self) -> Option<&StreamInfo> {
        let mut best: Option<&StreamInfo> = None;
        let mut best_key = (0u64, 0u64);
        for s in self
            .streams
            .iter()
            .filter(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
        {
            let area = u64::from(s.width.unwrap_or(0)) * u64::from(s.height.unwrap_or(0));
            let frames = s.nb_frames.unwrap_or(1).max(1);
            let key = (area, frames);
            if best.is_none() || key > best_key {
                best = Some(s);
                best_key = key;
            }
        }
        best
    }

    /// Returns the effective spatial dimensions for static image conversion,
    /// preferring reconstructed `Tile Grid` dimensions over individual tile streams.
    pub fn effective_image_dimensions(&self) -> Option<(u32, u32)> {
        self.tile_grid
            .as_ref()
            .map(|g| (g.width, g.height))
            .or_else(|| {
                self.primary_video_stream()
                    .and_then(|s| Some((s.width?, s.height?)))
            })
    }
}

/// If `info` is an animated `.avif` file (having a non-attached video stream with `nb_frames > 1`),
/// returns the `0:v:{ordinal}` index of the animated video stream.
pub fn animated_avif_stream_ordinal(info: &MediaInfo) -> Option<usize> {
    let is_avif = Path::new(&info.path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("avif"));
    if !is_avif {
        return None;
    }
    info.streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
        .enumerate()
        .find(|(_, s)| s.nb_frames.unwrap_or(1) > 1)
        .map(|(ord, _)| ord)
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
    stream_groups: Vec<serde_json::Value>,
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
    color_transfer: Option<String>,
    avg_frame_rate: Option<String>,
    r_frame_rate: Option<String>,

    disposition: Option<RawDisposition>,
    #[serde(default)]
    side_data_list: Vec<serde_json::Value>,
    extradata_size: Option<u64>,
    #[serde(default)]
    tags: std::collections::HashMap<String,String>,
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

fn parse_track_duration_tag(value: &str) -> Option<f64> {
    let mut parts = value.trim().split(':');
    let hours: u32 = parts.next()?.parse().ok()?;
    let minutes: u32 = parts.next()?.parse().ok()?;
    let seconds: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || minutes >= 60 || !(0.0..60.0).contains(&seconds) {
        return None;
    }
    Some(f64::from(hours) * 3600.0 + f64::from(minutes) * 60.0 + seconds)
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

fn parse_frame_rate(raw: Option<&str>) -> Option<f64> {
    let s = raw?.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("N/A") {
        return None;
    }
    let fps = if let Some((num_s, den_s)) = s.split_once('/') {
        let num = num_s.trim().parse::<f64>().ok()?;
        let den = den_s.trim().parse::<f64>().ok()?;
        if den <= 0.0 || num <= 0.0 {
            return None;
        }
        num / den
    } else {
        s.parse::<f64>().ok()?
    };
    if fps.is_finite() && fps > 0.0 {
        Some((fps * 100.0).round() / 100.0)
    } else {
        None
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

        let fps = parse_frame_rate(rs.avg_frame_rate.as_deref()).or_else(|| {
            let frames = parse_opt_u64(rs.nb_frames.as_ref())?;
            let duration = parse_opt_f64(rs.duration.as_ref()).or(format_duration)?;
            (frames > 1 && duration > 0.0).then_some(frames as f64 / duration)
        });

        // FFmpeg autorotates before applying our scale filter.
        let quarter_turn = rs.side_data_list.iter().filter_map(|s| s.get("rotation")?.as_i64())
            .any(|angle| angle.rem_euclid(180) == 90);
        let (width, height) = if quarter_turn { (rs.height, rs.width) } else { (rs.width, rs.height) };
        streams.push(StreamInfo {
            index: rs.index.unwrap_or(pos as u32),
            codec_type: rs.codec_type.unwrap_or_default(),
            codec_name: rs.codec_name,
            width,
            height,
            field_order: rs.field_order,
            bit_rate: parse_opt_u64(rs.bit_rate.as_ref()),
            channels: rs.channels,
            channel_layout: rs.channel_layout,
            duration_s: parse_opt_f64(rs.duration.as_ref()).or_else(|| {
                parse_track_duration_tag(rs.tags.get("DURATION")?)
            }),
            attached_pic,
            nb_frames: parse_opt_u64(rs.nb_frames.as_ref()),
            pix_fmt: rs.pix_fmt,
            color_transfer: rs.color_transfer,
            attachment_bytes: rs.extradata_size.unwrap_or(0),
            nominal_fps: parse_frame_rate(rs.r_frame_rate.as_deref()),
            attachment_name: rs.tags.get("filename").cloned(),
            attachment_mime: rs.tags.get("mimetype").cloned(),
            fps,
        });
    }

    let tile_grid = raw.stream_groups.iter().find_map(|group| {
        if group.get("type").and_then(|v| v.as_str()) != Some("Tile Grid") {
            return None;
        }
        let comp = group.get("components")?.as_array()?.first()?;
        let width = comp.get("width")?.as_u64()? as u32;
        let height = comp.get("height")?.as_u64()? as u32;
        let coded_width = comp.get("coded_width")?.as_u64()? as u32;
        let coded_height = comp.get("coded_height")?.as_u64()? as u32;
        let subs = comp.get("subcomponents")?.as_array()?;
        if width == 0 || height == 0 || coded_width == 0 || coded_height == 0 || subs.is_empty() {
            return None;
        }
        let mut ordered: Vec<(u64, u64, u32)> = subs
            .iter()
            .filter_map(|sub| {
                let idx = sub.get("stream_index")?.as_u64()? as u32;
                let x = sub
                    .get("tile_horizontal_offset")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let y = sub
                    .get("tile_vertical_offset")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                Some((y, x, idx))
            })
            .collect();
        if ordered.len() != subs.len() {
            return None;
        }
        ordered.sort_by_key(|(y, x, _)| (*y, *x));
        Some(TileGridInfo {
            width,
            height,
            coded_width,
            coded_height,
            tile_streams: ordered.into_iter().map(|(_, _, idx)| idx).collect(),
        })
    });

    let duration_s = format_duration.or(max_stream_duration);

    Ok(MediaInfo {
        path: resolved_path,
        size_bytes,
        format_name,
        duration_s,
        bit_rate: format_bit_rate,
        streams,
        chapters: raw.chapters.len(),
        tile_grid,
        avif_density: None,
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
                    | "jpegxl_anim"
                    | "jxl_pipe"
                    | "webp_anim"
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
                || token.ends_with("_anim")
        })
}

/// Fallback category classification from the file extension when stream metadata is unavailable
/// or incomplete.
pub fn classify_by_extension(path: &str) -> Category {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "jpg" | "jpeg" | "png" | "webp" | "avif" | "bmp" | "gif" | "tif" | "tiff" | "heic"
        | "heif" | "jxl" | "ico" => Category::Image,
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "m4v" | "wmv" | "flv" | "mpeg" | "mpg"
        | "ts" | "mts" | "m2ts" | "3gp" | "ogv" => Category::Video,
        "mp3" | "flac" | "wav" | "ogg" | "opus" | "m4a" | "aac" | "wma" | "aiff" | "alac"
        | "ape" | "ac3" => Category::Audio,
        _ => Category::Other,
    }
}

pub(crate) fn is_known_document_or_text_extension(path: &str) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    matches!(
        ext.as_str(),
        "txt"
            | "md"
            | "markdown"
            | "csv"
            | "tsv"
            | "json"
            | "jsonl"
            | "xml"
            | "yaml"
            | "yml"
            | "ini"
            | "cfg"
            | "conf"
            | "log"
            | "nfo"
            | "bat"
            | "cmd"
            | "ps1"
            | "sh"
            | "c"
            | "cc"
            | "cpp"
            | "cxx"
            | "h"
            | "hh"
            | "hpp"
            | "hxx"
            | "ipp"
            | "mm"
            | "py"
            | "js"
            | "jsx"
            | "tsx"
            | "rs"
            | "toml"
            | "cmake"
            | "patch"
            | "po"
            | "qml"
            | "qrc"
            | "ui"
            | "xsd"
            | "rc"
            | "kcfg"
            | "knsrc"
            | "notifyrc"
            | "desktop"
            | "plist"
            | "license"
            | "kdenlive"
            | "kdenlivetitle"
            | "otio"
            | "html"
            | "htm"
            | "css"
            | "sql"
            | "srt"
            | "ass"
            | "ssa"
            | "vtt"
            | "pdf"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "odt"
            | "ods"
            | "odp"
            | "rtf"
            | "svg"
    )
}

fn is_pseudo_video_or_text_format(format_name: &str, streams: &[StreamInfo]) -> bool {
    let has_pseudo_fmt = format_name
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|token| {
            matches!(
                token.as_str(),
                "tty" | "ansi" | "bin" | "xbin" | "adf" | "idf" | "data" | "lavfi"
            )
        });
    if has_pseudo_fmt {
        return true;
    }

    let non_attached_videos: Vec<&StreamInfo> = streams
        .iter()
        .filter(|s| s.codec_type.eq_ignore_ascii_case("video") && !s.attached_pic)
        .collect();

    !non_attached_videos.is_empty()
        && non_attached_videos.iter().all(|s| {
            s.codec_name
                .as_deref()
                .map(|c| c.trim().to_ascii_lowercase())
                .is_some_and(|c| matches!(c.as_str(), "ansi" | "bin_data" | "text" | "bintext" | "xbin"))
        })
}

/// Spec 4.1 category classification:
/// - Document / plain-text extensions and `tty`/`ansi` pseudo-video streams: `Other`.
/// - Image: recognized by `format_name` (`image2`, `png_pipe`, `jpeg_pipe`, `webp_pipe`, ...) or
///   single-frame video stream without audio.
/// - Video: non-`attached_pic` video stream with duration > 0.
/// - Audio: audio stream(s) only (embedded `attached_pic` cover art does not turn audio into video).
/// - Other: falls back to `classify_by_extension(&info.path)`.
pub fn classify(info: &MediaInfo) -> Category {
    if is_known_document_or_text_extension(&info.path) {
        return Category::Other;
    }

    if is_pseudo_video_or_text_format(&info.format_name, &info.streams) {
        return Category::Other;
    }

    let has_audio = info
        .streams
        .iter()
        .any(|s| s.codec_type.eq_ignore_ascii_case("audio"));

    if !has_audio && (is_image_format_name(&info.format_name) || animated_avif_stream_ordinal(info).is_some()) {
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
        return classify_by_extension(&info.path);
    }

    if has_audio {
        return Category::Audio;
    }

    classify_by_extension(&info.path)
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

fn scale_to_long_side(
    w: u32,
    h: u32,
    target_long: u32,
    allow_upscale: bool,
) -> Option<(u32, u32)> {
    if w == 0 || h == 0 || target_long < 2 {
        return None;
    }
    let long = w.max(h);
    let short = w.min(h);
    if !allow_upscale && target_long >= long {
        return None;
    }

    let target_long = (target_long / 2) * 2;
    let raw_short = (short as f64) * (target_long as f64) / (long as f64);
    let mut target_short = ((raw_short / 2.0).round() as u32).saturating_mul(2);
    if target_short < 2 {
        target_short = 2;
    }
    if !allow_upscale && target_short > short {
        target_short = ((short / 2) * 2).max(2);
    }

    let (new_w, new_h) = if w >= h {
        (target_long, target_short)
    } else {
        (target_short, target_long)
    };

    if new_w == w && new_h == h {
        None
    } else if !allow_upscale && new_w >= w && new_h >= h {
        None
    } else {
        Some((new_w, new_h))
    }
}

/// Spec 4.3 scale calculation:
/// - Classes measured by long side: 3840 / 2560 / 1920 / 1600 / 1280 / 960.
/// - Never upscales unless `scale_target_with_upscale(..., true)` is used.
/// - Fixed classes and step-down use even dimensions for video. The image ceiling
///   uses the exact maximum side and rounds the other side to the nearest pixel.
/// - `StepDown`: maps nearest tier down 1 step; below 720p stays unchanged (`None`).
pub fn scale_target(w: u32, h: u32, mode: ScaleMode) -> Option<(u32, u32)> {
    scale_target_with_upscale(w, h, mode, false)
}

pub fn scale_target_with_upscale(
    w: u32,
    h: u32,
    mode: ScaleMode,
    allow_upscale: bool,
) -> Option<(u32, u32)> {
    if w == 0 || h == 0 {
        return None;
    }
    let long = w.max(h);
    match mode {
        ScaleMode::Original => None,
        ScaleMode::MaxPixels(max) => {
            if !(64..=8192).contains(&max) || long <= max {
                return None;
            }
            let short = (u64::from(w.min(h)) * u64::from(max) + u64::from(long) / 2)
                / u64::from(long);
            let short = (short as u32).max(1);
            Some(if w >= h { (max, short) } else { (short, max) })
        }
        ScaleMode::MaxClass(class) => {
            let max_long = class.long_side();
            if (!allow_upscale && long <= max_long) || long == max_long {
                None
            } else {
                scale_to_long_side(w, h, max_long, allow_upscale)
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
            scale_to_long_side(w, h, target_long, false)
        }
    }
}

/// Spec 4.3 rule 8:
/// Checks if `MediaInfo` has bitmap subtitles (PGS/VobSub/DVB/XSUB) or attachment streams.
pub fn has_bitmap_subs_or_attachments(info: &MediaInfo) -> bool {
    info.streams.iter().any(|s| s.codec_type == "attachment" || is_bitmap_subtitle(s))
}

pub fn is_bitmap_subtitle(stream: &StreamInfo) -> bool {
    stream.codec_type == "subtitle" && matches!(stream.codec_name.as_deref(),
        Some("hdmv_pgs_subtitle" | "pgssub" | "dvd_subtitle" | "dvdsub" | "dvb_subtitle" | "dvbsub" | "xsub"))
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

fn fallback_probe_result(path: &str, size_bytes: u64, category: Category) -> ProbeResult {
    ProbeResult {
        info: MediaInfo {
            path: Path::new(path).to_string_lossy().into_owned(),
            size_bytes,
            format_name: String::new(),
            duration_s: None,
            bit_rate: None,
            streams: Vec::new(),
            chapters: 0,
            tile_grid: None,
            avif_density: None,
        },
        category,
    }
}

#[tauri::command]
pub async fn probe_file(_app: tauri::AppHandle, path: String, request_id: Option<String>) -> Result<ProbeResult, MediaError> {
    let Some(id) = request_id else {
        return probe_file_inner(path).await;
    };
    let (cancel, receiver) = oneshot::channel();
    active_probes().lock().map_err(|_| MediaError::Execution("Probe registry unavailable".into()))?
        .insert(id.clone(), cancel);
    let result = tokio::select! {
        result = probe_file_inner(path) => result,
        _ = receiver => Err(MediaError::Execution("File analysis cancelled".into())),
    };
    if let Ok(mut probes) = active_probes().lock() {
        probes.remove(&id);
    }
    result
}

async fn probe_file_inner(path: String) -> Result<ProbeResult, MediaError> {
    let file_meta = tokio::fs::metadata(&path).await?;
    let ext_cat = classify_by_extension(&path);
    let extension = Path::new(&path).extension().and_then(|value| value.to_str())
        .unwrap_or_default().to_ascii_lowercase();
    if cfg!(feature = "public-edition") && matches!(extension.as_str(), "heic" | "heif" | "hif" | "heics" | "heifs" | "hevc" | "h265") {
        return Ok(fallback_probe_result(&path, file_meta.len(), Category::Other));
    }
    if is_known_document_or_text_extension(&path) {
        return Ok(fallback_probe_result(&path, file_meta.len(), Category::Other));
    }

    let ffprobe_bin = match crate::media::resolve_media_sidecar("ffprobe") {
        Ok(bin) => bin,
        Err(err) => {
            if ext_cat != Category::Other {
                return Ok(fallback_probe_result(&path, file_meta.len(), ext_cat));
            }
            return Err(err);
        }
    };

    let mut cmd = tokio::process::Command::new(&ffprobe_bin);
    crate::media::configure_tokio_no_window(&mut cmd);
    cmd.kill_on_drop(true).args([
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "-show_stream_groups",
        "-show_chapters",
        &path,
    ]);

    let output = match tokio::time::timeout(std::time::Duration::from_secs(20), cmd.output())
        .await.map_err(|_| MediaError::Execution("ffprobe timed out".into()))? {
        Ok(out) => out,
        Err(err) => {
            if ext_cat != Category::Other {
                return Ok(fallback_probe_result(&path, file_meta.len(), ext_cat));
            }
            return Err(MediaError::Execution(err.to_string()));
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
        if ext_cat != Category::Other {
            crate::error_log::append_entry(
                "WARN",
                "media::probe",
                Some(&path),
                Some(&format!("ffprobe -v quiet -print_format json ... \"{path}\"")),
                &format!("ffprobe retornou {:?}: {}", output.status.code(), stderr.trim()),
            );
            return Ok(fallback_probe_result(&path, file_meta.len(), ext_cat));
        }
        return Err(MediaError::FfprobeFailed {
            code: output.status.code(),
            stderr,
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut info = match parse_ffprobe_json(&path, &stdout) {
        Ok(parsed) => parsed,
        Err(err) => {
            if ext_cat != Category::Other {
                return Ok(fallback_probe_result(&path, file_meta.len(), ext_cat));
            }
            return Err(err);
        }
    };
    if info.size_bytes == 0 {
        info.size_bytes = file_meta.len();
    }
    if info.path.is_empty() {
        info.path = Path::new(&path).to_string_lossy().into_owned();
    }
    enrich_webp_probe_info(&mut info);
    enrich_gif_probe_info(&mut info);
    let category = if cfg!(feature = "public-edition")
        && info.streams.iter().any(|stream| stream.codec_name.as_deref() == Some("hevc"))
    {
        Category::Other
    } else {
        classify(&info)
    };
    if category == Category::Image && extension == "avif" {
        info.avif_density = super::avif_density::assess(&info, &stdout).await;
    }
    if category == Category::Video {
        if let Some(stream) = info.streams.iter_mut().find(|s| s.codec_type == "video" && !s.attached_pic && s.fps.is_none()) {
            // r_frame_rate can describe the timestamp grid (e.g. 120 Hz for 24 fps).
            // Read timestamps without decoding, bounded even on long VFR recordings.
            let mut sample = tokio::process::Command::new(&ffprobe_bin);
            crate::media::configure_tokio_no_window(&mut sample);
            sample.kill_on_drop(true).args(["-v", "error", "-select_streams", &stream.index.to_string(),
                "-read_intervals", "%+#120", "-show_entries", "packet=pts_time", "-of", "csv=p=0", &path]);
            if let Ok(Ok(out)) = tokio::time::timeout(std::time::Duration::from_secs(2), sample.output()).await {
                let mut times: Vec<f64> = String::from_utf8_lossy(&out.stdout).lines()
                    .filter_map(|line| line.split(',').next()?.trim().parse::<f64>().ok())
                    .filter(|v| v.is_finite()).collect();
                times.sort_by(f64::total_cmp);
                times.dedup();
                if times.len() >= 2 {
                    stream.fps = Some((times.len()-1) as f64 / (times[times.len()-1] - times[0]));
                }
            }
        }
    }

    Ok(ProbeResult { info, category })
}

fn read_u24_le(bytes: &[u8], offset: usize) -> u32 {
    if offset + 3 > bytes.len() {
        return 0;
    }
    (bytes[offset] as u32)
        | ((bytes[offset + 1] as u32) << 8)
        | ((bytes[offset + 2] as u32) << 16)
}

/// Inspects a WebP RIFF container for `VP8X` canvas dimensions and `ANMF` animation frames.
/// Returns `Some((width, height, frame_count, duration_s))`.
pub fn inspect_webp_riff(path: &Path) -> Option<(u32, u32, u64, Option<f64>)> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return None;
    }
    let mut width = 0u32;
    let mut height = 0u32;
    let mut frame_count = 0u64;
    let mut total_dur_ms = 0u64;
    let mut pos = 12usize;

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
        if fourcc == b"VP8X" && sz >= 10 {
            width = 1 + read_u24_le(&bytes, payload + 4);
            height = 1 + read_u24_le(&bytes, payload + 7);
        } else if fourcc == b"ANMF" && sz > 16 {
            frame_count += 1;
            let dur = read_u24_le(&bytes, payload + 12) as u64;
            total_dur_ms += if dur == 0 { 40 } else { dur };
        }
        pos = payload + sz + (sz % 2);
    }

    if width == 0 || height == 0 {
        return None;
    }
    let frames = frame_count.max(1);
    let dur_s = if frame_count > 1 && total_dur_ms > 0 {
        Some((total_dur_ms as f64) / 1000.0)
    } else {
        None
    };
    Some((width, height, frames, dur_s))
}

pub fn is_animated_webp_file(path: &Path) -> bool {
    let is_webp_ext = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("webp"));
    if !is_webp_ext {
        return false;
    }
    inspect_webp_riff(path).is_some_and(|(_, _, frames, _)| frames > 1)
}

/// Extracts `ANMF` frames from an animated WebP file as standalone `.webp` files in `out_dir`.
/// Returns `Some((frame_paths, fps))` when 2+ frames are extracted.
pub fn extract_webp_anmf_frames(
    path: &Path,
    out_dir: &Path,
    max_frames: Option<usize>,
) -> Option<(Vec<std::path::PathBuf>, f64)> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return None;
    }
    let mut frame_paths = Vec::new();
    let mut total_dur_ms = 0u64;
    let mut pos = 12usize;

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
        if fourcc == b"ANMF" && sz > 16 {
            let w_minus_1 = &bytes[payload + 6..payload + 9];
            let h_minus_1 = &bytes[payload + 9..payload + 12];
            let dur = read_u24_le(&bytes, payload + 12) as u64;
            total_dur_ms += if dur == 0 { 40 } else { dur };

            let frame_data = &bytes[payload + 16..payload + sz];
            let has_alph = frame_data.len() >= 4 && &frame_data[0..4] == b"ALPH";
            let vp8x_len = if has_alph { 18usize } else { 0usize };
            let riff_size = (4 + vp8x_len + frame_data.len()) as u32;
            let mut single = Vec::with_capacity(8 + riff_size as usize);
            single.extend_from_slice(b"RIFF");
            single.extend_from_slice(&riff_size.to_le_bytes());
            single.extend_from_slice(b"WEBP");
            if has_alph {
                single.extend_from_slice(b"VP8X");
                single.extend_from_slice(&10u32.to_le_bytes());
                single.extend_from_slice(&[0x10, 0, 0, 0]);
                single.extend_from_slice(w_minus_1);
                single.extend_from_slice(h_minus_1);
            }
            single.extend_from_slice(frame_data);

            let idx = frame_paths.len() + 1;
            let fpath = out_dir.join(format!("frame_{idx:04}.webp"));
            std::fs::write(&fpath, &single).ok()?;
            frame_paths.push(fpath);
            if let Some(limit) = max_frames {
                if frame_paths.len() >= limit {
                    break;
                }
            }
        }
        pos = payload + sz + (sz % 2);
    }

    if frame_paths.is_empty() {
        return None;
    }
    let avg_dur_ms = (total_dur_ms as f64) / (frame_paths.len() as f64);
    let fps = (1000.0 / avg_dur_ms.max(10.0)).clamp(1.0, 60.0);
    Some((frame_paths, fps))
}

fn enrich_webp_probe_info(info: &mut MediaInfo) {
    let is_webp = Path::new(&info.path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("webp"))
        || info.format_name.contains("webp");
    if !is_webp {
        return;
    }
    let Some((w, h, frames, dur_s)) = inspect_webp_riff(Path::new(&info.path)) else {
        return;
    };
    if frames > 1 && info.duration_s.is_none() {
        info.duration_s = dur_s;
    }
    if let Some(vs) = info
        .streams
        .iter_mut()
        .find(|s| s.codec_type.eq_ignore_ascii_case("video"))
    {
        if vs.width.unwrap_or(0) == 0 {
            vs.width = Some(w);
        }
        if vs.height.unwrap_or(0) == 0 {
            vs.height = Some(h);
        }
        if frames > 1 {
            vs.nb_frames = Some(frames);
        }
    }
}

fn enrich_gif_probe_info(info: &mut MediaInfo) {
    let is_gif = Path::new(&info.path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("gif"))
        || info.format_name.split(',').any(|t| t.trim().eq_ignore_ascii_case("gif"));
    if !is_gif {
        return;
    }
    let needs_frame_check = info
        .streams
        .iter()
        .find(|s| s.codec_type.eq_ignore_ascii_case("video"))
        .is_some_and(|s| s.nb_frames.unwrap_or(0) <= 1);
    if !needs_frame_check {
        return;
    }
    let Ok(file) = std::fs::File::open(&info.path) else {
        return;
    };
    let reader = std::io::BufReader::new(file);
    let Ok(dec) = image::codecs::gif::GifDecoder::new(reader) else {
        return;
    };
    use image::AnimationDecoder;
    let count = dec.into_frames().take(2).count() as u64;
    if count > 0 {
        if let Some(vs) = info
            .streams
            .iter_mut()
            .find(|s| s.codec_type.eq_ignore_ascii_case("video"))
        {
            vs.nb_frames = Some(count);
        }
    }
}

fn thumbnail_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn thumbnail_semaphore() -> &'static tokio::sync::Semaphore {
    static SEM: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    SEM.get_or_init(|| tokio::sync::Semaphore::new(3))
}

#[tauri::command]
pub async fn get_media_thumbnail(
    path: String,
    category: Category,
) -> Result<Option<String>, String> {
    if category == Category::Other {
        return Ok(None);
    }
    if let Ok(guard) = thumbnail_cache().lock() {
        if let Some(cached) = guard.get(&path) {
            return Ok(cached.clone());
        }
    }

    let _permit = thumbnail_semaphore()
        .acquire()
        .await
        .map_err(|e| e.to_string())?;

    if let Ok(guard) = thumbnail_cache().lock() {
        if let Some(cached) = guard.get(&path) {
            return Ok(cached.clone());
        }
    }

    let ffmpeg_bin = crate::media::resolve_media_sidecar("ffmpeg").map_err(|e| e.to_string())?;
    let temp_dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let out_jpg = temp_dir.path().join("thumb.jpg");
    let out_str = out_jpg.to_string_lossy().into_owned();

    // If animated WebP, extract first ANMF frame so ffmpeg can decode it cleanly
    let input_for_ffmpeg = if category == Category::Image && is_animated_webp_file(Path::new(&path)) {
        if let Some((frames, _)) = extract_webp_anmf_frames(Path::new(&path), temp_dir.path(), Some(1)) {
            frames[0].to_string_lossy().into_owned()
        } else {
            path.clone()
        }
    } else {
        path.clone()
    };

    let mut cmd = tokio::process::Command::new(&ffmpeg_bin);
    crate::media::configure_tokio_no_window(&mut cmd);
    cmd.kill_on_drop(true).args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-i",
        &input_for_ffmpeg,
        "-an",
        "-frames:v",
        "1",
        "-vf",
        "scale=80:80:force_original_aspect_ratio=increase,crop=80:80",
        "-c:v",
        "mjpeg",
        "-q:v",
        "6",
        &out_str,
    ]);

    let _ = tokio::time::timeout(std::time::Duration::from_secs(6), cmd.output()).await;
    let result = std::fs::read(&out_jpg)
        .ok()
        .filter(|b| !b.is_empty())
        .map(|bytes| {
            let b64 = crate::media::encoder::base64_encode(&bytes);
            format!("data:image/jpeg;base64,{b64}")
        });

    if let Ok(mut guard) = thumbnail_cache().lock() {
        guard.insert(path, result.clone());
    }
    Ok(result)
}

fn is_technical_metadata_tag(key: &str, value: &serde_json::Value) -> bool {
    let lower = key.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "major_brand"
            | "minor_version"
            | "compatible_brands"
            | "encoder"
            | "vendor_id"
            | "duration"
            | "timecode"
            | "rotate"
            | "bps"
            | "lavf"
    ) || lower.starts_with("_statistics_")
        || lower.starts_with("number_of_")
        || lower.starts_with("bps-")
        || lower.starts_with("duration-")
        || (lower == "language" && matches!(value.as_str(), Some("und" | "unk" | "")))
        || (lower == "handler_name"
            && value.as_str().is_some_and(|v| {
                v.ends_with("Handler")
                    || v.contains("Media Handler")
                    || v.starts_with("ISO Media file")
                    || v == "Core Media Audio"
                    || v == "Core Media Video"
            }))
}

pub(crate) fn verify_metadata_report_json(
    path: &str,
    report: &serde_json::Value,
    overrides: &std::collections::HashMap<String, String>,
) -> Result<bool, MediaError> {
    let opus = report["format"]["format_name"] == "ogg";
    let is_avif = path.to_ascii_lowercase().ends_with(".avif")
        || report["format"]["tags"]["major_brand"].as_str() == Some("avif");
    let image_tags: super::estimate::MetadataOverrides =
        serde_json::from_value(serde_json::to_value(overrides)?)?;
    let clean = |entry: &serde_json::Value, allow_overrides: bool, allow_avif_stream_title: bool| {
        entry.get("tags").and_then(serde_json::Value::as_object).is_none_or(|tags| {
            tags.iter().all(|(key, value)| {
                (key == "XML:com.adobe.xmp" && value.as_str().is_some_and(|v| super::image_metadata::matches_png_xmp(&image_tags, v)))
                    || (entry["codec_type"] == "attachment" && matches!(key.as_str(), "filename" | "mimetype"))
                    || (allow_avif_stream_title && key == "title" && matches!(value.as_str(), Some("Color" | "Alpha")))
                    || is_technical_metadata_tag(key, value)
                    || (allow_overrides
                        && overrides
                            .iter()
                            .any(|(name, expected)| name.eq_ignore_ascii_case(key) && value.as_str() == Some(expected.as_str())))
            })
        })
    };
    Ok(report.get("format").is_some_and(|entry| clean(entry, true, false))
        && ["streams", "chapters"].into_iter().all(|section| {
            report.get(section).and_then(serde_json::Value::as_array)
                .is_none_or(|entries| entries.iter().all(|entry| clean(entry, opus && entry["codec_name"] == "opus", is_avif && section == "streams")))
        }))
}

#[tauri::command]
pub async fn verify_output_metadata(path: String, overrides: std::collections::HashMap<String, String>) -> Result<bool, MediaError> {
    let bin = crate::media::resolve_media_sidecar("ffprobe")?;
    let mut command = tokio::process::Command::new(bin);
    crate::media::configure_tokio_no_window(&mut command);
    command.kill_on_drop(true).args([
        "-v", "error", "-of", "json", "-show_format", "-show_streams", "-show_chapters", &path,
    ]);
    let output = tokio::time::timeout(std::time::Duration::from_secs(20), command.output())
        .await.map_err(|_| MediaError::Execution("Metadata verification timed out".into()))??;
    if !output.status.success() {
        return Ok(false);
    }
    let report: serde_json::Value = serde_json::from_slice(&output.stdout)?;
    verify_metadata_report_json(&path, &report, &overrides)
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
    fn txt_repeated_sample_with_tty_ansi_stream_is_classified_as_other() {
        let tty_json = r#"{
            "streams": [
                {
                    "index": 0,
                    "codec_type": "video",
                    "codec_name": "ansi",
                    "width": 640,
                    "height": 400,
                    "avg_frame_rate": "25/1",
                    "r_frame_rate": "25/1",
                    "disposition": { "attached_pic": 0 }
                }
            ],
            "chapters": [],
            "format": { "format_name": "tty", "duration": "1.600000", "size": "143360" }
        }"#;
        let info = parse_ffprobe_json("amostra.txt", tty_json).unwrap();
        assert_eq!(classify(&info), Category::Other);
        assert_eq!(info.streams[0].fps, Some(25.0));

        // Even with a generic or empty extension, tty + ansi pseudo-video must not become Video
        let pseudo_only = parse_ffprobe_json("amostra_sem_ext", tty_json).unwrap();
        assert_eq!(classify(&pseudo_only), Category::Other);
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
        // Never upscale by default
        assert_eq!(
            scale_target(1280, 720, ScaleMode::MaxClass(ScaleClass::P1080)),
            None
        );
        // Upscale explicitly allowed
        assert_eq!(
            scale_target_with_upscale(854, 480, ScaleMode::MaxClass(ScaleClass::P1080), true),
            Some((1920, 1080))
        );
        assert_eq!(
            scale_target_with_upscale(854, 480, ScaleMode::MaxClass(ScaleClass::P540), true),
            Some((960, 540))
        );
    }

    #[test]
    fn photo_pixel_ceiling_caps_both_orientations_and_never_enlarges() {
        assert_eq!(scale_target(6000, 6000, ScaleMode::MaxPixels(4000)), Some((4000, 4000)));
        assert_eq!(scale_target(6000, 4000, ScaleMode::MaxPixels(4001)), Some((4001, 2667)));
        assert_eq!(scale_target(4000, 6000, ScaleMode::MaxPixels(4001)), Some((2667, 4001)));
        assert_eq!(scale_target_with_upscale(800, 600, ScaleMode::MaxPixels(4000), true), None);
        assert_eq!(scale_target(4000, 2700, ScaleMode::MaxPixels(4000)), None);
        assert_eq!(scale_target(6000, 4000, ScaleMode::MaxPixels(0)), None);
    }

    #[test]
    fn test_classify_by_extension_and_fallback() {
        assert_eq!(classify_by_extension("clip.MP4"), Category::Video);
        assert_eq!(classify_by_extension("C:\\Videos\\movie.mkv"), Category::Video);
        assert_eq!(classify_by_extension("photo.PNG"), Category::Image);
        assert_eq!(classify_by_extension("pic.jpeg"), Category::Image);
        assert_eq!(classify_by_extension("song.flac"), Category::Audio);
        assert_eq!(classify_by_extension("voice.opus"), Category::Audio);
        assert_eq!(classify_by_extension("report.pdf"), Category::Other);
        assert_eq!(classify_by_extension("noext"), Category::Other);
        assert!(is_known_document_or_text_extension("editor.CPP"));
        assert!(is_known_document_or_text_extension("project.kdenlive"));
        assert!(!is_known_document_or_text_extension("image.pgm"));
        assert!(!is_known_document_or_text_extension("footage.ts"));

        let fb = fallback_probe_result("video.mp4", 12345, Category::Video);
        assert_eq!(fb.category, Category::Video);
        assert_eq!(fb.info.size_bytes, 12345);
        assert_eq!(classify(&fb.info), Category::Video);
    }

    #[test]
    fn test_technical_metadata_whitelist_allows_muxer_stats_and_rejects_user_tags() {
        assert!(is_technical_metadata_tag("encoder", &serde_json::json!("Lavf61.1.100")));
        assert!(is_technical_metadata_tag("_STATISTICS_TAGS", &serde_json::json!("BPS DURATION")));
        assert!(is_technical_metadata_tag("NUMBER_OF_FRAMES-eng", &serde_json::json!("1200")));
        assert!(is_technical_metadata_tag("BPS", &serde_json::json!("450000")));
        assert!(is_technical_metadata_tag("handler_name", &serde_json::json!("ISO Media file produced by Google Inc.")));
        assert!(is_technical_metadata_tag("language", &serde_json::json!("und")));
        assert!(!is_technical_metadata_tag("artist", &serde_json::json!("Pedro")));
        assert!(!is_technical_metadata_tag("comment", &serde_json::json!("Private note")));
        assert!(!is_technical_metadata_tag("location", &serde_json::json!("-23.55,-46.63")));
    }

    #[test]
    fn avif_stream_color_alpha_titles_allowed_in_metadata_verification() {
        let overrides = std::collections::HashMap::new();
        let clean_avif = serde_json::json!({
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "tags": { "major_brand": "avif" } },
            "streams": [
                { "codec_type": "video", "tags": { "title": "Color" } },
                { "codec_type": "video", "tags": { "title": "Alpha" } }
            ],
            "chapters": []
        });
        assert!(verify_metadata_report_json("out.avif", &clean_avif, &overrides).unwrap());

        let dirty_stream_title = serde_json::json!({
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "tags": { "major_brand": "avif" } },
            "streams": [{ "codec_type": "video", "tags": { "title": "Secret" } }],
            "chapters": []
        });
        assert!(!verify_metadata_report_json("out.avif", &dirty_stream_title, &overrides).unwrap());

        let dirty_user_tag = serde_json::json!({
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "tags": { "major_brand": "avif", "artist": "Pedro" } },
            "streams": [{ "codec_type": "video", "tags": { "title": "Color" } }],
            "chapters": []
        });
        assert!(!verify_metadata_report_json("out.avif", &dirty_user_tag, &overrides).unwrap());

        let non_avif = serde_json::json!({
            "format": { "format_name": "matroska,webm" },
            "streams": [{ "codec_type": "video", "tags": { "title": "Color" } }],
            "chapters": []
        });
        assert!(!verify_metadata_report_json("out.mkv", &non_avif, &overrides).unwrap());
    }

    #[test]
    fn parses_tile_grid_stream_groups_and_classifies_svg_as_other() {
        let json = serde_json::json!({
            "format": { "format_name": "mov,mp4,m4a,3gp,3g2,mj2", "size": "2832865" },
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "hevc", "width": 512, "height": 512, "pix_fmt": "yuvj420p" },
                { "index": 1, "codec_type": "video", "codec_name": "hevc", "width": 512, "height": 512, "pix_fmt": "yuvj420p" },
                { "index": 2, "codec_type": "video", "codec_name": "hevc", "width": 512, "height": 512, "pix_fmt": "yuvj420p" },
                { "index": 3, "codec_type": "video", "codec_name": "hevc", "width": 512, "height": 512, "pix_fmt": "yuvj420p" },
                { "index": 4, "codec_type": "video", "codec_name": "hevc", "width": 500, "height": 400, "pix_fmt": "gray" }
            ],
            "stream_groups": [{
                "index": 0,
                "type": "Tile Grid",
                "components": [{
                    "coded_width": 1024,
                    "coded_height": 1024,
                    "width": 1000,
                    "height": 800,
                    "subcomponents": [
                        { "stream_index": 3, "tile_horizontal_offset": 512, "tile_vertical_offset": 512 },
                        { "stream_index": 0, "tile_horizontal_offset": 0, "tile_vertical_offset": 0 },
                        { "stream_index": 2, "tile_horizontal_offset": 0, "tile_vertical_offset": 512 },
                        { "stream_index": 1, "tile_horizontal_offset": 512, "tile_vertical_offset": 0 }
                    ]
                }]
            }],
            "chapters": []
        });
        let info = parse_ffprobe_json("wall.heic", &json.to_string()).unwrap();
        let grid = info.tile_grid.as_ref().expect("tile grid parsed");
        assert_eq!((grid.width, grid.height), (1000, 800));
        assert_eq!(grid.tile_streams, vec![0, 1, 2, 3]);
        assert_eq!(info.effective_image_dimensions(), Some((1000, 800)));

        let svg = parse_ffprobe_json(
            "sample-2.svg",
            r#"{"format":{"format_name":"svg_pipe","size":"1072"},"streams":[{"index":0,"codec_type":"video","codec_name":"svg","width":0,"height":0}],"chapters":[]}"#,
        )
        .unwrap();
        assert_eq!(classify(&svg), Category::Other);

        // FFmpeg 9.1 reports animated WebP and JXL as webp_anim / jpegxl_anim
        let webp_anim = parse_ffprobe_json(
            "animated-webp-3.webp",
            r#"{"format":{"format_name":"webp_anim","duration":"1.500000","size":"2058520"},"streams":[{"index":0,"codec_type":"video","codec_name":"webp_anim","width":1280,"height":531}],"chapters":[]}"#,
        )
        .unwrap();
        assert_eq!(classify(&webp_anim), Category::Image);

        let jxl_anim = parse_ffprobe_json(
            "anim-icos.jxl",
            r#"{"format":{"format_name":"jpegxl_anim","duration":"2.000000","size":"50000"},"streams":[{"index":0,"codec_type":"video","codec_name":"jpegxl_anim","width":512,"height":512}],"chapters":[]}"#,
        )
        .unwrap();
        assert_eq!(classify(&jxl_anim), Category::Image);
    }
}
