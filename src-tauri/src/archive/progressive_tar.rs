use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
};

use super::{copy_hashed, invalid, ArchiveError, Entry};

const BLOCK: usize = 512;

fn padding(size: u64) -> usize {
    ((BLOCK as u64 - size % BLOCK as u64) % BLOCK as u64) as usize
}

fn header(path: &str, bytes: u64, mtime: u64, kind: tar::EntryType) -> io::Result<tar::Header> {
    let mut header = tar::Header::new_gnu();
    header.set_path(path)?;
    header.set_entry_type(kind);
    header.set_mode(0o644);
    header.set_uid(0);
    header.set_gid(0);
    header.set_mtime(mtime);
    header.set_size(bytes);
    header.set_cksum();
    Ok(header)
}

fn preamble(entry: &Entry) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    let name = if entry.name.len() > 100 {
        // A GNU long-name record belongs to the same frame as its regular entry.
        let size = entry.name.len() as u64 + 1;
        let long = header("././@LongLink", size, 0, tar::EntryType::GNULongName)?;
        bytes.extend_from_slice(long.as_bytes());
        bytes.extend_from_slice(entry.name.as_bytes());
        bytes.resize(bytes.len() + 1 + padding(size), 0);
        "file"
    } else {
        &entry.name
    };
    let file = header(name, entry.bytes, entry.mtime, tar::EntryType::Regular)?;
    bytes.extend_from_slice(file.as_bytes());
    Ok(bytes)
}

pub(super) fn write_entry(
    archive: &mut File,
    entry: &mut Entry,
    source: &mut File,
    level: i32,
) -> Result<(), ArchiveError> {
    entry.bytes = source.metadata()?.len();
    entry.data_offset = entry.offset;
    let mut frame = zstd::stream::write::Encoder::new(&mut *archive, level)?;
    frame.include_checksum(true)?;
    frame.write_all(&preamble(entry)?)?;
    let (bytes, crc, hash) = copy_hashed(source, &mut frame, true)?;
    if bytes != entry.bytes {
        return Err(invalid(
            "O tamanho do arquivo mudou durante a compactação TAR.ZST",
        ));
    }
    entry.crc = crc;
    entry.hash = hash;
    frame.write_all(&[0; BLOCK][..padding(entry.bytes)])?;
    frame.finish()?;
    entry.compressed = archive.stream_position()? - entry.offset;
    Ok(())
}

pub(super) fn verify_entry(
    entry: &Entry,
    archive: &mut File,
    cancellable: bool,
) -> Result<(), ArchiveError> {
    if archive.metadata()?.len().saturating_sub(entry.offset) < entry.compressed
        || entry.data_offset != entry.offset
    {
        return Err(invalid("Bloco Zstandard incompleto"));
    }
    archive.seek(SeekFrom::Start(entry.offset))?;
    let mut frame = zstd::stream::read::Decoder::new(archive.take(entry.compressed))?;
    let expected = preamble(entry)?;
    let mut actual = vec![0; expected.len()];
    frame.read_exact(&mut actual)?;
    if actual != expected {
        return Err(invalid("Cabeçalho TAR divergente"));
    }
    let mut payload = (&mut frame).take(entry.bytes);
    let (bytes, crc, hash) = copy_hashed(&mut payload, &mut io::sink(), cancellable)?;
    if bytes != entry.bytes || crc != entry.crc || hash != entry.hash {
        return Err(invalid("A entrada TAR diverge do arquivo processado"));
    }
    let mut pad = [0; BLOCK];
    let pad = &mut pad[..padding(entry.bytes)];
    frame.read_exact(pad)?;
    if pad.iter().any(|byte| *byte != 0) || frame.read(&mut [0; 1])? != 0 {
        return Err(invalid("Fim da entrada TAR inválido"));
    }
    Ok(())
}

pub(super) fn write_end(archive: &mut File, level: i32) -> io::Result<()> {
    let mut frame = zstd::stream::write::Encoder::new(archive, level)?;
    frame.include_checksum(true)?;
    frame.write_all(&[0; 2 * BLOCK])?;
    frame.finish()?;
    Ok(())
}
