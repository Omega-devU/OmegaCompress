import { Sliders, Sparkles } from "lucide-react";
import { useI18n } from "../i18n";
import { ConfigMode } from "../types";

interface ModeSwitchProps {
  mode: ConfigMode;
  onChange: (mode: ConfigMode) => void;
  size?: "sm" | "md";
  disabled?: boolean;
}

const MODE_OPTIONS: {
  value: ConfigMode;
  labelPt: string;
  labelEn: string;
  Icon: typeof Sparkles;
  activeClass: string;
}[] = [
  {
    value: "basic",
    labelPt: "Modo Padrão",
    labelEn: "Standard Mode",
    Icon: Sparkles,
    activeClass: "bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-400/50",
  },
  {
    value: "advanced",
    labelPt: "Modo Avançado",
    labelEn: "Advanced Mode",
    Icon: Sliders,
    activeClass: "bg-amber-600 text-white shadow-xs ring-1 ring-amber-400/50",
  },
];

export function ModeBadge({ mode }: { mode: ConfigMode }) {
  const { tr } = useI18n();
  const isAdvanced = mode === "advanced";
  const Icon = isAdvanced ? Sliders : Sparkles;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide border select-none ${
        isAdvanced
          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35"
          : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
      }`}
    >
      <Icon className="w-2.5 h-2.5" />
      <span className="inline-grid justify-items-center">
        {MODE_OPTIONS.map(({ value, labelPt, labelEn }) => (
          <span key={value} className={`col-start-1 row-start-1 ${mode === value ? "" : "invisible"}`}>
            {tr(labelPt, labelEn)}
          </span>
        ))}
      </span>
    </span>
  );
}

export function ModeSwitch({
  mode,
  onChange,
  size = "md",
  disabled = false,
}: ModeSwitchProps) {
  const { tr } = useI18n();
  const paddingClass =
    size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-1.5 text-xs sm:text-sm";
  const iconClass = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const wrapperClass =
    mode === "advanced"
      ? "border-amber-500/55 bg-amber-500/8 dark:bg-zinc-900"
      : "border-emerald-500/45 bg-slate-100/90 dark:bg-zinc-900";

  return (
    <div
      role="group"
      aria-label={tr(
        "Seletor de modo (Padrão ou Avançado)",
        "Mode selector (Standard or Advanced)",
      )}
      title={tr(
        "Alterna entre Modo Padrão e Modo Avançado em todas as abas",
        "Switches between Standard Mode and Advanced Mode across all tabs",
      )}
      className={`inline-flex items-center gap-1 rounded-xl border p-1 transition-colors ${wrapperClass}`}
    >
      {MODE_OPTIONS.map(({ value, labelPt, labelEn, Icon, activeClass }) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => {
              if (!disabled && mode !== value) onChange(value);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${paddingClass} ${
              active
                ? activeClass
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
            }`}
          >
            <Icon className={iconClass} />
            <span>{tr(labelPt, labelEn)}</span>
          </button>
        );
      })}
    </div>
  );
}
