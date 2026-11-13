import {
  ArrowLeft,
  ChevronRight,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Music,
  PackageOpen,
  Target,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArchiveEntry, ArchiveListing } from "../types";
import {
  formatBytes,
  formatPercentSaved,
  getBasename,
  getExtension,
  isPreviewableMedia,
} from "../utils/format";

interface ArchiveBrowserProps {
  listing: ArchiveListing | null;
  loading: boolean;
  passwordRequired: boolean;
  passwordError: string | null;
  statusMessage: string | null;
  error: string | null;
  onPickArchive?: () => void;
  onSubmitPassword: (password: string) => void;
  onCancelPassword: () => void;
  onExtractAllHere: () => void;
  onExtractSelected: (selectedPaths: string[], targetDir: string) => void;
  onPreviewEntry: (entryPath: string) => void;
  onClose: () => void;
}

interface TreeRow {
  name: string;
  fullPath: string;
  isDir: boolean;
  size: number;
  packedSize: number | null;
  modified: string | null;
  typeLabel: string;
}

function semanticIcon(row: TreeRow) {
  if (row.isDir) return <Folder className="w-4 h-4 text-amber-500 shrink-0" />;
  const ext = getExtension(row.name);
  if (["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp", "svg"].includes(ext)) {
    return <ImageIcon className="w-4 h-4 text-sky-500 shrink-0" />;
  }
  if (["mp4", "mkv", "webm", "mov", "avi", "m4v"].includes(ext)) {
    return <Film className="w-4 h-4 text-violet-500 shrink-0" />;
  }
  if (["mp3", "opus", "ogg", "flac", "wav", "m4a", "aac"].includes(ext)) {
    return <Music className="w-4 h-4 text-amber-500 shrink-0" />;
  }
  if (["txt", "md", "pdf", "doc", "docx", "json", "csv"].includes(ext)) {
    return <FileText className="w-4 h-4 text-slate-500 shrink-0" />;
  }
  return <File className="w-4 h-4 text-slate-400 shrink-0" />;
}

function buildRowsAtPath(entries: ArchiveEntry[], currentDir: string): TreeRow[] {
  const prefix = currentDir ? `${currentDir}/` : "";
  const map = new Map<string, TreeRow>();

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
      if (!existing) {
        map.set(folderPath, {
          name: folderName,
          fullPath: folderPath,
          isDir: true,
          size: entry.size,
          packedSize: entry.packed_size,
          modified: entry.modified,
          typeLabel: "Pasta",
        });
      } else {
        existing.size += entry.size;
        if (existing.packedSize != null && entry.packed_size != null) {
          existing.packedSize += entry.packed_size;
        } else {
          existing.packedSize = null;
        }
      }
    } else {
      const ext = getExtension(rest);
      map.set(norm, {
        name: rest,
        fullPath: entry.path,
        isDir: entry.is_dir,
        size: entry.size,
        packedSize: entry.packed_size,
        modified: entry.modified,
        typeLabel: entry.is_dir ? "Pasta" : ext ? ext.toUpperCase() : "Arquivo",
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function ArchiveBrowser({
  listing,
  loading,
  passwordRequired,
  passwordError,
  statusMessage,
  error,
  onPickArchive,
  onSubmitPassword,
  onCancelPassword,
  onExtractAllHere,
  onExtractSelected,
  onPreviewEntry,
  onClose,
}: ArchiveBrowserProps) {
  const [currentDir, setCurrentDir] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [passwordInput, setPasswordInput] = useState("");

  const rows = useMemo(
    () => (listing ? buildRowsAtPath(listing.entries, currentDir) : []),
    [listing, currentDir],
  );
  const nonDirCount = useMemo(
    () => listing?.entries.filter((e) => !e.is_dir).length ?? 0,
    [listing],
  );

  const breadcrumbs = currentDir ? currentDir.split("/") : [];

  function goUp() {
    if (!currentDir) return;
    const idx = currentDir.lastIndexOf("/");
    setCurrentDir(idx >= 0 ? currentDir.slice(0, idx) : "");
    setSelected(new Set());
  }

  function toggleRow(path: string) {
    const next = new Set(selected);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setSelected(next);
  }

  async function handleExtractSelected() {
    if (selected.size === 0) return;
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Extrair itens selecionados para...",
    });
    if (typeof dir === "string" && dir.length > 0) {
      onExtractSelected(Array.from(selected), dir);
    }
  }

  const singleSelectedFile = useMemo(() => {
    if (selected.size !== 1) return null;
    const only = Array.from(selected)[0];
    return rows.find((r) => r.fullPath === only && !r.isDir) ?? null;
  }, [selected, rows]);

  return (
    <div className="w-full max-w-5xl mx-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <PackageOpen className="w-5 h-5 text-emerald-500 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100 truncate">
              {listing ? getBasename(listing.archive_path) : "Navegador de Pacotes"}
            </h2>
            {listing && (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Formato: {(listing.format ?? "Pacote").toUpperCase()} · {listing.entries.length} itens
                {listing.is_solid ? " · Bloco Sólido" : ""}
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
              {listing ? "Abrir Outro Pacote" : "Selecionar Pacote"}
            </button>
          )}
          {(listing || passwordRequired) && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
              Fechar Pacote
            </button>
          )}
        </div>
      </div>

      {/* Quick Action Bar */}
      <div className="px-5 py-3 bg-slate-50/70 dark:bg-zinc-950/40 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-xs flex-wrap">
          <button
            type="button"
            disabled={!currentDir}
            onClick={goUp}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar
          </button>

          <button
            type="button"
            onClick={() => {
              setCurrentDir("");
              setSelected(new Set());
            }}
            className="px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-zinc-800 font-medium cursor-pointer"
          >
            Raiz
          </button>

          {breadcrumbs.map((part, idx) => {
            const target = breadcrumbs.slice(0, idx + 1).join("/");
            return (
              <span key={target} className="inline-flex items-center gap-1">
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => {
                    setCurrentDir(target);
                    setSelected(new Set());
                  }}
                  className="px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-zinc-800 font-medium cursor-pointer"
                >
                  {part}
                </button>
              </span>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || !listing}
            onClick={onExtractAllHere}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Extrair Tudo Aqui
          </button>
          <button
            type="button"
            disabled={loading || selected.size === 0}
            onClick={handleExtractSelected}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer"
          >
            <Target className="w-3.5 h-3.5" />
            Extrair Selecionados ({selected.size})
          </button>
          <button
            type="button"
            disabled={loading || !singleSelectedFile}
            onClick={() => singleSelectedFile && onPreviewEntry(singleSelectedFile.fullPath)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            Pré-visualizar
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="px-5 py-2 bg-emerald-500/10 border-b border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      {error && (
        <div className="px-5 py-2 bg-red-500/10 border-b border-red-500/20 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-100 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
            <tr>
              <th className="w-9 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={rows.length > 0 && selected.size === rows.length}
                  onChange={(e) => {
                    if (e.target.checked) setSelected(new Set(rows.map((r) => r.fullPath)));
                    else setSelected(new Set());
                  }}
                />
              </th>
              <th className="px-3 py-2.5 font-medium">Nome</th>
              <th className="px-3 py-2.5 font-medium">Tipo</th>
              <th className="px-3 py-2.5 font-medium text-right">Tamanho Original</th>
              <th className="px-3 py-2.5 font-medium text-right">Tamanho Comprimido</th>
              <th className="px-3 py-2.5 font-medium text-right">Data de Modificação</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
            {rows.map((row) => {
              const isSolidUnknown =
                (Boolean(listing?.is_solid) && nonDirCount > 1) ||
                row.packedSize == null ||
                row.isDir;
              return (
                <tr
                  key={row.fullPath}
                  onDoubleClick={() => {
                    if (row.isDir) {
                      setCurrentDir(row.fullPath);
                      setSelected(new Set());
                    } else if (isPreviewableMedia(row.name)) {
                      onPreviewEntry(row.fullPath);
                    } else {
                      onPreviewEntry(row.fullPath);
                    }
                  }}
                  className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 cursor-pointer select-none"
                >
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(row.fullPath)}
                      onChange={() => toggleRow(row.fullPath)}
                    />
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-800 dark:text-zinc-200">
                    <div className="flex items-center gap-2">
                      {semanticIcon(row)}
                      <span className="truncate">{row.name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-500 dark:text-zinc-400">{row.typeLabel}</td>
                  <td className="px-3 py-2 text-right text-slate-700 dark:text-zinc-300">
                    {formatBytes(row.size)}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-700 dark:text-zinc-300">
                    {isSolidUnknown
                      ? "—"
                      : `${formatBytes(row.packedSize!)} (${formatPercentSaved(row.size, row.packedSize!)})`}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-500 dark:text-zinc-400">
                    {row.modified ?? "—"}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && !loading && (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-12 text-center text-slate-500 dark:text-zinc-400"
                >
                  {passwordRequired ? (
                    "Arquivo protegido por cabeçalho criptografado."
                  ) : !listing ? (
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">
                        Nenhum pacote aberto no momento.
                      </p>
                      <p className="text-xs text-slate-500 dark:text-zinc-400">
                        Selecione um arquivo .7z, .zip, .zst, .tar.zst ou .tzst para explorar e extrair seu conteúdo.
                      </p>
                      {onPickArchive && (
                        <button
                          type="button"
                          onClick={onPickArchive}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          <FolderOpen className="w-4 h-4" />
                          Selecionar Pacote (.7z, .zip, .zst, .tar.zst, .tzst)
                        </button>
                      )}
                    </div>
                  ) : (
                    "Nenhum item encontrado neste diretório."
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Password Modal for -mhe=on encrypted headers */}
      {passwordRequired && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitPassword(passwordInput);
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  Pacote Criptografado
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Digite a senha para listar o conteúdo.
                </p>
              </div>
            </div>

            <input
              type="password"
              autoFocus
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Senha do pacote"
              className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none"
            />

            {passwordError && (
              <p className="text-xs text-red-600 dark:text-red-400">{passwordError}</p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancelPassword}
                className="px-4 py-2 rounded-xl text-sm border border-slate-300 dark:border-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!passwordInput}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
              >
                Desbloquear
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
