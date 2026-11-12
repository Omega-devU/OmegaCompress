import { FileText, Film, Image as ImageIcon, Music, Package, Sparkles } from "lucide-react";
import { InputFileItem } from "../types";
import { formatBytes } from "../utils/format";

interface TriageScreenProps {
  files: InputFileItem[];
  onOptimizeMedia: () => void;
  onPackOnly: () => void;
  onReset: () => void;
}

export function TriageScreen({
  files,
  onOptimizeMedia,
  onPackOnly,
  onReset,
}: TriageScreenProps) {
  const counts = {
    Image: files.filter((f) => f.probe.category === "Image"),
    Video: files.filter((f) => f.probe.category === "Video"),
    Audio: files.filter((f) => f.probe.category === "Audio"),
    Other: files.filter((f) => f.probe.category === "Other"),
  };

  const totalBytes = files.reduce((acc, f) => acc + f.probe.size_bytes, 0);

  const summaryItems = [
    {
      label: "Imagens",
      count: counts.Image.length,
      bytes: counts.Image.reduce((a, f) => a + f.probe.size_bytes, 0),
      icon: ImageIcon,
      color: "text-sky-600 dark:text-sky-400 bg-sky-500/10",
    },
    {
      label: "Vídeos",
      count: counts.Video.length,
      bytes: counts.Video.reduce((a, f) => a + f.probe.size_bytes, 0),
      icon: Film,
      color: "text-violet-600 dark:text-violet-400 bg-violet-500/10",
    },
    {
      label: "Áudios",
      count: counts.Audio.length,
      bytes: counts.Audio.reduce((a, f) => a + f.probe.size_bytes, 0),
      icon: Music,
      color: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
    },
    {
      label: "Documentos / Outros",
      count: counts.Other.length,
      bytes: counts.Other.reduce((a, f) => a + f.probe.size_bytes, 0),
      icon: FileText,
      color: "text-slate-600 dark:text-zinc-400 bg-slate-500/10",
    },
  ];

  return (
    <div className="w-full max-w-2xl mx-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-6">
      <div className="space-y-1">
        <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
          <Sparkles className="w-4 h-4" />
          Inspeção Pré-Voo Concluída
        </div>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
          Mídia Detectada! Deseja otimizá-la?
        </h2>
        <p className="text-sm text-slate-500 dark:text-zinc-400">
          {files.length} {files.length === 1 ? "arquivo selecionado" : "arquivos selecionados"} (
          {formatBytes(totalBytes)} no total).
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {summaryItems.map((item) => {
          const Icon = item.icon;
          const active = item.count > 0;
          return (
            <div
              key={item.label}
              className={`rounded-xl border p-3 space-y-1.5 ${
                active
                  ? "border-slate-200 dark:border-zinc-800"
                  : "border-slate-100 dark:border-zinc-800/50 opacity-45"
              }`}
            >
              <div className={`inline-flex p-2 rounded-lg ${item.color}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">{item.label}</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {item.count} <span className="font-normal text-xs">({formatBytes(item.bytes)})</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <button
          type="button"
          onClick={onOptimizeMedia}
          className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          SIM — Otimizar Mídia
        </button>
        <button
          type="button"
          onClick={onPackOnly}
          className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
        >
          <Package className="w-4 h-4" />
          NÃO — Só Empacotar (.7z / .zip)
        </button>
      </div>

      <div className="text-right">
        <button
          type="button"
          onClick={onReset}
          className="text-xs text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 underline cursor-pointer"
        >
          Escolher outros arquivos
        </button>
      </div>
    </div>
  );
}
