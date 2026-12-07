export type Category = "Image" | "Video" | "Audio" | "Other";

export type ScaleClass = "P2160" | "P1440" | "P1080" | "P900" | "P720" | "P540";

export type ScaleMode =
  | "Original"
  | { MaxClass: ScaleClass }
  | "StepDown";

export type ImageScaleMode = ScaleMode | { MaxPixels: number };

export interface StreamInfo {
  index: number;
  codec_type: string;
  codec_name: string | null;
  width: number | null;
  height: number | null;
  field_order: string | null;
  bit_rate: number | null;
  channels: number | null;
  channel_layout: string | null;
  attached_pic: boolean;
  nb_frames: number | null;
  pix_fmt?: string | null;
  color_transfer?: string | null;
  fps?: number | null;
}

export interface MediaInfo {
  avif_density?: "efficient" | "sample" | "recompress";
  tile_grid?: { width: number; height: number } | null;
  path: string;
  size_bytes: number;
  format_name: string;
  duration_s: number | null;
  bit_rate: number | null;
  streams: StreamInfo[];
  chapters: number;
}

export interface ProbeResult extends MediaInfo {
  category: Category;
}

export interface InputFileItem {
  path: string;
  relativePath: string;
  modifiedAtMs?: number | null;
  archiveSampleRatio?: number | null;
  probe: ProbeResult;
  included: boolean;
  originalAction?: OriginalAction;
}

export type OriginalAction = "copy" | "skip";

export type ConfigMode = "basic" | "advanced";
// Serialized values describe compression strength. "high" maps to the lowest quality preset in the UI.
export type QualityTier = "low" | "medium" | "high";
export type VideoCodecFamily = "av1" | "hevc" | "vp9" | "h264";
export type VideoRateMode = "crf" | "vbr";
export type VideoOutputContainer = "auto" | "mp4" | "mkv" | "webm";
export type VideoAudioCodecChoice = "auto" | "opus" | "aac" | "mp3" | "copy";
export type ImageCodecChoice = "avif" | "webp" | "jpeg" | "png";
export type ImageDenoiseLevel = "off" | "light" | "moderate";
export type AudioCodecChoice = "opus" | "mp3";

export interface MetadataOverrides {
  title: string;
  artist: string;
  album: string;
  date: string;
  comment: string;
}

export interface FileMediaOverride {
  video?: Partial<MediaConfig["video"]>;
  audio?: Partial<MediaConfig["audio"]>;
  image?: Partial<MediaConfig["image"]>;
}

export interface MediaConfig {
  mode: ConfigMode;
  allowLarger: boolean;
  allowUpscale?: boolean;
  originalAction: OriginalAction;
  cpuThreads?: number | null;
  video: {
    enabled: boolean;
    codecFamily: VideoCodecFamily;
    tier: QualityTier;
    scaleMode: ScaleMode;
    preferGpu: boolean;
    selectedGpuEncoder: string | null;
    rateMode: VideoRateMode;
    multipass: boolean;
    crfValue: number; // AV1 CPU: 28..48, AV1 GPU: 28..40, HEVC: 20..36, H.264: 18..32, VP9: 30..42
    vbrKbps: number;
    adaptiveEffort?: number; // 10..90 (default 50) for heterogeneous resolution/FPS video batches
    preset: number; // SVT-AV1 CPU: 4..9 (default 6, 5 for <=720p), AMF: 5..8 (default 7), x265/x264/NVENC/QSV: 5..9 (default 7), VP9: 2..4 (default 4)
    maxFps: number | null;
    denoise: boolean;
    stripMetadata: boolean;
    metadataOverrides: MetadataOverrides;
    outputContainer: VideoOutputContainer;
    audioCodec?: VideoAudioCodecChoice;
    audioBitrateKbps?: number;
  };
  audio: {
    enabled: boolean;
    codec: AudioCodecChoice;
    tier: QualityTier;
    bitrateKbps: number;
    useLegacyMp3: boolean;
    mono?: boolean;
    stripMetadata: boolean;
    metadataOverrides: MetadataOverrides;
  };
  image: {
    enabled: boolean;
    codec: ImageCodecChoice;
    tier: QualityTier;
    scaleMode?: ImageScaleMode;
    quality: number;
    speed?: number;
    denoise?: ImageDenoiseLevel;
    maxAnimationFps?: number | null;
    animationDeflicker?: boolean;
    avifLossless: boolean;
    pngColorBits?: number | null;
    keepOptimizedFormats?: boolean;
    useLegacyWebp: boolean;
    stripMetadata: boolean;
    metadataOverrides: MetadataOverrides;
  };
  fileOverrides?: Record<string, FileMediaOverride>;
}

export interface ItemEstimate {
  path: string;
  category: Category;
  original_bytes: number;
  min_bytes: number;
  max_bytes: number;
  is_exact_vbr: boolean;
  passthrough: boolean;
  is_sampled?: boolean;
}

export interface BatchEstimate {
  items: ItemEstimate[];
  total_original_bytes: number;
  total_min_bytes: number;
  total_max_bytes: number;
  is_sampled?: boolean;
}

export interface SampleEstimateProgressEvent {
  completed: number;
  total: number;
  current_path: string;
}

export interface MediaProgressEvent {
  path: string;
  percent: number;
  out_time_us: number;
}

export interface ArchiveProgressEvent {
  percent: number;
}

export type OptimizationItemStatus =
  | "optimized"
  | "kept_original"
  | "passthrough"
  | "failed"
  | "cancelled"
  | "document_included";

export interface OptimizedItemResult {
  originalPath: string;
  relativePath: string;
  outputPath: string;
  category: Category;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
  status: OptimizationItemStatus;
  badge: string;
  warning?: string | null;
  metadataStatus?: "requested" | "verified";
  errorDetail?: string | null;
}

export type ArchiveFormat = "zst" | "7z" | "7z_lzma2" | "zip";

export interface ArchivePackConfig {
  mode: ConfigMode;
  format: ArchiveFormat;
  level: number; // zst/7z: 3..19 (default 7), 7z_lzma2: 1..9 (default 5), zip: 5
  threads: number | null;
  encrypt: boolean;
  useZipCompat: boolean;
  password: string;
  passwordConfirm: string;
  archiveName: string;
  volumeSizeMiB?: number | null;
}

export type DestinationKind = "another_folder" | "rename_omega" | "replace_originals";

export type FileOutputAction = "global" | "main_pack" | "separate" | "custom_pack" | "exclude";

export interface CustomPackSpec {
  archiveName: string;
  format: ArchiveFormat;
  level: number;
  encrypt?: boolean;
  password?: string;
  /** Omitted inherits the batch limit. Null disables splitting for this archive. */
  volumeSizeMiB?: number | null;
}

export interface FileOutputOverride {
  action: Exclude<FileOutputAction, "global">;
  customPack?: CustomPackSpec;
  customBlockId?: string;
}

export type OutputFileOverrides = Record<string, FileOutputOverride>;

export type OutputSplitMode = "none" | "by_type" | "by_extension";

export type OutputBlockAction = "pack" | "loose" | "exclude";

export interface CustomOutputBlock extends CustomPackSpec {
  action?: OutputBlockAction;
}

export type OutputBlockRule =
  | { mode: "global" }
  | { mode: "custom"; action: Exclude<OutputBlockAction, "pack"> }
  | { mode: "custom"; action: "pack"; customPack: CustomPackSpec };

export interface OutputAdvancedConfig {
  enabled: boolean;
  splitMode: OutputSplitMode;
  blockRules: Record<string, OutputBlockRule>;
  detachedPaths: string[];
  fileOverrides: OutputFileOverrides;
  customBlocks?: Record<string, CustomOutputBlock>;
}

export interface ArchiveOutputInfo {
  path: string;
  size_bytes: number;
  format: ArchiveFormat;
  item_count: number;
  volume_count?: number;
}

export type DestinationMode =
  | { mode: "another_folder"; target_dir: string }
  | { mode: "rename_omega" }
  | { mode: "replace_originals"; allow_permanent_delete?: boolean };

export interface FinalizeItemResult {
  original_path: string;
  final_path: string;
  status: string;
  recovery_path?: string | null;
  trash_unavailable?: boolean;
}

export interface PermanentDeleteRequestItem {
  original_path: string;
  final_path: string;
  recovery_path: string;
}

export interface FinalizeResult {
  archive_path?: string | null;
  archive_size_bytes?: number | null;
  archives?: ArchiveOutputInfo[];
  items: FinalizeItemResult[];
  replacement_error?: string | null;
}

export type ExtractConflictPolicy = "keep_both" | "skip" | "replace";

export interface ArchiveEntry {
  path: string;
  name: string;
  is_dir: boolean;
  size: number;
  packed_size: number | null;
  modified: string | null;
  encrypted: boolean;
  method: string | null;
}

export interface ArchiveListing {
  archive_path: string;
  entries: ArchiveEntry[];
  requires_password: boolean;
  is_solid: boolean;
  format: string | null;
}

export interface FsEntry {
  path: string;
  name: string;
  is_dir: boolean;
  is_archive: boolean;
  size: number;
  modified: string | null;
}

export interface FsListing {
  current_path: string | null;
  parent_path: string | null;
  entries: FsEntry[];
}

export interface ErrorLogSnapshot {
  path: string;
  content: string;
  size_bytes: number;
  line_count: number;
}

export type ThemeMode = "system" | "light" | "dark";

export type AppLanguage = "pt" | "en";

export type AppTab =
  | "entry"
  | "media"
  | "output"
  | "status"
  | "settings"
  | "about";
