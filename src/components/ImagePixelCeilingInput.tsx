import { useState } from "react";
import { useI18n } from "../i18n";
import { MAX_IMAGE_PIXEL_CEILING, MIN_IMAGE_PIXEL_CEILING } from "../utils/media";

export function ImagePixelCeilingInput({ value, disabled, onChange }: {
  value: number;
  disabled?: boolean;
  onChange: (pixels: number) => void;
}) {
  const { tr } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  function commit(raw: string) {
    const pixels = Number(raw);
    if (raw.trim() && Number.isFinite(pixels)) {
      onChange(Math.min(MAX_IMAGE_PIXEL_CEILING, Math.max(MIN_IMAGE_PIXEL_CEILING, Math.round(pixels))));
    }
    setDraft(null);
  }
  return (
    <label className="flex items-center gap-2 text-slate-600 dark:text-zinc-300">
      <span>{tr("Lado maior (px)", "Longest side (px)")}</span>
      <input
        type="number"
        min={MIN_IMAGE_PIXEL_CEILING}
        max={MAX_IMAGE_PIXEL_CEILING}
        step={1}
        value={draft ?? value}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const pixels = Number(raw);
          if (Number.isInteger(pixels) && pixels >= MIN_IMAGE_PIXEL_CEILING && pixels <= MAX_IMAGE_PIXEL_CEILING) {
            onChange(pixels);
          }
        }}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className="w-24 rounded-lg border border-slate-300 bg-paper px-2 py-1.5 tabular-nums dark:border-zinc-700 dark:bg-zinc-800"
      />
    </label>
  );
}
