import { AlertTriangle } from "lucide-react";
import { useState } from "react";

interface LossyWarningModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: (dontShowAgain: boolean) => void;
}

export function LossyWarningModal({ open, onCancel, onConfirm }: LossyWarningModalProps) {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
              Aviso de Compressão Lossy
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
              A otimização de mídia utiliza codificação perceptual (<em>lossy</em>) para reduzir
              drasticamente o tamanho dos arquivos mantendo a fidelidade visual/sonora.
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
              Seus metadados (EXIF, GPS, datas, capítulos) são preservados por padrão, e a Trava
              Anti-Inflação garante que nenhum arquivo será substituído por uma saída maior.
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2.5 pt-1 text-sm text-slate-700 dark:text-zinc-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 dark:border-zinc-700 accent-emerald-600"
          />
          Não exibir novamente
        </label>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(dontShowAgain)}
            className="px-4 py-2 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
          >
            OK, Ciente
          </button>
        </div>
      </div>
    </div>
  );
}
