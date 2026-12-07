import { HelpCircle } from "lucide-react";
import { useI18n } from "../i18n";
import type { MediaConfig } from "../types";
import { HoverTooltip } from "./HoverTooltip";

const FPS_OPTIONS = [5, 8, 10, 12, 15, 20, 24, 25, 30, 48, 50, 60];

type AnimationSettings = Pick<MediaConfig["image"], "maxAnimationFps" | "animationDeflicker">;

export function AnimatedImageControls({ image, disabled, lossless, onChange }: {
  image: AnimationSettings;
  disabled: boolean;
  lossless: boolean;
  onChange: (patch: AnimationSettings) => void;
}) {
  const { tr } = useI18n();
  const fps = image.maxAnimationFps ?? null;
  const options = fps != null && !FPS_OPTIONS.includes(fps)
    ? [...FPS_OPTIONS, fps].sort((a, b) => a - b)
    : FPS_OPTIONS;

  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 text-xs">
      <legend className="px-1 text-[11px] font-bold text-sky-800 dark:text-sky-200">
        {tr("Imagem animada", "Animated image")}
      </legend>
      <label className="flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-zinc-200">
        <span>{tr("Limite de FPS", "Frame rate limit")}</span>
        <select
          value={fps ?? "original"}
          disabled={disabled}
          onChange={(event) => onChange({ maxAnimationFps: event.target.value === "original" ? null : Number(event.target.value) })}
          className="rounded-md border border-slate-300 bg-paper px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="original">{tr("Original", "Original")}</option>
          {options.map((value) => <option key={value} value={value}>{value} FPS</option>)}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-zinc-200">
          <input
            type="checkbox"
            className="accent-sky-600"
            checked={!lossless && image.animationDeflicker === true}
            disabled={disabled || lossless}
            onChange={(event) => onChange({ animationDeflicker: event.target.checked })}
          />
          <span>{tr("Reduzir cintilação", "Reduce flicker")}</span>
        </label>
        <HoverTooltip content={lossless
          ? tr("Disponível na compressão com perdas.", "Available with lossy compression.")
          : tr("Suaviza pontos isolados que piscam entre quadros. O limite de FPS preserva a duração e a velocidade da animação.",
            "Smooths isolated pixels that flicker between frames. The frame rate limit preserves playback duration and speed.")}>
          <HelpCircle className="h-3.5 w-3.5 text-slate-500 dark:text-zinc-400" aria-hidden="true" />
        </HoverTooltip>
      </div>
    </fieldset>
  );
}
