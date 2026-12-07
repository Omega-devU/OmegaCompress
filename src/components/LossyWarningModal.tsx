import { Modal } from "./Modal";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

interface LossyWarningModalProps {
  open: boolean;
  allowLarger: boolean;
  mp3TrackReductionCount: number;
  onCancel: () => void;
  onConfirm: (dontShowAgain: boolean) => void;
}

export function LossyWarningModal({ open, allowLarger, mp3TrackReductionCount, onCancel, onConfirm }: LossyWarningModalProps) {
  const { tr } = useI18n();
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => { if (!open) setDontShowAgain(false); }, [open]);

  if (!open) return null;

  return (
    <Modal title={tr("Aviso de Otimização de Mídia", "Media Optimization Notice")} onClose={onCancel}>
      <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-paper dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
              {tr("Aviso de Otimização de Mídia", "Media Optimization Notice")}
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
              {tr(
                "A conversão de vídeos, imagens e áudios pode alterar a qualidade visual ou sonora.",
                "Converting video, images and audio can affect image or sound quality.",
              )}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
              {allowLarger ? tr("Você escolheu usar a conversão mesmo se o arquivo ficar maior.", "You chose to keep converted files even when larger.") : tr(
                "Seus metadados (EXIF, GPS, datas, capítulos) são preservados por padrão, e a Trava Anti-Inflação garante que nenhum arquivo será substituído por uma saída maior.",
                "Your metadata (EXIF, GPS, dates, chapters) is preserved by default, and the Anti-Inflation Lock guarantees no file will ever be replaced by a larger output.",
              )}
            </p>
            {mp3TrackReductionCount > 0 && (
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                {tr(
                  `MP3 usa apenas a primeira faixa de áudio. ${mp3TrackReductionCount} arquivo(s) têm mais de uma faixa. Escolha Opus para preservar todas.`,
                  `MP3 includes only the first audio track. ${mp3TrackReductionCount} file(s) contain multiple tracks. Choose Opus to preserve them all.`,
                )}
              </p>
            )}
          </div>
        </div>

        {mp3TrackReductionCount === 0 && <label className="flex items-center gap-2.5 pt-1 text-sm text-slate-700 dark:text-zinc-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 dark:border-zinc-700 accent-emerald-600"
          />
          {tr("Não exibir novamente", "Don't show again")}
        </label>}

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            {tr("Voltar", "Back")}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(dontShowAgain)}
            className="px-4 py-2 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
          >
            {tr("OK, Ciente", "OK, Got it")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
