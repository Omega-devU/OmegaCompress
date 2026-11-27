import type { ProbeResult, StreamInfo } from "../types";

// Upper bounds for single progressive video tracks in SDR at 24–30 fps.
// Columns correspond to 360p, 480p, 720p, 1080p, 1440p and 2160p.
const VIDEO_CEILING: Readonly<Record<string, readonly number[]>> = {
  av1: [500, 900, 2000, 3500, 6000, 12000],
  hevc: [650, 1200, 3400, 5800, 8100, 16800],
  vp9: [650, 1200, 2500, 4500, 9000, 18000],
  h264: [950, 1800, 4500, 7800],
};
const VIDEO_DIMENSIONS = [[640, 360], [854, 480], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];

// 2024 HTTP Archive by WebM Project. More conservative than P90 for formats
// that are regularly worth converting, using the lower desktop/mobile median.
const PHOTO_MEDIAN: Readonly<Record<string, readonly number[]>> = {
  mjpeg: [3.03, 1.95, 1.79, 1.79, 1.72, 1.64, 1.47, 1.51, 1.50, 1.43, 1.30, 1.13, 1.06, 0.97, 0.97, 0.89, 1.08, 0.92, 1.08, 0.89, 0.91, 1.32, 0.89],
  webp: [1.69, 1.04, 0.84, 0.83, 0.84, 0.78, 0.66, 0.77, 0.70, 0.67, 0.56, 0.47, 0.37, 0.29, 0.24, 0.25, 0.30, 0.27, 0.28, 0.25, 0.26, 0.29, 0.17],
};
const AUDIO_CEILING: Readonly<Record<string, readonly number[]>> = {
  opus: [64, 128], mp3: [128, 192], aac: [96, 160], vorbis: [96, 192], wmav2: [96, 192],
  ac3: [96, 160, 384], eac3: [96, 160, 192],
};

export function isSdr(stream: StreamInfo): boolean {
  if (/^(smpte2084|arib-std-b67)$/i.test(stream.color_transfer ?? "")) return false;
  return /^(yuvj?(420|422|444)p|rgb24|bgr24)$/.test(stream.pix_fmt ?? "") ||
    /^(bt709|iec61966-2-1|smpte170m|bt2020-10|bt2020-12|gamma22|gamma28)$/.test(stream.color_transfer ?? "");
}

export function hasEfficientBitrate(probe: ProbeResult): boolean {
  const kind = probe.category === "Audio" ? "audio" : "video";
  const tracks = probe.streams.filter((stream) => stream.codec_type === kind && !stream.attached_pic);
  if (tracks.length !== 1) return false;
  const track = tracks[0];
  const codec = track.codec_name ?? "";
  const bitrate = track.bit_rate || probe.bit_rate ||
    (probe.duration_s && probe.duration_s > 0 ? probe.size_bytes * 8 / probe.duration_s : 0);
  if (kind === "audio") {
    if (["flac", "alac", "ape", "wmalossless"].includes(codec)) return true;
    const channels = track.channels;
    if (!channels) return false;
    const threshold = AUDIO_CEILING[codec]?.[channels === 6 ? 2 : channels <= 2 ? channels - 1 : -1];
    return Boolean(threshold && bitrate > 0 && bitrate <= threshold * 1000);
  }
  const { width, height, fps } = track;
  if (!width || !height || !fps || fps < 23 || fps > 30.1 || bitrate <= 0 || !isSdr(track) ||
      /^(tt|bb|tb|bt)$/.test(track.field_order ?? "")) return false;
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const bucket = VIDEO_DIMENSIONS.findIndex(([w,h]) => long <= w && short <= h);
  const ceiling = VIDEO_CEILING[codec]?.[bucket];
  return Boolean(ceiling && bitrate <= ceiling * 1000);
}

export function hasEfficientPhotoDensity(probe: ProbeResult): boolean {
  if (probe.streams.length !== 1) return false;
  const stream = probe.streams[0];
  const { width, height, codec_name, nb_frames } = stream;
  if (!width || !height || !codec_name || (nb_frames ?? 1) > 1 || !isSdr(stream)) return false;
  const pixels = width * height;
  if (pixels < 100_000 || !probe.size_bytes) return false;
  const bucket = pixels <= 1_000_000 ? Math.floor((pixels - 1) / 100_000)
    : Math.min(22, 9 + Math.floor((pixels - 1) / 1_000_000));
  const median = PHOTO_MEDIAN[codec_name]?.[bucket];
  return Boolean(median && probe.size_bytes * 8 / pixels <= median);
}
