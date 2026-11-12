import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import {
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

interface BackendMediaCompressionOptions {
  video: {
    enabled: boolean;
    codec: "av1_cpu" | "av1_nvenc" | "av1_qsv" | "av1_amf" | "vp9";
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

function toBackendMediaOptions(config: MediaConfig): BackendMediaCompressionOptions {
  let videoCodec: BackendMediaCompressionOptions["video"]["codec"] = "av1_cpu";
  if (config.video.useLegacyVp9) {
    videoCodec = "vp9";
  } else if (config.video.preferGpu && config.video.selectedGpuEncoder) {
    const enc = config.video.selectedGpuEncoder;
    if (enc === "av1_nvenc" || enc === "av1_qsv" || enc === "av1_amf") {
      videoCodec = enc;
    }
  }

  const clampedCq =
    videoCodec === "vp9"
      ? Math.min(42, Math.max(30, config.video.crfValue))
      : videoCodec === "av1_cpu"
        ? Math.min(48, Math.max(28, config.video.crfValue))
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
        : videoCodec === "av1_cpu"
          ? Math.min(9, Math.max(5, config.video.preset))
          : null
      : null;

  return {
    video: {
      enabled: config.video.enabled,
      codec: videoCodec,
      rate_control: rateControl,
      preset,
      scale: config.video.scaleMode,
      denoise_enabled: config.video.denoise,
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
    return notice ?? "Já estava no limite ótimo de compressão (Original mantido)";
  }
  if (status === "passthrough") {
    return notice ?? "Formato já otimizado ou não suportado (Original mantido)";
  }
  if (status === "cancelled") {
    return "Cancelado (Original mantido)";
  }
  return notice ?? "Não foi possível otimizar (Original mantido)";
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
): Promise<BatchEstimate> {
  return invoke<BatchEstimate>("estimate_batch", {
    items: items.map((i) => i.probe),
    options: toBackendMediaOptions(config),
  });
}

export async function optimizeMediaBatch(
  items: InputFileItem[],
  config: MediaConfig,
): Promise<{ results: OptimizedItemResult[]; cancelled: boolean }> {
  const relByPath = new Map(items.map((i) => [i.path, i.relativePath]));
  const res = await invoke<BackendOptimizeBatchResult>("optimize_media_batch", {
    items: items.map((i) => i.probe),
    options: toBackendMediaOptions(config),
    tempDir: null,
  });

  const results: OptimizedItemResult[] = res.items.map((item) => ({
    originalPath: item.original_path,
    relativePath: relByPath.get(item.original_path) ?? item.original_path,
    outputPath: item.output_path,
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
  const packOptions = packConfig
    ? {
        format: packConfig.format,
        level: packConfig.format === "7z" ? packConfig.level : 5,
        password: packConfig.encrypt && packConfig.password ? packConfig.password : null,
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
