import { defaultPackLevel } from "../utils/media";
import { type OutputPlanSummary, usesCustomOutput } from "../utils/output";
import { CollapsibleSection } from "./CollapsibleSection";
import { PasswordInput } from "./PasswordInput";
import { PerFileOutputEditorModal } from "./PerFileOutputEditorModal";
import { ResetButton } from "./ResetButton";
import { SlidingPillTrack } from "./SlidingPillTrack";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cpu,
  Files,
  Flame,
  FolderOpen,
  HelpCircle,
  Info,
  Lock,
  Minus,
  Pencil,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import { MAX_ARCHIVE_VOLUME_MIB, resolveEffectivePackFormat, validArchiveVolumeSize } from "../api";
import { useI18n } from "../i18n";
import {
  ArchiveFormat,
  ArchivePackConfig,
  DestinationKind,
  InputFileItem,
  MediaConfig,
  OutputAdvancedConfig,
} from "../types";
import {
  clampAdvancedThreads,
  evaluateThreadZone,
  getThreadThresholds,
} from "../utils/threads";
import { HoverTooltip } from "./HoverTooltip";
import { ModeBadge } from "./ModeSwitch";

interface OutputTabProps {
  files: InputFileItem[];
  mediaConfig: MediaConfig;
  wantPack: boolean;
  onChangeWantPack: (wantPack: boolean) => void;
  packConfig: ArchivePackConfig;
  onChangePackConfig: (next: ArchivePackConfig) => void;
  onResetPack?: () => void;
  outputAdvancedConfig: OutputAdvancedConfig;
  onChangeOutputAdvancedConfig: (next: OutputAdvancedConfig) => void;
  outputPlan: OutputPlanSummary;
  archivePreview?: string;
  archiveNameInvalid: boolean;
  archiveSuffixMayChange: boolean;
  systemThreads: number;
  destinationKind: DestinationKind;
  canDeleteAfterEach: boolean;
  canUseProgressivePack: boolean;
  deleteAfterEach: boolean;
  onChangeDeleteAfterEach: (value: boolean) => void;
  onChangeDestinationKind: (kind: DestinationKind) => void;
  customTargetDir: string;
  resolvedDefaultDir: string;
  onChangeCustomTargetDir: (dir: string) => void;
  itemCount: number;
  documentCount: number;
  disabled?: boolean;
  error?: string | null;
  onGoToStatus?: () => void;
  onSetPathsIncluded?: (paths: string[], included: boolean) => void;
  onRemovePaths?: (paths: string[]) => void;
  onMultiSelectStateChange?: (active: boolean, selectedPaths: string[]) => void;
  onRequestConfirm?: (request: {
    title: string;
    description: string;
    confirmLabel?: string;
    destructive?: boolean;
    action: () => void;
  }) => void;
}

interface ZstdInfo {
  label: string;
  description: string;
  colorClass: string;
}

function getZstdInfo(level: number, isEn: boolean): ZstdInfo {
  if (level <= 3) {
    return {
      label: isEn ? `Level ${level} — Ultra-fast` : `Nível ${level} — Ultra-rápido`,
      description: isEn
        ? "Useful for huge volumes with light extra compression."
        : "Útil para volumes gigantes com pouca compressão extra.",
      colorClass: "text-sky-600 dark:text-sky-400",
    };
  }
  if (level <= 6) {
    return {
      label: isEn ? `Level ${level} — Ideal Fast` : `Nível ${level} — Ideal Rápido`,
      description: isEn
        ? "Fast ideal range for large amounts of data."
        : "Faixa ideal rápida para grandes quantidades de dados.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level === 7) {
    return {
      label: isEn ? "Level 7 — Ideal Balanced" : "Nível 7 — Ideal Padrão",
      description: isEn
        ? "Default ideal · best balance between size and speed."
        : "Ideal padrão · melhor custo-benefício entre tamanho e velocidade.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level <= 9) {
    return {
      label: isEn ? `Level ${level} — Ideal Compact` : `Nível ${level} — Ideal Compacto`,
      description: isEn
        ? "Compact ideal range · smaller size without extreme slowdowns."
        : "Faixa ideal compacta · menor tamanho sem lentidão extrema.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level <= 11) {
    return {
      label: isEn ? `Level ${level} — Slow` : `Nível ${level} — Lento`,
      description: isEn
        ? "Slower, with a small compression gain."
        : "Mais lento, com ganho pequeno de compressão.",
      colorClass: "text-amber-600 dark:text-amber-400",
    };
  }
  return {
    label: isEn ? `Level ${level} — Very slow` : `Nível ${level} — Muito lento`,
    description: isEn
      ? "Very slow with tiny space gains compared to level 9."
      : "Muito lento com ganho diminuto de espaço em relação ao nível 9.",
    colorClass: "text-rose-600 dark:text-rose-400",
  };
}

function getLzma2Speed(level: number, isEn: boolean): string {
  if (level <= 3) {
    return isEn ? "Fast for LZMA2" : "Rápido para LZMA2";
  }
  if (level <= 6) return isEn ? "Balanced" : "Equilibrado";
  return isEn ? "High compression · slower" : "Compressão alta · mais lento";
}

function previewExtension(format: ArchiveFormat, itemCount: number): string {
  switch (format) {
    case "zst":
      return itemCount <= 1 ? ".zst" : ".tar.zst";
    case "7z":
    case "7z_lzma2":
      return ".7z";
    case "zip":
      return ".zip";
  }
}

type ContainerKind = "zst" | "7z" | "zip";

const ZSTD_PRESET_BANDS = [
  {
    level: 2,
    title: "1–3",
    subPt: "Ultra-rápido",
    subEn: "Ultra-fast",
    tipPt:
      "Níveis 1–3: Ultra-rápido; útil para volumes gigantes com pouca compressão extra.",
    tipEn:
      "Levels 1–3: Ultra-fast; useful for huge volumes with light extra compression.",
  },
  {
    level: 5,
    title: "4–6",
    subPt: "Ideal Rápido",
    subEn: "Ideal Fast",
    tipPt: "Níveis 4–6: Faixa ideal rápida para grandes quantidades de dados.",
    tipEn: "Levels 4–6: Fast ideal range for large amounts of data.",
  },
  {
    level: 7,
    title: "7",
    subPt: "Ideal Padrão",
    subEn: "Ideal Balanced",
    tipPt: "Nível 7: Ideal padrão · melhor custo-benefício.",
    tipEn: "Level 7: Default ideal · best balance.",
  },
  {
    level: 9,
    title: "8–9",
    subPt: "Ideal Compacto",
    subEn: "Ideal Compact",
    tipPt:
      "Níveis 8–9: Faixa ideal compacta · menor tamanho sem lentidão extrema.",
    tipEn:
      "Levels 8–9: Compact ideal range · smaller size without extreme slowdowns.",
  },
  {
    level: 11,
    title: "10–11",
    subPt: "Lento",
    subEn: "Slow",
    tipPt: "Níveis 10–11: Mais lento, com ganho pequeno.",
    tipEn: "Levels 10–11: Slower, with a small compression gain.",
  },
  {
    level: 16,
    title: "12–19",
    subPt: "Muito lento",
    subEn: "Very slow",
    tipPt: "Níveis 12–19: Muito lento com ganho diminuto de espaço.",
    tipEn: "Levels 12–19: Very slow with tiny extra space gain.",
  },
];

const ZSTD_MARKERS: { val: number; labelPt: string; labelEn: string; highlight?: boolean }[] = [
  { val: 1, labelPt: "1", labelEn: "1" },
  { val: 4, labelPt: "4", labelEn: "4", highlight: true },
  { val: 7, labelPt: "7 (Ideal)", labelEn: "7 (Ideal)", highlight: true },
  { val: 9, labelPt: "9", labelEn: "9", highlight: true },
  { val: 11, labelPt: "11", labelEn: "11" },
  { val: 19, labelPt: "19", labelEn: "19" },
];

export function OutputTab({
  files,
  mediaConfig,
  wantPack,
  onChangeWantPack,
  packConfig,
  onChangePackConfig,
  onResetPack,
  outputAdvancedConfig,
  onChangeOutputAdvancedConfig,
  outputPlan,
  archivePreview,
  archiveNameInvalid,
  archiveSuffixMayChange,
  systemThreads,
  destinationKind,
  canDeleteAfterEach,
  canUseProgressivePack,
  deleteAfterEach,
  onChangeDeleteAfterEach,
  onChangeDestinationKind,
  customTargetDir,
  resolvedDefaultDir,
  onChangeCustomTargetDir,
  itemCount,
  documentCount,
  disabled = false,
  error = null,
  onGoToStatus,
  onSetPathsIncluded,
  onRemovePaths,
  onMultiSelectStateChange,
  onRequestConfirm,
}: OutputTabProps) {
  const { lang, tr } = useI18n();
  const isEn = lang === "en";
  const [autoSwitchedTo7z, setAutoSwitchedTo7z] = useState(false);
  const [perFileModalOpen, setPerFileModalOpen] = useState(false);
  const canCustomize = packConfig.mode === "advanced" && wantPack;
  const customOutput = usesCustomOutput(wantPack, packConfig, outputAdvancedConfig);
  const hasMainPack = outputPlan.mainPackFiles.length > 0;
  const { blockCount, detachedCount, overrideCount } = outputPlan;
  const customSummary = outputAdvancedConfig.splitMode === "none"
    ? overrideCount > 0
      ? tr(`Lista individual · ${overrideCount} personalizado(s)`, `Individual list · ${overrideCount} customized`)
      : tr("Lista individual", "Individual list")
    : [
        outputAdvancedConfig.splitMode === "by_type" ? tr("Por tipo", "By type") : tr("Por extensão", "By extension"),
        tr(`${blockCount} bloco(s)`, `${blockCount} group(s)`),
        detachedCount > 0 ? tr(`${detachedCount} fora dos blocos`, `${detachedCount} outside groups`) : null,
      ].filter(Boolean).join(" · ");

  const effectiveFormat = resolveEffectivePackFormat(packConfig);
  const effectiveTargetDir = customTargetDir.trim() || resolvedDefaultDir;
  const passwordEmpty =
    packConfig.encrypt &&
    effectiveFormat !== "zst" &&
    packConfig.password.trim().length === 0;
  const passwordsMismatch =
    packConfig.encrypt &&
    effectiveFormat !== "zst" &&
    !passwordEmpty &&
    packConfig.password !== packConfig.passwordConfirm;

  const containerKind: ContainerKind =
    packConfig.format === "zip"
      ? "zip"
      : packConfig.format === "7z" || packConfig.format === "7z_lzma2"
        ? "7z"
        : "zst";
  const progressiveNeedsCompatiblePack = deleteAfterEach && !wantPack &&
    (packConfig.encrypt || containerKind === "7z" || outputAdvancedConfig.enabled || packConfig.volumeSizeMiB != null);
  const volumeSize = packConfig.volumeSizeMiB;

  async function handlePickFolder() {
    if (disabled) return;
    const dir = await open({
      directory: true,
      multiple: false,
      title: tr("Escolha a pasta de saída", "Choose output folder"),
    });
    if (typeof dir === "string" && dir.length > 0) {
      onChangeCustomTargetDir(dir);
    }
  }

  function handleContainerSelect(container: ContainerKind) {
    if (disabled || (deleteAfterEach && container === "7z")) return;
    setAutoSwitchedTo7z(false);
    if (container === "zst") {
      onChangePackConfig({
        ...packConfig,
        format: "zst",
        level: packConfig.format === "zip" || packConfig.format === "7z_lzma2" ? 7 : packConfig.level,
        encrypt: false,
      });
    } else if (container === "7z") {
      const keepLzma2 = packConfig.format === "7z_lzma2";
      onChangePackConfig({
        ...packConfig,
        format: keepLzma2 ? "7z_lzma2" : "7z",
        level: keepLzma2
          ? packConfig.level
          : packConfig.format === "zip" ? 7 : packConfig.level,
      });
    } else {
      onChangePackConfig({
        ...packConfig,
        format: "zip",
        level: 5,
      });
    }
  }

  function handle7zAlgorithmSelect(fmt: "7z" | "7z_lzma2") {
    if (disabled) return;
    const nextLevel = fmt === packConfig.format ? packConfig.level : defaultPackLevel(fmt);
    onChangePackConfig({
      ...packConfig,
      format: fmt,
      level: nextLevel,
    });
  }

  function handleToggleEncrypt(checked: boolean) {
    if (disabled || deleteAfterEach) return;
    if (checked && effectiveFormat === "zst") {
      setAutoSwitchedTo7z(true);
      onChangePackConfig({
        ...packConfig,
        encrypt: true,
        ...(packConfig.mode === "advanced"
          ? {
              format: "7z",
              level: packConfig.format === "zip" || packConfig.format === "7z_lzma2" ? 7 : packConfig.level,
            }
          : {}),
      });
    } else {
      if (!checked) setAutoSwitchedTo7z(false);
      onChangePackConfig({
        ...packConfig,
        encrypt: checked,
      });
    }
  }

  function handleToggleZipCompat(checked: boolean) {
    if (disabled) return;
    if (checked) setAutoSwitchedTo7z(false);
    onChangePackConfig({
      ...packConfig,
      useZipCompat: checked,
    });
  }

  const clampedZstdLevel = Math.min(19, Math.max(1, packConfig.level));
  const zstdInfo = getZstdInfo(clampedZstdLevel, isEn);
  const clampedLzma2Level = Math.min(9, Math.max(1, packConfig.level));

  const threadThresholds = getThreadThresholds(systemThreads);
  const activeAdvancedThreads = clampAdvancedThreads(packConfig.threads, systemThreads);
  const threadZone = evaluateThreadZone(activeAdvancedThreads, systemThreads);
  const isThreadRedWarning = threadZone === "low" || threadZone === "high";
  const threadHoverWarning = tr(
    "Valores muito baixos deixam a compactação muito lenta. Valores muito altos podem sobrecarregar o computador e deixá-lo lento se você quiser fazer outra coisa ao mesmo tempo.",
    "Very low values make archiving very slow. Very high values can overload your computer and make it sluggish if you want to do other tasks at the same time.",
  );

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      {disabled && (
        <div className="panel-reveal flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
          <span className="font-medium">
            {tr(
              "Processamento em andamento — opções de saída e empacotamento estão bloqueadas até concluir ou cancelar.",
              "Processing in progress — output and packaging options are locked until it completes or is cancelled.",
            )}
          </span>
          {onGoToStatus && (
            <button
              type="button"
              onClick={onGoToStatus}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold transition cursor-pointer shrink-0"
            >
              {tr("Ir para Status", "Go to Status")}
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="panel-reveal flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-sm text-red-700 dark:text-red-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="font-medium">{error}</span>
        </div>
      )}

      {/* ETAPA 1: Packaging Strategy */}
      <section
        className={`rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-emerald-500 bg-paper dark:bg-zinc-900 p-4 shadow-sm space-y-3 ${
          disabled ? "opacity-75" : ""
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            {tr("Etapa 1 · Estratégia de Saída", "Step 1 · Output Strategy")}
          </span>
          <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
            {tr("Como deseja salvar os arquivos finais?", "How do you want to save the final files?")}
          </h2>
          <HoverTooltip
            content={packConfig.mode === "advanced"
              ? tr("Ao empacotar, escolha um pacote único ou personalize a saída.", "When packing, choose a single archive or customize the output.")
              : tr("Escolha entre arquivos separados ou um pacote único.", "Choose separate files or one archive.")}
          >
            <Info className="w-4 h-4 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help" />
          </HoverTooltip>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChangeWantPack(false)}
            className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
              !wantPack
                ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-zinc-100">
                <Files className="w-4 h-4 text-emerald-500" />
                {tr("Manter arquivos separados", "Keep separate files")}
              </span>
              {!wantPack && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {tr(
                "Salva cada mídia individualmente; documentos não são comprimidos.",
                "Saves each media individually; documents are copied uncompressed.",
              )}
            </p>
          </button>

          <button
            type="button"
            disabled={disabled || progressiveNeedsCompatiblePack}
            onClick={() => onChangeWantPack(true)}
            className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
              wantPack
                ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-zinc-100">
                <Archive className="w-4 h-4 text-emerald-500" />
                {tr("Empacotar", "Pack into an archive")}
              </span>
              {wantPack && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {packConfig.mode === "advanced"
                ? tr("Permite um pacote único ou uma organização personalizada.", "Use a single archive or customize how files are packed.")
                : tr("Reúne os arquivos em um pacote único.", "Bundles files into one archive.")}
            </p>
          </button>
        </div>
        {progressiveNeedsCompatiblePack && (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            {tr("Desative Liberar espaço após cada arquivo para usar a configuração atual do pacote.",
                "Turn off Free space after each file to use the current archive settings.")}
          </p>
        )}

        {documentCount > 0 && !wantPack && !outputPlan.hasAnyPack && (
          <div className="panel-reveal flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
            <Info className="w-4 h-4 shrink-0" />
            <span>
              {tr(
                `Você possui ${documentCount} documento(s) ou outro(s) arquivo(s) na fila. Sem empacotamento, eles não serão comprimidos.`,
                `You have ${documentCount} document(s) or other file(s) queued. Without archiving, they will not be compressed.`,
              )}
            </span>
            <button type="button" disabled={disabled} onClick={() => onChangeWantPack(true)} className="ml-auto shrink-0 rounded-lg border border-amber-500/30 px-2.5 py-1 font-semibold hover:bg-amber-500/15 disabled:opacity-50">
              {tr("Empacotar tudo", "Bundle everything")}
            </button>
          </div>
        )}

      </section>

      {canCustomize && (
        <section
          className={`advanced-appear advanced-option rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-emerald-500 bg-paper dark:bg-zinc-900 p-4 shadow-sm space-y-3 ${
            disabled ? "opacity-75" : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              {tr("Avançado · Organização", "Advanced · Organization")}
            </span>
            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              {tr("Organização do pacote", "Archive organization")}
            </h2>
            <HoverTooltip
              content={tr(
                "Use Padrão para reunir tudo em um pacote único com as opções abaixo, ou Personalizado para separar por tipo, extensão ou definir saída individual.",
                "Use Standard to bundle everything into a single archive with the settings below, or Custom to split by file type, extension, or per-file output.",
              )}
            >
              <Info className="w-4 h-4 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help" />
            </HoverTooltip>
          </div>

          <SlidingPillTrack
            role="group"
            aria-label={tr("Organização do pacote", "Archive organization")}
            selection={String(customOutput)}
            indicatorClassName={
              customOutput
                ? "rounded-lg bg-emerald-600 shadow-xs"
                : "rounded-lg bg-slate-900 dark:bg-zinc-100 shadow-xs"
            }
            className="inline-grid grid-cols-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-950/60 p-1 gap-1 w-full sm:w-72"
          >
            {[false, true].map((enabled) => {
              const active = customOutput === enabled;
              return (
                <button
                  key={String(enabled)}
                  type="button"
                  disabled={disabled || (enabled && deleteAfterEach)}
                  aria-pressed={active}
                  onClick={() => {
                    const nextEnabled = enabled && !customOutput;
                    if (!nextEnabled) setPerFileModalOpen(false);
                    onChangeOutputAdvancedConfig({ ...outputAdvancedConfig, enabled: nextEnabled });
                  }}
                  className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    active
                      ? enabled
                        ? "text-white"
                        : "text-white dark:text-zinc-900"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {enabled ? tr("Personalizado", "Custom") : tr("Padrão", "Standard")}
                </button>
              );
            })}
          </SlidingPillTrack>

          {customOutput && (
            <div className="panel-reveal rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-xs text-slate-600 dark:text-zinc-300 font-medium">
                {customSummary}
              </span>
              <button
                type="button"
                disabled={disabled || files.length === 0}
                onClick={() => setPerFileModalOpen(true)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tr("Configurar arquivos e pacotes", "Configure files and archives")}</span>
                {(overrideCount > 0 || outputAdvancedConfig.splitMode !== "none") && (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                    {outputAdvancedConfig.splitMode !== "none" ? blockCount : overrideCount}
                  </span>
                )}
              </button>
            </div>
          )}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/40">
            <label className="flex w-fit items-center gap-2 font-semibold text-slate-700 dark:text-zinc-200">
              <input
                type="checkbox"
                checked={volumeSize != null}
                disabled={disabled || deleteAfterEach}
                aria-describedby={deleteAfterEach ? "archive-volume-locked" : undefined}
                onChange={(event) => onChangePackConfig({
                  ...packConfig, volumeSizeMiB: event.target.checked ? 100 : null,
                })}
                className="accent-emerald-600 disabled:opacity-50"
              />
              {tr("Dividir pacotes em volumes", "Split archives into volumes")}
            </label>
            {deleteAfterEach && <p id="archive-volume-locked" className="text-slate-600 dark:text-zinc-400">
              {tr("Desative Liberar espaço após cada arquivo para dividir o pacote.", "Turn off Free space after each file to split the archive.")}
            </p>}
            <CollapsibleSection open={volumeSize != null} unmountOnClose>
              <div className="space-y-2 pt-0.5">
                <label className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-zinc-200">
                  {tr("Tamanho máximo por volume (MiB)", "Maximum size per volume (MiB)")}
                  <input
                    type="number"
                    min={1}
                    max={MAX_ARCHIVE_VOLUME_MIB}
                    step={1}
                    disabled={disabled}
                    value={volumeSize || ""}
                    aria-invalid={!validArchiveVolumeSize(volumeSize ?? 100)}
                    aria-describedby={validArchiveVolumeSize(volumeSize ?? 100) ? "archive-volume-note" : "archive-volume-error archive-volume-note"}
                    onChange={(event) => onChangePackConfig({ ...packConfig, volumeSizeMiB: Number(event.target.value) })}
                    className="w-32 rounded-lg border border-slate-300 bg-paper px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
                  />
                </label>
                {volumeSize != null && !validArchiveVolumeSize(volumeSize) && (
                  <p id="archive-volume-error" className="text-red-700 dark:text-red-300">
                    {tr("Digite um número inteiro de 1 MiB a 1 TiB.", "Enter a whole number between 1 MiB and 1 TiB.")}
                  </p>
                )}
                <p id="archive-volume-note" className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                  <Info className="size-3.5 shrink-0" aria-hidden="true" />
                  {tr(
                    "Para acessar os arquivos, mantenha todas as partes na mesma pasta e abra a primeira (.001). Use a saída personalizada para ajustar o limite de cada pacote.",
                    "To access the files, keep all parts in the same folder and open the first one (.001). Use custom output to adjust the limit for each archive.",
                  )}
                </p>
              </div>
            </CollapsibleSection>
          </div>
        </section>
      )}

      {/* ETAPA 2: Destination */}
      <section
        className={`rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-sky-500 bg-paper dark:bg-zinc-900 p-4 shadow-sm space-y-3 ${
          disabled ? "opacity-75" : ""
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300">
            {tr("Etapa 2 · Pasta de Destino", "Step 2 · Destination Folder")}
          </span>
          <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
            {tr("Onde salvar os resultados?", "Where should results be saved?")}
          </h2>
          <HoverTooltip
            content={tr(
              "Defina o destino dos arquivos processados ou se deseja substituir os originais no local.",
              "Choose the destination for processed files or whether to replace originals in place.",
            )}
          >
            <Info className="w-4 h-4 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help" />
          </HoverTooltip>
        </div>

        <div
          className={`grid grid-cols-1 ${
            outputPlan.hasAnyPack ? "md:grid-cols-2" : "md:grid-cols-3"
          } gap-3`}
        >
          {/* Pasta escolhida */}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChangeDestinationKind("another_folder")}
            className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
              destinationKind === "another_folder"
                ? "border-sky-500 bg-sky-500/8 dark:bg-sky-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-zinc-100">
                <FolderOpen className="w-4 h-4 text-sky-500" />
                {tr("Pasta escolhida", "Chosen folder")}
              </span>
              {destinationKind === "another_folder" && (
                <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {tr(
                "Salva em outra pasta e preserva originais intactos.",
                "Saves to a folder and keeps originals untouched.",
              )}
            </p>
          </button>

          {/* Renomear com _omega (ONLY when all outputs are loose/separate) */}
          {!outputPlan.hasAnyPack && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChangeDestinationKind("rename_omega")}
              className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                destinationKind === "rename_omega"
                  ? "border-sky-500 bg-sky-500/8 dark:bg-sky-500/10"
                  : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="inline-flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-zinc-100">
                  <Pencil className="w-4 h-4 text-sky-500" />
                  {tr("Renomear com _omega", "Rename with _omega")}
                </span>
                {destinationKind === "rename_omega" && (
                  <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                {tr(
                  "Cria cópias ao lado dos originais com _omega.",
                  "Saves optimized copies beside originals with _omega.",
                )}
              </p>
            </button>
          )}

          {/* Substituir arquivos originais */}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChangeDestinationKind("replace_originals")}
            className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
              destinationKind === "replace_originals"
                ? "border-red-500 bg-red-500/8 dark:bg-red-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-zinc-100">
                <Flame className="w-4 h-4 text-red-500" />
                {tr("Substituir originais", "Replace originals")}
              </span>
              {destinationKind === "replace_originals" && (
                <CheckCircle2 className="w-4 h-4 text-red-500 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {tr(
                "Envia os originais para a Lixeira após concluir.",
                "Moves originals to Recycle Bin after completion.",
              )}
            </p>
          </button>
        </div>

        {destinationKind === "another_folder" && (
          <div className="panel-reveal flex flex-wrap items-center gap-2.5">
            <div title={effectiveTargetDir || undefined} className="flex-1 min-w-[240px] rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-xs text-slate-700 dark:text-zinc-200 truncate">
              {effectiveTargetDir ||
                tr(
                  "Automática (pasta do primeiro arquivo / OmegaCompress_Saida)",
                  "Automatic (first file's folder / OmegaCompress_Saida)",
                )}
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={handlePickFolder}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-sky-500" />
              {tr("Alterar Pasta", "Change Folder")}
            </button>
          </div>
        )}

        {canDeleteAfterEach && (
          <label className="advanced-appear advanced-option flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-zinc-800">
            <input
              type="checkbox"
              checked={deleteAfterEach}
              disabled={disabled}
              onChange={(event) => onChangeDeleteAfterEach(event.target.checked)}
              className="mt-0.5 accent-red-600"
            />
            <span>
              <strong className="block">{tr("Liberar espaço após cada arquivo", "Free space after each file")}</strong>
              <span className="mb-1 block">{tr(
                "Pode ajudar a comprimir o lote quando o armazenamento já está perto do limite.",
                "Useful for compressing a batch when storage is nearly full.",
              )}</span>
              {canUseProgressivePack
                ? tr("Grava e verifica cada entrada do pacote antes de excluir o original. O pacote pode ser retomado ou finalizado após uma interrupção.",
                     "Writes and verifies each archive entry before deleting its source. The archive can be resumed or finished after an interruption.")
                : tr("Grava e valida cada saída antes de excluir permanentemente o original, sem usar a Lixeira.",
                     "Writes and verifies each output before permanently deleting its original, bypassing the Recycle Bin.")}
            </span>
          </label>
        )}
        {!canDeleteAfterEach && packConfig.mode === "advanced" && destinationKind === "replace_originals" && wantPack && (
          <p className="advanced-appear advanced-option text-[11px] text-slate-600 dark:text-zinc-400">
            {tr("Para liberar espaço após cada arquivo, use arquivos separados ou um único ZIP/TAR.ZST sem senha e sem volumes.",
                "To free space after each file, use loose files or a single ZIP/TAR.ZST archive without a password or volumes.")}
          </p>
        )}

        {destinationKind === "replace_originals" && (
          <div className="panel-reveal flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-700 dark:text-red-300">
            <Info className="w-4 h-4 shrink-0" />
            <span>
              {deleteAfterEach
                ? tr("A exclusão é permanente. Cancelar interrompe o restante do lote, mas não recupera originais já excluídos.",
                     "Deletion is permanent. Canceling stops the rest of the batch, but cannot restore originals already deleted.")
                : tr("Originais serão movidos para a Lixeira após validação. Confirmação será solicitada ao iniciar.",
                     "Originals will be moved to the Recycle Bin after verification. Confirmation will be requested on start.")}
            </span>
          </div>
        )}
      </section>

      {/* ETAPA 3: Pack Options (when global packing or any main_pack override is active) */}
      {wantPack && (
        <section
          className={`rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-violet-500 bg-paper dark:bg-zinc-900 p-4 shadow-sm space-y-3.5 ${
            disabled ? "opacity-75" : ""
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-violet-500/15 text-violet-700 dark:text-violet-300">
                {tr("Etapa 3 · Formato, Algoritmo e Segurança", "Step 3 · Format, Algorithm & Security")}
              </span>
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                {customOutput
                  ? tr("Configurações globais de pacote", "Global archive settings")
                  : tr("Configurações do Pacote", "Archive Settings")}
              </h2>
              <ModeBadge mode={packConfig.mode} />
              <ResetButton
                visible={Boolean(onResetPack)}
                onClick={() => {
                  if (!onResetPack) return;
                  setAutoSwitchedTo7z(false);
                  onResetPack();
                }}
                disabled={disabled}
              />
            </div>

            {hasMainPack && (
              <div className="text-xs text-slate-600 dark:text-zinc-400">
                {tr("Nome previsto:", "Expected file name:")}{" "}
                <strong className="font-mono text-slate-900 dark:text-zinc-100">
                  {archivePreview ?? "—"}
                </strong>
                {archiveSuffixMayChange && (
                  <p>
                    {tr(
                      "Se a mídia original já estiver no tamanho ideal, a extensão original será mantida dentro do .zst.",
                      "If the original media is already at ideal size, its original extension will be kept inside the .zst.",
                    )}
                  </p>
                )}
              </div>
            )}
          </div>

          {packConfig.mode === "basic" && (packConfig.level !== 7 || packConfig.threads != null ||
            packConfig.format === "7z_lzma2" || (!packConfig.encrypt && packConfig.format !== "zst")) && (
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {tr("O Modo Padrão usa nível e threads automáticos. Os ajustes de formato, nível e threads do Modo Avançado ficam disponíveis ao voltar a ele.",
                "Standard Mode uses automatic level and threads. Advanced format, level, and thread settings are available when you switch back.")}
            </p>
          )}

          {/* Horizontal 2-column grid: Left = Archive Name (+ Standard Options), Right = Password Protection */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Left column: Name & Standard options */}
            <div className="space-y-3">
              {(!customOutput || hasMainPack) && (
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    {tr("Nome do Pacote", "Archive Name")}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      disabled={disabled}
                      value={packConfig.archiveName}
                      aria-invalid={archiveNameInvalid}
                      aria-describedby={archiveNameInvalid ? "archive-name-error" : undefined}
                      onChange={(e) =>
                        onChangePackConfig({ ...packConfig, archiveName: e.target.value })
                      }
                      placeholder="OmegaPack"
                      className="flex-1 min-w-0 rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-violet-500 disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                    <span className="text-xs font-mono font-semibold text-slate-500 dark:text-zinc-400 px-2 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800/80 shrink-0">
                      {previewExtension(effectiveFormat, itemCount)}
                    </span>
                  </div>
                  <p id="archive-name-error" role={archiveNameInvalid ? "alert" : undefined}
                    className={`text-xs text-red-700 dark:text-red-300 ${archiveNameInvalid ? "" : "invisible"}`}>
                    {tr("Digite um nome de arquivo válido para o Windows.", "Enter a valid Windows file name.")}
                  </p>
                </div>
              )}

              {packConfig.mode === "basic" && (
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      className={`inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-zinc-200 select-none ${
                        disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={packConfig.useZipCompat}
                        onChange={(e) => handleToggleZipCompat(e.target.checked)}
                        className="w-4 h-4 accent-amber-500 cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span>
                        {tr("Compatibilidade universal (.zip)", "Universal compatibility (.zip)")}
                      </span>
                    </label>

                    <HoverTooltip
                      content={tr(
                        "O formato .zip (Deflate) demora mais para compactar e gera pacotes maiores do que .tar.zst ou .7z. Marque apenas se quem for abrir não tiver Windows 11, 7-Zip ou WinRAR.",
                        ".zip (Deflate) takes longer to archive and compresses less (larger files) than .tar.zst or .7z. Enable only if opening on older systems without Windows 11, 7-Zip, or WinRAR.",
                      )}
                    >
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 cursor-help">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {tr("Demora mais · Compacta menos", "Slower · Compresses less")}
                        <Info className="w-3 h-3 shrink-0 opacity-80" />
                      </span>
                    </HoverTooltip>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-zinc-800/80 text-[11px] text-slate-600 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-300">
                      {packConfig.useZipCompat
                        ? tr("Deflate · Nível 5", "Deflate · Level 5")
                        : tr(
                            "Compressão Automática (Nível 7)",
                            "Smart Auto Compression (Level 7)",
                          )}
                      <HoverTooltip
                        content={tr(
                          `No Modo Padrão sem .zip, seus arquivos são empacotados em ${itemCount <= 1 ? ".zst" : ".tar.zst"} (Zstandard) ou .7z (Zstandard + AES-256) caso ative senha. Com .zip marcado, usa Deflate universal com suporte a senha.`,
                          `In Standard Mode without .zip, files archive into ${itemCount <= 1 ? ".zst" : ".tar.zst"} (Zstandard), or .7z (Zstandard + AES-256) with a password. With .zip checked, uses universal Deflate with password support.`,
                        )}
                      >
                        <Info className="w-3.5 h-3.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help shrink-0" />
                      </HoverTooltip>
                    </span>
                  </div>
                </div>
              )}
              {packConfig.mode === "basic" && (
                <p className="flex items-center gap-1.5 px-1 text-[11px] text-slate-600 dark:text-zinc-400">
                  <Cpu className="size-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
                  {tr("Threads automáticas do empacotamento", "Automatic archiving threads")}
                  <span className="font-semibold tabular-nums">{threadThresholds.recommended}/{systemThreads}</span>
                </p>
              )}
            </div>

            {/* Right column: Password Protection */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  className={`inline-flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-zinc-200 select-none ${
                    disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={disabled || deleteAfterEach}
                    aria-describedby={deleteAfterEach ? "progressive-password-reason" : undefined}
                    checked={packConfig.encrypt}
                    onChange={(e) => handleToggleEncrypt(e.target.checked)}
                    className="w-4 h-4 accent-violet-500 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <Lock className="w-4 h-4 text-amber-500" />
                  {tr("Proteger pacote com senha", "Protect archive with a password")}
                </label>

                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400">
                  AES-256
                </span>
              </div>
              {deleteAfterEach && (
                <p id="progressive-password-reason" className="text-[11px] text-amber-700 dark:text-amber-300">
                  {tr("Desative Liberar espaço após cada arquivo para usar senha. A gravação progressiva exige um pacote sem criptografia.",
                      "Turn off Free space after each file to use a password. Progressive writing requires an unencrypted archive.")}
                </p>
              )}

              {autoSwitchedTo7z && packConfig.encrypt && !packConfig.useZipCompat && (
                <div className="flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] text-violet-800 dark:text-violet-300">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr(
                      "Formato ajustado para .7z (Zstandard) para habilitar criptografia AES-256.",
                      "Format switched to .7z (Zstandard) to enable AES-256 encryption.",
                    )}
                  </span>
                </div>
              )}

              {packConfig.encrypt ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <PasswordInput
                    aria-label={tr("Digite a senha", "Enter password")}
                    disabled={disabled}
                    value={packConfig.password}
                    onChange={(e) =>
                      onChangePackConfig({ ...packConfig, password: e.target.value })
                    }
                    placeholder={tr("Digite a senha", "Enter password")}
                    className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-violet-500 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <PasswordInput
                    aria-label={tr("Confirme a senha", "Confirm password")}
                    disabled={disabled}
                    value={packConfig.passwordConfirm}
                    onChange={(e) =>
                      onChangePackConfig({
                        ...packConfig,
                        passwordConfirm: e.target.value,
                      })
                    }
                    placeholder={tr("Confirme a senha", "Confirm password")}
                    className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-violet-500 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <p className={`min-h-4 text-xs sm:col-span-2 ${
                    passwordEmpty ? "font-medium text-amber-700 dark:text-amber-300" : "text-red-600 dark:text-red-400"
                  } ${passwordEmpty || passwordsMismatch ? "" : "invisible"}`}>
                    {passwordEmpty
                      ? tr("Digite uma senha para proteger o pacote.", "Enter a password to protect the archive.")
                      : packConfig.passwordConfirm
                        ? tr("As senhas digitadas não coincidem.", "The entered passwords do not match.")
                        : tr("Confirme a senha para continuar.", "Confirm the password to continue.")}
                  </p>
                  {effectiveFormat === "zip" && (
                    <p className="sm:col-span-2 text-xs text-amber-800 dark:text-amber-300">
                      {tr("Este ZIP usa AES-256. Para abrir, use o Visualizador do OmegaCompress ou outro app com suporte a ZIP criptografado com AES.",
                        "This ZIP uses AES-256. Open it in the OmegaCompress viewer or another app that supports AES-encrypted ZIP archives.")}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {effectiveFormat === "zst"
                    ? tr(
                        "Opcional: marcar mudará o formato automaticamente para .7z com senha AES-256.",
                        "Optional: enabling switches automatically to .7z with AES-256 encryption.",
                      )
                    : tr(
                        "Opcional: criptografa todo o conteúdo do pacote com senha AES-256.",
                        "Optional: encrypts all archive contents with an AES-256 password.",
                      )}
                </p>
              )}
            </div>
          </div>

          {packConfig.mode !== "basic" && (
            <div className="advanced-appear advanced-option space-y-4 pt-1 border-t border-slate-200/70 dark:border-zinc-800/80">
              {/* 1) Formato do Pacote */}
              <div className="space-y-2 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 p-4">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  {tr("1) Formato do Pacote", "1) Archive Format")}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleContainerSelect("zst")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                      containerKind === "zst"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.zst / .tar.zst</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      {tr(
                        "Pacote Zstandard direto (sem senha)",
                        "Direct Zstandard archive (no password)",
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={disabled || deleteAfterEach}
                    onClick={() => handleContainerSelect("7z")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                      containerKind === "7z"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.7z</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      {deleteAfterEach ? tr(
                        "Desative Liberar espaço após cada arquivo para usar .7z. A gravação progressiva está disponível em ZIP e TAR.ZST.",
                        "Turn off Free space after each file to use .7z. Progressive writing is available for ZIP and TAR.ZST.",
                      ) : tr(
                        "Contêiner 7-Zip · Suporta senha AES-256",
                        "7-Zip container · Supports AES-256 password",
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleContainerSelect("zip")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                      containerKind === "zip"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.zip</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      {tr(
                        "Contêiner ZIP universal · Suporta senha AES-256",
                        "Universal ZIP container · Supports AES-256 password",
                      )}
                    </div>
                  </button>
                </div>
              </div>

              {/* 2) Algoritmo de Compressão */}
              <div className="space-y-3 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 p-4">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  {tr("2) Algoritmo de Compressão", "2) Compression Algorithm")}
                  {(packConfig.format === "7z_lzma2" || packConfig.format === "7z") && (
                    <HoverTooltip
                      content={
                        packConfig.format === "7z_lzma2"
                          ? tr(
                              "O algoritmo LZMA2 em .7z abre nativamente no Windows 11, Linux, 7-Zip e WinRAR.",
                              "LZMA2 inside .7z opens natively on Windows 11, Linux, 7-Zip, and WinRAR.",
                            )
                          : tr(
                              "Arquivos .7z com Zstandard requerem 7-Zip-zstd, NanaZip, PeaZip ou o próprio OmegaCompress para abrir.",
                              ".7z files using Zstandard require 7-Zip-zstd, NanaZip, PeaZip, or OmegaCompress to open.",
                            )
                      }
                    >
                      <Info className="w-3.5 h-3.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help" />
                    </HoverTooltip>
                  )}
                </span>

                {containerKind === "7z" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <HoverTooltip
                      className="w-full"
                      content={tr(
                        "Zstandard dentro de .7z: compacta muito mais rápido mantendo excelente taxa de redução.",
                        "Zstandard inside .7z: compresses much faster with great compression ratio.",
                      )}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handle7zAlgorithmSelect("7z")}
                        className={`w-full text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                          packConfig.format === "7z"
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="font-bold text-sm">Zstandard (Zstd)</div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          {tr(
                            "Alta velocidade + ótima taxa de compressão",
                            "High speed + great compression ratio",
                          )}
                        </div>
                      </button>
                    </HoverTooltip>

                    <HoverTooltip
                      className="w-full"
                      content={tr(
                        "LZMA2 padrão do 7-Zip: compressão tradicional com compatibilidade nativa no Windows 11, Linux, 7-Zip e WinRAR.",
                        "Standard 7-Zip LZMA2: traditional compression natively compatible with Windows 11, Linux, 7-Zip, and WinRAR.",
                      )}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handle7zAlgorithmSelect("7z_lzma2")}
                        className={`w-full text-left p-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-not-allowed ${
                          packConfig.format === "7z_lzma2"
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="font-bold text-sm">
                          {tr("LZMA2 (Padrão 7-Zip)", "LZMA2 (7-Zip Standard)")}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          {tr(
                            "Máxima compatibilidade em qualquer sistema",
                            "Maximum compatibility on any system",
                          )}
                        </div>
                      </button>
                    </HoverTooltip>
                  </div>
                )}

                {containerKind === "zst" && (
                  <div className="rounded-xl border border-violet-500/35 bg-violet-500/8 px-3.5 py-2.5 text-sm font-medium text-violet-800 dark:text-violet-300 flex items-center justify-between">
                    <span>
                      {tr("Algoritmo ativo:", "Active algorithm:")}{" "}
                      <strong>Zstandard (Zstd)</strong>
                    </span>
                    <span className="text-xs opacity-80">
                      {tr("Nativo do formato .zst / .tar.zst", "Native to .zst / .tar.zst")}
                    </span>
                  </div>
                )}

                {containerKind === "zip" && (
                  <HoverTooltip
                    className="w-full"
                    content={tr(
                      "Deflate padrão no nível 5: ZIP sem senha abre nativamente nas plataformas mais comuns.",
                      "Standard Deflate at level 5: Unencrypted ZIP archives open natively on most platforms.",
                    )}
                  >
                    <div className="w-full rounded-xl border border-violet-500/35 bg-violet-500/8 px-3.5 py-2.5 text-sm font-medium text-violet-800 dark:text-violet-300 flex items-center justify-between">
                      <span>
                        {tr("Algoritmo ativo:", "Active algorithm:")}{" "}
                        <strong>{tr("Deflate (Nível 5)", "Deflate (Level 5)")}</strong>
                      </span>
                      <span className="text-xs opacity-80">
                        {tr(
                          "Nativo do formato .zip",
                          "Native to .zip",
                        )}
                      </span>
                    </div>
                  </HoverTooltip>
                )}

                {/* Zstandard Slider 1..19 */}
                {(packConfig.format === "zst" || packConfig.format === "7z") && (
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                        {tr(
                          "Nível de Compressão Zstandard (1–19)",
                          "Zstandard Compression Level (1–19)",
                        )}
                        <HoverTooltip
                          content={tr(
                            "Os níveis 4 ao 9 são os ideais: 4–6 para empacotar mais rápido muitos dados; 7–9 para menor espaço mantendo ótima velocidade. Acima de 11 fica muito mais lento com ganho diminuto de espaço.",
                            "Levels 4–9 are ideal: 4–6 for faster packing of large datasets; 7–9 for smaller output while keeping great speed. Above 11 gets much slower for tiny extra space gain.",
                          )}
                        >
                          <HelpCircle className="w-4 h-4 text-slate-400 hover:text-violet-500 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <HoverTooltip content={zstdInfo.description}>
                        <span className={`font-bold cursor-help ${zstdInfo.colorClass}`}>
                          {zstdInfo.label}
                        </span>
                      </HoverTooltip>
                    </div>

                    {/* Unified slider track with ideal band highlight + exact mathematical markers */}
                    <div className="space-y-1.5">
                      <div className="flex items-start gap-1">
                        <div className="relative flex-1 px-2 pt-1">
                          <input
                            type="range"
                            disabled={disabled}
                            min={1}
                            max={19}
                            step={1}
                            value={clampedZstdLevel}
                            onChange={(e) =>
                              onChangePackConfig({
                                ...packConfig,
                                level: Number(e.target.value),
                              })
                            }
                            title={tr(
                              "Faixa ideal recomendada: níveis 4 a 9",
                              "Recommended ideal range: levels 4 to 9",
                            )}
                            style={{
                              background:
                                "linear-gradient(to right, rgba(148,163,184,0.35) 0% 16.67%, rgba(16,185,129,0.6) 16.67% 44.44%, rgba(148,163,184,0.35) 44.44% 58.33%, rgba(245,158,11,0.48) 58.33% 100%)",
                            }}
                            className="range-zone-slider w-full cursor-pointer disabled:cursor-not-allowed"
                          />

                          {/* Mathematically exact markers */}
                          <div className="relative h-5 mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                            {ZSTD_MARKERS.map((m) => {
                              const pct = ((m.val - 1) / 18) * 100;
                              const translate =
                                m.val === 1
                                  ? "translate-x-0"
                                  : m.val === 19
                                    ? "-translate-x-full"
                                    : "-translate-x-1/2";
                              return (
                                <button
                                  key={m.val}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() =>
                                    onChangePackConfig({ ...packConfig, level: m.val })
                                  }
                                  style={{ left: `${pct}%` }}
                                  className={`absolute top-0 ${translate} whitespace-nowrap px-1.5 py-0.5 rounded cursor-pointer disabled:cursor-not-allowed hover:text-emerald-600 dark:hover:text-emerald-400 ${
                                    m.highlight
                                      ? "font-bold text-emerald-600 dark:text-emerald-400"
                                      : ""
                                  }`}
                                >
                                  {tr(m.labelPt, m.labelEn)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <span className="inline-flex w-5 h-5 shrink-0 items-center justify-center mt-0.5">
                          <ResetButton
                            visible={packConfig.level !== 7}
                            small
                            disabled={disabled}
                            onClick={() => onChangePackConfig({ ...packConfig, level: 7 })}
                          />
                        </span>
                      </div>
                    </div>

                    {/* Compression presets */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 pt-1">
                      {ZSTD_PRESET_BANDS.map((band) => {
                        const isBandActive =
                          (band.title === "1–3" && clampedZstdLevel <= 3) ||
                          (band.title === "4–6" && clampedZstdLevel >= 4 && clampedZstdLevel <= 6) ||
                          (band.title === "7" && clampedZstdLevel === 7) ||
                          (band.title === "8–9" && clampedZstdLevel >= 8 && clampedZstdLevel <= 9) ||
                          (band.title === "10–11" && clampedZstdLevel >= 10 && clampedZstdLevel <= 11) ||
                          (band.title === "12–19" && clampedZstdLevel >= 12);
                        return (
                          <HoverTooltip
                            key={band.title}
                            className="w-full"
                            content={tr(band.tipPt, band.tipEn)}
                          >
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                onChangePackConfig({ ...packConfig, level: band.level })
                              }
                              className={`w-full text-left px-2.5 py-2 rounded-lg border text-[11px] transition cursor-pointer disabled:cursor-not-allowed ${
                                isBandActive
                                  ? "border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold"
                                  : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/60"
                              }`}
                            >
                              <div className="font-bold">
                                {band.title} · {tr(band.subPt, band.subEn)}
                              </div>
                            </button>
                          </HoverTooltip>
                        );
                      })}
                    </div>

                  </div>
                )}

                {/* LZMA2 Slider 1..9 */}
                {packConfig.format === "7z_lzma2" && (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                        {tr("Nível de Compressão LZMA2", "LZMA2 Compression Level")}
                        <HoverTooltip
                          content={tr(
                            "No LZMA2, 1–3 priorizam velocidade, 4–6 equilibram tamanho e tempo e 7–9 priorizam compressão.",
                            "For LZMA2, 1–3 favor speed, 4–6 balance size and time, and 7–9 favor compression.",
                          )}
                        >
                          <HelpCircle className="w-4 h-4 text-slate-400 hover:text-violet-500 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <HoverTooltip content={getLzma2Speed(clampedLzma2Level, isEn)}>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 cursor-help">
                          {tr("Nível", "Level")} {clampedLzma2Level} ·{" "}
                          {getLzma2Speed(clampedLzma2Level, isEn)}
                        </span>
                      </HoverTooltip>
                    </div>
                    <div className="flex items-center gap-1 min-h-5">
                      <input
                        type="range"
                        disabled={disabled}
                        min={1}
                        max={9}
                        step={1}
                        value={clampedLzma2Level}
                        onChange={(e) =>
                          onChangePackConfig({
                            ...packConfig,
                            level: Number(e.target.value),
                          })
                        }
                        className="flex-1 min-w-0 accent-emerald-500 cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span className="inline-flex w-5 shrink-0">
                        <ResetButton
                          visible={packConfig.level !== 5}
                          small
                          disabled={disabled}
                          onClick={() => onChangePackConfig({ ...packConfig, level: 5 })}
                        />
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-slate-500 dark:text-zinc-400">
                      <span>{tr("1–3 · Rápido", "1–3 · Fast")}</span>
                      <span>{tr("5 · Padrão", "5 · Balanced")}</span>
                      <span>{tr("7–9 · Compacto", "7–9 · Compact")}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* 3) Threads de Compressão */}
              <div
                className={`space-y-3 rounded-xl border p-4 transition-colors ${
                  isThreadRedWarning
                    ? "border-red-500/50 bg-red-500/8 dark:bg-red-950/20"
                    : "border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider border-l-2 pl-2 ${
                      isThreadRedWarning
                        ? "border-red-500 text-red-700 dark:text-red-300"
                        : "border-violet-500 text-slate-700 dark:text-zinc-200"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5 shrink-0" />
                    {tr("3) Threads de Compressão", "3) Compression Threads")}
                    <HoverTooltip content={threadHoverWarning}>
                      <HelpCircle
                        className={`w-4 h-4 cursor-help ${
                          isThreadRedWarning
                            ? "text-red-500"
                            : "text-slate-400 hover:text-violet-500"
                        }`}
                      />
                    </HoverTooltip>
                  </span>

                  <HoverTooltip content={threadHoverWarning}>
                    <div className="flex items-center gap-2 cursor-help">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          isThreadRedWarning
                            ? "bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/40"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                        }`}
                      >
                        {activeAdvancedThreads} / {systemThreads}{" "}
                        {tr("threads", "threads")}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          isThreadRedWarning
                            ? "text-red-600 dark:text-red-400"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        {threadZone === "low"
                          ? tr("Muito baixo · Lento", "Too low · Slow")
                          : threadZone === "high"
                            ? tr("Muito alto · Pode deixar lento", "Too high · May lag PC")
                            : tr("Fluido / Equilibrado", "Balanced / Smooth")}
                      </span>
                    </div>
                  </HoverTooltip>
                </div>

                {threadThresholds.max > 1 ? (
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-3.5">
                    {/* Visual zone track + range slider */}
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={disabled || activeAdvancedThreads <= 1}
                        onClick={() =>
                          onChangePackConfig({
                            ...packConfig,
                            threads: Math.max(1, activeAdvancedThreads - 1),
                          })
                        }
                        title={tr("Diminuir threads", "Decrease threads")}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>

                      <div className="flex-1 flex items-center">
                        {(() => {
                          const span = threadThresholds.max - 1;
                          const rawLowPct =
                            threadThresholds.lowRedMax > 0
                              ? Math.max(4, ((threadThresholds.lowRedMax - 0.5) / span) * 100)
                              : 0;
                          const rawHighPct =
                            threadThresholds.highRedMin <= threadThresholds.max
                              ? Math.min(96, ((threadThresholds.highRedMin - 1.5) / span) * 100)
                              : 100;
                          const safeEndPct = Math.min(100, Math.max(rawLowPct + 10, rawHighPct));
                          const trackBackground = `linear-gradient(to right, ${
                            rawLowPct > 0
                              ? `rgba(239,68,68,0.5) 0%, rgba(239,68,68,0.5) ${rawLowPct}%, `
                              : ""
                          }rgba(16,185,129,0.6) ${rawLowPct}%, rgba(16,185,129,0.6) ${safeEndPct}%${
                            safeEndPct < 100
                              ? `, rgba(239,68,68,0.5) ${safeEndPct}%, rgba(239,68,68,0.5) 100%`
                              : ""
                          })`;

                          return (
                            <HoverTooltip className="w-full" content={threadHoverWarning}>
                              <input
                                type="range"
                                disabled={disabled}
                                min={1}
                                max={threadThresholds.max}
                                step={1}
                                value={activeAdvancedThreads}
                                onChange={(e) =>
                                  onChangePackConfig({
                                    ...packConfig,
                                    threads: Number(e.target.value),
                                  })
                                }
                                style={{
                                  background: trackBackground,
                                  ["--thumb-color" as string]: isThreadRedWarning
                                    ? "#dc2626"
                                    : "#00c29e",
                                }}
                                className="range-zone-slider w-full cursor-pointer disabled:cursor-not-allowed"
                              />
                            </HoverTooltip>
                          );
                        })()}
                      </div>

                      <button
                        type="button"
                        disabled={disabled || activeAdvancedThreads >= threadThresholds.max}
                        onClick={() =>
                          onChangePackConfig({
                            ...packConfig,
                            threads: Math.min(threadThresholds.max, activeAdvancedThreads + 1),
                          })
                        }
                        title={tr("Aumentar threads", "Increase threads")}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <span className="inline-flex w-5 shrink-0">
                        <ResetButton
                          visible={packConfig.threads != null}
                          small
                          disabled={disabled}
                          onClick={() => onChangePackConfig({ ...packConfig, threads: null })}
                        />
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                      <span>
                        {tr(
                          `Mín: 1 · Máx seguro para fluidez: ${threadThresholds.max} de ${systemThreads}`,
                          `Min: 1 · Fluidity cap: ${threadThresholds.max} of ${systemThreads}`,
                        )}
                      </span>
                      {activeAdvancedThreads !== threadThresholds.recommended && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            onChangePackConfig({
                              ...packConfig,
                              threads: threadThresholds.recommended,
                            })
                          }
                          className="font-semibold text-violet-600 dark:text-violet-400 hover:underline disabled:opacity-50 cursor-pointer"
                        >
                          {tr(
                            `Usar recomendado (${threadThresholds.recommended})`,
                            `Use recommended (${threadThresholds.recommended})`,
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-zinc-400">
                    {tr(
                      `Seu sistema possui ${systemThreads} thread(s); 1 thread será usada para manter a fluidez.`,
                      `Your system has ${systemThreads} thread(s); 1 thread will be used to maintain responsiveness.`,
                    )}
                  </p>
                )}

                {threadZone === "low" && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {tr(
                      "Poucas threads selecionadas: a compactação ficará bem mais lenta neste processador.",
                      "Too few threads selected: archiving will run significantly slower on this processor.",
                    )}
                  </p>
                )}
                {threadZone === "high" && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {tr(
                      "Muitas threads selecionadas: pode sobrecarregar o PC e deixar outras tarefas lentas.",
                      "Very high thread count: may overload your PC and slow down other tasks.",
                    )}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {customOutput && perFileModalOpen && (
        <PerFileOutputEditorModal
          onClose={() => setPerFileModalOpen(false)}
          files={files}
          mediaConfig={mediaConfig}
          packConfig={packConfig}
          config={outputAdvancedConfig}
          onChange={onChangeOutputAdvancedConfig}
          plan={outputPlan}
          disabled={disabled}
          onSetPathsIncluded={onSetPathsIncluded}
          onRemovePaths={onRemovePaths}
          onMultiSelectStateChange={onMultiSelectStateChange}
          onRequestConfirm={onRequestConfirm}
        />
      )}
    </div>
  );
}
