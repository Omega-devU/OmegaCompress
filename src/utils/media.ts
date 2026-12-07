import {
  ArchiveFormat,
  ArchivePackConfig,
  BatchEstimate,
  InputFileItem,
  ImageCodecChoice,
  ImageScaleMode,
  MediaConfig,
  ProbeResult,
  ScaleClass,
  ScaleMode,
  VideoCodecFamily,
} from "../types";
import { hasEfficientBitrate, hasEfficientPhotoDensity, isSdr } from "./mediaEfficiency";

export const DEFAULT_IMAGE_PIXEL_CEILING = 4000;
export const MIN_IMAGE_PIXEL_CEILING = 64;
export const MAX_IMAGE_PIXEL_CEILING = 8192;

export function imagePixelCeiling(scale: ImageScaleMode | undefined): number | null {
  if (typeof scale !== "object" || !("MaxPixels" in scale)) return null;
  const max = scale.MaxPixels;
  return Number.isInteger(max) && max >= MIN_IMAGE_PIXEL_CEILING && max <= MAX_IMAGE_PIXEL_CEILING
    ? max
    : null;
}

export function imageExceedsPixelCeiling(item: InputFileItem, limit: number | null): boolean {
  return limit !== null && item.probe.category === "Image"
    && (probeMediaDimensions(item.probe)?.longSide ?? 0) > limit;
}

export function defaultImageSpeedForCodec(_codec?: ImageCodecChoice): number {
  return 6;
}

export function isAnimatedImageItem(item: InputFileItem): boolean {
  if (item.probe.category !== "Image") return false;
  if (item.probe.streams.some((s) => s.codec_type === "video" && (s.nb_frames ?? 0) > 1)) {
    return true;
  }
  const fmt = (item.probe.format_name ?? "").toLowerCase();
  if (fmt.split(",").some((t) => t.trim() === "apng" || t.trim().endsWith("_anim"))) {
    return true;
  }
  const ext = getLowerExtension(item.path);
  const allUnknownFrames = item.probe.streams.every((s) => s.nb_frames == null);
  return (
    allUnknownFrames &&
    ["gif", "webp", "avif", "apng", "jxl"].includes(ext) &&
    (item.probe.duration_s ?? 0) > 0.05
  );
}

export function getLowerExtension(path: string): string {
  const dot = path.lastIndexOf(".");
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (dot <= slash || dot === path.length - 1) return "";
  return path.slice(dot + 1).toLowerCase();
}

export function supportsAnimatedImageControls(item: InputFileItem): boolean {
  return ["gif", "webp", "avif"].includes(getLowerExtension(item.path)) && isAnimatedImageItem(item);
}

export function isAlreadyOptimizedImageFormat(item: InputFileItem): boolean {
  if (item.probe.category !== "Image") return false;
  if (item.probe.avif_density === "recompress") return false;
  const ext = getLowerExtension(item.path);
  if (["heic", "heif"].includes(ext) && item.probe.streams.length === 1) {
    const stream = item.probe.streams[0];
    const dims = probeMediaDimensions(item.probe);
    if (stream.codec_name === "hevc" && stream.nb_frames === 1 && isSdr(stream) &&
        /^yuvj?(420|422|444)p$/.test(stream.pix_fmt ?? "") && dims &&
        item.probe.size_bytes * 8 > 3.75 * dims.width * dims.height) return false;
  }
  if (["avif", "heic", "heif"].includes(ext)) return true;
  const fmt = (item.probe.format_name ?? "").toLowerCase();
  return fmt.split(",").some((t) => ["avif", "heic", "heif"].includes(t.trim()));
}

type Translate = (pt: string, en: string) => string;

export function imagePreservationLabel(item: InputFileItem, tr: Translate) {
  return item.probe.avif_density === "efficient"
    ? tr("Já otimizado", "Already optimized")
    : tr("Preservar original", "Preserve original");
}

export function imagePreservationHint(item: InputFileItem, tr: Translate) {
  if (item.probe.avif_density === "recompress") {
    return tr("A imagem AVIF ocupa mais bits por pixel que o limite para esta resolução. O app tentará comprimi-la.",
      "This AVIF image exceeds the bits-per-pixel threshold for its resolution. The app will try compressing it.");
  }
  if (item.probe.avif_density === "sample") {
    return tr("Esta foto está na faixa intermediária. Use Testar amostra no editor individual para comparar, ou desmarque para converter.",
      "This photo falls in the intermediate range. Use Test sample in the individual editor to compare, or uncheck to convert.");
  }
  if (item.probe.avif_density === "efficient") {
    return tr("O tamanho desta foto está dentro da referência para a resolução. Desmarque para converter.",
      "This photo is within the reference size for its resolution. Uncheck to convert.");
  }
  return tr("O app preserva este formato ou perfil por padrão. Desmarque para converter.",
    "The app preserves this format or profile by default. Uncheck to convert.");
}

export function isImageConvertibleForConfig(
  item: InputFileItem,
  imageOpts: MediaConfig["image"],
): boolean {
  const ext = getLowerExtension(item.path);
  const fmt = (item.probe.format_name ?? "").toLowerCase();
  const isGif = ext === "gif" || fmt.split(",").some((t) => t.trim() === "gif");
  if (isGif) {
    return ["avif", "webp"].includes(imageOpts.codec ?? "avif");
  }
  const animated = item.probe.streams.some(s => s.codec_type === "video" && (s.nb_frames ?? 0) > 1);
  if (animated && (ext === "avif" && imageOpts.codec === "jpeg" ||
      ext === "webp" && (imageOpts.codec === "png" || imageOpts.codec === "jpeg"))) return false;
  if (isAlreadyOptimizedImageFormat(item)) {
    return (imageOpts.keepOptimizedFormats ?? true) === false
      || imageExceedsPixelCeiling(item, imagePixelCeiling(imageOpts.scaleMode));
  }
  if (item.probe.avif_density === "recompress") return true;
  if (["heic", "heif"].includes(ext)) return true;
  if (fmt.split(",").some((t) => ["apng", "jpegxl_pipe", "jxl_pipe"].includes(t.trim()))) {
    return false;
  }
  return ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"].includes(ext);
}

export function keepsEfficientMedia(item: InputFileItem, config: MediaConfig): boolean {
  if (!item.included || config.allowLarger || config.image.keepOptimizedFormats === false) return false;
  const category = item.probe.category;
  if (category === "Other") return false;
  const key = category === "Image" ? "image" : category === "Video" ? "video" : "audio";
  if (config.fileOverrides?.[item.path]?.[key] || !config[key].enabled || config[key].stripMetadata ||
      Object.values(config[key].metadataOverrides).some((value) => value.trim())) return false;
  if (category === "Image") {
    const denoiseActive =
      config.mode === "advanced" && (config.image.denoise ?? "off") !== "off";
    return (
      !denoiseActive &&
      !(supportsAnimatedImageControls(item) && (config.image.maxAnimationFps != null || config.image.animationDeflicker)) &&
      (config.image.scaleMode ?? "Original") === "Original" &&
      config.image.codec !== "png" &&
      !config.image.avifLossless &&
      hasEfficientPhotoDensity(item.probe)
    );
  }
  if (category === "Video" &&
      (config.video.scaleMode !== "Original" || config.video.maxFps != null ||
       config.video.rateMode === "vbr" || config.video.outputContainer !== "auto")) return false;
  if (category === "Audio" && config.audio.mono &&
      item.probe.streams.some((stream) => stream.codec_type === "audio" && stream.channels !== 1)) return false;
  return hasEfficientBitrate(item.probe);
}

export function mediaAction(item: InputFileItem, config: MediaConfig) {
  const category = item.probe.category;
  if (category === "Other") return "copy";
  const key = category === "Image" ? "image" : category === "Video" ? "video" : "audio";
  const ov = config.fileOverrides?.[item.path]?.[key];
  const enabled = ov?.enabled ?? config[key].enabled;
  if (item.included && !enabled && !config[key].enabled &&
      (config[key].stripMetadata || Object.values(config[key].metadataOverrides ?? {}).some((value) => value.trim()))) {
    return "metadata";
  }
  if (item.included && enabled) {
    if (keepsEfficientMedia(item, config)) return item.originalAction ?? config.originalAction;
    if (category === "Image") {
      const effectiveImg = { ...config.image, ...(config.fileOverrides?.[item.path]?.image ?? {}) };
      if (!isImageConvertibleForConfig(item, effectiveImg)) {
        return item.originalAction ?? config.originalAction;
      }
    }
    return "convert";
  }
  return item.originalAction ?? config.originalAction;
}

export function originalBitrate(item: InputFileItem) {
  const { streams, bit_rate, duration_s, size_bytes } = item.probe;
  const type = item.probe.category === "Audio" ? "audio" : "video";
  const stream = streams.find((s) => s.codec_type === type && !s.attached_pic);
  if (stream?.bit_rate && stream.bit_rate > 0) return { kbps: Math.round(stream.bit_rate / 1000), total: false };
  const total = bit_rate || (duration_s && duration_s > 0 ? size_bytes * 8 / duration_s : 0);
  return total > 0 ? { kbps: Math.round(total / 1000), total: true } : null;
}

export function defaultPackLevel(format: string) {
  return format === "zip" || format === "7z_lzma2" ? 5 : 7;
}

export function scaleClassLongSide(cls: ScaleClass): number {
  switch (cls) {
    case "P2160":
      return 3840;
    case "P1440":
      return 2560;
    case "P1080":
      return 1920;
    case "P900":
      return 1600;
    case "P720":
      return 1280;
    case "P540":
      return 960;
  }
}

export function stepDownLongSide(longSide: number): number {
  if (longSide >= 3200) return 2560;
  if (longSide >= 2240) return 1920;
  if (longSide >= 1760) return 1600;
  if (longSide >= 1440) return 1280;
  if (longSide >= 1120) return 960;
  return longSide;
}

export function effectiveVideoLongSide(
  sourceLongSide: number | null | undefined,
  scaleMode: ScaleMode,
  allowUpscale = false,
): number {
  const base = sourceLongSide && sourceLongSide > 0 ? sourceLongSide : 1920;
  if (scaleMode === "Original") return base;
  if (scaleMode === "StepDown") return stepDownLongSide(base);
  const target = scaleClassLongSide(scaleMode.MaxClass);
  if (allowUpscale) return target;
  return sourceLongSide && sourceLongSide > 0 ? Math.min(sourceLongSide, target) : target;
}

export function primaryVideoStream(probe: ProbeResult) {
  let best: ProbeResult["streams"][number] | undefined;
  let bestArea = -1;
  let bestFrames = -1;
  for (const s of probe.streams) {
    if (s.codec_type.toLowerCase() !== "video" || s.attached_pic) continue;
    const area = (s.width ?? 0) * (s.height ?? 0);
    const frames = s.nb_frames ?? 1;
    if (!best || area > bestArea || (area === bestArea && frames > bestFrames)) {
      best = s;
      bestArea = area;
      bestFrames = frames;
    }
  }
  return best;
}

export function probeVideoLongSide(probe: ProbeResult): number | null {
  const vs = primaryVideoStream(probe);
  return vs && vs.width && vs.height ? Math.max(vs.width, vs.height) : null;
}

export function probeMediaDimensions(
  probe: ProbeResult,
): { width: number; height: number; longSide: number; shortSide: number } | null {
  const dimensions = (probe.category === "Image" ? probe.tile_grid : null) ?? primaryVideoStream(probe);
  if (!dimensions?.width || !dimensions.height || dimensions.width <= 0 || dimensions.height <= 0) return null;
  const { width, height } = dimensions;
  return {
    width,
    height,
    longSide: Math.max(width, height),
    shortSide: Math.min(width, height),
  };
}

export function probeVideoFps(probe: ProbeResult): number | null {
  const vs = primaryVideoStream(probe);
  if (!vs) return null;
  if (vs.fps && Number.isFinite(vs.fps) && vs.fps > 0) {
    return Math.round(vs.fps);
  }
  if (vs.nb_frames && vs.nb_frames > 1 && probe.duration_s && probe.duration_s > 0) {
    const est = vs.nb_frames / probe.duration_s;
    if (Number.isFinite(est) && est > 0 && est <= 240) return Math.round(est);
  }
  return null;
}

export function resolutionTierKey(longSide: number): string {
  if (longSide >= 3200) return "2160p";
  if (longSide >= 2240) return "1440p";
  if (longSide >= 1760) return "1080p";
  if (longSide >= 1440) return "900p";
  if (longSide >= 1120) return "720p";
  if (longSide >= 880) return "540p";
  return "480p";
}

export function resolutionTierRank(longSide: number): number {
  if (longSide >= 3200) return 7;
  if (longSide >= 2240) return 6;
  if (longSide >= 1760) return 5;
  if (longSide >= 1440) return 4;
  if (longSide >= 1120) return 3;
  if (longSide >= 880) return 2;
  return 1;
}

export function resolutionTierDisplay(longSide: number, isEn = false): string {
  if (longSide >= 3200) return "2160p (4K)";
  if (longSide >= 2240) return "1440p (QHD)";
  if (longSide >= 1760) return "1080p (Full HD)";
  if (longSide >= 1440) return "900p";
  if (longSide >= 1120) return "720p (HD)";
  if (longSide >= 880) return "540p (qHD)";
  return isEn ? "480p / SD" : "480p / SD";
}

export interface VideoBatchHomogeneity {
  videoCount: number;
  isHomogeneous: boolean;
  differentResolution: boolean;
  differentFps: boolean;
  outputLongSide: number;
  outputFps: number;
}

/**
 * Checks whether all active videos in the batch share the same effective output resolution and FPS.
 * - If scaleMode is a ceiling (`{ MaxClass }`), resolution is homogeneous only if all videos output at that same resolution
 *   (i.e. none of the videos is smaller than the ceiling, or all share the exact same output resolution).
 * - If maxFps is set, FPS is homogeneous only if all videos output at that same FPS (none is below the ceiling, or all share the same FPS).
 */
export function analyzeVideoBatchHomogeneity(
  files: InputFileItem[],
  videoConfig: MediaConfig["video"],
  allowUpscale = false,
): VideoBatchHomogeneity {
  const allVideos = files.filter((f) => f.probe.category === "Video");
  const active = allVideos.filter((f) => f.included);
  const pool = active.length > 0 ? active : allVideos;
  if (pool.length <= 1) {
    const first = pool[0];
    const srcLong = first ? probeVideoLongSide(first.probe) : null;
    const outLong = effectiveVideoLongSide(srcLong, videoConfig.scaleMode, allowUpscale);
    const srcFps = (first ? probeVideoFps(first.probe) : null) ?? 30;
    const outFps = videoConfig.maxFps != null ? Math.min(srcFps, videoConfig.maxFps) : srcFps;
    return {
      videoCount: pool.length,
      isHomogeneous: true,
      differentResolution: false,
      differentFps: false,
      outputLongSide: outLong,
      outputFps: outFps,
    };
  }

  const capLong =
    typeof videoConfig.scaleMode === "object" && "MaxClass" in videoConfig.scaleMode
      ? scaleClassLongSide(videoConfig.scaleMode.MaxClass)
      : null;
  const capFps = videoConfig.maxFps;

  const outResKeys = new Set<string>();
  const outLongSides: number[] = [];
  const outFpsSet = new Set<number>();
  let anyBelowResCap = false;
  let anyBelowFpsCap = false;

  for (const v of pool) {
    const dims = probeMediaDimensions(v.probe);
    const srcLong = dims?.longSide ?? 1920;
    const srcShort = dims?.shortSide ?? 1080;
    const outLong = effectiveVideoLongSide(srcLong, videoConfig.scaleMode, allowUpscale);
    outLongSides.push(outLong);

    if (capLong != null) {
      if (!allowUpscale && srcLong < capLong) anyBelowResCap = true;
      outResKeys.add(resolutionTierKey(outLong));
    } else if (videoConfig.scaleMode === "StepDown") {
      outResKeys.add(resolutionTierKey(outLong));
    } else {
      outResKeys.add(`${resolutionTierKey(srcLong)}:${Math.round(srcShort / 16)}`);
    }

    const srcFps = probeVideoFps(v.probe) ?? 30;
    const outFps = capFps != null ? Math.min(srcFps, capFps) : srcFps;
    if (capFps != null && srcFps < capFps) {
      anyBelowFpsCap = true;
    }
    outFpsSet.add(outFps);
  }

  const differentResolution =
    outResKeys.size > 1 || (capLong != null && anyBelowResCap && outResKeys.size > 1);
  const differentFps =
    outFpsSet.size > 1 || (capFps != null && anyBelowFpsCap && outFpsSet.size > 1);

  return {
    videoCount: pool.length,
    isHomogeneous: !differentResolution && !differentFps,
    differentResolution,
    differentFps,
    outputLongSide: outLongSides[0] ?? 1920,
    outputFps: Array.from(outFpsSet)[0] ?? 30,
  };
}

/**
 * Resolution-, FPS-, and codec-aware suggested VBR bitrate (in kbps, rounded to 50 kbps).
 * At 1080p 30fps, H.265/HEVC targets ~2500 kbps, VP9 ~2350 kbps, AV1 ~1950 kbps,
 * scaling smoothly with pixel count and frame rate and capped below the source bitrate.
 */
export function computeSuggestedVideoVbrKbps(
  outputLongSide: number,
  outputFps: number,
  codecFamily: VideoCodecFamily,
  sourceKbps?: number | null,
): number {
  const safeLong = Math.max(420, outputLongSide || 1920);
  const safeFps = Math.max(15, Math.min(120, outputFps || 30));
  const resFactor = Math.pow(safeLong / 1920, 1.72);
  const fpsFactor = Math.pow(safeFps / 30, 0.62);
  const codecFactor =
    codecFamily === "av1"
      ? 0.78
      : codecFamily === "vp9"
        ? 0.94
        : codecFamily === "h264"
          ? 1.32
          : 1.0;

  let target = 2500 * resFactor * fpsFactor * codecFactor;
  if (sourceKbps != null && sourceKbps > 0) {
    target = Math.min(target, sourceKbps * 0.72);
  }
  const rounded = Math.round(target / 50) * 50;
  return Math.min(50000, Math.max(150, rounded));
}

export function batchRepresentativeVideoLongSide(
  files: InputFileItem[],
  scaleMode: ScaleMode,
  allowUpscale = false,
): number {
  const videos = files.filter((f) => f.probe.category === "Video");
  const active = videos.filter((f) => f.included);
  const pool = active.length > 0 ? active : videos;
  if (pool.length === 0) return effectiveVideoLongSide(null, scaleMode, allowUpscale);
  const sides = pool
    .map((f) => effectiveVideoLongSide(probeVideoLongSide(f.probe), scaleMode, allowUpscale))
    .sort((a, b) => a - b);
  const mid = Math.floor(sides.length / 2);
  if (sides.length % 2 === 1) return sides[mid];
  return Math.round((sides[mid - 1] + sides[mid]) / 2);
}

export function videoResolutionCrfOffset(outputLongSide: number): number {
  if (!Number.isFinite(outputLongSide) || outputLongSide <= 0) return 0;
  if (outputLongSide >= 3200) return 3;
  if (outputLongSide >= 2240) return 2;
  if (outputLongSide >= 1760) return 0;
  if (outputLongSide >= 1120) return -2;
  return -4;
}

export function defaultCrf(
  codec: VideoCodecFamily | string,
  isUsingGpu = false,
  outputLongSide = 1920,
) {
  const rfMin = codec === "vp9" ? 30 : codec === "hevc" ? 20 : codec === "h264" ? 18 : 28;
  const rfMax =
    codec === "vp9"
      ? 42
      : codec === "hevc"
        ? 36
        : codec === "h264"
          ? 32
          : isUsingGpu
            ? 40
            : 48;
  const base1080 =
    codec === "hevc" ? 28 : codec === "h264" ? 24 : codec === "vp9" ? 36 : isUsingGpu ? 34 : 40;
  const offset = videoResolutionCrfOffset(outputLongSide);
  return Math.min(rfMax, Math.max(rfMin, base1080 + offset));
}

export function isFastAutoSampleCandidate(item: InputFileItem): boolean {
  const { category, size_bytes, duration_s } = item.probe;
  if (category === "Image") return size_bytes <= 6_000_000;
  if (category === "Audio") return (duration_s ?? 0) <= 30 || size_bytes <= 4_000_000;
  if (category === "Video") return (duration_s != null && duration_s > 0 && duration_s <= 6.0) || size_bytes <= 4_500_000;
  return false;
}

const TEXT_DOC_EXTS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml",
  "ini", "cfg", "conf", "log", "nfo", "bat", "cmd", "ps1", "sh", "py", "js",
  "jsx", "ts", "tsx", "rs", "toml", "html", "htm", "css", "sql", "srt", "ass",
  "ssa", "vtt", "svg", "rtf",
]);
const RAW_UNCOMPRESSED_EXTS = new Set([
  "bmp", "wav", "aiff", "tif", "tiff", "ppm", "pgm", "pbm", "tga", "tar",
]);
const MODERATE_DOC_EXTS = new Set([
  "pdf", "doc", "xls", "ppt", "exe", "dll", "msi", "bin", "dat", "db", "sqlite",
]);
const ZIP_CONTAINER_DOC_EXTS = new Set([
  "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub", "jar", "apk",
]);
const COMPRESSED_MEDIA_EXTS = new Set([
  "mp4", "mkv", "webm", "mov", "m4v", "avi", "wmv", "flv", "mp3", "flac", "ogg",
  "opus", "m4a", "aac", "wma", "jpg", "jpeg", "png", "webp", "avif", "gif",
  "7z", "zip", "zst", "zstd", "rar", "gz", "bz2", "xz",
]);

function resolvePackFormatAndLevel(packConfig: ArchivePackConfig): {
  format: ArchiveFormat;
  level: number;
} {
  const format: ArchiveFormat =
    packConfig.mode === "basic"
      ? packConfig.useZipCompat
        ? "zip"
        : packConfig.encrypt
          ? "7z"
          : "zst"
      : packConfig.format;
  const level =
    format === "zip"
      ? 5
      : format === "7z_lzma2"
        ? Math.min(9, Math.max(1, packConfig.level || 5))
        : Math.min(19, Math.max(1, packConfig.level || 7));
  return { format, level };
}

function archiveDocCompressionRatios(
  ext: string,
  fmt: ArchiveFormat,
  level: number,
): [number, number] {
  const levelMult =
    fmt === "zip"
      ? 1.14
      : fmt === "7z_lzma2"
        ? Math.pow(0.975, Math.min(9, level) - 5) * 0.94
        : Math.pow(0.985, Math.min(19, level) - 7);

  let baseMin = 0.62;
  let baseMax = 0.80;
  if (TEXT_DOC_EXTS.has(ext)) {
    baseMin = 0.16;
    baseMax = 0.30;
  } else if (RAW_UNCOMPRESSED_EXTS.has(ext)) {
    baseMin = 0.38;
    baseMax = 0.58;
  } else if (MODERATE_DOC_EXTS.has(ext)) {
    baseMin = 0.58;
    baseMax = 0.78;
  } else if (ZIP_CONTAINER_DOC_EXTS.has(ext)) {
    baseMin = 0.84;
    baseMax = 0.94;
  } else if (COMPRESSED_MEDIA_EXTS.has(ext)) {
    return [0.985, 0.998];
  }

  return [
    Math.min(0.98, Math.max(0.08, baseMin * levelMult)),
    Math.min(0.995, Math.max(0.12, baseMax * levelMult)),
  ];
}

export interface SampledArchiveRatioEntry {
  specKey: string;
  ratio: number;
  fullFile: boolean;
}

export function estimateFinalOutputRange(
  outputFiles: InputFileItem[],
  mediaConfig: MediaConfig,
  estimate: BatchEstimate | null,
  applyPackaging: boolean,
  packConfig: ArchivePackConfig,
  effectivePackByPath?: Map<string, { format: ArchiveFormat; level: number }>,
  sampledArchiveRatios?: Record<string, SampledArchiveRatioEntry>,
): { origBytes: number; minBytes: number; maxBytes: number } {
  const estByPath = new Map(estimate?.items.map((it) => [it.path, it]) ?? []);
  const defaultPack = resolvePackFormatAndLevel(packConfig);
  let origBytes = 0;
  let minBytes = 0;
  let maxBytes = 0;

  for (const file of outputFiles) {
    const orig = file.probe.size_bytes;
    origBytes += orig;
    const itemEst = estByPath.get(file.path);
    const act = mediaAction(file, mediaConfig);
    const filePackSpec = effectivePackByPath
      ? effectivePackByPath.get(file.path) ?? null
      : applyPackaging
        ? defaultPack
        : null;
    const isPacked = filePackSpec !== null;

    if (act === "convert" && itemEst && !itemEst.passthrough) {
      const factor = isPacked ? 0.995 : 1.0;
      minBytes += Math.round(itemEst.min_bytes * factor);
      maxBytes += Math.round(itemEst.max_bytes * factor);
    } else if (filePackSpec) {
      const specKey = `${filePackSpec.format}:${filePackSpec.level}`;
      const sampled = sampledArchiveRatios?.[file.path];
      if (sampled && sampled.specKey === specKey) {
        if (sampled.fullFile) {
          const exact = Math.max(1, Math.round(orig * sampled.ratio));
          minBytes += exact;
          maxBytes += exact;
        } else {
          const lo = Math.max(1, Math.round(orig * Math.max(0.01, sampled.ratio * 0.95)));
          const hi = Math.max(lo, Math.round(orig * Math.min(1.03, sampled.ratio * 1.05)));
          minBytes += lo;
          maxBytes += hi;
        }
      } else {
        const ext = getLowerExtension(file.path);
        let [rMin, rMax] = archiveDocCompressionRatios(ext, filePackSpec.format, filePackSpec.level);
        const ratio = file.archiveSampleRatio;
        if (ratio != null && Number.isFinite(ratio)) {
          // Solid archives can reuse data beyond the short independent Deflate sample.
          const solid = filePackSpec.format !== "zip";
          rMin = ratio >= 0.97 ? 0.91 : Math.max(0.001, ratio * (solid ? 0.42 : 0.80));
          rMax = Math.min(1.02, ratio * 1.20 + 0.015);
        }
        minBytes += Math.max(1, Math.round(orig * rMin));
        maxBytes += Math.max(1, Math.round(orig * rMax));
      }
    } else {
      minBytes += orig;
      maxBytes += orig;
    }
  }

  return {
    origBytes,
    minBytes,
    maxBytes: Math.max(minBytes, maxBytes),
  };
}

export function formatVideoCodecLabel(codecName?: string | null): string | null {
  const norm = codecName?.trim().toLowerCase();
  if (!norm) return null;
  switch (norm) {
    case "h264":
    case "avc":
    case "avc1":
      return "H.264";
    case "hevc":
    case "h265":
    case "hev1":
    case "hvc1":
      return "H.265 / HEVC";
    case "av1":
    case "av01":
      return "AV1";
    case "vp9":
      return "VP9";
    case "vp8":
      return "VP8";
    case "mpeg4":
      return "MPEG-4";
    case "mpeg2video":
      return "MPEG-2";
    case "mpeg1video":
      return "MPEG-1";
    case "prores":
      return "ProRes";
    case "mjpeg":
      return "MJPEG";
    case "theora":
      return "Theora";
    case "vc1":
      return "VC-1";
    default:
      return codecName!.trim().toUpperCase();
  }
}

export interface VideoPresetSpec {
  min: number;
  max: number;
  defaultPreset: number;
  isVp9: boolean;
  presetLabels: Record<number, string>;
  tooltipPt: string;
  tooltipEn: string;
}

export function getVideoPresetSpec(
  codecFamily: VideoCodecFamily,
  isUsingGpu: boolean,
  activeGpuEncoder?: string | null,
  outputLongSide?: number | null,
): VideoPresetSpec {
  if (codecFamily === "vp9" && !isUsingGpu) {
    return {
      min: 2,
      max: 4,
      defaultPreset: 4,
      isVp9: true,
      presetLabels: { 2: "cpu-used 2", 3: "cpu-used 3", 4: "cpu-used 4" },
      tooltipPt:
        "Controla a velocidade da CPU (VP9 · cpu-used):\n2: mais lento e menor arquivo\n3: intermediário\n4: equilibrado / mais rápido (padrão)",
      tooltipEn:
        "Controls CPU speed (VP9 · cpu-used):\n2: slower & smaller file\n3: intermediate\n4: balanced / faster (default)",
    };
  }

  if (isUsingGpu) {
    const enc = activeGpuEncoder ?? "";
    if (enc.includes("_amf")) {
      return {
        min: 5,
        max: 8,
        defaultPreset: 7,
        isVp9: false,
        presetLabels: { 5: "high_quality", 6: "quality", 7: "balanced", 8: "speed" },
        tooltipPt:
          "Controla a qualidade/velocidade da GPU AMD (AMF):\n5: high_quality · 6: quality\n7: balanced (padrão)\n8: speed (mais rápido)",
        tooltipEn:
          "Controls AMD GPU quality/speed (AMF):\n5: high_quality · 6: quality\n7: balanced (default)\n8: speed (fastest)",
      };
    }
    if (enc.includes("_qsv")) {
      return {
        min: 5,
        max: 9,
        defaultPreset: 7,
        isVp9: false,
        presetLabels: { 5: "slower", 6: "slow", 7: "medium", 8: "fast", 9: "veryfast" },
        tooltipPt:
          "Controla o preset da GPU Intel (QSV):\n5: slower · 6: slow\n7: medium (padrão)\n8: fast · 9: veryfast",
        tooltipEn:
          "Controls Intel GPU preset (QSV):\n5: slower · 6: slow\n7: medium (default)\n8: fast · 9: veryfast",
      };
    }
    if (enc.includes("_vaapi")) {
      return {
        min: 5,
        max: 9,
        defaultPreset: 7,
        isVp9: false,
        presetLabels: {},
        tooltipPt:
          "No encoder Linux (VAAPI), o driver controla a velocidade diretamente e não usa presets como p7–p3.",
        tooltipEn:
          "On Linux VAAPI, the GPU driver controls encoding speed directly without presets like p7–p3.",
      };
    }
    return {
      min: 5,
      max: 9,
      defaultPreset: 7,
      isVp9: false,
      presetLabels: { 5: "p7", 6: "p6", 7: "p5", 8: "p4", 9: "p3" },
      tooltipPt:
        "Controla o preset da GPU NVIDIA (NVENC):\n5: p7 (mais lento e menor arquivo) · 6: p6\n7: p5 (padrão)\n8: p4 · 9: p3 (mais rápido)",
      tooltipEn:
        "Controls NVIDIA GPU preset (NVENC):\n5: p7 (slowest & smallest) · 6: p6\n7: p5 (default)\n8: p4 · 9: p3 (fastest)",
    };
  }

  if (codecFamily === "hevc" || codecFamily === "h264") {
    const label = codecFamily === "hevc" ? "H.265 · libx265" : "H.264 · libx264";
    return {
      min: 5,
      max: 9,
      defaultPreset: 7,
      isVp9: false,
      presetLabels: { 5: "slower", 6: "slow", 7: "medium", 8: "fast", 9: "faster" },
      tooltipPt: `Controla o preset da CPU (${label}):\n5: slower · 6: slow\n7: medium (equilibrado / padrão)\n8: fast · 9: faster (mais rápido)`,
      tooltipEn: `Controls CPU preset (${label}):\n5: slower · 6: slow\n7: medium (balanced / default)\n8: fast · 9: faster (fastest)`,
    };
  }

  const svtDefault =
    outputLongSide != null && outputLongSide > 0 && outputLongSide < 1760 ? 5 : 6;
  return {
    min: 4,
    max: 9,
    defaultPreset: svtDefault,
    isVp9: false,
    presetLabels: {},
    tooltipPt:
      outputLongSide != null
        ? `Controla o preset da CPU (AV1 · SVT-AV1 4.3):\n4: mais lento e menor arquivo\n${svtDefault}: equilibrado sugerido (${svtDefault === 5 ? "≤ 720p" : "≥ 1080p"})\n9: mais rápido`
        : "Controla o preset da CPU (AV1 · SVT-AV1 4.3):\n4: mais lento e menor arquivo\n5: equilibrado p/ ≤ 720p · 6: equilibrado p/ ≥ 1080p (padrão)\n9: mais rápido",
    tooltipEn:
      outputLongSide != null
        ? `Controls CPU preset (AV1 · SVT-AV1 4.3):\n4: slowest & smallest file\n${svtDefault}: recommended balanced (${svtDefault === 5 ? "≤ 720p" : "≥ 1080p"})\n9: fastest`
        : "Controls CPU preset (AV1 · SVT-AV1 4.3):\n4: slowest & smallest file\n5: balanced for ≤ 720p · 6: balanced for ≥ 1080p (default)\n9: fastest",
  };
}
