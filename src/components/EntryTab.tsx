import {
  FilePlus2,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Loader2,
  Music,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Category, InputFileItem } from "../types";
import { formatBytes, getBasename } from "../utils/format";

interface EntryTabProps {
  files: InputFileItem[];
  loading: boolean;
  isDragging: boolean;
  progressText: string | null;
  error: string | null;
  onPathsAdded: (paths: string[]) => void;
  onToggleMediaIncluded: (path: string, included: boolean) => void;
  onRemovePaths: (paths: string[]) => void;
  onClearAll: () => void;
}

function categoryIcon(cat: Category) {
  if (cat === "Image") return <ImageIcon className="w-4 h-4 text-sky-500 shrink-0" />;
  if (cat === "Video") return <Film className="w-4 h-4 text-violet-500 shrink-0" />;
  if (cat === "Audio") return <Music className="w-4 h-4 text-amber-500 shrink-0" />;
  return <FileText className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />;
}

export function EntryTab({
  files,
  loading,
  isDragging,
  progressText,
  error,
  onPathsAdded,
  onToggleMediaIncluded,
  onRemovePaths,
  onClearAll,
}: EntryTabProps) {
  const [selectedForRemoval, setSelectedForRemoval] = useState<Set<string>>(new Set());

  const mediaFiles = files.filter((f) => f.probe.category !== "Other");
  const docFiles = files.filter((f) => f.probe.category === "Other");
  const totalEntryBytes = files.reduce((s, f) => s + f.probe.size_bytes, 0);
  const mediaTotalBytes = mediaFiles.reduce((s, f) => s + f.probe.size_bytes, 0);
  const docTotalBytes = docFiles.reduce((s, f) => s + f.probe.size_bytes, 0);

  async function pickFiles() {
    const selected = await open({
      multiple: true,
      directory: false,
      title: "Adicionar arquivos",
    });
    if (!selected) return;
    onPathsAdded(Array.isArray(selected) ? selected : [selected]);
  }

  async function pickFolder() {
    const selected = await open({
      multiple: true,
      directory: true,
      title: "Adicionar pastas",
    });
    if (!selected) return;
    onPathsAdded(Array.isArray(selected) ? selected : [selected]);
  }

  function toggleRowSelection(path: string) {
    setSelectedForRemoval((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function removeSelected() {
    if (selectedForRemoval.size === 0) return;
    onRemovePaths(Array.from(selectedForRemoval));
    setSelectedForRemoval(new Set());
  }

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={pickFiles}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4" />
            + Adicionar Arquivos
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={pickFolder}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            + Adicionar Pasta
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {files.length > 0 && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-500/12 border border-sky-500/25 text-xs">
              <span className="text-slate-600 dark:text-zinc-300 font-medium">
                Tamanho Total na Entrada:
              </span>
              <span className="font-bold text-sky-600 dark:text-sky-400">
                {formatBytes(totalEntryBytes)}
              </span>
            </div>
          )}
          <button
            type="button"
            disabled={loading || selectedForRemoval.size === 0}
            onClick={removeSelected}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remover Selecionados ({selectedForRemoval.size})
          </button>
          <button
            type="button"
            disabled={loading || files.length === 0}
            onClick={() => {
              setSelectedForRemoval(new Set());
              onClearAll();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-45 cursor-pointer"
          >
            Limpar Lista
          </button>
        </div>
      </div>

      {/* Drop Zone */}
      <div
        className={`w-full rounded-2xl border-2 border-dashed transition-all flex items-center justify-center gap-4 px-6 ${
          files.length === 0 ? "py-14 flex-col text-center" : "py-4"
        } ${
          isDragging
            ? "border-emerald-500 bg-emerald-500/10"
            : "border-slate-300 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/60"
        }`}
      >
        {files.length === 0 ? (
          <div className="p-3 rounded-2xl bg-zinc-900 border border-zinc-800 shadow-md relative flex items-center justify-center">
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
          </div>
        ) : (
          <div className="p-1.5 rounded-xl bg-zinc-900 border border-zinc-800 shadow-xs shrink-0 relative flex items-center justify-center">
            <img
              src="/logo-icon.png"
              alt="OmegaCompress"
              className={`w-10 h-10 object-contain ${loading ? "opacity-35" : ""}`}
            />
            {loading && (
              <Loader2 className="w-5 h-5 animate-spin text-emerald-400 absolute" />
            )}
          </div>
        )}
        <div className={files.length === 0 ? "space-y-1" : ""}>
          <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            {loading
              ? progressText ?? "Analisando arquivos..."
              : isDragging
                ? "Solte os arquivos para adicionar ao lote"
                : "Arraste e solte arquivos ou pastas aqui"}
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Novos itens são adicionados à lista atual. Vídeos, imagens, áudios e documentos são
            triados automaticamente.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Media Group */}
      {mediaFiles.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/40">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-violet-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Mídias (Imagem, Vídeo, Áudio) — {mediaFiles.length}
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 dark:text-zinc-400">
                Desmarque para manter o arquivo original sem comprimir
              </span>
              <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                {formatBytes(mediaTotalBytes)}
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 max-h-64 overflow-y-auto">
            {mediaFiles.map((item) => {
              const isSelected = selectedForRemoval.has(item.path);
              return (
                <div
                  key={item.path}
                  onClick={() => toggleRowSelection(item.path)}
                  className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-red-500/10"
                      : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg cursor-pointer shrink-0 select-none ${
                        item.included
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
                      }`}
                      title="Marcar ou desmarcar otimização desta mídia"
                    >
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => onToggleMediaIncluded(item.path, e.target.checked)}
                        className="accent-emerald-600"
                      />
                      <span className="text-[11px] font-medium">
                        {item.included ? "Comprimir mídia" : "Não comprimir (manter original)"}
                      </span>
                    </label>
                    {categoryIcon(item.probe.category)}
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

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      {formatBytes(item.probe.size_bytes)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemovePaths([item.path]);
                      }}
                      title="Remover da lista"
                      className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Documents / Other Group */}
      {docFiles.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-950/40">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Documentos e Outros Arquivos — {docFiles.length}
              </h3>
            </div>
            <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
              {formatBytes(docTotalBytes)}
            </span>
          </div>

          <div className="px-4 py-2.5 bg-sky-500/10 border-b border-sky-500/20 flex items-start gap-2 text-xs text-sky-800 dark:text-sky-300">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Documentos (como PDFs) são compactados sem perda de qualidade na etapa de
              Empacotamento (aba Saída), separado da conversão de mídias.
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 max-h-56 overflow-y-auto">
            {docFiles.map((item) => {
              const isSelected = selectedForRemoval.has(item.path);
              return (
                <div
                  key={item.path}
                  onClick={() => toggleRowSelection(item.path)}
                  className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-red-500/10"
                      : "hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {categoryIcon("Other")}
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

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      {formatBytes(item.probe.size_bytes)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemovePaths([item.path]);
                      }}
                      title="Remover da lista"
                      className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
