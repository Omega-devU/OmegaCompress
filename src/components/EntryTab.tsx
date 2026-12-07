import { useSlidingIndicator } from "../utils/useSlidingIndicator";
import { openFileWithOs } from "../api";
import { ArchivePackConfig, BatchEstimate, Category, InputFileItem, MediaConfig } from "../types";
import {
  estimateFinalOutputRange,
  isAlreadyOptimizedImageFormat,
  imagePreservationHint,
  imagePreservationLabel,
  imageExceedsPixelCeiling,
  imagePixelCeiling,
  keepsEfficientMedia,
  isImageConvertibleForConfig,
  mediaAction,
} from "../utils/media";
import {
  buildIndexedEntry,
  DocumentCategory,
  documentCategoryLabel,
  EntrySortBy,
  EntrySortDir,
  EntryTabViewState,
  IndexedEntry,
  sortIndexedEntries,
} from "../utils/entryGroups";
import type { ProgramFolderDetection } from "../utils/programFolder";
import { ChangeOriginalAction, OriginalActionSelect } from "./OriginalActionSelect";
import { MediaThumbnail } from "./MediaThumbnail";
import {
  AlertTriangle,
  ArrowDownZA,
  ArrowUpAZ,
  ArrowUpDown,
  ChevronDown,
  FilePlus2,
  FileText,
  FolderOpen,
  Info,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { formatBytes, formatPercentSaved, hasNoEstimatedSavings } from "../utils/format";
import { HoverTooltip } from "./HoverTooltip";

export interface EntryConfirmRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  action: () => void;
}

interface EntryTabProps {
  mediaConfig: MediaConfig;
  onChangeMediaConfig?: (next: MediaConfig) => void;
  onOriginalAction: ChangeOriginalAction;
  files: InputFileItem[];
  estimate?: BatchEstimate | null;
  wantPack?: boolean;
  packConfig?: ArchivePackConfig;
  finalOutputEstimate?: { origBytes: number; minBytes: number; maxBytes: number } | null;
  loading: boolean;
  disabled?: boolean;
  isDragging: boolean;
  progressText: string | null;
  onCancelImport?: () => void;
  onSkipProbe?: () => void;
  error: string | null;
  viewState: EntryTabViewState;
  onChangeViewState: Dispatch<SetStateAction<EntryTabViewState>>;
  onRequestConfirm: (confirmation: EntryConfirmRequest) => void;
  onPathsAdded: (paths: string[]) => void;
  onSetAllMediaIncluded?: (included: boolean) => void;
  onToggleMediaIncluded: (path: string, included: boolean) => void;
  onSetPathsIncluded?: (paths: string[], included: boolean) => void;
  programFolderDetection?: ProgramFolderDetection;
  onRemovePaths: (paths: string[]) => void;
  onClearAll: () => void;
  onGoToStatus?: () => void;
  onGoToOutput?: () => void;
}

function categoryBadgeLabel(cat: Category, ext: string, tr: (pt: string, en: string) => string): string {
  const extUpper = ext ? ext.toUpperCase() : "";
  if (cat === "Image") return extUpper ? `${tr("Imagem", "Image")} · ${extUpper}` : tr("Imagem", "Image");
  if (cat === "Video") return extUpper ? `${tr("Vídeo", "Video")} · ${extUpper}` : tr("Vídeo", "Video");
  if (cat === "Audio") return extUpper ? `${tr("Áudio", "Audio")} · ${extUpper}` : tr("Áudio", "Audio");
  return extUpper || tr("Arquivo", "File");
}

function getEntrySubtitle(
  item: InputFileItem,
  basename: string,
  basenameCounts: Map<string, number>,
): string | null {
  const relNormalized = item.relativePath.replace(/\\/g, "/");
  if (relNormalized !== basename) {
    return item.relativePath;
  }
  if ((basenameCounts.get(basename.toLowerCase()) ?? 0) > 1) {
    const parts = item.path.split(/[/\\]/).filter(Boolean);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    if (parent) return `${parent}/`;
  }
  return null;
}

function EntryGroupHeader({
  label,
  count,
  collapsed,
  onToggle,
  onRemoveGroup,
  removeDisabled,
  removeTitle,
  removeLabel,
  level = "default",
  accent = "violet",
}: {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  onRemoveGroup?: () => void;
  removeDisabled?: boolean;
  removeTitle?: string;
  removeLabel: string;
  level?: "default" | "category" | "extension";
  accent?: "violet" | "sky";
}) {
  const categoryBg =
    accent === "sky"
      ? "bg-sky-500/10 text-sky-800 dark:text-sky-200"
      : "bg-violet-500/10 text-violet-800 dark:text-violet-200";
  const categoryHover =
    accent === "sky" ? "hover:bg-sky-500/15" : "hover:bg-violet-500/15";

  return (
    <div
      className={`flex w-full items-center gap-2 border-b border-slate-200 dark:border-zinc-700 box-border transition-colors ${
        level === "category"
          ? `h-[36px] pr-3 font-bold text-xs ${categoryBg} ${categoryHover}`
          : `h-[30px] pr-3 font-bold text-[10px] uppercase tracking-wider bg-slate-100/90 text-slate-600 dark:bg-zinc-800/80 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700`
      }`}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className={`flex flex-1 min-w-0 h-full cursor-pointer items-center gap-2 text-left ${
          level === "category"
            ? "px-4"
            : level === "extension"
              ? "px-8"
              : "px-4"
        }`}
      >
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${collapsed ? "-rotate-90" : ""}`}
        />
        <span className="truncate">{label}</span>
        <span className="tabular-nums opacity-75 shrink-0">· {count}</span>
      </button>
      {onRemoveGroup && count > 0 && (
        <button
          type="button"
          disabled={removeDisabled}
          onClick={onRemoveGroup}
          title={removeTitle}
          aria-label={removeTitle}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/15 disabled:opacity-40 disabled:pointer-events-none cursor-pointer shrink-0 transition-colors"
        >
          <Trash2 className="size-3 shrink-0" aria-hidden="true" />
          <span>{removeLabel}</span>
        </button>
      )}
    </div>
  );
}

type MediaRowEntry =
  | { kind: "category"; key: string; label: string; count: number; items: InputFileItem[]; categoryKey: string; collapsed: boolean }
  | { kind: "extension"; key: string; label: string; count: number; items: InputFileItem[]; groupKey: string; collapsed: boolean }
  | { kind: "item"; key: string; entry: IndexedEntry };

type DocRowEntry =
  | { kind: "category"; key: string; label: string; count: number; items: InputFileItem[]; categoryKey: string; collapsed: boolean }
  | { kind: "extension"; key: string; label: string; count: number; items: InputFileItem[]; groupKey: string; collapsed: boolean }
  | { kind: "item"; key: string; entry: IndexedEntry };

function lowerBound(offsets: Int32Array, target: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1] <= target) {
      ans = mid + 1;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.min(ans, offsets.length - 1);
}

function upperBound(offsets: Int32Array, target: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  let ans = offsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] >= target) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

const VIRTUALIZATION_THRESHOLD = 60;
const VIRTUAL_OVERSCAN_PX = 450;

function VirtualSectionList<T extends { key: string }>({
  rows,
  rowHeight,
  renderRow,
  layoutKey,
}: {
  rows: T[];
  rowHeight: (row: T) => number;
  renderRow: (row: T) => ReactNode;
  layoutKey: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const useVirtual = rows.length > VIRTUALIZATION_THRESHOLD;

  const { offsets, totalHeight } = useMemo(() => {
    const offs = new Int32Array(rows.length + 1);
    let acc = 0;
    for (let i = 0; i < rows.length; i++) {
      offs[i] = acc;
      acc += rowHeight(rows[i]);
    }
    offs[rows.length] = acc;
    return { offsets: offs, totalHeight: acc };
  }, [rows, rowHeight]);

  const [range, setRange] = useState<{ start: number; end: number }>(() => ({
    start: 0,
    end: Math.min(rows.length, 35),
  }));
  const rangeRef = useRef(range);
  rangeRef.current = range;

  useLayoutEffect(() => {
    if (!useVirtual) return;
    const el = containerRef.current;
    if (!el) return;
    const scrollEl = el.closest(".tab-scroll") as HTMLElement | null;
    if (!scrollEl) {
      setRange({ start: 0, end: rows.length });
      return;
    }

    let rafId = 0;
    const measure = () => {
      rafId = 0;
      const elRect = el.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const viewTop = Math.max(0, scrollRect.top - elRect.top - VIRTUAL_OVERSCAN_PX);
      const viewBottom = Math.max(0, scrollRect.bottom - elRect.top + VIRTUAL_OVERSCAN_PX);
      const nextStart = Math.max(0, Math.min(rows.length, lowerBound(offsets, viewTop)));
      const nextEnd = Math.max(nextStart, Math.min(rows.length, upperBound(offsets, viewBottom)));
      const cur = rangeRef.current;
      if (cur.start !== nextStart || cur.end !== nextEnd) {
        setRange({ start: nextStart, end: nextEnd });
      }
    };

    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(measure);
    };

    measure();
    scrollEl.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    const resizeObs =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleMeasure)
        : null;
    resizeObs?.observe(scrollEl);
    if (scrollEl.firstElementChild) {
      resizeObs?.observe(scrollEl.firstElementChild);
    }

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObs?.disconnect();
    };
  }, [useVirtual, rows.length, offsets, layoutKey]);

  if (!useVirtual) {
    return <div>{rows.map((row) => renderRow(row))}</div>;
  }

  const start = Math.max(0, Math.min(rows.length, range.start));
  const end = Math.max(start, Math.min(rows.length, range.end));
  const topSpacer = offsets[start] ?? 0;
  const bottomSpacer = Math.max(0, totalHeight - (offsets[end] ?? totalHeight));
  const slice = rows.slice(start, end);

  return (
    <div ref={containerRef}>
      {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden="true" />}
      {slice.map((row) => renderRow(row))}
      {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden="true" />}
    </div>
  );
}

function CombinedMediaIcon({ className = "w-4 h-4 shrink-0" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="3.5" width="13.5" height="11" rx="2" className="text-sky-500" />
      <polygon
        points="7.5,6.8 11.7,9.1 7.5,11.4"
        fill="currentColor"
        stroke="none"
        className="text-violet-500"
      />
      <rect
        x="8"
        y="9.5"
        width="13.5"
        height="11"
        rx="2"
        className="fill-paper dark:fill-zinc-900 text-yellow-500"
      />
      <path d="M13 17.2V12.6l4.2-.8v4.5" className="text-yellow-500" />
      <circle cx="12" cy="17.4" r="1.2" className="text-yellow-500" />
      <circle cx="16.2" cy="16.6" r="1.2" className="text-yellow-500" />
    </svg>
  );
}

export function EntryTab({
  mediaConfig,
  onChangeMediaConfig,
  onOriginalAction,
  files,
  estimate = null,
  wantPack = false,
  packConfig,
  finalOutputEstimate = null,
  loading,
  disabled = false,
  isDragging,
  progressText,
  onCancelImport,
  onSkipProbe,
  error,
  viewState,
  onChangeViewState,
  onRequestConfirm,
  onPathsAdded,
  onToggleMediaIncluded,
  onSetPathsIncluded,
  programFolderDetection,
  onRemovePaths,
  onClearAll,
  onGoToStatus,
  onGoToOutput,
}: EntryTabProps) {
  const { tr } = useI18n();
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [removingPaths, setRemovingPaths] = useState<Set<string>>(() => new Set());
  const removingTimerRef = useRef<number | null>(null);

  const {
    search,
    sortBy,
    sortDir,
    separateByType,
    collapsedGroups,
    selectedForRemoval,
  } = viewState;
  const { ref: sortOptionsRef, style: sortIndicator } = useSlidingIndicator<HTMLDivElement>(
    sortBy, 'button[aria-pressed="true"]',
  );
  const sortDirectionLabels = {
    added: [tr("Ordem original", "Original order"), tr("Ordem inversa", "Reverse order")],
    compress: [tr("Comprimir primeiro", "Compress first"), tr("Original primeiro", "Original first")],
    size: [tr("Menor → Maior", "Smallest → Largest"), tr("Maior → Menor", "Largest → Smallest")],
    name: [tr("Crescente (A–Z)", "Ascending (A–Z)"), tr("Decrescente (Z–A)", "Descending (Z–A)")],
  }[sortBy];
  const hasRowSelection = selectedForRemoval.size > 0;
  const query = search.trim().toLocaleLowerCase();

  useEffect(() => {
    return () => {
      if (removingTimerRef.current != null) {
        window.clearTimeout(removingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onSelectFile = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; scope?: string | null }>).detail;
      if (!detail?.path || detail.scope !== "entry") return;
      const targetPath = detail.path;
      setSelectionAnchor(targetPath);
      onChangeViewState((prev) => {
        if (prev.selectedForRemoval.has(targetPath)) return prev;
        const next = new Set(prev.selectedForRemoval);
        next.add(targetPath);
        return { ...prev, selectedForRemoval: next };
      });
    };
    const onCancelSelection = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string | null }>).detail;
      if (detail?.scope !== "entry") return;
      setSelectionAnchor(null);
      onChangeViewState((prev) =>
        prev.selectedForRemoval.size === 0 ? prev : { ...prev, selectedForRemoval: new Set() },
      );
    };
    window.addEventListener("omega:select-file", onSelectFile);
    window.addEventListener("omega:cancel-selection", onCancelSelection);
    return () => {
      window.removeEventListener("omega:select-file", onSelectFile);
      window.removeEventListener("omega:cancel-selection", onCancelSelection);
    };
  }, [onChangeViewState]);

  const toggleGroup = useCallback(
    (key: string) => {
      setSelectionAnchor(null);
      onChangeViewState((prev) => {
        const nextCollapsed = new Set(prev.collapsedGroups);
        if (nextCollapsed.has(key)) nextCollapsed.delete(key);
        else nextCollapsed.add(key);
        return { ...prev, collapsedGroups: nextCollapsed };
      });
    },
    [onChangeViewState],
  );

  useEffect(() => {
    if (selectedForRemoval.size === 0) return;
    const present = new Set(files.map((f) => f.path));
    let changed = false;
    const next = new Set<string>();
    for (const p of selectedForRemoval) {
      if (present.has(p)) next.add(p);
      else changed = true;
    }
    if (changed) {
      onChangeViewState((prev) => ({ ...prev, selectedForRemoval: next }));
    }
  }, [files, selectedForRemoval, onChangeViewState]);

  const animateAndRemove = useCallback(
    (paths: string[], clearSelection = false) => {
      if (paths.length === 0) return;
      const reduceMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduceMotion) {
        if (clearSelection) {
          setSelectionAnchor(null);
          onChangeViewState((prev) => ({ ...prev, selectedForRemoval: new Set() }));
        }
        onRemovePaths(paths);
        return;
      }
      if (removingTimerRef.current != null) {
        window.clearTimeout(removingTimerRef.current);
      }
      setRemovingPaths(new Set(paths));
      removingTimerRef.current = window.setTimeout(() => {
        removingTimerRef.current = null;
        setRemovingPaths(new Set());
        if (clearSelection) {
          setSelectionAnchor(null);
          onChangeViewState((prev) => ({ ...prev, selectedForRemoval: new Set() }));
        }
        onRemovePaths(paths);
      }, 180);
    },
    [onChangeViewState, onRemovePaths],
  );

  function removeSingle(path: string) {
    if (disabled || loading) return;
    if (selectedForRemoval.has(path)) {
      onChangeViewState((prev) => {
        const next = new Set(prev.selectedForRemoval);
        next.delete(path);
        return { ...prev, selectedForRemoval: next };
      });
    }
    animateAndRemove([path]);
  }

  function requestRemoveGroup(label: string, items: InputFileItem[]) {
    if (disabled || loading || items.length === 0) return;
    const paths = items.map((it) => it.path);
    const n = paths.length;
    onRequestConfirm({
      title:
        n === 1
          ? tr("Remover 1 arquivo da fila?", "Remove 1 file from the queue?")
          : tr(`Remover ${n} arquivos da fila?`, `Remove ${n} files from the queue?`),
      description: tr(
        `${n === 1 ? "1 arquivo" : `${n} arquivos`} do grupo "${label}" ${n === 1 ? "será removido" : "serão removidos"} da fila. Os arquivos originais no disco não serão alterados nem excluídos.`,
        `${n === 1 ? "1 file" : `${n} files`} in "${label}" will be removed from the queue. Original files on disk will not be modified or deleted.`,
      ),
      confirmLabel: tr("Remover da fila", "Remove from queue"),
      destructive: true,
      action: () => {
        const removedSet = new Set(paths);
        setSelectionAnchor(null);
        onChangeViewState((prev) => {
          if (prev.selectedForRemoval.size === 0) return prev;
          let changed = false;
          const next = new Set<string>();
          for (const p of prev.selectedForRemoval) {
            if (removedSet.has(p)) changed = true;
            else next.add(p);
          }
          return changed ? { ...prev, selectedForRemoval: next } : prev;
        });
        onRemovePaths(paths);
      },
    });
  }

  const { indexedMedia, indexedDocs, mediaTotalBytes, docTotalBytes, basenameCounts } = useMemo(() => {
    const media: IndexedEntry[] = [];
    const docs: IndexedEntry[] = [];
    const counts = new Map<string, number>();
    let mBytes = 0;
    let dBytes = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const entry = buildIndexedEntry(f, i);
      const key = entry.basename.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (f.probe.category === "Other") {
        docs.push(entry);
        dBytes += f.probe.size_bytes;
      } else {
        media.push(entry);
        mBytes += f.probe.size_bytes;
      }
    }
    return {
      indexedMedia: media,
      indexedDocs: docs,
      mediaTotalBytes: mBytes,
      docTotalBytes: dBytes,
      basenameCounts: counts,
    };
  }, [files]);

  const sortedMedia = useMemo(
    () => sortIndexedEntries(indexedMedia, "media", sortBy, sortDir, separateByType),
    [indexedMedia, sortBy, sortDir, separateByType],
  );
  const sortedDocs = useMemo(
    () => sortIndexedEntries(indexedDocs, "doc", sortBy, sortDir, separateByType),
    [indexedDocs, sortBy, sortDir, separateByType],
  );

  const visibleMedia = useMemo(
    () => (query ? sortedMedia.filter((e) => e.lowerRelPath.includes(query)) : sortedMedia),
    [sortedMedia, query],
  );
  const visibleDocs = useMemo(
    () => (query ? sortedDocs.filter((e) => e.lowerRelPath.includes(query)) : sortedDocs),
    [sortedDocs, query],
  );
  const visibleMediaTotalBytes = useMemo(
    () => visibleMedia.reduce((sum, e) => sum + e.item.probe.size_bytes, 0),
    [visibleMedia],
  );
  const visibleDocTotalBytes = useMemo(
    () => visibleDocs.reduce((sum, e) => sum + e.item.probe.size_bytes, 0),
    [visibleDocs],
  );

  const mediaCollapsed = collapsedGroups.has("media");
  const docsCollapsed = collapsedGroups.has("docs");

  const { mediaRows, expandedMedia } = useMemo(() => {
    if (mediaCollapsed) {
      return { mediaRows: [] as MediaRowEntry[], expandedMedia: [] as InputFileItem[] };
    }
    if (!separateByType) {
      const rows: MediaRowEntry[] = visibleMedia.map((entry) => ({
        kind: "item",
        key: entry.item.path,
        entry,
      }));
      return { mediaRows: rows, expandedMedia: visibleMedia.map((e) => e.item) };
    }

    const categories = new Map<
      Category,
      { items: InputFileItem[]; extensions: Map<string, IndexedEntry[]> }
    >();
    for (const entry of visibleMedia) {
      const category = entry.item.probe.category;
      let group = categories.get(category);
      if (!group) {
        group = { items: [], extensions: new Map() };
        categories.set(category, group);
      }
      group.items.push(entry.item);
      let list = group.extensions.get(entry.ext);
      if (!list) {
        list = [];
        group.extensions.set(entry.ext, list);
      }
      list.push(entry);
    }

    const rows: MediaRowEntry[] = [];
    const exp: InputFileItem[] = [];
    for (const [category, group] of categories) {
      const categoryKey = `media:${category}`;
      const catCollapsed = collapsedGroups.has(categoryKey);
      const catLabel =
        category === "Image"
          ? tr("Imagens", "Images")
          : category === "Video"
            ? tr("Vídeos", "Videos")
            : tr("Áudios", "Audio");
      rows.push({
        kind: "category",
        key: categoryKey,
        label: catLabel,
        count: group.items.length,
        items: group.items,
        categoryKey,
        collapsed: catCollapsed,
      });
      if (catCollapsed) continue;
      for (const [ext, extEntries] of group.extensions) {
        const extGroupKey = `${category}:${ext}`;
        const extCollapsed = collapsedGroups.has(extGroupKey);
        const extLabel = ext ? `.${ext}` : tr("Sem extensão", "No extension");
        rows.push({
          kind: "extension",
          key: extGroupKey,
          label: extLabel,
          count: extEntries.length,
          items: extEntries.map((e) => e.item),
          groupKey: extGroupKey,
          collapsed: extCollapsed,
        });
        if (extCollapsed) continue;
        for (const entry of extEntries) {
          rows.push({ kind: "item", key: entry.item.path, entry });
          exp.push(entry.item);
        }
      }
    }
    return { mediaRows: rows, expandedMedia: exp };
  }, [mediaCollapsed, separateByType, visibleMedia, collapsedGroups, tr]);

  const { docRows, expandedDocs } = useMemo(() => {
    if (docsCollapsed) {
      return { docRows: [] as DocRowEntry[], expandedDocs: [] as InputFileItem[] };
    }
    if (!separateByType) {
      const rows: DocRowEntry[] = visibleDocs.map((entry) => ({
        kind: "item",
        key: entry.item.path,
        entry,
      }));
      return { docRows: rows, expandedDocs: visibleDocs.map((e) => e.item) };
    }

    const categories = new Map<
      DocumentCategory,
      { items: InputFileItem[]; extensions: Map<string, IndexedEntry[]> }
    >();
    for (const entry of visibleDocs) {
      const docCat = entry.docCategory;
      let group = categories.get(docCat);
      if (!group) {
        group = { items: [], extensions: new Map() };
        categories.set(docCat, group);
      }
      group.items.push(entry.item);
      let list = group.extensions.get(entry.ext);
      if (!list) {
        list = [];
        group.extensions.set(entry.ext, list);
      }
      list.push(entry);
    }

    const rows: DocRowEntry[] = [];
    const exp: InputFileItem[] = [];
    for (const [docCat, group] of categories) {
      const categoryKey = `docs:${docCat}`;
      const catCollapsed = collapsedGroups.has(categoryKey);
      const catLabel = documentCategoryLabel(docCat, tr);
      rows.push({
        kind: "category",
        key: categoryKey,
        label: catLabel,
        count: group.items.length,
        items: group.items,
        categoryKey,
        collapsed: catCollapsed,
      });
      if (catCollapsed) continue;
      for (const [ext, extEntries] of group.extensions) {
        const extGroupKey = `docs:${docCat}:${ext}`;
        const extCollapsed = collapsedGroups.has(extGroupKey);
        const extLabel = ext ? `.${ext}` : tr("Sem extensão", "No extension");
        rows.push({
          kind: "extension",
          key: extGroupKey,
          label: extLabel,
          count: extEntries.length,
          items: extEntries.map((e) => e.item),
          groupKey: extGroupKey,
          collapsed: extCollapsed,
        });
        if (extCollapsed) continue;
        for (const entry of extEntries) {
          rows.push({ kind: "item", key: entry.item.path, entry });
          exp.push(entry.item);
        }
      }
    }
    return { docRows: rows, expandedDocs: exp };
  }, [docsCollapsed, separateByType, visibleDocs, collapsedGroups, tr]);

  const outputFiles = useMemo(
    () => files.filter((f) => mediaAction(f, mediaConfig) !== "skip"),
    [files, mediaConfig],
  );
  const totalEntryBytes = useMemo(
    () =>
      finalOutputEstimate
        ? finalOutputEstimate.origBytes
        : outputFiles.reduce((s, f) => s + f.probe.size_bytes, 0),
    [finalOutputEstimate, outputFiles],
  );
  const finalEst = useMemo(() => {
    if (finalOutputEstimate) return finalOutputEstimate;
    if (!packConfig || outputFiles.length === 0) return null;
    return estimateFinalOutputRange(
      outputFiles,
      mediaConfig,
      estimate,
      wantPack,
      packConfig,
    );
  }, [finalOutputEstimate, outputFiles, mediaConfig, estimate, wantPack, packConfig]);

  async function pickFiles() {
    if (disabled) return;
    const selected = await open({
      multiple: true,
      directory: false,
      title: tr("Adicionar arquivos", "Add files"),
    });
    if (!selected) return;
    onPathsAdded(Array.isArray(selected) ? selected : [selected]);
  }

  async function pickFolder() {
    if (disabled) return;
    const selected = await open({
      multiple: true,
      directory: true,
      title: tr("Adicionar pastas", "Add folders"),
    });
    if (!selected) return;
    onPathsAdded(Array.isArray(selected) ? selected : [selected]);
  }

  function toggleRowSelection(path: string, extend: boolean, group: InputFileItem[]) {
    if (disabled || loading) return;
    const anchor = group.findIndex((item) => item.path === selectionAnchor);
    const current = group.findIndex((item) => item.path === path);
    const range =
      extend && anchor >= 0 && current >= 0
        ? group.slice(Math.min(anchor, current), Math.max(anchor, current) + 1)
        : null;
    onChangeViewState((prev) => {
      const next = new Set(prev.selectedForRemoval);
      if (range) {
        for (const item of range) next.add(item.path);
      } else if (next.has(path)) next.delete(path);
      else next.add(path);
      return { ...prev, selectedForRemoval: next };
    });
    if (!range) setSelectionAnchor(path);
  }

  function removeSelected() {
    if (disabled || selectedForRemoval.size === 0) return;
    animateAndRemove(Array.from(selectedForRemoval), true);
  }

  function renderMediaRow(entry: IndexedEntry, indented: boolean) {
    const { item, basename, ext } = entry;
    const isSelected = selectedForRemoval.has(item.path);
    const action = mediaAction(item, mediaConfig);
    const willConvert = action === "convert";
    const willEditMetadata = action === "metadata";
    const efficient = keepsEfficientMedia(item, mediaConfig);
    const isAlreadyOpt = isAlreadyOptimizedImageFormat(item);
    const effectiveImg = {
      ...mediaConfig.image,
      ...(mediaConfig.fileOverrides?.[item.path]?.image ?? {}),
    };
    const effectiveKeepOpt = effectiveImg.keepOptimizedFormats ?? true;
    const resizing = willConvert && imageExceedsPixelCeiling(item, imagePixelCeiling(effectiveImg.scaleMode));
    const unsupportedFormat =
      item.included &&
      !willEditMetadata &&
      item.probe.category === "Image" &&
      !isImageConvertibleForConfig(item, effectiveImg);

    return (
      <div
        key={item.path}
        data-context-file-path={item.path}
        data-context-scope="entry"
        onDoubleClick={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest("button, input, select, textarea, a, label")
          ) {
            return;
          }
          void openFileWithOs(item.path);
        }}
        className={`h-[58px] box-border px-4 flex items-center justify-between gap-3 text-xs transition-colors cursor-pointer border-b border-slate-100 dark:border-zinc-800/80 ${
          indented ? "ms-5 border-l-2 border-l-violet-500/15" : ""
        } ${removingPaths.has(item.path) ? "file-row-removing" : ""} ${
          isSelected
            ? "bg-red-500/10"
            : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <label
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            title={tr("Selecionar para remover", "Select for removal")}
            className="inline-flex items-center justify-center w-9 h-9 -ml-2 -my-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer shrink-0 transition-colors"
          >
            <input
              type="checkbox"
              checked={isSelected}
              disabled={disabled || loading}
              onChange={(event) =>
                toggleRowSelection(
                  item.path,
                  event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey,
                  expandedMedia,
                )
              }
              className="accent-red-600 checkbox-pop shrink-0 cursor-pointer"
              aria-label={tr(`Selecionar ${basename} para remover`, `Select ${basename} for removal`)}
            />
          </label>
          <span className="h-4 w-px bg-slate-200 dark:bg-zinc-700/80 shrink-0" aria-hidden="true" />
          {!(isAlreadyOpt && item.included && unsupportedFormat) && (
            <label
              onClick={(e) => e.stopPropagation()}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg shrink-0 select-none ${
                disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
              } ${
                willConvert
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
              }`}
              title={
                unsupportedFormat
                  ? tr("Original preservado", "Original preserved")
                  : item.probe.avif_density === "recompress" && willConvert
                    ? imagePreservationHint(item, tr)
                    : tr(
                        "Marcar ou desmarcar otimização desta mídia. Quando desmarcada, segue a opção global (copiar original ou ignorar).",
                        "Toggle optimization for this media item. When unchecked, follows the global setting (copy original or skip).",
                      )
              }
            >
              <input
                type="checkbox"
                disabled={disabled}
                checked={item.included}
                onChange={(e) => onToggleMediaIncluded(item.path, e.target.checked)}
                className="accent-emerald-600 disabled:cursor-not-allowed"
              />
              <span className="text-[11px] font-medium">
                {willConvert
                  ? tr("Comprimir mídia", "Compress media")
                  : willEditMetadata
                    ? tr("Só metadados", "Metadata only")
                    : unsupportedFormat
                      ? tr("Original mantido", "Original kept")
                      : efficient
                        ? tr("Já eficiente", "Already efficient")
                        : tr("Não comprimir", "Skip compression")}
              </span>
            </label>
          )}
          {isAlreadyOpt && !resizing && item.included && onChangeMediaConfig && (
            <HoverTooltip content={imagePreservationHint(item, tr)}>
              <label
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-semibold shrink-0 cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={effectiveKeepOpt}
                  onChange={(e) => {
                    const nextMap = { ...(mediaConfig.fileOverrides ?? {}) };
                    const curOv = nextMap[item.path] ?? {};
                    nextMap[item.path] = {
                      ...curOv,
                      image: {
                        ...mediaConfig.image,
                        ...(curOv.image ?? {}),
                        enabled: true,
                        keepOptimizedFormats: e.target.checked,
                      },
                    };
                    onChangeMediaConfig({ ...mediaConfig, fileOverrides: nextMap });
                  }}
                  className="accent-amber-500 disabled:cursor-not-allowed"
                />
                <span>{imagePreservationLabel(item, tr)}</span>
              </label>
            </HoverTooltip>
          )}
          {!willConvert && !willEditMetadata && (
            <OriginalActionSelect
              item={item}
              fallback={mediaConfig.originalAction}
              onChange={onOriginalAction}
              disabled={Boolean(disabled || loading)}
            />
          )}
          <span
            className="shrink-0"
            title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")}
          >
            <MediaThumbnail path={item.path} category={item.probe.category} size="md" />
          </span>
          <div className="min-w-0">
            <div
              className={`text-sm font-medium truncate ${
                item.included
                  ? "text-slate-800 dark:text-zinc-100"
                  : "text-slate-400 dark:text-zinc-500"
              }`}
              title={item.path}
            >
              {basename}
            </div>
            {(() => {
              const subtitle = getEntrySubtitle(item, basename, basenameCounts);
              return subtitle ? (
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  {subtitle}
                </div>
              ) : null;
            })()}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {item.probe.size_bytes === 0 && (
            <span
              title={tr(
                "Arquivo de 0 byte; desmarcado por padrão pois não possui conteúdo para comprimir.",
                "0-byte file; unchecked by default because it has no content to compress.",
              )}
              className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              {tr("Arquivo vazio (0 B)", "Empty file (0 B)")}
            </span>
          )}
          {programFolderDetection?.programMediaPaths.has(item.path) && (
            <span
              title={tr(
                "Arquivo de mídia pertencente a uma pasta de programa detectada; desmarcado por padrão para evitar quebrar o layout do aplicativo.",
                "Media file belonging to a detected program folder; unchecked by default to avoid breaking the app layout.",
              )}
              className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              {tr("Programa", "Program")}
            </span>
          )}
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
            {categoryBadgeLabel(item.probe.category, ext, tr)}
          </span>
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
            {formatBytes(item.probe.size_bytes)}
          </span>
          {!hasRowSelection && (
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                removeSingle(item.path);
              }}
              title={tr("Remover da fila", "Remove from queue")}
              aria-label={tr(`Remover ${basename} da fila`, `Remove ${basename} from queue`)}
              className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  }

  function renderDocRow(entry: IndexedEntry, indented: boolean) {
    const { item, basename, ext } = entry;
    const isSelected = selectedForRemoval.has(item.path);

    return (
      <div
        key={item.path}
        data-context-file-path={item.path}
        data-context-scope="entry"
        onDoubleClick={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest("button, input, select, textarea, a, label")
          ) {
            return;
          }
          void openFileWithOs(item.path);
        }}
        className={`h-[54px] box-border px-4 flex items-center justify-between gap-3 text-xs transition-colors border-b border-slate-100 dark:border-zinc-800/80 ${
          indented ? "ms-5 border-l-2 border-l-sky-500/15" : ""
        } ${removingPaths.has(item.path) ? "file-row-removing" : ""} ${
          isSelected
            ? "bg-red-500/10"
            : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <label
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            title={tr("Selecionar para remover", "Select for removal")}
            className="inline-flex items-center justify-center w-9 h-9 -ml-2 -my-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer shrink-0 transition-colors"
          >
            <input
              type="checkbox"
              checked={isSelected}
              disabled={disabled || loading}
              onChange={(event) =>
                toggleRowSelection(
                  item.path,
                  event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey,
                  expandedDocs,
                )
              }
              className="accent-red-600 checkbox-pop shrink-0 cursor-pointer"
              aria-label={tr(`Selecionar ${basename} para remover`, `Select ${basename} for removal`)}
            />
          </label>
          <span
            className="shrink-0"
            title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")}
          >
            <MediaThumbnail path={item.path} category="Other" size="md" />
          </span>
          <div className="min-w-0">
            <div
              className="text-sm font-medium text-slate-800 dark:text-zinc-100 truncate"
              title={item.path}
            >
              {basename}
            </div>
            {(() => {
              const subtitle = getEntrySubtitle(item, basename, basenameCounts);
              return subtitle ? (
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  {subtitle}
                </div>
              ) : null;
            })()}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {programFolderDetection?.programMediaPaths.has(item.path) && (
            <span
              title={tr(
                "Arquivo de mídia pertencente a uma pasta de programa detectada; desmarcado por padrão para evitar quebrar o layout do aplicativo.",
                "Media file belonging to a detected program folder; unchecked by default to avoid breaking the app layout.",
              )}
              className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              {tr("Programa", "Program")}
            </span>
          )}
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
            {categoryBadgeLabel(item.probe.category, ext, tr)}
          </span>
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
            {formatBytes(item.probe.size_bytes)}
          </span>
          {!hasRowSelection && (
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                removeSingle(item.path);
              }}
              title={tr("Remover da fila", "Remove from queue")}
              aria-label={tr(`Remover ${basename} da fila`, `Remove ${basename} from queue`)}
              className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  }

  const mediaRowHeight = useCallback(
    (row: MediaRowEntry) => (row.kind === "category" ? 36 : row.kind === "extension" ? 30 : 58),
    [],
  );
  const docRowHeight = useCallback(
    (row: DocRowEntry) => (row.kind === "category" ? 36 : row.kind === "extension" ? 30 : 54),
    [],
  );

  const removeLabel = tr("Remover", "Remove");
  const removeGroupDisabled = disabled || loading;
  const mediaLayoutKey = `${mediaCollapsed}:${separateByType}:${collapsedGroups.size}:${visibleMedia.length}`;
  const docLayoutKey = `${mediaCollapsed}:${docsCollapsed}:${separateByType}:${collapsedGroups.size}:${visibleMedia.length}:${visibleDocs.length}`;

  return (
    <div
      className="w-full max-w-5xl mx-auto space-y-5"
      onKeyDown={(event) => {
        if (
          event.key !== "Delete" ||
          (event.target instanceof HTMLElement &&
            event.target.closest("input:not([type=checkbox]), textarea, [contenteditable=true]"))
        ) {
          return;
        }
        if (!loading && !disabled && selectedForRemoval.size > 0) {
          event.preventDefault();
          removeSelected();
        }
      }}
    >
      {disabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <span className="font-medium">
            {tr(
              "Processamento em andamento — alterações na fila estão bloqueadas até concluir ou cancelar.",
              "Processing in progress — queue changes are locked until it completes or is cancelled.",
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

      {loading && (
        <div className="flex justify-end gap-3 text-xs font-semibold">
          {onSkipProbe && (
            <button type="button" className="underline" onClick={onSkipProbe}>
              {tr("Ignorar arquivo atual", "Skip current file")}
            </button>
          )}
          <button type="button" className="underline" onClick={onCancelImport}>
            {tr("Cancelar análise", "Cancel analysis")}
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={disabled || loading}
            onClick={pickFiles}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4" />
            {tr("+ Adicionar Arquivos", "+ Add Files")}
          </button>
          <button
            type="button"
            disabled={disabled || loading}
            onClick={pickFolder}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            {tr("+ Adicionar Pasta", "+ Add Folder")}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {files.length > 0 && (
            <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-500/12 border border-sky-500/25 text-xs">
              <span className="text-slate-600 dark:text-zinc-300 font-medium">
                {tr("Entrada:", "Input:")}
              </span>
              <span className="font-bold text-sky-600 dark:text-sky-400">
                {formatBytes(totalEntryBytes)}
              </span>
              {finalEst && finalEst.origBytes > 0 && (
                <>
                  <span className="text-slate-400 dark:text-zinc-500">→</span>
                  <span className="text-slate-600 dark:text-zinc-300 font-medium">
                    {tr("Estimado Final:", "Est. Final:")}
                  </span>
                  <span
                    className={`font-bold ${finalEst.maxBytes > finalEst.origBytes ? "text-amber-700 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-400"}`}
                  >
                    {finalEst.minBytes === finalEst.maxBytes
                      ? `~${formatBytes(finalEst.minBytes)}`
                      : `~${formatBytes(finalEst.minBytes)}–${formatBytes(finalEst.maxBytes)}`}
                    {!hasNoEstimatedSavings(finalEst.origBytes, finalEst.minBytes) && (
                      <span className="ml-1">
                        (
                        {finalEst.minBytes === finalEst.maxBytes
                          ? formatPercentSaved(finalEst.origBytes, finalEst.minBytes)
                          : `${formatPercentSaved(finalEst.origBytes, finalEst.minBytes)}${tr(" a ", " to ")}${formatPercentSaved(finalEst.origBytes, finalEst.maxBytes)}`}
                        )
                      </span>
                    )}
                  </span>
                </>
              )}
              {onGoToOutput && (
                <button
                  type="button"
                  onClick={onGoToOutput}
                  title={tr(
                    "Ir para Saída e Compactação para configurar o formato e nível de compressão do pacote",
                    "Go to Output & Packaging to configure archive format and compression level",
                  )}
                  className="ml-1 inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 hover:bg-sky-500/25 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300 transition cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3 shrink-0" />
                  {tr("Saída", "Output")}
                </button>
              )}
            </div>
          )}
          {files.length > 0 && (
            <button
              type="button"
              disabled={disabled || loading}
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              {tr("Limpar Lista", "Clear List")}
            </button>
          )}
        </div>
      </div>

      {/* Drop Zone */}
      <button
        type="button"
        onClick={pickFiles}
        disabled={disabled || loading}
        className={`w-full rounded-2xl border-2 border-dashed hover:border-emerald-500/70 focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:opacity-70 transition-colors flex items-center justify-center gap-4 px-6 ${
          files.length === 0 ? "py-12 flex-col text-center" : "py-3 text-left"
        } ${
          isDragging
            ? "border-emerald-500 bg-emerald-500/10"
            : "border-slate-300 dark:border-zinc-700 bg-paper/70 dark:bg-zinc-900/60"
        }`}
      >
        <span
          className="relative inline-flex shrink-0"
          data-omega-logo-loading={loading ? "true" : undefined}
        >
          {loading && (
            <span
              aria-hidden="true"
              className={`omega-logo-glow pointer-events-none absolute -inset-1 ${
                files.length === 0 ? "rounded-[20px]" : "rounded-[15px]"
              }`}
            />
          )}
          <span
            className={`relative overflow-hidden p-[2px] flex items-center justify-center ${
              files.length === 0 ? "rounded-2xl shadow-md" : "rounded-xl shadow-xs"
            } ${loading ? "omega-logo-shell-loading bg-emerald-500/20" : "bg-zinc-800"}`}
          >
            {loading && (
              <span
                aria-hidden="true"
                className="omega-logo-orbit pointer-events-none absolute top-1/2 left-1/2 w-[170%] aspect-square"
              />
            )}
            {files.length === 0 ? (
              <span className="relative z-10 p-3 rounded-[14px] bg-zinc-900 flex items-center justify-center">
                <img
                  src="/logo-full.png"
                  alt="OmegaCompress"
                  draggable={false}
                  className={`w-28 h-28 sm:w-32 sm:h-32 object-contain ${
                    loading ? "omega-logo-breathe" : ""
                  }`}
                />
              </span>
            ) : (
              <span className="relative z-10 p-1.5 rounded-[10px] bg-zinc-900 flex items-center justify-center">
                <img
                  src="/logo-icon.png"
                  alt="OmegaCompress"
                  draggable={false}
                  className={`w-10 h-10 object-contain ${loading ? "omega-logo-breathe" : ""}`}
                />
              </span>
            )}
          </span>
        </span>
        <span className={files.length === 0 ? "space-y-1" : ""}>
          <span className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
            {loading
              ? progressText ?? tr("Analisando arquivos...", "Analyzing files...")
              : isDragging
                ? tr("Solte os arquivos para adicionar ao lote", "Drop files to add to the batch")
                : tr("Arraste e solte arquivos ou pastas aqui", "Drag and drop files or folders here")}
          </span>
          <span className="block text-xs text-slate-500 dark:text-zinc-400">
            {tr(
              "Novos itens são adicionados à lista atual. Vídeos, imagens, áudios e documentos são triados automaticamente.",
              "New items are added to the current list. Videos, images, audio, and documents are sorted automatically.",
            )}
          </span>
        </span>
      </button>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Search + Sort Bar */}
      {files.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper/80 dark:bg-zinc-900/70 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(event) => {
                const value = event.target.value;
                onChangeViewState((prev) => ({ ...prev, search: value }));
              }}
              aria-label={tr("Buscar na fila", "Search queue")}
              placeholder={tr("Buscar na fila", "Search queue")}
              className="w-44 sm:w-52 rounded-lg border border-slate-300 bg-paper px-3 py-1 dark:border-zinc-700 dark:bg-zinc-950/60"
            />
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-zinc-300">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              {tr("Ordenar", "Sort")}
            </span>
            <div ref={sortOptionsRef} role="group" aria-label={tr("Ordenar", "Sort")}
              className="entry-sort-options relative isolate inline-flex gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-zinc-800">
              {sortIndicator && (
                <span aria-hidden="true" style={sortIndicator}
                  className="entry-sort-indicator pointer-events-none absolute left-0 top-0 rounded-md bg-paper shadow-xs dark:bg-zinc-900" />
              )}
              {(
                [
                  { id: "added" as EntrySortBy, label: tr("Padrão", "Default") },
                  { id: "name" as EntrySortBy, label: tr("Nome", "Name") },
                  { id: "size" as EntrySortBy, label: tr("Tamanho", "Size") },
                  { id: "compress" as EntrySortBy, label: tr("Comprimir", "Compress") },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={sortBy === opt.id}
                  onClick={() => onChangeViewState((prev) => ({ ...prev, sortBy: opt.id }))}
                  className={`relative z-10 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    sortBy === opt.id
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 font-medium text-slate-700 dark:text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={separateByType}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChangeViewState((prev) => ({ ...prev, separateByType: checked }));
                }}
                className="accent-emerald-600"
              />
              <span>{tr("Separar por tipo de arquivo", "Separate by file type")}</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() =>
              onChangeViewState((prev) => ({
                ...prev,
                sortDir: (prev.sortDir === "asc" ? "desc" : "asc") as EntrySortDir,
              }))
            }
            title={tr("Inverter direção da ordenação", "Reverse sort order")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-medium cursor-pointer transition-colors"
          >
            {sortDir === "asc" ? (
              <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-500 pointer-events-none shrink-0" />
            ) : (
              <ArrowDownZA className="w-3.5 h-3.5 text-emerald-500 pointer-events-none shrink-0" />
            )}
            <span className="grid whitespace-nowrap text-left pointer-events-none">
              {sortDirectionLabels.map((label) => (
                <span key={label} aria-hidden="true" className="invisible col-start-1 row-start-1">{label}</span>
              ))}
              <span className="col-start-1 row-start-1">{sortDirectionLabels[sortDir === "asc" ? 0 : 1]}</span>
            </span>
          </button>
        </div>
      )}

      {query && files.length > 0 && visibleMedia.length + visibleDocs.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-zinc-400">
          {tr("Nenhum arquivo corresponde à busca.", "No files match your search.")}
        </p>
      )}

      {/* Program Folder Detection Banner */}
      {programFolderDetection &&
        programFolderDetection.folderNames.length > 0 &&
        programFolderDetection.programMediaPaths.size > 0 && (() => {
          const programMediaArr = files.filter((f) =>
            programFolderDetection.programMediaPaths.has(f.path),
          );
          const enabledProgramCount = programMediaArr.filter((f) => f.included).length;
          const folderLabel = programFolderDetection.folderNames.join(", ");
          const mediaPaths = programMediaArr.map((f) => f.path);
          const breakingRisk = enabledProgramCount > 0;
          return (
            <div
              data-program-folder-banner=""
              className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
                breakingRisk
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                  : "border-sky-500/35 bg-sky-500/10 text-sky-900 dark:text-sky-200"
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {breakingRisk ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-bold">
                    {breakingRisk
                      ? tr(
                          `Aviso: mídias de programa marcadas para compressão (${folderLabel})`,
                          `Warning: program media marked for compression (${folderLabel})`,
                        )
                      : tr(
                          `Pasta de programa detectada (${folderLabel})`,
                          `Program folder detected (${folderLabel})`,
                        )}
                  </div>
                  <p className="leading-snug opacity-90">
                    {breakingRisk
                      ? tr(
                          `${enabledProgramCount} mídia(s) internas deste programa serão recomprimidas. Recomprimir ou alterar o formato de ícones e texturas de aplicativos pode quebrar o layout visual ou o funcionamento do programa.`,
                          `${enabledProgramCount} internal media file(s) from this program will be recompressed. Recompressing or changing formats of app icons and assets may break the UI layout or break the application.`,
                        )
                      : tr(
                          `${programMediaArr.length} mídia(s) internas foram desmarcadas por padrão para apenas compactar o programa em pacote e evitar quebrar o layout do aplicativo.`,
                          `${programMediaArr.length} internal media file(s) were unchecked by default so the program is packaged safely without breaking its UI layout.`,
                        )}
                  </p>
                </div>
              </div>
              {onSetPathsIncluded && (
                <button
                  type="button"
                  disabled={disabled || loading}
                  onClick={() => onSetPathsIncluded(mediaPaths, !breakingRisk)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer shrink-0 disabled:opacity-45 ${
                    breakingRisk
                      ? "border-amber-600/40 bg-amber-600 hover:bg-amber-500 text-white"
                      : "border-sky-500/40 bg-paper dark:bg-zinc-900 hover:bg-sky-500/15 text-sky-800 dark:text-sky-200"
                  }`}
                >
                  {breakingRisk
                    ? tr("Desmarcar mídias do programa (recomendado)", "Uncheck program media (recommended)")
                    : tr("Comprimir mídias mesmo assim", "Compress media anyway")}
                </button>
              )}
            </div>
          );
        })()}

      {/* Contextual sticky bar right above the media/files blocks */}
      {selectedForRemoval.size > 0 && (
        <div className="bulk-bar-enter sticky top-2 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-50/95 dark:bg-zinc-900/95 backdrop-blur-md px-4 py-2.5 shadow-lg">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>
              {tr(
                `${selectedForRemoval.size} item(ns) selecionado(s) para remover da fila`,
                `${selectedForRemoval.size} item(s) selected to remove from queue`,
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={disabled || loading}
              onClick={() => {
                setSelectionAnchor(null);
                onChangeViewState((prev) => ({ ...prev, selectedForRemoval: new Set() }));
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 disabled:opacity-45 cursor-pointer"
            >
              {tr("Limpar seleção", "Clear selection")}
            </button>
            <button
              type="button"
              disabled={disabled || loading}
              onClick={removeSelected}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white shadow-xs disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {tr(
                `Remover Selecionados (${selectedForRemoval.size})`,
                `Remove Selected (${selectedForRemoval.size})`,
              )}
            </button>
          </div>
        </div>
      )}

      {/* Media Group */}
      {indexedMedia.length > 0 && (!query || visibleMedia.length > 0) && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm overflow-hidden">
          <div className="flex w-full flex-wrap items-center justify-between gap-2 bg-slate-50/70 px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 dark:bg-zinc-950/40">
            <h3 className="min-w-0 flex-1">
              <button
                type="button"
                aria-expanded={!mediaCollapsed}
                aria-controls="entry-media-groups"
                onClick={() => toggleGroup("media")}
                className="flex w-full items-center gap-2 py-0.5 text-left text-sm font-semibold text-slate-900 dark:text-zinc-100 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
              >
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${mediaCollapsed ? "-rotate-90" : ""}`}
                />
                <CombinedMediaIcon />
                <span>
                  {tr(
                    `Mídias — ${query ? `${visibleMedia.length}/${indexedMedia.length}` : indexedMedia.length}`,
                    `Media — ${query ? `${visibleMedia.length}/${indexedMedia.length}` : indexedMedia.length}`,
                  )}
                </span>
              </button>
            </h3>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {!mediaCollapsed && (
                <span className="hidden md:inline text-xs font-normal text-slate-500 dark:text-zinc-400">
                  {tr("Desmarque para copiar o original ou ignorar o arquivo", "Uncheck to copy the original or skip this file")}
                </span>
              )}
              <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                {formatBytes(query ? visibleMediaTotalBytes : mediaTotalBytes)}
              </span>
              {!hasRowSelection && (
                <button
                  type="button"
                  disabled={removeGroupDisabled}
                  onClick={() =>
                    requestRemoveGroup(
                      tr("Mídias", "Media"),
                      visibleMedia.map((e) => e.item),
                    )
                  }
                  title={tr("Remover todas as mídias da fila", "Remove all media from queue")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300/80 dark:border-zinc-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-400 hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
                >
                  <Trash2 className="size-3 shrink-0" aria-hidden="true" />
                  <span>{removeLabel}</span>
                </button>
              )}
            </div>
          </div>

          <div id="entry-media-groups" hidden={mediaCollapsed}>
            {!mediaCollapsed && (
              <VirtualSectionList
                rows={mediaRows}
                rowHeight={mediaRowHeight}
                layoutKey={mediaLayoutKey}
                renderRow={(row) => {
                  if (row.kind === "category") {
                    return (
                      <EntryGroupHeader
                        key={row.key}
                        label={row.label}
                        count={row.count}
                        collapsed={row.collapsed}
                        onToggle={() => toggleGroup(row.categoryKey)}
                        onRemoveGroup={hasRowSelection ? undefined : () => requestRemoveGroup(row.label, row.items)}
                        removeDisabled={removeGroupDisabled}
                        removeTitle={tr(`Remover grupo "${row.label}" da fila`, `Remove "${row.label}" from queue`)}
                        removeLabel={removeLabel}
                        level="category"
                        accent="violet"
                      />
                    );
                  }
                  if (row.kind === "extension") {
                    return (
                      <EntryGroupHeader
                        key={row.key}
                        label={row.label}
                        count={row.count}
                        collapsed={row.collapsed}
                        onToggle={() => toggleGroup(row.groupKey)}
                        onRemoveGroup={hasRowSelection ? undefined : () => requestRemoveGroup(row.label, row.items)}
                        removeDisabled={removeGroupDisabled}
                        removeTitle={tr(`Remover arquivos ${row.label} da fila`, `Remove ${row.label} files from queue`)}
                        removeLabel={removeLabel}
                        level="extension"
                      />
                    );
                  }
                  return renderMediaRow(row.entry, separateByType);
                }}
              />
            )}
          </div>
        </section>
      )}

      {/* Documents / Other Group */}
      {indexedDocs.length > 0 && (!query || visibleDocs.length > 0) && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/40">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <h3 className="min-w-0">
                <button
                  type="button"
                  aria-expanded={!docsCollapsed}
                  aria-controls="entry-doc-groups"
                  onClick={() => toggleGroup("docs")}
                  className="flex items-center gap-2 py-0.5 text-left text-sm font-semibold text-slate-900 dark:text-zinc-100 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer"
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${docsCollapsed ? "-rotate-90" : ""}`}
                  />
                  <FileText className="w-4 h-4 text-sky-500 shrink-0" />
                  <span>
                    {tr(
                      `Documentos e Outros Arquivos — ${query ? `${visibleDocs.length}/${indexedDocs.length}` : indexedDocs.length}`,
                      `Documents and Other Files — ${query ? `${visibleDocs.length}/${indexedDocs.length}` : indexedDocs.length}`,
                    )}
                  </span>
                </button>
              </h3>
              <HoverTooltip
                content={tr(
                  "Documentos e arquivos de sistema são compactados sem perda de qualidade na etapa de Empacotamento (aba Saída), separado da conversão de mídias.",
                  "Documents and system files are losslessly compressed in the Packaging step (Output tab), separate from media conversion.",
                )}
              >
                <Info className="w-3.5 h-3.5 text-sky-500 cursor-help shrink-0" />
              </HoverTooltip>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {onGoToOutput && (
                <button
                  type="button"
                  onClick={onGoToOutput}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/12 hover:bg-sky-500/20 px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 transition cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3 shrink-0" />
                  {tr("Configurar compressão na aba Saída", "Configure compression in Output tab")}
                </button>
              )}
              <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                {formatBytes(query ? visibleDocTotalBytes : docTotalBytes)}
              </span>
              {!hasRowSelection && (
                <button
                  type="button"
                  disabled={removeGroupDisabled}
                  onClick={() =>
                    requestRemoveGroup(
                      tr("Documentos e Outros Arquivos", "Documents and Other Files"),
                      visibleDocs.map((e) => e.item),
                    )
                  }
                  title={tr("Remover todos os documentos e outros arquivos da fila", "Remove all documents and other files from queue")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300/80 dark:border-zinc-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-400 hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
                >
                  <Trash2 className="size-3 shrink-0" aria-hidden="true" />
                  <span>{removeLabel}</span>
                </button>
              )}
            </div>
          </div>

          <div id="entry-doc-groups" hidden={docsCollapsed}>
            {!docsCollapsed && (
              <VirtualSectionList
                rows={docRows}
                rowHeight={docRowHeight}
                layoutKey={docLayoutKey}
                renderRow={(row) => {
                  if (row.kind === "category") {
                    return (
                      <EntryGroupHeader
                        key={row.key}
                        label={row.label}
                        count={row.count}
                        collapsed={row.collapsed}
                        onToggle={() => toggleGroup(row.categoryKey)}
                        onRemoveGroup={hasRowSelection ? undefined : () => requestRemoveGroup(row.label, row.items)}
                        removeDisabled={removeGroupDisabled}
                        removeTitle={tr(`Remover categoria "${row.label}" da fila`, `Remove "${row.label}" category from queue`)}
                        removeLabel={removeLabel}
                        level="category"
                        accent="sky"
                      />
                    );
                  }
                  if (row.kind === "extension") {
                    return (
                      <EntryGroupHeader
                        key={row.key}
                        label={row.label}
                        count={row.count}
                        collapsed={row.collapsed}
                        onToggle={() => toggleGroup(row.groupKey)}
                        onRemoveGroup={hasRowSelection ? undefined : () => requestRemoveGroup(row.label, row.items)}
                        removeDisabled={removeGroupDisabled}
                        removeTitle={tr(`Remover arquivos ${row.label} da fila`, `Remove ${row.label} files from queue`)}
                        removeLabel={removeLabel}
                        level="extension"
                      />
                    );
                  }
                  return renderDocRow(row.entry, separateByType);
                }}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
