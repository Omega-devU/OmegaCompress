import { Archive, FilePlus2, FolderOpen, Loader2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";

interface DropZoneProps {
  loading: boolean;
  progressText: string | null;
  error: string | null;
  onPathsSelected: (paths: string[]) => void;
}

export function DropZone({ loading, progressText, error, onPathsSelected }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!active || loading) return;
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setIsDragging(true);
        } else if (event.payload.type === "leave") {
          setIsDragging(false);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          if (event.payload.paths.length > 0) {
            onPathsSelected(event.payload.paths);
          }
        }
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [loading, onPathsSelected]);

  async function pickFiles() {
    const selected = await open({
      multiple: true,
      directory: false,
      title: "Selecionar arquivos ou pacote (.7z / .zip)",
    });
    if (!selected) return;
    onPathsSelected(Array.isArray(selected) ? selected : [selected]);
  }

  async function pickFolder() {
    const selected = await open({
      multiple: true,
      directory: true,
      title: "Selecionar pastas",
    });
    if (!selected) return;
    onPathsSelected(Array.isArray(selected) ? selected : [selected]);
  }

  async function pickArchive() {
    const selected = await open({
      multiple: false,
      directory: false,
      title: "Abrir pacote .7z ou .zip",
      filters: [{ name: "Pacotes (.7z, .zip)", extensions: ["7z", "zip"] }],
    });
    if (!selected) return;
    onPathsSelected(Array.isArray(selected) ? selected : [selected]);
  }

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col items-center gap-6">
      <div
        className={`w-full rounded-2xl border-2 border-dashed p-10 transition-all flex flex-col items-center justify-center gap-5 text-center ${
          isDragging
            ? "border-emerald-500 bg-emerald-500/10 scale-[1.01]"
            : "border-slate-300 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/60"
        }`}
      >
        <div
          className={`p-4 rounded-2xl transition-colors ${
            isDragging
              ? "bg-emerald-500/20 text-emerald-500"
              : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300"
          }`}
        >
          {loading ? (
            <Loader2 className="w-10 h-10 animate-spin text-emerald-500" />
          ) : (
            <Upload className="w-10 h-10 stroke-[1.5]" />
          )}
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
            {loading
              ? "Analisando arquivos..."
              : isDragging
                ? "Solte os arquivos aqui"
                : "Arraste e solte arquivos, pastas ou um pacote"}
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            {progressText ??
              "Vídeos, áudios, imagens e documentos para compressão — ou um .7z / .zip existente para inspecionar."}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={pickFiles}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4" />
            Selecionar Arquivos
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={pickFolder}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 disabled:opacity-50 text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Selecionar Pasta
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={pickArchive}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 disabled:opacity-50 text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
          >
            <Archive className="w-4 h-4" />
            Abrir Pacote (.7z / .zip)
          </button>
        </div>
      </div>

      {error && (
        <div className="w-full rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}
