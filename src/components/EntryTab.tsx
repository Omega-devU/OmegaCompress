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
import { ChangeOriginalAction, OriginalActionSelect } from "./OriginalActionSelect";
import { MediaThumbnail } from "./MediaThumbnail";
import {
  ArrowDownZA,
  ArrowUpAZ,
  ArrowUpDown,
  ChevronDown,
  FilePlus2,
  FileText,
  FolderOpen,
  Info,
  Loader2,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { formatBytes, formatPercentSaved, getBasename, hasNoEstimatedSavings } from "../utils/format";
import { HoverTooltip } from "./HoverTooltip";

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
  onPathsAdded: (paths: string[]) => void;
  onSetAllMediaIncluded: (included: boolean) => void;
  onToggleMediaIncluded: (path: string, included: boolean) => void;
  onRemovePaths: (paths: string[]) => void;
  onClearAll: () => void;
  onGoToStatus?: () => void;
  onGoToOutput?: () => void;
}

type EntrySortBy = "added" | "name" | "size";
type EntrySortDir = "asc" | "desc";

const TYPE_SORT_ORDER: Record<Category, number> = {
  Image: 0,
  Video: 1,
  Audio: 2,
  Other: 3,
};

function getFileExtension(path: string): string {
  const name = getBasename(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

function categoryBadgeLabel(cat: Category, ext: string, tr: (pt: string, en: string) => string): string {
  const extUpper = ext ? ext.toUpperCase() : "";
  if (cat === "Image") return extUpper ? `${tr("Imagem", "Image")} · ${extUpper}` : tr("Imagem", "Image");
  if (cat === "Video") return extUpper ? `${tr("Vídeo", "Video")} · ${extUpper}` : tr("Vídeo", "Video");
  if (cat === "Audio") return extUpper ? `${tr("Áudio", "Audio")} · ${extUpper}` : tr("Áudio", "Audio");
  return extUpper || tr("Arquivo", "File");
}

function entryGroupKey(item: InputFileItem): string {
  return `${item.probe.category}:${getFileExtension(item.path)}`;
}

function EntryGroupHeader({ label, count, collapsed, onToggle }: {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" aria-expanded={!collapsed} onClick={onToggle}
      className="flex w-full cursor-pointer items-center gap-2 border-y border-slate-200 bg-slate-100/90 px-4 py-1.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-600 hover:bg-slate-200 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-700">
      <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${collapsed ? "-rotate-90" : ""}`} />
      <span>{label}</span>
      <span className="tabular-nums opacity-75">· {count}</span>
    </button>
  );
}

function sortInputFiles(
  items: InputFileItem[],
  sortBy: EntrySortBy,
  sortDir: EntrySortDir,
  separateByType: boolean,
): InputFileItem[] {
  const factor = sortDir === "asc" ? 1 : -1;
  const indexed = items.map((item, idx) => ({ item, idx }));
  indexed.sort((left, right) => {
    const a = left.item;
    const b = right.item;
    if (separateByType) {
      const catDiff = TYPE_SORT_ORDER[a.probe.category] - TYPE_SORT_ORDER[b.probe.category];
      if (catDiff !== 0) return catDiff;
      const extDiff = getFileExtension(a.path).localeCompare(getFileExtension(b.path), undefined, {
        sensitivity: "base",
      });
      if (extDiff !== 0) return extDiff;
    }
    if (sortBy === "added") {
      return (left.idx - right.idx) * factor;
    }
    if (sortBy === "size") {
      const sizeDiff = a.probe.size_bytes - b.probe.size_bytes;
      if (sizeDiff !== 0) return sizeDiff * factor;
    }
    const nameDiff = getBasename(a.path).localeCompare(getBasename(b.path), undefined, {
      numeric: true,
      sensitivity: "base",
    });
    if (nameDiff !== 0) return nameDiff * factor;
    return (
      a.relativePath.localeCompare(b.relativePath, undefined, {
        numeric: true,
        sensitivity: "base",
      }) * factor
    );
  });
  return indexed.map((w) => w.item);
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
  onPathsAdded,
  onSetAllMediaIncluded,
  onToggleMediaIncluded,
  onRemovePaths,
  onClearAll,
  onGoToStatus,
  onGoToOutput,
}: EntryTabProps) {
  const { tr } = useI18n();
  const [selectedForRemoval, setSelectedForRemoval] = useState<Set<string>>(new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const [sortBy, setSortBy] = useState<EntrySortBy>("added");
  const [sortDir, setSortDir] = useState<EntrySortDir>("asc");
  const [separateByType, setSeparateByType] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  function toggleGroup(key: string) {
    setSelectionAnchor(null);
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  useEffect(() => {
    setSelectedForRemoval((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(files.map((f) => f.path));
      let changed = false;
      const next = new Set<string>();
      for (const p of prev) {
        if (present.has(p)) next.add(p);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [files]);

  function removeSingle(path: string) {
    if (disabled || loading) return;
    setSelectedForRemoval((prev) => {
      if (!prev.has(path)) return prev;
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
    onRemovePaths([path]);
  }

  const mediaFiles = useMemo(
    () =>
      sortInputFiles(
        files.filter((f) => f.probe.category !== "Other"),
        sortBy,
        sortDir,
        separateByType,
      ),
    [files, sortBy, sortDir, separateByType],
  );
  const docFiles = useMemo(
    () =>
      sortInputFiles(
        files.filter((f) => f.probe.category === "Other"),
        sortBy,
        sortDir,
        separateByType,
      ),
    [files, sortBy, sortDir, separateByType],
  );
  const visibleMedia = mediaFiles.filter((item) => item.relativePath.toLocaleLowerCase().includes(query));
  const visibleDocs = docFiles.filter((item) => item.relativePath.toLocaleLowerCase().includes(query));
  const groupCounts = new Map<string, number>();
  for (const item of [...visibleMedia, ...visibleDocs]) {
    const key = entryGroupKey(item);
    groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
  }
  const isExpanded = (item: InputFileItem) => !separateByType || !collapsedGroups.has(entryGroupKey(item));
  const expandedMedia = visibleMedia.filter(isExpanded);
  const expandedDocs = visibleDocs.filter(isExpanded);
  const allVisibleItems = [...expandedMedia, ...expandedDocs];
  const allVisibleSelectedForRemoval =
    allVisibleItems.length > 0 && allVisibleItems.every((item) => selectedForRemoval.has(item.path));
  const allMediaIncluded = mediaFiles.every((item) => item.included);
  const mediaTotalBytes = mediaFiles.reduce((s, f) => s + f.probe.size_bytes, 0);
  const docTotalBytes = docFiles.reduce((s, f) => s + f.probe.size_bytes, 0);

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
    const range = extend && anchor >= 0 && current >= 0
      ? group.slice(Math.min(anchor, current), Math.max(anchor, current) + 1)
      : null;
    setSelectedForRemoval((prev) => {
      const next = new Set(prev);
      if (range) {
        for (const item of range) next.add(item.path);
      } else if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    if (!range) setSelectionAnchor(path);
  }

  function removeSelected() {
    if (disabled || selectedForRemoval.size === 0) return;
    onRemovePaths(Array.from(selectedForRemoval));
    setSelectedForRemoval(new Set());
  }

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5" onKeyDown={(event) => {
      if (event.key !== "Delete" || event.target instanceof HTMLElement &&
          event.target.closest("input:not([type=checkbox]), textarea, [contenteditable=true]")) return;
      if (!loading && !disabled && selectedForRemoval.size > 0) {
        event.preventDefault();
        removeSelected();
      }
    }}>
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
          {onSkipProbe && <button type="button" className="underline" onClick={onSkipProbe}>{tr("Ignorar arquivo atual", "Skip current file")}</button>}
          <button type="button" className="underline" onClick={onCancelImport}>{tr("Cancelar análise", "Cancel analysis")}</button>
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
                  <span className={`font-bold ${finalEst.maxBytes > finalEst.origBytes ? "text-amber-700 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-400"}`}>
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
      <button type="button" onClick={pickFiles} disabled={disabled || loading}
        className={`w-full rounded-2xl border-2 border-dashed hover:border-emerald-500/70 focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:opacity-70 transition-all flex items-center justify-center gap-4 px-6 ${
          files.length === 0 ? "py-12 flex-col text-center" : "py-3 text-left"
        } ${
          isDragging
            ? "border-emerald-500 bg-emerald-500/10"
            : "border-slate-300 dark:border-zinc-700 bg-paper/70 dark:bg-zinc-900/60"
        }`}
      >
        {files.length === 0 ? (
          <span className="p-3 rounded-2xl bg-zinc-900 border border-zinc-800 shadow-md relative flex items-center justify-center">
            <img
              src="/logo-full.png"
              alt="OmegaCompress"
              className={`w-28 h-28 sm:w-32 sm:h-32 object-contain ${
                loading ? "opacity-40" : ""
              }`}
            />
            {loading && (
              <Loader2 className="w-8 h-8 animate-spin text-emerald-400 absolute" />
            )}
          </span>
        ) : (
          <span className="p-1.5 rounded-xl bg-zinc-900 border border-zinc-800 shadow-xs shrink-0 relative flex items-center justify-center">
            <img
              src="/logo-icon.png"
              alt="OmegaCompress"
              className={`w-10 h-10 object-contain ${loading ? "opacity-35" : ""}`}
            />
            {loading && (
              <Loader2 className="w-5 h-5 animate-spin text-emerald-400 absolute" />
            )}
          </span>
        )}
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

      {files.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            aria-label={tr("Buscar na fila", "Search queue")} placeholder={tr("Buscar na fila", "Search queue")}
            className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-zinc-700" />
          {mediaFiles.length > 0 && (
            <button type="button" disabled={disabled || loading} onClick={() => onSetAllMediaIncluded(!allMediaIncluded)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-50 dark:border-zinc-700">
              {allMediaIncluded ? tr("Desmarcar todas as mídias", "Uncheck all media") : tr("Marcar todas as mídias", "Check all media")}
            </button>
          )}
          <button type="button" disabled={disabled || loading || allVisibleItems.length === 0}
            onClick={() => {
              if (allVisibleSelectedForRemoval) {
                setSelectionAnchor(null);
                setSelectedForRemoval((prev) => {
                  const next = new Set(prev);
                  for (const item of allVisibleItems) next.delete(item.path);
                  return next;
                });
              } else {
                setSelectedForRemoval((prev) => new Set([...prev, ...allVisibleItems.map((item) => item.path)]));
              }
            }}
            className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-50 dark:border-zinc-700 cursor-pointer">
            {allVisibleSelectedForRemoval
              ? tr("Desmarcar todos para remover", "Unselect all for removal")
              : query || (separateByType && collapsedGroups.size > 0)
                ? tr("Selecionar itens visíveis para remover", "Select visible items for removal")
                : tr("Selecionar todos para remover", "Select all for removal")}
          </button>
        </div>
      )}

      {query && files.length > 0 && visibleMedia.length + visibleDocs.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-zinc-400">{tr("Nenhum arquivo corresponde à busca.", "No files match your search.")}</p>
      )}

      {/* Sort Bar */}
      {files.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-paper/80 dark:bg-zinc-900/70 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-zinc-300">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              {tr("Ordenar lista:", "Sort list:")}
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-800 p-0.5 gap-0.5">
              {(
                [
                  { id: "added" as const, label: tr("Padrão", "Default") },
                  { id: "name" as const, label: tr("Nome", "Name") },
                  { id: "size" as const, label: tr("Tamanho", "Size") },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    sortBy === opt.id
                      ? "bg-paper dark:bg-zinc-900 text-emerald-700 dark:text-emerald-300 shadow-xs"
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
                onChange={(e) => setSeparateByType(e.target.checked)}
                className="accent-emerald-600"
              />
              <span>{tr("Separar por tipo de arquivo", "Separate by file type")}</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            title={tr("Inverter direção da ordenação", "Reverse sort order")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-medium cursor-pointer transition-colors"
          >
            {sortDir === "asc" ? (
              <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <ArrowDownZA className="w-3.5 h-3.5 text-emerald-500" />
            )}
            <span>
              {sortDir === "asc"
                ? sortBy === "added"
                  ? tr("Ordem original", "Original order")
                  : sortBy === "size"
                    ? tr("Menor → Maior", "Smallest first")
                    : tr("Crescente (A–Z)", "Ascending (A–Z)")
                : sortBy === "added"
                  ? tr("Ordem inversa", "Reverse order")
                  : sortBy === "size"
                    ? tr("Maior → Menor", "Largest first")
                    : tr("Decrescente (Z–A)", "Descending (Z–A)")}
            </span>
          </button>
        </div>
      )}

      {/* Contextual sticky bar right above the media/files blocks */}
      {selectedForRemoval.size > 0 && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-50/95 dark:bg-zinc-900/95 backdrop-blur-md px-4 py-2.5 shadow-lg">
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
                setSelectedForRemoval(new Set());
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
      {mediaFiles.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/40">
            <div className="flex items-center gap-2">
              <CombinedMediaIcon className="w-4 h-4 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {tr(
                  `Mídias (Imagem, Vídeo, Áudio) — ${mediaFiles.length}`,
                  `Media (Image, Video, Audio) — ${mediaFiles.length}`,
                )}
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 dark:text-zinc-400">
                {tr(
                  "Desmarque para copiar o original ou ignorar o arquivo",
                  "Uncheck to copy the original or skip this file",
                )}
              </span>
              <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                {formatBytes(mediaTotalBytes)}
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
            {visibleMedia.map((item, idx) => {
              const isSelected = selectedForRemoval.has(item.path);
              const groupKey = entryGroupKey(item);
              const expanded = isExpanded(item);
              const showTypeDivider =
                separateByType && (idx === 0 || entryGroupKey(visibleMedia[idx - 1]) !== groupKey);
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
                <Fragment key={item.path}>
                  {showTypeDivider && (
                    <EntryGroupHeader label={categoryBadgeLabel(item.probe.category, getFileExtension(item.path), tr)}
                      count={groupCounts.get(groupKey) ?? 0} collapsed={!expanded} onToggle={() => toggleGroup(groupKey)} />
                  )}
                  {expanded && <div
                    onDoubleClick={(e) => {
                      if (
                        e.target instanceof HTMLElement &&
                        e.target.closest("button, input, select, textarea, a, label")
                      ) {
                        return;
                      }
                      void openFileWithOs(item.path);
                    }}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-red-500/10"
                        : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input type="checkbox" checked={isSelected} disabled={disabled || loading}
                        onChange={(event) => toggleRowSelection(item.path, event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey, expandedMedia)}
                        className="accent-red-600 shrink-0"
                        title={tr("Selecionar para remover", "Select for removal")}
                        aria-label={tr(`Selecionar ${getBasename(item.path)} para remover`, `Select ${getBasename(item.path)} for removal`)} />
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
                              : willEditMetadata ? tr("Só metadados", "Metadata only")
                              : unsupportedFormat
                                ? tr("Original mantido", "Original kept")
                                : efficient ? tr("Já eficiente", "Already efficient") : tr("Não comprimir", "Skip compression")}
                          </span>
                        </label>
                      )}
                      {isAlreadyOpt && !resizing && item.included && onChangeMediaConfig && (
                        <HoverTooltip
                          content={imagePreservationHint(item, tr)}
                        >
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
                            <span>
                              {imagePreservationLabel(item, tr)}
                            </span>
                          </label>
                        </HoverTooltip>
                      )}
                      {!willConvert && !willEditMetadata && <OriginalActionSelect item={item} fallback={mediaConfig.originalAction} onChange={onOriginalAction} disabled={Boolean(disabled || loading)} />}
                      <span className="shrink-0" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")}>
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
                          {getBasename(item.path)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {item.relativePath}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
                        {categoryBadgeLabel(item.probe.category, getFileExtension(item.path), tr)}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.probe.size_bytes)}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSingle(item.path);
                        }}
                        title={tr("Remover da lista", "Remove from list")}
                        className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>}
                </Fragment>
              );
            })}
          </div>
        </section>
      )}

      {/* Documents / Other Group */}
      {docFiles.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm overflow-visible">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 rounded-t-2xl bg-slate-50/70 dark:bg-zinc-950/40">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {tr(
                  `Documentos e Outros Arquivos — ${docFiles.length}`,
                  `Documents and Other Files — ${docFiles.length}`,
                )}
              </h3>
              <HoverTooltip
                content={tr(
                  "Documentos e arquivos de sistema são compactados sem perda de qualidade na etapa de Empacotamento (aba Saída), separado da conversão de mídias.",
                  "Documents and system files are losslessly compressed in the Packaging step (Output tab), separate from media conversion.",
                )}
              >
                <Info className="w-3.5 h-3.5 text-sky-500 cursor-help" />
              </HoverTooltip>
            </div>
            <div className="flex items-center gap-2.5">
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
                {formatBytes(docTotalBytes)}
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 rounded-b-2xl">
            {visibleDocs.map((item, idx) => {
              const isSelected = selectedForRemoval.has(item.path);
              const groupKey = entryGroupKey(item);
              const expanded = isExpanded(item);
              const showTypeDivider =
                separateByType && (idx === 0 || entryGroupKey(visibleDocs[idx - 1]) !== groupKey);

              return (
                <Fragment key={item.path}>
                  {showTypeDivider && (
                    <EntryGroupHeader label={categoryBadgeLabel(item.probe.category, getFileExtension(item.path), tr)}
                      count={groupCounts.get(groupKey) ?? 0} collapsed={!expanded} onToggle={() => toggleGroup(groupKey)} />
                  )}
                  {expanded && <div
                    onDoubleClick={(e) => {
                      if (
                        e.target instanceof HTMLElement &&
                        e.target.closest("button, input, select, textarea, a, label")
                      ) {
                        return;
                      }
                      void openFileWithOs(item.path);
                    }}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors ${
                      isSelected
                        ? "bg-red-500/10"
                        : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input type="checkbox" checked={isSelected} disabled={disabled || loading}
                        onChange={(event) => toggleRowSelection(item.path, event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey, expandedDocs)}
                        className="accent-red-600"
                        title={tr("Selecionar para remover", "Select for removal")}
                        aria-label={tr(`Selecionar ${getBasename(item.path)} para remover`, `Select ${getBasename(item.path)} for removal`)} />
                      <span className="shrink-0" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")}>
                        <MediaThumbnail path={item.path} category="Other" size="md" />
                      </span>
                      <div className="min-w-0">
                        <div
                          className="text-sm font-medium text-slate-800 dark:text-zinc-100 truncate"
                          title={item.path}
                        >
                          {getBasename(item.path)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {item.relativePath}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
                        {categoryBadgeLabel(item.probe.category, getFileExtension(item.path), tr)}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.probe.size_bytes)}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSingle(item.path);
                        }}
                        title={tr("Remover da lista", "Remove from list")}
                        className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>}
                </Fragment>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
