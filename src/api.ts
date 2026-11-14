import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import {
  ArchiveFormat,
  ArchiveListing,
  ArchivePackConfig,
  ArchiveProgressEvent,
  BatchEstimate,
  Category,
  DestinationMode,
  FinalizeResult,
  InputFileItem,
  MediaConfig,
  MediaProgressEvent,
  OptimizationItemStatus,
  OptimizedItemResult,
  ProbeResult,
} from "./types";

export interface CollectedInput {
  path: string;
  relative_path: string;
  size_bytes: number;
}

export type BackendVideoCodec =
  | "av1_cpu"
  | "av1_nvenc"
  | "av1_qsv"
  | "av1_amf"
  | "hevc_cpu"
  | "hevc_nvenc"
  | "hevc_qsv"
  | "hevc_amf"
  | "vp9";

interface BackendMediaCompressionOptions {
  video: {
    enabled: boolean;
    codec: BackendVideoCodec;
    rate_control:
      | { basic: "low" | "medium" | "high" }
      | { constant_quality: number }
      | { vbr_kbps: number };
    preset: number | null;
    scale: MediaConfig["video"]["scaleMode"];
    denoise_enabled: boolean;
    strip_metadata: boolean;
  };
  audio: {
    enabled: boolean;
    codec: "opus" | "mp3";
    tier: "low" | "medium" | "high";
    strip_metadata: boolean;
  };
  image: {
    enabled: boolean;
    codec: "avif" | "webp";
    tier: "low" | "medium" | "high";
    strip_metadata: boolean;
  };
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
  if (family === "vp9") return [];
  const prefix = family === "hevc" ? "hevc_" : "av1_";
  return gpuEncoders.filter((e) => e.startsWith(prefix));
}

function resolveVideoCodec(
  config: MediaConfig,
  gpuEncoders: string[],
): BackendVideoCodec {
  const family = config.video.codecFamily;
  if (family === "vp9") return "vp9";

  const matching = matchingGpuEncoders(gpuEncoders, family);
  if (config.video.preferGpu && matching.length > 0) {
    const chosen =
      config.video.selectedGpuEncoder && matching.includes(config.video.selectedGpuEncoder)
        ? config.video.selectedGpuEncoder
        : matching[0];
    if (
      chosen === "av1_nvenc" ||
      chosen === "av1_qsv" ||
      chosen === "av1_amf" ||
      chosen === "hevc_nvenc" ||
      chosen === "hevc_qsv" ||
      chosen === "hevc_amf"
    ) {
      return chosen;
    }
  }

  return family === "hevc" ? "hevc_cpu" : "av1_cpu";
}

function toBackendMediaOptions(
  config: MediaConfig,
  gpuEncoders: string[],
): BackendMediaCompressionOptions {
  const videoCodec = resolveVideoCodec(config, gpuEncoders);

  const clampedCq =
    videoCodec === "vp9"
      ? Math.min(42, Math.max(30, config.video.crfValue))
      : videoCodec === "av1_cpu"
        ? Math.min(48, Math.max(28, config.video.crfValue))
        : videoCodec.startsWith("hevc_")
          ? Math.min(36, Math.max(20, config.video.crfValue))
          : Math.min(40, Math.max(28, config.video.crfValue));

  const rateControl: BackendMediaCompressionOptions["video"]["rate_control"] =
    config.mode === "basic"
      ? { basic: config.video.tier }
      : config.video.rateMode === "vbr"
        ? { vbr_kbps: config.video.vbrKbps }
        : { constant_quality: clampedCq };

  const preset =
    config.mode === "advanced"
      ? videoCodec === "vp9"
        ? Math.min(4, Math.max(2, config.video.preset))
        : Math.min(9, Math.max(5, config.video.preset))
      : null;

  return {
    video: {
      enabled: config.video.enabled,
      codec: videoCodec,
      rate_control: rateControl,
      preset,
      scale: config.video.scaleMode,
      denoise_enabled: config.mode === "advanced" ? config.video.denoise : false,
      strip_metadata: config.mode === "advanced" ? config.video.stripMetadata : false,
    },
    audio: {
      enabled: config.audio.enabled,
      codec: config.audio.useLegacyMp3 ? "mp3" : "opus",
      tier: config.audio.tier,
      strip_metadata: config.mode === "advanced" ? config.audio.stripMetadata : false,
    },
    image: {
      enabled: config.image.enabled,
      codec: config.image.useLegacyWebp ? "webp" : "avif",
      tier: config.image.tier,
      strip_metadata: config.mode === "advanced" ? config.image.stripMetadata : false,
    },
  };
}

function defaultBadgeForStatus(status: OptimizationItemStatus, notice: string | null): string {
  if (status === "optimized") return "Otimizado";
  if (status === "kept_original") {
    return notice ?? "Já está no tamanho ideal (original mantido)";
  }
  if (status === "passthrough") {
    return notice ?? "Formato já otimizado (original mantido)";
  }
  if (status === "cancelled") {
    return "Cancelado (original mantido)";
  }
  if (status === "document_included") {
    return "Incluído no pacote final";
  }
  return notice ?? "Não foi possível otimizar (original mantido)";
}

export async function collectInputFiles(paths: string[]): Promise<CollectedInput[]> {
  return invoke<CollectedInput[]>("collect_input_files", { paths });
}

export async function probeFile(path: string): Promise<ProbeResult> {
  return invoke<ProbeResult>("probe_file", { path });
}

export async function detectGpu(): Promise<string[]> {
  return invoke<string[]>("detect_gpu");
}

export async function estimateBatch(
  items: InputFileItem[],
  config: MediaConfig,
  gpuEncoders: string[],
): Promise<BatchEstimate> {
  // Only estimate checked media items; unchecked media & documents stay original size
  const activeMedia = items.filter((i) => i.probe.category !== "Other" && i.included);
  const passthroughOrDocs = items.filter((i) => i.probe.category === "Other" || !i.included);

  const backendEst =
    activeMedia.length > 0
      ? await invoke<BatchEstimate>("estimate_batch", {
          items: activeMedia.map((i) => i.probe),
          options: toBackendMediaOptions(config, gpuEncoders),
        })
      : {
          items: [],
          total_original_bytes: 0,
          total_min_bytes: 0,
          total_max_bytes: 0,
        };

  const extraItems = passthroughOrDocs.map((i) => ({
    path: i.path,
    category: i.probe.category,
    original_bytes: i.probe.size_bytes,
    min_bytes: i.probe.size_bytes,
    max_bytes: i.probe.size_bytes,
    is_exact_vbr: false,
    passthrough: true,
  }));

  const extraTotal = extraItems.reduce((sum, x) => sum + x.original_bytes, 0);

  return {
    items: [...backendEst.items, ...extraItems],
    total_original_bytes: backendEst.total_original_bytes + extraTotal,
    total_min_bytes: backendEst.total_min_bytes + extraTotal,
    total_max_bytes: backendEst.total_max_bytes + extraTotal,
  };
}

export async function optimizeMediaBatch(
  mediaItems: InputFileItem[],
  config: MediaConfig,
  gpuEncoders: string[],
): Promise<{ results: OptimizedItemResult[]; cancelled: boolean }> {
  if (mediaItems.length === 0) {
    return { results: [], cancelled: false };
  }
  const relByPath = new Map(mediaItems.map((i) => [i.path, i.relativePath]));
  const res = await invoke<BackendOptimizeBatchResult>("optimize_media_batch", {
    items: mediaItems.map((i) => i.probe),
    options: toBackendMediaOptions(config, gpuEncoders),
    tempDir: null,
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
    badge: defaultBadgeForStatus(item.status, item.notice),
    warning: item.status === "optimized" ? item.notice : null,
    errorDetail: item.error_detail,
  }));

  return { results, cancelled: res.cancelled };
}

export async function cancelMediaBatch(): Promise<void> {
  return invoke<void>("cancel_media_batch");
}

export async function cleanupMediaTemps(): Promise<void> {
  return invoke<void>("cleanup_media_temps");
}

export function resolveEffectivePackFormat(config: ArchivePackConfig): ArchiveFormat {
  if (config.mode === "basic") {
    return config.encrypt && config.password ? "7z" : "zst";
  }
  return config.format;
}

export async function finalizeBatchOutput(
  items: OptimizedItemResult[],
  packConfig: ArchivePackConfig | null,
  destinationMode: DestinationMode,
): Promise<FinalizeResult> {
  const batchItems = items.map((item) => {
    const kept = item.status !== "optimized";
    return {
      original_path: item.originalPath,
      optimized_path: kept ? null : item.outputPath,
      kept_original: kept,
    };
  });

  const effectiveFormat = packConfig ? resolveEffectivePackFormat(packConfig) : null;
  const packOptions =
    packConfig && effectiveFormat
      ? {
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
        }
      : null;

  return invoke<FinalizeResult>("finalize_batch_output", {
    items: batchItems,
    packOptions,
    destinationMode,
  });
}

export async function inspectArchive(
  path: string,
  password: string | null = null,
): Promise<ArchiveListing> {
  return invoke<ArchiveListing>("inspect_archive", { path, password });
}

export async function extractArchive(
  path: string,
  targetDir: string | null = null,
  selectedEntries: string[] | null = null,
  password: string | null = null,
): Promise<string> {
  return invoke<string>("extract_archive", {
    path,
    targetDir,
    selectedEntries,
    password,
  });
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

export function onMediaProgress(
  handler: (payload: MediaProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<MediaProgressEvent>("media-progress", (e) => handler(e.payload));
}

export function onArchiveProgress(
  handler: (payload: ArchiveProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<ArchiveProgressEvent>("archive-progress", (e) => handler(e.payload));
}
