import { useI18n } from "../i18n";
import { AudioCodecChoice, ImageCodecChoice, QualityTier } from "../types";
import { SlidingPillTrack } from "./SlidingPillTrack";

const presets = [
  { value: "high", pt: "Baixa", en: "Low", hintPt: "compacto", hintEn: "compact" },
  { value: "medium", pt: "Média", en: "Medium", hintPt: "recomendado", hintEn: "recommended" },
  { value: "low", pt: "Alta", en: "High", hintPt: "alta qualidade", hintEn: "high quality" },
] as const;

const codecValues: Record<ImageCodecChoice | AudioCodecChoice, readonly string[]> = {
  avif: ["Q 68", "Q 78", "Q 86"],
  webp: ["Q 74", "Q 82", "Q 90"],
  jpeg: ["Q ~75", "Q ~85", "Q ~92"],
  png: ["9", "8", "6"],
  opus: ["64k", "96k", "128k"],
  mp3: ["96k", "128k", "192k"],
};

const selectedTextStyles = {
  image: "text-sky-700 dark:text-sky-300",
  audio: "text-yellow-700 dark:text-yellow-300",
  video: "text-violet-700 dark:text-violet-300",
};

const selectedIndicatorStyles = {
  image: "rounded-xl border border-sky-500 bg-sky-500/10",
  audio: "rounded-xl border border-yellow-500 bg-yellow-400/12",
  video: "rounded-xl border border-violet-500 bg-violet-500/10",
};

interface QualityPresetsProps {
  category: keyof typeof selectedTextStyles;
  codec?: ImageCodecChoice | AudioCodecChoice;
  value: QualityTier;
  disabled?: boolean;
  onChange: (tier: QualityTier) => void;
}

export function QualityPresets({ category, codec, value, disabled, onChange }: QualityPresetsProps) {
  const { tr } = useI18n();
  return (
    <SlidingPillTrack
      role="group"
      aria-label={tr("Qualidade", "Quality")}
      selection={value}
      indicatorClassName={selectedIndicatorStyles[category]}
      className="grid grid-cols-3 gap-1.5"
    >
      {presets.map((preset, index) => {
        const quality = tr(preset.pt, preset.en);
        const codecValue = codec ? codecValues[codec][index] : undefined;
        const label = codec === "png" ? `${tr("Nível", "Level")} ${codecValue}` : codecValue ?? quality;
        const active = value === preset.value;
        return (
          <button
            key={preset.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onChange(preset.value)}
            className={`relative z-10 w-full rounded-xl border px-2 py-1.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed ${
              active
                ? `border-transparent bg-transparent ${selectedTextStyles[category]}`
                : "border-slate-200 bg-paper/70 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:bg-zinc-800/50"
            }`}
          >
            <div className="font-semibold">{label}</div>
            <div className="text-[11px] opacity-80">{codec ? quality : tr(preset.hintPt, preset.hintEn)}</div>
          </button>
        );
      })}
    </SlidingPillTrack>
  );
}
