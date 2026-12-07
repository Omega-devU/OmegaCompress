use super::probe::MediaInfo;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AvifDensity {
    Efficient,
    Sample,
    Recompress,
}

// 2024 HTTP Archive, WebM Project. Larger of desktop/mobile P90, in hundredths
// of a bit per pixel. The first ten buckets span 0.1 MP, then one MP up to 13.
const P90: [u16; 23] = [
    883, 216, 187, 162, 165, 160, 162, 142, 170, 156, 121, 126, 98, 92, 103, 89, 75, 91, 65, 84,
    111, 111, 66,
];

fn classify_size(pixels: u64, bytes: u64) -> Option<AvifDensity> {
    if pixels == 0 || bytes == 0 {
        return None;
    }
    let index = if pixels <= 1_000_000 {
        (pixels - 1) / 100_000
    } else {
        9 + (pixels - 1) / 1_000_000
    };
    let p90 = u128::from(P90[index.min(22) as usize]);
    let trigger_tenths = (p90 * 3).div_ceil(20);
    let bits = u128::from(bytes) * 8;
    let area = u128::from(pixels);
    Some(if bits * 10 >= trigger_tenths * area {
        AvifDensity::Recompress
    } else if bits * 100 > p90 * area {
        AvifDensity::Sample
    } else {
        AvifDensity::Efficient
    })
}

pub async fn assess(info: &MediaInfo, probe_json: &str) -> Option<AvifDensity> {
    let [stream] = info.streams.as_slice() else {
        return None;
    };
    if stream.codec_name.as_deref() != Some("av1")
        || stream.attached_pic
        || stream.nb_frames != Some(1)
        || info.tile_grid.is_some()
        || !matches!(
            stream.pix_fmt.as_deref(),
            Some(
                "yuv420p"
                    | "yuv422p"
                    | "yuv444p"
                    | "yuvj420p"
                    | "yuvj422p"
                    | "yuvj444p"
                    | "yuv420p10le"
                    | "yuv422p10le"
                    | "yuv444p10le"
                    | "yuv420p12le"
                    | "yuv422p12le"
                    | "yuv444p12le"
                    | "gbrp"
                    | "gbrp10le"
                    | "gbrp12le"
            )
        )
    {
        return None;
    }
    let raw: Value = serde_json::from_str(probe_json).ok()?;
    let tags = &raw["format"]["tags"];
    let transfer = raw["streams"][0]["color_transfer"].as_str();
    let is_hdr_transfer = matches!(transfer, Some("smpte2084" | "arib-std-b67"));
    let is_supported_transfer = transfer.is_none()
        || matches!(
            transfer,
            Some("unknown" | "bt709" | "iec61966-2-1" | "smpte170m" | "gamma22" | "gamma28" | "bt2020-10" | "bt2020-12")
        );
    if tags["major_brand"] != "avif"
        || tags["compatible_brands"].as_str()?.contains("avis")
        || !raw["stream_groups"].as_array()?.is_empty()
        || is_hdr_transfer
        || !is_supported_transfer
    {
        return None;
    }
    let pixels = u64::from(stream.width?) * u64::from(stream.height?);
    // Inspect one compressed packet without decoding pixels. Its size excludes ICC,
    // EXIF and thumbnails. Lossless frames (base_q_idx == 0) are classified by size
    // so heavy lossless/12-bit/RGB AVIF files can be re-optimized when beneficial.
    let bin = super::resolve_media_sidecar("ffmpeg").ok()?;
    let mut cmd = tokio::process::Command::new(bin);
    super::configure_tokio_no_window(&mut cmd);
    let out = tokio::time::timeout(
        Duration::from_secs(2),
        cmd.kill_on_drop(true)
            .args([
                "-nostdin",
                "-hide_banner",
                "-i",
                &info.path,
                "-map",
                "0:v:0",
                "-c",
                "copy",
                "-bsf:v",
                "trace_headers",
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
            ])
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !out.status.success() {
        return None;
    }
    let trace = String::from_utf8_lossy(&out.stderr);
    let mut packet_size = None;
    let mut quantizer = None;
    let mut segmented = None;
    for line in trace.lines().filter_map(|line| {
        line.strip_prefix("[trace_headers @ ")?
            .split_once("] ")
            .map(|(_, s)| s)
    }) {
        if let Some(packet) = line.strip_prefix("Packet: ") {
            packet_size = packet.split_whitespace().next()?.parse::<u64>().ok();
        } else {
            let mut fields = line.split_whitespace();
            match fields.nth(1) {
                Some("base_q_idx") => quantizer = fields.last()?.parse::<u8>().ok(),
                Some("segmentation_enabled") => segmented = fields.last()?.parse::<u8>().ok(),
                _ => {}
            }
        }
    }
    let q = quantizer?;
    if q != 0 && segmented? != 0 {
        return None;
    }
    classify_size(pixels, packet_size?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avif_resolution_and_exact_byte_boundaries() {
        assert_eq!(
            classify_size(640_000, 129_600),
            Some(AvifDensity::Efficient)
        );
        assert_eq!(classify_size(640_000, 129_601), Some(AvifDensity::Sample));
        assert_eq!(classify_size(640_000, 199_999), Some(AvifDensity::Sample));
        assert_eq!(
            classify_size(640_000, 200_000),
            Some(AvifDensity::Recompress)
        );
        assert_eq!(
            classify_size(2_000_000, 475_000),
            Some(AvifDensity::Recompress)
        );
        assert_eq!(classify_size(2_000_001, 475_000), Some(AvifDensity::Sample));
        // Heavy 2048x2048 lossless/12-bit/RGB AVIF (~1.3 MB) triggers recompression
        assert_eq!(
            classify_size(2048 * 2048, 1_300_000),
            Some(AvifDensity::Recompress)
        );
        assert_eq!(classify_size(0, 100), None);
    }
}
