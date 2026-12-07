use std::sync::OnceLock;
use tokio::sync::OnceCell;

use crate::media::MediaError;

const CANDIDATE_GPU_ENCODERS: [&str; 12] = [
    "av1_nvenc",
    "av1_qsv",
    "av1_amf",
    "av1_vaapi",
    "hevc_nvenc",
    "hevc_qsv",
    "hevc_amf",
    "h264_nvenc",
    "h264_qsv",
    "h264_amf",
    "vp9_qsv",
    "vp9_vaapi",
];

static VAAPI_RENDER_NODE: OnceLock<String> = OnceLock::new();
static GPU_ENCODERS_CACHE: OnceCell<Vec<String>> = OnceCell::const_new();

pub(super) fn vaapi_device_args(render_node: Option<&str>) -> [String; 4] {
    let device = match render_node.or_else(|| VAAPI_RENDER_NODE.get().map(String::as_str)) {
        Some(node) => format!("vaapi=omega:{node}"),
        None => "vaapi=omega".to_string(),
    };
    ["-init_hw_device".into(), device, "-filter_hw_device".into(), "omega".into()]
}

/// Lists candidate hardware encoders from the sidecar output.
pub fn parse_compiled_gpu_encoders(encoders_stdout: &str) -> Vec<String> {
    let mut found = Vec::new();
    for line in encoders_stdout.lines() {
        let mut parts = line.split_whitespace();
        let Some(flags) = parts.next() else {
            continue;
        };
        let Some(name) = parts.next() else {
            continue;
        };
        if !flags.starts_with('V') {
            continue;
        }
        if CANDIDATE_GPU_ENCODERS.contains(&name)
            && !(cfg!(feature = "public-edition") && name.starts_with("hevc_"))
            && !found.iter().any(|e| e == name)
        {
            found.push(name.to_string());
        }
    }
    found
}

#[cfg(target_os = "macos")]
async fn probe_gpu_encoders(_app: &tauri::AppHandle) -> Result<Vec<String>, MediaError> {
    // Spec 4.1: VideoToolbox does not support AV1 encoding in FFmpeg; macOS always uses CPU.
    Ok(Vec::new())
}

#[cfg(not(target_os = "macos"))]
async fn probe_gpu_encoders(_app: &tauri::AppHandle) -> Result<Vec<String>, MediaError> {
    let ffmpeg_bin = crate::media::resolve_media_sidecar("ffmpeg")?;

    let mut list_cmd = tokio::process::Command::new(&ffmpeg_bin);
    crate::media::configure_tokio_no_window(&mut list_cmd);
    let list_output = list_cmd
        .args(["-hide_banner", "-encoders"])
        .output()
        .await
        .map_err(|e| MediaError::Execution(e.to_string()))?;

    if !list_output.status.success() {
        return Err(MediaError::FfmpegFailed {
            code: list_output.status.code(),
            stderr: String::from_utf8_lossy(&list_output.stderr).into_owned(),
        });
    }

    let stdout = String::from_utf8_lossy(&list_output.stdout);
    let candidates = parse_compiled_gpu_encoders(&stdout);
    let mut working = Vec::new();

    for encoder in candidates {
        if encoder.ends_with("_vaapi") {
            #[cfg(target_os = "linux")]
            if probe_vaapi_render_nodes(&ffmpeg_bin, &encoder).await {
                working.push(encoder);
            }
            continue;
        }
        if probe_encoder(&ffmpeg_bin, &encoder, Vec::new(), &["-pix_fmt", "nv12"]).await
            || probe_encoder(&ffmpeg_bin, &encoder, Vec::new(), &[]).await
        {
            working.push(encoder);
        }
    }

    Ok(working)
}

#[cfg(not(target_os = "macos"))]
async fn probe_encoder(
    ffmpeg: &std::path::Path,
    encoder: &str,
    device_args: Vec<String>,
    output_args: &[&str],
) -> bool {
    let mut cmd = tokio::process::Command::new(ffmpeg);
    crate::media::configure_tokio_no_window(&mut cmd);
    cmd.kill_on_drop(true)
        .args(["-hide_banner", "-nostdin"])
        .args(device_args)
        .args(["-f", "lavfi", "-i", "color=black:s=640x360:d=0.2", "-frames:v", "4"])
        .args(output_args)
        .args(["-c:v", encoder, "-f", "null", "-"]);
    matches!(
        tokio::time::timeout(std::time::Duration::from_secs(8), cmd.output()).await,
        Ok(Ok(output)) if output.status.success()
    )
}

#[cfg(target_os = "linux")]
async fn probe_vaapi_render_nodes(ffmpeg: &std::path::Path, encoder: &str) -> bool {
    let Ok(entries) = std::fs::read_dir("/dev/dri") else {
        return false;
    };
    let mut nodes: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("renderD"))
        .map(|entry| entry.path())
        .collect();
    nodes.sort_unstable();
    for node in nodes {
        let Some(path) = node.to_str() else { continue };
        if probe_encoder(ffmpeg, encoder, vaapi_device_args(Some(path)).to_vec(),
                         &["-vf", "format=nv12,hwupload"]).await {
            let _ = VAAPI_RENDER_NODE.set(path.to_string());
            return true;
        }
    }
    false
}

#[tauri::command]
pub async fn detect_gpu(app: tauri::AppHandle) -> Result<Vec<String>, MediaError> {
    GPU_ENCODERS_CACHE
        .get_or_try_init(|| probe_gpu_encoders(&app))
        .await
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hardware_encoders_available_in_the_edition() {
        let sample = r#"
 Encoders:
 V..... = Video
 A..... = Audio
 S..... = Subtitle
 .F.... = Frame-level multithreading
 ..S... = Slice-level multithreading
 ...X.. = Codec is experimental
 ....B. = Supports draw_horiz_band
 .....D = Supports direct rendering method 1
 ------
 V....D libsvtav1            SVT-AV1(Scalable Video Technology for AV1) encoder (codec av1)
 V....D av1_nvenc            NVIDIA NVENC AV1 encoder (codec av1)
 V....D av1_qsv              AV1 (Intel Quick Sync Video acceleration) (codec av1)
 V....D av1_amf              AMD AMF AV1 encoder (codec av1)
 V....D av1_vaapi          VA-API AV1 encoder (codec av1)
 V....D hevc_nvenc           NVIDIA NVENC hevc encoder (codec hevc)
 V..... hevc_qsv             HEVC (Intel Quick Sync Video acceleration) (codec hevc)
 V....D hevc_amf             AMD AMF HEVC encoder (codec hevc)
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)
 V..... h264_qsv             H.264 (Intel Quick Sync Video acceleration) (codec h264)
 V....D h264_amf             AMD AMF H.264 Encoder (codec h264)
 V..... vp9_qsv              VP9 (Intel Quick Sync Video acceleration) (codec vp9)
 V....D vp9_vaapi            VA-API VP9 encoder (codec vp9)
 V....D libvpx-vp9           libvpx VP9 (codec vp9)
 A....D libopus              libopus Opus (codec opus)
"#;
        let mut expected = vec!["av1_nvenc", "av1_qsv", "av1_amf", "av1_vaapi"];
        if !cfg!(feature = "public-edition") {
            expected.extend(["hevc_nvenc", "hevc_qsv", "hevc_amf"]);
        }
        expected.extend(["h264_nvenc", "h264_qsv", "h264_amf", "vp9_qsv", "vp9_vaapi"]);
        assert_eq!(parse_compiled_gpu_encoders(sample), expected);
    }

    #[test]
    fn ignores_non_video_or_unrelated_encoders() {
        let sample = " A....D libopus\n V....D libsvtav1\n V....D libx265\n";
        assert!(parse_compiled_gpu_encoders(sample).is_empty());
    }
}
