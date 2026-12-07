//! Timing for AVIF sequence exports. The encoder can change timestamps, so
//! restore the source sample durations in the destination's animation headers.
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

use super::estimate::ImageCodec;

pub(super) struct Timing {
    timescale: u32,
    runs: Vec<(u32, u32)>,
    pub(super) plays: u32,
}

impl Timing {
    pub(super) fn delays_ms(&self) -> impl Iterator<Item = io::Result<u32>> + '_ {
        let mut elapsed_ticks = 0u128;
        let mut elapsed_ms = 0;
        self.runs
            .iter()
            .flat_map(|&(count, ticks)| std::iter::repeat_n(ticks, count as usize))
            .map(move |ticks| {
                elapsed_ticks += u128::from(ticks);
                let end_ms = self.round_to_ms(elapsed_ticks);
                let duration = end_ms - elapsed_ms;
                elapsed_ms = end_ms;
                u32::try_from(duration).map_err(|_| invalid("Duração de quadro excede o limite"))
            })
    }

    pub(super) fn duration_ms(&self) -> u64 {
        let ticks = self
            .runs
            .iter()
            .map(|&(n, dt)| u128::from(n) * u128::from(dt))
            .sum();
        self.round_to_ms(ticks).min(u128::from(u64::MAX)) as u64
    }

    fn round_to_ms(&self, ticks: u128) -> u128 {
        (ticks * 1000 + u128::from(self.timescale / 2)) / u128::from(self.timescale)
    }
}

pub(super) fn restore_avif_timing(
    source: &Path,
    output: &Path,
    codec: ImageCodec,
) -> io::Result<()> {
    let timing = read_avif_timing(source)?
        .ok_or_else(|| invalid("Tempos dos quadros AVIF indisponíveis"))?;
    let delays = timing
        .runs
        .iter()
        .flat_map(|&(count, ticks)| std::iter::repeat_n(ticks, count as usize));
    let mut file = OpenOptions::new().read(true).write(true).open(output)?;
    let end = file.metadata()?.len();
    let mut header = [0; 12];
    match codec {
        ImageCodec::Webp => {
            file.read_exact(&mut header)?;
            if &header[..4] != b"RIFF" || &header[8..] != b"WEBP" {
                return Err(invalid("Saída WebP inválida"));
            }
            let plays = u16::try_from(timing.plays)
                .map_err(|_| invalid("Repetições excedem o limite do WebP"))?;
            let mut elapsed_ticks = 0u64;
            let mut elapsed_ms = 0u128;
            let mut delays = delays.peekable();
            let mut found_header = false;
            while file.stream_position()? < end {
                let mut chunk = [0; 8];
                file.read_exact(&mut chunk)?;
                let size = u64::from(u32::from_le_bytes(chunk[4..].try_into().unwrap()));
                let start = file.stream_position()?;
                match &chunk[..4] {
                    b"ANIM" if size == 6 => {
                        file.seek(SeekFrom::Start(start + 4))?;
                        file.write_all(&plays.to_le_bytes())?;
                        found_header = true;
                    }
                    b"ANMF" if size >= 16 => {
                        let ticks = delays.next().ok_or_else(frame_count_error)?;
                        elapsed_ticks += u64::from(ticks);
                        let end_ms = (u128::from(elapsed_ticks) * 1000
                            + u128::from(timing.timescale / 2))
                            / u128::from(timing.timescale);
                        let duration_ms = end_ms - elapsed_ms;
                        elapsed_ms = end_ms;
                        if duration_ms > 0xFF_FFFF {
                            return Err(invalid("Duração do quadro excede o limite do WebP"));
                        }
                        file.seek(SeekFrom::Start(start + 12))?;
                        file.write_all(&duration_ms.to_le_bytes()[..3])?;
                        // FFmpeg writes independent frames on the whole canvas.
                        // Replacing the previous frame also clears its pixels under alpha zero.
                        file.write_all(&[2])?;
                    }
                    _ => {}
                }
                file.seek(SeekFrom::Start(start + size + size % 2))?;
            }
            if !found_header || delays.peek().is_some() {
                return Err(frame_count_error());
            }
        }
        ImageCodec::Png => {
            file.read_exact(&mut header[..8])?;
            if &header[..8] != b"\x89PNG\r\n\x1a\n" {
                return Err(invalid("Saída PNG inválida"));
            }
            let mut delays = delays.peekable();
            let mut found_header = false;
            while file.stream_position()? < end {
                let mut chunk = [0; 8];
                file.read_exact(&mut chunk)?;
                let size = u64::from(u32::from_be_bytes(chunk[..4].try_into().unwrap()));
                let start = file.stream_position()?;
                if matches!((&chunk[4..], size), (b"acTL", 8) | (b"fcTL", 26)) {
                    let mut data = [0; 26];
                    let data = &mut data[..size as usize];
                    file.read_exact(data)?;
                    if &chunk[4..] == b"acTL" {
                        data[4..8].copy_from_slice(&timing.plays.to_be_bytes());
                        found_header = true;
                    } else {
                        let ticks = delays.next().ok_or_else(frame_count_error)?;
                        let (num, den) = png_delay(ticks, timing.timescale)?;
                        data[20..22].copy_from_slice(&num.to_be_bytes());
                        data[22..24].copy_from_slice(&den.to_be_bytes());
                    }
                    let mut crc = crc32fast::Hasher::new();
                    crc.update(&chunk[4..]);
                    crc.update(data);
                    file.seek(SeekFrom::Start(start))?;
                    file.write_all(data)?;
                    file.write_all(&crc.finalize().to_be_bytes())?;
                }
                file.seek(SeekFrom::Start(start + size + 4))?;
            }
            if !found_header || delays.peek().is_some() {
                return Err(frame_count_error());
            }
        }
        _ => {}
    }
    Ok(())
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn frame_count_error() -> io::Error {
    invalid("A quantidade de quadros da saída não corresponde à do AVIF")
}

fn png_delay(ticks: u32, timescale: u32) -> io::Result<(u16, u16)> {
    let (mut a, mut b) = (ticks, timescale);
    while b != 0 {
        (a, b) = (b, a % b);
    }
    if let (Ok(num), Ok(den)) = (u16::try_from(ticks / a), u16::try_from(timescale / a)) {
        return Ok((num, den));
    }
    let max = u64::from(u16::MAX);
    let ticks = u64::from(ticks);
    let scale = u64::from(timescale);
    let den = max.min(max * scale / ticks);
    if den == 0 {
        return Err(invalid("Duração do quadro excede o limite do PNG animado"));
    }
    let num = ((ticks * den + scale / 2) / scale).max(1);
    Ok((num as u16, den as u16))
}

pub(super) fn read_avif_timing(path: &Path) -> io::Result<Option<Timing>> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    // Skip media payloads and load just the movie metadata.
    while file.stream_position()? < len {
        let mut header = [0; 8];
        file.read_exact(&mut header)?;
        let size = be32(&header, 0).unwrap();
        let start = file.stream_position()?;
        let payload = match size {
            0 => Some(len - start),
            1 => {
                let mut large = [0; 8];
                file.read_exact(&mut large)?;
                u64::from_be_bytes(large).checked_sub(16)
            }
            n => u64::from(n).checked_sub(8),
        }
        .ok_or_else(|| invalid("Caixa AVIF inválida"))?;
        if payload > len - file.stream_position()? {
            return Err(invalid("Caixa AVIF inválida"));
        }
        if &header[4..] == b"moov" {
            let mut movie = Vec::new();
            file.take(payload).read_to_end(&mut movie)?;
            return Ok(boxes(&movie)
                .filter(|(name, _)| *name == b"trak")
                .find_map(|(_, track)| read_track_timing(track)));
        }
        file.seek(SeekFrom::Current(
            payload
                .try_into()
                .map_err(|_| invalid("Caixa AVIF muito grande"))?,
        ))?;
    }
    Ok(None)
}

fn read_track_timing(track: &[u8]) -> Option<Timing> {
    if child(track, b"tref")
        .and_then(|refs| child(refs, b"auxl"))
        .is_some()
    {
        return None;
    }
    let media = child(track, b"mdia")?;
    if !matches!(child(media, b"hdlr")?.get(8..12)?, b"pict" | b"vide") {
        return None;
    }
    let header = child(media, b"mdhd")?;
    let timescale = be32(header, version_offset(header, 12, 20)?)?;
    if timescale == 0 {
        return None;
    }
    let samples = child(child(media, b"minf")?, b"stbl")?;
    let stts = child(samples, b"stts")?;
    let entries = be32(stts, 4)? as usize;
    let runs: Vec<_> = stts
        .get(8..)?
        .chunks_exact(8)
        .take(entries)
        .map(|entry| (be32(entry, 0).unwrap(), be32(entry, 4).unwrap()))
        .collect();
    if runs.len() != entries || runs.iter().map(|&(n, _)| u64::from(n)).sum::<u64>() < 2 {
        return None;
    }

    let mut plays = 1;
    if let Some(edit) = child(track, b"edts").and_then(|edits| child(edits, b"elst")) {
        if be32(edit, 0)? & 1 != 0 {
            let tkhd = child(track, b"tkhd")?;
            let duration = versioned_duration(tkhd, 20, 28)?;
            let segment = versioned_duration(edit, 8, 8)?;
            if be32(edit, 4)? != 1 || segment == 0 || duration == 0 {
                return None;
            }
            // FFmpeg writes the signed 64-bit maximum for an indefinite track.
            plays = if duration == u64::MAX || duration == i64::MAX as u64 {
                0
            } else {
                duration.div_ceil(segment).try_into().ok()?
            };
        }
    }
    Some(Timing {
        timescale,
        runs,
        plays,
    })
}

fn version_offset(data: &[u8], v0: usize, v1: usize) -> Option<usize> {
    match data.first()? {
        0 => Some(v0),
        1 => Some(v1),
        _ => None,
    }
}

fn versioned_duration(data: &[u8], v0: usize, v1: usize) -> Option<u64> {
    match data.first()? {
        0 => Some(match be32(data, v0)? {
            u32::MAX => u64::MAX,
            n => u64::from(n),
        }),
        1 => be64(data, v1),
        _ => None,
    }
}

fn be32(data: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        data.get(offset..offset + 4)?.try_into().ok()?,
    ))
}

fn be64(data: &[u8], offset: usize) -> Option<u64> {
    Some(u64::from_be_bytes(
        data.get(offset..offset + 8)?.try_into().ok()?,
    ))
}

fn child<'a>(data: &'a [u8], name: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(data)
        .find(|(kind, _)| *kind == name)
        .map(|(_, body)| body)
}

fn boxes(mut data: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    std::iter::from_fn(move || {
        let name = data.get(4..8)?;
        let (header, size) = match be32(data, 0)? {
            0 => (8, data.len()),
            1 => (16, usize::try_from(be64(data, 8)?).ok()?),
            n => (8, n as usize),
        };
        let body = data.get(header..size)?;
        data = &data[size..];
        Some((name, body))
    })
}
