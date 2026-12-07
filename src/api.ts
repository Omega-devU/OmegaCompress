import {
  analyzeVideoBatchHomogeneity,
  mediaAction,
  supportsAnimatedImageControls,
} from "./utils/media";
import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AppLanguage,
  ArchiveFormat,
  ArchiveListing,
  ArchivePackConfig,
  ArchiveProgressEvent,
  BatchEstimate,
  Category,
  DestinationMode,
  ErrorLogSnapshot,
  ExtractConflictPolicy,
  FinalizeItemResult,
  FinalizeResult,
  FsListing,
  InputFileItem,
  MediaConfig,
  MediaProgressEvent,
  OptimizationItemStatus,
  OptimizedItemResult,
  PermanentDeleteRequestItem,
  ProbeResult,
} from "./types";
import { clampAdvancedThreads, recommendedDefaultThreads } from "./utils/threads";

export interface CollectedInput {
  path: string;
  relative_path: string;
  size_bytes: number;
  modified_at_ms?: number | null;
  archive_sample_ratio?: number | null;
  known_document: boolean;
}

export interface SkippedInput {
  path: string;
  reason: string;
}

export type BackendVideoCodec =
  | "av1_cpu"
  | "av1_nvenc"
  | "av1_qsv"
  | "av1_vaapi"
  | "av1_amf"
  | "hevc_cpu"
  | "hevc_nvenc"
  | "hevc_qsv"
  | "hevc_amf"
  | "h264_cpu"
  | "h264_nvenc"
  | "h264_qsv"
  | "h264_amf"
  | "vp9"
  | "vp9_qsv"
  | "vp9_vaapi";

interface BackendMetadataOverrides {
  title: string | null;
  artist: string | null;
  album: string | null;
  date: string | null;
  comment: string | null;
}

interface BackendFileMediaOverride {
  video?: BackendMediaCompressionOptions["video"];
  audio?: BackendMediaCompressionOptions["audio"];
  image?: BackendMediaCompressionOptions["image"];
}

interface BackendMediaCompressionOptions {
  allow_larger: boolean;
  allow_upscale: boolean;
  cpu_threads: number | null;
  video: {
    enabled: boolean;
    codec: BackendVideoCodec;
    multipass: boolean;
    rate_control:
      | { basic: "low" | "medium" | "high" }
      | { constant_quality: number }
      | { vbr_kbps: number }
      | { adaptive: number };
    preset: number | null;
    scale: MediaConfig["video"]["scaleMode"];
    denoise_enabled: boolean;
    strip_metadata: boolean;
    metadata_overrides: BackendMetadataOverrides;
    output_container: "auto" | "mp4" | "mkv" | "webm";
    max_fps: number | null;
    audio_codec: "opus" | "aac" | "mp3" | "copy" | null;
    audio_bitrate_kbps: number | null;
  };
  audio: {
    enabled: boolean;
    codec: "opus" | "mp3";
    tier: "low" | "medium" | "high";
    mono: boolean;
    bitrate_kbps: number | null;
    strip_metadata: boolean;
    metadata_overrides: BackendMetadataOverrides;
  };
  image: {
    enabled: boolean;
    codec: "avif" | "webp" | "jpeg" | "png";
    tier: "low" | "medium" | "high";
    scale: NonNullable<MediaConfig["image"]["scaleMode"]>;
    quality: number | null;
    speed: number | null;
    denoise: "off" | "light" | "moderate";
    animation: { max_fps: number | null; deflicker: boolean };
    avif_lossless: boolean;
    png_color_bits: number | null;
    keep_optimized_formats: boolean;
    strip_metadata: boolean;
    metadata_overrides: BackendMetadataOverrides;
  };
  file_overrides?: Record<string, BackendFileMediaOverride>;
}

interface BackendOptimizeBatchResult {
  items: Array<{
    original_path: string;
    output_path: string;
    category: Category;
    status: OptimizationItemStatus;
    original_bytes: number;
    final_bytes: number;
    saved_bytes: number;
    saved_percent: number;
    output_ext: string;
    notice: string | null;
    error_detail: string | null;
  }>;
  total_original_bytes: number;
  total_final_bytes: number;
  total_saved_bytes: number;
  cancelled: boolean;
}

export function matchingGpuEncoders(
  gpuEncoders: string[],
  family: MediaConfig["video"]["codecFamily"],
): string[] {
  const prefix =
    family === "hevc"
      ? "hevc_"
      : family === "h264"
        ? "h264_"
        : family === "vp9"
          ? "vp9_"
          : "av1_";
  return gpuEncoders.filter((e) => e.startsWith(prefix));
}

export function friendlyGpuName(encoder: string): string {
  if (encoder.startsWith("hevc_qsv")) return "Intel Quick Sync H.265";
  if (encoder.startsWith("h264_qsv")) return "Intel Quick Sync H.264";
  if (encoder.startsWith("av1_qsv")) return "Intel Quick Sync AV1";
  if (encoder.startsWith("vp9_qsv")) return "Intel Quick Sync VP9";
  if (encoder.startsWith("hevc_nvenc")) return "NVIDIA NVENC H.265";
  if (encoder.startsWith("h264_nvenc")) return "NVIDIA NVENC H.264";
  if (encoder.startsWith("av1_nvenc")) return "NVIDIA NVENC AV1";
  if (encoder.startsWith("hevc_amf")) return "AMD AMF H.265";
  if (encoder.startsWith("h264_amf")) return "AMD AMF H.264";
  if (encoder === "av1_vaapi") return "VA-API AV1";
  if (encoder === "vp9_vaapi") return "VA-API VP9";
  if (encoder.startsWith("av1_amf")) return "AMD AMF AV1";
  return encoder;
}

function resolveVideoCodec(
  video: MediaConfig["video"],
  gpuEncoders: string[],
): BackendVideoCodec {
  const family = video.codecFamily;

  const matching = matchingGpuEncoders(gpuEncoders, family);
  if (video.preferGpu && matching.length > 0) {
    const chosen =
      video.selectedGpuEncoder && matching.includes(video.selectedGpuEncoder)
        ? video.selectedGpuEncoder
        : matching[0];
    if (
      chosen === "av1_nvenc" ||
      chosen === "av1_qsv" ||
      chosen === "av1_amf" ||
      chosen === "av1_vaapi" ||
      chosen === "hevc_nvenc" ||
      chosen === "hevc_qsv" ||
      chosen === "hevc_amf" ||
      chosen === "h264_nvenc" ||
      chosen === "h264_qsv" ||
      chosen === "h264_amf" ||
      chosen === "vp9_qsv" ||
      chosen === "vp9_vaapi"
    ) {
      return chosen;
    }
  }

  return family === "hevc"
    ? "hevc_cpu"
    : family === "h264"
      ? "h264_cpu"
      : family === "vp9"
        ? "vp9"
        : "av1_cpu";
}

function mapMetadataOverrides(
  mode: MediaConfig["mode"],
  ov: MediaConfig["video"]["metadataOverrides"] | undefined,
): BackendMetadataOverrides {
  const clean = (s?: string) => {
    const t = s?.trim() ?? "";
    return t.length > 0 ? t : null;
  };
  if (mode !== "advanced" || !ov) {
    return { title: null, artist: null, album: null, date: null, comment: null };
  }
  return {
    title: clean(ov.title),
    artist: clean(ov.artist),
    album: clean(ov.album),
    date: clean(ov.date),
    comment: clean(ov.comment),
  };
}

function buildBackendVideoOptions(
  mode: MediaConfig["mode"],
  video: MediaConfig["video"],
  gpuEncoders: string[],
  useAdaptive = false,
): BackendMediaCompressionOptions["video"] {
  const videoCodec = resolveVideoCodec(video, gpuEncoders);
  const clampedCq =
    videoCodec === "vp9" || videoCodec.startsWith("vp9_")
      ? Math.min(42, Math.max(30, video.crfValue))
      : videoCodec === "av1_cpu"
        ? Math.min(48, Math.max(28, video.crfValue))
        : videoCodec.startsWith("hevc_")
          ? Math.min(36, Math.max(20, video.crfValue))
          : videoCodec.startsWith("h264_")
            ? Math.min(32, Math.max(18, video.crfValue))
            : Math.min(40, Math.max(28, video.crfValue));

  const rateControl: BackendMediaCompressionOptions["video"]["rate_control"] =
    mode === "basic"
      ? { basic: video.tier }
      : useAdaptive
        ? { adaptive: Math.min(90, Math.max(10, Math.round(video.adaptiveEffort ?? 50))) }
        : video.rateMode === "vbr"
          ? { vbr_kbps: video.vbrKbps }
          : { constant_quality: clampedCq };

  const preset =
    mode === "advanced"
      ? videoCodec === "vp9"
        ? Math.min(4, Math.max(2, video.preset))
        : videoCodec === "av1_cpu"
          ? Math.min(9, Math.max(4, video.preset))
          : videoCodec.endsWith("_amf")
            ? Math.min(8, Math.max(5, video.preset))
            : Math.min(9, Math.max(5, video.preset))
      : null;

  const rawContainer = mode === "advanced" ? (video.outputContainer ?? "auto") : "auto";
  const resolvedContainer =
    rawContainer === "webm" && (video.codecFamily === "hevc" || video.codecFamily === "h264")
      ? "mkv"
      : rawContainer;
  const rawAudioCodec =
    mode === "advanced"
      ? (video.audioCodec ?? "auto")
      : videoCodec.startsWith("av1_")
        ? "opus"
        : "auto";
  const resolvedAudioCodec =
    resolvedContainer === "webm" && rawAudioCodec !== "auto" ? "opus" : rawAudioCodec;
  const audioCodec = resolvedAudioCodec === "auto" ? null : resolvedAudioCodec;
  const audioBitrateKbps =
    audioCodec === "copy"
      ? null
      : mode === "advanced"
        ? (video.audioBitrateKbps ?? null)
        : videoCodec.startsWith("av1_")
          ? 96
          : null;

  return {
    enabled: video.enabled,
    codec: videoCodec,
    rate_control: rateControl,
    multipass: video.multipass,
    preset,
    scale: video.scaleMode,
    denoise_enabled: mode === "advanced" ? video.denoise : true,
    strip_metadata: video.stripMetadata,
    metadata_overrides: mapMetadataOverrides(mode, video.metadataOverrides),
    output_container: resolvedContainer,
    max_fps: mode === "advanced" ? (video.maxFps ?? null) : null,
    audio_codec: audioCodec,
    audio_bitrate_kbps: audioBitrateKbps,
  };
}

function buildBackendAudioOptions(
  mode: MediaConfig["mode"],
  audio: MediaConfig["audio"],
): BackendMediaCompressionOptions["audio"] {
  const resolvedAudioCodec = audio.codec ?? (audio.useLegacyMp3 ? "mp3" : "opus");
  const maxKbps = resolvedAudioCodec === "opus" ? 192 : 320;
  return {
    enabled: audio.enabled,
    codec: resolvedAudioCodec,
    tier: audio.tier,
    mono: audio.mono === true,
    bitrate_kbps:
      mode === "advanced" ? Math.min(maxKbps, Math.max(32, audio.bitrateKbps)) : null,
    strip_metadata: audio.stripMetadata,
    metadata_overrides: mapMetadataOverrides(mode, audio.metadataOverrides),
  };
}

function buildBackendImageOptions(
  mode: MediaConfig["mode"],
  image: MediaConfig["image"],
): BackendMediaCompressionOptions["image"] {
  const resolvedImageCodec = image.codec ?? (image.useLegacyWebp ? "webp" : "avif");
  const isLossless =
    resolvedImageCodec === "png" ||
    ((resolvedImageCodec === "avif" || resolvedImageCodec === "webp") &&
      (Boolean(image.avifLossless) || image.quality >= 100));
  const rawSpeed = image.speed ?? 6;
  const speed =
    mode === "advanced"
      ? resolvedImageCodec === "avif"
        ? Math.min(8, Math.max(3, Math.round(rawSpeed)))
        : resolvedImageCodec === "webp"
          ? Math.min(6, Math.max(2, Math.round(rawSpeed)))
          : null
      : null;
  const supportsAnimation = resolvedImageCodec === "avif" || resolvedImageCodec === "webp";
  const animationFps = supportsAnimation ? image.maxAnimationFps : null;

  return {
    enabled: image.enabled,
    codec: resolvedImageCodec,
    tier: image.tier,
    scale: image.scaleMode ?? "Original",
    quality: mode === "advanced" ? image.quality : null,
    speed,
    denoise: mode === "advanced" && !isLossless ? (image.denoise ?? "off") : "off",
    animation: {
      max_fps: animationFps != null && Number.isInteger(animationFps) && animationFps >= 1 && animationFps <= 60
        ? animationFps : null,
      deflicker: supportsAnimation && !(mode === "advanced" && isLossless) && image.animationDeflicker === true,
    },
    avif_lossless:
      mode === "advanced" &&
      (resolvedImageCodec === "avif" || resolvedImageCodec === "webp")
        ? Boolean(image.avifLossless) || image.quality >= 100
        : false,
    png_color_bits: resolvedImageCodec === "png" ? image.pngColorBits ?? null : null,
    keep_optimized_formats: image.keepOptimizedFormats ?? true,
    strip_metadata: image.stripMetadata,
    metadata_overrides: mapMetadataOverrides(mode, image.metadataOverrides),
  };
}

function toBackendMediaOptions(
  config: MediaConfig,
  gpuEncoders: string[],
  files?: InputFileItem[],
): BackendMediaCompressionOptions {
  const allowUpscale = Boolean(config.allowUpscale);
  const useGlobalAdaptive =
    config.mode === "advanced" &&
    files != null &&
    !analyzeVideoBatchHomogeneity(files, config.video, allowUpscale).isHomogeneous;

  const fileOverrides: Record<string, BackendFileMediaOverride> = {};
  if (config.fileOverrides) {
    for (const [path, ov] of Object.entries(config.fileOverrides)) {
      if (!ov) continue;
      const mapped: BackendFileMediaOverride = {};
      if (ov.video) {
        mapped.video = buildBackendVideoOptions(
          config.mode,
          { ...config.video, ...ov.video },
          gpuEncoders,
          false,
        );
      }
      if (ov.audio) {
        mapped.audio = buildBackendAudioOptions(config.mode, { ...config.audio, ...ov.audio });
      }
      if (ov.image) {
        mapped.image = buildBackendImageOptions(config.mode, { ...config.image, ...ov.image });
      }
      if (mapped.video || mapped.audio || mapped.image) {
        fileOverrides[path] = mapped;
      }
    }
  }

  return {
    allow_larger: config.allowLarger,
    allow_upscale: allowUpscale,
    cpu_threads: config.mode === "advanced" ? config.cpuThreads ?? null : null,
    video: buildBackendVideoOptions(config.mode, config.video, gpuEncoders, useGlobalAdaptive),
    audio: buildBackendAudioOptions(config.mode, config.audio),
    image: buildBackendImageOptions(config.mode, config.image),
    file_overrides: fileOverrides,
  };
}

function defaultBadgeForStatus(
  status: OptimizationItemStatus,
  notice: string | null,
  lang: AppLanguage = "pt",
): string {
  const isEn = lang === "en";
  if (status === "optimized") return isEn ? "Optimized" : "Otimizado";
  if (status === "kept_original") {
    if (notice === "image_pixel_ceiling_inflated") {
      return isEn ? "Original kept · resized file would be larger" : "Original mantido · a imagem redimensionada ocuparia mais espaço";
    }
    return isEn ? "Already at ideal size (original kept)" : "Já está no tamanho ideal (original mantido)";
  }
  if (status === "passthrough") {
    if (notice === "animated_avif_lossless_unsupported") {
      return isEn ? "Original kept · animated AVIF lossless unavailable" : "Original mantido · AVIF animado sem perdas indisponível";
    }
    return (
      notice ??
      (isEn
        ? "Already optimized format (original kept)"
        : "Formato já otimizado (original mantido)")
    );
  }
  if (status === "cancelled") {
    return isEn ? "Cancelled (original kept)" : "Cancelado (original mantido)";
  }
  if (status === "document_included") {
    return isEn ? "Included in final archive" : "Incluído no pacote final";
  }
  return (
    notice ??
    (isEn
      ? "Could not optimize (original kept)"
      : "Não foi possível otimizar (original mantido)")
  );
}

export async function collectInputFiles(paths: string[]): Promise<{ files: CollectedInput[]; skipped: SkippedInput[] }> {
  return invoke("collect_input_files", { paths });
}

export async function probeFile(path: string, requestId?: string): Promise<ProbeResult> {
  return invoke<ProbeResult>("probe_file", { path, requestId });
}

export function cancelFileProbe(requestId: string): Promise<void> {
  return invoke("cancel_file_probe", { requestId });
}

export async function detectGpu(): Promise<string[]> {
  return invoke<string[]>("detect_gpu");
}

export async function getSystemThreads(): Promise<number> {
  return invoke<number>("get_system_threads");
}

export function prepareMediaEstimate(
  items: InputFileItem[],
  config: MediaConfig,
  gpuEncoders: string[],
) {
  const options = toBackendMediaOptions(config, gpuEncoders, items);
  const inputs = new Map(items.map((item) => {
    const action = mediaAction(item, config);
    const category = item.probe.category;
    const section = category === "Video" ? "video" : category === "Audio" ? "audio" : "image";
    const effectiveOptions = options.file_overrides?.[item.path]?.[section] ?? options[section];
    const estimateOptions = section === "image" && !supportsAnimatedImageControls(item)
      ? { ...effectiveOptions, animation: undefined }
      : effectiveOptions;
    const settingsKey = action === "convert" ? JSON.stringify([
      options.allow_larger,
      section !== "audio" && options.allow_upscale,
      options.cpu_threads,
      estimateOptions,
    ]) : null;
    return [item.path, { item, action, settingsKey }] as const;
  }));
  return { inputs, options };
}

export async function estimateBatch(
  request: ReturnType<typeof prepareMediaEstimate>,
  paths: ReadonlySet<string>,
): Promise<BatchEstimate["items"]> {
  const activeMedia: ProbeResult[] = [];
  const originals: BatchEstimate["items"] = [];
  for (const path of paths) {
    const input = request.inputs.get(path);
    if (input?.action === "convert") activeMedia.push(input.item.probe);
    if (input?.action === "copy" || input?.action === "metadata") {
      const probe = input.item.probe;
      originals.push({
        path,
        category: probe.category,
        original_bytes: probe.size_bytes,
        min_bytes: probe.size_bytes,
        max_bytes: probe.size_bytes,
        is_exact_vbr: false,
        passthrough: true,
      });
    }
  }
  const converted =
    activeMedia.length > 0
      ? await invoke<BatchEstimate>("estimate_batch", {
          items: activeMedia,
          options: request.options,
        })
      : null;
  return [...(converted?.items ?? []), ...originals];
}

export async function sampleEstimateBatch(
  items: InputFileItem[],
  config: MediaConfig,
  gpuEncoders: string[],
): Promise<BatchEstimate> {
  const activeMedia = items.filter((i) => mediaAction(i, config) === "convert");
  const passthroughOrDocs = items.filter((i) => {
    const action = mediaAction(i, config);
    return action === "copy" || action === "metadata";
  });

  const backendEst =
    activeMedia.length > 0
      ? await invoke<BatchEstimate>("sample_estimate_batch", {
          items: activeMedia.map((i) => i.probe),
          options: toBackendMediaOptions(config, gpuEncoders, items),
        })
      : {
          items: [],
          total_original_bytes: 0,
          total_min_bytes: 0,
          total_max_bytes: 0,
          is_sampled: false,
        };

  const extraItems = passthroughOrDocs.map((i) => ({
    path: i.path,
    category: i.probe.category,
    original_bytes: i.probe.size_bytes,
    min_bytes: i.probe.size_bytes,
    max_bytes: i.probe.size_bytes,
    is_exact_vbr: false,
    passthrough: true,
    is_sampled: false,
  }));

  const extraTotal = extraItems.reduce((sum, x) => sum + x.original_bytes, 0);

  return {
    items: [...backendEst.items, ...extraItems],
    total_original_bytes: backendEst.total_original_bytes + extraTotal,
    total_min_bytes: backendEst.total_min_bytes + extraTotal,
    total_max_bytes: backendEst.total_max_bytes + extraTotal,
    is_sampled: Boolean(backendEst.is_sampled),
  };
}

export function cancelSampleEstimate(): Promise<void> {
  return invoke("cancel_sample_estimate");
}

export interface ArchiveSampleRequestItem {
  path: string;
  format: ArchiveFormat;
  level: number | null;
}

export interface ArchiveSampleItemResult {
  path: string;
  sampled_bytes: number;
  packed_bytes: number;
  ratio: number;
  full_file: boolean;
}

export async function sampleArchiveEstimate(
  items: ArchiveSampleRequestItem[],
  baseCompleted = 0,
  totalSteps?: number,
  resetCancel = false,
): Promise<ArchiveSampleItemResult[]> {
  if (items.length === 0) return [];
  return invoke<ArchiveSampleItemResult[]>("sample_archive_estimate", {
    items,
    baseCompleted,
    totalSteps: totalSteps ?? baseCompleted + items.length,
    resetCancel,
  });
}

export async function sampleEstimateSingle(
  item: InputFileItem,
  config: MediaConfig,
  gpuEncoders: string[],
  allFiles?: InputFileItem[],
): Promise<import("./types").ItemEstimate> {
  return invoke<import("./types").ItemEstimate>("sample_estimate_single", {
    item: item.probe,
    options: toBackendMediaOptions(config, gpuEncoders, allFiles ?? [item]),
  });
}

const thumbnailPromiseCache = new Map<string, Promise<string | null>>();
const thumbnailValueCache = new Map<string, string | null>();

export function getCachedMediaThumbnail(
  path: string,
  category: Category,
): string | null | undefined {
  if (category === "Other") return null;
  const key = `${category}:${path}`;
  return thumbnailValueCache.has(key) ? thumbnailValueCache.get(key) : undefined;
}

export function getMediaThumbnail(
  path: string,
  category: Category,
): Promise<string | null> {
  if (category === "Other") return Promise.resolve(null);
  const key = `${category}:${path}`;
  const existing = thumbnailPromiseCache.get(key);
  if (existing) return existing;
  const p = invoke<string | null>("get_media_thumbnail", { path, category })
    .then((val) => {
      thumbnailValueCache.set(key, val);
      return val;
    })
    .catch(() => {
      thumbnailValueCache.set(key, null);
      return null;
    });
  thumbnailPromiseCache.set(key, p);
  return p;
}

export async function optimizeMediaBatch(
  mediaItems: InputFileItem[],
  config: MediaConfig,
  gpuEncoders: string[],
  lang: AppLanguage = "pt",
  tempDir?: string,
): Promise<{ results: OptimizedItemResult[]; cancelled: boolean }> {
  if (mediaItems.length === 0) {
    return { results: [], cancelled: false };
  }
  const relByPath = new Map(mediaItems.map((i) => [i.path, i.relativePath]));
  const metadataOnly: Record<string, { strip: boolean; fields: BackendMetadataOverrides }> = {};
  for (const item of mediaItems) {
    if (mediaAction(item, config) !== "metadata") continue;
    const key = item.probe.category === "Image" ? "image" : item.probe.category === "Audio" ? "audio" : "video";
    metadataOnly[item.path] = {
      strip: config[key].stripMetadata,
      fields: mapMetadataOverrides("advanced", config[key].metadataOverrides),
    };
  }
  const res = await invoke<BackendOptimizeBatchResult>("optimize_media_batch", {
    items: mediaItems.map((i) => i.probe),
    options: toBackendMediaOptions(config, gpuEncoders, mediaItems),
    metadataOnly,
    tempDir: tempDir ?? null,
  });

  const results: OptimizedItemResult[] = res.items.map((item) => ({
    originalPath: item.original_path,
    relativePath: relByPath.get(item.original_path) ?? item.original_path,
    outputPath: item.output_path,
    category: item.category,
    originalBytes: item.original_bytes,
    outputBytes: item.final_bytes,
    savedBytes: item.saved_bytes,
    savedPercent: item.saved_percent,
    status: item.status,
    badge: item.status === "optimized" && metadataOnly[item.original_path]
      ? (lang === "en" ? "Metadata updated" : "Metadados atualizados")
      : defaultBadgeForStatus(item.status, item.notice, lang),
    warning: item.status === "optimized" ? formatOptimizedNotice(item.notice, lang) : null,
    errorDetail: item.error_detail,
  }));

  return { results, cancelled: res.cancelled };
}

export async function cancelMediaBatch(): Promise<void> {
  return invoke<void>("cancel_media_batch");
}

export async function forceCloseMainWindow(): Promise<void> {
  return invoke<void>("force_close_main_window");
}

export async function cleanupMediaTemps(): Promise<void> {
  return invoke<void>("cleanup_media_temps");
}

export function resolveEffectivePackFormat(config: ArchivePackConfig): ArchiveFormat {
  if (config.mode === "basic") {
    if (config.useZipCompat) return "zip";
    return config.encrypt ? "7z" : "zst";
  }
  return config.format;
}

function formatOptimizedNotice(notice: string | null, lang: "pt" | "en"): string | null {
  if (!notice) return null;
  if (notice === "avif_lossless_12bit_limit") {
    return lang === "en"
      ? "Original 16-bit depth quantized to 12-bit (AVIF encoder limit)"
      : "Profundidade original de 16 bits quantizada para 12 bits (limite do formato AVIF)";
  }
  if (notice === "mp3_multichannel_downmix") {
    return lang === "en"
      ? "Audio downmixed to stereo (MP3 supports at most 2 channels)"
      : "Áudio convertido para estéreo (MP3 suporta no máximo 2 canais)";
  }
  if (notice === "mp3_first_track_only") {
    return lang === "en" ? "MP3 includes only the first audio track" : "O MP3 contém apenas a primeira faixa de áudio";
  }
  return notice;
}

export const MAX_ARCHIVE_VOLUME_MIB = 1_048_576;

export function validArchiveVolumeSize(size: number) {
  return Number.isInteger(size) && size >= 1 && size <= MAX_ARCHIVE_VOLUME_MIB;
}

function buildBackendPackOptions(packConfig: ArchivePackConfig, systemThreads: number) {
  const effectiveFormat = resolveEffectivePackFormat(packConfig);
  const resolvedThreads =
    packConfig.mode === "advanced"
      ? clampAdvancedThreads(packConfig.threads, systemThreads)
      : recommendedDefaultThreads(systemThreads);
  return {
    format: effectiveFormat,
    level:
      effectiveFormat === "zip"
        ? 5
        : effectiveFormat === "7z_lzma2"
          ? Math.min(9, Math.max(1, packConfig.level))
          : Math.min(19, Math.max(1, packConfig.level)),
    password:
      effectiveFormat !== "zst" && packConfig.encrypt && packConfig.password
        ? packConfig.password
        : null,
    archive_name: packConfig.archiveName.trim() || "OmegaPack",
    threads: resolvedThreads,
    volume_size_bytes: packConfig.mode === "advanced" && packConfig.volumeSizeMiB != null
      ? packConfig.volumeSizeMiB * 1024 ** 2
      : null,
  };
}

export interface ArchiveGroupFinalizeSpec {
  items: OptimizedItemResult[];
  packConfig: ArchivePackConfig;
}

export interface ProgressiveZipWorkflow {
  files: InputFileItem[];
  mediaConfig: MediaConfig;
  requireCleanMetadata: boolean;
}

export interface PendingProgressiveZip {
  format: "zip" | "zst";
  archive_path: string;
  remaining: string[];
  temporary_dir: string;
  completed: number;
  workflow: ProgressiveZipWorkflow;
}

export function getProgressiveZip(): Promise<PendingProgressiveZip | null> {
  return invoke("get_progressive_zip");
}

export function beginProgressiveZip(
  workflow: ProgressiveZipWorkflow, config: ArchivePackConfig, systemThreads: number,
): Promise<PendingProgressiveZip> {
  return invoke("begin_progressive_zip", {
    workflow, paths: workflow.files.map((file) => file.path),
    options: buildBackendPackOptions(config, systemThreads),
  });
}

export function resumeProgressiveZip(): Promise<PendingProgressiveZip> {
  return invoke("resume_progressive_zip");
}

export function appendProgressiveZip(original: string, optimized: string | null): Promise<FinalizeItemResult> {
  return invoke("append_progressive_zip", { original, optimized });
}

export function finishProgressiveZip(): Promise<FinalizeResult> {
  return invoke("finish_progressive_zip");
}

export async function finalizeBatchOutput(
  items: OptimizedItemResult[],
  packConfig: ArchivePackConfig | null,
  destinationMode: DestinationMode,
  systemThreads = 4,
  sourceStamps?: Record<string, unknown>,
  archiveGroups?: ArchiveGroupFinalizeSpec[],
  deleteImmediately = false,
): Promise<FinalizeResult> {
  const toBatchItem = (item: OptimizedItemResult) => {
    const kept = item.status !== "optimized";
    return {
      original_path: item.originalPath,
      optimized_path: kept ? null : item.outputPath,
      kept_original: kept,
    };
  };

  const batchItems = items.map(toBatchItem);
  const packOptions = packConfig ? buildBackendPackOptions(packConfig, systemThreads) : null;
  const backendGroups = archiveGroups
    ? archiveGroups.map((group) => ({
        items: group.items.map(toBatchItem),
        pack_options: buildBackendPackOptions(group.packConfig, systemThreads),
      }))
    : undefined;

  return invoke<FinalizeResult>("finalize_batch_output", {
    items: batchItems,
    packOptions,
    archiveGroups: backendGroups,
    destinationMode,
    sourceStamps,
    deleteImmediately,
  });
}

export function snapshotBatchSources(paths: string[]): Promise<Record<string, unknown>> {
  return invoke("snapshot_batch_sources", { paths });
}

export function permanentlyDeleteRecoverableOriginals(
  items: PermanentDeleteRequestItem[],
  sourceStamps?: Record<string, unknown>,
): Promise<FinalizeItemResult[]> {
  return invoke("permanently_delete_recoverable_originals", { items, sourceStamps });
}

export function previewArchiveName(
  name: string, format: ArchiveFormat, single: boolean, innerExtension: string | null,
  targetDirectory: string | null, volumes: boolean,
): Promise<string> {
  return invoke("preview_archive_name", { name, format, single, innerExtension, targetDirectory, volumes });
}

export function verifyOutputMetadata(path: string, overrides: Record<string, string>): Promise<boolean> {
  return invoke("verify_output_metadata", { path, overrides });
}

export async function inspectArchive(
  path: string,
  password: string | null = null,
): Promise<ArchiveListing> {
  return invoke<ArchiveListing>("inspect_archive", { path, password });
}

export async function extractArchive(
  requestId: number,
  path: string,
  targetDir: string | null = null,
  selectedEntries: string[] | null = null,
  password: string | null = null,
  conflictPolicy: ExtractConflictPolicy = "keep_both",
): Promise<{ directory: string; extracted: number; skipped: number; renamed: number }> {
  return invoke("extract_archive", {
    requestId,
    path,
    targetDir,
    selectedEntries,
    password,
    conflictPolicy,
  });
}

export function cancelArchiveExtraction(requestId: number): Promise<boolean> {
  return invoke("cancel_archive_extraction", { requestId });
}

export async function previewArchiveEntry(
  archivePath: string,
  entryPath: string,
  password: string | null = null,
): Promise<string> {
  return invoke<string>("preview_archive_entry", {
    archivePath,
    entryPath,
    password,
  });
}

export async function cleanupPreviewTemp(): Promise<void> {
  return invoke<void>("cleanup_preview_temp");
}

export async function openFolderInExplorer(path: string): Promise<void> {
  return invoke<void>("open_folder_in_explorer", { path });
}

export async function openExternalUrl(url: string): Promise<void> {
  return invoke<void>("open_external_url", { url });
}

export interface ViewerTarget {
  archive_path: string;
  password: string | null;
}

export async function openArchiveViewerWindow(
  archivePath: string | null = null,
  password: string | null = null,
): Promise<void> {
  return invoke<void>("open_archive_viewer_window", { archivePath, password });
}

export async function takePendingViewerTarget(): Promise<ViewerTarget | null> {
  return invoke<ViewerTarget | null>("take_pending_viewer_target");
}

export async function takeStartupCliPaths(): Promise<string[]> {
  return invoke<string[]>("take_startup_cli_paths");
}

export async function openMainWindow(): Promise<void> {
  return invoke<void>("open_main_window");
}

export async function revealWindow(): Promise<void> {
  return invoke<void>("reveal_window");
}

export function onViewerOpenArchive(
  handler: (target: ViewerTarget) => void,
): Promise<UnlistenFn> {
  return listen<ViewerTarget>("viewer-open-archive", (e) => handler(e.payload));
}

export async function listFsDirectory(path: string | null = null): Promise<FsListing> {
  return invoke<FsListing>("list_fs_directory", { path });
}

export async function getDefaultBrowseDir(): Promise<string> {
  return invoke<string>("get_default_browse_dir");
}

export async function openFileWithOs(path: string): Promise<void> {
  return invoke<void>("open_file_with_os", { path });
}

export async function sendPathsToCompressor(paths: string[]): Promise<void> {
  return invoke<void>("send_paths_to_compressor", { paths });
}

export function onMainAddPaths(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  return listen<string[]>("main-add-paths", (e) => handler(e.payload));
}

export function onMediaProgress(
  handler: (payload: MediaProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<MediaProgressEvent>("media-progress", (e) => handler(e.payload));
}

export function onSampleEstimateProgress(
  handler: (payload: import("./types").SampleEstimateProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<import("./types").SampleEstimateProgressEvent>("sample-estimate-progress", (e) =>
    handler(e.payload),
  );
}

export function onArchiveProgress(
  handler: (payload: ArchiveProgressEvent) => void,
): Promise<UnlistenFn> {
  return getCurrentWebview().listen<ArchiveProgressEvent>("archive-progress", (e) => handler(e.payload));
}

export async function getErrorLog(maxLines = 400): Promise<ErrorLogSnapshot> {
  return invoke<ErrorLogSnapshot>("get_error_log", { maxLines });
}

export async function clearErrorLog(): Promise<void> {
  return invoke<void>("clear_error_log");
}

export async function openErrorLogFolder(): Promise<void> {
  return invoke<void>("open_error_log_folder");
}

export async function appendFrontendErrorLog(context: string, message: string): Promise<void> {
  return invoke<void>("append_frontend_error_log", { context, message });
}
