import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getModalScrollMemory,
  getModalViewSettings,
  saveModalExpandedKeys,
  saveModalScrollMemory,
  saveModalViewSettings,
} from "../utils/modalScrollMemory";
import {
  ArrowDownZA,
  ArrowUpAZ,
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  Film,
  ImageIcon,
  Info,
  Layers,
  List,
  Music,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { MAX_ARCHIVE_VOLUME_MIB, openFileWithOs, validArchiveVolumeSize } from "../api";
import { useI18n } from "../i18n";
import {
  ArchiveFormat,
  ArchivePackConfig,
  Category,
  CustomOutputBlock,
  CustomPackSpec,
  FileOutputAction,
  InputFileItem,
  MediaConfig,
  OutputAdvancedConfig,
  OutputBlockAction,
  OutputBlockRule,
} from "../types";
import { formatBytes, getBasename } from "../utils/format";
import { SlidingPillTrack } from "./SlidingPillTrack";
import { defaultPackLevel, getLowerExtension, mediaAction } from "../utils/media";
import {
  clampPackLevelForFormat,
  containerExtensionForPlan,
  defaultOutputAdvancedConfig,
  formatArchiveMethodLabel,
  getOutputBlock,
  globalPackSpec,
  stripKnownArchiveExtension,
  type OutputPlanSummary,
} from "../utils/output";
import { MediaThumbnail } from "./MediaThumbnail";
import { Modal } from "./Modal";
import { PasswordInput } from "./PasswordInput";
import { HoverTooltip } from "./HoverTooltip";

interface Props {
  onClose: () => void;
  files: InputFileItem[];
  mediaConfig: MediaConfig;
  packConfig: ArchivePackConfig;
  config: OutputAdvancedConfig;
  onChange: (config: OutputAdvancedConfig) => void;
  plan: OutputPlanSummary;
  disabled: boolean;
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

const CATEGORY_COLORS: Record<Category, string> = {
  Image: "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-300",
  Video: "border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-300",
  Audio: "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300",
  Other: "border-teal-500/25 bg-teal-500/10 text-teal-600 dark:text-teal-300",
};
const CATEGORY_ICONS = { Image: ImageIcon, Video: Film, Audio: Music, Other: FileText };
const FIELD_CLASS =
  "w-full min-w-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-emerald-500 disabled:opacity-50";
const FIELD_LABEL_CLASS = "block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1";
const SECONDARY_BTN_CLASS =
  "px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

function categoryLabel(category: Category, tr: ReturnType<typeof useI18n>["tr"]) {
  switch (category) {
    case "Image": return tr("Imagem", "Image");
    case "Video": return tr("Vídeo", "Video");
    case "Audio": return tr("Áudio", "Audio");
    case "Other": return tr("Documento", "Document");
  }
}

function fileArchiveName(file: InputFileItem) {
  const name = getBasename(file.path);
  const ext = getLowerExtension(file.path);
  return ext && name.length > ext.length + 1 ? name.slice(0, -ext.length - 1) : name;
}

function MoveToCustomBlock({ blocks, current, disabled, label, onMove }: {
  blocks: Record<string, CustomOutputBlock>;
  current?: string;
  disabled: boolean;
  label: string;
  onMove: (key: string) => void;
}) {
  const { tr } = useI18n();
  const targets = Object.entries(blocks).filter(([key]) => key !== current);
  if (targets.length === 0 && !current) return null;
  return (
    <select aria-label={label} title={label} value="" disabled={disabled}
      onChange={(event) => onMove(event.target.value)}
      className={`${SECONDARY_BTN_CLASS} w-[5.25rem] max-w-full`}>
      <option value="" disabled>{tr("Mover…", "Move…")}</option>
      {current && <option value="automatic">{tr("Voltar à organização automática", "Return to automatic grouping")}</option>}
      <option value="__new__">{tr("+ Novo bloco…", "+ New block…")}</option>
      {targets.map(([key, spec]) => <option key={key} value={key}>{spec.archiveName || tr("Pacote sem nome", "Unnamed archive")}</option>)}
    </select>
  );
}

function FileListToggle({ count, expanded, onClick }: {
  count: number;
  expanded: boolean;
  onClick: () => void;
}) {
  const { tr } = useI18n();
  return (
    <button
      type="button"
      disabled={count === 0}
      aria-expanded={expanded}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-emerald-800 dark:text-emerald-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        expanded ? "border-emerald-500/60 bg-emerald-500/20" : "border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20"
      }`}
    >
      {tr(`Ver arquivos (${count})`, `View files (${count})`)}
      <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
  );
}

function BlockDestinationButtons({ action, disabled, onChange }: {
  action: OutputBlockAction;
  disabled: boolean;
  onChange: (action: OutputBlockAction) => void;
}) {
  const { tr } = useI18n();
  const options = [
    { id: "pack", label: tr("Empacotar", "Pack") },
    { id: "loose", label: tr("Sem empacotar (soltos)", "Leave unpacked (loose)") },
    { id: "exclude", label: tr("Remover da saída", "Exclude from output") },
  ] as const;
  const indicatorBg =
    action === "loose" ? "bg-sky-600" : action === "exclude" ? "bg-rose-600" : "bg-emerald-600";

  return (
    <div role="group" aria-label={tr("Ação do bloco", "Group action")} className="flex flex-wrap items-center gap-2.5">
      <span className={`${FIELD_LABEL_CLASS} mb-0`}>{tr("Ação do bloco", "Group action")}</span>
      <SlidingPillTrack
        selection={action}
        indicatorClassName={`rounded-md ${indicatorBg} shadow-xs`}
        className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]"
      >
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={disabled}
            aria-pressed={action === option.id}
            onClick={() => onChange(option.id)}
            className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
              action === option.id ? "text-white" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            {option.label}
          </button>
        ))}
      </SlidingPillTrack>
    </div>
  );
}

function archiveDescription(spec: CustomPackSpec, count: number, isEn: boolean) {
  const stem = stripKnownArchiveExtension(spec.archiveName);
  const name = spec.format === "zst" && count === 1 ? stem : `${stem}.${containerExtensionForPlan(spec.format, count)}`;
  return `${name} · ${formatArchiveMethodLabel(spec.format, spec.level, isEn)}`;
}

function PackFields({
  spec,
  onChange,
  disabled,
  globalVolumeSize,
}: {
  spec: CustomPackSpec;
  onChange: (spec: CustomPackSpec) => void;
  disabled: boolean;
  globalVolumeSize?: number | null;
}) {
  const { tr } = useI18n();
  const passwordId = useId();
  const volumeSize = spec.volumeSizeMiB === undefined ? globalVolumeSize : spec.volumeSizeMiB;
  const fixedLevel = spec.format === "zip";
  const maxLevel = spec.format === "7z_lzma2" ? 9 : 19;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
      <label className="block sm:col-span-5">
        <span className={FIELD_LABEL_CLASS}>{tr("Nome do pacote", "Archive name")}</span>
        <input
          className={FIELD_CLASS}
          value={spec.archiveName}
          disabled={disabled}
          onChange={(e) => onChange({ ...spec, archiveName: e.target.value })}
        />
      </label>

      <label className="block sm:col-span-4">
        <span className={FIELD_LABEL_CLASS}>{tr("Formato", "Format")}</span>
        <select
          className={`${FIELD_CLASS} cursor-pointer`}
          value={spec.format}
          disabled={disabled}
          onChange={(e) => {
            const format = e.target.value as ArchiveFormat;
            onChange({
              ...spec,
              format,
              level: defaultPackLevel(format),
              encrypt: format !== "zst" && spec.encrypt,
            });
          }}
        >
          <option value="zst">.zst / .tar.zst</option>
          <option value="7z">.7z (Zstd)</option>
          <option value="7z_lzma2">.7z (LZMA2)</option>
          <option value="zip">.zip (Deflate)</option>
        </select>
      </label>

      <label className="block sm:col-span-3">
        <span className={FIELD_LABEL_CLASS}>
          {fixedLevel
            ? tr("Nível (fixo)", "Level (fixed)")
            : tr(`Nível (1–${maxLevel})`, `Level (1–${maxLevel})`)}
        </span>
        <input
          type="number"
          className={FIELD_CLASS}
          value={clampPackLevelForFormat(spec.format, spec.level)}
          min={fixedLevel ? 5 : 1}
          max={fixedLevel ? 5 : maxLevel}
          disabled={disabled || fixedLevel}
          onChange={(e) => {
            if (Number.isFinite(e.target.valueAsNumber)) {
              onChange({ ...spec, level: clampPackLevelForFormat(spec.format, e.target.valueAsNumber) });
            }
          }}
        />
      </label>

      <div className="sm:col-span-12 space-y-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-emerald-600"
              disabled={disabled}
              checked={Boolean(spec.encrypt)}
              onChange={(e) => {
                const encrypt = e.target.checked;
                onChange({ ...spec, encrypt, format: encrypt && spec.format === "zst" ? "7z" : spec.format });
              }}
            />
            <span>{tr("Proteger pacote com senha", "Protect archive with a password")}</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                className="accent-emerald-600"
                disabled={disabled}
                checked={volumeSize != null}
                onChange={(e) => onChange({
                  ...spec,
                  volumeSizeMiB: e.target.checked
                    ? (validArchiveVolumeSize(globalVolumeSize ?? 0) ? globalVolumeSize : 100)
                    : null,
                })}
              />
              {tr("Dividir em volumes", "Split into volumes")}
            </label>
            {volumeSize != null && (
              <>
                <label className="inline-flex items-center gap-1.5 font-normal">
                  <input
                    type="number"
                    aria-label={tr("Tamanho máximo por volume (MiB)", "Maximum size per volume (MiB)")}
                    min={1}
                    max={MAX_ARCHIVE_VOLUME_MIB}
                    step={1}
                    disabled={disabled}
                    aria-invalid={!validArchiveVolumeSize(volumeSize)}
                    className={`${FIELD_CLASS} max-w-[5rem] px-2 py-1 aria-invalid:border-red-500`}
                    value={volumeSize || ""}
                    onChange={(e) => onChange({ ...spec, volumeSizeMiB: Number(e.target.value) })}
                  />
                  MiB
                </label>
                <HoverTooltip content={tr(
                  "Mantenha todos os volumes na mesma pasta e abra a primeira parte (.001).",
                  "Keep all volumes in the same folder and open the first part (.001).",
                )}>
                  <Info className="size-3.5 text-slate-500 dark:text-zinc-400" aria-hidden="true" />
                </HoverTooltip>
              </>
            )}
          </div>
        </div>
        {spec.encrypt && (
          <div className="sm:max-w-sm">
            <label htmlFor={passwordId} className={FIELD_LABEL_CLASS}>
              {tr("Senha do pacote", "Archive password")}
            </label>
            <PasswordInput
              id={passwordId}
              className={FIELD_CLASS}
              disabled={disabled}
              value={spec.password ?? ""}
              onChange={(e) => onChange({ ...spec, password: e.target.value })}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function PerFileOutputEditorModal({
  onClose,
  files,
  mediaConfig,
  packConfig,
  config,
  onChange,
  plan,
  disabled,
  onSetPathsIncluded: _onSetPathsIncluded,
  onRemovePaths,
  onMultiSelectStateChange,
  onRequestConfirm,
}: Props) {
  const { lang, tr } = useI18n();
  const { splitMode, detachedPaths, fileOverrides, blockRules } = config;
  const customBlocks = config.customBlocks ?? {};
  const detached = useMemo(() => new Set(detachedPaths), [detachedPaths]);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"added" | "name" | "size" | "date">(() =>
    getModalViewSettings("output")?.sortBy ?? "added");
  const [descending, setDescending] = useState(() => getModalViewSettings("output")?.descending ?? false);
  useEffect(() => {
    saveModalViewSettings("output", { sortBy, descending });
  }, [sortBy, descending]);
  const [expandedBlocks, setExpandedBlocks] = useState<Set<string>>(
    () => new Set(getModalScrollMemory("output")?.expandedKeys ?? []),
  );

  useEffect(() => {
    saveModalExpandedKeys("output", expandedBlocks);
  }, [expandedBlocks]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [hasMultiSelectChanges, setHasMultiSelectChanges] = useState(false);
  const [bulkCustomizeOpen, setBulkCustomizeOpen] = useState(false);
  const [bulkCustomAction, setBulkCustomAction] = useState<FileOutputAction | null>(null);
  const [bulkPackSpec, setBulkPackSpec] = useState<CustomPackSpec>(() =>
    globalPackSpec("Pacote personalizado", packConfig),
  );
  const [renderBudget, setRenderBudget] = useState(() =>
    Math.max(50, getModalScrollMemory("output")?.renderBudget ?? 50),
  );
  const renderBudgetRef = useRef(renderBudget);
  renderBudgetRef.current = renderBudget;
  const pendingJumpBottomRef = useRef<ScrollBehavior | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const multiSelectSnapshotRef = useRef<{
    config: OutputAdvancedConfig;
    editingFiles: Set<string>;
  } | null>(null);
  const [resetAllSpinning, setResetAllSpinning] = useState(false);
  const [resetAllSpinKey, setResetAllSpinKey] = useState(0);
  const resetAllTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingFiles, setEditingFiles] = useState<Set<string>>(new Set());

  const configRef = useRef(config);
  configRef.current = config;
  const editingFilesRef = useRef(editingFiles);
  editingFilesRef.current = editingFiles;
  const multiSelectModeRef = useRef(multiSelectMode);
  multiSelectModeRef.current = multiSelectMode;

  const captureMultiSelectSnapshot = () => {
    const snapCustomBlocks: Record<string, CustomOutputBlock> = {};
    for (const [k, v] of Object.entries(configRef.current.customBlocks ?? {})) {
      snapCustomBlocks[k] = { ...v };
    }
    const snapOverrides: OutputAdvancedConfig["fileOverrides"] = {};
    for (const [k, v] of Object.entries(configRef.current.fileOverrides)) {
      snapOverrides[k] = {
        ...v,
        ...(v.customPack ? { customPack: { ...v.customPack } } : {}),
      };
    }
    multiSelectSnapshotRef.current = {
      config: {
        ...configRef.current,
        detachedPaths: [...configRef.current.detachedPaths],
        fileOverrides: snapOverrides,
        blockRules: { ...configRef.current.blockRules },
        customBlocks: snapCustomBlocks,
      },
      editingFiles: new Set(editingFilesRef.current),
    };
  };

  const enterMultiSelect = (initialPath?: string) => {
    if (!multiSelectModeRef.current) {
      captureMultiSelectSnapshot();
      setHasMultiSelectChanges(false);
      setBulkCustomizeOpen(false);
      setBulkCustomAction(null);
      setBulkPackSpec(globalPackSpec(tr("Pacote personalizado", "Custom archive"), packConfig));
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
      setEditingFiles(snap.editingFiles);
    }
    multiSelectSnapshotRef.current = null;
    setHasMultiSelectChanges(false);
    setBulkCustomizeOpen(false);
    setBulkCustomAction(null);
    setSelectedPaths(new Set());
    setSelectionAnchor(null);
    setMultiSelectMode(false);
  };

  const applyMultiSelect = () => {
    multiSelectSnapshotRef.current = null;
    setHasMultiSelectChanges(false);
    setBulkCustomizeOpen(false);
    setBulkCustomAction(null);
    setSelectedPaths(new Set());
    setSelectionAnchor(null);
    setMultiSelectMode(false);
  };

  useEffect(() => {
    return () => {
      if (resetAllTimerRef.current) clearTimeout(resetAllTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onSelectEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string; path?: string }>).detail;
      if (!detail || detail.scope !== "output-modal" || !detail.path) return;
      enterMultiSelect(detail.path);
    };
    const onCancelEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string | null }>).detail;
      if (detail?.scope !== "output-modal") return;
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
    onMultiSelectStateChange?.(multiSelectMode, Array.from(selectedPaths));
    return () => {
      onMultiSelectStateChange?.(false, []);
    };
  }, [multiSelectMode, selectedPaths, onMultiSelectStateChange]);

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
    if (!multiSelectMode) {
      multiSelectSnapshotRef.current = null;
      setHasMultiSelectChanges(false);
      setBulkCustomizeOpen(false);
      setSelectedPaths(new Set());
      setSelectionAnchor(null);
    }
  }, [multiSelectMode]);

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

  const locale = lang === "pt" ? "pt-BR" : "en";
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }),
    [locale],
  );

  const indexedActive = useMemo(() => {
    return files
      .filter((file) => mediaAction(file, mediaConfig) !== "skip")
      .map((file) => {
        const basename = getBasename(file.path);
        return { file, basename, lowerName: basename.toLocaleLowerCase() };
      });
  }, [files, mediaConfig]);

  const sortedEntries = useMemo(() => {
    if (sortBy === "added") {
      return descending ? [...indexedActive].reverse() : indexedActive;
    }
    const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    const direction = descending ? -1 : 1;
    return [...indexedActive].sort((a, b) => {
      const nameOrder = names.compare(a.basename, b.basename);
      if (sortBy === "size") return direction * (a.file.probe.size_bytes - b.file.probe.size_bytes) || nameOrder;
      if (sortBy === "date") {
        if (a.file.modifiedAtMs == null) return b.file.modifiedAtMs == null ? nameOrder : 1;
        if (b.file.modifiedAtMs == null) return -1;
        return direction * (a.file.modifiedAtMs - b.file.modifiedAtMs) || nameOrder;
      }
      return direction * nameOrder;
    });
  }, [indexedActive, sortBy, descending, locale]);

  const activeFiles = useMemo(() => sortedEntries.map((e) => e.file), [sortedEntries]);

  const search = query.trim().toLocaleLowerCase();
  const filteredFiles = useMemo(() => {
    if (!search) return activeFiles;
    return sortedEntries.filter((entry) => entry.lowerName.includes(search)).map((e) => e.file);
  }, [sortedEntries, activeFiles, search]);

  const didFilterMountRef = useRef(false);
  useEffect(() => {
    if (!didFilterMountRef.current) {
      didFilterMountRef.current = true;
      return;
    }
    setRenderBudget(50);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      saveModalScrollMemory("output", 0, 50);
    }
  }, [splitMode, search, sortBy, descending]);

  useLayoutEffect(() => {
    const saved = getModalScrollMemory("output");
    const el = scrollContainerRef.current;
    if (!el || !saved) return;
    el.scrollTop = saved.scrollTop;
    const raf = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = saved.scrollTop;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const automaticBlockFiles = useMemo(() => {
    const byBlock = new Map<string, InputFileItem[]>();
    if (splitMode === "none") return byBlock;
    for (const file of activeFiles) {
      if (detached.has(file.path) || fileOverrides[file.path]?.customBlockId) continue;
      const block = getOutputBlock(file, splitMode, lang);
      const members = byBlock.get(block.key);
      if (members) members.push(file);
      else byBlock.set(block.key, [file]);
    }
    return byBlock;
  }, [activeFiles, splitMode, detached, fileOverrides, lang]);

  const { manualFiles, groups } = useMemo(() => {
    const manual: InputFileItem[] = [];
    const blockMap = new Map<string, ReturnType<typeof getOutputBlock> & { files: InputFileItem[]; totalCount: number }>();

    for (const file of filteredFiles) {
      const blockId = fileOverrides[file.path]?.customBlockId;
      if (blockId && customBlocks[blockId]) continue;
      if (splitMode === "none" || detached.has(file.path)) {
        manual.push(file);
        continue;
      }
      const block = getOutputBlock(file, splitMode, lang);
      const existing = blockMap.get(block.key);
      if (existing) {
        existing.files.push(file);
      } else {
        blockMap.set(block.key, {
          ...block,
          files: [file],
          totalCount: automaticBlockFiles.get(block.key)?.length ?? 1,
        });
      }
    }
    return {
      manualFiles: manual,
      groups: [...blockMap.values()].sort((a, b) => a.label.localeCompare(b.label, locale)),
    };
  }, [filteredFiles, fileOverrides, customBlocks, splitMode, detached, lang, automaticBlockFiles, locale]);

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
    const behavior = pendingJumpBottomRef.current;
    if (!behavior) return;
    pendingJumpBottomRef.current = null;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, [renderBudget, manualFiles.length]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onJumpBottom = (event: Event) => {
      event.preventDefault();
      const behavior =
        (event as CustomEvent<{ behavior?: ScrollBehavior }>).detail?.behavior ?? "smooth";
      if (renderBudgetRef.current >= manualFiles.length) {
        el.scrollTo({ top: el.scrollHeight, behavior });
        return;
      }
      pendingJumpBottomRef.current = behavior;
      setRenderBudget(manualFiles.length);
    };
    el.addEventListener("omega:scroll-jump-bottom", onJumpBottom);
    return () => {
      el.removeEventListener("omega:scroll-jump-bottom", onJumpBottom);
      if (el.clientHeight > 0) {
        saveModalScrollMemory("output", el.scrollTop, renderBudgetRef.current);
      }
    };
  }, [manualFiles.length]);

  function setRule(key: string, rule: OutputBlockRule) {
    onChange({ ...config, blockRules: { ...blockRules, [key]: rule } });
  }

  function nextCustomBlockInfo() {
    const used = new Set([packConfig.archiveName, ...Object.values(customBlocks).map((spec) => spec.archiveName)]);
    let number = Object.keys(customBlocks).length + 1;
    let name = tr(`Pacote personalizado ${number}`, `Custom archive ${number}`);
    while (used.has(name)) {
      number += 1;
      name = tr(`Pacote personalizado ${number}`, `Custom archive ${number}`);
    }
    while (customBlocks[`manual:${number}`]) number += 1;
    return { key: `manual:${number}`, name };
  }

  function addCustomBlock() {
    const { key, name } = nextCustomBlockInfo();
    onChange({ ...config, customBlocks: { ...customBlocks, [key]: globalPackSpec(name, packConfig) } });
  }

  function createBlockWithFiles(paths: string[]) {
    if (disabled || paths.length === 0) return;
    const { key, name } = nextCustomBlockInfo();
    const nextOverrides = { ...fileOverrides };
    for (const path of paths) {
      nextOverrides[path] = { action: "custom_pack", customBlockId: key };
    }
    const moveSet = new Set(paths);
    onChange({
      ...config,
      customBlocks: { ...customBlocks, [key]: globalPackSpec(name, packConfig) },
      fileOverrides: nextOverrides,
      detachedPaths: detachedPaths.filter((p) => !moveSet.has(p)),
    });
    setExpandedBlocks((prev) => new Set(prev).add(key));
  }

  function moveFiles(paths: string[], key: string) {
    if (key === "__new__") {
      createBlockWithFiles(paths);
      return;
    }
    const next = { ...fileOverrides };
    for (const path of paths) {
      if (key === "automatic") delete next[path];
      else next[path] = { action: "custom_pack", customBlockId: key };
    }
    onChange({ ...config, fileOverrides: next });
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
      setSelectedPaths((prev) => new Set(prev).add(path));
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

  function removeCustomBlock(key: string) {
    const remaining = { ...customBlocks };
    delete remaining[key];
    const moves = Object.fromEntries(Object.entries(fileOverrides).filter(([, override]) => override.customBlockId !== key));
    onChange({ ...config, customBlocks: remaining, fileOverrides: moves });
  }

  function setFileEditor(path: string, open: boolean) {
    setEditingFiles((current) => {
      const next = new Set(current);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });
  }

  function setFileAction(file: InputFileItem, action: FileOutputAction, spec?: CustomPackSpec) {
    const next = { ...fileOverrides };
    if (action === "global") delete next[file.path];
    else if (action === "custom_pack") {
      next[file.path] = {
        action,
        customPack: spec ?? next[file.path]?.customPack ?? globalPackSpec(fileArchiveName(file), packConfig),
      };
    } else {
      next[file.path] = { action };
    }
    onChange({ ...config, fileOverrides: next });
  }

  function toggleBlockExpanded(key: string) {
    setExpandedBlocks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const title = tr("Saída personalizada", "Custom output");
  const dirty =
    splitMode !== "none" ||
    detachedPaths.length > 0 ||
    Object.keys(customBlocks).length > 0 ||
    Object.keys(blockRules).length > 0 ||
    Object.keys(fileOverrides).length > 0;

  const directionLabel =
    sortBy === "name"
      ? (descending ? "Z → A" : "A → Z")
      : sortBy === "size"
        ? (descending ? tr("Maior → Menor", "Largest → Smallest") : tr("Menor → Maior", "Smallest → Largest"))
        : descending
          ? tr("Mais recentes", "Newest first")
          : tr("Mais antigos", "Oldest first");
  const packCount = plan.customPacks.length + Number(plan.mainPackFiles.length > 0);

  return (
    <Modal title={title} onClose={onClose} alignTop>
      <div className="w-full max-w-4xl h-[86dvh] flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-2xl overflow-hidden">
        {/* Elevated Modal Header & Filter Controls */}
        <div className="relative z-10 shrink-0 border-b-2 border-slate-300/80 dark:border-zinc-700/90 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.22)] dark:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.65)] bg-paper dark:bg-zinc-900">
        {/* Faixa 1 — Title Bar */}
        <div className={`px-5 ${multiSelectMode ? "py-2.5" : "py-4"} border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 transition-[padding] duration-150`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-5 h-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100 truncate">
                {title}
              </h3>
              {!multiSelectMode && (
                <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                  {tr(
                    "Por padrão os arquivos seguem o pacote global fora do menu até serem personalizados ou agrupados.",
                    "By default files follow the global archive settings until customized or grouped.",
                  )}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Fechar", "Close")}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Faixa 2 — Mode Pills & Reset */}
        <div className="px-5 py-2.5 border-b border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 flex flex-wrap items-center justify-between gap-2">
          <SlidingPillTrack
            role="group"
            aria-label={tr("Organização dos arquivos", "File organization")}
            selection={splitMode}
            indicatorClassName="rounded-full bg-emerald-600 shadow-xs"
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            {(["none", "by_type", "by_extension"] as const).map((mode) => {
              const Icon = mode === "none" ? List : mode === "by_type" ? Layers : Tag;
              const active = splitMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  data-initial-focus={active ? "" : undefined}
                  onClick={() => onChange({ ...config, splitMode: mode === splitMode ? "none" : mode })}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    active
                      ? "text-white"
                      : "bg-paper dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {mode === "none"
                      ? tr("Arquivo por arquivo", "File by file")
                      : mode === "by_type"
                        ? tr("Por tipo de arquivo", "By file type")
                        : tr("Por extensão de arquivo", "By file extension")}
                  </span>
                </button>
              );
            })}
          </SlidingPillTrack>

          {(dirty || resetAllSpinning) && (() => {
            const exiting = !dirty && resetAllSpinning;
            return (
              <button
                type="button"
                disabled={disabled}
                tabIndex={exiting ? -1 : undefined}
                aria-hidden={exiting ? true : undefined}
                onClick={() => {
                  if (!exiting) setConfirmReset(true);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50 ${
                  exiting ? "pointer-events-none reset-btn-exit" : ""
                }`}
              >
                <RotateCcw
                  key={resetAllSpinKey}
                  className={resetAllSpinning ? "w-3.5 h-3.5 reset-icon-spin text-emerald-600 dark:text-emerald-400" : "w-3.5 h-3.5"}
                  aria-hidden="true"
                />
                <span>{tr("Restaurar todos", "Reset all")}</span>
              </button>
            );
          })()}
        </div>

        {/* Faixa 3 — Search & Sort Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 border-b border-slate-200/70 dark:border-zinc-800/70 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={tr("Buscar arquivo", "Search file")}
              placeholder={tr("Buscar arquivo", "Search file")}
              className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-zinc-400 font-medium">
                {tr("Ordenar", "Sort")}
              </span>
              <select
                aria-label={tr("Ordenar por", "Sort by")}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs cursor-pointer"
              >
                <option value="added">{tr("Ordem de importação", "Import order")}</option>
                <option value="name">{tr("Nome", "Name")}</option>
                <option value="size">{tr("Tamanho", "Size")}</option>
                <option value="date">{tr("Data de modificação", "Date modified")}</option>
              </select>
              <button
                type="button"
                onClick={() => setDescending(!descending)}
                title={tr("Inverter direção da ordenação", "Invert sort direction")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-2.5 py-1.5 font-semibold text-slate-700 dark:text-zinc-200 transition cursor-pointer"
              >
                {descending
                  ? <ArrowDownZA className="w-3.5 h-3.5 text-emerald-500" />
                  : <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-500" />}
                <span>{directionLabel}</span>
              </button>
            </div>
            <button type="button" disabled={disabled} onClick={addCustomBlock}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap ${SECONDARY_BTN_CLASS}`}>
              <Plus className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              {tr("Criar bloco", "Create group")}
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
              {search
                ? tr(
                    `${filteredFiles.length} de ${activeFiles.length} arquivo(s)`,
                    `${filteredFiles.length} of ${activeFiles.length} file(s)`,
                  )
                : tr(`${activeFiles.length} arquivo(s)`, `${activeFiles.length} file(s)`)}
            </span>

            <button
              type="button"
              disabled={disabled || activeFiles.length === 0}
              aria-pressed={multiSelectMode}
              onClick={() => (multiSelectMode ? cancelMultiSelect() : enterMultiSelect())}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer disabled:opacity-45 ${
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
        </div>

        {/* Bulk Multi-Select Toolbar */}
        {multiSelectMode && (() => {
          const selectedList = Array.from(selectedPaths);
          const activeByPath = new Map(activeFiles.map((f) => [f.path, f]));
          const selectedItems = selectedList
            .map((p) => activeByPath.get(p))
            .filter((f): f is InputFileItem => Boolean(f));
          const blockEntries = Object.entries(customBlocks);

          const applyBulkAction = (action: FileOutputAction, spec?: CustomPackSpec) => {
            const next = { ...fileOverrides };
            const nextEditing = new Set(editingFiles);
            for (const f of selectedItems) {
              const hasBlock = splitMode !== "none" && !detached.has(f.path);
              if (action === "global") {
                if (hasBlock) next[f.path] = { action: "main_pack" };
                else delete next[f.path];
                nextEditing.delete(f.path);
              } else if (action === "custom_pack") {
                next[f.path] = {
                  action: "custom_pack",
                  customPack: spec ?? next[f.path]?.customPack ?? bulkPackSpec,
                };
              } else {
                next[f.path] = { action };
              }
            }
            onChange({ ...config, fileOverrides: next });
            setEditingFiles(nextEditing);
            setHasMultiSelectChanges(true);
          };

          const handleBulkRemoveFromBatch = () => {
            if (disabled || !onRemovePaths || selectedItems.length === 0) return;
            const paths = selectedItems.map((i) => i.path);
            const count = paths.length;
            const perform = () => {
              onRemovePaths(paths);
              setSelectedPaths(new Set());
              setSelectionAnchor(null);
              setHasMultiSelectChanges(false);
            };
            if (onRequestConfirm) {
              onRequestConfirm({
                title:
                  count === 1
                    ? tr("Remover 1 arquivo do lote?", "Remove 1 file from the batch?")
                    : tr(`Remover ${count} arquivos do lote?`, `Remove ${count} files from the batch?`),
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
          };

          return (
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
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={bulkCustomizeOpen}
                      onClick={() => {
                        setBulkCustomizeOpen((v) => {
                          if (!v) setBulkCustomAction(null);
                          return !v;
                        });
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer disabled:opacity-50 ${
                        bulkCustomizeOpen
                          ? "border-emerald-500 bg-emerald-600 text-white"
                          : "border-emerald-500/40 bg-paper dark:bg-zinc-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{tr("Personalizar", "Customize")}</span>
                    </button>

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        createBlockWithFiles(selectedItems.map((i) => i.path));
                        setHasMultiSelectChanges(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{tr("Colocar em novo bloco", "Put in new group")}</span>
                    </button>

                    {blockEntries.length > 0 && (
                      <select
                        aria-label={tr("Mover selecionados para bloco", "Move selected to group")}
                        value=""
                        disabled={disabled}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          moveFiles(selectedItems.map((i) => i.path), e.target.value);
                          setHasMultiSelectChanges(true);
                        }}
                        className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1 font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer disabled:opacity-50"
                      >
                        <option value="" disabled>{tr("Mover para bloco…", "Move to group…")}</option>
                        {blockEntries.map(([k, spec]) => (
                          <option key={k} value={k}>{spec.archiveName || tr("Pacote sem nome", "Unnamed archive")}</option>
                        ))}
                      </select>
                    )}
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
                          onClick={handleBulkRemoveFromBatch}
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

              {bulkCustomizeOpen && selectedItems.length > 0 && (
                <div className="panel-reveal rounded-xl border border-emerald-500/35 bg-paper dark:bg-zinc-900 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SlidingPillTrack
                      role="group"
                      aria-label={tr("Destino dos selecionados", "Selected files output")}
                      selection={bulkCustomAction}
                      indicatorClassName={`rounded-md shadow-xs ${
                        bulkCustomAction === "separate"
                          ? "bg-sky-600"
                          : bulkCustomAction === "custom_pack"
                            ? "bg-emerald-600"
                            : bulkCustomAction === "exclude"
                              ? "bg-rose-600"
                              : "bg-slate-900 dark:bg-zinc-100"
                      }`}
                      className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60 p-0.5 text-[11px]"
                    >
                      {(
                        [
                          {
                            value: "global" as FileOutputAction,
                            label: tr("Pacote padrão", "Standard archive"),
                            activeText: "text-white dark:text-zinc-900",
                          },
                          {
                            value: "separate" as FileOutputAction,
                            label: tr("Solto", "Loose"),
                            activeText: "text-white",
                          },
                          {
                            value: "custom_pack" as FileOutputAction,
                            label: tr("Pacote próprio", "Own archive"),
                            activeText: "text-white",
                          },
                          {
                            value: "exclude" as FileOutputAction,
                            label: tr("Remover da saída", "Exclude from output"),
                            activeText: "text-white",
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = bulkCustomAction === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={disabled}
                            aria-pressed={selected}
                            onClick={() => {
                              setBulkCustomAction(opt.value);
                              if (opt.value === "custom_pack") {
                                applyBulkAction("custom_pack", bulkPackSpec);
                              } else {
                                applyBulkAction(opt.value);
                              }
                            }}
                            className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                              selected
                                ? opt.activeText
                                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </SlidingPillTrack>
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                      {bulkCustomAction === null
                        ? tr(
                            `Escolha uma opção para aplicar a ${selectedItems.length} arquivo(s)`,
                            `Choose an option to apply to ${selectedItems.length} file(s)`,
                          )
                        : tr(
                            `Aplicado a ${selectedItems.length} arquivo(s) selecionado(s)`,
                            `Applies to ${selectedItems.length} selected file(s)`,
                          )}
                    </span>
                  </div>

                  {bulkCustomAction === "custom_pack" && (
                    <div className="pt-2 border-t border-emerald-500/20">
                      <PackFields
                        spec={bulkPackSpec}
                        disabled={disabled}
                        globalVolumeSize={packConfig.volumeSizeMiB}
                        onChange={(nextSpec) => {
                          setBulkPackSpec(nextSpec);
                          applyBulkAction("custom_pack", nextSpec);
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        </div>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientHeight <= 0) return;
            let nextBudget = renderBudget;
            if (
              renderBudget < manualFiles.length &&
              el.scrollTop + el.clientHeight >= el.scrollHeight - 500
            ) {
              nextBudget = Math.min(manualFiles.length, renderBudget + 50);
              setRenderBudget(nextBudget);
            }
            saveModalScrollMemory("output", el.scrollTop, nextBudget);
          }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-slate-100/65 dark:bg-zinc-950/65 shadow-[inset_0_6px_12px_-8px_rgba(0,0,0,0.16)] dark:shadow-[inset_0_8px_16px_-8px_rgba(0,0,0,0.55)] p-4 sm:p-5 space-y-3"
        >
          {Object.entries(customBlocks).map(([key, spec]) => {
            const members = activeFiles.filter((file) => fileOverrides[file.path]?.customBlockId === key);
            const visible = members.filter((file) => !search || getBasename(file.path).toLocaleLowerCase().includes(search));
            if (search && visible.length === 0) return null;
            const expanded = expandedBlocks.has(key) || Boolean(search);
            const action = spec.action ?? "pack";
            const updateBlock = (next: CustomOutputBlock) =>
              onChange({ ...config, customBlocks: { ...customBlocks, [key]: next } });
            return (
              <article key={key} className="space-y-3 rounded-xl border border-emerald-500/45 bg-emerald-500/5 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                    {multiSelectMode && visible.length > 0 && (() => {
                      const selCount = visible.filter((f) => selectedPaths.has(f.path)).length;
                      const allSel = selCount === visible.length;
                      const someSel = selCount > 0 && selCount < visible.length;
                      return (
                        <label
                          onClick={(e) => e.stopPropagation()}
                          title={tr("Selecionar todos deste bloco", "Select all in this group")}
                          className="inline-flex items-center justify-center w-8 h-8 -ml-1.5 -my-1 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                        >
                          <input
                            type="checkbox"
                            checked={allSel}
                            ref={(el) => {
                              if (el) el.indeterminate = someSel;
                            }}
                            disabled={disabled}
                            onChange={() => {
                              setSelectedPaths((prev) => {
                                const next = new Set(prev);
                                if (allSel) {
                                  for (const m of visible) next.delete(m.path);
                                } else {
                                  for (const m of visible) next.add(m.path);
                                }
                                return next;
                              });
                              if (visible[0]) setSelectionAnchor(visible[0].path);
                            }}
                            aria-label={spec.archiveName || tr("Selecionar bloco", "Select group")}
                            className="accent-emerald-600 checkbox-pop cursor-pointer"
                          />
                        </label>
                      );
                    })()}
                    <Layers className="size-4 shrink-0 text-emerald-500" aria-hidden="true" />
                    <span className="truncate">{spec.archiveName || tr("Pacote sem nome", "Unnamed archive")}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {members.length > 0 && <MoveToCustomBlock blocks={customBlocks} current={key} disabled={disabled}
                      label={tr("Mover todos os arquivos…", "Move all files…")}
                      onMove={(target) => moveFiles(members.map((file) => file.path), target)} />}
                    <FileListToggle count={members.length} expanded={expanded} onClick={() => toggleBlockExpanded(key)} />
                    <button type="button" className={SECONDARY_BTN_CLASS} disabled={disabled}
                      title={tr("Os arquivos voltam à organização automática", "Files return to automatic grouping")}
                      onClick={() => removeCustomBlock(key)}>
                      {tr("Excluir bloco", "Remove group")}
                    </button>
                  </div>
                </div>
                <BlockDestinationButtons action={action} disabled={disabled} onChange={(next) => updateBlock({ ...spec, action: next })} />
                {action === "pack" && (
                  <div className="panel-reveal">
                    <PackFields spec={spec} disabled={disabled} globalVolumeSize={packConfig.volumeSizeMiB}
                      onChange={(next) => updateBlock({ ...spec, ...next })} />
                  </div>
                )}
                {expanded && visible.length > 0 && (
                  <div className="panel-reveal max-h-[36dvh] space-y-1.5 overflow-y-auto border-t border-emerald-500/20 pt-2">
                    {visible.map((file) => {
                      const isRowSelected = multiSelectMode && selectedPaths.has(file.path);
                      return (
                        <div
                          key={file.path}
                          data-context-file-path={file.path}
                          data-context-scope="output-modal"
                          className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 ${
                            isRowSelected ? "bg-emerald-500/10" : ""
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2 text-xs">
                            {multiSelectMode && (
                              <label
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center justify-center w-8 h-8 -ml-1.5 -my-1 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                              >
                                <input
                                  type="checkbox"
                                  checked={isRowSelected}
                                  disabled={disabled}
                                  onChange={(e) =>
                                    toggleRowSelected(
                                      file.path,
                                      e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                                    )
                                  }
                                  aria-label={getBasename(file.path)}
                                  className="accent-emerald-600 checkbox-pop cursor-pointer"
                                />
                              </label>
                            )}
                            <MediaThumbnail path={file.path} category={file.probe.category} size="sm" />
                            <span className="truncate" title={file.path}>{getBasename(file.path)}</span>
                          </div>
                          <MoveToCustomBlock blocks={customBlocks} current={key} disabled={disabled}
                            label={tr("Mover arquivo…", "Move file…")} onMove={(target) => moveFiles([file.path], target)} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
          {activeFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhum arquivo disponível para a saída.", "No files available for output.")}
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhum arquivo corresponde à busca.", "No files match your search.")}
            </div>
          ) : (
            <>
              {groups.length > 0 && (
                <div className="space-y-3">
                  {groups.map((block) => {
                    const rule = blockRules[block.key];
                    const global = rule?.mode !== "custom";
                    const initial = globalPackSpec(block.archiveName, packConfig);
                    const spec = rule?.mode === "custom" && rule.action === "pack" ? rule.customPack : initial;
                    const isExpanded = expandedBlocks.has(block.key) || Boolean(search);
                    const cat = block.files[0].probe.category;
                    const Icon = CATEGORY_ICONS[cat];
                    const cardTone =
                      global
                        ? "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40"
                        : rule?.action === "exclude"
                          ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-80"
                          : "border-emerald-500/45 bg-emerald-500/5";
                    const description =
                      rule?.mode === "custom" && rule.action === "loose"
                        ? tr("Sem empacotar (soltos)", "Unpacked (loose files)")
                        : rule?.mode === "custom" && rule.action === "exclude"
                          ? tr("Removido da saída", "Excluded from output")
                          : `${archiveDescription(spec, block.totalCount, lang === "en")} · ${
                              spec.encrypt ? tr("Com senha", "Password protected") : tr("Sem senha", "No password")
                            }`;

                    return (
                      <article key={block.key} className={`rounded-xl border p-3.5 space-y-3 transition-colors ${cardTone}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            {multiSelectMode && block.files.length > 0 && (() => {
                              const selCount = block.files.filter((f) => selectedPaths.has(f.path)).length;
                              const allSel = selCount === block.files.length;
                              const someSel = selCount > 0 && selCount < block.files.length;
                              return (
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  title={tr("Selecionar todos deste bloco", "Select all in this group")}
                                  className="inline-flex items-center justify-center w-8 h-8 -ml-1.5 -my-1 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                                >
                                  <input
                                    type="checkbox"
                                    checked={allSel}
                                    ref={(el) => {
                                      if (el) el.indeterminate = someSel;
                                    }}
                                    disabled={disabled}
                                    onChange={() => {
                                      setSelectedPaths((prev) => {
                                        const next = new Set(prev);
                                        if (allSel) {
                                          for (const bf of block.files) next.delete(bf.path);
                                        } else {
                                          for (const bf of block.files) next.add(bf.path);
                                        }
                                        return next;
                                      });
                                      if (block.files[0]) setSelectionAnchor(block.files[0].path);
                                    }}
                                    aria-label={block.label}
                                    className="accent-emerald-600 checkbox-pop cursor-pointer"
                                  />
                                </label>
                              );
                            })()}
                            <span className={`w-9 h-9 rounded-lg border shrink-0 flex items-center justify-center ${CATEGORY_COLORS[cat]}`}>
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">
                                  {block.label}
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-zinc-800 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 shrink-0">
                                  {block.totalCount}
                                </span>
                              </div>
                              <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400" title={description}>
                                {description}
                                {global && ` · ${tr("segue opções globais", "follows global settings")}`}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <MoveToCustomBlock blocks={customBlocks} disabled={disabled}
                              label={tr("Mover bloco…", "Move group…")}
                              onMove={(target) => moveFiles((automaticBlockFiles.get(block.key) ?? [])
                                .map((file) => file.path), target)} />
                            <FileListToggle count={block.files.length} expanded={isExpanded} onClick={() => toggleBlockExpanded(block.key)} />

                            <SlidingPillTrack
                              selection={global ? "global" : "custom"}
                              indicatorClassName={`rounded-md shadow-xs ${
                                global ? "bg-slate-900 dark:bg-zinc-100" : "bg-emerald-600"
                              }`}
                              className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px] shrink-0"
                            >
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={global}
                                onClick={() => setRule(block.key, { mode: "global" })}
                                className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  global
                                    ? "text-white dark:text-zinc-900"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Global", "Global")}
                              </button>
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={!global}
                                onClick={() => {
                                  if (global) {
                                    setRule(block.key, { mode: "custom", action: "pack", customPack: initial });
                                  }
                                }}
                                className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  !global
                                    ? "text-white"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Personalizar", "Custom")}
                              </button>
                            </SlidingPillTrack>
                          </div>
                        </div>

                        {rule?.mode === "custom" && (
                          <div className="panel-reveal pt-3 border-t border-emerald-500/20 space-y-3">
                            <BlockDestinationButtons
                              action={rule.action}
                              disabled={disabled}
                              onChange={(action) => setRule(
                                block.key,
                                action === "pack"
                                  ? { mode: "custom", action, customPack: spec }
                                  : { mode: "custom", action },
                              )}
                            />

                            {rule.action === "pack" && (
                              <div className="panel-reveal">
                                <PackFields
                                  spec={rule.customPack}
                                  disabled={disabled}
                                  globalVolumeSize={packConfig.volumeSizeMiB}
                                  onChange={(customPack) => setRule(block.key, { ...rule, customPack })}
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {isExpanded && (
                          <div className="panel-reveal max-h-[36dvh] overflow-y-auto pt-2.5 border-t border-slate-200/80 dark:border-zinc-800/80 space-y-1.5">
                            {block.files.map((file) => {
                              const isRowSelected = multiSelectMode && selectedPaths.has(file.path);
                              return (
                              <div
                                key={file.path}
                                data-context-file-path={file.path}
                                data-context-scope="output-modal"
                                onDoubleClick={(e) => {
                                  if (
                                    e.target instanceof Element &&
                                    e.target.closest("button, input, select, textarea, a, label")
                                  ) {
                                    return;
                                  }
                                  void openFileWithOs(file.path);
                                }}
                                className={`flex items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-200/50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer ${
                                  isRowSelected ? "bg-emerald-500/10 ring-1 ring-emerald-500/35" : ""
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  {multiSelectMode && (
                                    <label
                                      onClick={(e) => e.stopPropagation()}
                                      onDoubleClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center justify-center w-8 h-8 -ml-1.5 -my-1 rounded-lg hover:bg-emerald-500/15 cursor-pointer shrink-0 transition-colors"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={isRowSelected}
                                        disabled={disabled}
                                        onChange={(e) =>
                                          toggleRowSelected(
                                            file.path,
                                            e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                                          )
                                        }
                                        aria-label={getBasename(file.path)}
                                        className="accent-emerald-600 checkbox-pop cursor-pointer"
                                      />
                                    </label>
                                  )}
                                  <MediaThumbnail path={file.path} category={file.probe.category} size="sm" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium text-slate-800 dark:text-zinc-200" title={`${file.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}>
                                      {getBasename(file.path)}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-zinc-400">
                                      <span>{formatBytes(file.probe.size_bytes)}</span>
                                      {sortBy === "date" && file.modifiedAtMs != null && (
                                        <time dateTime={new Date(file.modifiedAtMs).toISOString()}>
                                          {dateFormat.format(file.modifiedAtMs)}
                                        </time>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                <MoveToCustomBlock blocks={customBlocks} disabled={disabled}
                                  label={tr("Mover arquivo…", "Move file…")}
                                  onMove={(target) => moveFiles([file.path], target)} />
                                <button
                                  type="button"
                                  className={`${SECONDARY_BTN_CLASS} shrink-0`}
                                  disabled={disabled}
                                  onClick={() => onChange({ ...config, detachedPaths: [...detachedPaths, file.path] })}
                                >
                                  {tr("Tirar do bloco", "Remove from group")}
                                </button>
                                </div>
                              </div>
                              );
                            })}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {manualFiles.length > 0 && (() => {
                const visibleManual = manualFiles.slice(0, renderBudget);
                return (
                <section className="space-y-3">
                  {splitMode !== "none" && (
                    <div className="pt-2 pb-1 flex items-center gap-2.5">
                      <div className="h-1 w-5 rounded-full bg-emerald-500/60 shrink-0" />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 shrink-0">
                        {tr("Fora dos blocos", "Outside groups")} · {manualFiles.length}
                      </span>
                      <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800 min-w-[24px]" />
                    </div>
                  )}

                  {visibleManual.map((file) => {
                    const override = fileOverrides[file.path];
                    const block = splitMode === "none" ? null : getOutputBlock(file, splitMode, lang);
                    const action =
                      !block && override?.action === "main_pack"
                        ? "global"
                        : override?.action ?? (block ? "separate" : "global");

                    const cardTone =
                      action === "exclude"
                        ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-75"
                        : action === "separate" || action === "custom_pack"
                          ? "border-emerald-500/45 bg-emerald-500/5"
                          : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40";

                    const standardAction: FileOutputAction = block ? "main_pack" : "global";
                    const customFile = editingFiles.has(file.path) || Boolean(override && action !== "global");

                    const isCardSelected = multiSelectMode && selectedPaths.has(file.path);

                    return (
                      <article
                        key={file.path}
                        data-context-file-path={file.path}
                        data-context-scope="output-modal"
                        onDoubleClick={(e) => {
                          if (
                            e.target instanceof Element &&
                            e.target.closest("button, input, select, textarea, a, label")
                          ) {
                            return;
                          }
                          void openFileWithOs(file.path);
                        }}
                        className={`[content-visibility:auto] [contain-intrinsic-size:auto_76px] rounded-xl border p-3.5 space-y-3 transition-colors cursor-pointer ${
                          isCardSelected
                            ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40"
                            : cardTone
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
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
                                      file.path,
                                      e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                                    )
                                  }
                                  aria-label={getBasename(file.path)}
                                  className="accent-emerald-600 checkbox-pop cursor-pointer"
                                />
                              </label>
                            )}
                            <MediaThumbnail path={file.path} category={file.probe.category} size="md" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate" title={`${file.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}>
                                {getBasename(file.path)}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                                <span>{categoryLabel(file.probe.category, tr)}</span>
                                <span>· {formatBytes(file.probe.size_bytes)}</span>
                                {sortBy === "date" && file.modifiedAtMs != null && (
                                  <time
                                    title={tr("Data de modificação", "Date modified")}
                                    dateTime={new Date(file.modifiedAtMs).toISOString()}
                                  >
                                    · {dateFormat.format(file.modifiedAtMs)}
                                  </time>
                                )}
                                {block && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-200/75 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
                                    {block.label}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <SlidingPillTrack
                              role="group"
                              aria-label={tr("Perfil de saída do arquivo", "File output profile")}
                              selection={customFile ? "custom" : "global"}
                              indicatorClassName={`rounded shadow-xs ${
                                customFile ? "bg-emerald-600" : "bg-slate-900 dark:bg-zinc-100"
                              }`}
                              className="inline-flex rounded-lg border border-slate-200 bg-paper p-0.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-900"
                            >
                              <button type="button" disabled={disabled} aria-pressed={!customFile}
                                onClick={() => { setFileEditor(file.path, false); setFileAction(file, "global"); }}
                                className={`relative z-10 rounded px-2.5 py-1 font-semibold transition-colors cursor-pointer ${!customFile ? "text-white dark:text-zinc-900" : "text-slate-500 dark:text-zinc-400"}`}>
                                {tr("Global", "Global")}
                              </button>
                              <button type="button" disabled={disabled} aria-pressed={customFile}
                                onClick={() => setFileEditor(file.path, true)}
                                className={`relative z-10 rounded px-2.5 py-1 font-semibold transition-colors cursor-pointer ${customFile ? "text-white" : "text-slate-500 dark:text-zinc-400"}`}>
                                {tr("Personalizar", "Customize")}
                              </button>
                            </SlidingPillTrack>
                            {block && (
                              <button type="button" className={SECONDARY_BTN_CLASS} disabled={disabled}
                                onClick={() => onChange({ ...config, detachedPaths: detachedPaths.filter((path) => path !== file.path) })}>
                                {tr("Devolver ao bloco", "Return to group")}
                              </button>
                            )}
                          </div>
                        </div>

                        {customFile && (
                          <div className="panel-reveal flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2 dark:border-zinc-800">
                            <SlidingPillTrack
                              role="group"
                              aria-label={tr("Saída do arquivo", "File output")}
                              selection={action}
                              indicatorClassName={`rounded-md shadow-xs ${
                                action === "separate"
                                  ? "bg-sky-600"
                                  : action === "custom_pack"
                                    ? "bg-emerald-600"
                                    : action === "exclude"
                                      ? "bg-rose-600"
                                      : "bg-slate-900 dark:bg-zinc-100"
                              }`}
                              className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]"
                            >
                              {(
                                [
                                  {
                                    value: standardAction,
                                    label: tr("Pacote padrão", "Standard archive"),
                                    activeText: "text-white dark:text-zinc-900",
                                  },
                                  {
                                    value: "separate" as FileOutputAction,
                                    label: tr("Solto", "Loose"),
                                    activeText: "text-white",
                                  },
                                  {
                                    value: "custom_pack" as FileOutputAction,
                                    label: tr("Pacote próprio", "Own archive"),
                                    activeText: "text-white",
                                  },
                                  {
                                    value: "exclude" as FileOutputAction,
                                    label: tr("Remover", "Exclude"),
                                    activeText: "text-white",
                                  },
                                ] as const
                              ).map((opt) => {
                                const selected = action === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    disabled={disabled}
                                    aria-pressed={selected}
                                    onClick={() => {
                                      if (opt.value === "global") setFileEditor(file.path, false);
                                      setFileAction(file, opt.value);
                                    }}
                                    className={`relative z-10 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                      selected
                                        ? opt.activeText
                                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </SlidingPillTrack>
                            <MoveToCustomBlock blocks={customBlocks} disabled={disabled}
                              label={tr("Mover arquivo…", "Move file…")}
                              onMove={(target) => moveFiles([file.path], target)} />
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => createBlockWithFiles([file.path])}
                              className={`inline-flex items-center gap-1 ${SECONDARY_BTN_CLASS}`}
                              title={tr(
                                "Criar um novo bloco personalizado com este arquivo",
                                "Create a new custom group with this file",
                              )}
                            >
                              <Plus className="size-3.5 text-emerald-500" aria-hidden="true" />
                              <span>{tr("Novo bloco", "New group")}</span>
                            </button>
                          </div>
                        )}

                        {action === "custom_pack" && (
                          <div className="panel-reveal pt-3 border-t border-emerald-500/20">
                            <PackFields
                              spec={override?.customPack ?? globalPackSpec(fileArchiveName(file), packConfig)}
                              disabled={disabled}
                              globalVolumeSize={packConfig.volumeSizeMiB}
                              onChange={(spec) => setFileAction(file, "custom_pack", spec)}
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                  {manualFiles.length > visibleManual.length && (
                    <div className="pt-2 pb-1 flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-zinc-400 border-t border-slate-200/70 dark:border-zinc-800/70">
                      <span>
                        {tr(
                          `Mostrando ${visibleManual.length} de ${manualFiles.length} arquivos`,
                          `Showing ${visibleManual.length} of ${manualFiles.length} files`,
                        )}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRenderBudget((prev) => Math.min(manualFiles.length, prev + 50))
                          }
                          className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {tr("Carregar mais", "Load more")}
                        </button>
                        <span className="opacity-50">·</span>
                        <button
                          type="button"
                          onClick={() => setRenderBudget(manualFiles.length)}
                          className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {tr("Mostrar todos", "Show all")}
                        </button>
                      </div>
                    </div>
                  )}
                </section>
                );
              })()}
            </>
          )}
        </div>

        {/* Footer */}
        <footer className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 flex flex-wrap items-center justify-between gap-3">
          {plan.validationError ? (
            <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
              {tr(plan.validationError.pt, plan.validationError.en)}
            </p>
          ) : (
            <span className="text-xs text-slate-500 dark:text-zinc-400" aria-live="polite">
              {tr(
                `${packCount} pacote(s) · ${plan.separateFiles.length} solto(s) · ${plan.excludedByOutputFiles.length} excluído(s)`,
                `${packCount} archive(s) · ${plan.separateFiles.length} loose · ${plan.excludedByOutputFiles.length} excluded`,
              )}
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
          >
            {tr("Concluir", "Done")}
          </button>
        </footer>

        {confirmReset && (
          <Modal title={tr("Restaurar a saída personalizada?", "Reset custom output?")} onClose={() => setConfirmReset(false)}>
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 shadow-2xl">
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Restaurar a saída personalizada?", "Reset custom output?")}
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400">
                  {tr("Todos os arquivos voltarão ao pacote padrão.", "All files will return to the standard archive.")}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  data-initial-focus
                  onClick={() => setConfirmReset(false)}
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-200 transition cursor-pointer"
                >
                  {tr("Cancelar", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    triggerResetAllSpin();
                    onChange({ ...defaultOutputAdvancedConfig(), enabled: true });
                    setEditingFiles(new Set());
                    setExpandedBlocks(new Set());
                    setConfirmReset(false);
                  }}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
                >
                  {tr("Restaurar", "Reset")}
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </Modal>
  );
}
