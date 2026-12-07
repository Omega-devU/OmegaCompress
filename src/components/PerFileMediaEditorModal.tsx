import { PUBLIC_EDITION } from "../utils/edition";
import {
  analyzeVideoBatchHomogeneity,
  batchRepresentativeVideoLongSide,
  computeSuggestedVideoVbrKbps,
  DEFAULT_IMAGE_PIXEL_CEILING,
  defaultCrf,
  defaultImageSpeedForCodec,
  effectiveVideoLongSide,
  formatVideoCodecLabel,
  getLowerExtension,
  getVideoPresetSpec,
  isAlreadyOptimizedImageFormat,
  isAnimatedImageItem,
  imagePreservationHint,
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
  supportsAnimatedImageControls,
} from "../utils/media";
import { AnimatedImageControls } from "./AnimatedImageControls";
import { ImagePixelCeilingInput } from "./ImagePixelCeilingInput";
import { PngColorControls } from "./PngColorControls";
import { HoverTooltip } from "./HoverTooltip";
import { MediaThumbnail } from "./MediaThumbnail";
import { ChangeOriginalAction, OriginalActionSelect } from "./OriginalActionSelect";
import { Modal } from "./Modal";
import { QualityPresets } from "./QualityPresets";
import { ResetButton } from "./ResetButton";
import { SlidingPillTrack } from "./SlidingPillTrack";
import {
  AlertTriangle,
  ArrowDownZA,
  ArrowUpAZ,
  Check,
  CheckSquare,
  ChevronDown,
  FlaskConical,
  HelpCircle,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { ImageFormatWarning } from "./ImageFormatWarning";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getModalScrollMemory,
  getModalViewSettings,
  saveModalCollapsedKeys,
  saveModalScrollMemory,
  saveModalViewSettings,
  type PrimaryGroupMode,
  type SortDir,
  type SortField,
} from "../utils/modalScrollMemory";
import { friendlyGpuName, matchingGpuEncoders, openFileWithOs, sampleEstimateSingle } from "../api";
import { useI18n } from "../i18n";
import {
  AudioCodecChoice,
  BatchEstimate,
  Category,
  ConfigMode,
  FileMediaOverride,
  ImageCodecChoice,
  ImageDenoiseLevel,
  InputFileItem,
  ItemEstimate,
  MediaConfig,
  OriginalAction,
  ScaleClass,
  VideoAudioCodecChoice,
  VideoCodecFamily,
  VideoOutputContainer,
} from "../types";
import { formatBytes, formatPercentSaved, getBasename } from "../utils/format";
import {
  getAudioSliderZones,
  getImageSliderZones,
  getImageSpeedSliderZones,
  getVideoCrfSliderZones,
  ZoneRangeSlider,
} from "./ZoneRangeSlider";

interface PerFileMediaEditorModalProps {
  open: boolean;
  onClose: () => void;
  initialPrimaryGroup?: "resolution" | "fps" | null;
  filter?: CategoryFilter;
  onChangeFilter?: (next: CategoryFilter) => void;
  files: InputFileItem[];
  gpuEncoders: string[];
  config: MediaConfig;
  onChange: (next: MediaConfig) => void;
  onOriginalAction: ChangeOriginalAction;
  onToggleFileIncluded: (path: string, included: boolean) => void;
  onSetPathsIncluded?: (paths: string[], included: boolean, originalAction?: OriginalAction) => void;
  onRemovePaths?: (paths: string[]) => void;
  onMultiSelectStateChange?: (active: boolean, selectedPaths: string[]) => void;
  onRequestConfirm?: (request: {
    title: string;
    description: string;
    confirmLabel?: string;
    destructive?: boolean;
    action: () => void;
  }) => void;
  estimate: BatchEstimate | null;
  estimating?: boolean;
  onSampleSingleItem?: (item: InputFileItem) => Promise<void>;
  samplingItemPaths?: ReadonlySet<string>;
  disabled?: boolean;
}

type CategoryFilter = "all" | "Video" | "Audio" | "Image";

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
  filter: controlledFilter,
  onChangeFilter,
  files,
  gpuEncoders,
  config,
  onChange,
  onOriginalAction,
  onToggleFileIncluded,
  onSetPathsIncluded,
  onRemovePaths,
  onMultiSelectStateChange,
  onRequestConfirm,
  estimate,
  estimating = false,
  onSampleSingleItem,
  samplingItemPaths,
  disabled = false,
}: PerFileMediaEditorModalProps) {
  const { tr, lang } = useI18n();
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>(() => getModalViewSettings("media")?.sortField ?? "added");
  const [sortDir, setSortDir] = useState<SortDir>(() => getModalViewSettings("media")?.sortDir ?? "asc");
  const [separateByType, setSeparateByType] = useState(() => getModalViewSettings("media")?.separateByType ?? true);
  const [separateAnimated, setSeparateAnimated] = useState(() => getModalViewSettings("media")?.separateAnimated ?? false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(getModalScrollMemory("media")?.collapsedKeys ?? []),
  );

  useEffect(() => {
    saveModalCollapsedKeys("media", collapsedGroups);
  }, [collapsedGroups]);
  const [primaryGroup, setPrimaryGroup] = useState<PrimaryGroupMode>(() =>
    initialPrimaryGroup ?? getModalViewSettings("media")?.primaryGroup ?? null);
  const [subdivideCross, setSubdivideCross] = useState(() =>
    Boolean(initialPrimaryGroup) || (getModalViewSettings("media")?.subdivideCross ?? false));
  const [subdivideExactDims, setSubdivideExactDims] = useState(() => getModalViewSettings("media")?.subdivideExactDims ?? false);
  useEffect(() => {
    if (!open) return;
    saveModalViewSettings("media", {
      sortField, sortDir, separateByType, separateAnimated, primaryGroup, subdivideCross, subdivideExactDims,
    });
  }, [open, sortField, sortDir, separateByType, separateAnimated, primaryGroup, subdivideCross, subdivideExactDims]);
  const [openGroupEditKey, setOpenGroupEditKey] = useState<string | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [bulkCustomizeOpen, setBulkCustomizeOpen] = useState(false);
  const [hasMultiSelectChanges, setHasMultiSelectChanges] = useState(false);
  const multiSelectSnapshotRef = useRef<{
    config: MediaConfig;
    includedState: Map<string, { included: boolean; originalAction?: OriginalAction }>;
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetAllSpinning, setResetAllSpinning] = useState(false);
  const [resetAllSpinKey, setResetAllSpinKey] = useState(0);
  const resetAllTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [spinningGroupKey, setSpinningGroupKey] = useState<string | null>(null);
  const [groupSpinKey, setGroupSpinKey] = useState(0);
  const groupSpinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [renderBudget, setRenderBudget] = useState(() =>
    Math.max(50, getModalScrollMemory("media")?.renderBudget ?? 50),
  );
  const renderBudgetRef = useRef(renderBudget);
  renderBudgetRef.current = renderBudget;
  const pendingJumpBottomRef = useRef<ScrollBehavior | null>(null);

  useEffect(() => {
    return () => {
      if (resetAllTimerRef.current) clearTimeout(resetAllTimerRef.current);
      if (groupSpinTimerRef.current) clearTimeout(groupSpinTimerRef.current);
    };
  }, []);

  function triggerResetAllSpin() {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    if (resetAllTimerRef.current) clearTimeout(resetAllTimerRef.current);
    setResetAllSpinning(true);
    setResetAllSpinKey((k) => k + 1);
    resetAllTimerRef.current = setTimeout(() => {
      setResetAllSpinning(false);
      resetAllTimerRef.current = null;
    }, 420);
  }

  function triggerGroupSpin(groupKey: string) {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    if (groupSpinTimerRef.current) clearTimeout(groupSpinTimerRef.current);
    setSpinningGroupKey(groupKey);
    setGroupSpinKey((k) => k + 1);
    groupSpinTimerRef.current = setTimeout(() => {
      setSpinningGroupKey(null);
      groupSpinTimerRef.current = null;
    }, 420);
  }
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const estimateByPath = useMemo(() => new Map(estimate?.items.map((item) => [item.path, item])), [estimate]);
  const [localFilter, setLocalFilter] = useState<CategoryFilter>("all");
  const rawFilter = controlledFilter ?? localFilter;
  const setFilter = (next: CategoryFilter) => {
    setLocalFilter(next);
    onChangeFilter?.(next);
  };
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

  const filesRef = useRef(files);
  filesRef.current = files;
  const configRef = useRef(config);
  configRef.current = config;
  const multiSelectModeRef = useRef(multiSelectMode);
  multiSelectModeRef.current = multiSelectMode;

  const captureMultiSelectSnapshot = () => {
    const includedState = new Map<string, { included: boolean; originalAction?: OriginalAction }>();
    for (const f of filesRef.current) {
      if (f.probe.category !== "Other") {
        includedState.set(f.path, { included: f.included, originalAction: f.originalAction });
      }
    }
    multiSelectSnapshotRef.current = {
      config: {
        ...configRef.current,
        fileOverrides: configRef.current.fileOverrides
          ? { ...configRef.current.fileOverrides }
          : undefined,
      },
      includedState,
    };
  };

  const enterMultiSelect = (initialPath?: string) => {
    if (!multiSelectModeRef.current) {
      captureMultiSelectSnapshot();
      setHasMultiSelectChanges(false);
      setMultiSelectMode(true);
    }
    if (initialPath) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        next.add(initialPath);
        return next;
      });
      setSelectionAnchor(initialPath);
    }
  };

  const cancelMultiSelect = () => {
    const snap = multiSelectSnapshotRef.current;
    if (snap) {
      onChange(snap.config);
      const restoreTrue: string[] = [];
      const restoreFalseDefault: string[] = [];
      const restoreFalseSkip: string[] = [];
      for (const f of filesRef.current) {
        if (f.probe.category === "Other") continue;
        const orig = snap.includedState.get(f.path);
        if (!orig) continue;
        if (f.included !== orig.included || f.originalAction !== orig.originalAction) {
          if (orig.included) {
            restoreTrue.push(f.path);
            if (f.originalAction !== orig.originalAction) {
              onOriginalAction(f.path, orig.originalAction);
            }
          } else if (orig.originalAction === "skip") {
            restoreFalseSkip.push(f.path);
          } else {
            restoreFalseDefault.push(f.path);
            if (orig.originalAction !== undefined) {
              onOriginalAction(f.path, orig.originalAction);
            }
          }
        }
      }
      if (onSetPathsIncluded) {
        if (restoreTrue.length > 0) onSetPathsIncluded(restoreTrue, true);
        if (restoreFalseDefault.length > 0) onSetPathsIncluded(restoreFalseDefault, false, undefined);
        if (restoreFalseSkip.length > 0) onSetPathsIncluded(restoreFalseSkip, false, "skip");
      } else {
        for (const p of restoreTrue) onToggleFileIncluded(p, true);
        for (const p of restoreFalseDefault) onToggleFileIncluded(p, false);
        for (const p of restoreFalseSkip) {
          onToggleFileIncluded(p, false);
          onOriginalAction(p, "skip");
        }
      }
    }
    multiSelectSnapshotRef.current = null;
    setHasMultiSelectChanges(false);
    setBulkCustomizeOpen(false);
    setSelectedPaths(new Set());
    setSelectionAnchor(null);
    setMultiSelectMode(false);
  };

  const applyMultiSelect = () => {
    multiSelectSnapshotRef.current = null;
    setHasMultiSelectChanges(false);
    setBulkCustomizeOpen(false);
    setSelectedPaths(new Set());
    setSelectionAnchor(null);
    setMultiSelectMode(false);
  };

  useEffect(() => {
    const onSelectEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string; path?: string }>).detail;
      if (!detail || detail.scope !== "media-modal" || !detail.path) return;
      enterMultiSelect(detail.path);
    };
    const onCancelEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string | null }>).detail;
      if (detail?.scope !== "media-modal") return;
      cancelMultiSelect();
    };
    window.addEventListener("omega:select-file", onSelectEvent);
    window.addEventListener("omega:cancel-selection", onCancelEvent);
    return () => {
      window.removeEventListener("omega:select-file", onSelectEvent);
      window.removeEventListener("omega:cancel-selection", onCancelEvent);
    };
  }, []);

  useEffect(() => {
    onMultiSelectStateChange?.(open && multiSelectMode, Array.from(selectedPaths));
    return () => {
      onMultiSelectStateChange?.(false, []);
    };
  }, [open, multiSelectMode, selectedPaths, onMultiSelectStateChange]);

  useEffect(() => {
    if (selectedPaths.size === 0) return;
    const present = new Set(files.map((f) => f.path));
    let changed = false;
    const next = new Set<string>();
    for (const p of selectedPaths) {
      if (present.has(p)) next.add(p);
      else changed = true;
    }
    if (changed) setSelectedPaths(next);
  }, [files, selectedPaths]);

  useEffect(() => {
    if (!open || !multiSelectMode) {
      multiSelectSnapshotRef.current = null;
      setHasMultiSelectChanges(false);
      setSelectedPaths(new Set());
      setSelectionAnchor(null);
      setBulkCustomizeOpen(false);
    }
  }, [open, multiSelectMode]);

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

  const hasAnimatedImages = useMemo(
    () => mediaFiles.some((f) => isAnimatedImageItem(f)),
    [mediaFiles],
  );

  const filter: CategoryFilter =
    rawFilter !== "all" && counts[rawFilter] === 0 ? "all" : rawFilter;

  const filteredFiles = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    const matched: {
      file: InputFileItem;
      idx: number;
      basename: string;
      ext: string;
      animated: boolean;
      resRank: number;
      exactArea: number;
      fps: number;
    }[] = [];

    for (let idx = 0; idx < mediaFiles.length; idx++) {
      const file = mediaFiles[idx];
      if (filter !== "all" && file.probe.category !== filter) continue;
      const basename = getBasename(file.path);
      if (search && !basename.toLocaleLowerCase().includes(search)) continue;
      const dims = probeMediaDimensions(file.probe);
      matched.push({
        file,
        idx,
        basename,
        ext: getLowerExtension(file.path),
        animated: isAnimatedImageItem(file),
        resRank: dims ? resolutionTierRank(dims.longSide) : 0,
        exactArea: dims ? dims.width * dims.height : 0,
        fps: file.probe.category === "Video" ? (probeVideoFps(file.probe) ?? 0) : -1,
      });
    }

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
      }

      // Optional animated vs static image split
      if (separateAnimated && a.probe.category === "Image" && b.probe.category === "Image") {
        if (leftWrap.animated !== rightWrap.animated) {
          return leftWrap.animated ? -1 : 1;
        }
      }

      if (separateByType && leftWrap.ext !== rightWrap.ext) {
        const extDiff = byName.compare(leftWrap.ext, rightWrap.ext);
        if (extDiff !== 0) return extDiff;
      }

      // 2. Optional Resolution / FPS primary grouping & cross subdivision
      if (primaryGroup === "resolution") {
        if (leftWrap.resRank !== rightWrap.resRank) return rightWrap.resRank - leftWrap.resRank;
        if (subdivideExactDims && leftWrap.exactArea !== rightWrap.exactArea) {
          return rightWrap.exactArea - leftWrap.exactArea;
        }
        if (subdivideCross && leftWrap.fps !== rightWrap.fps) return rightWrap.fps - leftWrap.fps;
      } else if (primaryGroup === "fps") {
        if (leftWrap.fps !== rightWrap.fps) return rightWrap.fps - leftWrap.fps;
        if (subdivideCross && leftWrap.resRank !== rightWrap.resRank) {
          return rightWrap.resRank - leftWrap.resRank;
        }
        if (subdivideExactDims && leftWrap.exactArea !== rightWrap.exactArea) {
          return rightWrap.exactArea - leftWrap.exactArea;
        }
      }

      // 3. Sort criterion within group
      const names = byName.compare(leftWrap.basename, rightWrap.basename);
      switch (sortField) {
        case "added":
          return (leftWrap.idx - rightWrap.idx) * dirSign;
        case "compress": {
          const incDiff = (a.included ? 0 : 1) - (b.included ? 0 : 1);
          return incDiff * dirSign || names;
        }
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
    separateAnimated,
    primaryGroup,
    subdivideCross,
    subdivideExactDims,
    locale,
  ]);

  const showFpsOptions = filter !== "Image" && counts.Video > 0;
  const showAnimatedOption =
    filter === "Image" || (filter === "all" && hasAnimatedImages);
  const effectiveSeparateAnimated = showAnimatedOption && separateAnimated;
  const effectivePrimaryGroup: PrimaryGroupMode =
    !showFpsOptions && primaryGroup === "fps" ? null : primaryGroup;
  const effectiveSubdivideCross =
    effectivePrimaryGroup === "resolution" ? (showFpsOptions && subdivideCross) : subdivideCross;

  const groups = useMemo(() => {
    const out: { key: string; label: string | null; items: InputFileItem[] }[] = [];
    for (const item of filteredFiles) {
      let label: string | null = null;
      if (separateByType || effectiveSeparateAnimated || effectivePrimaryGroup !== null) {
        const parts: string[] = [];
        if (separateByType) {
          const ext = getLowerExtension(item.path).toUpperCase();
          const cat =
            item.probe.category === "Video"
              ? tr("Vídeo", "Video")
              : item.probe.category === "Audio"
                ? tr("Áudio", "Audio")
                : tr("Imagem", "Image");
          parts.push(ext ? `${cat} · ${ext}` : cat);
        }
        if (effectiveSeparateAnimated && item.probe.category === "Image") {
          parts.push(
            isAnimatedImageItem(item)
              ? tr("Animada", "Animated")
              : tr("Estática", "Static"),
          );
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
        label = parts.join(" · ");
      }

      const last = out[out.length - 1];
      if (!last || last.label !== label) {
        out.push({
          key: `${label ?? "all"}::${out.length}`,
          label,
          items: [item],
        });
      } else {
        last.items.push(item);
      }
    }
    return out;
  }, [
    filteredFiles,
    separateByType,
    effectiveSeparateAnimated,
    effectivePrimaryGroup,
    effectiveSubdivideCross,
    subdivideExactDims,
    lang,
    tr,
  ]);

  const didFilterMountRef = useRef(false);
  useEffect(() => {
    if (!didFilterMountRef.current) {
      didFilterMountRef.current = true;
      return;
    }
    setRenderBudget(50);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      saveModalScrollMemory("media", 0, 50);
    }
  }, [
    query,
    filter,
    sortField,
    sortDir,
    separateByType,
    effectiveSeparateAnimated,
    effectivePrimaryGroup,
    effectiveSubdivideCross,
    subdivideExactDims,
  ]);

  useEffect(() => {
    if (!multiSelectMode) return;
    const visibleSet = new Set(filteredFiles.map((f) => f.path));
    setSelectedPaths((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const p of prev) {
        if (visibleSet.has(p)) next.add(p);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setSelectionAnchor((prev) => (prev && visibleSet.has(prev) ? prev : null));
  }, [multiSelectMode, filteredFiles]);

  useLayoutEffect(() => {
    if (!open) return;
    const saved = getModalScrollMemory("media");
    const el = scrollContainerRef.current;
    if (!el || !saved) return;
    el.scrollTop = saved.scrollTop;
    const raf = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = saved.scrollTop;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useLayoutEffect(() => {
    const behavior = pendingJumpBottomRef.current;
    if (!behavior) return;
    pendingJumpBottomRef.current = null;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, [renderBudget, filteredFiles.length]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onJumpBottom = (event: Event) => {
      event.preventDefault();
      const behavior =
        (event as CustomEvent<{ behavior?: ScrollBehavior }>).detail?.behavior ?? "smooth";
      if (renderBudgetRef.current >= filteredFiles.length) {
        el.scrollTo({ top: el.scrollHeight, behavior });
        return;
      }
      pendingJumpBottomRef.current = behavior;
      setRenderBudget(filteredFiles.length);
    };
    el.addEventListener("omega:scroll-jump-bottom", onJumpBottom);
    return () => {
      el.removeEventListener("omega:scroll-jump-bottom", onJumpBottom);
      if (el.clientHeight > 0) {
        saveModalScrollMemory("media", el.scrollTop, renderBudgetRef.current);
      }
    };
  }, [filteredFiles.length]);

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

  const allowUpscale = Boolean(config.allowUpscale);

  const selectedList = Array.from(selectedPaths);
  const filteredByPath = new Map(filteredFiles.map((f) => [f.path, f]));
  const selectedItems = selectedList
    .map((p) => filteredByPath.get(p) ?? mediaFiles.find((f) => f.path === p))
    .filter((f): f is InputFileItem => Boolean(f));
  const selectedCategories = new Set(selectedItems.map((f) => f.probe.category));
  const singleSelectedCategory =
    selectedItems.length > 0 && selectedCategories.size === 1
      ? selectedItems[0].probe.category
      : null;

  function setBatchIncluded(paths: string[], included: boolean, originalAction?: OriginalAction) {
    if (disabled || paths.length === 0) return;
    if (onSetPathsIncluded) {
      onSetPathsIncluded(paths, included, originalAction);
      return;
    }
    for (const p of paths) {
      onToggleFileIncluded(p, included);
      if (originalAction !== undefined) onOriginalAction(p, originalAction);
    }
  }

  function toggleRowSelected(path: string, shiftKey: boolean) {
    if (!shiftKey || !selectionAnchor) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
      setSelectionAnchor(path);
      return;
    }
    const anchorIdx = filteredFiles.findIndex((f) => f.path === selectionAnchor);
    const targetIdx = filteredFiles.findIndex((f) => f.path === path);
    if (anchorIdx < 0 || targetIdx < 0) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        next.add(path);
        return next;
      });
      setSelectionAnchor(path);
      return;
    }
    const [from, to] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
    const shouldAdd = !selectedPaths.has(path);
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (let i = from; i <= to; i++) {
        if (shouldAdd) next.add(filteredFiles[i].path);
        else next.delete(filteredFiles[i].path);
      }
      return next;
    });
    setSelectionAnchor(path);
  }

  function requestRemoveSelected() {
    if (disabled || !onRemovePaths || selectedItems.length === 0) return;
    const paths = selectedItems.map((i) => i.path);
    const count = paths.length;
    const perform = () => {
      onRemovePaths(paths);
      setSelectedPaths(new Set());
      setSelectionAnchor(null);
      setBulkCustomizeOpen(false);
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title:
          count === 1
            ? tr("Remover 1 mídia do lote?", "Remove 1 media item from the batch?")
            : tr(`Remover ${count} mídias do lote?`, `Remove ${count} media items from the batch?`),
        description: tr(
          "Os arquivos selecionados sairão completamente da fila do programa. Os arquivos originais no disco não serão alterados nem excluídos.",
          "Selected files will be removed completely from the app queue. Original files on disk will not be modified or deleted.",
        ),
        confirmLabel: tr("Remover do lote", "Remove from batch"),
        destructive: true,
        action: perform,
      });
    } else {
      perform();
    }
  }

  const sortDirLabel = (() => {
    if (sortField === "added") {
      return sortDir === "asc"
        ? tr("Mais antigos", "Oldest first")
        : tr("Mais recentes", "Newest first");
    }
    if (sortField === "compress") {
      return sortDir === "asc"
        ? tr("Comprimir primeiro", "Compress first")
        : tr("Original primeiro", "Original first");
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
        {/* Elevated Modal Header & Filter Controls */}
        <div className="relative z-10 shrink-0 border-b-2 border-slate-300/80 dark:border-zinc-700/90 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.22)] dark:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.65)] bg-paper dark:bg-zinc-900">
        {/* Modal Header */}
        <div className={`px-5 ${multiSelectMode ? "py-2.5" : "py-4"} border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 transition-[padding] duration-150`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-5 h-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100 truncate">
                {tr("Edição Individual por Arquivo", "Per-File Individual Editor")}
              </h3>
              {!multiSelectMode && (
                <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                  {tr(
                    "Ao personalizar um arquivo, ele recebe uma cópia das configurações atuais. Selecione Global para acompanhar as alterações gerais.",
                    "Customizing a file copies the current settings. Select Global to follow later changes to shared settings.",
                  )}
                </p>
              )}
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

            {(customCount > 0 || resetAllSpinning) && (() => {
              const exiting = customCount === 0 && resetAllSpinning;
              return (
                <button
                  type="button"
                  disabled={disabled}
                  tabIndex={exiting ? -1 : undefined}
                  aria-hidden={exiting ? true : undefined}
                  onClick={() => {
                    if (!exiting) setConfirmReset(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 ${
                    exiting ? "pointer-events-none reset-btn-exit" : ""
                  }`}
                >
                  <RotateCcw
                    key={resetAllSpinKey}
                    className={resetAllSpinning ? "w-3.5 h-3.5 reset-icon-spin text-emerald-600 dark:text-emerald-400" : "w-3.5 h-3.5"}
                    aria-hidden="true"
                  />
                  {tr(
                    `Restaurar todos (${customCount})`,
                    `Reset all (${customCount})`,
                  )}
                </button>
              );
            })()}
          </div>
        </div>

        <div className="flex flex-col gap-2 px-5 py-2.5 border-b border-slate-200/70 dark:border-zinc-800/70 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
                  <option value="compress">{tr("Comprimir / Original", "Compress / Original")}</option>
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

            <button
              type="button"
              disabled={disabled || mediaFiles.length === 0}
              aria-pressed={multiSelectMode}
              onClick={() => (multiSelectMode ? cancelMultiSelect() : enterMultiSelect())}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer disabled:opacity-45 shrink-0 ml-auto ${
                multiSelectMode
                  ? "border-emerald-500 bg-emerald-600 text-white shadow-xs"
                  : "border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
              }`}
              title={tr(
                "Ativar seleção múltipla por caixas de seleção",
                "Toggle multi-select checkbox mode",
              )}
            >
              {multiSelectMode ? (
                <CheckSquare className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Square className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{tr("Seleção múltipla", "Multi-select")}</span>
            </button>
          </div>

          {/* 2-Block Resolution & FPS Grouping + Cross Subdivision + Animated Images */}
          {(filter !== "Audio" && (counts.Video > 0 || counts.Image > 0)) && (() => {
            const showFpsOptions = filter !== "Image" && counts.Video > 0;
            const effectivePrimaryGroup =
              !showFpsOptions && primaryGroup === "fps" ? null : primaryGroup;
            return (
              <div className="w-full flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-950/60 p-1">
                  <span className="px-1.5 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                    {tr("Separar por:", "Group by:")}
                  </span>
                  <button
                    type="button"
                    aria-pressed={effectivePrimaryGroup === "resolution"}
                    onClick={() =>
                      setPrimaryGroup((cur) => (cur === "resolution" ? null : "resolution"))
                    }
                    className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      effectivePrimaryGroup === "resolution"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {tr("Resolução", "Resolution")}
                  </button>
                  {showFpsOptions && (
                    <button
                      type="button"
                      aria-pressed={effectivePrimaryGroup === "fps"}
                      onClick={() => setPrimaryGroup((cur) => (cur === "fps" ? null : "fps"))}
                      className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                        effectivePrimaryGroup === "fps"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      FPS
                    </button>
                  )}
                  {showAnimatedOption && (
                    <span className="ms-0.5 border-s border-slate-300/80 ps-1.5 dark:border-zinc-700">
                      <button
                        type="button"
                        aria-pressed={effectiveSeparateAnimated}
                        onClick={() => setSeparateAnimated((cur) => !cur)}
                        className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                          effectiveSeparateAnimated
                            ? "bg-sky-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        }`}
                        title={tr(
                          "Separa imagens animadas (GIF, WebP animado, AVIF animado) das estáticas",
                          "Separate animated images (GIF, animated WebP, animated AVIF) from static images",
                        )}
                      >
                        {tr("Animadas / Estáticas", "Animated / Static")}
                      </button>
                    </span>
                  )}
                </div>

                {/* Block 2: Appears when Resolution/FPS is selected */}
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

        {/* Bulk Multi-Select Toolbar */}
        {multiSelectMode && (
          <div className="bulk-bar-enter px-5 py-2.5 border-t border-emerald-500/30 bg-emerald-500/10 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                  {selectedItems.length === 0
                    ? tr("Selecione arquivos abaixo", "Select files below")
                    : tr(
                        `${selectedItems.length} arquivo(s) selecionado(s)`,
                        `${selectedItems.length} file(s) selected`,
                      )}
                </span>
                {filteredFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const allSel = filteredFiles.every((f) => selectedPaths.has(f.path));
                      if (allSel) {
                        setSelectedPaths(new Set());
                        setSelectionAnchor(null);
                      } else {
                        setSelectedPaths(new Set(filteredFiles.map((f) => f.path)));
                        setSelectionAnchor(filteredFiles[0]?.path ?? null);
                      }
                    }}
                    className="px-2 py-0.5 rounded-md border border-emerald-500/40 bg-paper dark:bg-zinc-900 font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                  >
                    {filteredFiles.every((f) => selectedPaths.has(f.path))
                      ? tr("Desmarcar todos", "Unselect all")
                      : tr(`Selecionar todos (${filteredFiles.length})`, `Select all (${filteredFiles.length})`)}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                {hasMultiSelectChanges && (
                  <HoverTooltip
                    delayMs={250}
                    content={tr("Aplicar alterações", "Apply changes")}
                  >
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={applyMultiSelect}
                      aria-label={tr("Aplicar alterações", "Apply changes")}
                      className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  </HoverTooltip>
                )}

                <HoverTooltip
                  delayMs={250}
                  content={tr("Cancelar seleção", "Cancel selection")}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={cancelMultiSelect}
                    aria-label={tr("Cancelar seleção", "Cancel selection")}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                  </button>
                </HoverTooltip>
              </div>
            </div>

            {selectedItems.length > 0 && (
              <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {singleSelectedCategory && (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={bulkCustomizeOpen}
                      onClick={() => setBulkCustomizeOpen((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer disabled:opacity-50 ${
                        bulkCustomizeOpen
                          ? "border-emerald-500 bg-emerald-600 text-white"
                          : "border-emerald-500/40 bg-paper dark:bg-zinc-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{tr("Personalizar selecionados", "Customize selected")}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      const nextMap = { ...(config.fileOverrides ?? {}) };
                      for (const item of selectedItems) delete nextMap[item.path];
                      onChange({ ...config, fileOverrides: nextMap });
                      setBatchIncluded(
                        selectedItems.map((i) => i.path),
                        true,
                      );
                      setHasMultiSelectChanges(true);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                  >
                    {tr("Comprimir (Global)", "Compress (Global)")}
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setBulkCustomizeOpen(false);
                      setBatchIncluded(
                        selectedItems.map((i) => i.path),
                        false,
                      );
                      setHasMultiSelectChanges(true);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 cursor-pointer disabled:opacity-50"
                  >
                    {tr("Manter original", "Keep original")}
                  </button>
                </div>

                {onRemovePaths && (
                  <div className="flex items-center shrink-0 ml-auto pl-2.5 border-l border-emerald-500/25">
                    <HoverTooltip
                      delayMs={250}
                      content={tr("Remover selecionados do lote", "Remove selected from batch")}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={requestRemoveSelected}
                        aria-label={tr("Remover selecionados do lote", "Remove selected from batch")}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-red-600 hover:bg-red-500 text-white shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </HoverTooltip>
                  </div>
                )}
              </div>
            )}

            {bulkCustomizeOpen && singleSelectedCategory && selectedItems.length > 0 && (() => {
              const firstKey =
                singleSelectedCategory === "Video"
                  ? "video"
                  : singleSelectedCategory === "Image"
                    ? "image"
                    : "audio";
              const selectedVideos = singleSelectedCategory === "Video" ? selectedItems : [];
              const firstOverride = selectedItems.find((i) => overrides[i.path]?.[firstKey])?.path;
              const applyBulkPatch = (patch: Record<string, unknown>) => {
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const item of selectedItems) {
                  const existing = nextMap[item.path] ?? {};
                  nextMap[item.path] = {
                    ...existing,
                    [firstKey]: {
                      ...config[firstKey],
                      ...(existing[firstKey] ?? {}),
                      ...patch,
                      enabled: true,
                    },
                  };
                }
                onChange({ ...config, fileOverrides: nextMap });
                const needInclude = selectedItems.filter((i) => !i.included).map((i) => i.path);
                if (needInclude.length > 0) setBatchIncluded(needInclude, true);
                setHasMultiSelectChanges(true);
              };

              return (
                <div className="panel-reveal rounded-xl border border-emerald-500/35 bg-paper dark:bg-zinc-900 p-3">
                  {singleSelectedCategory === "Video" && (
                    <VideoPerFileControls
                      mode={config.mode}
                      video={{ ...config.video, ...(firstOverride ? overrides[firstOverride]?.video : {}), enabled: true }}
                      sourceLongSide={Math.max(...selectedVideos.map((v) => probeVideoLongSide(v.probe) ?? 1920))}
                      sourceFps={Math.round(selectedVideos.reduce((acc, v) => acc + (probeVideoFps(v.probe) ?? 30), 0) / selectedVideos.length)}
                      sourceKbps={null}
                      gpuEncoders={gpuEncoders}
                      allowUpscale={allowUpscale}
                      zeroGain={false}
                      disabled={disabled}
                      onUpdate={applyBulkPatch}
                    />
                  )}
                  {singleSelectedCategory === "Image" && (
                    <ImagePerFileControls
                      warningItems={selectedItems}
                      mode={config.mode}
                      image={{ ...config.image, ...(firstOverride ? overrides[firstOverride]?.image : {}), enabled: true }}
                      allowUpscale={allowUpscale}
                      zeroGain={false}
                      disabled={disabled}
                      onUpdate={applyBulkPatch}
                    />
                  )}
                  {singleSelectedCategory === "Audio" && (
                    <AudioPerFileControls
                      mode={config.mode}
                      audio={{ ...config.audio, ...(firstOverride ? overrides[firstOverride]?.audio : {}), enabled: true }}
                      zeroGain={false}
                      disabled={disabled}
                      onUpdate={applyBulkPatch}
                    />
                  )}
                </div>
              );
            })()}
          </div>
        )}
        </div>

        {/* File Rows */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientHeight <= 0) return;
            let nextBudget = renderBudget;
            if (
              renderBudget < filteredFiles.length &&
              el.scrollTop + el.clientHeight >= el.scrollHeight - 500
            ) {
              nextBudget = Math.min(filteredFiles.length, renderBudget + 50);
              setRenderBudget(nextBudget);
            }
            saveModalScrollMemory("media", el.scrollTop, nextBudget);
          }}
          className="flex-1 overflow-y-auto bg-slate-100/65 dark:bg-zinc-950/65 shadow-[inset_0_6px_12px_-8px_rgba(0,0,0,0.16)] dark:shadow-[inset_0_8px_16px_-8px_rgba(0,0,0,0.55)] p-4 sm:p-5 space-y-3"
        >
          {filteredFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhuma mídia nesta categoria.", "No media files in this category.")}
            </div>
          ) : (() => {
            let remainingBudget = renderBudget;
            let totalExpandedCards = 0;
            let renderedCards = 0;

            return (
              <>
                {groups.map((group) => {
              const groupVideos = group.items.filter((f) => f.probe.category === "Video");
              const groupImages = group.items.filter((f) => f.probe.category === "Image");
              const groupAudios = group.items.filter((f) => f.probe.category === "Audio");
              const canEditGroupPattern =
                group.label !== null && group.items.length > 0;
              const isGroupEditorOpen = canEditGroupPattern && openGroupEditKey === group.key;
              const allGroupKeepOriginal = group.items.every((f) => !f.included);
              const anyGroupCustom = group.items.some((f) => f.included && Boolean(overrides[f.path]));
              const groupModeState: "keep_original" | "global" | "custom" = allGroupKeepOriginal
                ? "keep_original"
                : anyGroupCustom
                  ? "custom"
                  : "global";
              const groupOriginalActions = new Set(
                group.items.map((f) => f.originalAction ?? "default"),
              );
              const commonGroupOriginalAction: OriginalAction | "default" =
                groupOriginalActions.size === 1
                  ? (group.items[0]?.originalAction ?? "default")
                  : "default";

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

              const firstCustomAudio = groupAudios.find((a) => overrides[a.path]?.audio)?.path;
              const groupAudioBase: MediaConfig["audio"] = {
                ...config.audio,
                ...(firstCustomAudio ? overrides[firstCustomAudio]?.audio ?? {} : {}),
                enabled: true,
              };

              const groupCustomCount = group.items.filter((i) => Boolean(overrides[i.path])).length;
              const editablePatternCount = group.items.length;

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
                const needInclude = groupVideos.filter((v) => !v.included).map((v) => v.path);
                if (needInclude.length > 0) setBatchIncluded(needInclude, true);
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
                const needInclude = groupImages.filter((img) => !img.included).map((img) => img.path);
                if (needInclude.length > 0) setBatchIncluded(needInclude, true);
              };

              const applyGroupAudioPatch = (patch: Partial<MediaConfig["audio"]>) => {
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const a of groupAudios) {
                  const existing = nextMap[a.path] ?? {};
                  nextMap[a.path] = {
                    ...existing,
                    audio: {
                      ...groupAudioBase,
                      ...patch,
                      enabled: true,
                    },
                  };
                }
                onChange({ ...config, fileOverrides: nextMap });
                const needInclude = groupAudios.filter((a) => !a.included).map((a) => a.path);
                if (needInclude.length > 0) setBatchIncluded(needInclude, true);
              };

              const setGroupMode = (nextMode: "global" | "custom" | "keep_original") => {
                const allPaths = group.items.map((it) => it.path);
                if (nextMode === "keep_original") {
                  setBatchIncluded(allPaths, false);
                  return;
                }
                if (nextMode === "global") {
                  const nextMap = { ...(config.fileOverrides ?? {}) };
                  for (const it of group.items) delete nextMap[it.path];
                  onChange({ ...config, fileOverrides: nextMap });
                  setBatchIncluded(allPaths, true);
                  return;
                }
                // custom: materialize overrides if none exist yet so group enters Personalizar state immediately
                const nextMap = { ...(config.fileOverrides ?? {}) };
                const batchGpus = matchingGpuEncoders(gpuEncoders, groupVideoBase.codecFamily);
                const batchUsingGpu =
                  groupVideoBase.preferGpu && batchGpus.length > 0;
                const batchActiveGpu = batchUsingGpu
                  ? (groupVideoBase.selectedGpuEncoder && batchGpus.includes(groupVideoBase.selectedGpuEncoder)
                      ? groupVideoBase.selectedGpuEncoder
                      : batchGpus[0] ?? null)
                  : null;
                const globalPresetSpec = getVideoPresetSpec(groupVideoBase.codecFamily, batchUsingGpu, batchActiveGpu);
                for (const it of group.items) {
                  const existing = nextMap[it.path] ?? {};
                  if (it.probe.category === "Video" && !existing.video) {
                    const fileLongSide = effectiveVideoLongSide(
                      probeVideoLongSide(it.probe),
                      groupVideoBase.scaleMode,
                      allowUpscale,
                    );
                    const filePresetSpec = getVideoPresetSpec(
                      groupVideoBase.codecFamily,
                      batchUsingGpu,
                      batchActiveGpu,
                      fileLongSide,
                    );
                    const nextPreset =
                      groupVideoBase.preset === globalPresetSpec.defaultPreset
                        ? filePresetSpec.defaultPreset
                        : groupVideoBase.preset;
                    nextMap[it.path] = {
                      ...existing,
                      video: { ...groupVideoBase, preset: nextPreset, enabled: true },
                    };
                  } else if (it.probe.category === "Image" && !existing.image) {
                    nextMap[it.path] = { ...existing, image: { ...groupImageBase, enabled: true } };
                  } else if (it.probe.category === "Audio" && !existing.audio) {
                    nextMap[it.path] = { ...existing, audio: { ...groupAudioBase, enabled: true } };
                  }
                }
                onChange({ ...config, fileOverrides: nextMap });
                setBatchIncluded(allPaths, true);
              };

              const resetGroupOverrides = () => {
                triggerGroupSpin(group.key);
                const nextMap = { ...(config.fileOverrides ?? {}) };
                for (const it of group.items) {
                  delete nextMap[it.path];
                }
                onChange({ ...config, fileOverrides: nextMap });
              };

              const collapsed = group.label !== null && collapsedGroups.has(group.key);
              return (
                <Fragment key={group.key}>
                  {group.label !== null && (() => {
                    const groupSelectedCount = multiSelectMode
                      ? group.items.filter((it) => selectedPaths.has(it.path)).length
                      : 0;
                    const allGroupSelected =
                      multiSelectMode &&
                      group.items.length > 0 &&
                      groupSelectedCount === group.items.length;
                    const someGroupSelected =
                      multiSelectMode &&
                      groupSelectedCount > 0 &&
                      groupSelectedCount < group.items.length;

                    return (
                    <div className="pt-2 pb-1 flex flex-wrap items-center gap-2.5">
                      {multiSelectMode && (
                        <label
                          onClick={(e) => e.stopPropagation()}
                          title={tr("Selecionar todos deste grupo", "Select all in this group")}
                          className="inline-flex items-center justify-center w-8 h-8 -ml-1 -my-1 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                        >
                          <input
                            type="checkbox"
                            checked={allGroupSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = someGroupSelected;
                            }}
                            disabled={disabled}
                            onChange={() => {
                              setSelectedPaths((prev) => {
                                const next = new Set(prev);
                                if (allGroupSelected) {
                                  for (const it of group.items) next.delete(it.path);
                                } else {
                                  for (const it of group.items) next.add(it.path);
                                }
                                return next;
                              });
                              if (group.items[0]) setSelectionAnchor(group.items[0].path);
                            }}
                            aria-label={tr(`Selecionar grupo ${group.label}`, `Select group ${group.label}`)}
                            className="accent-emerald-600 checkbox-pop cursor-pointer"
                          />
                        </label>
                      )}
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
                    );
                  })()}

                  {isGroupEditorOpen && !collapsed && (
                    <div className="rounded-xl border border-emerald-500/45 bg-emerald-500/5 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-bold text-emerald-800 dark:text-emerald-300">
                            {tr("Edição em lote para o padrão:", "Batch pattern editing:")}{" "}
                            <span className="text-slate-900 dark:text-zinc-100">{group.label}</span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                            {editablePatternCount === 1
                              ? tr(
                                  "As alterações abaixo valem para 1 arquivo deste grupo.",
                                  "Changes below apply to 1 file in this group.",
                                )
                              : tr(
                                  `As alterações abaixo valem para todos os ${editablePatternCount} arquivos deste grupo.`,
                                  `Changes below apply to all ${editablePatternCount} files in this group.`,
                                )}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <SlidingPillTrack
                            selection={groupModeState}
                            indicatorClassName={`rounded-md shadow-xs ${
                              groupModeState === "custom"
                                ? "bg-emerald-600"
                                : groupModeState === "keep_original"
                                  ? "bg-amber-500"
                                  : "bg-slate-900 dark:bg-zinc-100"
                            }`}
                            className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px] shrink-0"
                          >
                            <button
                              type="button"
                              disabled={disabled}
                              aria-pressed={groupModeState === "global"}
                              onClick={() => setGroupMode("global")}
                              className={`relative z-10 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                groupModeState === "global"
                                  ? "text-white dark:text-zinc-900"
                                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                              }`}
                            >
                              {tr("Global", "Global")}
                            </button>
                            <button
                              type="button"
                              disabled={disabled}
                              aria-pressed={groupModeState === "custom"}
                              onClick={() => setGroupMode("custom")}
                              className={`relative z-10 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                groupModeState === "custom"
                                  ? "text-white"
                                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                              }`}
                            >
                              {tr("Personalizar", "Custom")}
                            </button>
                            <button
                              type="button"
                              disabled={disabled}
                              aria-pressed={groupModeState === "keep_original"}
                              onClick={() => setGroupMode("keep_original")}
                              className={`relative z-10 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                groupModeState === "keep_original"
                                  ? "text-slate-950"
                                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                              }`}
                            >
                              {tr("Manter original", "Keep original")}
                            </button>
                          </SlidingPillTrack>

                          {groupModeState === "keep_original" && (
                            <select
                              aria-label={tr("Ação ao manter original do grupo", "Group keep-original action")}
                              disabled={disabled}
                              value={commonGroupOriginalAction}
                              onChange={(e) => {
                                const val = e.target.value;
                                const nextAction: OriginalAction | undefined =
                                  val === "default" ? undefined : (val as OriginalAction);
                                setBatchIncluded(
                                  group.items.map((it) => it.path),
                                  false,
                                  nextAction,
                                );
                              }}
                              className="panel-reveal rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium cursor-pointer"
                            >
                              <option value="default">
                                {config.originalAction === "skip"
                                  ? tr("Global · ignorar", "Global · skip")
                                  : tr("Global · copiar", "Global · copy")}
                              </option>
                              <option value="copy">{tr("Copiar original", "Copy original")}</option>
                              <option value="skip">{tr("Ignorar na saída", "Skip in output")}</option>
                            </select>
                          )}

                          {(groupCustomCount > 0 || spinningGroupKey === group.key) && (() => {
                          const groupSpinning = spinningGroupKey === group.key;
                          const exiting = groupCustomCount === 0 && groupSpinning;
                          return (
                            <button
                              type="button"
                              disabled={disabled}
                              tabIndex={exiting ? -1 : undefined}
                              aria-hidden={exiting ? true : undefined}
                              onClick={() => {
                                if (!exiting) resetGroupOverrides();
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 ${
                                exiting ? "pointer-events-none reset-btn-exit" : ""
                              }`}
                            >
                              <RotateCcw
                                key={groupSpinKey}
                                className={groupSpinning ? "w-3 h-3 reset-icon-spin text-emerald-600 dark:text-emerald-400" : "w-3 h-3"}
                                aria-hidden="true"
                              />
                              <span>{tr("Restaurar grupo", "Reset group")}</span>
                            </button>
                          );
                        })()}
                        </div>
                      </div>

                      {groupModeState !== "keep_original" && groupVideos.length > 0 && (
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

                      {groupModeState !== "keep_original" && groupImages.length > 0 && (
                        <ImagePerFileControls
                          warningItems={groupImages}
                          mode={config.mode}
                          image={groupImageBase}
                          allowUpscale={allowUpscale}
                          zeroGain={false}
                          disabled={disabled}
                          onUpdate={applyGroupImagePatch}
                        />
                      )}

                      {groupModeState !== "keep_original" && groupAudios.length > 0 && (
                        <AudioPerFileControls
                          mode={config.mode}
                          audio={groupAudioBase}
                          zeroGain={false}
                          disabled={disabled}
                          onUpdate={applyGroupAudioPatch}
                        />
                      )}
                    </div>
                  )}

                  {!collapsed && (() => {
                    totalExpandedCards += group.items.length;
                    const visibleItems = remainingBudget > 0 ? group.items.slice(0, remainingBudget) : [];
                    remainingBudget = Math.max(0, remainingBudget - visibleItems.length);
                    renderedCards += visibleItems.length;
                    return visibleItems;
                  })().map((item) => {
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
                    const originalVideoCodec = cat === "Video" ? formatVideoCodecLabel(vStream?.codec_name) : null;
                    const fileFps = cat === "Video" ? probeVideoFps(item.probe) : null;
                    const resizing = action === "convert" && imageExceedsPixelCeiling(item,
                      imagePixelCeiling(ov?.image?.scaleMode ?? config.image.scaleMode));
                    const isAlreadyOptImg = isAlreadyOptimizedImageFormat(item) && !resizing;
                    const effectiveKeepOpt =
                      ov?.image?.keepOptimizedFormats ?? config.image.keepOptimizedFormats ?? true;
                    const keptByPolicy = item.included && (action === "copy" || action === "skip") &&
                      ((isAlreadyOptImg && effectiveKeepOpt) || keepsEfficientMedia(item, config));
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
                      if (nextMode === "custom" && ov?.image && isAlreadyOptImg && effectiveKeepOpt) {
                        onToggleFileIncluded(item.path, true);
                        setFileOverride(item.path, { ...ov, image: { ...ov.image, enabled: true, keepOptimizedFormats: false } });
                        return;
                      }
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
                          const batchActiveGpu = batchUsingGpu
                            ? (config.video.selectedGpuEncoder &&
                                batchGpus.includes(config.video.selectedGpuEncoder)
                                ? config.video.selectedGpuEncoder
                                : batchGpus[0] ?? null)
                            : null;
                          const globalPresetSpec = getVideoPresetSpec(
                            config.video.codecFamily,
                            batchUsingGpu,
                            batchActiveGpu,
                          );
                          const filePresetSpec = getVideoPresetSpec(
                            config.video.codecFamily,
                            batchUsingGpu,
                            batchActiveGpu,
                            fileLongSide,
                          );
                          const nextPreset =
                            config.video.preset === globalPresetSpec.defaultPreset
                              ? filePresetSpec.defaultPreset
                              : config.video.preset;
                          setFileOverride(item.path, {
                            video: {
                              ...config.video,
                              crfValue: nextCrf,
                              preset: nextPreset,
                              enabled: true,
                            },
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

                    const isCardSelected = multiSelectMode && selectedPaths.has(item.path);
                    const isAnimatedImg = cat === "Image" && isAnimatedImageItem(item);

                    return (
                      <div
                        key={item.path}
                        data-context-file-path={item.path}
                        data-context-scope="media-modal"
                        onDoubleClick={(e) => {
                          if (
                            e.target instanceof Element &&
                            e.target.closest("button, input, select, textarea, a, label")
                          ) {
                            return;
                          }
                          void openFileWithOs(item.path);
                        }}
                        className={`rounded-xl border p-3.5 space-y-3 transition-colors cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_92px] ${
                          isCardSelected
                            ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40"
                            : modeState === "custom"
                            ? "border-emerald-500/45 bg-emerald-500/5"
                            : modeState === "keep_original"
                              ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-80"
                              : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40"
                        }`}
                      >
                        {/* Top Row: Info + Estimate + 3-Way Mode Switch */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-2.5">
                            {multiSelectMode && (
                              <label
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center justify-center w-9 h-9 -ml-2 -my-1.5 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                                title={tr("Selecionar arquivo", "Select file")}
                              >
                                <input
                                  type="checkbox"
                                  checked={isCardSelected}
                                  disabled={disabled}
                                  onChange={(e) =>
                                    toggleRowSelected(
                                      item.path,
                                      e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                                    )
                                  }
                                  aria-label={getBasename(item.path)}
                                  className="accent-emerald-600 checkbox-pop cursor-pointer"
                                />
                              </label>
                            )}
                            <MediaThumbnail path={item.path} category={cat} size="md" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate"
                                  title={`${item.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}
                                >
                                  {getBasename(item.path)}
                                </span>
                                {isAnimatedImg && (
                                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[9px] font-bold uppercase tracking-wider">
                                    {tr("Animada", "Animated")}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                                <span>{formatBytes(orig)}</span>
                                {sortField === "date" && item.modifiedAtMs != null && (
                                  <time title={tr("Data de modificação", "Date modified")} dateTime={new Date(item.modifiedAtMs).toISOString()}>
                                    {dateFormat.format(item.modifiedAtMs)}
                                  </time>
                                )}
                                {metaSummary && <span title={item.probe.avif_density === "recompress" ? imagePreservationHint(item, tr) : undefined}>{metaSummary}</span>}
                                {originalVideoCodec && (
                                  <span
                                    data-testid="per-file-original-video-codec"
                                    className="inline-flex items-center px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20 text-[10px] font-semibold leading-none whitespace-nowrap"
                                    title={tr("Codec original do vídeo", "Original video codec")}
                                  >
                                    {originalVideoCodec}
                                  </span>
                                )}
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
                                    <HoverTooltip content={zeroGain ? tr(
                                      "Use Manter original para guardar o arquivo sem converter. Em Personalizar, ajuste a qualidade ou a resolução para reduzir mais o tamanho. A redução pode causar mais perdas.",
                                      "Use Keep original to retain the file without converting. Under Customize, adjust quality or resolution for a smaller result. This can reduce fidelity.",
                                    ) : null} className="min-w-0">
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
                                    </HoverTooltip>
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
                                {keptByPolicy && (
                                  <HoverTooltip content={tr(
                                    "A opção de preservar mídias eficientes mantém o original. Selecione Personalizar para converter este arquivo ou desative a preservação global na aba Mídia.",
                                    "The efficient-media setting preserves this original. Choose Customize to convert this file or disable global preservation in Media.",
                                  )}>
                                    <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                      {action === "skip" ? tr("Ignorado por padrão", "Skipped by default") : tr("Preservado por padrão", "Preserved by default")}
                                    </span>
                                  </HoverTooltip>
                                )}
                                {!keptByPolicy && (action !== "convert" || itemEst?.passthrough) && (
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

                            <SlidingPillTrack
                              selection={modeState}
                              indicatorClassName={`rounded-md shadow-xs ${
                                modeState === "custom"
                                  ? "bg-emerald-600"
                                  : modeState === "keep_original"
                                    ? "bg-amber-500"
                                    : "bg-slate-900 dark:bg-zinc-100"
                              }`}
                              className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px] shrink-0"
                            >
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={modeState === "global"}
                                onClick={() => setMode("global")}
                                className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  modeState === "global"
                                    ? "text-white dark:text-zinc-900"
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
                                className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  modeState === "custom"
                                    ? "text-white"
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
                                  className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                    modeState === "keep_original"
                                      ? "text-slate-950"
                                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                  }`}
                                >
                                  {tr("Manter original", "Keep original")}
                                </button>
                              </HoverTooltip>
                            </SlidingPillTrack>
                          </div>
                        </div>

                        {/* Expanded Per-File Controls */}
                        {modeState === "custom" && (
                          <div className="panel-reveal">
                            {cat === "Video" && (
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

                            {cat === "Audio" && (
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

                            {cat === "Image" && (
                              <ImagePerFileControls
                                warningItems={[item]}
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
                        )}
                      </div>
                    );
                  })}
                </Fragment>
              );
            })}
                {renderedCards < totalExpandedCards && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 px-4 py-2.5 text-xs text-slate-600 dark:text-zinc-300">
                    <span>
                      {tr(
                        `Mostrando ${renderedCards} de ${totalExpandedCards} mídias`,
                        `Showing ${renderedCards} of ${totalExpandedCards} media files`,
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setRenderBudget((prev) => Math.min(filteredFiles.length, prev + 50))
                        }
                        className="px-3 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 font-semibold cursor-pointer"
                      >
                        {tr("Carregar mais", "Load more")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenderBudget(filteredFiles.length)}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                      >
                        {tr("Mostrar todas", "Show all")}
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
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
                triggerResetAllSpin();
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
  const isUsingGpu = video.preferGpu && matchingGpus.length > 0;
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
  const activeGpuForSpec = isUsingGpu
    ? (video.selectedGpuEncoder && matchingGpus.includes(video.selectedGpuEncoder)
        ? video.selectedGpuEncoder
        : matchingGpus[0] ?? null)
    : null;
  const presetSpec = getVideoPresetSpec(
    video.codecFamily,
    isUsingGpu,
    activeGpuForSpec,
    effectiveLongSide,
  );
  const clampedPreset = Math.min(presetSpec.max, Math.max(presetSpec.min, video.preset));
  const presetTag = presetSpec.presetLabels[clampedPreset];
  const resolveNextDefaultPreset = (
    nextFamily: VideoCodecFamily,
    nextGpu: boolean,
    nextEnc?: string | null,
  ) => {
    const nextSpec = getVideoPresetSpec(nextFamily, nextGpu, nextEnc ?? null, effectiveLongSide);
    return clampedPreset === presetSpec.defaultPreset ? nextSpec.defaultPreset : video.preset;
  };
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
              const nextUsingGpu = nextGpus.length > 0;
              onUpdate({
                codecFamily: nextFamily,
                preferGpu: nextUsingGpu,
                selectedGpuEncoder: nextGpus[0] ?? null,
                crfValue: defaultCrf(nextFamily, nextUsingGpu, effectiveLongSide),
                preset: resolveNextDefaultPreset(nextFamily, nextUsingGpu, nextGpus[0] ?? null),
                outputContainer:
                  (nextFamily === "hevc" || nextFamily === "h264") &&
                  video.outputContainer === "webm"
                    ? "auto"
                    : video.outputContainer,
              });
            }}
            className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5"
          >
            <option value="av1">AV1</option>
            {!PUBLIC_EDITION && <option value="hevc">H.265 / HEVC</option>}
            <option value="vp9">VP9</option>
            <option value="h264">{tr("H.264 / AVC (Legado)", "H.264 / AVC (Legacy)")}</option>
          </select>
          {video.codecFamily === "h264" && (
            <p className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-snug text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
              <span>
                {tr(
                  "H.264 legado comprime menos ou entrega menor qualidade por tamanho que AV1, HEVC e VP9.",
                  "Legacy H.264 compresses less or delivers lower quality per size than AV1, HEVC, and VP9.",
                )}
              </span>
            </p>
          )}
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
          <SlidingPillTrack
            selection={video.rateMode}
            indicatorClassName="rounded bg-violet-600 shadow-xs"
            className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]"
          >
            <button
              type="button"
              disabled={disabled}
              aria-pressed={video.rateMode === "crf"}
              onClick={() => onUpdate({ rateMode: "crf" })}
              className={`relative z-10 px-2 py-0.5 rounded transition-colors cursor-pointer ${
                video.rateMode === "crf"
                  ? "text-white font-semibold"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              CRF
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={video.rateMode === "vbr"}
              onClick={() => onUpdate({ rateMode: "vbr" })}
              className={`relative z-10 px-2 py-0.5 rounded transition-colors cursor-pointer ${
                video.rateMode === "vbr"
                  ? "text-white font-semibold"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              VBR
            </button>
          </SlidingPillTrack>
          <span className="font-semibold text-violet-700 dark:text-violet-300">
            {video.rateMode === "crf" ? `CRF ${clampedCrf}` : `${video.vbrKbps} kbps`}
          </span>
        </div>

        {video.rateMode === "vbr" && (!isUsingGpu || (video.selectedGpuEncoder ?? matchingGpus[0])?.includes("nvenc")) && (
          <label className="panel-reveal inline-flex items-center gap-1.5">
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

        <div className="pt-1.5 border-t border-slate-200/70 dark:border-zinc-800/70 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-zinc-300">
              <span>{tr("Velocidade", "Speed")}</span>
              <HoverTooltip content={tr(presetSpec.tooltipPt, presetSpec.tooltipEn)}>
                <HelpCircle className="w-3 h-3 text-slate-400 cursor-help" />
              </HoverTooltip>
            </span>
            <span
              data-testid="per-file-video-preset-value"
              className="font-semibold text-violet-700 dark:text-violet-300 tabular-nums"
            >
              {clampedPreset}
              {presetTag ? ` · ${presetTag}` : ""}
              {presetSpec.isVp9 && clampedPreset === presetSpec.defaultPreset
                ? tr(" · Padrão", " · Default")
                : !presetSpec.isVp9 && clampedPreset === presetSpec.defaultPreset
                  ? tr(" · Equilibrado", " · Balanced")
                  : ""}
            </span>
          </div>
          <div className="flex items-center gap-1 min-h-5">
            <div className="relative flex-1 flex items-center min-w-0">
              <input
                type="range"
                aria-label={tr("Velocidade individual do vídeo", "Individual video encoding speed")}
                data-testid="per-file-video-preset-slider"
                disabled={disabled}
                min={presetSpec.min}
                max={presetSpec.max}
                value={clampedPreset}
                onChange={(e) => onUpdate({ preset: Number(e.target.value) })}
                className="w-full min-w-0 accent-violet-600 cursor-pointer disabled:cursor-not-allowed"
              />
              {!presetSpec.isVp9 && (
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 -bottom-0.5">
                  <span
                    className="absolute h-1.5 w-0.5 -translate-x-1/2 bg-emerald-600 dark:bg-emerald-400"
                    style={{
                      left: `${((presetSpec.defaultPreset - presetSpec.min) / Math.max(1, presetSpec.max - presetSpec.min)) * 100}%`,
                    }}
                  />
                </span>
              )}
            </div>
            <span className="inline-flex w-5 shrink-0">
              <ResetButton
                visible={clampedPreset !== presetSpec.defaultPreset}
                small
                disabled={disabled}
                onClick={() => onUpdate({ preset: presetSpec.defaultPreset })}
              />
            </span>
          </div>
          {presetSpec.isVp9 ? (
            <div className="mr-6 flex justify-between text-[10px] text-slate-400">
              <span>{tr("2 (Mais lento)", "2 (Slower)")}</span>
              <span>{tr("4 (Padrão)", "4 (Default)")}</span>
            </div>
          ) : (
            <div className="mr-6 flex items-center justify-between gap-2 text-[10px] text-slate-400 select-none">
              <span className="truncate">{tr("Mais lento", "Slower")}</span>
              <button
                type="button"
                data-testid="per-file-video-preset-balanced-label"
                disabled={disabled}
                onClick={() => onUpdate({ preset: presetSpec.defaultPreset })}
                className="shrink-0 px-1.5 py-0.5 -mx-1.5 -my-0.5 rounded font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tr("Equilibrado", "Balanced")}
              </button>
              <span className="truncate text-right">{tr("Mais rápido", "Faster")}</span>
            </div>
          )}
        </div>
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
            {video.codecFamily !== "hevc" && video.codecFamily !== "h264" && (
              <option value="webm">.webm</option>
            )}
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
          {matchingGpus.length > 0 && (() => {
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
                      const nextUsingGpu = checked && matchingGpus.length > 0;
                      const nextIdealCrf = defaultCrf(video.codecFamily, nextUsingGpu, effectiveLongSide);
                      onUpdate({
                        preferGpu: checked,
                        selectedGpuEncoder: checked ? activeGpuEncoder : video.selectedGpuEncoder,
                        preset: resolveNextDefaultPreset(
                          video.codecFamily,
                          nextUsingGpu,
                          checked ? activeGpuEncoder : null,
                        ),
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
                    onChange={(e) =>
                      onUpdate({
                        selectedGpuEncoder: e.target.value,
                        preset: resolveNextDefaultPreset(
                          video.codecFamily,
                          video.preferGpu,
                          e.target.value,
                        ),
                      })
                    }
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
          {advanced && <label className="inline-flex items-center gap-1.5 cursor-pointer" title={tr("Usa o filtro hqdn3d (redução leve) do FFmpeg para suavizar granulação sutil.", "Uses FFmpeg's light hqdn3d filter to smooth subtle grain.")}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={video.denoise}
              onChange={(e) => onUpdate({ denoise: e.target.checked })}
              className="accent-violet-600"
            />
            <span>{tr("Redução de ruído", "Noise reduction")}</span>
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
    <div className="pt-2 border-t border-emerald-500/20 grid grid-cols-1 md:grid-cols-3 gap-3 items-start text-xs">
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

      <div className="flex flex-col gap-2 text-slate-600 dark:text-zinc-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" disabled={disabled} checked={audio.mono === true}
            onChange={(e) => onUpdate({ mono: e.target.checked })} className="accent-yellow-500" />
          <span>{tr("Converter para mono", "Convert to mono")}</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" disabled={disabled} checked={audio.stripMetadata}
            onChange={(e) => onUpdate({ stripMetadata: e.target.checked })} className="accent-yellow-500" />
          <span>{tr("Excluir metadados", "Strip metadata")}</span>
        </label>
      </div>
    </div>
  );
}

function ImagePerFileControls({
  mode,
  image,
  warningItems,
  allowUpscale = false,
  zeroGain,
  disabled,
  onUpdate,
}: {
  mode: ConfigMode;
  image: MediaConfig["image"];
  warningItems: readonly InputFileItem[];
  allowUpscale?: boolean;
  zeroGain: boolean;
  disabled: boolean;
  onUpdate: (patch: Partial<MediaConfig["image"]>) => void;
}) {
  const { tr } = useI18n();
  const codec: ImageCodecChoice = image.codec ?? (image.useLegacyWebp ? "webp" : "avif");
  const zones = getImageSliderZones(codec);
  const lossless =
    (codec === "avif" || codec === "webp") &&
    (Boolean(image.avifLossless) || (image.quality ?? 0) >= 100);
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
    <div className="pt-2 border-t border-emerald-500/20 grid grid-cols-1 md:grid-cols-3 gap-3 items-start text-xs">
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
              speed: defaultImageSpeedForCodec(next),
              denoise: next === "png" ? "off" : (image.denoise ?? "off"),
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
        <ImageFormatWarning codec={codec} items={warningItems} />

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
        <div data-testid="per-file-image-quality-col" className="space-y-1">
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
            rightLabel={
              codec === "avif" || codec === "webp"
                ? tr("100 · Lossless", "100 · Lossless")
                : undefined
            }
            onChange={(val) =>
              onUpdate({
                quality: val,
                avifLossless: codec === "avif" || codec === "webp" ? val >= 100 : false,
              })
            }
          />
          {lossless && (
            <HoverTooltip
              content={tr(
                "Sem perdas (100% sem perdas de pixels, inclusive em GIFs animados). Arquivos sem perdas comprimem bem menos e JPGs podem ficar maiores que o original.",
                "Lossless (zero pixel loss, including animated GIFs). Lossless files achieve much smaller savings and JPGs may become larger than original.",
              )}
            >
              <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 cursor-help">
                <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                <span>{tr("Sem perdas ativo", "Lossless active")}</span>
              </div>
            </HoverTooltip>
          )}
        </div>
      )}

      <div
        data-testid="per-file-image-speed-col"
        className="space-y-2 md:border-l md:border-slate-200/70 dark:md:border-zinc-800/70 md:pl-3 pt-2 md:pt-0 border-t md:border-t-0 border-slate-200/70 dark:border-zinc-800/70"
      >
        {mode === "advanced" && (codec === "avif" || codec === "webp") && (() => {
          const speedZones = getImageSpeedSliderZones(codec);
          const clampedSpeed = Math.min(
            speedZones.max,
            Math.max(speedZones.min, image.speed ?? speedZones.idealValue),
          );
          return (
            <div className="space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600 dark:text-zinc-300">{tr("Velocidade", "Speed")}</span>
                <span className="font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                  {clampedSpeed}
                  {clampedSpeed === speedZones.idealValue ? tr(" · Padrão", " · Default") : ""}
                </span>
              </div>
              <ZoneRangeSlider
                min={speedZones.min}
                max={speedZones.max}
                step={speedZones.step}
                value={clampedSpeed}
                defaultValue={speedZones.idealValue}
                disabled={disabled}
                accent="sky"
                idealValue={speedZones.idealValue}
                idealRange={speedZones.idealRange}
                dangerLowEnd={speedZones.dangerLowEnd}
                dangerHighStart={speedZones.dangerHighStart}
                idealLabel={codec === "avif" ? "5–6 (Ideal)" : "6 (Ideal)"}
                onChange={(val) => onUpdate({ speed: val })}
              />
            </div>
          );
        })()}

        <div
          className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600 dark:text-zinc-300 ${
            mode === "advanced" && (codec === "avif" || codec === "webp")
              ? "pt-2 border-t border-slate-200/60 dark:border-zinc-800/60"
              : ""
          }`}
        >
          {mode === "advanced" && (() => {
            const dnDisabled = disabled || codec === "png" || lossless;
            const currentDn: ImageDenoiseLevel = dnDisabled ? "off" : (image.denoise ?? "off");
            return (
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer"
                title={tr(
                  "Aplica redução leve de ruído (melhor manter desativado se a imagem não tiver ruído aparente).",
                  "Applies light noise reduction (best kept off if the image has no visible noise).",
                )}
              >
                <input
                  type="checkbox"
                  disabled={dnDisabled}
                  checked={currentDn !== "off"}
                  onChange={(e) => onUpdate({ denoise: e.target.checked ? "light" : "off" })}
                  className="accent-sky-600 disabled:cursor-not-allowed"
                />
                <span>{tr("Redução de ruído", "Noise reduction")}</span>
              </label>
            );
          })()}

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
      {(codec === "avif" || codec === "webp") && warningItems.some(supportsAnimatedImageControls) && (
        <div className="md:col-span-3">
          <AnimatedImageControls image={image} disabled={disabled} lossless={mode === "advanced" && lossless} onChange={onUpdate} />
        </div>
      )}
    </div>
  );
}
