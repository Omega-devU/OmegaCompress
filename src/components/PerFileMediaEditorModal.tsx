import { PUBLIC_EDITION } from "../utils/edition";
import {
  analyzeVideoBatchHomogeneity,
  batchRepresentativeVideoLongSide,
  computeSuggestedVideoVbrKbps,
  DEFAULT_IMAGE_PIXEL_CEILING,
  defaultCrf,
  effectiveVideoLongSide,
  getLowerExtension,
  isAlreadyOptimizedImageFormat,
  imagePreservationHint,
  imagePreservationLabel,
  imageExceedsPixelCeiling,
  imagePixelCeiling,
  keepsEfficientMedia,
  isFastAutoSampleCandidate,
  mediaAction,
  originalBitrate,
  primaryVideoStream,
  probeMediaDimensions,
  probeVideoFps,
  probeVideoLongSide,
  resolutionTierDisplay,
  resolutionTierRank,
} from "../utils/media";
import { ImagePixelCeilingInput } from "./ImagePixelCeilingInput";
import { PngColorControls } from "./PngColorControls";
import { HoverTooltip } from "./HoverTooltip";
import { MediaThumbnail } from "./MediaThumbnail";
import { ChangeOriginalAction, OriginalActionSelect } from "./OriginalActionSelect";
import { Modal } from "./Modal";
import { QualityPresets } from "./QualityPresets";
import {
  AlertTriangle,
  ArrowDownZA,
  ArrowUpAZ,
  ChevronDown,
  FlaskConical,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { friendlyGpuName, matchingGpuEncoders, openFileWithOs, sampleEstimateSingle } from "../api";
import { useI18n } from "../i18n";
import {
  AudioCodecChoice,
  BatchEstimate,
  Category,
  ConfigMode,
  FileMediaOverride,
  ImageCodecChoice,
  InputFileItem,
  ItemEstimate,
  MediaConfig,
  ScaleClass,
  VideoAudioCodecChoice,
  VideoCodecFamily,
  VideoOutputContainer,
} from "../types";
import { formatBytes, formatPercentSaved, getBasename } from "../utils/format";
import {
  getAudioSliderZones,
  getImageSliderZones,
  getVideoCrfSliderZones,
  ZoneRangeSlider,
} from "./ZoneRangeSlider";

interface PerFileMediaEditorModalProps {
  open: boolean;
  onClose: () => void;
  initialPrimaryGroup?: "resolution" | "fps" | null;
  files: InputFileItem[];
  gpuEncoders: string[];
  config: MediaConfig;
  onChange: (next: MediaConfig) => void;
  onOriginalAction: ChangeOriginalAction;
  onToggleFileIncluded: (path: string, included: boolean) => void;
  estimate: BatchEstimate | null;
  estimating?: boolean;
  onSampleSingleItem?: (item: InputFileItem) => Promise<void>;
  samplingItemPaths?: ReadonlySet<string>;
  disabled?: boolean;
}

type CategoryFilter = "all" | "Video" | "Audio" | "Image";
type SortField = "added" | "name" | "date" | "size";
type SortDir = "asc" | "desc";
type PrimaryGroupMode = "resolution" | "fps" | null;

const SCALE_CLASSES: { value: ScaleClass; label: string }[] = [
  { value: "P2160", label: "2160p (4K)" },
  { value: "P1440", label: "1440p (QHD)" },
  { value: "P1080", label: "1080p" },
  { value: "P720", label: "720p" },
  { value: "P540", label: "540p" },
];

const FPS_OPTIONS = [60, 45, 30, 24] as const;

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

function AvifSampleButton({ item, config, disabled }: {
  item: InputFileItem; config: MediaConfig; disabled: boolean;
}) {
  const { tr } = useI18n();
  const [result, setResult] = useState<number | "busy" | "failed" | null>(null);
  async function sample() {
    setResult("busy");
    try {
      const image = { ...config.image, ...config.fileOverrides?.[item.path]?.image,
        enabled: true, keepOptimizedFormats: false };
      const trial = { ...config, allowLarger: true, fileOverrides: { [item.path]: { image } } };
      const measured = await sampleEstimateSingle(item, trial, []);
      setResult(measured.is_sampled ? measured.min_bytes : "failed");
    } catch {
      setResult("failed");
    }
  }
  return (
    <button type="button" disabled={disabled || result === "busy"} onClick={() => void sample()}
      title={tr("Medir a conversão com as opções atuais e manter a escolha do original.", "Measure the conversion with current settings and keep the original selection.")}
      className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 hover:underline disabled:opacity-60">
      <FlaskConical className="size-3" />
      <span aria-live="polite">{typeof result === "number" ? tr(`Amostra ~${formatBytes(result)}`, `Sample ~${formatBytes(result)}`)
        : result === "busy" ? tr("Medindo…", "Measuring…") : result === "failed" ? tr("Tentar novamente", "Retry")
        : tr("Testar amostra", "Test sample")}</span>
    </button>
  );
}

export function PerFileMediaEditorModal({
  open,
  onClose,
  initialPrimaryGroup = null,
  files,
  gpuEncoders,
  config,
  onChange,
  onOriginalAction,
  onToggleFileIncluded,
  estimate,
  estimating = false,
  onSampleSingleItem,
  samplingItemPaths,
  disabled = false,
}: PerFileMediaEditorModalProps) {
  const { tr, lang } = useI18n();
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("added");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [separateByType, setSeparateByType] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [primaryGroup, setPrimaryGroup] = useState<PrimaryGroupMode>(null);
  const [subdivideCross, setSubdivideCross] = useState(false);
  const [subdivideExactDims, setSubdivideExactDims] = useState(false);
  const [openGroupEditKey, setOpenGroupEditKey] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const estimateByPath = useMemo(() => new Map(estimate?.items.map((item) => [item.path, item])), [estimate]);
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const locale = lang === "pt" ? "pt-BR" : "en";
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }), [locale]);
  const autoSampleAttemptedRef = useRef(new WeakSet<ItemEstimate>());

  useEffect(() => {
    if (open && initialPrimaryGroup) {
      setPrimaryGroup(initialPrimaryGroup);
      setSubdivideCross(true);
      setFilter("Video");
    }
  }, [open, initialPrimaryGroup]);

  useEffect(() => {
    if (primaryGroup === null) {
      setOpenGroupEditKey(null);
    }
  }, [primaryGroup]);

  const videoBatchHomogeneity = useMemo(
    () => analyzeVideoBatchHomogeneity(files, config.video, Boolean(config.allowUpscale)),
    [files, config.video, config.allowUpscale],
  );

  const mediaFiles = useMemo(
    () => files.filter((f) => f.probe.category !== "Other"),
    [files],
  );

  const counts = useMemo(
    () => ({
      all: mediaFiles.length,
      Video: mediaFiles.filter((f) => f.probe.category === "Video").length,
      Audio: mediaFiles.filter((f) => f.probe.category === "Audio").length,
      Image: mediaFiles.filter((f) => f.probe.category === "Image").length,
    }),
    [mediaFiles],
  );

  const filteredFiles = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    const matched = mediaFiles
      .map((file, idx) => ({ file, idx }))
      .filter(
        ({ file }) =>
          (filter === "all" || file.probe.category === filter) &&
          getBasename(file.path).toLocaleLowerCase().includes(search),
      );

    const byName = new Intl.Collator(locale, { numeric: true });
    const catRank: Record<Category, number> = { Image: 0, Video: 1, Audio: 2, Other: 3 };
    const dirSign = sortDir === "asc" ? 1 : -1;

    matched.sort((leftWrap, rightWrap) => {
      const a = leftWrap.file;
      const b = rightWrap.file;

      // 1. Optional file-type grouping (when 'Separar por tipo de arquivo' is checked)
      if (separateByType) {
        const catDiff = catRank[a.probe.category] - catRank[b.probe.category];
        if (catDiff !== 0) return catDiff;
        const extDiff = byName.compare(getLowerExtension(a.path), getLowerExtension(b.path));
        if (extDiff !== 0) return extDiff;
      }

      // 2. Optional Resolution / FPS primary grouping & cross subdivision
      const dimsA = probeMediaDimensions(a.probe);
      const dimsB = probeMediaDimensions(b.probe);
      const resRankA = dimsA ? resolutionTierRank(dimsA.longSide) : 0;
      const resRankB = dimsB ? resolutionTierRank(dimsB.longSide) : 0;
      const exactAreaA = dimsA ? dimsA.width * dimsA.height : 0;
      const exactAreaB = dimsB ? dimsB.width * dimsB.height : 0;
      const fpsA = a.probe.category === "Video" ? (probeVideoFps(a.probe) ?? 0) : -1;
      const fpsB = b.probe.category === "Video" ? (probeVideoFps(b.probe) ?? 0) : -1;

      if (primaryGroup === "resolution") {
        if (resRankA !== resRankB) return (resRankB - resRankA);
        if (subdivideExactDims && exactAreaA !== exactAreaB) return (exactAreaB - exactAreaA);
        if (subdivideCross && fpsA !== fpsB) return (fpsB - fpsA);
      } else if (primaryGroup === "fps") {
        if (fpsA !== fpsB) return (fpsB - fpsA);
        if (subdivideCross && resRankA !== resRankB) return (resRankB - resRankA);
        if (subdivideExactDims && exactAreaA !== exactAreaB) return (exactAreaB - exactAreaA);
      }

      // 3. Sort criterion within group
      const names = byName.compare(getBasename(a.path), getBasename(b.path));
      switch (sortField) {
        case "added":
          return (leftWrap.idx - rightWrap.idx) * dirSign;
        case "name":
          return names * dirSign;
        case "size":
          return (a.probe.size_bytes - b.probe.size_bytes) * dirSign || names;
        case "date": {
          const left = a.modifiedAtMs;
          const right = b.modifiedAtMs;
          if (left == null) return right == null ? names : 1;
          if (right == null) return -1;
          return (left - right) * dirSign || names;
        }
      }
    });

    return matched.map((w) => w.file);
  }, [
    mediaFiles,
    filter,
    query,
    sortField,
    sortDir,
    separateByType,
    primaryGroup,
    subdivideCross,
    subdivideExactDims,
    locale,
  ]);

  // A new estimate for this file can be sampled. Changes to other files keep
  // the current estimate object and do not restart a failed or completed sample.
  useEffect(() => {
    if (!open || !onSampleSingleItem || disabled || estimating) return;
    if (samplingItemPaths && samplingItemPaths.size > 0) return;

    const candidate = filteredFiles.find((item) => {
      if (!isFastAutoSampleCandidate(item)) return false;
      if (mediaAction(item, config) !== "convert") return false;
      const itemEst = estimateByPath.get(item.path);
      if (!itemEst || itemEst.passthrough || itemEst.is_exact_vbr || itemEst.is_sampled) return false;
      return !autoSampleAttemptedRef.current.has(itemEst);
    });

    if (!candidate) return;
    const candidateEstimate = estimateByPath.get(candidate.path);
    if (!candidateEstimate) return;
    const timer = window.setTimeout(() => {
      autoSampleAttemptedRef.current.add(candidateEstimate);
      void onSampleSingleItem(candidate);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [open, onSampleSingleItem, disabled, estimating, samplingItemPaths, filteredFiles, config, estimateByPath]);

  if (!open) return null;

  const overrides = config.fileOverrides ?? {};
  const customCount = Object.keys(overrides).length;

  const setFileOverride = (path: string, ov: FileMediaOverride | null) => {
    const nextMap = { ...(config.fileOverrides ?? {}) };
    if (!ov) {
      delete nextMap[path];
    } else {
      nextMap[path] = ov;
    }
    onChange({ ...config, fileOverrides: nextMap });
  };

  const showFpsOptions = filter !== "Image" && counts.Video > 0;
  const effectivePrimaryGroup: PrimaryGroupMode =
    !showFpsOptions && primaryGroup === "fps" ? null : primaryGroup;
  const effectiveSubdivideCross =
    effectivePrimaryGroup === "resolution" ? (showFpsOptions && subdivideCross) : subdivideCross;
  const allowUpscale = Boolean(config.allowUpscale);

  const categoryTypeLabel = (item: InputFileItem) => {
    const ext = getLowerExtension(item.path).toUpperCase();
    const cat =
      item.probe.category === "Video"
        ? tr("Vídeo", "Video")
        : item.probe.category === "Audio"
          ? tr("Áudio", "Audio")
          : tr("Imagem", "Image");
    return ext ? `${cat} · ${ext}` : cat;
  };

  const buildItemGroupLabel = (item: InputFileItem): string | null => {
    if (!separateByType && effectivePrimaryGroup === null) return null;
    const parts: string[] = [];
    if (separateByType) {
      parts.push(categoryTypeLabel(item));
    }
    const dims = probeMediaDimensions(item.probe);
    const fps = item.probe.category === "Video" ? probeVideoFps(item.probe) : null;

    if (effectivePrimaryGroup === "resolution") {
      if (dims) {
        const tierStr = resolutionTierDisplay(dims.longSide, lang === "en");
        const exactStr = subdivideExactDims ? ` (${dims.width}×${dims.height})` : "";
        parts.push(`${tierStr}${exactStr}`);
      } else {
        parts.push(tr("Sem resolução (Áudio)", "No resolution (Audio)"));
      }
      if (effectiveSubdivideCross && fps != null) {
        parts.push(`${fps} fps`);
      }
    } else if (effectivePrimaryGroup === "fps") {
      if (fps != null) {
        parts.push(`${fps} fps`);
      } else if (item.probe.category === "Image") {
        parts.push(tr("Imagem estática", "Static image"));
      } else {
        parts.push(tr("Sem FPS (Áudio)", "No FPS (Audio)"));
      }
      if (effectiveSubdivideCross && dims) {
        parts.push(resolutionTierDisplay(dims.longSide, lang === "en"));
      }
      if (subdivideExactDims && dims) {
        parts.push(`${dims.width}×${dims.height}`);
      }
    }
    return parts.join(" · ");
  };

  const sortDirLabel = (() => {
    if (sortField === "added") {
      return sortDir === "asc"
        ? tr("Mais antigos", "Oldest first")
        : tr("Mais recentes", "Newest first");
    }
    if (sortField === "size") {
      return sortDir === "asc"
        ? tr("Menor → Maior", "Smallest → Largest")
        : tr("Maior → Menor", "Largest → Smallest");
    }
    if (sortField === "date") {
      return sortDir === "asc"
        ? tr("Mais antiga → Recente", "Oldest → Newest")
        : tr("Mais recente → Antiga", "Newest → Oldest");
    }
    return sortDir === "asc" ? "A → Z" : "Z → A";
  })();

  return (
    <Modal title={tr("Edição Individual por Arquivo", "Per-File Individual Editor")} onClose={disabled ? undefined : onClose}>
      <div
        className="w-full max-w-4xl max-h-[86vh] flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-5 h-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100 truncate">
                {tr("Edição Individual por Arquivo", "Per-File Individual Editor")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                {tr(
                  "Ao personalizar um arquivo, ele recebe uma cópia das configurações atuais. Selecione Global para acompanhar as alterações gerais.",
                  "Customizing a file copies the current settings. Select Global to follow later changes to shared settings.",
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Fechar", "Close")}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter & Bulk Reset Bar */}
        <div className="px-5 py-2.5 border-b border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: "all", label: tr("Todos", "All"), count: counts.all },
                { id: "Video", label: tr("Vídeos", "Videos"), count: counts.Video },
                { id: "Image", label: tr("Imagens", "Images"), count: counts.Image },
                { id: "Audio", label: tr("Áudios", "Audio"), count: counts.Audio },
              ] as const
            )
              .filter((t) => t.id === "all" || t.count > 0)
              .map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1 rounded-full font-semibold transition cursor-pointer ${
                    filter === tab.id
                      ? "bg-emerald-600 text-white"
                      : "bg-paper dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={separateByType}
                onChange={(e) => setSeparateByType(e.target.checked)}
                className="accent-emerald-600"
              />
              <span>{tr("Separar por tipo de arquivo", "Separate by file type")}</span>
            </label>

            {customCount > 0 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {tr(
                  `Restaurar todos (${customCount})`,
                  `Reset all (${customCount})`,
                )}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 border-b border-slate-200/70 dark:border-zinc-800/70 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={tr("Buscar mídia", "Search media")}
              placeholder={tr("Buscar mídia", "Search media")}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-zinc-700 bg-paper dark:bg-zinc-900"
            />
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-zinc-400 font-medium">
                {separateByType || effectivePrimaryGroup !== null
                  ? tr("Dentro do grupo", "Within each group")
                  : tr("Ordenar", "Sort")}
              </span>
              <select
                aria-label={tr("Ordenar por", "Sort by")}
                value={sortField}
                onChange={(event) => setSortField(event.target.value as SortField)}
                className="rounded-lg border border-slate-300 bg-paper px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-900 cursor-pointer"
              >
                <option value="added">{tr("Ordem de importação", "Import order")}</option>
                <option value="name">{tr("Nome", "Name")}</option>
                <option value="date">{tr("Data de modificação", "Date modified")}</option>
                <option value="size">{tr("Tamanho", "Size")}</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                title={tr("Inverter direção da ordenação", "Invert sort direction")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-2.5 py-1.5 font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                {sortDir === "asc" ? (
                  <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <ArrowDownZA className="w-3.5 h-3.5 text-emerald-500" />
                )}
                <span>{sortDirLabel}</span>
              </button>
            </div>
          </div>

          {/* 2-Block Resolution & FPS Grouping + Cross Subdivision */}
          {filter !== "Audio" && (counts.Video > 0 || counts.Image > 0) && (() => {
            const showFpsOptions = filter !== "Image" && counts.Video > 0;
            const effectivePrimaryGroup =
              !showFpsOptions && primaryGroup === "fps" ? null : primaryGroup;
            return (
              <div className="flex flex-wrap items-center gap-2">
                {/* Block 1: Primary group (Resolution, plus FPS only when videos can be shown) */}
                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-950/60 p-0.5 gap-0.5">
                  <button
                    type="button"
                    aria-pressed={effectivePrimaryGroup === "resolution"}
                    onClick={() =>
                      setPrimaryGroup((cur) => (cur === "resolution" ? null : "resolution"))
                    }
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                      effectivePrimaryGroup === "resolution"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {tr("Separar por Resolução", "Group by Resolution")}
                  </button>
                  {showFpsOptions && (
                    <button
                      type="button"
                      aria-pressed={effectivePrimaryGroup === "fps"}
                      onClick={() => setPrimaryGroup((cur) => (cur === "fps" ? null : "fps"))}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        effectivePrimaryGroup === "fps"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      {tr("Separar por FPS", "Group by FPS")}
                    </button>
                  )}
                </div>

                {/* Block 2: Appears when one of Block 1's options is selected */}
                {effectivePrimaryGroup !== null && (
                  <div className="inline-flex items-center rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-0.5 gap-1 px-2 py-0.5">
                    {(effectivePrimaryGroup === "fps" || showFpsOptions) && (
                      <>
                        <label className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded font-semibold text-emerald-800 dark:text-emerald-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={subdivideCross}
                            onChange={(e) => setSubdivideCross(e.target.checked)}
                            className="accent-emerald-600"
                          />
                          <span>
                            {effectivePrimaryGroup === "resolution"
                              ? tr("Subdividir por FPS", "Subdivide by FPS")
                              : tr("Subdividir por Resolução", "Subdivide by Resolution")}
                          </span>
                        </label>
                        <span className="text-emerald-500/40">·</span>
                      </>
                    )}
                    <label className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded font-semibold text-emerald-800 dark:text-emerald-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={subdivideExactDims}
                        onChange={(e) => setSubdivideExactDims(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      <span>{tr("Dimensão exata (L×A)", "Exact dimensions (W×H)")}</span>
                    </label>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* File Rows */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {filteredFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhuma mídia nesta categoria.", "No media files in this category.")}
            </div>
          ) : (() => {
            const groups: { key: string; label: string | null; items: InputFileItem[] }[] = [];
            for (const item of filteredFiles) {
              const label = buildItemGroupLabel(item);
              const last = groups[groups.length - 1];
              if (!last || last.label !== label) {
                groups.push({
                  key: `${label ?? "all"}::${groups.length}`,
                  label,
                  items: [item],
                });
              } else {
                last.items.push(item);
              }
            }

            return groups.map((group) => {
              const groupVideos = group.items.filter((f) => f.probe.category === "Video");
              const groupImages = group.items.filter((f) => f.probe.category === "Image");
              const canEditGroupPattern =
                effectivePrimaryGroup !== null &&
                group.label !== null &&
                (groupVideos.length > 0 || groupImages.length > 0);
              const isGroupEditorOpen = canEditGroupPattern && openGroupEditKey === group.key;

              const fpsCounts = new Map<number, number>();
              if (effectivePrimaryGroup === "resolution" && !effectiveSubdivideCross) {
                for (const v of groupVideos) {
                  const fpsVal = probeVideoFps(v.probe);
                  if (fpsVal != null) {
                    const rounded = Math.round(fpsVal);
                    fpsCounts.set(rounded, (fpsCounts.get(rounded) ?? 0) + 1);
                  }
                }
              }

              const repVideoLongSide =
                groupVideos.length > 0
                  ? Math.max(...groupVideos.map((v) => probeVideoLongSide(v.probe) ?? 1920))
                  : 1920;
              const repVideoFps =
                groupVideos.length > 0
                  ? Math.round(
                      groupVideos.reduce((acc, v) => acc + (probeVideoFps(v.probe) ?? 30), 0) /
                        groupVideos.length,
                    )
                  : 30;
              const groupVideoBitrates = groupVideos
                .map((v) => originalBitrate(v)?.kbps ?? 0)
                .filter((k) => k > 0);
              const repVideoSourceKbps =
                groupVideoBitrates.length > 0
                  ? Math.round(
                      groupVideoBitrates.reduce((a, b) => a + b, 0) / groupVideoBitrates.length,
                    )
                  : null;
              const firstCustomVideo = groupVideos.find((v) => overrides[v.path]?.video)?.path;
              const groupVideoBase: MediaConfig["video"] = {
                ...config.video,
                ...(firstCustomVideo ? overrides[firstCustomVideo]?.video ?? {} : {}),
                enabled: true,
              };

              const firstCustomImage = groupImages.find((img) => overrides[img.path]?.image)?.path;
              const groupImageBase: MediaConfig["image"] = {
                ...config.image,
                ...(firstCustomImage ? overrides[firstCustomImage]?.image ?? {} : {}),
                enabled: true,
              };

              const groupCustomCount = group.items.filter((i) => Boolean(overrides[i.path])).length;
              const editablePatternCount = groupVideos.length + groupImages.length;

              const applyGroupVideoPatch = (patch: Partial<MediaConfig["video"]>) => {
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const v of groupVideos) {
                  const existing = nextMap[v.path] ?? {};
                  nextMap[v.path] = {
                    ...existing,
                    video: {
                      ...groupVideoBase,
                      ...patch,
                      enabled: true,
                    },
                  };
                }
                onChange({ ...config, fileOverrides: nextMap });
              };

              const applyGroupImagePatch = (patch: Partial<MediaConfig["image"]>) => {
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const img of groupImages) {
                  const existing = nextMap[img.path] ?? {};
                  nextMap[img.path] = {
                    ...existing,
                    image: {
                      ...groupImageBase,
                      ...(existing.image?.keepOptimizedFormats !== undefined
                        ? { keepOptimizedFormats: existing.image.keepOptimizedFormats }
                        : {}),
                      ...patch,
                      enabled: true,
                    },
                  };
                }
                onChange({ ...config, fileOverrides: nextMap });
              };

              const resetGroupOverrides = () => {
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const it of group.items) {
                  delete nextMap[it.path];
                }
                onChange({ ...config, fileOverrides: nextMap });
              };

              const collapsed = group.label !== null && collapsedGroups.has(group.key);
              return (
                <Fragment key={group.key}>
                  {group.label !== null && (
                    <div className="pt-2 pb-1 flex flex-wrap items-center gap-2.5">
                      <button type="button" aria-expanded={!collapsed}
                        onClick={() => setCollapsedGroups((current) => {
                          const next = new Set(current);
                          if (next.has(group.key)) next.delete(group.key);
                          else next.add(group.key);
                          return next;
                        })}
                        className="flex items-center gap-1.5 rounded px-1 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600 hover:bg-slate-200 dark:text-zinc-300 dark:hover:bg-zinc-800">
                        <ChevronDown aria-hidden="true" className={`size-3.5 ${collapsed ? "-rotate-90" : ""}`} />
                        {group.label} · {group.items.length}
                      </button>
                      <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800 min-w-[24px]" />
                      {canEditGroupPattern && !collapsed && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            setOpenGroupEditKey((cur) => (cur === group.key ? null : group.key))
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                            isGroupEditorOpen
                              ? "border-emerald-500 bg-emerald-600 text-white"
                              : "border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>
                            {isGroupEditorOpen
                              ? tr("Fechar edição do padrão", "Close pattern editor")
                              : tr(
                                  `Editar padrão (${editablePatternCount})`,
                                  `Edit pattern (${editablePatternCount})`,
                                )}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {isGroupEditorOpen && !collapsed && (
                    <div className="rounded-xl border border-emerald-500/45 bg-emerald-500/5 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-bold text-emerald-800 dark:text-emerald-300">
                            {tr("Edição em lote para o padrão:", "Batch pattern editing:")}{" "}
                            <span className="text-slate-900 dark:text-zinc-100">{group.label}</span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                            {effectivePrimaryGroup === "resolution" && effectiveSubdivideCross
                              ? editablePatternCount === 1
                                ? tr(
                                    "As alterações abaixo valem apenas para 1 arquivo com esta resolução e este FPS.",
                                    "Changes below apply only to 1 file with this same resolution and FPS.",
                                  )
                                : tr(
                                    `As alterações abaixo valem apenas para os ${editablePatternCount} arquivos com esta resolução e este FPS.`,
                                    `Changes below apply only to the ${editablePatternCount} files with this same resolution and FPS.`,
                                  )
                              : effectivePrimaryGroup === "resolution"
                                ? editablePatternCount === 1
                                  ? tr(
                                      "As alterações abaixo valem para 1 arquivo desta resolução.",
                                      "Changes below apply to 1 file with this resolution.",
                                    )
                                  : tr(
                                      `As alterações abaixo valem para todos os ${editablePatternCount} arquivos desta resolução.`,
                                      `Changes below apply to all ${editablePatternCount} files with this resolution.`,
                                    )
                                : effectiveSubdivideCross
                                  ? editablePatternCount === 1
                                    ? tr(
                                        "As alterações abaixo valem apenas para 1 vídeo com este FPS e resolução.",
                                        "Changes below apply only to 1 video with this same FPS and resolution.",
                                      )
                                    : tr(
                                        `As alterações abaixo valem apenas para os ${editablePatternCount} vídeos com este FPS e resolução.`,
                                        `Changes below apply only to the ${editablePatternCount} videos with this same FPS and resolution.`,
                                      )
                                  : editablePatternCount === 1
                                    ? tr(
                                        "As alterações abaixo valem para 1 vídeo deste FPS.",
                                        "Changes below apply to 1 video with this FPS.",
                                      )
                                    : tr(
                                        `As alterações abaixo valem para todos os ${editablePatternCount} vídeos deste FPS.`,
                                        `Changes below apply to all ${editablePatternCount} videos with this FPS.`,
                                      )}
                          </p>
                        </div>
                        {groupCustomCount > 0 && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={resetGroupOverrides}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{tr("Restaurar grupo", "Reset group")}</span>
                          </button>
                        )}
                      </div>

                      {groupVideos.length > 0 && (
                        <VideoPerFileControls
                          mode={config.mode}
                          video={groupVideoBase}
                          sourceLongSide={repVideoLongSide}
                          sourceFps={repVideoFps}
                          sourceKbps={repVideoSourceKbps}
                          gpuEncoders={gpuEncoders}
                          allowUpscale={allowUpscale}
                          zeroGain={false}
                          disabled={disabled}
                          onUpdate={applyGroupVideoPatch}
                        />
                      )}

                      {groupImages.length > 0 && (
                        <ImagePerFileControls
                          mode={config.mode}
                          image={groupImageBase}
                          allowUpscale={allowUpscale}
                          zeroGain={false}
                          disabled={disabled}
                          onUpdate={applyGroupImagePatch}
                        />
                      )}
                    </div>
                  )}

                  {!collapsed && group.items.map((item) => {
                    const cat = item.probe.category;
                    const isFastAuto = isFastAutoSampleCandidate(item);
                    const isSamplingItem = Boolean(samplingItemPaths?.has(item.path));
                    const ov = overrides[item.path];
                    const isCustom = Boolean(
                      item.included &&
                        ((cat === "Video" && ov?.video) ||
                          (cat === "Audio" && ov?.audio) ||
                          (cat === "Image" && ov?.image)),
                    );
                    const modeState: "keep_original" | "global" | "custom" = !item.included
                      ? "keep_original"
                      : isCustom
                        ? "custom"
                        : "global";

                    const itemEst = estimateByPath.get(item.path);
                    const action = mediaAction(item, config);
                    const showSampling = isFastAuto && isSamplingItem;
                    const showSampled = Boolean(itemEst?.is_sampled && !itemEst.passthrough) && !showSampling;
                    const bitrate = cat === "Video" || cat === "Audio" ? originalBitrate(item) : null;
                    const orig = item.probe.size_bytes;
                    const minB = itemEst?.min_bytes ?? orig;
                    const zeroGain =
                      item.included &&
                      itemEst != null &&
                      !itemEst.passthrough &&
                      orig > 0 &&
                      (minB >= orig || ((orig - minB) / orig) * 100 < 0.05);

                    const vStream = primaryVideoStream(item.probe);
                    const fileFps = cat === "Video" ? probeVideoFps(item.probe) : null;
                    const resizing = action === "convert" && imageExceedsPixelCeiling(item,
                      imagePixelCeiling(ov?.image?.scaleMode ?? config.image.scaleMode));
                    const isAlreadyOptImg = isAlreadyOptimizedImageFormat(item) && !resizing;
                    const effectiveKeepOpt =
                      ov?.image?.keepOptimizedFormats ?? config.image.keepOptimizedFormats ?? true;
                    const metaSummary =
                      cat === "Video" && vStream?.width && vStream?.height
                        ? `${vStream.width}×${vStream.height}${item.probe.duration_s ? ` · ${Math.round(item.probe.duration_s)}s` : ""}`
                        : cat === "Image" && vStream?.width && vStream?.height
                          ? `${vStream.width}×${vStream.height}`
                          : item.probe.duration_s
                            ? `${Math.round(item.probe.duration_s)}s`
                            : null;

                    // Smart FPS divergence check when grouped by Resolution WITHOUT FPS subdivision (fixed CRF/VBR only)
                    const usesAdaptiveGlobal =
                      !ov?.video?.rateMode &&
                      config.mode === "advanced" &&
                      !videoBatchHomogeneity.isHomogeneous;
                    let fpsAlertContent: string | null = null;
                    if (
                      cat === "Video" &&
                      effectivePrimaryGroup === "resolution" &&
                      !effectiveSubdivideCross &&
                      action === "convert" &&
                      config.mode === "advanced" &&
                      !usesAdaptiveGlobal &&
                      fileFps != null
                    ) {
                      const effVid = { ...config.video, ...(ov?.video ?? {}) };
                      const effOutLong = effectiveVideoLongSide(
                        probeVideoLongSide(item.probe),
                        effVid.scaleMode,
                        allowUpscale,
                      );
                      const effOutFps =
                        effVid.maxFps != null ? Math.min(fileFps, effVid.maxFps) : fileFps;
                      const sameFpsCount = fpsCounts.get(Math.round(fileFps)) ?? 1;
                      const guidance =
                        sameFpsCount > 1
                          ? tr(
                              `Há ${sameFpsCount} vídeos com ${fileFps} fps neste grupo. Selecione o ideal individualmente ou ative "Subdividir por FPS" e edite esse subgrupo.`,
                              `There are ${sameFpsCount} videos at ${fileFps} fps in this group. Pick the ideal setting individually or enable "Subdivide by FPS" and edit that subgroup.`,
                            )
                          : tr(
                              "Selecione o ideal para este vídeo individualmente.",
                              "Select the ideal setting for this video individually.",
                            );

                      if (effVid.rateMode === "vbr") {
                        const suggested = computeSuggestedVideoVbrKbps(
                          effOutLong,
                          effOutFps,
                          effVid.codecFamily,
                          bitrate?.kbps ?? null,
                        );
                        if (effVid.vbrKbps < Math.max(150, suggested * 0.68)) {
                          fpsAlertContent =
                            tr(
                              `Taxa de bits (${effVid.vbrKbps} kbps) muito baixa para ${fileFps} fps (sugerido ~${suggested} kbps).`,
                              `Bitrate (${effVid.vbrKbps} kbps) is too low for ${fileFps} fps (suggested ~${suggested} kbps).`,
                            ) + `\n\n${guidance}`;
                        } else if (effVid.vbrKbps > suggested * 1.48) {
                          fpsAlertContent =
                            tr(
                              `Taxa de bits (${effVid.vbrKbps} kbps) muito alta para ${fileFps} fps (sugerido ~${suggested} kbps).`,
                              `Bitrate (${effVid.vbrKbps} kbps) is too high for ${fileFps} fps (suggested ~${suggested} kbps).`,
                            ) + `\n\n${guidance}`;
                        }
                      } else if (effVid.rateMode === "crf") {
                        const effUsingGpu =
                          effVid.codecFamily !== "vp9" &&
                          effVid.preferGpu &&
                          matchingGpuEncoders(gpuEncoders, effVid.codecFamily).length > 0;
                        const crfZonesFile = getVideoCrfSliderZones(
                          effVid.codecFamily,
                          effUsingGpu,
                          effOutLong,
                        );
                        const fpsShift = effOutFps >= 48 ? -2 : effOutFps <= 25 ? 1 : 0;
                        const expectedCrf = Math.min(
                          crfZonesFile.rfMax,
                          Math.max(crfZonesFile.rfMin, crfZonesFile.idealCrf + fpsShift),
                        );
                        if (effVid.crfValue >= expectedCrf + 3) {
                          fpsAlertContent =
                            tr(
                              `CRF ${effVid.crfValue} pode ser muito alto (pouco bitrate) para ${fileFps} fps (ideal ~CRF ${expectedCrf}).`,
                              `CRF ${effVid.crfValue} may be too high (too little bitrate) for ${fileFps} fps (ideal ~CRF ${expectedCrf}).`,
                            ) + `\n\n${guidance}`;
                        } else if (effVid.crfValue <= expectedCrf - 3) {
                          fpsAlertContent =
                            tr(
                              `CRF ${effVid.crfValue} pode ser muito baixo (bitrate excessivo) para ${fileFps} fps (ideal ~CRF ${expectedCrf}).`,
                              `CRF ${effVid.crfValue} may be too low (excessive bitrate) for ${fileFps} fps (ideal ~CRF ${expectedCrf}).`,
                            ) + `\n\n${guidance}`;
                        }
                      }
                    }

                    const setMode = (nextMode: "global" | "custom" | "keep_original") => {
                      if (nextMode === modeState) return;
                      if (nextMode === "keep_original") {
                        onToggleFileIncluded(item.path, false);
                        return;
                      }
                      if (!item.included) {
                        onToggleFileIncluded(item.path, true);
                      }
                      if (nextMode === "global") {
                        setFileOverride(item.path, null);
                      } else if (!ov) {
                        if (cat === "Video") {
                          const batchGpus = matchingGpuEncoders(
                            gpuEncoders,
                            config.video.codecFamily,
                          );
                          const batchUsingGpu =
                            config.video.codecFamily !== "vp9" &&
                            config.video.preferGpu &&
                            batchGpus.length > 0;
                          const batchLongSide = batchRepresentativeVideoLongSide(
                            files,
                            config.video.scaleMode,
                            allowUpscale,
                          );
                          const batchIdealCrf = defaultCrf(
                            config.video.codecFamily,
                            batchUsingGpu,
                            batchLongSide,
                          );
                          const fileLongSide = effectiveVideoLongSide(
                            probeVideoLongSide(item.probe),
                            config.video.scaleMode,
                            allowUpscale,
                          );
                          const nextCrf =
                            config.video.crfValue === batchIdealCrf
                              ? defaultCrf(config.video.codecFamily, batchUsingGpu, fileLongSide)
                              : config.video.crfValue;
                          setFileOverride(item.path, {
                            video: { ...config.video, crfValue: nextCrf, enabled: true },
                          });
                        } else if (cat === "Audio") {
                          setFileOverride(item.path, {
                            audio: { ...config.audio, enabled: true },
                          });
                        } else if (cat === "Image") {
                          setFileOverride(item.path, {
                            image: {
                              ...config.image,
                              enabled: true,
                              ...(isAlreadyOptImg ? { keepOptimizedFormats: false } : {}),
                            },
                          });
                        }
                      }
                    };

                    return (
                      <div
                        key={item.path}
                        onDoubleClick={(e) => {
                          if (
                            e.target instanceof HTMLElement &&
                            e.target.closest("button, input, select, textarea, a, label")
                          ) {
                            return;
                          }
                          void openFileWithOs(item.path);
                        }}
                        className={`rounded-xl border p-3.5 space-y-3 transition-colors cursor-pointer ${
                          modeState === "custom"
                            ? "border-emerald-500/45 bg-emerald-500/5"
                            : modeState === "keep_original"
                              ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-80"
                              : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40"
                        }`}
                      >
                        {/* Top Row: Info + Estimate + 3-Way Mode Switch */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-2.5">
                            <MediaThumbnail path={item.path} category={cat} size="md" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                            <div className="min-w-0">
                              <div
                                className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate"
                                title={`${item.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}
                              >
                                {getBasename(item.path)}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                                <span>{formatBytes(orig)}</span>
                                {sortField === "date" && item.modifiedAtMs != null && (
                                  <time title={tr("Data de modificação", "Date modified")} dateTime={new Date(item.modifiedAtMs).toISOString()}>
                                    {dateFormat.format(item.modifiedAtMs)}
                                  </time>
                                )}
                                {metaSummary && <span title={item.probe.avif_density === "recompress" ? imagePreservationHint(item, tr) : undefined}>{metaSummary}</span>}
                                {cat === "Video" && fileFps != null && (
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                    <span>{fileFps} fps</span>
                                    {effectivePrimaryGroup === "resolution" && !effectiveSubdivideCross && (
                                      <span className="inline-flex size-3.5">
                                        {fpsAlertContent && (
                                          <HoverTooltip content={fpsAlertContent}>
                                            <AlertTriangle
                                              aria-label={tr("Ajuste FPS", "FPS alert")}
                                              className="size-3.5 text-amber-500 cursor-help"
                                            />
                                          </HoverTooltip>
                                        )}
                                      </span>
                                    )}
                                  </span>
                                )}
                                {bitrate && <span>{bitrate.total ? tr("Taxa média original (arquivo)", "Original average bitrate (file)") : tr("Taxa média original", "Original average bitrate")} {bitrate.kbps} kbps</span>}
                              </div>
                              <div className="flex min-h-4 items-center gap-x-1.5 whitespace-nowrap text-[11px] leading-4 text-slate-500 dark:text-zinc-400">
                                {itemEst && action === "convert" && !itemEst.passthrough && (
                                  <>
                                    <span>→</span>
                                    <span
                                      className={`truncate ${
                                        zeroGain
                                          ? "font-bold text-red-600 dark:text-red-400"
                                          : "font-semibold text-emerald-600 dark:text-emerald-400"
                                      }`}
                                    >
                                      ~{formatBytes(minB)} (
                                      {zeroGain
                                        ? minB > orig && orig > 0
                                          ? tr(
                                              `+${Math.round(((minB - orig) / orig) * 100)}% · sem ganho`,
                                              `+${Math.round(((minB - orig) / orig) * 100)}% · no gain`,
                                            )
                                          : tr("sem ganho", "no gain")
                                        : formatPercentSaved(orig, minB)})
                                    </span>
                                  </>
                                )}
                                {action === "convert" && !itemEst?.passthrough && (
                                  <span className="inline-grid shrink-0 whitespace-nowrap text-[10px] font-semibold leading-3">
                                    <span
                                      aria-hidden={!showSampled}
                                      className={`[grid-area:1/1] w-fit rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300 ${showSampled ? "" : "invisible"}`}
                                    >
                                      {tr("amostra real", "sampled")}
                                    </span>
                                    <span
                                      aria-hidden={!showSampling}
                                      className={`[grid-area:1/1] inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 ${showSampling ? "" : "invisible"}`}
                                    >
                                      <Loader2 className={`w-3 h-3 ${showSampling ? "animate-spin" : ""}`} />
                                      {tr("medindo...", "measuring...")}
                                    </span>
                                  </span>
                                )}
                                {(action !== "convert" || itemEst?.passthrough) && (
                                  <span className="truncate italic opacity-80">
                                    {action === "metadata" ? tr("só metadados", "metadata only")
                                      : action === "skip" ? tr("ignorado na saída", "skipped in output")
                                      : keepsEfficientMedia(item, config) ? tr("já eficiente · original mantido", "already efficient · original kept")
                                        : tr("original mantido", "original kept")}
                                  </span>
                                )}
                                {item.probe.avif_density === "sample" && item.included && action !== "convert" &&
                                  (ov?.image?.enabled ?? config.image.enabled) && (
                                  <AvifSampleButton item={item} config={config} disabled={disabled}
                                    key={JSON.stringify([item.modifiedAtMs, orig, config.mode, config.allowUpscale, config.cpuThreads, config.image, ov?.image])} />
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex w-fit max-w-full flex-wrap items-center gap-2">
                            {isAlreadyOptImg && (
                              <div className={item.included ? undefined : "invisible"}>
                                <HoverTooltip
                                  content={imagePreservationHint(item, tr)}
                                >
                                  <label className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      aria-label={imagePreservationLabel(item, tr)}
                                      disabled={disabled || !item.included}
                                      checked={effectiveKeepOpt}
                                      onChange={(e) => {
                                        const keep = e.target.checked;
                                        setFileOverride(item.path, {
                                          image: {
                                            ...config.image,
                                            ...(ov?.image ?? {}),
                                            enabled: true,
                                            keepOptimizedFormats: keep,
                                          },
                                        });
                                      }}
                                      className="accent-amber-500"
                                    />
                                    <span>
                                      {imagePreservationLabel(item, tr)}
                                    </span>
                                  </label>
                                </HoverTooltip>
                              </div>
                            )}

                            <div className="flex min-h-7 w-32 shrink-0 items-center justify-end">
                              {action !== "convert" && action !== "metadata" && (
                                <OriginalActionSelect
                                  item={item}
                                  fallback={config.originalAction}
                                  onChange={onOriginalAction}
                                  disabled={disabled}
                                />
                              )}

                              {!isFastAuto &&
                                onSampleSingleItem &&
                                action === "convert" &&
                                !itemEst?.passthrough && !itemEst?.is_exact_vbr && (
                                  <button
                                    type="button"
                                    disabled={disabled || isSamplingItem}
                                    onClick={() => void onSampleSingleItem(item)}
                                    title={tr(
                                      "Codifica um pequeno trecho desta mídia para medir o tamanho estimado com maior precisão.",
                                      "Encodes a short clip of this media item to measure the estimated size more accurately.",
                                    )}
                                    className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap px-1.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                  >
                                    {isSamplingItem ? (
                                      <>
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                        <span>{tr("Testando...", "Sampling...")}</span>
                                      </>
                                    ) : (
                                      <>
                                        <FlaskConical className="w-3 h-3" />
                                        <span>
                                          {itemEst?.is_sampled
                                            ? tr("Recalcular amostra", "Re-sample")
                                            : tr("Estimar amostra", "Sample estimate")}
                                        </span>
                                      </>
                                    )}
                                  </button>
                                )}
                            </div>

                            <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px] shrink-0">
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={modeState === "global"}
                                onClick={() => setMode("global")}
                                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer disabled:cursor-not-allowed ${
                                  modeState === "global"
                                    ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Global", "Global")}
                              </button>
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={modeState === "custom"}
                                onClick={() => setMode("custom")}
                                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer disabled:cursor-not-allowed ${
                                  modeState === "custom"
                                    ? "bg-emerald-600 text-white"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Personalizar", "Custom")}
                              </button>
                              <HoverTooltip
                                content={tr(
                                  `Não comprime esta mídia. Por padrão ela vai ${
                                    config.originalAction === "skip"
                                      ? "ser ignorada na saída"
                                      : "ser copiada como original para a saída"
                                  } conforme a opção global na aba Mídia (ou você pode escolher individualmente ao selecionar).`,
                                  `Does not compress this media item. By default it will be ${
                                    config.originalAction === "skip"
                                      ? "skipped in the output"
                                      : "copied as original to the output"
                                  } based on the global option in the Media tab (or you can override it per file).`,
                                )}
                              >
                                <button
                                  type="button"
                                  disabled={disabled}
                                  aria-pressed={modeState === "keep_original"}
                                  onClick={() => setMode("keep_original")}
                                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer disabled:cursor-not-allowed ${
                                    modeState === "keep_original"
                                      ? "bg-amber-500 text-slate-950"
                                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                  }`}
                                >
                                  {tr("Manter original", "Keep original")}
                                </button>
                              </HoverTooltip>
                            </div>
                          </div>
                        </div>

                        {/* Expanded Per-File Controls */}
                        {modeState === "custom" && cat === "Video" && (
                          <VideoPerFileControls
                            mode={config.mode}
                            video={{ ...config.video, ...(ov?.video ?? {}), enabled: true }}
                            sourceLongSide={probeVideoLongSide(item.probe)}
                            sourceFps={fileFps}
                            sourceKbps={bitrate?.kbps ?? null}
                            gpuEncoders={gpuEncoders}
                            allowUpscale={allowUpscale}
                            zeroGain={zeroGain}
                            disabled={disabled}
                            onUpdate={(patch) =>
                              setFileOverride(item.path, {
                                video: {
                                  ...config.video,
                                  ...(ov?.video ?? {}),
                                  ...patch,
                                  enabled: true,
                                },
                              })
                            }
                          />
                        )}

                        {modeState === "custom" && cat === "Audio" && (
                          <AudioPerFileControls
                            mode={config.mode}
                            audio={{ ...config.audio, ...(ov?.audio ?? {}), enabled: true }}
                            zeroGain={zeroGain}
                            disabled={disabled}
                            onUpdate={(patch) =>
                              setFileOverride(item.path, {
                                audio: {
                                  ...config.audio,
                                  ...(ov?.audio ?? {}),
                                  ...patch,
                                  enabled: true,
                                },
                              })
                            }
                          />
                        )}

                        {modeState === "custom" && cat === "Image" && (
                          <ImagePerFileControls
                            mode={config.mode}
                            image={{ ...config.image, ...(ov?.image ?? {}), enabled: true }}
                            allowUpscale={allowUpscale}
                            zeroGain={zeroGain}
                            disabled={disabled}
                            onUpdate={(patch) =>
                              setFileOverride(item.path, {
                                image: {
                                  ...config.image,
                                  ...(ov?.image ?? {}),
                                  ...patch,
                                  enabled: true,
                                },
                              })
                            }
                          />
                        )}
                      </div>
                    );
                  })}
                </Fragment>
              );
            });
          })()}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-zinc-400">
            {tr(
              `${customCount} arquivo(s) com configuração personalizada`,
              `${customCount} file(s) with custom configuration`,
            )}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
          >
            {tr("Concluir", "Done")}
          </button>
        </div>
      </div>
      {confirmReset && (
        <Modal title={tr("Restaurar ajustes por arquivo?", "Reset per-file settings?")} onClose={() => setConfirmReset(false)}>
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-paper p-6 shadow-xl dark:bg-zinc-900">
            <h3 className="font-bold">{tr("Restaurar ajustes por arquivo?", "Reset per-file settings?")}</h3>
            <p className="text-sm">{tr("Os ajustes personalizados serão removidos.", "Custom per-file settings will be cleared.")}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmReset(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-zinc-700">{tr("Cancelar", "Cancel")}</button>
              <button type="button" disabled={disabled} onClick={() => {
                onChange({ ...config, fileOverrides: {} });
                setConfirmReset(false);
              }} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white">{tr("Restaurar", "Reset")}</button>
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

function VideoPerFileControls({
  mode,
  video,
  sourceLongSide,
  sourceFps,
  sourceKbps,
  gpuEncoders,
  allowUpscale = false,
  zeroGain,
  disabled,
  onUpdate,
}: {
  mode: ConfigMode;
  video: MediaConfig["video"];
  sourceLongSide: number | null;
  sourceFps: number | null;
  sourceKbps: number | null;
  gpuEncoders: string[];
  allowUpscale?: boolean;
  zeroGain: boolean;
  disabled: boolean;
  onUpdate: (patch: Partial<MediaConfig["video"]>) => void;
}) {
  const { tr } = useI18n();
  const matchingGpus = matchingGpuEncoders(gpuEncoders, video.codecFamily);
  const isUsingGpu = video.codecFamily !== "vp9" && video.preferGpu && matchingGpus.length > 0;
  const effectiveLongSide = effectiveVideoLongSide(sourceLongSide, video.scaleMode, allowUpscale);
  const effectiveFps =
    video.maxFps != null ? Math.min(sourceFps ?? 30, video.maxFps) : (sourceFps ?? 30);
  const fileSuggestedVbr = computeSuggestedVideoVbrKbps(
    effectiveLongSide,
    effectiveFps,
    video.codecFamily,
    sourceKbps,
  );
  const crfZones = getVideoCrfSliderZones(video.codecFamily, isUsingGpu, effectiveLongSide);
  const clampedCrf = Math.min(crfZones.rfMax, Math.max(crfZones.rfMin, video.crfValue));
  const rfSliderValue = crfZones.rfMin + crfZones.rfMax - clampedCrf;
  const advanced = mode === "advanced";

  const scaleKind =
    video.scaleMode === "Original"
      ? "original"
      : video.scaleMode === "StepDown"
        ? "stepdown"
        : "max";
  const maxScaleClass: ScaleClass =
    typeof video.scaleMode === "object" && "MaxClass" in video.scaleMode
      ? video.scaleMode.MaxClass
      : "P1080";

  return (
    <div className="pt-2 border-t border-emerald-500/20 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
      <div className="space-y-2">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
            {tr("Formato de Vídeo", "Video Codec")}
          </label>
          <select
            aria-label={tr("Formato de vídeo", "Video codec")}
            disabled={disabled}
            value={video.codecFamily}
            onChange={(e) => {
              const nextFamily = e.target.value as VideoCodecFamily;
              const nextGpus = matchingGpuEncoders(gpuEncoders, nextFamily);
              const nextUsingGpu = nextFamily !== "vp9" && nextGpus.length > 0;
              onUpdate({
                codecFamily: nextFamily,
                preferGpu: nextUsingGpu,
                selectedGpuEncoder: nextGpus[0] ?? null,
                crfValue: defaultCrf(nextFamily, nextUsingGpu, effectiveLongSide),
                outputContainer:
                  nextFamily === "hevc" && video.outputContainer === "webm"
                    ? "auto"
                    : video.outputContainer,
              });
            }}
            className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5"
          >
            <option value="av1">AV1</option>
            {!PUBLIC_EDITION && <option value="hevc">H.265 / HEVC</option>}
            <option value="vp9">VP9</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label={tr("Escala de resolução", "Resolution scale")}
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
              const nextLongSide = effectiveVideoLongSide(sourceLongSide, nextScaleMode, allowUpscale);
              const nextIdealCrf = defaultCrf(video.codecFamily, isUsingGpu, nextLongSide);
              onUpdate({
                scaleMode: nextScaleMode,
                ...(video.crfValue === crfZones.idealCrf ? { crfValue: nextIdealCrf } : {}),
              });
            }}
            className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
          >
            <option value="original">{tr("Resolução original", "Original res")}</option>
            <option value="max">
              {allowUpscale
                ? tr("Resolução fixa (permite upscale)", "Fixed resolution (allows upscale)")
                : tr("Resolução personalizada", "Custom resolution")}
            </option>
            <option value="stepdown">{tr("Reduzir 1 degrau", "Step down 1 tier")}</option>
          </select>

          {scaleKind === "max" && (
            <select
              aria-label={tr("Limite de resolução", "Resolution limit")}
              disabled={disabled}
              value={maxScaleClass}
              onChange={(e) => {
                const nextScaleMode = { MaxClass: e.target.value as ScaleClass };
                const nextLongSide = effectiveVideoLongSide(
                  sourceLongSide,
                  nextScaleMode,
                  allowUpscale,
                );
                const nextIdealCrf = defaultCrf(video.codecFamily, isUsingGpu, nextLongSide);
                onUpdate({
                  scaleMode: nextScaleMode,
                  ...(video.crfValue === crfZones.idealCrf ? { crfValue: nextIdealCrf } : {}),
                });
              }}
              className="w-24 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
            >
              {SCALE_CLASSES.map((sc) => (
                <option key={sc.value} value={sc.value}>
                  {sc.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {advanced ? <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onUpdate({ rateMode: "crf" })}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                video.rateMode === "crf"
                  ? "bg-violet-600 text-white font-semibold"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              CRF
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onUpdate({ rateMode: "vbr" })}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                video.rateMode === "vbr"
                  ? "bg-violet-600 text-white font-semibold"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              VBR
            </button>
          </div>
          <span className="font-semibold text-violet-700 dark:text-violet-300">
            {video.rateMode === "crf" ? `CRF ${clampedCrf}` : `${video.vbrKbps} kbps`}
          </span>
        </div>

        {video.rateMode === "vbr" && (!isUsingGpu || (video.selectedGpuEncoder ?? matchingGpus[0])?.includes("nvenc")) && (
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={video.multipass} disabled={disabled} onChange={(e) => onUpdate({ multipass: e.target.checked })} />
            {isUsingGpu ? "Multipass" : tr("2 passagens", "2-pass")}
          </label>
        )}
        {video.rateMode === "crf" ? (
          <ZoneRangeSlider
            min={crfZones.min}
            max={crfZones.max}
            step={1}
            value={rfSliderValue}
            defaultValue={crfZones.idealValue}
            disabled={disabled}
            accent="violet"
            idealValue={crfZones.idealValue}
            idealRange={crfZones.idealRange}
            dangerLowEnd={crfZones.dangerLowEnd}
            dangerHighStart={crfZones.dangerHighStart}
            forceRed={zeroGain}
            idealLabel={`CRF ${crfZones.idealCrf} (Ideal)`}
            onChange={(val) => onUpdate({ crfValue: crfZones.rfMin + crfZones.rfMax - val })}
          />
        ) : (
          <ZoneRangeSlider
            min={150}
            max={50000}
            logarithmic
            step={50}
            value={video.vbrKbps}
            defaultValue={fileSuggestedVbr}
            disabled={disabled}
            accent="violet"
            idealValue={fileSuggestedVbr}
            idealLabel={tr(`Sugerido ~${fileSuggestedVbr} kbps`, `Suggested ~${fileSuggestedVbr} kbps`)}
            dangerHighStart={sourceKbps ?? undefined}
            forceRed={zeroGain}
            leftLabel="150 kbps"
            rightLabel="50.000 kbps"
            onChange={(val) => onUpdate({ vbrKbps: val })}
          />
        )}
      </div> : (
        <QualityPresets category="video" value={video.tier} disabled={disabled} onChange={(tier) => onUpdate({ tier })} />
      )}

      <div className="space-y-2">
        {advanced && <div className="grid grid-cols-2 gap-1.5">
          <select
            disabled={disabled}
            value={video.maxFps != null ? String(video.maxFps) : "original"}
            onChange={(e) =>
              onUpdate({ maxFps: e.target.value === "original" ? null : Number(e.target.value) })
            }
            className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
          >
            <option value="original">{tr("FPS Original", "Original FPS")}</option>
            {FPS_OPTIONS.map((fps) => (
              <option key={fps} value={String(fps)}>
                {fps} fps
              </option>
            ))}
          </select>

          <select
            disabled={disabled}
            value={video.outputContainer ?? "auto"}
            onChange={(e) => {
              const nextContainer = e.target.value as VideoOutputContainer;
              const nextAudioCodec =
                nextContainer === "webm" &&
                video.audioCodec &&
                video.audioCodec !== "auto" &&
                video.audioCodec !== "opus"
                  ? "opus"
                  : undefined;
              onUpdate({
                outputContainer: nextContainer,
                ...(nextAudioCodec ? { audioCodec: nextAudioCodec } : {}),
                ...(nextContainer === "webm" && (video.audioBitrateKbps ?? 0) > 192
                  ? { audioBitrateKbps: 192 }
                  : {}),
              });
            }}
            className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
          >
            <option value="auto">{tr("Contêiner Auto", "Auto container")}</option>
            <option value="mp4">.mp4</option>
            <option value="mkv">.mkv</option>
            {video.codecFamily !== "hevc" && <option value="webm">.webm</option>}
          </select>
        </div>}

        {advanced && <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label={tr("Áudio do vídeo", "Video audio codec")}
            disabled={disabled}
            value={
              video.outputContainer === "webm" &&
              video.audioCodec &&
              video.audioCodec !== "auto"
                ? "opus"
                : (video.audioCodec ?? "auto")
            }
            onChange={(e) => {
              const nextAudio = e.target.value as VideoAudioCodecChoice;
              const maxBitrate = nextAudio === "aac" || nextAudio === "mp3" ? 320 : 192;
              onUpdate({
                audioCodec: nextAudio,
                audioBitrateKbps:
                  nextAudio === "copy"
                    ? undefined
                    : video.audioBitrateKbps != null && video.audioBitrateKbps > maxBitrate
                      ? maxBitrate
                      : video.audioBitrateKbps,
              });
            }}
            className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
          >
            <option value="auto">{tr("Áudio Auto", "Auto audio")}</option>
            <option value="opus">{tr("Áudio Opus", "Opus audio")}</option>
            {!PUBLIC_EDITION && video.outputContainer !== "webm" && <option value="aac">{tr("Áudio AAC", "AAC audio")}</option>}
            {video.outputContainer !== "webm" && <option value="mp3">{tr("Áudio MP3", "MP3 audio")}</option>}
            {video.outputContainer !== "webm" && (
              <option value="copy">{tr("Copiar áudio", "Copy audio")}</option>
            )}
          </select>

          <select
            aria-label={tr("Bitrate do áudio do vídeo", "Video audio bitrate")}
            disabled={disabled || video.audioCodec === "copy"}
            value={
              video.audioCodec === "copy"
                ? "copy"
                : video.audioBitrateKbps != null
                  ? String(video.audioBitrateKbps)
                  : "auto"
            }
            onChange={(e) =>
              onUpdate({
                audioBitrateKbps:
                  e.target.value === "auto" || e.target.value === "copy"
                    ? undefined
                    : Number(e.target.value),
              })
            }
            className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5 disabled:opacity-50"
          >
            {video.audioCodec === "copy" ? (
              <option value="copy">{tr("Bitrate original", "Original bitrate")}</option>
            ) : (
              <>
                <option value="auto">{tr("Bitrate Auto", "Auto bitrate")}</option>
                <option value="64">64 kbps</option>
                <option value="96">96 kbps</option>
                <option value="128">128 kbps</option>
                <option value="160">160 kbps</option>
                <option value="192">192 kbps</option>
                {video.audioCodec !== "opus" &&
                  video.audioCodec !== "auto" &&
                  video.audioCodec != null &&
                  video.outputContainer !== "webm" && (
                    <>
                      <option value="256">256 kbps</option>
                      <option value="320">320 kbps</option>
                    </>
                  )}
              </>
            )}
          </select>
        </div>}

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-zinc-300">
          {video.codecFamily !== "vp9" && matchingGpus.length > 0 && (() => {
            const activeGpuEncoder =
              video.selectedGpuEncoder && matchingGpus.includes(video.selectedGpuEncoder)
                ? video.selectedGpuEncoder
                : matchingGpus[0];
            return (
              <>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={video.preferGpu}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      const nextUsingGpu = video.codecFamily !== "vp9" && checked && matchingGpus.length > 0;
                      const nextIdealCrf = defaultCrf(video.codecFamily, nextUsingGpu, effectiveLongSide);
                      onUpdate({
                        preferGpu: checked,
                        selectedGpuEncoder: checked ? activeGpuEncoder : video.selectedGpuEncoder,
                        ...(video.crfValue === crfZones.idealCrf ? { crfValue: nextIdealCrf } : {}),
                      });
                    }}
                    className="accent-violet-600"
                  />
                  <span>
                    {matchingGpus.length === 1 && activeGpuEncoder
                      ? tr(
                          `Usar GPU (${friendlyGpuName(activeGpuEncoder)})`,
                          `Use GPU (${friendlyGpuName(activeGpuEncoder)})`,
                        )
                      : tr("Usar GPU", "Use GPU")}
                  </span>
                </label>
                {matchingGpus.length > 1 && video.preferGpu && (
                  <select
                    aria-label={tr("Encoder GPU", "GPU encoder")}
                    disabled={disabled}
                    value={activeGpuEncoder}
                    onChange={(e) => onUpdate({ selectedGpuEncoder: e.target.value })}
                    className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:text-zinc-100"
                  >
                    {matchingGpus.map((enc) => (
                      <option key={enc} value={enc}>
                        {friendlyGpuName(enc)}
                      </option>
                    ))}
                  </select>
                )}
              </>
            );
          })()}
          {video.codecFamily === "av1" && matchingGpus.length === 0 && (
            <span className="text-[10px] text-slate-500 dark:text-zinc-400">
              {tr("AV1 via CPU · GPU AV1 indisponível", "AV1 via CPU · AV1 GPU unavailable")}
            </span>
          )}
          {advanced && <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              disabled={disabled}
              checked={video.denoise}
              onChange={(e) => onUpdate({ denoise: e.target.checked })}
              className="accent-violet-600"
            />
            <span>{tr("Antirruído", "Denoise")}</span>
          </label>}
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              disabled={disabled}
              checked={video.stripMetadata}
              onChange={(e) => onUpdate({ stripMetadata: e.target.checked })}
              className="accent-violet-600"
            />
            <span>{tr("Excluir metadados", "Strip metadata")}</span>
          </label>
        </div>
      </div>
    </div>
  );
}

function AudioPerFileControls({
  mode,
  audio,
  zeroGain,
  disabled,
  onUpdate,
}: {
  mode: ConfigMode;
  audio: MediaConfig["audio"];
  zeroGain: boolean;
  disabled: boolean;
  onUpdate: (patch: Partial<MediaConfig["audio"]>) => void;
}) {
  const { tr } = useI18n();
  const codec: AudioCodecChoice = audio.codec ?? (audio.useLegacyMp3 ? "mp3" : "opus");
  const zones = getAudioSliderZones(codec);
  const clamped = Math.min(zones.max, Math.max(zones.min, audio.bitrateKbps ?? zones.idealValue));

  return (
    <div className="pt-2 border-t border-emerald-500/20 grid grid-cols-1 md:grid-cols-3 gap-3 items-center text-xs">
      <select
        aria-label={tr("Formato de áudio", "Audio codec")}
        disabled={disabled}
        value={codec}
        onChange={(e) => {
          const next = e.target.value as AudioCodecChoice;
          const nextZones = getAudioSliderZones(next);
          onUpdate({
            codec: next,
            useLegacyMp3: next === "mp3",
            bitrateKbps: Math.min(nextZones.max, Math.max(nextZones.min, clamped)),
          });
        }}
        className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5"
      >
        <option value="opus">Opus</option>
        <option value="mp3">MP3</option>
      </select>

      {mode === "basic" ? (
        <QualityPresets category="audio" codec={codec} value={audio.tier} disabled={disabled} onChange={(tier) => onUpdate({ tier })} />
      ) : <div className="space-y-1">
        <div className="flex justify-between">
          <span className="text-slate-600 dark:text-zinc-300">{tr("Bitrate", "Bitrate")}</span>
          <span className="font-semibold text-yellow-700 dark:text-yellow-300">{clamped} kbps</span>
        </div>
        <ZoneRangeSlider
          min={zones.min}
          max={zones.max}
          step={zones.step}
          value={clamped}
          defaultValue={zones.idealValue}
          disabled={disabled}
          accent="yellow"
          idealValue={zones.idealValue}
          idealRange={zones.idealRange}
          dangerLowEnd={zones.dangerLowEnd}
          dangerHighStart={zones.dangerHighStart}
          forceRed={zeroGain}
          idealLabel={`${zones.idealValue}k (Ideal)`}
          onChange={(val) => onUpdate({ bitrateKbps: val })}
        />
      </div>}

      <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600 dark:text-zinc-300">
        <input
          type="checkbox"
          disabled={disabled}
          checked={audio.stripMetadata}
          onChange={(e) => onUpdate({ stripMetadata: e.target.checked })}
          className="accent-yellow-500"
        />
        <span>{tr("Excluir metadados", "Strip metadata")}</span>
      </label>
    </div>
  );
}

function ImagePerFileControls({
  mode,
  image,
  allowUpscale = false,
  zeroGain,
  disabled,
  onUpdate,
}: {
  mode: ConfigMode;
  image: MediaConfig["image"];
  allowUpscale?: boolean;
  zeroGain: boolean;
  disabled: boolean;
  onUpdate: (patch: Partial<MediaConfig["image"]>) => void;
}) {
  const { tr } = useI18n();
  const codec: ImageCodecChoice = image.codec ?? (image.useLegacyWebp ? "webp" : "avif");
  const zones = getImageSliderZones(codec);
  const lossless =
    codec === "avif" && (Boolean(image.avifLossless) || (image.quality ?? 0) >= 100);
  const clampedQ = lossless
    ? 100
    : Math.min(
        zones.max,
        Math.max(zones.min, image.quality ?? defaultImageQualityForCodec(codec)),
      );
  const scaleMode = image.scaleMode ?? "Original";
  const pixelCeiling = imagePixelCeiling(scaleMode);
  const scaleKind =
    pixelCeiling !== null ? "pixels" :
      scaleMode === "Original" ? "original" : scaleMode === "StepDown" ? "stepdown" : "max";
  const maxScaleClass: ScaleClass =
    typeof scaleMode === "object" && "MaxClass" in scaleMode ? scaleMode.MaxClass : "P1080";

  return (
    <div className="pt-2 border-t border-emerald-500/20 grid grid-cols-1 md:grid-cols-3 gap-3 items-center text-xs">
      <div className="space-y-2">
        <select
          aria-label={tr("Formato de imagem", "Image codec")}
          disabled={disabled}
          value={codec}
          onChange={(e) => {
            const next = e.target.value as ImageCodecChoice;
            onUpdate({
              codec: next,
              useLegacyWebp: next === "webp",
              quality: defaultImageQualityForCodec(next),
              avifLossless: false,
            });
          }}
          className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5"
        >
          <option value="avif">AVIF</option>
          <option value="webp">WebP</option>
          <option value="jpeg">JPEG</option>
          <option value="png">PNG</option>
        </select>

        <div className="flex items-center gap-2">
          <select
            aria-label={tr("Escala de resolução da imagem", "Image resolution scale")}
            disabled={disabled}
            value={scaleKind}
            onChange={(e) => {
              const v = e.target.value;
              const nextScaleMode =
                v === "pixels"
                  ? { MaxPixels: DEFAULT_IMAGE_PIXEL_CEILING }
                  : v === "original"
                  ? "Original"
                  : v === "stepdown"
                    ? "StepDown"
                    : { MaxClass: maxScaleClass };
              onUpdate({ scaleMode: nextScaleMode });
            }}
            className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
          >
            <option value="original">{tr("Resolução original", "Original res")}</option>
            <option value="max">
              {allowUpscale
                ? tr("Resolução fixa (permite upscale)", "Fixed resolution (allows upscale)")
                : tr("Resolução personalizada", "Custom resolution")}
            </option>
            <option value="stepdown">{tr("Reduzir 1 degrau", "Step down 1 tier")}</option>
            <option value="pixels">{tr("Limitar lado maior em pixels", "Limit longest side in pixels")}</option>
          </select>

          {scaleKind === "max" && (
            <select
              aria-label={tr("Limite de resolução da imagem", "Image resolution limit")}
              disabled={disabled}
              value={maxScaleClass}
              onChange={(e) => {
                onUpdate({ scaleMode: { MaxClass: e.target.value as ScaleClass } });
              }}
              className="w-24 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2 py-1.5"
            >
              {SCALE_CLASSES.map((sc) => (
                <option key={sc.value} value={sc.value}>
                  {sc.label}
                </option>
              ))}
            </select>
          )}
        </div>
        {pixelCeiling !== null && (
          <ImagePixelCeilingInput value={pixelCeiling} disabled={disabled}
            onChange={(pixels) => onUpdate({ scaleMode: { MaxPixels: pixels } })} />
        )}
        {codec === "png" && (
          <PngColorControls bits={image.pngColorBits} disabled={disabled} onChange={(pngColorBits) => onUpdate({ pngColorBits })} />
        )}
      </div>

      {mode === "basic" ? (
        <QualityPresets category="image" codec={codec} value={image.tier} disabled={disabled} onChange={(tier) => onUpdate({ tier })} />
      ) : (
        <div className="space-y-1">
          <div className="flex justify-between gap-2">
            <span className="text-slate-600 dark:text-zinc-300">
              {codec === "png" ? tr("Nível Zlib", "Zlib level") : tr("Qualidade", "Quality")}
            </span>
            <span
              className={`font-semibold ${
                lossless ? "text-amber-600 dark:text-amber-300" : "text-sky-700 dark:text-sky-300"
              }`}
            >
              {lossless
                ? tr("100 · Lossless (sem perdas)", "100 · Lossless")
                : codec === "png"
                  ? `${tr("Nível", "Level")} ${clampedQ}`
                  : `Q ${clampedQ}`}
            </span>
          </div>
          <ZoneRangeSlider
            min={zones.min}
            max={zones.max}
            step={zones.step}
            value={clampedQ}
            defaultValue={zones.idealValue}
            disabled={disabled}
            accent="sky"
            idealValue={zones.idealValue}
            idealRange={zones.idealRange}
            dangerLowEnd={zones.dangerLowEnd}
            dangerHighStart={zones.dangerHighStart}
            forceRed={zeroGain}
            idealLabel={
              codec === "png"
                ? tr(`Nível ${zones.idealValue} (Ideal)`, `Level ${zones.idealValue} (Ideal)`)
                : `Q ${zones.idealValue} (Ideal)`
            }
            rightLabel={codec === "avif" ? tr("100 · Lossless", "100 · Lossless") : undefined}
            onChange={(val) =>
              onUpdate({
                quality: val,
                avifLossless: codec === "avif" ? val >= 100 : false,
              })
            }
          />
          {lossless && (
            <HoverTooltip
              content={tr(
                "AVIF Lossless (100% sem perdas de pixels, inclusive em GIFs animados). Arquivos sem perdas comprimem bem menos e JPGs podem ficar maiores que o original.",
                "AVIF Lossless (zero pixel loss, including animated GIFs). Lossless files achieve much smaller savings and JPGs may become larger than original.",
              )}
            >
              <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 cursor-help">
                <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                <span>{tr("Sem perdas ativo (passe o mouse)", "Lossless active (hover)")}</span>
              </div>
            </HoverTooltip>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-zinc-300">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            disabled={disabled}
            checked={image.stripMetadata}
            onChange={(e) => onUpdate({ stripMetadata: e.target.checked })}
            className="accent-sky-600"
          />
          <span>{tr("Excluir metadados", "Strip metadata")}</span>
        </label>
      </div>
    </div>
  );
}
