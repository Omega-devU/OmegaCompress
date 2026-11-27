import { PUBLIC_EDITION } from "../utils/edition";
import { CollapsibleSection } from "./CollapsibleSection";
import {
  analyzeVideoBatchHomogeneity,
  batchRepresentativeVideoLongSide,
  computeSuggestedVideoVbrKbps,
  DEFAULT_IMAGE_PIXEL_CEILING,
  defaultCrf,
  getLowerExtension,
  isAlreadyOptimizedImageFormat,
  imagePreservationHint,
  imagePreservationLabel,
  imageExceedsPixelCeiling,
  imagePixelCeiling,
  keepsEfficientMedia,
  mediaAction,
  originalBitrate,
  probeMediaDimensions,
} from "../utils/media";
import { ImagePixelCeilingInput } from "./ImagePixelCeilingInput";
import { PngColorControls } from "./PngColorControls";
import { MediaThumbnail } from "./MediaThumbnail";
import { ChangeOriginalAction, OriginalActionSelect } from "./OriginalActionSelect";
import { Modal } from "./Modal";
import { ResetButton } from "./ResetButton";
import { QualityPresets } from "./QualityPresets";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Eye,
  Film,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Lightbulb,
  Music,
  Pencil,
  SlidersHorizontal,
  X,
  Zap,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { friendlyGpuName, matchingGpuEncoders, openFileWithOs } from "../api";
import { useI18n } from "../i18n";
import {
  AudioCodecChoice,
  BatchEstimate,
  Category,
  ImageCodecChoice,
  InputFileItem,
  MediaConfig,
  MetadataOverrides,
  ScaleClass,
  VideoAudioCodecChoice,
  VideoCodecFamily,
  VideoOutputContainer,
} from "../types";
import { formatBytes, formatPercentSaved, getBasename, hasNoEstimatedSavings } from "../utils/format";
import { clampAdvancedThreads, maxAdvancedThreads } from "../utils/threads";
import { EstimationBar } from "./EstimationBar";
import { HoverTooltip } from "./HoverTooltip";
import { ModeBadge } from "./ModeSwitch";
import { PerFileMediaEditorModal } from "./PerFileMediaEditorModal";
import {
  getAudioSliderZones,
  getImageSliderZones,
  getVideoCrfSliderZones,
  ZoneRangeSlider,
} from "./ZoneRangeSlider";

interface MediaTabProps {
  files: InputFileItem[];
  systemThreads: number;
  gpuEncoders: string[];
  config: MediaConfig;
  onChange: (next: MediaConfig | ((current: MediaConfig) => MediaConfig)) => void;
  dirtySections: ReadonlyArray<"image" | "video" | "audio">;
  onResetSection: (section: "image" | "video" | "audio") => void;
  hideGpuTip: boolean;
  onDismissGpuTip: () => void;
  hideGifTip?: boolean;
  onDismissGifTip?: () => void;
  onOriginalAction: ChangeOriginalAction;
  onToggleFileIncluded: (path: string, included: boolean) => void;
  requireCleanMetadata?: boolean;
  onChangeRequireCleanMetadata?: (checked: boolean) => void;
  estimate: BatchEstimate | null;
  estimating: boolean;
  estimatingScope?: Category | "all" | null;
  samplingEstimate?: boolean;
  sampleProgress?: { completed: number; total: number } | null;
  onRunSampleEstimate?: () => void;
  onCancelSampleEstimate?: () => void;
  onSampleSingleItem?: (item: InputFileItem) => Promise<void>;
  samplingItemPaths?: ReadonlySet<string>;
  disabled?: boolean;
  onGoToStatus?: () => void;
}

const SCALE_CLASSES: { value: ScaleClass; label: string }[] = [
  { value: "P2160", label: "2160p (4K)" },
  { value: "P1440", label: "1440p (QHD)" },
  { value: "P1080", label: "1080p (Full HD)" },
  { value: "P720", label: "720p (HD)" },
  { value: "P540", label: "540p" },
];

const FPS_CANDIDATES = [60, 45, 30, 24] as const;
const VBR_MIN = 150;
const VBR_MAX = 50000;
const VBR_STEP = 50;

function defaultImageQualityForCodec(codec: ImageCodecChoice): number {
  switch (codec) {
    case "avif":
      return 78;
    case "webp":
      return 82;
    case "jpeg":
      return 85;
    case "png":
      return 8;
  }
}

function countMetadataOverrides(meta?: MetadataOverrides): number {
  if (!meta) return 0;
  return Object.values(meta).filter((v) => v.trim().length > 0).length;
}

function MetadataControlRow({
  stripMetadata,
  onToggleStrip,
  showEdit,
  overrideCount,
  onOpenEdit,
  tooltipText,
  disabled,
  accent,
}: {
  stripMetadata: boolean;
  onToggleStrip: (checked: boolean) => void;
  showEdit: boolean;
  overrideCount: number;
  onOpenEdit: () => void;
  tooltipText: string;
  disabled: boolean;
  accent: "sky" | "violet" | "yellow";
}) {
  const { tr } = useI18n();
  const accentCheckClass =
    accent === "sky"
      ? "accent-sky-600"
      : accent === "violet"
        ? "accent-violet-600"
        : "accent-yellow-500";

  return (
    <div className="flex items-center justify-between gap-2">
      <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300 min-w-0">
        <input
          type="checkbox"
          disabled={disabled}
          checked={stripMetadata}
          onChange={(e) => onToggleStrip(e.target.checked)}
          className={`${accentCheckClass} disabled:cursor-not-allowed shrink-0`}
        />
        <span className="truncate">{tr("Excluir metadados", "Strip metadata")}</span>
        <HoverTooltip content={tooltipText}>
          <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
        </HoverTooltip>
      </label>

      {showEdit && (
        <HoverTooltip
          className="advanced-appear"
          content={tr(
            "Opcional: definir ou sobrescrever título, autor, data e comentário nos arquivos gerados.",
            "Optional: set or override title, author, date, and comment tags on output files.",
          )}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={onOpenEdit}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-slate-300/75 dark:border-zinc-700/75 text-[10px] font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800/80 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Pencil className="w-2.5 h-2.5" />
            <span>{tr("Editar", "Edit")}</span>
            {overrideCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[14px] h-3.5 px-1 rounded-full bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-200 text-[9px] font-bold">
                {overrideCount}
              </span>
            )}
          </button>
        </HoverTooltip>
      )}
    </div>
  );
}

type CardAccent = "sky" | "violet" | "yellow";

const ACCENT_PANEL_STYLES: Record<
  CardAccent,
  {
    trigger: string;
    badge: string;
    checkbox: string;
    rowBadge: string;
    estText: string;
    selectBorder: string;
    selectActiveRow: string;
    selectBadge: string;
  }
> = {
  sky: {
    trigger:
      "border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/16 text-sky-800 dark:text-sky-200 shadow-xs",
    badge: "bg-sky-600 text-white dark:bg-sky-500",
    checkbox: "accent-sky-600",
    rowBadge: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    estText: "text-sky-700 dark:text-sky-300",
    selectBorder: "border-sky-500/50 hover:border-sky-500 focus-visible:ring-sky-500/30",
    selectActiveRow: "bg-sky-500/12 text-sky-800 dark:text-sky-200",
    selectBadge: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  violet: {
    trigger:
      "border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/16 text-violet-800 dark:text-violet-200 shadow-xs",
    badge: "bg-violet-600 text-white dark:bg-violet-500",
    checkbox: "accent-violet-600",
    rowBadge: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    estText: "text-violet-700 dark:text-violet-300",
    selectBorder: "border-violet-500/50 hover:border-violet-500 focus-visible:ring-violet-500/30",
    selectActiveRow: "bg-violet-500/12 text-violet-800 dark:text-violet-200",
    selectBadge: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  },
  yellow: {
    trigger:
      "border-yellow-500/45 bg-yellow-400/12 hover:bg-yellow-400/20 text-yellow-800 dark:text-yellow-200 shadow-xs",
    badge: "bg-yellow-500 text-slate-950 dark:bg-yellow-400 dark:text-zinc-950",
    checkbox: "accent-yellow-500",
    rowBadge: "bg-yellow-400/15 text-yellow-700 dark:text-yellow-300",
    estText: "text-yellow-700 dark:text-yellow-300",
    selectBorder: "border-yellow-500/55 hover:border-yellow-500 focus-visible:ring-yellow-500/30",
    selectActiveRow: "bg-yellow-400/15 text-yellow-800 dark:text-yellow-200",
    selectBadge: "bg-yellow-400/20 text-yellow-700 dark:text-yellow-300",
  },
};

interface FormatOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
  badgeTone?: "neutral" | "accent" | "warning";
  warningTooltip?: string;
  disabled?: boolean;
  disabledReason?: string;
}

function FormatDropdownSelect<T extends string>({
  value,
  options,
  onChange,
  accent,
  disabled = false,
}: {
  value: T;
  options: FormatOption<T>[];
  onChange: (value: T) => void;
  accent: CardAccent;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [open]);

  const styles = ACCENT_PANEL_STYLES[accent];
  const selected = options.find((o) => o.value === value && !o.disabled) ?? options[0];

  const badgeStyle = (opt: FormatOption<T>) => {
    if (opt.badgeTone === "warning") {
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
    }
    if (opt.badgeTone === "accent") {
      return styles.selectBadge;
    }
    return "bg-slate-200/80 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300";
  };

  const triggerButton = (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={() => {
        if (!open && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const spaceBelow = window.innerHeight - rect.bottom;
          setDropUp(spaceBelow < 280 && rect.top > spaceBelow);
        }
        setOpen((v) => !v);
      }}
      className={`w-full flex items-center justify-between gap-2 rounded-xl border bg-paper dark:bg-zinc-900 px-3 py-2 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 ${
        open ? styles.selectBorder : "border-slate-300 dark:border-zinc-700 " + styles.selectBorder
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="font-semibold text-slate-900 dark:text-zinc-100 truncate">
          {selected.label}
        </span>
        {selected.badge && (
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${badgeStyle(
              selected,
            )}`}
          >
            {selected.badge}
          </span>
        )}
        {selected.warningTooltip && (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        )}
      </span>
      <ChevronDown
        className={`w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0 transition-transform ${
          open ? "rotate-180" : ""
        }`}
      />
    </button>
  );

  return (
    <div ref={containerRef} className="relative" onKeyDown={(event) => {
      const key = event.key;
      if (key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
      event.preventDefault();
      if (!open) buttonRef.current?.click();
      requestAnimationFrame(() => {
        const buttons = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>(
          'button[role="option"]:enabled',
        ) ?? []);
        if (buttons.length === 0) return;
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = key === "Home" ? 0 : key === "End" ? buttons.length - 1 :
          current < 0 ? (key === "ArrowDown" ? 0 : buttons.length - 1) :
            (current + (key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next].focus();
      });
    }}>
      <HoverTooltip content={open ? null : selected.warningTooltip} className="w-full">
        {triggerButton}
      </HoverTooltip>

      <div
        className={`absolute left-0 right-0 z-30 ${
          dropUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
        }`}
        inert={!open}
      >
        <div
          role="listbox"
          className={`max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 shadow-xl p-1 space-y-0.5 transition-all duration-150 ease-out ${
            dropUp ? "origin-bottom" : "origin-top"
          } ${
            open
              ? "opacity-100 scale-y-100 translate-y-0 pointer-events-auto"
              : `opacity-0 scale-y-95 pointer-events-none ${
                  dropUp ? "translate-y-1.5" : "-translate-y-1.5"
                }`
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === selected.value;
            const isDisabled = Boolean(opt.disabled);
            const rowTooltip = isDisabled ? opt.disabledReason : opt.warningTooltip;
            const optionBtn = (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={isDisabled}
                onClick={() => {
                  if (isDisabled) return;
                  onChange(opt.value);
                  setOpen(false);
                  requestAnimationFrame(() => buttonRef.current?.focus());
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  isDisabled
                    ? "opacity-45 cursor-not-allowed text-slate-400 dark:text-zinc-500"
                    : isSelected
                      ? `${styles.selectActiveRow} cursor-pointer`
                      : "text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800/80 cursor-pointer"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-xs">
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? "opacity-100" : "opacity-0"
                      }`}
                    />
                    <span className="truncate">{opt.label}</span>
                  </div>
                  {opt.description && (
                    <div className="pl-5 text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
                      {opt.description}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {opt.warningTooltip && !isDisabled && (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                  {opt.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${badgeStyle(
                        opt,
                      )}`}
                    >
                      {opt.badge}
                    </span>
                  )}
                </div>
              </button>
            );

            if (rowTooltip) {
              return (
                <HoverTooltip key={opt.value} content={rowTooltip} className="w-full">
                  {optionBtn}
                </HoverTooltip>
              );
            }
            return optionBtn;
          })}
        </div>
      </div>
    </div>
  );
}

function computeCategoryEstimateStats(
  estimate: BatchEstimate | null,
  category: Category,
) {
  const catEstimates = estimate?.items.filter((it) => it.category === category) ?? [];
  const origBytes = catEstimates.reduce((s, it) => s + it.original_bytes, 0);
  const minBytes = catEstimates.reduce((s, it) => s + it.min_bytes, 0);
  const maxBytes = catEstimates.reduce((s, it) => s + it.max_bytes, 0);
  const allPassthrough = catEstimates.every((it) => it.passthrough);
  const zeroGain = !allPassthrough && hasNoEstimatedSavings(origBytes, minBytes);
  return { catEstimates, origBytes, minBytes, maxBytes, allPassthrough, zeroGain };
}

function CategoryEstimateSummary({
  category,
  items,
  estimate,
  estimating,
  accent,
}: {
  category: Category;
  items: InputFileItem[];
  estimate: BatchEstimate | null;
  estimating: boolean;
  accent: CardAccent;
}) {
  const { tr } = useI18n();
  if (items.length === 0) return null;

  const { catEstimates, origBytes, minBytes, maxBytes, allPassthrough, zeroGain } =
    computeCategoryEstimateStats(estimate, category);
  const isRange = minBytes !== maxBytes;
  const minSizePercent = formatPercentSaved(origBytes, minBytes);
  const maxSizePercent = formatPercentSaved(origBytes, maxBytes);
  const rangeSep = tr(" a ", " to ");
  const filesWithoutSavings = catEstimates.filter((item) =>
    !item.passthrough && hasNoEstimatedSavings(item.original_bytes, item.min_bytes)).length;
  const sampledCount = catEstimates.filter((item) => item.is_sampled).length;

  return (
    <div className="mt-0.5 min-h-[30px] flex flex-col justify-start">
      <div className="flex min-h-7 flex-wrap content-start items-center gap-1 text-[11px] leading-tight text-slate-500 dark:text-zinc-400">
        {catEstimates.length === 0 ? (
          <span className={estimating ? "opacity-80" : "opacity-0 select-none"}>
            {tr("Estimando...", "Estimating...")}
          </span>
        ) : allPassthrough ? (
          <span>
            {tr("Estimado:", "Est.:")}{" "}
            <span className="font-medium">{formatBytes(origBytes)}</span>{" "}
            <span className="opacity-80">{tr("(original mantido)", "(original kept)")}</span>
          </span>
        ) : zeroGain && minBytes <= origBytes ? (
          <>
            <span>
              {tr("Estimado:", "Est.:")}{" "}
              <span className="font-semibold">
                ~{formatBytes(minBytes)}
              </span>
            </span>
            <span className="inline-flex items-center whitespace-nowrap px-1.5 py-0.5 rounded-md bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-400 font-extrabold">
              {tr("0% · sem ganho", "0% · no gain")}
            </span>
          </>
        ) : (
          <span>
            {tr("Estimado:", "Est.:")}{" "}
            <span className={`font-semibold ${ACCENT_PANEL_STYLES[accent].estText}`}>
              {isRange
                ? `~${formatBytes(minBytes)}${rangeSep}${formatBytes(maxBytes)}`
                : `~${formatBytes(minBytes)}`}
            </span>{" "}
            <span className={`font-medium ${maxBytes > origBytes ? "text-amber-700 dark:text-amber-300" : "text-emerald-600/90 dark:text-emerald-400/90"}`}>
              ({isRange ? `${minSizePercent}${rangeSep}${maxSizePercent}` : minSizePercent})
            </span>
          </span>
        )}
      </div>
      <div
        className={`h-[14px] truncate text-[10px] leading-[14px] text-slate-400 dark:text-zinc-500 transition-opacity duration-150 ${
          estimating && catEstimates.length > 0 ? "opacity-85"
            : filesWithoutSavings > 0 && !zeroGain && !allPassthrough ? "text-red-700 dark:text-red-400"
            : sampledCount > 0 && !zeroGain && !allPassthrough ? "text-emerald-600/80 dark:text-emerald-400/80"
            : "opacity-0 pointer-events-none select-none"
        }`}
      >
        {estimating ? tr("Atualizando estimativa...", "Updating estimate...")
          : filesWithoutSavings > 0
            ? `${tr(`${filesWithoutSavings} arquivo(s) sem ganho previsto`, `${filesWithoutSavings} file(s) with no estimated savings`)}${sampledCount > 0 ? tr(` · ${sampledCount} amostra real`, ` · ${sampledCount} sampled`) : ""}`
            : sampledCount > 0
              ? tr(`${sampledCount} com amostra real`, `${sampledCount} measured by sample`)
              : ""}
      </div>
    </div>
  );
}

function DetectedMediaPanel({
  items,
  open,
  onToggleOpen,
  onOriginalAction,
  onToggleFileIncluded,
  onChangeConfig,
  config,
  disabled,
  accent,
}: {
  items: InputFileItem[];
  open: boolean;
  onToggleOpen: () => void;
  onOriginalAction: ChangeOriginalAction;
  onToggleFileIncluded: (path: string, included: boolean) => void;
  onChangeConfig?: (next: MediaConfig) => void;
  config: MediaConfig;
  disabled: boolean;
  accent: CardAccent;
}) {
  const { tr } = useI18n();
  if (items.length === 0) return null;

  const styles = ACCENT_PANEL_STYLES[accent];
  const selectedCount = items.filter((it) => it.included).length;
  const distinctExts = new Set(items.map((it) => getLowerExtension(it.path))).size;

  return (
    <div>
      <button
        type="button"
        onClick={onToggleOpen}
        className={`w-full flex items-center justify-between px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${styles.trigger}`}
      >
        <span className="inline-flex items-center gap-2">
          <Eye className="w-4 h-4 shrink-0" />
          <span>{tr("Ver mídias selecionadas", "View selected media")}</span>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${styles.badge}`}
          >
            {selectedCount}/{items.length}
          </span>
        </span>
        {open ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
      </button>

      <CollapsibleSection open={open}>
        <div className="pt-2">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 overflow-hidden text-xs">
            <div className="px-2.5 py-2 border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-400">
              {tr(
                "Desmarque para usar o padrão global (copiar original ou ignorar) ou escolher por arquivo.",
                "Uncheck a file to use the global default (copy original or skip) or choose per file.",
              )}
            </div>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 px-2.5 py-1">
              {items.map((item, idx) => {
                const ext = getLowerExtension(item.path).toUpperCase() || item.probe.category.toUpperCase();
                const prevExt =
                  idx > 0
                    ? getLowerExtension(items[idx - 1].path).toUpperCase() ||
                      items[idx - 1].probe.category.toUpperCase()
                    : null;
                const showTypeDivider = distinctExts > 1 && prevExt !== null && prevExt !== ext;
                const itemAction = mediaAction(item, config);
                const itemScale = config.fileOverrides?.[item.path]?.image?.scaleMode ?? config.image.scaleMode;
                const resizing = itemAction === "convert" && imageExceedsPixelCeiling(item, imagePixelCeiling(itemScale));
                const dimensions = item.probe.category === "Image" ? probeMediaDimensions(item.probe) : null;

                return (
                  <Fragment key={item.path}>
                    {showTypeDivider && (
                      <div className="py-1.5 flex items-center gap-2">
                        <div className="h-0.5 w-3 rounded-full bg-emerald-500/60 shrink-0" />
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 shrink-0">
                          {ext}
                        </span>
                        <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
                      </div>
                    )}
                    <div
                      onDoubleClick={(e) => {
                        if (
                          e.target instanceof HTMLElement &&
                          e.target.closest("button, input, select, textarea, a, label")
                        ) {
                          return;
                        }
                        void openFileWithOs(item.path);
                      }}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={item.included}
                          onChange={(e) => onToggleFileIncluded(item.path, e.target.checked)}
                          aria-label={getBasename(item.path)}
                          className={`${styles.checkbox} shrink-0 cursor-pointer disabled:cursor-not-allowed`}
                        />
                        <MediaThumbnail path={item.path} category={item.probe.category} size="sm" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                        <span
                          className={`truncate select-none ${
                            item.included ? "" : "text-slate-400 dark:text-zinc-500"
                          }`}
                          title={`${item.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}
                        >
                          {getBasename(item.path)}
                        </span>
                        {dimensions && (
                          <span className="shrink-0 text-[10px] text-slate-500 dark:text-zinc-400">
                            {dimensions.width}×{dimensions.height}
                          </span>
                        )}
                      </div>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {isAlreadyOptimizedImageFormat(item) && !resizing && item.included && onChangeConfig && (
                          <HoverTooltip
                            content={imagePreservationHint(item, tr)}
                          >
                            <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[10px] font-semibold cursor-pointer select-none">
                              <input
                                type="checkbox"
                                disabled={disabled}
                                checked={
                                  config.fileOverrides?.[item.path]?.image?.keepOptimizedFormats ??
                                  config.image.keepOptimizedFormats ??
                                  true
                                }
                                onChange={(e) => {
                                  const nextMap = { ...(config.fileOverrides ?? {}) };
                                  const curOv = nextMap[item.path] ?? {};
                                  nextMap[item.path] = {
                                    ...curOv,
                                    image: {
                                      ...config.image,
                                      ...(curOv.image ?? {}),
                                      enabled: true,
                                      keepOptimizedFormats: e.target.checked,
                                    },
                                  };
                                  onChangeConfig({ ...config, fileOverrides: nextMap });
                                }}
                                className="accent-amber-500"
                              />
                              <span>{imagePreservationLabel(item, tr)}</span>
                            </label>
                          </HoverTooltip>
                        )}
                        {config.fileOverrides?.[item.path] && item.included && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            {tr("Personalizado", "Custom")}
                          </span>
                        )}
                        {itemAction === "metadata" ? (
                          <span className={styles.rowBadge}>{tr("Só metadados", "Metadata only")}</span>
                        ) : itemAction === "convert" ? (
                          <span className={styles.rowBadge} title={item.probe.avif_density === "recompress" ? imagePreservationHint(item, tr) : undefined}>
                            {resizing ? tr("Redimensionar", "Resize") : tr("Comprimir", "Compress")}
                          </span>
                        ) : (
                          <>
                          {keepsEfficientMedia(item, config) && <span className={styles.rowBadge}>{tr("Já eficiente", "Already efficient")}</span>}
                          <OriginalActionSelect
                            item={item}
                            fallback={config.originalAction}
                            onChange={onOriginalAction}
                            disabled={disabled}
                          />
                          </>
                        )}
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                          {formatBytes(item.probe.size_bytes)}
                        </span>
                      </span>
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </CollapsibleSection>
    </div>
  );
}

export function MediaTab({
  files,
  systemThreads,
  gpuEncoders,
  config,
  onChange,
  dirtySections,
  onResetSection,
  hideGpuTip,
  onDismissGpuTip,
  hideGifTip = false,
  onDismissGifTip,
  onOriginalAction,
  onToggleFileIncluded,
  requireCleanMetadata = false,
  onChangeRequireCleanMetadata,
  estimate,
  estimating,
  estimatingScope = null,
  samplingEstimate = false,
  sampleProgress = null,
  onRunSampleEstimate,
  onCancelSampleEstimate,
  onSampleSingleItem,
  samplingItemPaths,
  disabled = false,
  onGoToStatus,
}: MediaTabProps) {
  const { tr } = useI18n();
  const limitCpu = config.cpuThreads != null;
  const cpuThreads = clampAdvancedThreads(config.cpuThreads, systemThreads);
  const [showImages, setShowImages] = useState(false);
  const [showVideos, setShowVideos] = useState(false);
  const [showAudios, setShowAudios] = useState(false);
  const [dismissedImageWarnings, setDismissedImageWarnings] = useState<string[]>([]);
  const [editingMetaTarget, setEditingMetaTarget] = useState<"image" | "video" | "audio" | null>(
    null,
  );
  const [vbrDraft, setVbrDraft] = useState<string | null>(null);
  const [showPerFileModal, setShowPerFileModal] = useState(false);
  const [perFileInitialGroup, setPerFileInitialGroup] = useState<"resolution" | "fps" | null>(null);
  const [localHideGifTip, setLocalHideGifTip] = useState(false);
  const effectiveHideGifTip = hideGifTip || localHideGifTip;
  const isCatEstimating = (cat: Category) =>
    Boolean(estimating && (!estimatingScope || estimatingScope === "all" || estimatingScope === cat));

  const images = files.filter((f) => f.probe.category === "Image");
  const videos = files.filter((f) => f.probe.category === "Video");
  const audios = files.filter((f) => f.probe.category === "Audio");

  const imgBytes = images.reduce((a, f) => a + f.probe.size_bytes, 0);
  const vidBytes = videos.reduce((a, f) => a + f.probe.size_bytes, 0);
  const audBytes = audios.reduce((a, f) => a + f.probe.size_bytes, 0);

  const codecFamily = config.video.codecFamily;
  const matchingGpus = matchingGpuEncoders(gpuEncoders, codecFamily);
  const av1Gpus = matchingGpuEncoders(gpuEncoders, "av1");
  const hevcGpus = matchingGpuEncoders(gpuEncoders, "hevc");
  const hasAv1Gpu = av1Gpus.length > 0;
  const hasHevcGpu = hevcGpus.length > 0;
  const gpuAvailableForCodec = matchingGpus.length > 0;
  const activeGpuEncoder =
    config.video.selectedGpuEncoder && matchingGpus.includes(config.video.selectedGpuEncoder)
      ? config.video.selectedGpuEncoder
      : matchingGpus[0] ?? null;

  const isUsingGpu = codecFamily !== "vp9" && config.video.preferGpu && gpuAvailableForCodec;

  const imageCodec: ImageCodecChoice = config.image.codec ?? (config.image.useLegacyWebp ? "webp" : "avif");
  const audioCodec: AudioCodecChoice =
    config.audio.codec ?? (config.audio.useLegacyMp3 ? "mp3" : "opus");

  const maxDetectedVideoFps = videos.reduce((max, item) => {
    const vStream = item.probe.streams.find(
      (s) => s.codec_type.toLowerCase() === "video" && !s.attached_pic,
    );
    const fps = vStream?.fps ?? 0;
    return fps > max ? fps : max;
  }, 0);
  const fpsOptions: number[] =
    maxDetectedVideoFps > 0
      ? FPS_CANDIDATES.filter((fps) => maxDetectedVideoFps > fps + 0.5)
      : [...FPS_CANDIDATES];
  const activeMaxFps =
    config.video.maxFps != null &&
    (maxDetectedVideoFps <= 0 || config.video.maxFps < maxDetectedVideoFps - 0.5)
      ? config.video.maxFps
      : null;

  const outputSizeHint = config.allowLarger
    ? tr("A saída convertida será usada mesmo se ficar maior.", "The converted file will be used even if larger.")
    : tr("Se a conversão não reduzir o tamanho, o original será mantido.", "If conversion does not reduce the size, the original is kept.");
  const lowImageCompressionWarning = tr(
    "Capacidade de compressão mais baixa:\nPNG (sem perdas) e JPEG (legado) reduzem muito menos o tamanho final do que AVIF e WebP.",
    "Lower compression capability:\nPNG (lossless) and JPEG (legacy) achieve much smaller size reductions than AVIF and WebP.",
  ) + " " + outputSizeHint;

  const mp4ContainerWarning = tr(
    "Forçar saída única em .mp4 pode excluir dados importantes do vídeo original incompatíveis com MP4 (legendas em imagem PGS/VobSub, anexos, fontes ou faixas extras).",
    "Forcing .mp4 output may strip important data from the original video that MP4 does not support (bitmap subtitles, attachments, fonts, or extra tracks).",
  );

  const webmBlockedReason =
    codecFamily === "hevc"
      ? tr(
          "Incompatível com H.265/HEVC.\nSelecione AV1 ou VP9 em Formato de Vídeo para habilitar .webm.",
          "Incompatible with H.265/HEVC.\nSelect AV1 or VP9 in Video Format to enable .webm.",
        )
      : undefined;

  const effectiveVideoContainer: VideoOutputContainer =
    codecFamily === "hevc" && config.video.outputContainer === "webm"
      ? "auto"
      : (config.video.outputContainer ?? "auto");

  const videoAudioCodec: VideoAudioCodecChoice =
    effectiveVideoContainer === "webm" &&
    config.video.audioCodec &&
    config.video.audioCodec !== "auto"
      ? "opus"
      : (config.video.audioCodec ?? "auto");

  const nonOpusWebmBlocked =
    effectiveVideoContainer === "webm"
      ? tr(
          "Contêiner .webm suporta apenas áudio Opus.",
          ".webm container only supports Opus audio.",
        )
      : undefined;

  const videoAudioOptions: FormatOption<VideoAudioCodecChoice>[] = [
    {
      value: "auto",
      label: tr("Automático", "Automatic"),
      description: tr(
        "Em AV1 usa Opus 96 kbps; demais formatos seguem o contêiner",
        "AV1 uses Opus 96 kbps; other formats follow container defaults",
      ),
      badge: tr("Padrão", "Default"),
      badgeTone: "accent",
    },
    {
      value: "opus",
      label: "Opus",
      description: tr(
        "Alta eficiência em bitrates menores (.mp4 / .mkv / .webm)",
        "High efficiency at lower bitrates (.mp4 / .mkv / .webm)",
      ),
      badge: tr("Eficiência", "Efficient"),
      badgeTone: "neutral",
    },
    ...(!PUBLIC_EDITION ? [{
      value: "aac" as const,
      label: "AAC",
      description: tr(
        "Ampla compatibilidade em players e dispositivos (.mp4 / .mkv)",
        "Wide compatibility on players and devices (.mp4 / .mkv)",
      ),
      disabled: Boolean(nonOpusWebmBlocked),
      disabledReason: nonOpusWebmBlocked,
    }] : []),
    {
      value: "mp3",
      label: "MP3",
      description: tr(
        "Compatibilidade clássica até estéreo (.mp4 / .mkv)",
        "Classic compatibility up to stereo (.mp4 / .mkv)",
      ),
      disabled: Boolean(nonOpusWebmBlocked),
      disabledReason: nonOpusWebmBlocked,
    },
    {
      value: "copy",
      label: tr("Manter original (copiar)", "Keep original (copy)"),
      description: tr(
        "Copia o áudio sem recodificar quando compatível com o contêiner",
        "Copies original audio without re-encoding when compatible",
      ),
      disabled: Boolean(nonOpusWebmBlocked),
      disabledReason: nonOpusWebmBlocked,
    },
  ];

  const videoAudioBitrateOptions =
    videoAudioCodec === "aac" || videoAudioCodec === "mp3"
      ? [64, 96, 128, 160, 192, 256, 320]
      : [64, 96, 128, 160, 192];

  const videoContainerOptions: FormatOption<VideoOutputContainer>[] = [
    {
      value: "auto",
      label: tr("Original (Automático)", "Original (Auto)"),
      description: tr(
        "Mantém .mp4 ou .mkv conforme o original (legendas em imagem usam .mkv)",
        "Keeps .mp4 or .mkv based on source (bitmap subs use .mkv)",
      ),
      badge: tr("Padrão", "Default"),
      badgeTone: "accent",
    },
    {
      value: "mp4",
      label: ".mp4",
      description: tr(
        "Compatibilidade universal com TVs, celulares e editores",
        "Universal compatibility with TVs, phones & editors",
      ),
      badge: tr("Aviso", "Caution"),
      badgeTone: "warning",
      warningTooltip: mp4ContainerWarning,
    },
    {
      value: "mkv",
      label: ".mkv (Matroska)",
      description: tr(
        "Preserva todas as faixas, fontes, anexos e legendas originais",
        "Preserves all original tracks, fonts, attachments & subtitles",
      ),
      badge: tr("Completo", "Complete"),
      badgeTone: "neutral",
    },
    {
      value: "webm",
      label: ".webm",
      description: tr(
        "Contêiner aberto para Web (AV1 ou VP9 + áudio Opus)",
        "Open Web container (AV1 or VP9 + Opus audio)",
      ),
      badge: "Web",
      badgeTone: "neutral",
      disabled: Boolean(webmBlockedReason),
      disabledReason: webmBlockedReason,
    },
  ];

  const imageFormatOptions: FormatOption<ImageCodecChoice>[] = [
    {
      value: "avif",
      label: "AVIF",
      description: tr(
        "Alta eficiência · Menor tamanho com ótima nitidez",
        "High efficiency · Smallest files with high sharpness",
      ),
      badge: tr("Padrão", "Default"),
      badgeTone: "accent",
    },
    {
      value: "webp",
      label: "WebP",
      description: tr(
        "Dispositivos e navegadores antigos · Rápido",
        "Older devices & browsers · Fast",
      ),
      badge: tr("Compatibilidade", "Compatibility"),
      badgeTone: "neutral",
    },
          {
            value: "jpeg" as const,
            label: "JPEG (.jpg)",
            description: tr(
              "Formato clássico · Capacidade de compressão mais baixa",
              "Classic format · Lower compression capability",
            ),
            badge: tr("Legado", "Legacy"),
            badgeTone: "warning" as const,
            warningTooltip: lowImageCompressionWarning,
          },
          {
            value: "png" as const,
            label: "PNG (.png)",
            description: tr(
              "Sem perdas · Redução de tamanho muito inferior",
              "Lossless · Much lower size reduction",
            ),
            badge: tr("Sem perdas", "Lossless"),
            badgeTone: "warning" as const,
            warningTooltip: lowImageCompressionWarning,
          },

  ];

  const videoFormatOptions: FormatOption<VideoCodecFamily>[] = [
    {
      value: "av1",
      label: "AV1",
      description:
        hasAv1Gpu
          ? tr(
              "Alta eficiência · Menores arquivos · Aceleração por GPU disponível",
              "High efficiency · Smallest files · GPU acceleration available",
            )
          : tr(
              "Alta eficiência · Menores arquivos (~10–30% menor)",
              "High efficiency · Smallest files (~10–30% smaller)",
            ),
      badge: hasAv1Gpu ? tr("GPU · Padrão", "GPU · Default") : tr("Padrão", "Default"),
      badgeTone: "accent",
    },
    ...(!PUBLIC_EDITION ? [{
      value: "hevc" as const,
      label: "H.265 / HEVC",
      description: tr(
        "Alta compatibilidade · Ideal para aceleração em GPU",
        "Wide compatibility · Ideal for GPU acceleration",
      ),
      badge: "GPU",
      badgeTone: "accent" as const,
    }] : []),
    {
      value: "vp9",
      label: "VP9",
      description: tr(
        "Reprodutores antigos e ampla compatibilidade web",
        "Older players & broad web compatibility",
      ),
      badge: tr("Compatibilidade", "Compatibility"),
      badgeTone: "neutral",
    },
  ];

  const audioFormatOptions: FormatOption<AudioCodecChoice>[] = [
    {
      value: "opus",
      label: "Opus",
      description: tr(
        "Alta eficiência · Excelente qualidade em bitrates baixos",
        "High efficiency · Excellent quality at low bitrates",
      ),
      badge: tr("Padrão", "Default"),
      badgeTone: "accent",
    },
    {
      value: "mp3",
      label: "MP3",
      description: tr(
        "Rádios automotivos e aparelhos mais antigos",
        "Car stereos & older hardware players",
      ),
      badge: tr("Compatibilidade", "Compatibility"),
      badgeTone: "neutral",
    },
  ];

  const imageFormatDisplayName =
    imageCodec === "avif"
      ? "AVIF"
      : imageCodec === "webp"
        ? "WebP"
        : imageCodec === "jpeg"
          ? "JPEG"
          : "PNG";

  const imageScaleMode = config.image.scaleMode ?? "Original";
  const pixelCeiling = imagePixelCeiling(imageScaleMode);
  const largePhotos = images.filter((item) => {
    if (!item.included) return false;
    const scale = config.fileOverrides?.[item.path]?.image?.scaleMode ?? imageScaleMode;
    return pixelCeiling === null
      ? imageExceedsPixelCeiling(item, DEFAULT_IMAGE_PIXEL_CEILING)
      : mediaAction(item, config) === "convert" && imageExceedsPixelCeiling(item, imagePixelCeiling(scale));
  }).length;
  const imageScaleKind =
    pixelCeiling !== null
      ? "pixels"
      : imageScaleMode === "Original"
      ? "original"
      : imageScaleMode === "StepDown"
        ? "stepdown"
        : "max";
  const imageMaxScaleClass: ScaleClass =
    typeof imageScaleMode === "object" && "MaxClass" in imageScaleMode
      ? imageScaleMode.MaxClass
      : "P1080";

  const scaleKind =
    config.video.scaleMode === "Original"
      ? "original"
      : config.video.scaleMode === "StepDown"
        ? "stepdown"
        : "max";
  const maxScaleClass: ScaleClass =
    typeof config.video.scaleMode === "object" && "MaxClass" in config.video.scaleMode
      ? config.video.scaleMode.MaxClass
      : "P1080";

  const effectiveVideoLongSide = useMemo(
    () =>
      batchRepresentativeVideoLongSide(
        files,
        config.video.scaleMode,
        Boolean(config.allowUpscale),
      ),
    [files, config.video.scaleMode, config.allowUpscale],
  );
  const videoCrfZones = getVideoCrfSliderZones(
    codecFamily,
    isUsingGpu,
    effectiveVideoLongSide,
  );
  const rfMin = videoCrfZones.rfMin;
  const rfMax = videoCrfZones.rfMax;
  const clampedCrf = Math.min(rfMax, Math.max(rfMin, config.video.crfValue));
  const rfSliderValue = rfMin + rfMax - clampedCrf; // Moving right increases quality (lowers CRF)

  function switchCodecFamily(nextFamily: VideoCodecFamily) {
    if (disabled) return;
    const nextGpus = matchingGpuEncoders(gpuEncoders, nextFamily);
    const nextUsingGpu = nextFamily !== "vp9" && nextGpus.length > 0;
    const nextContainer =
      nextFamily === "hevc" && config.video.outputContainer === "webm"
        ? "auto"
        : config.video.outputContainer;
    onChange({
      ...config,
      video: {
        ...config.video,
        codecFamily: nextFamily,
        preferGpu: nextUsingGpu,
        selectedGpuEncoder: nextGpus[0] ?? null,
        crfValue: defaultCrf(nextFamily, nextUsingGpu, effectiveVideoLongSide),
        outputContainer: nextContainer,
      },
    });
  }

  const avifLosslessActive =
    imageCodec === "avif" &&
    (Boolean(config.image.avifLossless) || (config.image.quality ?? 0) >= 100);
  const imageZones = getImageSliderZones(imageCodec);
  const imageQualityMin = imageZones.min;
  const imageQualityMax = imageZones.max;
  const clampedImageQuality = avifLosslessActive
    ? 100
    : Math.min(
        imageQualityMax,
        Math.max(imageQualityMin, config.image.quality ?? defaultImageQualityForCodec(imageCodec)),
      );
  const audioZones = getAudioSliderZones(audioCodec);
  const clampedAudioBitrate = Math.min(
    audioZones.max,
    Math.max(audioZones.min, config.audio.bitrateKbps ?? audioZones.idealValue),
  );

  const imageZeroGain = computeCategoryEstimateStats(estimate, "Image").zeroGain;
  const videoZeroGain = computeCategoryEstimateStats(estimate, "Video").zeroGain;
  const audioZeroGain = computeCategoryEstimateStats(estimate, "Audio").zeroGain;
  const customOverrideCount = Object.keys(config.fileOverrides ?? {}).length;
  function renderMediaOperation(section: "image" | "video" | "audio", accent: "sky" | "violet" | "yellow") {
    const options = config[section];
    const current = options.enabled ? "compress" : "original";
    const formats = section === "image" ? "JPEG, PNG, WebP"
      : section === "video" ? "MP4, MOV, MKV, WebM" : "MP3, M4A, FLAC, OGG, Opus";
    return (
      <>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 p-1 text-xs">
          {([
            ["compress", tr("Comprimir", "Compress")],
            ["original", tr("Manter original", "Keep original")],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              disabled={disabled}
              aria-pressed={current === mode}
              onClick={() => onChange((current) => ({
                ...current,
                [section]: { ...current[section], enabled: mode === "compress" },
              }))}
              className={`rounded-lg px-1 py-1.5 font-medium cursor-pointer disabled:cursor-not-allowed transition-colors ${
                current === mode
                  ? "bg-paper dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {current === "original" && (
          <div className="space-y-2 rounded-xl border border-slate-200 p-2.5 text-xs dark:border-zinc-800">
            <MetadataControlRow
              stripMetadata={options.stripMetadata}
              onToggleStrip={(stripMetadata) => onChange((current) => ({
                ...current,
                [section]: { ...current[section], stripMetadata },
              }))}
              showEdit
              overrideCount={countMetadataOverrides(options.metadataOverrides)}
              onOpenEdit={() => setEditingMetaTarget(section)}
              tooltipText={section === "image"
                ? tr("Remove metadados de texto, EXIF e XMP. Preserva a orientação e o perfil de cor.",
                    "Removes text, EXIF, and XMP metadata. Keeps orientation and the color profile.")
                : tr("Remove tags do contêiner e das faixas e exclui os capítulos. As faixas são copiadas.",
                    "Removes container and track tags and drops chapters. Tracks are copied.")}
              disabled={disabled}
              accent={accent}
            />
            <p className="text-slate-500 dark:text-zinc-400">
              {tr(`Aplica aos arquivos marcados desta categoria, sem recodificar. Formatos: ${formats}.`,
                  `Applies to selected files in this category without re-encoding. Formats: ${formats}.`)}
            </p>
          </div>
        )}
      </>
    );
  }

  const hasMetadataRemoval = [config.image, config.video, config.audio].some((options) => options.stripMetadata) ||
    Object.values(config.fileOverrides ?? {}).some(({ image, video, audio }) =>
      Boolean(image?.stripMetadata || video?.stripMetadata || audio?.stripMetadata));

  const videoHomogeneity = useMemo(
    () => analyzeVideoBatchHomogeneity(files, config.video, Boolean(config.allowUpscale)),
    [files, config.video, config.allowUpscale],
  );

  const avgVideoBitrateKbps = (() => {
    const bitrates = videos
      .filter((v) => v.included)
      .map((v) => originalBitrate(v)?.kbps ?? 0)
      .filter((k) => k > 0);
    if (bitrates.length === 0) return null;
    const avg = bitrates.reduce((a, b) => a + b, 0) / bitrates.length;
    return avg > VBR_MIN && avg < VBR_MAX ? Math.round(avg) : null;
  })();

  const suggestedVbr =
    !videoHomogeneity.isHomogeneous || !videos.some((v) => v.included)
      ? undefined
      : computeSuggestedVideoVbrKbps(
          videoHomogeneity.outputLongSide,
          videoHomogeneity.outputFps,
          codecFamily,
          avgVideoBitrateKbps,
        );

  const adaptiveEffort = Math.min(90, Math.max(10, Math.round(config.video.adaptiveEffort ?? 50)));

  const vbrValue = config.video.vbrKbps;
  const vbrInputValue = vbrDraft?.trim() ? Number(vbrDraft) : vbrValue;
  const currentVbr = Number.isFinite(vbrInputValue)
    ? Math.min(VBR_MAX, Math.max(VBR_MIN, Math.round(vbrInputValue)))
    : vbrValue;

  function setVbrValue(value: number) {
    setVbrDraft(null);
    const next = Math.min(VBR_MAX, Math.max(VBR_MIN, value));
    if (next !== vbrValue) {
      onChange({ ...config, video: { ...config.video, vbrKbps: next } });
    }
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5">
      {disabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <span className="font-medium">
            {tr(
              "Processamento em andamento — configurações de mídia estão bloqueadas até concluir ou cancelar.",
              "Processing in progress — media settings are locked until it completes or is cancelled.",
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

      {/* Header & Mode Indicator */}
      <div className="min-h-9 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
            {tr("Otimização Inteligente de Mídia", "Smart Media Optimization")}
          </h2>
          <ModeBadge mode={config.mode} />
          <HoverTooltip
            content={tr(
              "Ajuste formato, aceleração por GPU e nível de compressão para suas imagens, vídeos e áudios.",
              "Adjust format, GPU acceleration, and compression level for your images, videos, and audio.",
            )}
          >
            <Info className="w-4 h-4 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-help" />
          </HoverTooltip>
        </div>

        {images.length + videos.length + audios.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setShowPerFileModal(true)}
            className="advanced-appear inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{tr("Editar por arquivo", "Edit per file")}</span>
            {customOverrideCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                {customOverrideCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* 3 Conditional Cards */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-3 gap-4 items-start ${
          disabled ? "opacity-75" : ""
        }`}
      >
        {/* IMAGE CARD */}
        <section
          className={`rounded-2xl border border-t-4 border-t-sky-500 p-4 space-y-3 transition-opacity ${
            images.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">
                {tr("Imagem", "Image")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {images.length}{" "}
                {images.length === 1
                  ? tr("arquivo", "file")
                  : tr("arquivos", "files")}{" "}
                · {formatBytes(imgBytes)}
              </p>
              <CategoryEstimateSummary
                category="Image"
                items={images}
                estimate={estimate}
                estimating={isCatEstimating("Image")}
                accent="sky"
              />
            </div>
            <div className="ml-auto self-start w-7 shrink-0">
              {dirtySections.includes("image") && <ResetButton disabled={disabled} onClick={() => onResetSection("image")} />}
            </div>
          </div>

          {!effectiveHideGifTip &&
            config.image.enabled &&
            imageCodec === "avif" &&
            (config.mode === "basic" || !avifLosslessActive) &&
            images.some((item) => item.included && item.path.toLowerCase().endsWith(".gif")) && (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <p className="leading-snug">
                  {tr(
                    "GIFs convertidos em AVIF animado podem perder a animação em apps incompatíveis. Para preservar a compatibilidade, mantenha o GIF original.",
                    "GIFs converted to animated AVIF may lose animation in apps that lack support. Keep the original GIF for compatibility.",
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLocalHideGifTip(true);
                    onDismissGifTip?.();
                  }}
                  aria-label={tr("Fechar aviso", "Dismiss notice")}
                  title={tr("Fechar aviso", "Dismiss notice")}
                  className="p-0.5 rounded-md hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

          <DetectedMediaPanel
            items={images}
            open={showImages}
            onToggleOpen={() => setShowImages((v) => !v)}
            onOriginalAction={onOriginalAction}
            onToggleFileIncluded={onToggleFileIncluded}
            onChangeConfig={onChange}
            config={config}
            disabled={disabled}
            accent="sky"
          />

          {renderMediaOperation("image", "sky")}

          <CollapsibleSection open={config.image.enabled && images.length > 0} allowOverflow>
            <div className="space-y-3 text-xs pt-0.5">
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-sky-500 pl-2">
                  {tr("Formato de Imagem", "Image Format")}
                  <HoverTooltip
                    content={tr(
                      "AVIF e WebP priorizam compressão. JPEG favorece compatibilidade e PNG preserva os pixels. GIF animado pode ser convertido em AVIF com perdas.",
                      "AVIF and WebP prioritize compression. JPEG favors compatibility and PNG preserves pixels. Animated GIF can be converted to lossy AVIF.",
                    )}
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <FormatDropdownSelect
                  value={imageCodec}
                  options={imageFormatOptions}
                  disabled={disabled}
                  accent="sky"
                  onChange={(nextCodec) =>
                    onChange({
                      ...config,
                      image: {
                        ...config.image,
                        codec: nextCodec,
                        quality: defaultImageQualityForCodec(nextCodec),
                        avifLossless: nextCodec === "avif" ? config.image.avifLossless : false,
                        useLegacyWebp: nextCodec === "webp",
                      },
                    })
                  }
                />
                {(imageCodec === "jpeg" || imageCodec === "png") && !dismissedImageWarnings.includes(imageCodec) && (
                  <div className="flex items-center gap-2">
                  <HoverTooltip content={lowImageCompressionWarning} className="flex-1">
                    <div className="w-full flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300 cursor-help">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="font-medium leading-snug">
                        {tr(
                          "Capacidade de compressão mais baixa (passe o mouse para detalhes)",
                          "Lower compression capability (hover for details)",
                        )}
                      </span>
                    </div>
                  </HoverTooltip>
                  <button type="button" aria-label={tr("Fechar aviso", "Dismiss warning")}
                    onClick={() => setDismissedImageWarnings((previous) => [...previous, imageCodec])}
                    className="shrink-0 rounded p-1.5 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300">
                    <X className="size-4" aria-hidden="true" />
                  </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-sky-500 pl-2">
                  {imageCodec === "png" ? tr("Compactação (PNG)", "Compression (PNG)") : tr(
                    `Qualidade (${imageFormatDisplayName})`,
                    `Quality (${imageFormatDisplayName})`,
                  )}
                  <HoverTooltip
                    content={
                      imageCodec === "png"
                        ? tr(
                            "PNG sem perdas (Zlib 1 a 9):\nNível 6: rápido\nNível 8: equilibrado\nNível 9: maior compactação preservando 100% dos pixels",
                            "Lossless PNG (Zlib 1 to 9):\nLevel 6: faster\nLevel 8: balanced\nLevel 9: higher compression keeping 100% of pixels",
                          )
                        : imageCodec === "jpeg"
                          ? tr(
                              "JPEG legado:\nBaixa: Q ~75 (compacto)\nMédia: Q ~85 (recomendado)\nAlta: Q ~92 (alta qualidade)",
                              "Legacy JPEG:\nLow: Q ~75 (compact)\nMedium: Q ~85 (recommended)\nHigh: Q ~92 (high quality)",
                            )
                          : imageCodec === "webp"
                            ? tr(
                                "WebP:\nBaixa: Q 74 (compacto)\nMédia: Q 82 (recomendado)\nAlta: Q 90 (alta qualidade)",
                                "WebP:\nLow: Q 74 (compact)\nMedium: Q 82 (recommended)\nHigh: Q 90 (high quality)",
                              )
                            : tr(
                                "AVIF:\nBaixa: Q 68 (compacto)\nMédia: Q 78 (recomendado)\nAlta: Q 86 (alta qualidade)",
                                "AVIF:\nLow: Q 68 (compact)\nMedium: Q 78 (recommended)\nHigh: Q 86 (high quality)",
                              )
                    }
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>

                {imageCodec === "png" && (
                  <PngColorControls bits={config.image.pngColorBits} disabled={disabled}
                    onChange={(pngColorBits) => onChange({ ...config, image: { ...config.image, pngColorBits } })} />
                )}

                {config.mode === "basic" ? (
                  <QualityPresets category="image" codec={imageCodec} value={config.image.tier} disabled={disabled}
                    onChange={(tier) => onChange({ ...config, image: { ...config.image, tier } })} />
                ) : (
                  <div className="advanced-appear space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex justify-between items-center gap-2">
                        <span className="text-slate-600 dark:text-zinc-300">
                          {imageCodec === "png"
                            ? tr("Nível de compressão", "Compression level")
                            : tr("Nível de qualidade", "Quality level")}
                        </span>
                        <span
                          className={`font-semibold ${
                            avifLosslessActive
                              ? "text-amber-600 dark:text-amber-300"
                              : "text-sky-700 dark:text-sky-300"
                          }`}
                        >
                          {avifLosslessActive
                            ? tr("100 · Lossless (sem perdas)", "100 · Lossless")
                            : imageCodec === "png"
                              ? tr(`Nível ${clampedImageQuality}`, `Level ${clampedImageQuality}`)
                              : `Q ${clampedImageQuality}`}
                        </span>
                      </div>
                      <ZoneRangeSlider
                        min={imageQualityMin}
                        max={imageQualityMax}
                        step={imageZones.step}
                        value={clampedImageQuality}
                        defaultValue={imageZones.idealValue}
                        disabled={disabled}
                        accent="sky"
                        idealValue={imageZones.idealValue}
                        idealRange={imageZones.idealRange}
                        dangerLowEnd={imageZones.dangerLowEnd}
                        dangerHighStart={imageZones.dangerHighStart}
                        forceRed={imageZeroGain}
                        leftLabel={
                          imageCodec === "png"
                            ? `1 (${tr("Mais rápido", "Faster")})`
                            : `${imageQualityMin} (${tr("Menor qualidade", "Lower quality")})`
                        }
                        idealLabel={
                          imageCodec === "png"
                            ? tr(
                                `Nível ${imageZones.idealValue} (Ideal)`,
                                `Level ${imageZones.idealValue} (Ideal)`,
                              )
                            : `Q ${imageZones.idealValue} (Ideal)`
                        }
                        rightLabel={
                          imageCodec === "png"
                            ? `9 (${tr("Maior compactação", "Best compression")})`
                            : imageCodec === "avif"
                              ? tr("100 · Lossless", "100 · Lossless")
                              : `${imageQualityMax} (${tr("Maior qualidade", "Higher quality")})`
                        }
                        onChange={(val) =>
                          onChange({
                            ...config,
                            image: {
                              ...config.image,
                              quality: val,
                              avifLossless: imageCodec === "avif" ? val >= 100 : false,
                            },
                          })
                        }
                      />
                    </div>

                    {avifLosslessActive && (
                      <HoverTooltip
                        className="w-full"
                        content={
                          tr(
                            "Comprime a imagem matematicamente sem nenhuma perda de pixels (fidelidade 100% idêntica ao original, inclusive em GIFs animados). Nota: arquivos sem perdas reduzem bem menos o tamanho e fotos JPG podem ficar maiores que o original.",
                            "Compresses the image mathematically with zero pixel loss (100% identical to original, including animated GIFs). Note: lossless files achieve much smaller reductions and JPG photos may become larger than the original.",
                          ) +
                          " " +
                          outputSizeHint
                        }
                      >
                        <div className="w-full flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300 cursor-help">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="font-medium leading-snug">
                            {tr(
                              "AVIF Lossless ativo (100% sem perdas · passe o mouse para detalhes)",
                              "AVIF Lossless active (100% lossless · hover for details)",
                            )}
                          </span>
                        </div>
                      </HoverTooltip>
                    )}
                  </div>
                )}
              </div>

              {/* Image Resolution Scale */}
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-sky-500 pl-2">
                  {tr("Escala de Resolução", "Resolution Scaling")}
                  <HoverTooltip
                    content={tr(
                      "O teto em pixels reduz só as imagens acima do limite, mesmo com a ampliação habilitada. Se a saída ficar maior em disco, a proteção contra aumento mantém o original.",
                      "The pixel ceiling only downscales images above the limit, even when upscaling is enabled. If the output takes up more space, the size guard keeps the original.",
                    )}
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <select
                  aria-label={tr("Escala de resolução da imagem", "Image resolution scale")}
                  disabled={disabled}
                  value={imageScaleKind}
                  onChange={(e) => {
                    const v = e.target.value;
                    const nextScaleMode =
                      v === "pixels"
                        ? { MaxPixels: DEFAULT_IMAGE_PIXEL_CEILING }
                        : v === "original"
                        ? "Original"
                        : v === "stepdown"
                          ? "StepDown"
                          : { MaxClass: imageMaxScaleClass };
                    onChange({
                      ...config,
                      image: {
                        ...config.image,
                        scaleMode: nextScaleMode,
                      },
                    });
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 disabled:cursor-not-allowed"
                >
                  <option value="original">
                    {tr("Manter resolução original (Padrão)", "Keep original resolution (Default)")}
                  </option>
                  <option value="max">
                    {config.allowUpscale
                      ? tr("Fixar resolução (permite upscale)", "Fix resolution (allows upscale)")
                      : tr("Fixar resolução máxima", "Cap maximum resolution")}
                  </option>
                  <option value="stepdown">
                    {tr("Reduzir 1 degrau automaticamente", "Step down 1 tier automatically")}
                  </option>
                  <option value="pixels">
                    {tr("Limitar lado maior em pixels", "Limit longest side in pixels")}
                  </option>
                </select>

                {pixelCeiling !== null && (
                  <ImagePixelCeilingInput value={pixelCeiling} disabled={disabled}
                    onChange={(pixels) => onChange({
                      ...config, image: { ...config.image, scaleMode: { MaxPixels: pixels } },
                    })} />
                )}
                {(largePhotos > 0 || pixelCeiling !== null) && (
                  <p className="text-[11px] text-slate-600 dark:text-zinc-300" role="status">
                    {pixelCeiling === null
                      ? largePhotos === 1
                        ? tr("Uma imagem tem lado maior acima de 4.000 px.", "One image has a longest side above 4,000 px.")
                        : tr(`${largePhotos} imagens com lado maior acima de 4.000 px.`, `${largePhotos} images with a longest side above 4,000 px.`)
                      : largePhotos === 1
                        ? tr("Uma imagem será redimensionada, mantendo a proporção.", "One image will be resized proportionally.")
                        : tr(`${largePhotos} imagens acima do teto entre as selecionadas para conversão.`, `${largePhotos} images selected for conversion exceed the ceiling.`)}
                  </p>
                )}

                {imageScaleKind === "max" && (
                  <select
                    disabled={disabled}
                    value={imageMaxScaleClass}
                    onChange={(e) => {
                      const nextScaleMode = { MaxClass: e.target.value as ScaleClass };
                      onChange({
                        ...config,
                        image: {
                          ...config.image,
                          scaleMode: nextScaleMode,
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 disabled:cursor-not-allowed"
                  >
                    {SCALE_CLASSES.map((sc) => (
                      <option key={sc.value} value={sc.value}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-2.5 space-y-2">
                <MetadataControlRow
                  stripMetadata={config.image.stripMetadata}
                  onToggleStrip={(checked) =>
                    onChange({
                      ...config,
                      image: { ...config.image, stripMetadata: checked },
                    })
                  }
                  showEdit={config.mode === "advanced"}
                  overrideCount={countMetadataOverrides(config.image.metadataOverrides)}
                  onOpenEdit={() => setEditingMetaTarget("image")}
                  tooltipText={tr(
                    "Remove metadados EXIF e GPS das imagens convertidas.",
                    "Removes EXIF and GPS metadata from converted images.",
                  )}
                  disabled={disabled}
                  accent="sky"
                />
              </div>
            </div>
          </CollapsibleSection>
        </section>

        {/* VIDEO CARD */}
        <section
          className={`rounded-2xl border border-t-4 border-t-violet-500 p-4 space-y-3 transition-opacity ${
            videos.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">
                {tr("Vídeo", "Video")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {videos.length}{" "}
                {videos.length === 1
                  ? tr("arquivo", "file")
                  : tr("arquivos", "files")}{" "}
                · {formatBytes(vidBytes)}
              </p>
              <CategoryEstimateSummary
                category="Video"
                items={videos}
                estimate={estimate}
                estimating={isCatEstimating("Video")}
                accent="violet"
              />
            </div>
            <div className="ml-auto self-start w-7 shrink-0">
              {dirtySections.includes("video") && <ResetButton disabled={disabled} onClick={() => onResetSection("video")} />}
            </div>
          </div>

          <DetectedMediaPanel
            items={videos}
            open={showVideos}
            onToggleOpen={() => setShowVideos((v) => !v)}
            onOriginalAction={onOriginalAction}
            onToggleFileIncluded={onToggleFileIncluded}
            config={config}
            disabled={disabled}
            accent="violet"
          />

          {renderMediaOperation("video", "violet")}

          <CollapsibleSection open={config.video.enabled && videos.length > 0} allowOverflow>
            <div className="space-y-3 text-xs pt-0.5">
              {/* Video Codec Selector */}
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2.5">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  {tr("Formato de Vídeo", "Video Format")}
                  <HoverTooltip
                    content={tr(
                      "Os contêineres originais (MP4, MKV, etc.) são mantidos por padrão — esta seleção define apenas o codec de vídeo interno.\nArquivos com legendas em imagem ou anexos usam .mkv automaticamente.",
                      "Original container formats (such as MP4 and MKV) are kept by default — this only selects the internal video codec.\nFiles with bitmap subtitles or attachments automatically use .mkv.",
                    )}
                  >
                    <Info className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <FormatDropdownSelect
                  value={codecFamily}
                  options={videoFormatOptions}
                  disabled={disabled}
                  accent="violet"
                  onChange={switchCodecFamily}
                />

                {config.mode === "advanced" && (
                  <div className="advanced-appear pt-2 space-y-2 border-t border-slate-200/70 dark:border-zinc-800/70">
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                        {tr("Contêiner de saída", "Output container")}
                      </span>
                      <FormatDropdownSelect
                        value={effectiveVideoContainer}
                        options={videoContainerOptions}
                        disabled={disabled}
                        accent="violet"
                        onChange={(nextContainer) => {
                          const nextAudioCodec =
                            nextContainer === "webm" &&
                            config.video.audioCodec &&
                            config.video.audioCodec !== "auto" &&
                            config.video.audioCodec !== "opus"
                              ? "opus"
                              : config.video.audioCodec;
                          const nextAudioBitrate =
                            nextContainer === "webm" && (config.video.audioBitrateKbps ?? 0) > 192
                              ? 192
                              : config.video.audioBitrateKbps;
                          onChange({
                            ...config,
                            video: {
                              ...config.video,
                              outputContainer: nextContainer,
                              ...(nextAudioCodec !== undefined ? { audioCodec: nextAudioCodec } : {}),
                              ...(nextAudioBitrate !== undefined ? { audioBitrateKbps: nextAudioBitrate } : {}),
                            },
                          });
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                        {tr("Áudio do vídeo", "Video audio")}
                      </span>
                      <FormatDropdownSelect
                        value={videoAudioCodec}
                        options={videoAudioOptions}
                        disabled={disabled}
                        accent="violet"
                        onChange={(nextAudio) => {
                          const nextMaxBitrate =
                            nextAudio === "aac" || nextAudio === "mp3" ? 320 : 192;
                          const nextBitrate =
                            nextAudio === "copy"
                              ? undefined
                              : config.video.audioBitrateKbps != null &&
                                  config.video.audioBitrateKbps > nextMaxBitrate
                                ? nextMaxBitrate
                                : config.video.audioBitrateKbps;
                          const nextVideo = { ...config.video, audioCodec: nextAudio };
                          if (nextBitrate === undefined) {
                            delete nextVideo.audioBitrateKbps;
                          } else {
                            nextVideo.audioBitrateKbps = nextBitrate;
                          }
                          onChange({ ...config, video: nextVideo });
                        }}
                      />
                    </div>

                    {videoAudioCodec !== "copy" && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-zinc-300">
                          {tr("Bitrate do áudio", "Audio bitrate")}
                        </span>
                        <select
                          aria-label={tr("Bitrate do áudio do vídeo", "Video audio bitrate")}
                          disabled={disabled}
                          value={
                            config.video.audioBitrateKbps != null
                              ? String(config.video.audioBitrateKbps)
                              : "auto"
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            const nextVideo = { ...config.video };
                            if (val === "auto") {
                              delete nextVideo.audioBitrateKbps;
                            } else {
                              nextVideo.audioBitrateKbps = Number(val);
                            }
                            onChange({ ...config, video: nextVideo });
                          }}
                          className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-zinc-100"
                        >
                          <option value="auto">
                            {tr("Automático (padrão)", "Automatic (default)")}
                          </option>
                          {videoAudioBitrateOptions.map((kbps) => (
                            <option key={kbps} value={String(kbps)}>
                              {kbps} kbps
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Explicit Hardware (GPU) vs Processor (CPU) Toggle */}
              {codecFamily !== "vp9" && (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-2.5 space-y-1.5">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    {tr("Processamento", "Processing")}
                    <HoverTooltip
                      content={
                        activeGpuEncoder
                          ? tr(
                              `GPU (${friendlyGpuName(activeGpuEncoder)}): mais rápida\nCPU: mais lenta, compressão um pouco mais eficiente`,
                              `GPU (${friendlyGpuName(activeGpuEncoder)}): faster\nCPU: slower, slightly higher compression efficiency`,
                            )
                          : codecFamily === "av1" && !hasAv1Gpu
                            ? tr(
                                "AV1 por hardware (NVENC RTX 40+, Intel Arc/Core Ultra ou AMD RX 7000+) não foi detectado nesta placa de vídeo. A codificação AV1 usará CPU (SVT-AV1).",
                                "Hardware AV1 (NVIDIA RTX 40+, Intel Arc/Core Ultra, or AMD RX 7000+) was not detected on this GPU. AV1 encoding will use CPU (SVT-AV1).",
                              )
                            : tr(
                                "GPU dedicada indisponível para este formato.\nCPU: prioriza eficiência por bit.",
                                "Dedicated GPU unavailable for this format.\nCPU: prioritizes per-bit efficiency.",
                              )
                      }
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                    </HoverTooltip>
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={disabled || !gpuAvailableForCodec}
                      onClick={() => {
                        if (!gpuAvailableForCodec) return;
                        const nextIdealCrf = defaultCrf(codecFamily, true, effectiveVideoLongSide);
                        onChange({
                          ...config,
                          video: {
                            ...config.video,
                            preferGpu: true,
                            selectedGpuEncoder: activeGpuEncoder,
                            crfValue:
                              config.video.crfValue === videoCrfZones.idealCrf
                                ? nextIdealCrf
                                : config.video.crfValue,
                          },
                        });
                      }}
                      className={`w-full py-1.5 px-2.5 rounded-xl border-2 text-left transition-all disabled:cursor-not-allowed ${
                        !gpuAvailableForCodec
                          ? "opacity-45 cursor-not-allowed border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 text-slate-400 dark:text-zinc-500"
                          : isUsingGpu
                            ? "border-violet-500 ring-2 ring-violet-500/20 bg-violet-500/10 cursor-pointer"
                            : "border-violet-500/40 bg-paper dark:bg-zinc-900 hover:border-violet-500 cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-zinc-100">
                          <Zap className={`w-3.5 h-3.5 shrink-0 ${gpuAvailableForCodec ? "text-violet-500" : "text-slate-400 dark:text-zinc-500"}`} />
                          GPU
                        </span>
                        <span className={`text-[10px] font-medium truncate ${gpuAvailableForCodec ? "text-violet-600 dark:text-violet-300" : "text-slate-400 dark:text-zinc-500"}`}>
                          {gpuAvailableForCodec ? tr("mais rápida", "faster") : tr("indisponível", "unavailable")}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const nextIdealCrf = defaultCrf(codecFamily, false, effectiveVideoLongSide);
                        onChange({
                          ...config,
                          video: {
                            ...config.video,
                            preferGpu: false,
                            crfValue:
                              config.video.crfValue === videoCrfZones.idealCrf
                                ? nextIdealCrf
                                : config.video.crfValue,
                          },
                        });
                      }}
                      className={`w-full py-1.5 px-2.5 rounded-xl border-2 text-left transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        !isUsingGpu
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <Cpu className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                          CPU
                        </span>
                        <span className="text-[10px] font-medium opacity-75 truncate">
                          {codecFamily === "av1" ? "SVT-AV1" : "x265"}
                        </span>
                      </div>
                    </button>
                  </div>

                  {isUsingGpu && activeGpuEncoder && matchingGpus.length === 1 && (
                    <div className="text-[11px] text-violet-700 dark:text-violet-300 font-medium px-0.5">
                      {tr(
                        `Hardware ativo: ${friendlyGpuName(activeGpuEncoder)}`,
                        `Active hardware: ${friendlyGpuName(activeGpuEncoder)}`,
                      )}
                    </div>
                  )}

                  {matchingGpus.length > 1 && isUsingGpu && (
                    <select
                      disabled={disabled}
                      value={activeGpuEncoder ?? matchingGpus[0]}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, selectedGpuEncoder: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 text-xs disabled:cursor-not-allowed"
                    >
                      {matchingGpus.map((enc) => (
                        <option key={enc} value={enc}>
                          {friendlyGpuName(enc)}
                        </option>
                      ))}
                    </select>
                  )}

                  {!PUBLIC_EDITION && codecFamily === "av1" && !gpuAvailableForCodec && hasHevcGpu && !hideGpuTip && (
                    <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300">
                      <div className="flex items-start gap-2 min-w-0">
                        <Lightbulb className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="space-y-1.5 min-w-0">
                          <span className="block">
                            {tr(
                              `Sua GPU (${friendlyGpuName(hevcGpus[0])}) não acelera AV1 por hardware, mas suporta H.265 em GPU.`,
                              `Your GPU (${friendlyGpuName(hevcGpus[0])}) does not have hardware AV1 encoding, but supports H.265 on GPU.`,
                            )}
                          </span>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                              onChange({
                                ...config,
                                video: {
                                  ...config.video,
                                  codecFamily: "hevc",
                                  preferGpu: true,
                                  selectedGpuEncoder: hevcGpus[0],
                                  crfValue: defaultCrf("hevc", true, effectiveVideoLongSide),
                                  outputContainer:
                                    config.video.outputContainer === "webm"
                                      ? "auto"
                                      : config.video.outputContainer,
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold transition cursor-pointer disabled:opacity-50"
                          >
                            <Zap className="w-3 h-3" />
                            <span>{tr("Usar H.265 (GPU)", "Use H.265 (GPU)")}</span>
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onDismissGpuTip}
                        aria-label={tr("Não mostrar novamente", "Don't show again")}
                        title={tr("Fechar e não mostrar novamente", "Dismiss permanently")}
                        className="p-0.5 rounded-md hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Standard vs Advanced Quality */}
              {config.mode === "basic" ? (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    {tr("Qualidade", "Quality")}
                    <HoverTooltip
                      content={
                        isUsingGpu
                          ? tr(
                              "Ajuste automático pela resolução de cada vídeo (SD, 720p, 1080p, 1440p, 4K).\nBaixa: compacto\nMédia: equilibrado / recomendado\nAlta: maior qualidade visual",
                              "Auto-adjusted per video resolution (SD, 720p, 1080p, 1440p, 4K).\nLow: compact\nMedium: balanced / recommended\nHigh: highest visual quality",
                            )
                          : tr(
                              "Ajuste automático pela resolução de cada vídeo (SD, 720p, 1080p, 1440p, 4K).\nBaixa: compacto\nMédia: equilibrado / recomendado\nAlta: maior qualidade visual",
                              "Auto-adjusted per video resolution (SD, 720p, 1080p, 1440p, 4K).\nLow: compact\nMedium: balanced / recommended\nHigh: highest visual quality",
                            )
                      }
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                    </HoverTooltip>
                  </span>
                  <QualityPresets category="video" value={config.video.tier} disabled={disabled}
                    onChange={(tier) => onChange({ ...config, video: { ...config.video, tier } })} />
                </div>
              ) : (
                <div className="advanced-appear rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-3">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    {tr("Qualidade e Velocidade", "Quality & Speed")}
                  </span>

                  {!videoHomogeneity.isHomogeneous ? (
                    <div className="space-y-2.5">
                      <div className="rounded-xl border border-violet-500/35 bg-violet-500/10 p-2.5 space-y-2 text-[11px] text-slate-700 dark:text-zinc-200">
                        <HoverTooltip
                          className="w-full"
                          content={tr(
                            "CRF e VBR fixos foram ocultados para evitar distorções entre vídeos diferentes (a menos que todos sejam nivelados num teto comum de resolução e FPS). É bom observar individualmente por tamanho e resolução o bitrate de cada vídeo no editor por arquivo: vídeos curtos (ex.: 3s) ou já leves comprimem pouco, enquanto vídeos longos e pesados comprimem mais.",
                            "Fixed CRF and VBR are hidden to avoid uneven quality across heterogeneous videos (unless all videos are leveled to a common resolution and FPS ceiling). Inspect each video's bitrate by size and resolution in the per-file editor: short clips (e.g. 3s) or low-bitrate videos are compressed gently, while long heavy videos are compressed more.",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2 cursor-help">
                            <div className="flex items-start gap-2 min-w-0">
                              <Info className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
                              <span className="font-bold text-violet-800 dark:text-violet-300 leading-snug">
                                {videoHomogeneity.differentResolution && videoHomogeneity.differentFps
                                  ? tr(
                                      "Resoluções e taxas de quadros diferentes detectadas",
                                      "Different resolutions and frame rates detected",
                                    )
                                  : videoHomogeneity.differentResolution
                                    ? tr(
                                        "Resoluções diferentes detectadas no lote",
                                        "Different video resolutions detected in batch",
                                      )
                                    : tr(
                                        "Taxas de quadros (FPS) diferentes detectadas no lote",
                                        "Different video frame rates (FPS) detected in batch",
                                      )}
                              </span>
                            </div>
                            <HelpCircle className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
                          </div>
                        </HoverTooltip>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setPerFileInitialGroup("resolution");
                            setShowPerFileModal(true);
                          }}
                          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-violet-500/40 bg-paper/90 dark:bg-zinc-900/90 hover:bg-violet-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300 transition-colors cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>
                            {tr(
                              "Ir por Resolução no Editor Individual",
                              "Open Per-File Editor by Resolution",
                            )}
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            {
                              val: 30,
                              label: tr("Suave", "Gentle"),
                              sub: tr("Preserva leves", "Spares light"),
                            },
                            {
                              val: 50,
                              label: tr("Equilibrado", "Balanced"),
                              sub: tr("Padrão ideal", "Ideal default"),
                            },
                            {
                              val: 70,
                              label: tr("Forte", "Strong"),
                              sub: tr("Foco em pesados", "Targets heavy"),
                            },
                          ] as const
                        ).map((preset) => {
                          const active = Math.abs(adaptiveEffort - preset.val) <= 5;
                          return (
                            <button
                              key={preset.val}
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                onChange({
                                  ...config,
                                  video: { ...config.video, adaptiveEffort: preset.val },
                                })
                              }
                              className={`py-1.5 px-2 rounded-lg border text-center transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                active
                                  ? "border-violet-500 bg-violet-500/15 text-violet-800 dark:text-violet-200 font-semibold"
                                  : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:border-violet-400"
                              }`}
                            >
                              <div className="text-[11px] leading-tight">{preset.label}</div>
                              <div className="text-[9px] opacity-75 leading-tight">{preset.sub}</div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="space-y-1.5">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-700 dark:text-zinc-200">
                              {tr("Índice de Compressão Ponderada", "Weighted Compression Index")}
                            </span>
                            <HoverTooltip
                              content={tr(
                                "Métrica própria (10 a 90) que calcula uma média ponderada para cada vídeo:\n• Vídeos com baixo bitrate ou curtos (ex.: 3s, baixo ganho total de MB) comprimem bem pouco.\n• Vídeos longos e pesados (alto bitrate e tamanho total) comprimem mais.\n• 50 é o ponto equilibrado ideal.",
                                "Custom metric (10 to 90) that computes a weighted target per video:\n• Low-bitrate or short videos (e.g. 3s, low total MB gain) compress very little.\n• Long heavy videos (high bitrate and total size) compress more.\n• 50 is the ideal balanced point.",
                              )}
                            >
                              <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
                            </HoverTooltip>
                          </div>
                          <div className="text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                            {adaptiveEffort < 38
                              ? tr("Suave / Alta fidelidade", "Gentle / High fidelity")
                              : adaptiveEffort > 62
                                ? tr("Forte nos pesados", "Strong on heavy")
                                : tr("Equilibrado Ponderado", "Weighted Balanced")}
                            {" · "}
                            {adaptiveEffort}/90
                          </div>
                        </div>
                        <ZoneRangeSlider
                          min={10}
                          max={90}
                          step={5}
                          value={adaptiveEffort}
                          defaultValue={50}
                          disabled={disabled}
                          accent="violet"
                          idealValue={50}
                          idealRange={[38, 62]}
                          dangerLowEnd={22}
                          dangerHighStart={78}
                          forceRed={videoZeroGain}
                          leftLabel={tr("10 (Suave)", "10 (Gentle)")}
                          idealLabel={tr("50 · Ideal Ponderado", "50 · Weighted Ideal")}
                          rightLabel={tr("90 (Forte)", "90 (Strong)")}
                          onChange={(val) =>
                            onChange({
                              ...config,
                              video: { ...config.video, adaptiveEffort: val },
                            })
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            onChange({ ...config, video: { ...config.video, rateMode: "crf" } })
                          }
                          className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer disabled:cursor-not-allowed ${
                            config.video.rateMode === "crf"
                              ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                              : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900"
                          }`}
                        >
                          {tr("Qualidade Constante", "Constant Quality")}
                        </button>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            onChange({ ...config, video: { ...config.video, rateMode: "vbr" } })
                          }
                          className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer disabled:cursor-not-allowed ${
                            config.video.rateMode === "vbr"
                              ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                              : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900"
                          }`}
                        >
                          {tr("Taxa Média (VBR)", "Average Bitrate (VBR)")}
                        </button>
                      </div>

                      {config.video.rateMode === "crf" ? (
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span>{tr("Nível de Qualidade (CRF)", "Quality Level (CRF)")}</span>
                            <span className="font-semibold text-violet-700 dark:text-violet-300">
                              {rfSliderValue < videoCrfZones.idealRange[0]
                                ? tr("Compacto", "Compact")
                                : rfSliderValue > videoCrfZones.idealRange[1]
                                  ? tr("Alta fidelidade", "High fidelity") : tr("Equilibrado", "Balanced")}
                              {" · "}CRF {clampedCrf}
                            </span>
                          </div>
                          <ZoneRangeSlider
                            min={rfMin}
                            max={rfMax}
                            step={1}
                            value={rfSliderValue}
                            defaultValue={videoCrfZones.idealValue}
                            disabled={disabled}
                            accent="violet"
                            idealValue={videoCrfZones.idealValue}
                            idealRange={videoCrfZones.idealRange}
                            dangerLowEnd={videoCrfZones.dangerLowEnd}
                            dangerHighStart={videoCrfZones.dangerHighStart}
                            forceRed={videoZeroGain}
                            leftLabel={`CRF ${rfMax} (${tr("Menor qualidade", "Lower quality")})`}
                            idealLabel={`CRF ${videoCrfZones.idealCrf} (Ideal)`}
                            rightLabel={`CRF ${rfMin} (${tr("Maior qualidade", "Higher quality")})`}
                            onChange={(val) => {
                              const nextCrf = rfMin + rfMax - val;
                              onChange({
                                ...config,
                                video: { ...config.video, crfValue: nextCrf },
                              });
                            }}
                          />
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-700 dark:text-zinc-300 flex items-center gap-1.5 flex-wrap">
                              <span>{tr("Taxa alvo de vídeo", "Target video bitrate")}</span>
                              {!isUsingGpu || activeGpuEncoder?.includes("nvenc") ? (
                                <HoverTooltip
                                  content={
                                    isUsingGpu
                                      ? tr(
                                          "Ativa análise Multipass (fullres) na GPU para distribuir melhor os bits entre cenas calmas e movimentadas.",
                                          "Enables Multipass (fullres) GPU analysis to allocate bits better across quiet and high-motion scenes.",
                                        )
                                      : tr(
                                          "Executa 2 passagens (2-pass VBR) automaticamente: a 1ª lê o vídeo para mapear onde precisa de mais/menos bitrate e a 2ª codifica com precisão.",
                                          "Automatically runs 2-pass VBR: pass 1 analyzes where scenes need more/less bitrate and pass 2 encodes accurately.",
                                        )
                                  }
                                >
                                  <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[10px] font-semibold cursor-pointer">
                                    <input type="checkbox" checked={config.video.multipass} disabled={disabled} className="accent-violet-600"
                                      onChange={(e) => onChange({ ...config, video: { ...config.video, multipass: e.target.checked } })} />
                                    {isUsingGpu ? "Multipass" : tr("2 passagens", "2-pass")}
                                  </label>
                                </HoverTooltip>
                              ) : null}
                            </span>
                            <div className={`vbr-stepper inline-flex shrink-0 items-stretch rounded-md border font-semibold tabular-nums transition-colors focus-within:ring-2 focus-within:ring-current/25 ${
                              videoZeroGain
                                ? "border-red-500/50 bg-red-500/15 text-red-600 dark:text-red-400"
                                : "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            }`}>
                              <label className="flex cursor-text items-center gap-1 px-1.5 hover:bg-violet-500/10 has-disabled:cursor-not-allowed">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  aria-label={tr("Taxa alvo de vídeo em kbps", "Target video bitrate in kbps")}
                                  title={tr("Clique no número para digitar a taxa em kbps", "Click the number to type the bitrate in kbps")}
                                  disabled={disabled}
                                  min={VBR_MIN}
                                  max={VBR_MAX}
                                  step="any"
                                  value={vbrDraft ?? vbrValue}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => setVbrDraft(e.target.value)}
                                  onBlur={() => setVbrValue(currentVbr)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      setVbrValue(currentVbr);
                                    } else if (e.key === "Escape") {
                                      setVbrDraft(null);
                                    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                                      e.preventDefault();
                                      setVbrValue(currentVbr + (e.key === "ArrowUp" ? VBR_STEP : -VBR_STEP));
                                    }
                                  }}
                                  className="vbr-stepper-input w-[5ch] min-w-0 bg-transparent text-right outline-none"
                                />
                                <span aria-hidden="true">kbps</span>
                              </label>
                              <div className="flex flex-col divide-y divide-current/15 border-l border-current/15">
                                <button
                                  type="button"
                                  aria-label={tr("Aumentar taxa em 50 kbps", "Increase bitrate by 50 kbps")}
                                  title={tr("Aumentar 50 kbps", "Increase by 50 kbps")}
                                  disabled={disabled || currentVbr >= VBR_MAX}
                                  onClick={() => setVbrValue(currentVbr + VBR_STEP)}
                                  className="grid h-4 w-6 cursor-pointer place-items-center rounded-tr-md hover:bg-current/10 focus-visible:bg-current/10 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <ChevronUp size={12} aria-hidden="true" className="vbr-stepper-chevron" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={tr("Diminuir taxa em 50 kbps", "Decrease bitrate by 50 kbps")}
                                  title={tr("Diminuir 50 kbps", "Decrease by 50 kbps")}
                                  disabled={disabled || currentVbr <= VBR_MIN}
                                  onClick={() => setVbrValue(currentVbr - VBR_STEP)}
                                  className="grid h-4 w-6 cursor-pointer place-items-center rounded-br-md hover:bg-current/10 focus-visible:bg-current/10 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <ChevronDown size={12} aria-hidden="true" className="vbr-stepper-chevron" />
                                </button>
                              </div>
                            </div>
                          </div>

                          <ZoneRangeSlider
                            min={VBR_MIN}
                            max={VBR_MAX}
                            step={VBR_STEP}
                            logarithmic
                            ariaLabel={tr("Taxa média de vídeo", "Average video bitrate")}
                            value={vbrValue}
                            defaultValue={suggestedVbr ?? 2000}
                            disabled={disabled}
                            accent="violet"
                            dangerHighStart={avgVideoBitrateKbps ?? undefined}
                            forceRed={videoZeroGain}
                            leftLabel={`150 kbps (${tr("Menor qualidade", "Lower quality")})`}
                            idealLabel={suggestedVbr == null ? undefined
                              : tr(`Sugerido ~${suggestedVbr} kbps`, `Suggested ~${suggestedVbr} kbps`)}
                            idealValue={suggestedVbr}
                            rightLabel={tr("50.000 kbps", "50,000 kbps")}
                            onChange={setVbrValue}
                          />

                          {/* Inline estimated final video size near VBR selector */}
                          <div
                            className="rounded-lg border border-slate-200 dark:border-zinc-700 px-2.5 py-1.5 space-y-1"
                          >
                            <CategoryEstimateSummary
                              category="Video"
                              items={videos}
                              estimate={estimate}
                              estimating={isCatEstimating("Video")}
                              accent="violet"
                            />
                            {videoZeroGain && (
                              <p className="text-[11px] text-slate-600 dark:text-zinc-400">{outputSizeHint}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  <div className="space-y-1 pt-1">
                    <div className="flex justify-between items-center">
                      <span className="inline-flex items-center gap-1.5">
                        {tr("Velocidade de Codificação", "Encoding Speed")}
                        <HoverTooltip
                          content={
                            isUsingGpu
                              ? tr(
                                  "Controla o preset da GPU:\nslow/p7: mais lento e menor arquivo\nfast/p3: mais rápido",
                                  "Controls the GPU preset:\nslow/p7: slower & smaller file\nfast/p3: faster",
                                )
                              : tr(
                                  "Controla o preset da CPU:\n5: mais lento e menor arquivo\n7: equilibrado\n9: mais rápido",
                                  "Controls the CPU preset:\n5: slowest & smallest file\n7: balanced\n9: fastest",
                                )
                          }
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <span className="font-semibold">
                        {codecFamily === "vp9"
                          ? Math.min(4, Math.max(2, config.video.preset))
                          : Math.min(9, Math.max(5, config.video.preset))}
                        {codecFamily !== "vp9" && config.video.preset === 7
                          ? tr(" · Equilibrado", " · Balanced")
                          : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 min-h-5">
                      <input
                        type="range"
                        disabled={disabled}
                        min={codecFamily === "vp9" ? 2 : 5}
                        max={codecFamily === "vp9" ? 4 : 9}
                        value={
                          codecFamily === "vp9"
                            ? Math.min(4, Math.max(2, config.video.preset))
                            : Math.min(9, Math.max(5, config.video.preset))
                        }
                        onChange={(e) =>
                          onChange({
                            ...config,
                            video: { ...config.video, preset: Number(e.target.value) },
                          })
                        }
                        className="flex-1 min-w-0 accent-violet-600 cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span className="inline-flex w-5 shrink-0">
                        {Math.min(codecFamily === "vp9" ? 4 : 9, config.video.preset) !==
                          (codecFamily === "vp9" ? 4 : 7) && (
                          <ResetButton
                            small
                            disabled={disabled}
                            onClick={() =>
                              onChange({
                                ...config,
                                video: {
                                  ...config.video,
                                  preset: codecFamily === "vp9" ? 4 : 7,
                                },
                              })
                            }
                          />
                        )}
                      </span>
                    </div>
                    {codecFamily !== "vp9" && (
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>{tr("Mais lento / Eficiente", "Slower / Efficient")}</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {tr("Equilibrado", "Balanced")}
                        </span>
                        <span>{tr("Mais rápido", "Faster")}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Scale & FPS options */}
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2.5">
                <div className="space-y-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    {tr("Escala de Resolução", "Resolution Scaling")}
                    <HoverTooltip
                      content={tr(
                        "Original: mantém a resolução nativa\nFixar máxima: limita vídeos maiores ao teto escolhido\nReduzir 1 degrau: diminui 1 nível (4K→1440p, 1440p→1080p, 1080p→900p, 900p→720p, 720p→540p; abaixo de 720p não muda)",
                        "Original: keeps native resolution\nCap maximum: downscales larger videos to the ceiling\nStep down 1 tier: 4K→1440p, 1440p→1080p, 1080p→900p, 900p→720p, 720p→540p; below 720p stays unchanged",
                      )}
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                    </HoverTooltip>
                  </span>
                  <select
                    disabled={disabled}
                    value={scaleKind}
                    onChange={(e) => {
                      const v = e.target.value;
                      const nextScaleMode =
                        v === "original"
                          ? "Original"
                          : v === "stepdown"
                            ? "StepDown"
                            : { MaxClass: maxScaleClass };
                      const nextLongSide = batchRepresentativeVideoLongSide(
                        files,
                        nextScaleMode,
                        Boolean(config.allowUpscale),
                      );
                      const nextIdealCrf = defaultCrf(codecFamily, isUsingGpu, nextLongSide);
                      onChange({
                        ...config,
                        video: {
                          ...config.video,
                          scaleMode: nextScaleMode,
                          crfValue:
                            config.video.crfValue === videoCrfZones.idealCrf
                              ? nextIdealCrf
                              : config.video.crfValue,
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 disabled:cursor-not-allowed"
                  >
                    <option value="original">
                      {tr("Manter resolução original (Padrão)", "Keep original resolution (Default)")}
                    </option>
                    <option value="max">
                      {config.allowUpscale
                        ? tr("Fixar resolução (permite upscale)", "Fix resolution (allows upscale)")
                        : tr("Fixar resolução máxima", "Cap maximum resolution")}
                    </option>
                    <option value="stepdown">
                      {tr("Reduzir 1 degrau automaticamente", "Step down 1 tier automatically")}
                    </option>
                  </select>

                  {scaleKind === "max" && (
                    <select
                      disabled={disabled}
                      value={maxScaleClass}
                      onChange={(e) => {
                        const nextScaleMode = { MaxClass: e.target.value as ScaleClass };
                        const nextLongSide = batchRepresentativeVideoLongSide(
                          files,
                          nextScaleMode,
                          Boolean(config.allowUpscale),
                        );
                        const nextIdealCrf = defaultCrf(codecFamily, isUsingGpu, nextLongSide);
                        onChange({
                          ...config,
                          video: {
                            ...config.video,
                            scaleMode: nextScaleMode,
                            crfValue:
                              config.video.crfValue === videoCrfZones.idealCrf
                                ? nextIdealCrf
                                : config.video.crfValue,
                          },
                        });
                      }}
                      className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 disabled:cursor-not-allowed"
                    >
                      {SCALE_CLASSES.map((sc) => (
                        <option key={sc.value} value={sc.value}>
                          {sc.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {config.mode === "advanced" && (
                  <div className="advanced-appear pt-2 border-t border-slate-200/70 dark:border-zinc-800/70 space-y-1.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                      {tr("Taxa de Quadros (FPS)", "Frame Rate (FPS)")}
                      <HoverTooltip
                        content={tr(
                          "Mantém os quadros originais por padrão ou reduz apenas para taxas menores que o vídeo de origem (nunca aumenta o FPS).",
                          "Keeps original framerate by default or reduces only to rates lower than the source video (never upscales FPS).",
                        )}
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                      </HoverTooltip>
                    </span>
                    <select
                      disabled={disabled}
                      value={activeMaxFps != null ? String(activeMaxFps) : "original"}
                      onChange={(e) => {
                        const val = e.target.value;
                        onChange({
                          ...config,
                          video: {
                            ...config.video,
                            maxFps: val === "original" ? null : Number(val),
                          },
                        });
                      }}
                      className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 px-2.5 py-1.5 disabled:cursor-not-allowed"
                    >
                      <option value="original">
                        {tr("Manter original (Padrão)", "Keep original (Default)")}
                      </option>
                      {fpsOptions.map((fps) => (
                        <option key={fps} value={String(fps)}>
                          {tr(`Reduzir para ${fps} fps`, `Cap at ${fps} fps`)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-2.5 space-y-2">
                {config.mode === "advanced" && (
                  <label className="advanced-appear flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={config.video.denoise}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, denoise: e.target.checked },
                        })
                      }
                      className="accent-violet-600 disabled:cursor-not-allowed"
                    />
                    <span>{tr("Redução leve de ruído", "Light noise reduction")}</span>
                    <HoverTooltip
                      content={tr(
                        "Usa o filtro hqdn3d do FFmpeg.\nSuaviza granulação sutil, podendo reduzir o arquivo (5%–15%) sem perder qualidade visual.",
                        "Uses FFmpeg's hqdn3d filter.\nSmooths subtle film grain, potentially reducing size (5%–15%) without losing visual quality.",
                      )}
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
                    </HoverTooltip>
                  </label>
                )}

                <MetadataControlRow
                  stripMetadata={config.video.stripMetadata}
                  onToggleStrip={(checked) =>
                    onChange({
                      ...config,
                      video: { ...config.video, stripMetadata: checked },
                    })
                  }
                  showEdit={config.mode === "advanced"}
                  overrideCount={countMetadataOverrides(config.video.metadataOverrides)}
                  onOpenEdit={() => setEditingMetaTarget("video")}
                  tooltipText={
                    config.mode === "basic"
                      ? tr(
                          "Remove metadados (EXIF, GPS e câmera).\nRedução leve de ruído (hqdn3d) fica ativa por padrão neste modo.",
                          "Strips metadata (EXIF, GPS, and camera).\nLight noise reduction (hqdn3d) is active by default in this mode.",
                        )
                      : tr(
                          "Remove metadados (EXIF, GPS e câmera) mantendo capítulos.",
                          "Strips metadata (EXIF, GPS, and camera) while keeping chapters.",
                        )
                  }
                  disabled={disabled}
                  accent="violet"
                />
              </div>
            </div>
          </CollapsibleSection>
        </section>

        {/* AUDIO CARD */}
        <section
          className={`rounded-2xl border p-4 space-y-3 transition-opacity ${
            audios.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400">
              <Music className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">
                {tr("Áudio", "Audio")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {audios.length}{" "}
                {audios.length === 1
                  ? tr("arquivo", "file")
                  : tr("arquivos", "files")}{" "}
                · {formatBytes(audBytes)}
              </p>
              <CategoryEstimateSummary
                category="Audio"
                items={audios}
                estimate={estimate}
                estimating={isCatEstimating("Audio")}
                accent="yellow"
              />
            </div>
            <div className="ml-auto self-start w-7 shrink-0">
              {dirtySections.includes("audio") && <ResetButton disabled={disabled} onClick={() => onResetSection("audio")} />}
            </div>
          </div>

          <DetectedMediaPanel
            items={audios}
            open={showAudios}
            onToggleOpen={() => setShowAudios((v) => !v)}
            onOriginalAction={onOriginalAction}
            onToggleFileIncluded={onToggleFileIncluded}
            config={config}
            disabled={disabled}
            accent="yellow"
          />

          {renderMediaOperation("audio", "yellow")}

          <CollapsibleSection open={config.audio.enabled && audios.length > 0} allowOverflow>
            <div className="space-y-3 text-xs pt-0.5">
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-yellow-500 pl-2">
                  {tr("Formato de Áudio", "Audio Format")}
                  <HoverTooltip
                    content={tr(
                      "Opus entrega máxima qualidade com menor tamanho.\nUse MP3 apenas se precisar tocar em aparelhos antigos que não suportam Opus.",
                      "Opus delivers maximum quality at smaller file sizes.\nUse MP3 only when playback on older hardware without Opus support is required.",
                    )}
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <FormatDropdownSelect
                  value={audioCodec}
                  options={audioFormatOptions}
                  disabled={disabled}
                  accent="yellow"
                  onChange={(nextCodec) =>
                    onChange({
                      ...config,
                      audio: {
                        ...config.audio,
                        codec: nextCodec,
                        bitrateKbps: nextCodec === "mp3" ? 128 : 96,
                        useLegacyMp3: nextCodec === "mp3",
                      },
                    })
                  }
                />
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-yellow-500 pl-2">
                  {tr(
                    `Qualidade (${audioCodec === "mp3" ? "MP3" : "Opus"})`,
                    `Quality (${audioCodec === "mp3" ? "MP3" : "Opus"})`,
                  )}
                  <HoverTooltip
                    content={
                      audioCodec === "mp3"
                        ? tr(
                            "MP3:\nBaixa: 96k (compacto)\nMédia: 128k (recomendado)\nAlta: 192k (alta qualidade)",
                            "MP3:\nLow: 96k (compact)\nMedium: 128k (recommended)\nHigh: 192k (high quality)",
                          )
                        : tr(
                            "Opus:\nBaixa: 64k (compacto)\nMédia: 96k (recomendado)\nAlta: 128k (alta qualidade)",
                            "Opus:\nLow: 64k (compact)\nMedium: 96k (recommended)\nHigh: 128k (high quality)",
                          )
                    }
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>

                {config.mode === "basic" ? (
                  <QualityPresets category="audio" codec={audioCodec} value={config.audio.tier} disabled={disabled}
                    onChange={(tier) => onChange({ ...config, audio: { ...config.audio, tier } })} />
                ) : (
                  <div className="advanced-appear space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-600 dark:text-zinc-300">
                        {tr("Taxa de bits (estéreo)", "Bitrate (stereo)")}
                      </span>
                      <span
                        className={`font-semibold ${
                          audioZeroGain
                            ? "text-red-600 dark:text-red-400"
                            : "text-yellow-700 dark:text-yellow-300"
                        }`}
                      >
                        {clampedAudioBitrate} kbps
                      </span>
                    </div>
                    <ZoneRangeSlider
                      min={audioZones.min}
                      max={audioZones.max}
                      step={audioZones.step}
                      value={clampedAudioBitrate}
                        defaultValue={audioZones.idealValue}
                      disabled={disabled}
                      accent="yellow"
                      idealValue={audioZones.idealValue}
                      idealRange={audioZones.idealRange}
                      dangerLowEnd={audioZones.dangerLowEnd}
                      dangerHighStart={audioZones.dangerHighStart}
                      forceRed={audioZeroGain}
                      leftLabel={`${audioZones.min} kbps`}
                      idealLabel={`${audioZones.idealValue}k (Ideal)`}
                      rightLabel={`${audioZones.max} kbps`}
                      onChange={(val) =>
                        onChange({
                          ...config,
                          audio: { ...config.audio, bitrateKbps: val },
                        })
                      }
                    />
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-2.5 space-y-2">
                {audioCodec === "mp3" &&
                  ((config.mode === "basic" && config.audio.tier === "high") ||
                    (config.mode === "advanced" && clampedAudioBitrate <= 96)) && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {tr(
                          "O formato MP3 apresenta perda perceptível de agudos em taxas reduzidas.",
                          "MP3 exhibits noticeable high-frequency loss at low bitrates.",
                        )}
                      </span>
                    </div>
                  )}

                <MetadataControlRow
                  stripMetadata={config.audio.stripMetadata}
                  onToggleStrip={(checked) =>
                    onChange({
                      ...config,
                      audio: { ...config.audio, stripMetadata: checked },
                    })
                  }
                  showEdit={config.mode === "advanced"}
                  overrideCount={countMetadataOverrides(config.audio.metadataOverrides)}
                  onOpenEdit={() => setEditingMetaTarget("audio")}
                  tooltipText={tr(
                    "Remove tags ID3 e Vorbis dos áudios convertidos.",
                    "Strips ID3 and Vorbis tags from converted audio files.",
                  )}
                  disabled={disabled}
                  accent="yellow"
                />
              </div>
            </div>
          </CollapsibleSection>
        </section>
      </div>

      {config.mode === "advanced" && /Windows|Linux/.test(navigator.userAgent) && (
        <div className="advanced-appear space-y-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper/90 dark:bg-zinc-900/90 px-4 py-2.5 text-xs text-slate-700 dark:text-zinc-300">
          <HoverTooltip
            content={tr(
              "Usar menos threads pode deixar o computador mais responsivo. A codificação por CPU pode demorar consideravelmente mais.",
              "Using fewer threads can keep your computer responsive. CPU encoding may take considerably longer.",
            )}
          >
            <label className="inline-flex items-center gap-2.5 font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                className="accent-emerald-600"
                checked={limitCpu}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...config, cpuThreads: event.target.checked ? cpuThreads : null })
                }
              />
              <span>{tr("Limitar threads da CPU", "Limit CPU threads")}</span>
            </label>
          </HoverTooltip>
          {limitCpu && (
            <div className="flex items-center gap-3">
              <span className="tabular-nums shrink-0">{tr(`${cpuThreads} de ${systemThreads} threads`, `${cpuThreads} of ${systemThreads} threads`)}</span>
              <div className="flex flex-1 items-center gap-1 min-h-5">
                <input
                  type="range"
                  aria-label={tr("Threads da CPU para mídia", "CPU threads for media")}
                  min={1}
                  max={maxAdvancedThreads(systemThreads)}
                  value={cpuThreads}
                  disabled={disabled || systemThreads <= 2}
                  className="flex-1 min-w-0 accent-emerald-600"
                  onChange={(event) => onChange({ ...config, cpuThreads: event.target.valueAsNumber })}
                />
                <span className="inline-flex w-5 shrink-0">
                  {cpuThreads !== clampAdvancedThreads(null, systemThreads) && (
                    <ResetButton
                      small
                      disabled={disabled}
                      onClick={() =>
                        onChange({ ...config, cpuThreads: clampAdvancedThreads(null, systemThreads) })
                      }
                    />
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-paper/90 text-xs text-slate-700 shadow-xs dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-300">
        <HoverTooltip className="block w-full" content={tr(
          "Usa resolução, tamanho e bitrate para preservar mídias já compactas. Desmarque para reotimizar tudo ou escolha Personalizar para converter um arquivo individual.",
          "Uses resolution, size and bitrate to preserve already compact media. Uncheck to re-optimize everything, or choose Customize for an individual file.",
        )}>
          <label className="flex cursor-pointer items-center gap-2.5 px-4 py-2.5">
            <input type="checkbox" disabled={disabled} checked={config.image.keepOptimizedFormats ?? true}
              onChange={(event) => onChange({ ...config, image: { ...config.image, keepOptimizedFormats: event.target.checked } })}
              className="accent-emerald-600" />
            <span className="font-medium">{tr("Manter mídias já eficientes", "Keep already efficient media")}</span>
          </label>
        </HoverTooltip>
        <HoverTooltip
          className="block w-full"
          content={tr(
            "Vale para imagem, vídeo e áudio. O arquivo convertido pode ficar maior que o original.",
            "Applies to images, video, and audio. The converted file may be larger than the original.",
          )}
        >
          <label className="flex cursor-pointer select-none items-center gap-2.5 px-4 py-2.5 has-disabled:cursor-not-allowed">
            <input
              type="checkbox"
              disabled={disabled}
              checked={config.allowLarger}
              onChange={(event) => onChange({ ...config, allowLarger: event.target.checked })}
              className="shrink-0 accent-emerald-600 disabled:cursor-not-allowed"
            />
            <span className="font-medium">
              {tr("Converter mesmo sem economia de espaço", "Convert even without space savings")}
            </span>
          </label>
        </HoverTooltip>

        <HoverTooltip
          className="block w-full"
          content={tr(
            "Quando uma mídia está desmarcada ou marcada como 'Manter original' na seleção individual, ela segue este padrão global (copiar o original para a saída ou ignorar o arquivo). Você também pode mudar a ação individualmente em cada arquivo.",
            "When a media item is unchecked or set to 'Keep original' in the per-file editor, it follows this global default (copy the original to output or skip the file). You can also override it per file.",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span className="font-medium">
              {tr(
                "Mídias desmarcadas ou em Manter original",
                "Unchecked or Keep-original media",
              )}
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-950/60 p-0.5 text-[11px]">
              {(["copy", "skip"] as const).map((action) => (
                <button
                  key={action}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ ...config, originalAction: action })}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    config.originalAction === action
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {action === "copy"
                    ? tr("Copiar original para a saída", "Copy original to output")
                    : tr("Ignorar na saída", "Skip in output")}
                </button>
              ))}
            </div>
          </div>
        </HoverTooltip>

        {hasMetadataRemoval && onChangeRequireCleanMetadata && (
            <label className="flex cursor-pointer select-none items-start gap-2.5 px-4 py-2.5 has-disabled:cursor-not-allowed">
              <input
                type="checkbox"
                disabled={disabled}
                checked={requireCleanMetadata}
                onChange={(event) => onChangeRequireCleanMetadata(event.target.checked)}
                className="mt-0.5 shrink-0 accent-emerald-600 disabled:cursor-not-allowed"
              />
              <span>
                {tr(
                  "Bloquear o lote se a remoção de metadados solicitada falhar ou se o FFprobe encontrar tags não permitidas na saída",
                  "Block the batch if requested metadata removal fails or FFprobe finds unexpected tags in the output",
                )}
              </span>
            </label>
          )}
      </div>

      {/* Large Typography Live Estimation Bar */}
      <EstimationBar
        estimate={estimate}
        loading={estimating}
        advanced={config.mode === "advanced"}
        canSampleEstimate={!disabled && Boolean(estimate?.items.some(i => !i.passthrough && !i.is_exact_vbr))}
        sampling={samplingEstimate}
        sampleProgress={sampleProgress}
        onRunSampleEstimate={onRunSampleEstimate}
        onCancelSampleEstimate={onCancelSampleEstimate}
      />

      {/* Compact Metadata Editor Modal (Advanced Mode) */}
      {editingMetaTarget && (
        <Modal title={tr("Editar metadados", "Edit metadata")} onClose={() => setEditingMetaTarget(null)}>
        <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-slate-500 dark:text-zinc-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {editingMetaTarget === "video"
                    ? tr("Editar metadados · Vídeo", "Edit metadata · Video")
                    : editingMetaTarget === "audio"
                      ? tr("Editar metadados · Áudio", "Edit metadata · Audio")
                      : tr("Editar metadados · Imagem", "Edit metadata · Image")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingMetaTarget(null)}
                aria-label={tr("Fechar", "Close")}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingMetaTarget === "image" && config.image.enabled && (imageCodec === "avif" || imageCodec === "webp") && (
              <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {tr(
                  "Campos de texto em imagens são gravados ao usar JPEG ou PNG; para AVIF/WebP apenas a remoção de EXIF/XMP é suportada.",
                  "Text metadata fields on images are written when using JPEG or PNG; for AVIF/WebP only stripping EXIF/XMP is supported.",
                )}
              </p>
            )}

            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {!config[editingMetaTarget].enabled
                ? editingMetaTarget === "image"
                  ? tr("Os campos preenchidos são gravados em um novo pacote XMP. Use Excluir metadados para remover também os demais dados pessoais da imagem.",
                      "Filled fields are written to a new XMP packet. Use Strip metadata to remove other personal data from the image.")
                  : config[editingMetaTarget].stripMetadata
                    ? tr("A saída mantém apenas os campos preenchidos e as tags técnicas do formato.",
                        "The output keeps the filled fields and technical format tags.")
                    : tr("Os campos preenchidos sobrescrevem as tags correspondentes; os demais são mantidos.",
                        "Filled fields replace the corresponding tags; the remaining tags are preserved.")
                : config[editingMetaTarget].stripMetadata
                ? tr(
                    "A remoção e os campos abaixo se aplicam à saída convertida. Se o original for mantido, as tags dele continuam presentes.",
                    "Removal and the fields below apply to converted output. If the original is kept, its tags remain.",
                  )
                : tr(
                    "Campos preenchidos sobrescrevem ou adicionam tags nos arquivos de saída; campos vazios mantêm os valores originais.",
                    "Filled fields overwrite or add tags in output files; blank fields keep original values.",
                  )}
            </p>

            {(() => {
              const currentMeta = config[editingMetaTarget].metadataOverrides;
              const updateField = (field: keyof MetadataOverrides, value: string) => {
                onChange({
                  ...config,
                  [editingMetaTarget]: {
                    ...config[editingMetaTarget],
                    metadataOverrides: {
                      ...currentMeta,
                      [field]: value,
                    },
                  },
                });
              };

              return (
                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      {tr("Título", "Title")}
                    </label>
                    <input
                      type="text"
                      value={currentMeta.title}
                      onChange={(e) => updateField("title", e.target.value)}
                      placeholder={tr("Opcional", "Optional")}
                      className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        {tr("Autor / Artista", "Author / Artist")}
                      </label>
                      <input
                        type="text"
                        value={currentMeta.artist}
                        onChange={(e) => updateField("artist", e.target.value)}
                        placeholder={tr("Opcional", "Optional")}
                        className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-violet-500"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        {tr("Ano / Data", "Year / Date")}
                      </label>
                      <input
                        type="text"
                        value={currentMeta.date}
                        onChange={(e) => updateField("date", e.target.value)}
                        placeholder="2026"
                        className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-violet-500"
                      />
                    </div>
                  </div>
                  {editingMetaTarget !== "image" && (
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        {tr("Álbum / Projeto", "Album / Project")}
                      </label>
                      <input
                        type="text"
                        value={currentMeta.album}
                        onChange={(e) => updateField("album", e.target.value)}
                        placeholder={tr("Opcional", "Optional")}
                        className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-violet-500"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      {tr("Comentário", "Comment")}
                    </label>
                    <input
                      type="text"
                      value={currentMeta.comment}
                      onChange={(e) => updateField("comment", e.target.value)}
                      placeholder={tr("Opcional", "Optional")}
                      className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...config,
                    [editingMetaTarget]: {
                      ...config[editingMetaTarget],
                      metadataOverrides: {
                        title: "",
                        artist: "",
                        album: "",
                        date: "",
                        comment: "",
                      },
                    },
                  })
                }
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {tr("Limpar campos", "Clear fields")}
              </button>
              <button
                type="button"
                onClick={() => setEditingMetaTarget(null)}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                {tr("Concluir", "Done")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Per-File Individual Editor Modal (Advanced Mode) */}
      <PerFileMediaEditorModal
        open={showPerFileModal}
        onClose={() => {
          setShowPerFileModal(false);
          setPerFileInitialGroup(null);
        }}
        initialPrimaryGroup={perFileInitialGroup}
        files={files}
        gpuEncoders={gpuEncoders}
        config={config}
        onChange={onChange}
        onOriginalAction={onOriginalAction}
        onToggleFileIncluded={onToggleFileIncluded}
        estimate={estimate}
        estimating={estimating}
        onSampleSingleItem={onSampleSingleItem}
        samplingItemPaths={samplingItemPaths}
        disabled={disabled}
      />
    </div>
  );
}
