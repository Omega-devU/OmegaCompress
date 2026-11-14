export type Category = "Image" | "Video" | "Audio" | "Other";

export type ScaleClass = "P2160" | "P1440" | "P1080" | "P900" | "P720" | "P540";

export type ScaleMode =
  | "Original"
  | { MaxClass: ScaleClass }
  | "StepDown";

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
}

export interface MediaInfo {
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
  probe: ProbeResult;
  included: boolean;
}

export type ConfigMode = "basic" | "advanced";
export type QualityTier = "low" | "medium" | "high";
export type VideoCodecFamily = "av1" | "hevc" | "vp9";
export type VideoRateMode = "crf" | "vbr";

export interface MediaConfig {
  mode: ConfigMode;
  video: {
    enabled: boolean;
    codecFamily: VideoCodecFamily;
    tier: QualityTier;
    scaleMode: ScaleMode;
    preferGpu: boolean;
    selectedGpuEncoder: string | null;
    rateMode: VideoRateMode;
    crfValue: number; // AV1 CPU: 28..48, AV1 GPU: 28..40, HEVC: 20..36, VP9: 30..42
    vbrKbps: number;
    preset: number; // SVT-AV1 / x265: 5..9 (default 7), VP9: 2..4
    denoise: boolean;
    stripMetadata: boolean;
  };
  audio: {
    enabled: boolean;
    tier: QualityTier;
    useLegacyMp3: boolean;
    stripMetadata: boolean;
  };
  image: {
    enabled: boolean;
    tier: QualityTier;
    useLegacyWebp: boolean;
    stripMetadata: boolean;
  };
}

export interface ItemEstimate {
  path: string;
  category: Category;
  original_bytes: number;
  min_bytes: number;
  max_bytes: number;
  is_exact_vbr: boolean;
  passthrough: boolean;
}

export interface BatchEstimate {
  items: ItemEstimate[];
  total_original_bytes: number;
  total_min_bytes: number;
  total_max_bytes: number;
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
  errorDetail?: string | null;
}

export type ArchiveFormat = "zst" | "7z" | "7z_lzma2" | "zip";

export interface ArchivePackConfig {
  mode: ConfigMode;
  format: ArchiveFormat;
  level: number; // zst/7z: 3..19 (default 7), 7z_lzma2: 1..9 (default 5), zip: 5
  encrypt: boolean;
  password: string;
  passwordConfirm: string;
  archiveName: string;
}

export type DestinationKind = "another_folder" | "rename_omega" | "replace_originals";

export type DestinationMode =
  | { mode: "another_folder"; target_dir: string }
  | { mode: "rename_omega" }
  | { mode: "replace_originals"; allow_permanent_delete?: boolean };

export interface FinalizeItemResult {
  original_path: string;
  final_path: string;
  status: string;
}

export interface FinalizeResult {
  archive_path?: string | null;
  archive_size_bytes?: number | null;
  items: FinalizeItemResult[];
}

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

export type ThemeMode = "system" | "light" | "dark";

export type AppTab =
  | "entry"
  | "media"
  | "output"
  | "status"
  | "browser"
  | "settings"
  | "about";
