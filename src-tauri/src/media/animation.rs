use super::encoder::{build_image_args, repack_animated_webp_chunks, ImageCommandSpec};
use super::estimate::{ImageCodec, ImageOptions};
use image::{AnimationDecoder, ImageDecoder};
use std::{
    fs,
    io::{self, BufReader},
    path::{Path, PathBuf},
};

pub struct AnimationPlan {
    _dir: tempfile::TempDir,
    pub commands: Vec<ImageCommandSpec>,
    pub count: usize,
    // Original RIFF supplies canvas metadata, loop count and per-frame delays.
    webp: Option<(PathBuf, Vec<PathBuf>, (u32, u32), bool)>,
}

impl AnimationPlan {
    pub fn finish(&self, output: &Path) -> io::Result<()> {
        if let Some((source, frames, dimensions, strip)) = &self.webp {
            if !repack_animated_webp_chunks(source, frames, output, *dimensions, *strip) {
                return Err(io::Error::other("Falha ao reconstruir WebP animado"));
            }
        }
        Ok(())
    }
}

/// Keep frame decoding and resampling off the async event loop.
pub async fn prepare_async(
    source: &str,
    output: &Path,
    options: &ImageOptions,
    dims: Option<(u32, u32)>,
    limit: Option<usize>,
    cancelled: impl Fn() -> bool + Send + 'static,
) -> io::Result<AnimationPlan> {
    let source = PathBuf::from(source);
    let output = output.to_owned();
    let options = options.clone();
    tokio::task::spawn_blocking(move || prepare(&source, &output, &options, dims, limit, cancelled))
        .await
        .map_err(io::Error::other)?
}

/// Repeated absolute input paths can exceed the Windows CreateProcess command-line limit.
pub fn set_sidecar_args(cmd: &mut tokio::process::Command, sidecar: &str, args: &[String]) {
    if sidecar == "avifenc" && args.iter().any(|arg| arg == "--timescale") {
        if let Some(dir) = args
            .iter()
            .map(Path::new)
            .find(|p| p.is_absolute() && p.file_name().is_some_and(|n| n == "0.png"))
            .and_then(Path::parent)
        {
            cmd.current_dir(dir);
            for arg in args {
                let path = Path::new(arg);
                cmd.arg(path.strip_prefix(dir).unwrap_or(path));
            }
            return;
        }
    }
    cmd.args(args);
}

pub fn prepare(
    source: &Path,
    output: &Path,
    options: &ImageOptions,
    dims: Option<(u32, u32)>,
    limit: Option<usize>,
    cancelled: impl Fn() -> bool,
) -> io::Result<AnimationPlan> {
    let file = BufReader::new(fs::File::open(source)?);
    let dir = tempfile::tempdir()?;
    let webp = image::guess_format(&fs_header(source)?).ok() == Some(image::ImageFormat::WebP);
    let mut metadata = Vec::new();
    let (frames, loops) = if webp {
        let mut dec = image::codecs::webp::WebPDecoder::new(file).map_err(io::Error::other)?;
        if options.codec == ImageCodec::Avif {
            for (flag, data) in [
                ("--icc", dec.icc_profile()),
                (
                    "--exif",
                    if options.strip_metadata {
                        Ok(None)
                    } else {
                        dec.exif_metadata()
                    },
                ),
                (
                    "--xmp",
                    if options.strip_metadata {
                        Ok(None)
                    } else {
                        dec.xmp_metadata()
                    },
                ),
            ] {
                if let Some(data) = data.map_err(io::Error::other)? {
                    let p = dir.path().join(&flag[2..]);
                    fs::write(&p, data)?;
                    metadata.extend([flag.to_string(), p.to_string_lossy().into_owned()]);
                }
            }
        }
        let loops = dec.loop_count();
        (dec.into_frames(), loops)
    } else {
        let dec = image::codecs::gif::GifDecoder::new(file).map_err(io::Error::other)?;
        let loops = dec.loop_count();
        (dec.into_frames(), loops)
    };
    let mut commands = Vec::new();
    let mut encoded = Vec::new();
    let mut args = Vec::new();
    let mut dimensions = (0, 0);
    let mut previous_delay = None;
    let mut count = 0;
    for frame in frames.take(limit.unwrap_or(usize::MAX)) {
        if cancelled() {
            return Err(io::Error::other("Cancelado"));
        }
        let frame = frame.map_err(io::Error::other)?;
        let (num, den) = frame.delay().numer_denom_ms();
        let delay = (num / den).max(1);
        let mut rgba = frame.into_buffer();
        if let Some((w, h)) = dims {
            rgba = image::imageops::resize(&rgba, w, h, image::imageops::FilterType::Lanczos3);
        }
        dimensions = rgba.dimensions();
        let png = dir.path().join(format!("{count}.png"));
        rgba.save(&png).map_err(io::Error::other)?;
        if options.codec == ImageCodec::Webp {
            let out = png.with_extension("webp");
            commands.push(build_image_args(
                &png.to_string_lossy(),
                &out.to_string_lossy(),
                options,
            ));
            encoded.push(out);
        } else {
            if previous_delay != Some(delay) {
                args.extend(["--duration".to_string(), delay.to_string()]);
                previous_delay = Some(delay);
            }
            args.push(png.to_string_lossy().into_owned());
        }
        count += 1;
    }
    if count == 0 {
        return Err(io::Error::other("Animação sem quadros"));
    }
    let webp = if options.codec == ImageCodec::Webp {
        Some((
            source.to_owned(),
            encoded,
            dimensions,
            options.strip_metadata,
        ))
    } else if count == 1 {
        let single_png = dir.path().join("0.png");
        let mut spec = build_image_args(
            &single_png.to_string_lossy(),
            &output.to_string_lossy(),
            options,
        );
        if !metadata.is_empty() && spec.args.len() >= 2 {
            let insert_at = spec.args.len() - 2;
            spec.args.splice(insert_at..insert_at, metadata);
        }
        commands.push(spec);
        None
    } else {
        let mut spec = build_image_args("", "", options);
        spec.args.truncate(spec.args.len() - 2);
        spec.args.append(&mut metadata);
        let repeats = match loops {
            image::metadata::LoopCount::Infinite => "infinite".into(),
            image::metadata::LoopCount::Finite(n) => {
                n.get().saturating_sub(u32::from(webp)).to_string()
            }
        };
        spec.args.extend([
            "--timescale".into(),
            "1000".into(),
            "--repetition-count".into(),
            repeats,
        ]);
        spec.args.append(&mut args);
        spec.args
            .extend(["-o".into(), output.to_string_lossy().into_owned()]);
        commands.push(spec);
        None
    };
    Ok(AnimationPlan {
        _dir: dir,
        commands,
        webp,
        count,
    })
}

fn fs_header(path: &Path) -> io::Result<[u8; 12]> {
    use std::io::Read;
    let mut header = [0; 12];
    fs::File::open(path)?.read_exact(&mut header)?;
    Ok(header)
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::estimate::QualityTier;
    use super::super::probe::ScaleMode;

    #[test]
    fn single_frame_gif_prepare_uses_static_avifenc_without_animation_flags() {
        let dir = tempfile::tempdir().unwrap();
        let gif_path = dir.path().join("single.gif");
        let out_path = dir.path().join("single.avif");
        {
            let file = fs::File::create(&gif_path).unwrap();
            let mut enc = image::codecs::gif::GifEncoder::new(file);
            let frame = image::Frame::new(image::RgbaImage::from_pixel(
                2,
                2,
                image::Rgba([10, 20, 30, 255]),
            ));
            enc.encode_frame(frame).unwrap();
        }
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::Medium,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(78),
            avif_lossless: false,
            png_color_bits: None,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let plan = prepare(&gif_path, &out_path, &opts, None, None, || false).unwrap();
        assert_eq!(plan.count, 1);
        assert_eq!(plan.commands.len(), 1);
        assert_eq!(plan.commands[0].sidecar, "avifenc");
        assert!(!plan.commands[0].args.iter().any(|a| a == "--timescale" || a == "--duration" || a == "--repetition-count"));
    }
}
