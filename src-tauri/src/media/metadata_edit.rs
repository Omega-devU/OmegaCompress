use std::{path::Path, time::Duration};

use serde::Deserialize;

use super::{
    encoder::append_metadata_overrides,
    estimate::MetadataOverrides,
    probe::{parse_ffprobe_json, MediaInfo},
    MediaError,
};

#[derive(Clone, Deserialize)]
pub struct MetadataEdit {
    pub strip: bool,
    pub fields: MetadataOverrides,
}

pub(super) fn remux_args(
    info: &MediaInfo,
    output: &Path,
    ext: &str,
    edit: &MetadataEdit,
) -> Vec<String> {
    let mut args = ["-hide_banner", "-v", "error", "-nostdin", "-y", "-i"]
        .map(str::to_owned)
        .to_vec();
    args.push(info.path.clone());
    args.extend(
        [
            "-map",
            "0",
            "-c",
            "copy",
            "-map_metadata",
            if edit.strip { "-1" } else { "0" },
        ]
        .map(str::to_owned),
    );
    if edit.strip {
        args.extend(["-map_metadata:s", "-1", "-map_chapters", "-1"].map(str::to_owned));
        // Matroska requires these fields to write existing attachments.
        for (ordinal, stream) in info
            .streams
            .iter()
            .filter(|s| s.codec_type == "attachment")
            .enumerate()
        {
            for (key, value) in [
                ("filename", &stream.attachment_name),
                ("mimetype", &stream.attachment_mime),
            ] {
                if let Some(value) = value {
                    args.extend([format!("-metadata:s:t:{ordinal}"), format!("{key}={value}")]);
                }
            }
        }
    }
    if matches!(ext, "mp4" | "mov" | "m4a") {
        args.extend(["-movflags", "+use_metadata_tags", "-write_tmcd", "0"].map(str::to_owned));
    }
    if ext == "mp3" {
        args.extend(["-id3v2_version", "3"].map(str::to_owned));
    }
    append_metadata_overrides(&mut args, &edit.fields);
    args.extend([
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        output.to_string_lossy().into_owned(),
    ]);
    args
}

pub(super) async fn verify_remux(
    source: &MediaInfo,
    output: &Path,
    edit: &MetadataEdit,
) -> Result<(), MediaError> {
    let bin = super::resolve_media_sidecar("ffprobe")?;
    let mut cmd = tokio::process::Command::new(bin);
    super::configure_tokio_no_window(&mut cmd);
    let probe = tokio::time::timeout(
        Duration::from_secs(20),
        cmd.kill_on_drop(true)
            .args([
                "-v",
                "error",
                "-of",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
            ])
            .arg(output)
            .output(),
    )
    .await
    .map_err(|_| MediaError::Execution("Verificação da mídia excedeu o tempo limite".into()))??;
    if !probe.status.success() {
        return Err(MediaError::Execution(
            "Não foi possível ler a mídia gerada".into(),
        ));
    }
    let json = String::from_utf8_lossy(&probe.stdout);
    let result = parse_ffprobe_json(&output.to_string_lossy(), &json)?;
    // Container muxers can reorder cover art. Compare the stream descriptions as multisets.
    let signature = |info: &MediaInfo| {
        let mut streams: Vec<_> = info
            .streams
            .iter()
            .map(|s| {
                (
                    s.codec_type.clone(),
                    s.codec_name.clone(),
                    s.attached_pic,
                    s.width,
                    s.height,
                    s.channels,
                )
            })
            .collect();
        streams.sort_unstable();
        streams
    };
    if signature(source) != signature(&result)
        || (!edit.strip && source.chapters != result.chapters)
        || source
            .duration_s
            .is_some_and(|d| d > 0.0 && result.duration_s.is_none_or(|r| (d - r).abs() > 1.0))
    {
        return Err(MediaError::Execution(
            "A saída não preservou as faixas ou a duração originais".into(),
        ));
    }
    let report: serde_json::Value = serde_json::from_str(&json)?;
    for (name, value) in [
        ("title", &edit.fields.title),
        ("artist", &edit.fields.artist),
        ("album", &edit.fields.album),
        ("date", &edit.fields.date),
        ("comment", &edit.fields.comment),
    ] {
        let Some(value) = value.as_deref().map(str::trim).filter(|v| !v.is_empty()) else {
            continue;
        };
        let contains = |tags: &serde_json::Value| {
            tags.as_object().is_some_and(|tags| {
                tags.iter().any(|(key, actual)| {
                    key.eq_ignore_ascii_case(name) && actual.as_str() == Some(value)
                })
            })
        };
        if !(contains(&report["format"]["tags"])
            || report["streams"]
                .as_array()
                .is_some_and(|streams| streams.iter().any(|stream| contains(&stream["tags"]))))
        {
            return Err(MediaError::Execution(format!(
                "O formato não gravou o campo solicitado: {name}"
            )));
        }
    }
    Ok(())
}
