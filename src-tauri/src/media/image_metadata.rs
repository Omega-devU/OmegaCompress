use super::estimate::{ImageCodec, MetadataOverrides};
use img_parts::{
    jpeg::{Jpeg, JpegSegment},
    png::{Png, PngChunk},
    riff::{RiffChunk, RiffContent},
    webp::WebP,
    ImageEXIF,
};
use std::{fs, io, path::Path};

const JPEG_XMP: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const PNG_XMP: &[u8] = b"XML:com.adobe.xmp\0\0\0\0\0";

fn packet(meta: &MetadataOverrides) -> io::Result<Option<String>> {
    let mut fields = String::new();
    for (element, raw) in [
        ("title", &meta.title),
        ("creator", &meta.artist),
        ("date", &meta.date),
        ("description", &meta.comment),
    ] {
        let Some(value) = raw.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if value.chars().any(|c| {
            (c < ' ' && !matches!(c, '\n' | '\t' | '\r')) || matches!(c, '\u{fffe}' | '\u{ffff}')
        }) {
            return Err(io::Error::other("Texto incompatível com XMP"));
        }
        let value = value
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let (kind, lang) = if matches!(element, "title" | "description") {
            ("Alt", " xml:lang=\"x-default\"")
        } else {
            ("Seq", "")
        };
        fields.push_str(&format!(
            "<dc:{element}><rdf:{kind}><rdf:li{lang}>{value}</rdf:li></rdf:{kind}></dc:{element}>"
        ));
    }
    Ok((!fields.is_empty()).then(||format!("<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\">{fields}</rdf:Description></rdf:RDF></x:xmpmeta>")))
}

/// Add XMP to the encoder's temporary output before the size guard or finalization.
pub fn write_fields(path: &Path, codec: ImageCodec, meta: &MetadataOverrides) -> io::Result<()> {
    if !matches!(codec, ImageCodec::Jpeg | ImageCodec::Png) {
        return Ok(());
    }
    let Some(xml) = packet(meta)? else {
        return Ok(());
    };
    let bytes = fs::read(path)?.into();
    if codec == ImageCodec::Jpeg {
        let mut jpeg = Jpeg::from_bytes(bytes).map_err(io::Error::other)?;
        let data = [JPEG_XMP, xml.as_bytes()].concat();
        if data.len() > 65533 {
            return Err(io::Error::other("Texto longo demais para XMP em JPEG"));
        }
        jpeg.segments_mut()
            .retain(|s| !(s.marker() == 0xe1 && s.contents().starts_with(JPEG_XMP)));
        let index = jpeg
            .segments()
            .iter()
            .take_while(|s| s.marker() == 0xe0)
            .count();
        jpeg.segments_mut()
            .insert(index, JpegSegment::new_with_contents(0xe1, data.into()));
        jpeg.encoder().write_to(fs::File::create(path)?)?;
        let check = Jpeg::from_bytes(fs::read(path)?.into()).map_err(io::Error::other)?;
        if check.segments().iter().any(|s| {
            s.marker() == 0xe1 && s.contents().strip_prefix(JPEG_XMP) == Some(xml.as_bytes())
        }) {
            return Ok(());
        }
    } else {
        let mut png = Png::from_bytes(bytes).map_err(io::Error::other)?;
        png.chunks_mut()
            .retain(|c| !(c.kind() == *b"iTXt" && c.contents().starts_with(PNG_XMP)));
        let index = png
            .chunks()
            .iter()
            .position(|c| c.kind() == *b"IDAT")
            .ok_or_else(|| io::Error::other("PNG sem IDAT"))?;
        png.chunks_mut().insert(
            index,
            PngChunk::new(*b"iTXt", [PNG_XMP, xml.as_bytes()].concat().into()),
        );
        png.encoder().write_to(fs::File::create(path)?)?;
        let check = Png::from_bytes(fs::read(path)?.into()).map_err(io::Error::other)?;
        if check.chunks().iter().any(|c| {
            c.kind() == *b"iTXt" && c.contents().strip_prefix(PNG_XMP) == Some(xml.as_bytes())
        }) {
            return Ok(());
        }
    }
    Err(io::Error::other(
        "Não foi possível verificar os metadados de imagem gravados",
    ))
}

pub fn matches_png_xmp(meta: &MetadataOverrides, value: &str) -> bool {
    packet(meta).ok().flatten().as_deref() == Some(value)
}

/// Keep only the EXIF orientation needed to display the unchanged pixels.
fn orientation_only(exif: &[u8]) -> Option<Vec<u8>> {
    let little = match exif.get(..4)? {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let read_short = |at| {
        let bytes = exif.get(at..)?.get(..2)?.try_into().ok()?;
        Some(if little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    };
    let offset = exif.get(4..8)?.try_into().ok()?;
    let offset = if little {
        u32::from_le_bytes(offset)
    } else {
        u32::from_be_bytes(offset)
    } as usize;
    let count = usize::from(read_short(offset)?);
    let entries = exif.get(offset..)?.get(2..)?;
    for (index, _) in entries.chunks_exact(12).take(count).enumerate() {
        let at = offset + 2 + index * 12;
        if read_short(at)? == 0x0112 && read_short(at + 2)? == 3 {
            let value = read_short(at + 8)?;
            if (2..=8).contains(&value) {
                let mut minimal =
                    b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\0\0\0\0\0\0\0\0".to_vec();
                minimal[18] = value as u8;
                return Some(minimal);
            }
        }
    }
    None
}

pub(super) fn rewrite_original(
    source: &Path,
    output: &Path,
    ext: &str,
    strip: bool,
    fields: &MetadataOverrides,
) -> io::Result<()> {
    let bytes = fs::read(source)?.into();
    match ext {
        "jpg" | "jpeg" => {
            let mut jpeg = Jpeg::from_bytes(bytes).map_err(io::Error::other)?;
            if jpeg
                .segments()
                .iter()
                .any(|s| s.marker() == 0xe2 && s.contents().starts_with(b"MPF\0"))
            {
                return Err(io::Error::other(
                    "JPEG com múltiplas imagens (MPF) não suportado sem recodificação",
                ));
            }
            if strip {
                let orientation = jpeg.exif().as_deref().and_then(orientation_only);
                jpeg.segments_mut().retain(|s| match s.marker() {
                    0xe0 => s.contents().starts_with(b"JFIF\0"),
                    0xe2 => s.contents().starts_with(b"ICC_PROFILE\0"),
                    0xee => s.contents().starts_with(b"Adobe"),
                    0xe1..=0xef | 0xfe => false,
                    _ => true,
                });
                jpeg.set_exif(orientation.map(Into::into));
            }
            jpeg.encoder().write_to(fs::File::create(output)?)?;
            write_fields(output, ImageCodec::Jpeg, fields)
        }
        "png" => {
            let mut png = Png::from_bytes(bytes).map_err(io::Error::other)?;
            if strip {
                let orientation = png.exif().as_deref().and_then(orientation_only);
                png.chunks_mut().retain(|c| {
                    !matches!(&c.kind(), b"tEXt" | b"zTXt" | b"iTXt" | b"tIME" | b"eXIf")
                });
                png.set_exif(orientation.map(Into::into));
            }
            png.encoder().write_to(fs::File::create(output)?)?;
            write_fields(output, ImageCodec::Png, fields)
        }
        "webp" => {
            let mut webp = WebP::from_bytes(bytes).map_err(io::Error::other)?;
            let xmp = packet(fields)?;
            if strip {
                let orientation = webp.exif().as_deref().and_then(orientation_only);
                webp.remove_chunks_by_id(*b"EXIF");
                if let Some(exif) = orientation {
                    webp.chunks_mut()
                        .push(RiffChunk::new(*b"EXIF", RiffContent::Data(exif.into())));
                }
            }
            if strip || xmp.is_some() {
                webp.remove_chunks_by_id(*b"XMP ");
            }
            if let Some(xmp) = xmp {
                webp.chunks_mut().push(RiffChunk::new(
                    *b"XMP ",
                    RiffContent::Data(xmp.into_bytes().into()),
                ));
            }
            let flags = (u8::from(webp.has_chunk(*b"EXIF")) << 3)
                | (u8::from(webp.has_chunk(*b"XMP ")) << 2);
            if let Some(header) = webp.chunks_mut().iter_mut().find(|c| c.id() == *b"VP8X") {
                let mut data = header
                    .content()
                    .data()
                    .filter(|d| d.len() == 10)
                    .ok_or_else(|| io::Error::other("Cabeçalho WebP inválido"))?
                    .to_vec();
                data[0] = (data[0] & !0x0c) | flags;
                *header.content_mut() = RiffContent::Data(data.into());
            } else if flags != 0 {
                let (width, height) = webp
                    .dimensions()
                    .ok_or_else(|| io::Error::other("Dimensões WebP inválidas"))?;
                let has_alpha = webp
                    .chunk_by_id(*b"VP8L")
                    .and_then(|c| c.content().data())
                    .and_then(|data| data.get(4))
                    .is_some_and(|byte| byte & 0x10 != 0);
                let mut header = vec![flags | (u8::from(has_alpha) << 4), 0, 0, 0];
                header.extend_from_slice(&(width - 1).to_le_bytes()[..3]);
                header.extend_from_slice(&(height - 1).to_le_bytes()[..3]);
                webp.chunks_mut().insert(
                    0,
                    RiffChunk::new(*b"VP8X", RiffContent::Data(header.into())),
                );
            }
            webp.encoder().write_to(fs::File::create(output)?)?;
            Ok(())
        }
        _ => Err(io::Error::other(
            "Formato de imagem não suportado para alterar só metadados",
        )),
    }
}
