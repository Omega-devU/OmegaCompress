import type { ArchivePackConfig, ConfigMode, DestinationKind, MediaConfig, OutputAdvancedConfig } from "../types";
import { validArchiveVolumeSize } from "../api";

type StartupSettings = {
  mode: ConfigMode;
  media: MediaConfig;
  pack: ArchivePackConfig;
  wantPack: boolean;
  output: OutputAdvancedConfig;
  destination: DestinationKind;
  directory: string;
  requireCleanMetadata: boolean;
};

const STORAGE_KEY = "omegacompress_startup_settings_v1";

export function readStartupSettings(): StartupSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!["basic", "advanced"].includes(data?.mode) || !data.media?.video?.metadataOverrides ||
        !data.media.audio?.metadataOverrides || !data.media.image?.metadataOverrides ||
        !["zip", "zst", "7z", "7z_lzma2"].includes(data.pack?.format) ||
        !["none", "by_type", "by_extension"].includes(data.output?.splitMode) ||
        !["another_folder", "rename_omega", "replace_originals"].includes(data.destination) ||
        typeof data.directory !== "string") return null;
    return {
      ...data,
      media: {
        ...data.media,
        image: {
          ...data.media.image,
          speed: data.media.image.speed ?? 6,
          denoise: data.media.image.denoise ?? "off",
        },
      },
      pack: {
        ...data.pack, password: "", passwordConfirm: "",
        volumeSizeMiB: validArchiveVolumeSize(data.pack.volumeSizeMiB) ? data.pack.volumeSizeMiB : null,
      },
      output: { ...data.output, fileOverrides: {}, detachedPaths: [], customBlocks: {} },
    };
  } catch {
    return null;
  }
}

export function writeStartupSettings(settings: StartupSettings | null) {
  if (!settings) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  // Paths and per-file decisions belong to the current batch. An encrypted
  // archive will prompt for its password again at the next launch.
  const snapshot = {
    ...settings,
    media: { ...settings.media, fileOverrides: undefined },
    output: { ...settings.output, fileOverrides: undefined, detachedPaths: undefined, customBlocks: undefined },
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot, (key, value) =>
    key === "password" || key === "passwordConfirm" ? undefined : value));
}
