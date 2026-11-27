import { Category } from "../types";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatPercentSaved(originalBytes: number, newBytes: number): string {
  if (originalBytes <= 0) return "0%";
  const pct = ((originalBytes - newBytes) / originalBytes) * 100;
  if (Math.abs(pct) < 0.05) return "0%";
  return `${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}%`;
}

export function hasNoEstimatedSavings(originalBytes: number, bestBytes: number): boolean {
  return originalBytes > 0 && ((originalBytes - bestBytes) / originalBytes) * 100 < 0.05;
}

export function getExtension(path: string): string {
  const name = getBasename(path);
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function getBasename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getParentDir(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx >= 0 ? path.slice(0, idx) : ".";
}

export function joinPath(dir: string, child: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${child}`;
}

export const ARCHIVE_DIALOG_EXTENSIONS: string[] = [
  "7z",
  "zip",
  "zst",
  "zstd",
  "tzst",
  "tzstd",
  "tar",
  "rar",
  "gz",
  "tgz",
  "bz2",
  "tbz2",
  "xz",
  "txz",
];

export function isArchivePath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith(".7z") ||
    lower.endsWith(".zip") ||
    lower.endsWith(".tar.zst") ||
    lower.endsWith(".tar.zstd") ||
    lower.endsWith(".tzst") ||
    lower.endsWith(".tzstd") ||
    lower.endsWith(".zst") ||
    lower.endsWith(".zstd") ||
    lower.endsWith(".tar") ||
    lower.endsWith(".rar") ||
    lower.endsWith(".gz") ||
    lower.endsWith(".tgz") ||
    lower.endsWith(".bz2") ||
    lower.endsWith(".tbz2") ||
    lower.endsWith(".xz") ||
    lower.endsWith(".txz")
  );
}

export function isPreviewableMedia(path: string): boolean {
  const ext = getExtension(path);
  return [
    "png", "jpg", "jpeg", "webp", "avif", "gif", "bmp", "svg",
    "mp4", "mkv", "webm", "mov", "avi", "m4v",
    "mp3", "opus", "ogg", "flac", "wav", "m4a", "aac",
  ].includes(ext);
}

const IMAGE_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "webp", "avif", "bmp", "gif", "tif", "tiff", "heic", "heif", "jxl", "ico",
]);
const VIDEO_EXTENSIONS = new Set([
  "mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv", "flv", "mpeg", "mpg", "ts", "mts", "m2ts", "3gp", "ogv",
]);
const AUDIO_EXTENSIONS = new Set([
  "mp3", "flac", "wav", "ogg", "opus", "m4a", "aac", "wma", "aiff", "alac", "ape", "ac3",
]);

export function classifyByExtension(path: string): Category {
  const ext = getExtension(path);
  if (IMAGE_EXTENSIONS.has(ext)) return "Image";
  if (VIDEO_EXTENSIONS.has(ext)) return "Video";
  if (AUDIO_EXTENSIONS.has(ext)) return "Audio";
  return "Other";
}
