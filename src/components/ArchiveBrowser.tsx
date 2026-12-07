import { Modal } from "./Modal";
import { PasswordInput } from "./PasswordInput";
import {
  ArrowLeft,
  CheckSquare,
  ChevronRight,
  CornerLeftUp,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Monitor,
  Music,
  PackageOpen,
  Pencil,
  RefreshCw,
  Search,
  Square,
  Target,
  X,
} from "lucide-react";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { ArchiveEntry, ArchiveListing, ExtractConflictPolicy, FsEntry, FsListing } from "../types";
import {
  formatBytes,
  formatPercentSaved,
  getBasename,
  getExtension,
  getParentDir,
  isArchivePath,
} from "../utils/format";

interface ArchiveBrowserProps {
  listing: ArchiveListing | null;
  fsListing: FsListing | null;
  loading: boolean;
  extractPercent?: number | null;
  extracting: boolean;
  cancellingExtraction: boolean;
  onCancelExtraction: () => void;
  onRefresh: () => void;
  passwordTarget: string | null;
  passwordRequired: boolean;
  passwordError: string | null;
  statusMessage: string | null;
  lastExtractedDir?: string | null;
  error: string | null;
  onPickArchive?: () => void;
  onDismissStatus?: () => void;
  onOpenExtractedDir?: (dirPath: string) => void;
  onSubmitPassword: (password: string) => void;
  onCancelPassword: () => void;
  onExtractAllHere: () => void;
  onExtractSelected: (selectedPaths: string[], targetDir: string, conflictPolicy: ExtractConflictPolicy) => void;
  onPreviewEntry: (entryPath: string) => void;
  onClose: () => void;
  onStepOutToPcFolder: (dirPath: string) => void;
  onNavigatePcFolder: (dirPath: string | null) => void;
  onOpenArchiveFromPc: (archivePath: string) => void;
  onOpenPcFile: (filePath: string) => void;
  onOpenFolderInExplorer: (dirPath: string) => void;
  onSendToCompressor: (paths: string[]) => void;
  onNavigateAddress: (rawPath: string) => Promise<boolean>;
}

interface ArchiveTreeRow {
  name: string;
  fullPath: string;
  isDir: boolean;
  size: number;
  packedSize: number | null;
  modified: string | null;
  typeLabel: string;
  encrypted: boolean;
}

type SortKey = "name" | "type" | "size" | "packed" | "modified";

function formatModifiedDate(raw: string | null): string {
  if (!raw) return "—";
  const match = raw.match(/^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/);
  return match ? match[1] : raw;
}
type SortDir = "asc" | "desc";

interface PathSegment {
  label: string;
  path: string;
}

function semanticFileIcon(fileName: string, isArchive = false) {
  if (isArchive || isArchivePath(fileName)) {
    return <PackageOpen className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  const ext = getExtension(fileName);
  if (["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp", "svg"].includes(ext)) {
    return <ImageIcon className="w-4 h-4 text-sky-500 shrink-0" />;
  }
  if (["mp4", "mkv", "webm", "mov", "avi", "m4v"].includes(ext)) {
    return <Film className="w-4 h-4 text-violet-500 shrink-0" />;
  }
  if (["mp3", "opus", "ogg", "flac", "wav", "m4a", "aac"].includes(ext)) {
    return <Music className="w-4 h-4 text-amber-500 shrink-0" />;
  }
  if (["txt", "md", "pdf", "doc", "docx", "json", "csv", "log", "xml"].includes(ext)) {
    return <FileText className="w-4 h-4 text-slate-500 shrink-0" />;
  }
  return <File className="w-4 h-4 text-slate-400 shrink-0" />;
}

function pcEntryIcon(entry: FsEntry, isComputerRoot: boolean) {
  if (isComputerRoot && /^[A-Za-z]:\\?$/.test(entry.path)) {
    return <HardDrive className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />;
  }
  if (entry.is_dir) {
    return <Folder className="w-4 h-4 text-amber-500 shrink-0" />;
  }
  return semanticFileIcon(entry.name, entry.is_archive);
}

function pcEntryTypeLabel(entry: FsEntry, isComputerRoot: boolean, isEn: boolean): string {
  if (isComputerRoot && /^[A-Za-z]:\\?$/.test(entry.path)) {
    return isEn ? "Drive" : "Unidade";
  }
  if (entry.is_dir) return isEn ? "Folder" : "Pasta";
  const ext = getExtension(entry.name);
  if (entry.is_archive) {
    return ext
      ? isEn
        ? `Archive (${ext.toUpperCase()})`
        : `Pacote (${ext.toUpperCase()})`
      : isEn
        ? "Archive"
        : "Pacote";
  }
  return ext ? ext.toUpperCase() : isEn ? "File" : "Arquivo";
}

function splitPcPathSegments(rawPath: string | null | undefined): PathSegment[] {
  if (!rawPath) return [];
  const normalized = rawPath.replace(/\\+/g, "\\").replace(/\/+/g, "/");
  if (/^[A-Za-z]:/.test(normalized)) {
    const drive = normalized.slice(0, 2);
    const rest = normalized.slice(2).replace(/^[\\/]+/, "");
    const segments: PathSegment[] = [{ label: drive, path: `${drive}\\` }];
    if (!rest) return segments;
    let acc = drive;
    for (const part of rest.split(/[\\/]+/).filter(Boolean)) {
      acc = `${acc}\\${part}`;
      segments.push({ label: part, path: acc });
    }
    return segments;
  }

  const segments: PathSegment[] = [];
  if (normalized.startsWith("/")) {
    segments.push({ label: "/", path: "/" });
  }
  let acc = "";
  for (const part of normalized.split("/").filter(Boolean)) {
    acc = normalized.startsWith("/") ? `${acc}/${part}` : acc ? `${acc}/${part}` : part;
    segments.push({ label: part, path: acc });
  }
  return segments;
}

function buildRowsAtPath(
  entries: ArchiveEntry[],
  currentDir: string,
  isEn: boolean,
): ArchiveTreeRow[] {
  const folderLabel = isEn ? "Folder" : "Pasta";
  const fileLabel = isEn ? "File" : "Arquivo";
  const prefix = currentDir ? `${currentDir}/` : "";
  const map = new Map<string, ArchiveTreeRow>();
  const unknownPackedDirs = new Set<string>();

  for (const entry of entries) {
    const norm = entry.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!norm) continue;
    if (prefix && !norm.startsWith(prefix)) continue;

    const rest = prefix ? norm.slice(prefix.length) : norm;
    if (!rest) continue;

    const slashIdx = rest.indexOf("/");
    if (slashIdx >= 0) {
      const folderName = rest.slice(0, slashIdx);
      const folderPath = prefix + folderName;
      const existing = map.get(folderPath);
      if (!entry.is_dir && entry.packed_size == null) {
        unknownPackedDirs.add(folderPath);
      }
      if (!existing) {
        map.set(folderPath, {
          name: folderName,
          fullPath: folderPath,
          isDir: true,
          size: entry.size,
          packedSize: unknownPackedDirs.has(folderPath) ? null : entry.packed_size,
          modified: entry.modified,
          typeLabel: folderLabel,
          encrypted: entry.encrypted,
        });
      } else {
        existing.size += entry.size;
        if (unknownPackedDirs.has(folderPath)) {
          existing.packedSize = null;
        } else if (entry.packed_size != null) {
          existing.packedSize = (existing.packedSize ?? 0) + entry.packed_size;
        }
        if (entry.encrypted) {
          existing.encrypted = true;
        }
      }
    } else {
      const existing = map.get(norm);
      if (existing && entry.is_dir) {
        existing.modified = entry.modified ?? existing.modified;
        if (entry.encrypted) {
          existing.encrypted = true;
        }
      } else {
        const ext = getExtension(rest);
        map.set(norm, {
          name: rest,
          fullPath: entry.is_dir ? norm : entry.path,
          isDir: entry.is_dir,
          size: entry.size,
          packedSize: entry.packed_size,
          modified: entry.modified,
          typeLabel: entry.is_dir ? folderLabel : ext ? ext.toUpperCase() : fileLabel,
          encrypted: entry.encrypted,
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function ArchiveBrowser({
  listing,
  fsListing,
  loading,
  extractPercent = null,
  extracting,
  cancellingExtraction,
  onCancelExtraction,
  onRefresh,
  passwordTarget,
  passwordRequired,
  passwordError,
  statusMessage,
  lastExtractedDir = null,
  error,
  onPickArchive,
  onDismissStatus,
  onOpenExtractedDir,
  onSubmitPassword,
  onCancelPassword,
  onExtractAllHere,
  onExtractSelected,
  onPreviewEntry,
  onClose,
  onStepOutToPcFolder,
  onNavigatePcFolder,
  onOpenArchiveFromPc,
  onOpenPcFile,
  onOpenFolderInExplorer,
  onSendToCompressor,
  onNavigateAddress,
}: ArchiveBrowserProps) {
  const { lang, tr } = useI18n();
  const isEn = lang === "en";
  const [currentArchiveDir, setCurrentArchiveDir] = useState("");
  const [search, setSearch] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const query = search.trim().toLocaleLowerCase();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lastClickedKey, setLastClickedKey] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [passwordInput, setPasswordInput] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState("");
  const [addressInvalid, setAddressInvalid] = useState(false);
  const [pendingExtraction, setPendingExtraction] = useState<{ paths: string[]; dir: string } | null>(null);
  const [conflictPolicy, setConflictPolicy] = useState<ExtractConflictPolicy>("keep_both");
  const [showLoadingBar, setShowLoadingBar] = useState(false);

  const isArchiveMode = listing !== null;
  const isComputerRoot = !isArchiveMode && fsListing?.current_path == null;
  const effectiveSortKey: SortKey = !isArchiveMode && sortKey === "packed" ? "name" : sortKey;

  useEffect(() => {
    if (!loading || extracting) {
      setShowLoadingBar(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoadingBar(true), 280);
    return () => window.clearTimeout(timer);
  }, [loading, extracting]);

  useEffect(() => {
    setCurrentArchiveDir("");
    setSelected(new Set());
    setLastClickedKey(null);
    setPendingExtraction(null);
  }, [listing?.archive_path]);

  useEffect(() => {
    if (!isArchiveMode) {
      setSelected(new Set());
      setLastClickedKey(null);
    }
  }, [isArchiveMode, fsListing?.current_path]);

  useEffect(() => {
    if (!passwordRequired) {
      setPasswordInput("");
    }
  }, [passwordRequired]);

  useEffect(() => {
    setSearch("");
  }, [currentArchiveDir, listing?.archive_path, fsListing?.current_path]);

  const archiveRows = useMemo(
    () => (listing ? buildRowsAtPath(listing.entries, currentArchiveDir, isEn) : []),
    [listing, currentArchiveDir, isEn],
  );
  const nonDirCount = useMemo(
    () => listing?.entries.filter((e) => !e.is_dir).length ?? 0,
    [listing],
  );

  const pcEntries = fsListing?.entries ?? [];

  const sortedArchiveRows = useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return archiveRows.filter((row) => row.name.toLocaleLowerCase().includes(query)).sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let cmp = 0;
      switch (effectiveSortKey) {
        case "type":
          cmp =
            a.typeLabel.localeCompare(b.typeLabel, undefined, { sensitivity: "base" }) * mult;
          break;
        case "size":
          cmp = (a.size - b.size) * mult;
          break;
        case "packed": {
          const ap = a.isDir ? null : a.packedSize;
          const bp = b.isDir ? null : b.packedSize;
          if (ap == null && bp == null) cmp = 0;
          else if (ap == null) return 1;
          else if (bp == null) return -1;
          else cmp = (ap - bp) * mult;
          break;
        }
        case "modified": {
          if (!a.modified && !b.modified) cmp = 0;
          else if (!a.modified) return 1;
          else if (!b.modified) return -1;
          else cmp = a.modified.localeCompare(b.modified) * mult;
          break;
        }
        case "name":
        default:
          cmp =
            a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) *
            mult;
          break;
      }
      if (cmp !== 0) return cmp;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [archiveRows, effectiveSortKey, sortDir, query]);

  const sortedPcEntries = useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return pcEntries.filter((row) => row.name.toLocaleLowerCase().includes(query)).sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      let cmp = 0;
      switch (effectiveSortKey) {
        case "type":
          cmp =
            pcEntryTypeLabel(a, isComputerRoot, isEn).localeCompare(
              pcEntryTypeLabel(b, isComputerRoot, isEn),
              undefined,
              { sensitivity: "base" },
            ) * mult;
          break;
        case "size":
          cmp = ((a.is_dir ? 0 : a.size) - (b.is_dir ? 0 : b.size)) * mult;
          break;
        case "modified": {
          if (!a.modified && !b.modified) cmp = 0;
          else if (!a.modified) return 1;
          else if (!b.modified) return -1;
          else cmp = a.modified.localeCompare(b.modified) * mult;
          break;
        }
        case "name":
        default:
          cmp =
            a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) *
            mult;
          break;
      }
      if (cmp !== 0) return cmp;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [pcEntries, isComputerRoot, isEn, effectiveSortKey, sortDir, query]);

  const activePcPath = isArchiveMode
    ? getParentDir(listing.archive_path)
    : (fsListing?.current_path ?? null);
  const pcSegments = useMemo(() => splitPcPathSegments(activePcPath), [activePcPath]);
  const archiveBreadcrumbs = currentArchiveDir ? currentArchiveDir.split("/") : [];

  const canGoBack = isArchiveMode ? !loading : !loading && fsListing?.current_path != null;
  const showParentRow = isArchiveMode || fsListing?.current_path != null;

  function handleGoBack() {
    if (loading) return;
    if (isArchiveMode) {
      if (currentArchiveDir) {
        const idx = currentArchiveDir.lastIndexOf("/");
        setCurrentArchiveDir(idx >= 0 ? currentArchiveDir.slice(0, idx) : "");
        setSelected(new Set());
        setLastClickedKey(null);
      } else {
        onStepOutToPcFolder(getParentDir(listing.archive_path));
      }
      return;
    }

    if (fsListing?.current_path != null) {
      const next = fsListing.parent_path && fsListing.parent_path.length > 0
        ? fsListing.parent_path
        : null;
      onNavigatePcFolder(next);
    }
  }

  function toggleRow(path: string, shiftKey = false) {
    if (shiftKey && lastClickedKey !== null) {
      const idx1 = allSelectableKeys.indexOf(lastClickedKey);
      const idx2 = allSelectableKeys.indexOf(path);
      if (idx1 >= 0 && idx2 >= 0) {
        const [start, end] = idx1 <= idx2 ? [idx1, idx2] : [idx2, idx1];
        const range = allSelectableKeys.slice(start, end + 1);
        const next = new Set(selected);
        for (const k of range) next.add(k);
        setSelected(next);
        setLastClickedKey(path);
        return;
      }
    }
    const next = new Set(selected);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setSelected(next);
    setLastClickedKey(path);
  }

  async function handleExtractSelected() {
    if (selected.size === 0) return;
    const dir = await open({
      directory: true,
      multiple: false,
      title: tr("Extrair itens selecionados para...", "Extract selected items to..."),
    });
    if (typeof dir === "string" && dir.length > 0) {
      setConflictPolicy("keep_both");
      setPendingExtraction({ paths: Array.from(selected), dir });
    }
  }

  const singleSelectedArchiveFile = useMemo(() => {
    if (!isArchiveMode || selected.size !== 1) return null;
    const only = Array.from(selected)[0];
    return sortedArchiveRows.find((r) => r.fullPath === only && !r.isDir) ?? null;
  }, [isArchiveMode, selected, sortedArchiveRows]);

  const singleSelectedPcArchive = useMemo(() => {
    if (isArchiveMode || selected.size !== 1) return null;
    const only = Array.from(selected)[0];
    return sortedPcEntries.find((e) => e.path === only && e.is_archive) ?? null;
  }, [isArchiveMode, selected, sortedPcEntries]);

  const allSelectableKeys = useMemo(() => {
    if (isArchiveMode) return sortedArchiveRows.map((r) => r.fullPath);
    if (isComputerRoot) return [];
    return sortedPcEntries.map((e) => e.path);
  }, [isArchiveMode, isComputerRoot, sortedArchiveRows, sortedPcEntries]);

  const allSelected = allSelectableKeys.length > 0 && selected.size === allSelectableKeys.length;
  const someSelected = selected.size > 0 && selected.size < allSelectableKeys.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  function toggleSelectAll() {
    if (allSelectableKeys.length === 0) return;
    setSelected(allSelected ? new Set() : new Set(allSelectableKeys));
    setLastClickedKey(null);
  }

  function openArchiveRow(row: ArchiveTreeRow) {
    if (loading) return;
    if (row.isDir) {
      setCurrentArchiveDir(row.fullPath);
      setSelected(new Set());
      setLastClickedKey(null);
    } else onPreviewEntry(row.fullPath);
  }

  function openPcRow(entry: FsEntry) {
    if (loading) return;
    if (entry.is_dir) onNavigatePcFolder(entry.path);
    else if (entry.is_archive) onOpenArchiveFromPc(entry.path);
    else onOpenPcFile(entry.path);
  }

  useEffect(() => {
    function handleShortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || passwordRequired || loading || pendingExtraction) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const modifier = e.ctrlKey || e.metaKey;
      if (modifier && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchField.current?.focus();
        return;
      }
      if (target?.closest("input:not([type=checkbox]), textarea, select, [contenteditable=true]")) return;
      if (e.key === "F5") {
        e.preventDefault();
        onRefresh();
      } else if (e.key === "Backspace" || (e.altKey && e.key === "ArrowLeft")) {
        e.preventDefault();
        handleGoBack();
      } else if (modifier && e.key.toLowerCase() === "a") {
        e.preventDefault();
        if (allSelectableKeys.length > 0) {
          setSelected(new Set(allSelectableKeys));
          setLastClickedKey(null);
        }
      } else if (e.key === "Escape" && !editingAddress && selected.size > 0) {
        e.preventDefault();
        setSelected(new Set());
        setLastClickedKey(null);
      } else if (e.key === "Enter" && selected.size === 1 && !target?.closest("button, a")) {
        const [key] = selected;
        const archiveRow = sortedArchiveRows.find((row) => row.fullPath === key);
        const pcRow = sortedPcEntries.find((row) => row.path === key);
        if (isArchiveMode && archiveRow) {
          e.preventDefault();
          openArchiveRow(archiveRow);
        } else if (!isArchiveMode && pcRow) {
          e.preventDefault();
          openPcRow(pcRow);
        }
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });

  function handleRowClick(e: MouseEvent<HTMLTableRowElement>, key: string) {
    if (!isArchiveMode && isComputerRoot) return;
    if (e.shiftKey && lastClickedKey !== null) {
      const idx1 = allSelectableKeys.indexOf(lastClickedKey);
      const idx2 = allSelectableKeys.indexOf(key);
      if (idx1 >= 0 && idx2 >= 0) {
        const [start, end] = idx1 <= idx2 ? [idx1, idx2] : [idx2, idx1];
        const range = allSelectableKeys.slice(start, end + 1);
        if (e.ctrlKey || e.metaKey) {
          const next = new Set(selected);
          for (const k of range) next.add(k);
          setSelected(next);
        } else {
          setSelected(new Set(range));
        }
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setSelected(next);
      setLastClickedKey(key);
      return;
    }
    setSelected(new Set([key]));
    setLastClickedKey(key);
  }

  function handleSort(key: SortKey) {
    if (effectiveSortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function renderSortHeader(label: string, key: SortKey, alignRight = false) {
    const active = effectiveSortKey === key;
    const arrow = active ? (sortDir === "asc" ? "↑" : "↓") : null;
    return (
      <th className={`px-3 py-2.5 font-medium ${alignRight ? "text-right" : ""}`}>
        <button
          type="button"
          onClick={() => handleSort(key)}
          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100 cursor-pointer select-none ${
            alignRight ? "justify-end" : ""
          } ${active ? "text-emerald-700 dark:text-emerald-300 font-semibold" : ""}`}
        >
          <span>{label}</span>
          {arrow && <span className="text-[10px] leading-none">{arrow}</span>}
        </button>
      </th>
    );
  }

  const currentFullAddress = isArchiveMode
    ? listing.archive_path
    : (fsListing?.current_path ?? "");

  return (
    <div className="w-full max-w-6xl mx-auto flex-1 min-h-0 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-sm overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {isArchiveMode ? (
            <PackageOpen className="w-5 h-5 text-emerald-500 shrink-0" />
          ) : (
            <Folder className="w-5 h-5 text-amber-500 shrink-0" />
          )}
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100 truncate">
              {isArchiveMode
                ? getBasename(listing.archive_path)
                : isComputerRoot
                  ? tr("Este Computador", "This PC")
                  : getBasename(fsListing?.current_path ?? "") || (fsListing?.current_path ?? "")}
            </h2>
            {isArchiveMode ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {tr("Formato:", "Format:")} {(listing.format ?? tr("Pacote", "Archive")).toUpperCase()} ·{" "}
                {listing.entries.length} {tr("itens", "items")}
                {listing.is_solid ? tr(" · Bloco Sólido", " · Solid Block") : ""}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                {isComputerRoot
                  ? tr("Unidades e pastas rápidas do sistema", "System drives and quick folders")
                  : tr(
                      `${pcEntries.length} item(ns) neste diretório · clique duas vezes em um pacote para abrir`,
                      `${pcEntries.length} item(s) in this directory · double-click an archive to open`,
                    )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onPickArchive && (
            <button
              type="button"
              onClick={onPickArchive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              {isArchiveMode
                ? tr("Abrir Outro Pacote", "Open Another Archive")
                : tr("Selecionar Pacote", "Select Archive")}
            </button>
          )}
          {(isArchiveMode || passwordRequired) && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
              {tr("Sair do Pacote", "Close Archive")}
            </button>
          )}
        </div>
      </div>

      {/* Navigation & Breadcrumb / Address Bar + Actions */}
      <div className="px-5 py-3 bg-slate-50/70 dark:bg-zinc-950/40 border-b border-slate-200 dark:border-zinc-800 space-y-2.5">
        {/* Row 1: Single-line Explorer-style navigation & address bar */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={handleGoBack}
            title={
              isArchiveMode && !currentArchiveDir
                ? tr(
                    "Voltar para a pasta do PC onde este pacote está",
                    "Back to the PC folder containing this archive",
                  )
                : tr("Voltar para a pasta superior", "Go up one folder")
            }
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer shrink-0 text-xs font-medium whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            {tr("Voltar", "Back")}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => onNavigatePcFolder(null)}
            title={tr(
              "Ir para Este Computador (unidades e atalhos)",
              "Go to This PC (drives and shortcuts)",
            )}
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer shrink-0 text-xs font-medium whitespace-nowrap"
          >
            <Monitor className="w-3.5 h-3.5 text-slate-500 dark:text-zinc-400 shrink-0" />
            {tr("Computador", "This PC")}
          </button>

          {editingAddress ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (loading) return;
                const succeeded = await onNavigateAddress(addressDraft);
                setAddressInvalid(!succeeded);
                if (succeeded) setEditingAddress(false);
              }}
              className="flex items-center gap-1.5 flex-1 min-w-0 h-9"
            >
              <input
                type="text"
                autoFocus
                value={addressDraft}
                readOnly={loading}
                aria-label={tr("Caminho da pasta ou pacote", "Folder or archive path")}
                aria-invalid={addressInvalid}
                aria-describedby={addressInvalid && error ? "archive-browser-error" : undefined}
                onChange={(e) => {
                  setAddressDraft(e.target.value);
                  setAddressInvalid(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !loading) setEditingAddress(false);
                }}
                placeholder={tr(
                  "Digite o caminho da pasta ou pacote...",
                  "Enter folder or archive path...",
                )}
                className="flex-1 min-w-0 h-9 rounded-lg border border-emerald-500 bg-paper dark:bg-zinc-950 px-3 text-xs outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
              >
                {tr("Ir", "Go")}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => setEditingAddress(false)}
                className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs cursor-pointer shrink-0"
              >
                {tr("Cancelar", "Cancel")}
              </button>
            </form>
          ) : (
            <div className="h-9 flex items-center gap-1 flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper/90 dark:bg-zinc-900/90 px-2.5 text-xs">
              <div className="flex items-center gap-0.5 flex-1 min-w-0 overflow-hidden whitespace-nowrap">
                {pcSegments.length === 0 && !isArchiveMode && (
                  <span className="px-1.5 py-0.5 text-slate-600 dark:text-zinc-300 font-medium whitespace-nowrap shrink-0">
                    {tr("Este Computador", "This PC")}
                  </span>
                )}

                {pcSegments.map((seg, idx) => {
                  const isDrive = idx === 0;
                  const isLeafPc = !isArchiveMode && idx === pcSegments.length - 1;
                  return (
                    <span
                      key={`${seg.path}-${idx}`}
                      className={`inline-flex items-center ${
                        isDrive ? "shrink-0" : isLeafPc ? "min-w-0 shrink" : "min-w-0 shrink-[2]"
                      }`}
                    >
                      {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                      <button
                        type="button"
                        onClick={() => onNavigatePcFolder(seg.path)}
                        className="px-1.5 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 font-medium text-slate-700 dark:text-zinc-200 cursor-pointer whitespace-nowrap min-w-0 max-w-full truncate"
                        title={seg.path}
                      >
                        {seg.label}
                      </button>
                    </span>
                  );
                })}

                {isArchiveMode && (
                  <span
                    className={`inline-flex items-center min-w-0 ${
                      archiveBreadcrumbs.length === 0 ? "shrink" : "shrink-[2]"
                    }`}
                  >
                    {pcSegments.length > 0 && (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentArchiveDir("");
                        setSelected(new Set());
                        setLastClickedKey(null);
                      }}
                      title={listing.archive_path}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer whitespace-nowrap min-w-0 max-w-full overflow-hidden"
                    >
                      <PackageOpen className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{getBasename(listing.archive_path)}</span>
                    </button>
                  </span>
                )}

                {archiveBreadcrumbs.map((part, idx) => {
                  const target = archiveBreadcrumbs.slice(0, idx + 1).join("/");
                  const isLeafArchive = idx === archiveBreadcrumbs.length - 1;
                  return (
                    <span
                      key={target}
                      className={`inline-flex items-center min-w-0 ${
                        isLeafArchive ? "shrink" : "shrink-[2]"
                      }`}
                    >
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentArchiveDir(target);
                          setSelected(new Set());
                          setLastClickedKey(null);
                        }}
                        title={target}
                        className="px-1.5 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 font-medium cursor-pointer whitespace-nowrap min-w-0 max-w-full truncate"
                      >
                        {part}
                      </button>
                    </span>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  setAddressDraft(currentFullAddress);
                  setAddressInvalid(false);
                  setEditingAddress(true);
                }}
                title={tr("Digitar ou colar caminho", "Type or paste path")}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Row 2: Contextual Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            {selected.size > 0
              ? tr(`${selected.size} item(ns) selecionado(s)`, `${selected.size} item(s) selected`)
              : isArchiveMode
                ? tr(
                    "Duplo-clique em uma pasta para abrir ou em um arquivo para pré-visualizar",
                    "Double-click a folder to open or a file to preview",
                  )
                : isComputerRoot
                  ? tr(
                      "Selecione uma unidade ou pasta rápida do sistema",
                      "Select a drive or quick system folder",
                    )
                  : tr(
                      "Duplo-clique em pastas para navegar ou em pacotes para abrir",
                      "Double-click folders to navigate or archives to open",
                    )}
          </span>

          {isArchiveMode ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={onExtractAllHere}
                className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {tr("Extrair em subpasta", "Extract to subfolder")}
              </button>
              <button
                type="button"
                disabled={loading || selected.size === 0}
                onClick={handleExtractSelected}
                className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <Target className="w-3.5 h-3.5" />
                {tr(`Extrair Selecionados (${selected.size})`, `Extract Selected (${selected.size})`)}
              </button>
              <button
                type="button"
                disabled={loading || !singleSelectedArchiveFile}
                onClick={() =>
                  singleSelectedArchiveFile && onPreviewEntry(singleSelectedArchiveFile.fullPath)
                }
                className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                {tr("Pré-visualizar", "Preview")}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {singleSelectedPcArchive && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onOpenArchiveFromPc(singleSelectedPcArchive.path)}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap"
                >
                  <PackageOpen className="w-3.5 h-3.5" />
                  {tr("Abrir Pacote", "Open Archive")}
                </button>
              )}
              <button
                type="button"
                disabled={loading || selected.size === 0}
                onClick={() => onSendToCompressor(Array.from(selected))}
                className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <FolderInput className="w-3.5 h-3.5" />
                {tr(`Compactar Selecionados (${selected.size})`, `Compress Selected (${selected.size})`)}
              </button>
              {fsListing?.current_path && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onOpenFolderInExplorer(fsListing.current_path!)}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  {tr("Abrir no Explorer", "Open in Explorer")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {pendingExtraction && (
        <form className="panel-reveal space-y-2 border-b border-slate-200 dark:border-zinc-800 px-5 py-3 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            if (loading) return;
            onExtractSelected(pendingExtraction.paths, pendingExtraction.dir, conflictPolicy);
            setPendingExtraction(null);
          }}>
          <p className="break-all">{tr("Extrair para", "Extract to")} {pendingExtraction.dir}</p>
          <fieldset className="flex flex-wrap gap-3" disabled={loading}>
            <legend className="mb-1 font-semibold">{tr("Quando já existir um arquivo com o mesmo nome", "When a file with the same name already exists")}</legend>
            {([
              ["keep_both", tr("Manter ambos", "Keep both")],
              ["skip", tr("Pular", "Skip")],
              ["replace", tr("Substituir", "Replace")],
            ] as const).map(([value, label]) => (
              <label className="inline-flex items-center gap-1.5 cursor-pointer" key={value}>
                <input type="radio" name="extract-conflict" checked={conflictPolicy === value}
                  onChange={() => setConflictPolicy(value)} className="accent-emerald-600 cursor-pointer" />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="flex gap-3">
            <button type="submit" disabled={loading} className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-semibold text-white cursor-pointer disabled:opacity-50 transition-colors">
              {tr("Extrair", "Extract")}
            </button>
            <button type="button" onClick={() => setPendingExtraction(null)} className="rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 px-3 py-1.5 cursor-pointer transition-colors">
              {tr("Cancelar", "Cancel")}
            </button>
          </div>
        </form>
      )}

      {statusMessage && (
        <div className="panel-reveal px-5 py-2 bg-emerald-500/10 border-b border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span role="status" className="truncate">{statusMessage}</span>
          <div className="flex items-center gap-2 shrink-0">
            {lastExtractedDir && (
              <button
                type="button"
                onClick={() => (onOpenExtractedDir ?? onOpenFolderInExplorer)(lastExtractedDir)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" />
                {tr("Abrir Pasta", "Open Folder")}
              </button>
            )}
            {onDismissStatus && (
              <button
                type="button"
                onClick={onDismissStatus}
                title={tr("Fechar aviso", "Dismiss notice")}
                className="p-1 rounded hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div id="archive-browser-error" role="alert" className="panel-reveal break-all px-5 py-2 bg-red-500/10 border-b border-red-500/20 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {extracting && (
        <div className="space-y-2 border-b border-slate-200 px-5 py-3 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold">
              {cancellingExtraction ? tr("Cancelando extração…", "Cancelling extraction…")
                : (extractPercent ?? 0) >= 99 ? tr("Salvando arquivos…", "Saving files…")
                : tr("Extraindo pacote…", "Extracting archive…")}
              {extractPercent != null && <span className="ml-2 tabular-nums">{extractPercent}%</span>}
            </span>
            <button type="button" onClick={onCancelExtraction} disabled={cancellingExtraction || (extractPercent ?? 0) >= 99}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed dark:border-zinc-700 transition-colors">
              {tr("Cancelar extração", "Cancel extraction")}
            </button>
          </div>
          <progress className="block w-full accent-emerald-500" max={100} value={extractPercent ?? undefined}
            aria-label={tr("Progresso da extração", "Extraction progress")} />
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col">
        {showLoadingBar && (
          <div role="progressbar" aria-label={tr("Progresso da operação", "Operation progress")}
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 animate-pulse bg-emerald-500/80" />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-2 dark:border-zinc-800">
          <label className="flex max-w-sm flex-1 items-center gap-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-950/60 px-2.5 py-1.5 text-xs focus-within:border-emerald-500 focus-within:ring-1 focus-within:ring-emerald-500/40 transition-colors">
            <Search className="h-4 w-4 shrink-0 text-slate-500" />
            <input ref={searchField} type="search" value={search} placeholder={tr("Buscar nesta pasta", "Search in this folder")}
              aria-label={tr("Buscar nesta pasta", "Search in this folder")}
              onChange={(event) => {
                setSearch(event.target.value);
                setSelected(new Set());
                setLastClickedKey(null);
              }} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:outline-none" />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSelected(new Set());
                  setLastClickedKey(null);
                }}
                aria-label={tr("Limpar busca", "Clear search")}
                className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <div className="flex items-center gap-2 shrink-0">
            {!isComputerRoot && (
              <button
                type="button"
                data-select-all-btn
                onClick={toggleSelectAll}
                disabled={loading || allSelectableKeys.length === 0}
                title={tr("Selecionar todos os itens (Ctrl+A)", "Select all items (Ctrl+A)")}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors ${
                  allSelected
                    ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                    : "border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                }`}
              >
                {allSelected ? (
                  <CheckSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Square className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
                )}
                <span>{allSelected ? tr("Desmarcar tudo", "Deselect all") : tr("Selecionar tudo", "Select all")}</span>
              </button>
            )}
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelected(new Set());
                  setLastClickedKey(null);
                }}
                title={tr("Limpar seleção (Esc)", "Clear selection (Esc)")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
              >
                <X className="h-3.5 w-3.5" />
                <span>{tr("Limpar", "Clear")}</span>
              </button>
            )}
            <button type="button" onClick={onRefresh} disabled={loading} title={tr("Atualizar (F5)", "Refresh (F5)")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              <RefreshCw className="h-4 w-4" /> {tr("Atualizar", "Refresh")}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
              <tr>
                <th className="w-10 p-0">
                  {!isComputerRoot && (
                    <label
                      className="flex h-9 w-10 items-center justify-center rounded-lg hover:bg-emerald-500/12 cursor-pointer transition-colors"
                      title={
                        allSelected
                          ? tr("Desmarcar tudo (Ctrl+A)", "Deselect all (Ctrl+A)")
                          : tr("Selecionar tudo (Ctrl+A)", "Select all (Ctrl+A)")
                      }
                    >
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label={tr("Selecionar todos os itens", "Select all items")}
                        checked={allSelected}
                        disabled={loading || allSelectableKeys.length === 0}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 accent-emerald-600 checkbox-pop cursor-pointer"
                      />
                    </label>
                  )}
                </th>
              {renderSortHeader(tr("Nome", "Name"), "name")}
              {renderSortHeader(tr("Tipo", "Type"), "type")}
              {renderSortHeader(
                isArchiveMode
                  ? tr("Tamanho Original", "Original Size")
                  : tr("Tamanho", "Size"),
                "size",
                true,
              )}
              {isArchiveMode &&
                renderSortHeader(tr("Tamanho Comprimido", "Compressed Size"), "packed", true)}
              {renderSortHeader(tr("Data de Modificação", "Date Modified"), "modified", true)}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
            {showParentRow && (
              <tr
                onDoubleClick={handleGoBack}
                className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 cursor-pointer select-none bg-slate-50/40 dark:bg-zinc-950/30"
              >
                <td className="px-3 py-2" />
                <td className="px-3 py-2 font-semibold text-slate-700 dark:text-zinc-200">
                  <div className="flex items-center gap-2">
                    <CornerLeftUp className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />
                    <span>..</span>
                    <span className="text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                      {isArchiveMode && !currentArchiveDir
                        ? tr("(Voltar para pasta do PC)", "(Back to PC folder)")
                        : tr("(Pasta superior)", "(Parent folder)")}
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2 text-slate-400 dark:text-zinc-500">—</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-400 dark:text-zinc-500">—</td>
                {isArchiveMode && (
                  <td className="px-3 py-2 text-right tabular-nums text-slate-400 dark:text-zinc-500">—</td>
                )}
                <td className="px-3 py-2 text-right tabular-nums text-slate-400 dark:text-zinc-500">—</td>
              </tr>
            )}

            {query && (isArchiveMode ? sortedArchiveRows.length === 0 : sortedPcEntries.length === 0) && (
              <tr><td colSpan={isArchiveMode ? 6 : 5} className="px-5 py-4 text-center text-slate-500 dark:text-zinc-400">
                {tr("Nenhum item corresponde à busca.", "No items match your search.")}
              </td></tr>
            )}

            {isArchiveMode
              ? sortedArchiveRows.map((row) => {
                  const isSolidUnknown =
                    (Boolean(listing?.is_solid) && nonDirCount > 1) ||
                    row.packedSize == null ||
                    row.isDir;
                  const isSelected = selected.has(row.fullPath);
                  return (
                    <tr
                      key={row.fullPath}
                      onClick={(e) => handleRowClick(e, row.fullPath)}
                      onDoubleClick={() => openArchiveRow(row)}
                      className={`cursor-pointer select-none ${
                        isSelected
                          ? "bg-emerald-500/10 dark:bg-emerald-500/15"
                          : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      <td
                        className="w-10 p-0"
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <label
                          className="flex h-9 w-10 items-center justify-center rounded-lg hover:bg-emerald-500/12 cursor-pointer transition-colors"
                          title={tr("Selecionar", "Select")}
                        >
                          <input
                            type="checkbox"
                            aria-label={row.name}
                            checked={isSelected}
                            onChange={(e) =>
                              toggleRow(
                                row.fullPath,
                                e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                              )
                            }
                            className="h-4 w-4 accent-emerald-600 checkbox-pop cursor-pointer"
                          />
                        </label>
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-800 dark:text-zinc-200">
                        <div className="flex items-center gap-2 min-w-0">
                          {row.isDir ? (
                            <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                          ) : (
                            semanticFileIcon(row.name)
                          )}
                          <span className="truncate">{row.name}</span>
                          {row.encrypted && (
                            <span
                              title={tr("Item criptografado", "Encrypted item")}
                              className="shrink-0 text-amber-500"
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-zinc-400">
                        {row.typeLabel}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                        {formatBytes(row.size)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                        {isSolidUnknown ? (
                          listing?.is_solid && nonDirCount > 1 && !row.isDir ? (
                            <span
                              className="text-slate-400 dark:text-zinc-500 text-[11px]"
                              title={tr(
                                "Em pacotes sólidos (.7z), os arquivos são comprimidos juntos em um único bloco contínuo.",
                                "In solid archives (.7z), files are compressed together in a single continuous block.",
                              )}
                            >
                              {tr("Sólido", "Solid")}
                            </span>
                          ) : (
                            "—"
                          )
                        ) : (
                          `${formatBytes(row.packedSize!)} (${formatPercentSaved(row.size, row.packedSize!)})`
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-zinc-400">
                        {formatModifiedDate(row.modified)}
                      </td>
                    </tr>
                  );
                })
              : sortedPcEntries.map((entry) => {
                  const isSelected = selected.has(entry.path);
                  return (
                    <tr
                      key={entry.path}
                      onClick={(e) => handleRowClick(e, entry.path)}
                      onDoubleClick={() => openPcRow(entry)}
                      className={`cursor-pointer select-none ${
                        isSelected
                          ? "bg-emerald-500/10 dark:bg-emerald-500/15"
                          : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      <td
                        className="w-10 p-0"
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        {!isComputerRoot && (
                          <label
                            className="flex h-9 w-10 items-center justify-center rounded-lg hover:bg-emerald-500/12 cursor-pointer transition-colors"
                            title={tr("Selecionar", "Select")}
                          >
                            <input
                              type="checkbox"
                              aria-label={entry.name}
                              checked={isSelected}
                              onChange={(e) =>
                                toggleRow(
                                  entry.path,
                                  e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                                )
                              }
                              className="h-4 w-4 accent-emerald-600 checkbox-pop cursor-pointer"
                            />
                          </label>
                        )}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-800 dark:text-zinc-200">
                        <div className="flex items-center gap-2 min-w-0">
                          {pcEntryIcon(entry, isComputerRoot)}
                          <span className="truncate">{entry.name}</span>
                          {entry.is_archive && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                              {tr("Pacote", "Archive")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-zinc-400">
                        {pcEntryTypeLabel(entry, isComputerRoot, isEn)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                        {entry.is_dir ? "—" : formatBytes(entry.size)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-zinc-400">
                        {formatModifiedDate(entry.modified)}
                      </td>
                    </tr>
                  );
                })}

            {((isArchiveMode && sortedArchiveRows.length === 0) ||
              (!isArchiveMode && sortedPcEntries.length === 0)) &&
              !query &&
              !loading && (
                <tr>
                  <td
                    colSpan={isArchiveMode ? 6 : 5}
                    className="px-4 py-12 text-center text-slate-500 dark:text-zinc-400"
                  >
                    {passwordRequired
                      ? tr(
                          "Arquivo protegido por cabeçalho criptografado.",
                          "Archive protected by encrypted header.",
                        )
                      : tr("Esta pasta está vazia.", "This folder is empty.")}
                  </td>
                </tr>
              )}
          </tbody>
        </table>
        </div>
      </div>

      {/* Password Modal for -mhe=on encrypted headers */}
      {passwordRequired && (
        <Modal title={tr("Pacote Criptografado", "Encrypted Archive")} onClose={loading ? undefined : onCancelPassword}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!loading && passwordInput) onSubmitPassword(passwordInput);
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  {tr("Pacote Criptografado", "Encrypted Archive")}
                </h3>
                {passwordTarget && <p title={passwordTarget} className="break-all text-xs text-slate-500 dark:text-zinc-400">{getBasename(passwordTarget)}</p>}
              </div>
            </div>

            <PasswordInput
              data-initial-focus
              disabled={loading}
              aria-label={tr("Senha do pacote", "Archive password")}
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder={tr("Senha do pacote", "Archive password")}
              className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-950 px-3 py-2 text-sm outline-none"
            />

            {passwordError && (
              <p className="text-xs text-red-600 dark:text-red-400">{passwordError}</p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancelPassword}
                disabled={loading}
                className="px-4 py-2 rounded-xl text-sm border border-slate-300 dark:border-zinc-700 cursor-pointer"
              >
                {tr("Cancelar", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={loading || !passwordInput}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
              >
                {loading ? tr("Verificando…", "Checking…") : tr("Desbloquear", "Unlock")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
