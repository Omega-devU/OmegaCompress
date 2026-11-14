use tauri_plugin_shell::ShellExt;
use tokio::sync::OnceCell;

use crate::media::MediaError;

const CANDIDATE_GPU_ENCODERS: [&str; 6] = [
    "av1_nvenc",
    "av1_qsv",
    "av1_amf",
    "hevc_nvenc",
    "hevc_qsv",
    "hevc_amf",
];

static GPU_ENCODERS_CACHE: OnceCell<Vec<String>> = OnceCell::const_new();

/// Parses `ffmpeg -hide_banner -encoders` stdout and returns candidate AV1/HEVC hardware encoders
/// compiled into the binary (`av1_nvenc`, `av1_qsv`, `av1_amf`, `hevc_nvenc`, `hevc_qsv`, `hevc_amf`).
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
        if CANDIDATE_GPU_ENCODERS.contains(&name) && !found.iter().any(|e| e == name) {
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
async fn probe_gpu_encoders(app: &tauri::AppHandle) -> Result<Vec<String>, MediaError> {
    let list_output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| MediaError::Sidecar(e.to_string()))?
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
        let nv12_args = [
            "-hide_banner",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=black:s=320x240:d=0.1",
            "-frames:v",
            "1",
            "-pix_fmt",
            "nv12",
            "-c:v",
            &encoder,
            "-f",
            "null",
            "-",
        ];
        let test_output = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| MediaError::Sidecar(e.to_string()))?
            .args(nv12_args)
            .output()
            .await
            .map_err(|e| MediaError::Execution(e.to_string()))?;

        if test_output.status.success() {
            working.push(encoder);
            continue;
        }

        let fallback_args = [
            "-hide_banner",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=black:s=320x240:d=0.1",
            "-frames:v",
            "1",
            "-c:v",
            &encoder,
            "-f",
            "null",
            "-",
        ];
        let fallback_output = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| MediaError::Sidecar(e.to_string()))?
            .args(fallback_args)
            .output()
            .await
            .map_err(|e| MediaError::Execution(e.to_string()))?;

        if fallback_output.status.success() {
            working.push(encoder);
        }
    }

    Ok(working)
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
    fn parses_compiled_av1_and_hevc_gpu_encoders_from_ffmpeg_output() {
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
 V....D hevc_nvenc           NVIDIA NVENC hevc encoder (codec hevc)
 V..... hevc_qsv             HEVC (Intel Quick Sync Video acceleration) (codec hevc)
 V....D hevc_amf             AMD AMF HEVC encoder (codec hevc)
 V....D libvpx-vp9           libvpx VP9 (codec vp9)
 A....D libopus              libopus Opus (codec opus)
"#;
        assert_eq!(
            parse_compiled_gpu_encoders(sample),
            vec![
                "av1_nvenc".to_string(),
                "av1_qsv".to_string(),
                "av1_amf".to_string(),
                "hevc_nvenc".to_string(),
                "hevc_qsv".to_string(),
                "hevc_amf".to_string(),
            ]
        );
    }

    #[test]
    fn ignores_non_video_or_unrelated_encoders() {
        let sample = " A....D libopus\n V....D libsvtav1\n V....D libx265\n";
        assert!(parse_compiled_gpu_encoders(sample).is_empty());
    }
}
