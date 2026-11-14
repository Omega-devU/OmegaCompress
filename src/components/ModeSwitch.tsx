import { Sliders, Sparkles } from "lucide-react";
import { ConfigMode } from "../types";

interface ModeSwitchProps {
  mode: ConfigMode;
  onChange: (mode: ConfigMode) => void;
  size?: "sm" | "md";
  disabled?: boolean;
}

const MODE_OPTIONS: {
  value: ConfigMode;
  label: string;
  Icon: typeof Sparkles;
  activeClass: string;
}[] = [
  {
    value: "basic",
    label: "Modo Padrão",
    Icon: Sparkles,
    activeClass: "bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-400/50",
  },
  {
    value: "advanced",
    label: "Modo Avançado",
    Icon: Sliders,
    activeClass: "bg-amber-600 text-white shadow-xs ring-1 ring-amber-400/50",
  },
];

export function ModeBadge({ mode }: { mode: ConfigMode }) {
  const isAdvanced = mode === "advanced";
  const Icon = isAdvanced ? Sliders : Sparkles;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
        isAdvanced
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40"
          : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
      }`}
    >
      <Icon className="w-3 h-3" />
      {isAdvanced ? "Modo Avançado" : "Modo Padrão"}
    </span>
  );
}

export function ModeSwitch({
  mode,
  onChange,
  size = "md",
  disabled = false,
}: ModeSwitchProps) {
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
      aria-label="Seletor de modo (Padrão ou Avançado)"
      title="Alterna entre Modo Padrão e Modo Avançado em todas as abas"
      className={`inline-flex items-center gap-1 rounded-xl border p-1 transition-colors ${wrapperClass}`}
    >
      {MODE_OPTIONS.map(({ value, label, Icon, activeClass }) => {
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
            className={`inline-flex items-center gap-1.5 rounded-lg transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${paddingClass} ${
              active
                ? `${activeClass} font-bold`
                : "text-slate-600 dark:text-zinc-400 font-medium hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
            }`}
          >
            <Icon className={iconClass} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
