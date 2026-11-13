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
  return `${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}%`;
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

export function isArchivePath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith(".7z") ||
    lower.endsWith(".zip") ||
    lower.endsWith(".tar.zst") ||
    lower.endsWith(".tzst") ||
    lower.endsWith(".zst")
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
