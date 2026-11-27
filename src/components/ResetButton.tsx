import { RotateCcw } from "lucide-react";
import { useI18n } from "../i18n";

export function ResetButton({ onClick, disabled, small = false }: { onClick: () => void; disabled?: boolean; small?: boolean }) {
  const { tr } = useI18n();
  const title = tr("Restaurar padrões", "Restore defaults");
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      title={title}
      className={["inline-flex shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50", small ? "w-5 h-5" : "w-7 h-7"].join(" ")}
    >
      <RotateCcw size={small ? 13 : 16} aria-hidden="true" />
    </button>
  );
}
