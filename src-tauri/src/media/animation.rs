use super::encoder::{
    animated_image_denoise_filter, avif_alpha_ordinal, build_image_args,
    repack_animated_webp_chunks, static_image_denoise_filter, ImageCommandSpec,
};
use super::estimate::{ImageCodec, ImageDenoiseLevel, ImageOptions};
use super::probe::{animated_avif_stream_ordinal, MediaInfo};
use image::{
    AnimationDecoder, DynamicImage, GenericImageView, ImageBuffer, ImageDecoder, Pixel, Primitive,
    Rgba,
};
use std::{
    fs,
    io::{self, BufReader},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

pub struct AnimationPlan {
    _dir: tempfile::TempDir,
    pub commands: Vec<ImageCommandSpec>,
    pub count: usize,
    pub duration_ms: u64,
    pub source_duration_ms: Option<u64>,
    webp: Option<(AnimationSource, Vec<PathBuf>, (u32, u32), Vec<u32>)>,
}

enum AnimationSource {
    Webp { path: PathBuf, strip_metadata: bool },
    Other { loops: u16 },
}

type TimedFrame = (DynamicImage, u32);

impl AnimationPlan {
    pub fn finish(&self, output: &Path) -> io::Result<()> {
        if let Some((source, frames, dimensions, delays)) = &self.webp {
            match source {
                AnimationSource::Other { loops } => {
                    super::encoder::pack_animation_as_webp(
                        frames,
                        delays,
                        *loops,
                        *dimensions,
                        output,
                    )?;
                }
                AnimationSource::Webp {
                    path,
                    strip_metadata,
                } => {
                    if !repack_animated_webp_chunks(
                        path,
                        frames,
                        delays,
                        output,
                        *dimensions,
                        *strip_metadata,
                    ) {
                        return Err(io::Error::other("Falha ao reconstruir WebP animado"));
                    }
                }
            }
        }
        Ok(())
    }
}

fn cap_and_filter_frames(
    frames: impl Iterator<Item = io::Result<TimedFrame>>,
    fps: Option<u32>,
    deflicker: bool,
) -> impl Iterator<Item = io::Result<TimedFrame>> {
    let mut frames = frames.peekable();
    let mut pending: Option<TimedFrame> = None;
    let mut previous = None;
    let mut elapsed = 0u64;
    let mut last_slot = None;
    let mut retained = 0usize;
    std::iter::from_fn(move || {
        if fps.is_none() && !deflicker {
            return frames.next();
        }
        while let Some(frame) = frames.next() {
            let (current, delay) = match frame {
                Ok(frame) => frame,
                Err(error) => return Some(Err(error)),
            };
            // Choose at most one source frame per rounded FPS slot. Keep source
            // timestamps and transfer the time from discarded frames to their predecessor.
            let slot = fps_slot(elapsed, fps);
            elapsed += u64::from(delay);
            let next = frames.peek();
            let keep = slot.is_none() || slot != last_slot || (retained == 1 && next.is_none());
            if !keep {
                let (_, duration) = pending.as_mut().expect("first frame is always retained");
                let Some(total) = duration.checked_add(delay) else {
                    return Some(Err(io::Error::other("Duração de quadro excede o limite")));
                };
                *duration = total;
                if deflicker {
                    previous = Some(current);
                }
                continue;
            }

            last_slot = slot;
            retained += 1;
            let filtered = if deflicker {
                let mut output = current.clone();
                if let (Some(previous), Some(Ok((next, _)))) = (&previous, next) {
                    suppress_flicker(previous, &current, next, &mut output);
                }
                previous = Some(current);
                output
            } else {
                current
            };
            if let Some(frame) = pending.replace((filtered, delay)) {
                return Some(Ok(frame));
            }
        }
        pending.take().map(Ok)
    })
}

fn fps_slot(elapsed_ms: u64, fps: Option<u32>) -> Option<u64> {
    fps.map(|fps| (elapsed_ms * u64::from(fps) + 500) / 1000)
}

fn suppress_flicker(
    prev: &DynamicImage,
    current: &DynamicImage,
    next: &DynamicImage,
    output: &mut DynamicImage,
) {
    if let (Some(prev), Some(current), Some(next), Some(output)) = (
        prev.as_rgba8(),
        current.as_rgba8(),
        next.as_rgba8(),
        output.as_mut_rgba8(),
    ) {
        filter_isolated_pixels(prev, current, next, output, 1);
    } else if let (Some(prev), Some(current), Some(next), Some(output)) = (
        prev.as_rgba16(),
        current.as_rgba16(),
        next.as_rgba16(),
        output.as_mut_rgba16(),
    ) {
        filter_isolated_pixels(prev, current, next, output, 257);
    }
}

fn filter_isolated_pixels<T: Primitive + Into<u32>>(
    prev: &ImageBuffer<Rgba<T>, Vec<T>>,
    current: &ImageBuffer<Rgba<T>, Vec<T>>,
    next: &ImageBuffer<Rgba<T>, Vec<T>>,
    output: &mut ImageBuffer<Rgba<T>, Vec<T>>,
    scale: u32,
) where
    Rgba<T>: Pixel<Subpixel = T>,
{
    let difference = |a: &Rgba<T>, b: &Rgba<T>| {
        a.0.iter()
            .zip(&b.0)
            .take(3)
            .map(|(a, b)| (*a).into().abs_diff((*b).into()))
            .max()
            .unwrap_or(0)
    };
    let opaque = |pixel: &Rgba<T>| pixel.0[3].into() == 255 * scale;
    let (width, height) = current.dimensions();
    if prev.dimensions() != (width, height) || next.dimensions() != (width, height) {
        return;
    }
    for y in 1..height.saturating_sub(1) {
        for x in 1..width.saturating_sub(1) {
            let a = prev.get_pixel(x, y);
            let b = current.get_pixel(x, y);
            let c = next.get_pixel(x, y);
            if ![a, b, c].into_iter().all(opaque)
                || difference(a, c) > 20 * scale
                || difference(a, b) < 64 * scale
                || difference(c, b) < 64 * scale
            {
                continue;
            }
            if [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)]
                .into_iter()
                .any(|(nx, ny)| difference(current.get_pixel(nx, ny), b) < 48 * scale)
            {
                continue;
            }
            let mut similar = 0;
            let mut stable = 0;
            for ny in y - 1..=y + 1 {
                for nx in x - 1..=x + 1 {
                    let nearby = current.get_pixel(nx, ny);
                    if difference(nearby, b) < 48 * scale {
                        similar += 1;
                    }
                    if opaque(nearby)
                        && difference(nearby, a) < 48 * scale
                        && difference(prev.get_pixel(nx, ny), nearby) < 48 * scale
                        && difference(next.get_pixel(nx, ny), nearby) < 48 * scale
                    {
                        stable += 1;
                    }
                }
            }
            if similar <= 2 && stable >= 5 {
                output.put_pixel(x, y, *a);
            }
        }
    }
}

/// Keep frame decoding and resampling off the async event loop.
pub async fn prepare_async(
    info: &MediaInfo,
    output: &Path,
    options: &ImageOptions,
    dims: Option<(u32, u32)>,
    limit: Option<usize>,
    cpu_threads: Option<usize>,
    cancelled: impl Fn() -> bool + Send + 'static,
) -> io::Result<AnimationPlan> {
    if let Some(ordinal) = animated_avif_stream_ordinal(info) {
        return prepare_avif(
            info,
            ordinal,
            output,
            options,
            dims,
            limit,
            cpu_threads,
            cancelled,
        )
        .await;
    }
    let source = PathBuf::from(&info.path);
    let output = output.to_owned();
    let options = options.clone();
    tokio::task::spawn_blocking(move || prepare(&source, &output, &options, dims, limit, cancelled))
        .await
        .map_err(io::Error::other)?
}

async fn prepare_avif(
    info: &MediaInfo,
    ordinal: usize,
    output: &Path,
    options: &ImageOptions,
    dims: Option<(u32, u32)>,
    limit: Option<usize>,
    cpu_threads: Option<usize>,
    cancelled: impl Fn() -> bool + Send + 'static,
) -> io::Result<AnimationPlan> {
    let source = PathBuf::from(&info.path);
    let timing =
        tokio::task::spawn_blocking(move || super::animation_timing::read_avif_timing(&source))
            .await
            .map_err(io::Error::other)??
            .ok_or_else(|| io::Error::other("Tempos dos quadros AVIF indisponíveis"))?;
    let frame_limit = limit
        .map(|limit| {
            // Allow one extra selected frame to close the sample's final duration,
            // and one source frame for the temporal filter's lookahead.
            let mut last_slot = None;
            let mut elapsed = 0;
            let mut retained = 0;
            for (idx, duration) in timing.delays_ms().enumerate() {
                if cancelled() {
                    return Err(io::Error::other("Cancelado"));
                }
                let duration = duration?;
                let slot = fps_slot(elapsed, options.animation_fps());
                elapsed += u64::from(duration);
                if slot.is_none() || slot != last_slot {
                    retained += 1;
                    last_slot = slot;
                    if retained > limit {
                        return Ok::<_, io::Error>(idx + 2);
                    }
                }
            }
            Ok::<_, io::Error>(usize::MAX)
        })
        .transpose()?
        .unwrap_or(usize::MAX);

    let dir = tempfile::tempdir()?;
    let decoded = dir.path().join("decoded");
    fs::create_dir(&decoded)?;
    let alpha = avif_alpha_ordinal(info, ordinal);
    let high_depth = options.codec == ImageCodec::Avif
        && info
            .streams
            .iter()
            .filter(|s| s.codec_type == "video" && !s.attached_pic)
            .nth(ordinal)
            .and_then(|s| s.pix_fmt.as_deref())
            .is_some_and(|fmt| ["10", "12", "16"].iter().any(|depth| fmt.contains(depth)));
    let color_format = if high_depth { "rgb48be" } else { "rgb24" };
    let alpha_format = if high_depth { "gray16be" } else { "gray" };
    let mut command = tokio::process::Command::new(
        crate::media::resolve_media_sidecar("ffmpeg").map_err(io::Error::other)?,
    );
    crate::media::configure_tokio_no_window(&mut command);
    command
        .kill_on_drop(true)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-ignore_editlist",
            "1",
        ]);
    if let Some(threads) = cpu_threads {
        command.args(["-threads", &threads.to_string()]);
    }
    command.args(["-i", &info.path]);
    let outputs = [
        (Some(ordinal), color_format, "color-%d.png"),
        (alpha, alpha_format, "alpha-%d.png"),
    ];
    for (stream, format, filename) in outputs {
        let Some(stream) = stream else {
            continue;
        };
        command.args([
            "-map",
            &format!("0:v:{stream}"),
            "-fps_mode",
            "passthrough",
            "-pix_fmt",
            format,
            "-threads",
            "1",
            "-start_number",
            "0",
        ]);
        if frame_limit != usize::MAX {
            command.args(["-frames:v", &frame_limit.to_string()]);
        }
        command.arg(decoded.join(filename));
    }
    let decode = super::cpu_limit::spawn(&mut command, cpu_threads)
        .await?
        .wait_with_output();
    tokio::pin!(decode);
    let result = loop {
        if cancelled() {
            return Err(io::Error::other("Cancelado"));
        }
        tokio::select! {
            result = &mut decode => break result?,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {},
        }
    };
    if !result.status.success() {
        return Err(io::Error::other(format!(
            "Falha ao decodificar quadros AVIF: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        )));
    }

    let output = output.to_owned();
    let options = options.clone();
    tokio::task::spawn_blocking(move || {
        let frames = timing
            .delays_ms()
            .take(frame_limit)
            .enumerate()
            .map(|(idx, delay)| {
                if cancelled() {
                    return Err(io::Error::other("Cancelado"));
                }
                let color = image::open(decoded.join(format!("color-{idx}.png")))
                    .map_err(io::Error::other)?;
                let alpha = if alpha.is_some() {
                    Some(
                        image::open(decoded.join(format!("alpha-{idx}.png")))
                            .map_err(io::Error::other)?,
                    )
                } else {
                    None
                };
                let frame = merge_alpha(color, alpha, high_depth)?;
                Ok((frame, delay?))
            });
        let mut metadata = Vec::new();
        if options.codec == ImageCodec::Avif {
            let first = BufReader::new(fs::File::open(decoded.join("color-0.png"))?);
            let mut png = image::codecs::png::PngDecoder::new(first).map_err(io::Error::other)?;
            for (flag, data) in [
                ("--icc", png.icc_profile()),
                (
                    "--exif",
                    if options.strip_metadata {
                        Ok(None)
                    } else {
                        png.exif_metadata()
                    },
                ),
            ] {
                if let Some(data) = data.map_err(io::Error::other)? {
                    let path = dir.path().join(&flag[2..]);
                    fs::write(&path, data)?;
                    metadata.extend([flag.into(), path.to_string_lossy().into_owned()]);
                }
            }
        }
        let repeats = timing.plays.checked_sub(1);
        let mut plan = prepare_frames(
            dir, frames, &output, &options, dims, limit, repeats, metadata, None,
        )?;
        plan.source_duration_ms = Some(timing.duration_ms());
        Ok(plan)
    })
    .await
    .map_err(io::Error::other)?
}

fn merge_alpha(
    color: DynamicImage,
    alpha: Option<DynamicImage>,
    high_depth: bool,
) -> io::Result<DynamicImage> {
    if alpha
        .as_ref()
        .is_some_and(|mask| mask.dimensions() != color.dimensions())
    {
        return Err(io::Error::other(
            "Máscara de transparência AVIF tem dimensões diferentes da imagem",
        ));
    }
    Ok(if high_depth {
        let mut rgba = color.into_rgba16();
        if let Some(alpha) = alpha {
            for (pixel, mask) in rgba.pixels_mut().zip(alpha.into_luma16().pixels()) {
                pixel.0[3] = mask.0[0];
            }
        }
        DynamicImage::ImageRgba16(rgba)
    } else {
        let mut rgba = color.into_rgba8();
        if let Some(alpha) = alpha {
            for (pixel, mask) in rgba.pixels_mut().zip(alpha.into_luma8().pixels()) {
                pixel.0[3] = mask.0[0];
            }
        }
        DynamicImage::ImageRgba8(rgba)
    })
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
    // Use repetitions after the first play internally, as avifenc does.
    let (frames, repeats) = if webp {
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
        let repeats = match dec.loop_count() {
            image::metadata::LoopCount::Infinite => None,
            image::metadata::LoopCount::Finite(plays) => Some(plays.get() - 1),
        };
        (dec.into_frames(), repeats)
    } else {
        // image's GIF decoder treats the absent loop extension like an infinite loop.
        let gif = gif::DecodeOptions::new()
            .read_info(BufReader::new(fs::File::open(source)?))
            .map_err(io::Error::other)?;
        let repeats = match gif.repeat() {
            gif::Repeat::Infinite => None,
            gif::Repeat::Finite(n) => Some(u32::from(n)),
        };
        let dec = image::codecs::gif::GifDecoder::new(file).map_err(io::Error::other)?;
        (dec.into_frames(), repeats)
    };
    let gif_or_webp_frames = frames.map(|frame| {
        if cancelled() {
            return Err(io::Error::other("Cancelado"));
        }
        let frame = frame.map_err(io::Error::other)?;
        let (num, den) = frame.delay().numer_denom_ms();
        Ok((DynamicImage::ImageRgba8(frame.into_buffer()), num / den))
    });
    let webp_source = webp.then(|| AnimationSource::Webp {
        path: source.to_owned(),
        strip_metadata: options.strip_metadata,
    });
    prepare_frames(
        dir,
        gif_or_webp_frames,
        output,
        options,
        dims,
        limit,
        repeats,
        metadata,
        webp_source,
    )
}

fn prepare_frames(
    dir: tempfile::TempDir,
    frames: impl Iterator<Item = io::Result<TimedFrame>>,
    output: &Path,
    options: &ImageOptions,
    dims: Option<(u32, u32)>,
    limit: Option<usize>,
    repeats: Option<u32>,
    mut metadata: Vec<String>,
    webp_source: Option<AnimationSource>,
) -> io::Result<AnimationPlan> {
    let deflicker = options.animation_deflicker();
    let denoise_active = options.denoise != ImageDenoiseLevel::Off
        && !options.avif_lossless
        && options.codec != ImageCodec::Png;
    let dn_dir = if denoise_active {
        let p = dir.path().join("dn");
        fs::create_dir_all(&p)?;
        Some(p)
    } else {
        None
    };

    let mut commands = Vec::new();
    let mut encoded = Vec::new();
    let mut delays = Vec::new();
    let mut args = Vec::new();
    let mut dimensions = (0, 0);
    let mut previous_delay = None;
    let mut count = 0;
    let mut duration_ms = 0;
    for frame in cap_and_filter_frames(frames, options.animation_fps(), deflicker)
        .take(limit.unwrap_or(usize::MAX))
    {
        let (mut rgba, delay) = frame?;
        if let Some((w, h)) = dims {
            rgba = rgba.resize_exact(w, h, image::imageops::FilterType::Lanczos3);
        }
        dimensions = rgba.dimensions();
        let png = dir.path().join(format!("{count}.png"));
        rgba.save(&png).map_err(io::Error::other)?;
        let effective_png = dn_dir
            .as_ref()
            .map(|d| d.join(format!("{count}.png")))
            .unwrap_or_else(|| png.clone());
        if options.codec == ImageCodec::Webp {
            let out = png.with_extension("webp");
            commands.push(build_image_args(
                &effective_png.to_string_lossy(),
                &out.to_string_lossy(),
                options,
            ));
            encoded.push(out);
            if delay > 0xFF_FFFF {
                return Err(io::Error::other(
                    "Duração de quadro excede o limite do WebP",
                ));
            }
            delays.push(delay);
        } else {
            let delay = delay.max(1);
            if previous_delay != Some(delay) {
                args.extend(["--duration".to_string(), delay.to_string()]);
                previous_delay = Some(delay);
            }
            args.push(effective_png.to_string_lossy().into_owned());
        }
        count += 1;
        duration_ms += u64::from(delay);
    }
    if count == 0 {
        return Err(io::Error::other("Animação sem quadros"));
    }
    if let Some(dn_dir) = &dn_dir {
        let dn_args = if count == 1 {
            let filter = static_image_denoise_filter(options.denoise).unwrap_or("null");
            vec![
                "-hide_banner".into(),
                "-loglevel".into(),
                "error".into(),
                "-nostdin".into(),
                "-y".into(),
                "-i".into(),
                dir.path().join("0.png").to_string_lossy().into_owned(),
                "-vf".into(),
                filter.into(),
                "-frames:v".into(),
                "1".into(),
                "-update".into(),
                "1".into(),
                dn_dir.join("0.png").to_string_lossy().into_owned(),
            ]
        } else {
            let filter = animated_image_denoise_filter(options.denoise).unwrap_or("null");
            let fg = format!(
                "[0:v]format=rgba,split[c][a];[c]format=rgb24,{filter}[cd];[a]alphaextract[am];[cd][am]alphamerge[out]"
            );
            vec![
                "-hide_banner".into(),
                "-loglevel".into(),
                "error".into(),
                "-nostdin".into(),
                "-y".into(),
                "-start_number".into(),
                "0".into(),
                "-i".into(),
                dir.path().join("%d.png").to_string_lossy().into_owned(),
                "-filter_complex".into(),
                fg,
                "-map".into(),
                "[out]".into(),
                "-start_number".into(),
                "0".into(),
                dn_dir.join("%d.png").to_string_lossy().into_owned(),
            ]
        };
        commands.insert(
            0,
            ImageCommandSpec {
                sidecar: "ffmpeg",
                args: dn_args,
            },
        );
    }
    let webp = if options.codec == ImageCodec::Webp {
        let source = if let Some(source) = webp_source {
            source
        } else {
            let loops = repeats
                .map_or(Ok(0), |n| u16::try_from(n + 1))
                .map_err(|_| io::Error::other("Repetições do GIF excedem o limite do WebP"))?;
            AnimationSource::Other { loops }
        };
        Some((source, encoded, dimensions, delays))
    } else if count == 1 {
        let single_png = dn_dir
            .as_deref()
            .unwrap_or_else(|| dir.path())
            .join("0.png");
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
        let repeats = repeats.map_or_else(|| "infinite".to_string(), |n| n.to_string());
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
        duration_ms,
        source_duration_ms: None,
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
    use super::super::estimate::QualityTier;
    use super::super::probe::ScaleMode;
    use super::*;

    #[test]
    fn fps_cap_preserves_variable_delays_and_retains_a_short_animation() {
        let durations = [30, 40, 30, 70, 30, 30];
        let frames = durations.into_iter().enumerate().map(|(index, delay)| {
            let color = Rgba([index as u8, 0, 0, 255]);
            Ok((
                DynamicImage::ImageRgba8(ImageBuffer::from_pixel(1, 1, color)),
                delay,
            ))
        });
        let output = cap_and_filter_frames(frames, Some(15), false)
            .collect::<io::Result<Vec<_>>>()
            .unwrap();
        let timing: Vec<_> = output
            .iter()
            .map(|(image, delay)| (image.get_pixel(0, 0).0[0], *delay))
            .collect();
        assert_eq!(timing, [(0, 70), (2, 30), (3, 70), (4, 60)]);
        assert_eq!(
            timing.iter().map(|(_, duration)| duration).sum::<u32>(),
            durations.iter().sum::<u32>()
        );

        let short = [10, 10].map(|delay| Ok((DynamicImage::new_rgba8(1, 1), delay)));
        assert_eq!(
            cap_and_filter_frames(short.into_iter(), Some(5), false).count(),
            2
        );
    }

    #[test]
    fn deflicker_only_repairs_isolated_opaque_pixels_that_return() {
        let white = Rgba([255u8, 255, 255, 255]);
        let black = Rgba([0, 0, 0, 255]);
        let transparent = Rgba([0, 0, 0, 127]);
        let prev = ImageBuffer::from_pixel(12, 8, white);
        let mut current = prev.clone();
        let mut next = prev.clone();
        current.put_pixel(2, 2, black);
        current.put_pixel(2, 5, transparent);
        current.put_pixel(6, 2, black);
        next.put_pixel(6, 2, black);
        for y in 3..6 {
            current.put_pixel(9, y, black);
        }
        let mut output = current.clone();
        filter_isolated_pixels(&prev, &current, &next, &mut output, 1);
        current.put_pixel(2, 2, white);
        assert_eq!(output, current);
    }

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
            speed: None,
            denoise: ImageDenoiseLevel::Off,
            avif_lossless: false,
            animation: Default::default(),
            png_color_bits: None,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let plan = prepare(&gif_path, &out_path, &opts, None, None, || false).unwrap();
        assert_eq!(plan.count, 1);
        assert_eq!(plan.commands.len(), 1);
        assert_eq!(plan.commands[0].sidecar, "avifenc");
        assert!(!plan.commands[0]
            .args
            .iter()
            .any(|a| a == "--timescale" || a == "--duration" || a == "--repetition-count"));
    }

    #[test]
    fn animated_gif_with_denoise_prepends_ffmpeg_filter_command() {
        let dir = tempfile::tempdir().unwrap();
        let gif_path = dir.path().join("anim.gif");
        let out_path = dir.path().join("anim.avif");
        {
            let file = fs::File::create(&gif_path).unwrap();
            let mut enc = image::codecs::gif::GifEncoder::new(file);
            for c in [10u8, 40u8] {
                let frame = image::Frame::new(image::RgbaImage::from_pixel(
                    4,
                    4,
                    image::Rgba([c, 20, 30, 255]),
                ));
                enc.encode_frame(frame).unwrap();
            }
        }
        let opts = ImageOptions {
            enabled: true,
            codec: ImageCodec::Avif,
            tier: QualityTier::Medium,
            strip_metadata: true,
            metadata_overrides: Default::default(),
            quality: Some(78),
            speed: Some(5),
            denoise: ImageDenoiseLevel::Light,
            avif_lossless: false,
            animation: Default::default(),
            png_color_bits: None,
            keep_optimized_formats: true,
            scale: ScaleMode::Original,
        };
        let plan = prepare(&gif_path, &out_path, &opts, None, None, || false).unwrap();
        assert_eq!(plan.count, 2);
        assert_eq!(plan.commands.len(), 2);
        assert_eq!(plan.commands[0].sidecar, "ffmpeg");
        assert!(plan.commands[0].args.iter().any(|a| a.contains("hqdn3d=")));
        assert_eq!(plan.commands[1].sidecar, "avifenc");
        assert!(plan.commands[1].args.windows(2).any(|w| w == ["-s", "5"]));
    }
}
