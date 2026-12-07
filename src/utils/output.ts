import { resolveEffectivePackFormat, validArchiveVolumeSize } from "../api";
import {
  AppLanguage,
  ArchiveFormat,
  ArchivePackConfig,
  Category,
  CustomPackSpec,
  FileOutputAction,
  InputFileItem,
  MediaConfig,
  FileOutputOverride,
  OutputAdvancedConfig,
  OutputSplitMode,
} from "../types";
import { defaultPackLevel, getLowerExtension, mediaAction } from "./media";

export interface CustomPackGroup {
  key: string;
  archiveName: string;
  stem: string;
  format: ArchiveFormat;
  level: number;
  encrypt: boolean;
  password: string;
  volumeSizeMiB: number | null;
  files: InputFileItem[];
}

export interface OutputPlanSummary {
  activeFiles: InputFileItem[];
  excludedByOutputFiles: InputFileItem[];
  separateFiles: InputFileItem[];
  mainPackFiles: InputFileItem[];
  customPacks: CustomPackGroup[];
  hasAnyPack: boolean;
  hasMixedOutputs: boolean;
  overrideCount: number;
  blockCount: number;
  detachedCount: number;
  validationError: { pt: string; en: string } | null;
  effectivePackByPath: Map<string, { format: ArchiveFormat; level: number; archiveName: string }>;
  decisionLabelByPath: Map<
    string,
    {
      action: Exclude<FileOutputAction, "global"> | "global_pack" | "global_separate";
      archiveName?: string;
      format?: ArchiveFormat;
    }
  >;
}

const ARCHIVE_SUFFIXES = [".tar.zst", ".tzst", ".zst", ".7z", ".zip"] as const;

export function stripKnownArchiveExtension(rawName: string): string {
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();
  for (const suffix of ARCHIVE_SUFFIXES) {
    if (lower.endsWith(suffix) && trimmed.length > suffix.length) {
      return trimmed.slice(0, trimmed.length - suffix.length);
    }
  }
  return trimmed;
}

export function isValidCustomArchiveName(rawName: string): boolean {
  const stem = stripKnownArchiveExtension(rawName);
  if (!stem) return false;
  if (stem.endsWith(".") || stem.endsWith(" ")) return false;
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(stem)) return false;
  const device = stem.split(".")[0]?.toUpperCase() ?? "";
  if (/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])$/.test(device)) return false;
  if (stem.length > 230) return false;
  return true;
}

export function containerExtensionForPlan(format: ArchiveFormat, itemCount: number): string {
  if (format === "zst") {
    return itemCount <= 1 ? "zst" : "tar.zst";
  }
  if (format === "zip") return "zip";
  return "7z";
}

export function clampPackLevelForFormat(format: ArchiveFormat, level: number): number {
  if (format === "zip") return 5;
  if (format === "7z_lzma2") return Math.min(9, Math.max(1, Math.round(level)));
  return Math.min(19, Math.max(1, Math.round(level)));
}

export function formatArchiveMethodLabel(format: ArchiveFormat, level: number, isEn = false): string {
  switch (format) {
    case "zst":
      return `ZST (${isEn ? "L" : "N"}${clampPackLevelForFormat(format, level)})`;
    case "7z":
      return `7Z Zstd (${isEn ? "L" : "N"}${clampPackLevelForFormat(format, level)})`;
    case "7z_lzma2":
      return `7Z LZMA2 (${isEn ? "L" : "N"}${clampPackLevelForFormat(format, level)})`;
    case "zip":
      return "ZIP (Deflate)";
  }
}

export function categoryArchiveBaseName(category: Category, lang: AppLanguage): string {
  const isEn = lang === "en";
  switch (category) {
    case "Image":
      return isEn ? "Images" : "Imagens";
    case "Video":
      return isEn ? "Videos" : "Videos";
    case "Audio":
      return isEn ? "Audio" : "Audios";
    case "Other":
      return isEn ? "Documents" : "Documentos";
  }
}

export function defaultOutputAdvancedConfig(): OutputAdvancedConfig {
  return { enabled: false, splitMode: "none", blockRules: {}, detachedPaths: [], fileOverrides: {} };
}

export function usesCustomOutput(wantPack: boolean, config: ArchivePackConfig, advanced: OutputAdvancedConfig): boolean {
  return wantPack && config.mode === "advanced" && advanced.enabled;
}

export function getOutputBlock(file: InputFileItem, splitMode: Exclude<OutputSplitMode, "none">, lang: AppLanguage) {
  if (splitMode === "by_type") {
    const category = file.probe.category;
    const archiveName = categoryArchiveBaseName(category, lang);
    const label = lang === "en" ? archiveName :
      category === "Video" ? "Vídeos" : category === "Audio" ? "Áudios" : archiveName;
    return { key: `by_type:${category}`, label, archiveName };
  }

  const ext = getLowerExtension(file.path);
  const fallback = lang === "en" ? "Files" : "Arquivos";
  const noExtension = lang === "en" ? "Without extension" : "Sem extensão";
  const rawName = ext.toUpperCase() || noExtension;
  const safeName = rawName.slice(0, 220).replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim().replace(/\.+$/, "");
  return {
    key: `by_extension:${ext}`,
    label: ext ? `.${ext}` : noExtension,
    archiveName: isValidCustomArchiveName(safeName) ? safeName : `${fallback}_${safeName}`,
  };
}

export function globalPackSpec(archiveName: string, config: ArchivePackConfig): CustomPackSpec {
  const format = resolveEffectivePackFormat(config);
  return {
    archiveName,
    format,
    level: clampPackLevelForFormat(format, config.level),
    encrypt: config.encrypt && format !== "zst",
    password: config.password,
  };
}

function customGroupKeyFromSpec(spec: CustomPackSpec): string {
  const trimmed = spec.archiveName.trim();
  const stem = trimmed ? stripKnownArchiveExtension(trimmed) || trimmed : "__empty__";
  const level = clampPackLevelForFormat(spec.format, spec.level);
  const pwPart = spec.encrypt && spec.format !== "zst" ? `1:${spec.password ?? ""}` : "0";
  return JSON.stringify([stem.toLowerCase(), spec.format, level, pwPart, spec.volumeSizeMiB]);
}

export function summarizeOutputPlan(
  files: InputFileItem[],
  mediaConfig: MediaConfig,
  wantPack: boolean,
  packConfig: ArchivePackConfig,
  advancedConfig: OutputAdvancedConfig,
  lang: AppLanguage = "pt",
): OutputPlanSummary {
  const advanced = usesCustomOutput(wantPack, packConfig, advancedConfig);
  const splitMode = advanced ? advancedConfig.splitMode : "none";
  const detached = new Set(advancedConfig.detachedPaths);
  const usedBlocks = new Set<string>();
  let detachedCount = 0;
  let usesGlobalPackSettings = false;
  const activeFiles: InputFileItem[] = [];
  const excludedByOutputFiles: InputFileItem[] = [];
  const separateFiles: InputFileItem[] = [];
  const mainPackFiles: InputFileItem[] = [];
  const customGroupMap = new Map<string, CustomPackGroup>();
  const effectivePackByPath = new Map<string, { format: ArchiveFormat; level: number; archiveName: string }>();
  const decisionLabelByPath = new Map<
    string,
    {
      action: Exclude<FileOutputAction, "global"> | "global_pack" | "global_separate";
      archiveName?: string;
      format?: ArchiveFormat;
    }
  >();

  let overrideCount = 0;
  const globalFormat = resolveEffectivePackFormat(packConfig);
  const globalLevel = clampPackLevelForFormat(globalFormat, packConfig.level);
  const globalName = stripKnownArchiveExtension(packConfig.archiveName) || "OmegaPack";
  const globalVolumeSize = packConfig.mode === "advanced" ? packConfig.volumeSizeMiB ?? null : null;

  for (const file of files) {
    if (mediaAction(file, mediaConfig) === "skip") {
      continue;
    }

    const explicit = advanced ? advancedConfig.fileOverrides[file.path] : undefined;
    const customBlockId = explicit?.action === "custom_pack" ? explicit.customBlockId : undefined;
    const customBlock = customBlockId ? advancedConfig.customBlocks?.[customBlockId] : undefined;
    let override: FileOutputOverride | undefined;
    if (customBlock) {
      if (customBlock.action === "loose") {
        override = { action: "separate" };
      } else if (customBlock.action === "exclude") {
        override = { action: "exclude" };
      } else {
        override = { action: "custom_pack", customPack: customBlock };
      }
      overrideCount += 1;
    } else if (splitMode !== "none" && !detached.has(file.path)) {
      const block = getOutputBlock(file, splitMode, lang);
      const rule = advancedConfig.blockRules[block.key];
      usedBlocks.add(block.key);
      if (rule?.mode === "custom") {
        override = rule.action === "pack"
          ? { action: "custom_pack", customPack: rule.customPack }
          : { action: rule.action === "loose" ? "separate" : "exclude" };
      } else {
        usesGlobalPackSettings = true;
        override = { action: "custom_pack", customPack: globalPackSpec(block.archiveName, packConfig) };
      }
    } else if (advanced) {
      override = explicit;
      if (splitMode !== "none") {
        detachedCount += 1;
        override ??= { action: "separate" };
      }
      if (override) overrideCount += 1;
    }

    if (override?.action === "exclude") {
      excludedByOutputFiles.push(file);
      decisionLabelByPath.set(file.path, { action: "exclude" });
      continue;
    }

    activeFiles.push(file);

    const resolvedAction: Exclude<FileOutputAction, "global"> = override
      ? override.action
      : wantPack
        ? "main_pack"
        : "separate";

    if (resolvedAction === "separate") {
      separateFiles.push(file);
      decisionLabelByPath.set(file.path, {
        action: override ? "separate" : "global_separate",
      });
    } else if (resolvedAction === "main_pack") {
      mainPackFiles.push(file);
      usesGlobalPackSettings = true;
      effectivePackByPath.set(file.path, {
        format: globalFormat,
        level: globalLevel,
        archiveName: globalName,
      });
      decisionLabelByPath.set(file.path, {
        action: override ? "main_pack" : "global_pack",
        archiveName: globalName,
        format: globalFormat,
      });
    } else if (resolvedAction === "custom_pack") {
      const fallbackName = categoryArchiveBaseName(file.probe.category, lang);
      const spec: CustomPackSpec = override?.customPack ?? {
        archiveName: fallbackName,
        format: globalFormat,
        level: defaultPackLevel(globalFormat),
      };
      const format = spec.format;
      const level = clampPackLevelForFormat(format, spec.level);
      const encrypt = Boolean(spec.encrypt) && format !== "zst";
      const password = encrypt ? (spec.password ?? "") : "";
      const volumeSizeMiB = spec.volumeSizeMiB === undefined ? globalVolumeSize : spec.volumeSizeMiB;
      const stem = stripKnownArchiveExtension(spec.archiveName) || spec.archiveName.trim();
      const normalizedSpec: CustomPackSpec = {
        archiveName: spec.archiveName,
        format,
        level,
        encrypt,
        password,
        volumeSizeMiB,
      };
      const key = customBlock ? `custom-block:${customBlockId}` : customGroupKeyFromSpec(normalizedSpec);
      let group = customGroupMap.get(key);
      if (!group) {
        group = {
          key,
          archiveName: spec.archiveName,
          stem,
          format,
          level,
          encrypt,
          password,
          volumeSizeMiB,
          files: [],
        };
        customGroupMap.set(key, group);
      }
      group.files.push(file);
      effectivePackByPath.set(file.path, {
        format,
        level,
        archiveName: group.stem || group.archiveName,
      });
      decisionLabelByPath.set(file.path, {
        action: "custom_pack",
        archiveName: group.stem || group.archiveName,
        format,
      });
    }
  }

  const customPacks = Array.from(customGroupMap.values());
  const hasAnyPack = mainPackFiles.length > 0 || customPacks.length > 0;
  const outputTargetCount =
    (separateFiles.length > 0 ? 1 : 0) +
    (mainPackFiles.length > 0 ? 1 : 0) +
    customPacks.length;
  const hasMixedOutputs = outputTargetCount > 1 || customPacks.length > 0;

  let validationError: { pt: string; en: string } | null = null;
  if (usesGlobalPackSettings && packConfig.encrypt && globalFormat !== "zst") {
    if (packConfig.password.trim().length === 0) {
      validationError = { pt: "Digite a senha global do pacote.", en: "Enter the global archive password." };
    } else if (packConfig.password !== packConfig.passwordConfirm) {
      validationError = { pt: "As senhas do pacote global não coincidem.", en: "The global archive passwords do not match." };
    }
  }
  const usedFilenames = new Set<string>();
  if (mainPackFiles.length > 0) {
    if (!validationError && globalVolumeSize != null && !validArchiveVolumeSize(globalVolumeSize)) {
      validationError = { pt: "Informe um tamanho válido para os volumes.", en: "Enter a valid volume size." };
    }
    const mainExt = containerExtensionForPlan(globalFormat, mainPackFiles.length);
    usedFilenames.add(`${globalName.toLowerCase()}.${mainExt}`);
  }

  for (const group of customPacks) {
    if (validationError) break;
    if (!isValidCustomArchiveName(group.archiveName)) {
      validationError = {
        pt: `Nome inválido no pacote personalizado "${group.archiveName || "(vazio)"}".`,
        en: `Invalid archive name in custom group "${group.archiveName || "(empty)"}".`,
      };
      break;
    }
    if (group.encrypt && group.format !== "zst" && group.password.trim().length === 0) {
      validationError = {
        pt: `Digite uma senha para o pacote "${group.archiveName}".`,
        en: `Enter a password for custom archive "${group.archiveName}".`,
      };
      break;
    }
    if (group.volumeSizeMiB != null && !validArchiveVolumeSize(group.volumeSizeMiB)) {
      validationError = {
        pt: `Informe um tamanho válido para os volumes do pacote "${group.archiveName}".`,
        en: `Enter a valid volume size for archive "${group.archiveName}".`,
      };
      break;
    }
    const ext = containerExtensionForPlan(group.format, group.files.length);
    const fullName = `${group.stem.toLowerCase()}.${ext}`;
    if (usedFilenames.has(fullName)) {
      validationError = {
        pt: `Dois pacotes têm o mesmo nome de saída (${group.stem}.${ext}). Use nomes diferentes.`,
        en: `Two archives share the same output filename (${group.stem}.${ext}). Use distinct names.`,
      };
      break;
    }
    usedFilenames.add(fullName);
  }

  return {
    activeFiles,
    excludedByOutputFiles,
    separateFiles,
    mainPackFiles,
    customPacks,
    hasAnyPack,
    hasMixedOutputs,
    overrideCount,
    blockCount: usedBlocks.size,
    detachedCount,
    validationError,
    effectivePackByPath,
    decisionLabelByPath,
  };
}

export function buildCustomPackConfig(
  basePackConfig: ArchivePackConfig,
  group: CustomPackGroup,
): ArchivePackConfig {
  return {
    ...basePackConfig,
    mode: "advanced",
    format: group.format,
    level: clampPackLevelForFormat(group.format, group.level),
    encrypt: group.encrypt && group.format !== "zst",
    useZipCompat: group.format === "zip",
    password: group.password,
    passwordConfirm: group.password,
    archiveName: group.archiveName,
    volumeSizeMiB: group.volumeSizeMiB,
  };
}
