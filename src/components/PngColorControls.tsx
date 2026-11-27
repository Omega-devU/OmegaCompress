import { useI18n } from "../i18n";

export function PngColorControls({ bits, onChange, disabled }: {
  bits?: number | null;
  onChange: (bits: number | null) => void;
  disabled?: boolean;
}) {
  const { tr } = useI18n();
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={bits == null} disabled={disabled}
          onChange={(event) => onChange(event.target.checked ? null : 5)} />
        {tr("PNG sem perdas", "Lossless PNG")}
      </label>
      {bits != null && (
        <label className="block space-y-1">
          <span>{tr("Precisão das cores", "Color precision")} · {bits} {tr("bits por canal", "bits per channel")}</span>
          <input type="range" min={2} max={7} step={1} value={bits} disabled={disabled}
            onChange={(event) => onChange(event.target.valueAsNumber)} className="w-full accent-sky-500" />
          <span className="block text-slate-500 dark:text-zinc-400">
            {tr("Valores menores reduzem as cores e podem deixar faixas visíveis em degradês.", "Lower values reduce colors and may cause visible banding in gradients.")}
          </span>
        </label>
      )}
    </div>
  );
}
