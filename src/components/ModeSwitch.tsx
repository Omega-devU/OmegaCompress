import { useCallback, useEffect, useRef, useState } from "react";
import { useSlidingIndicator } from "../utils/useSlidingIndicator";
import { Sliders, Sparkles } from "lucide-react";
import { useI18n } from "../i18n";
import { ConfigMode } from "../types";
import { HEADER_ACTION_HOVER_DELAY_MS, HeaderActionIcon } from "./HeaderActionIcon";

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
}[] = [
  {
    value: "basic",
    labelPt: "Modo Padrão",
    labelEn: "Standard Mode",
    Icon: Sparkles,
  },
  {
    value: "advanced",
    labelPt: "Modo Avançado",
    labelEn: "Advanced Mode",
    Icon: Sliders,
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
  const { ref, style: indicator } = useSlidingIndicator<HTMLDivElement>(
    mode, 'button[aria-pressed="true"]',
  );
  const [hoveredOption, setHoveredOption] = useState<ConfigMode | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (disabled) {
      clearHoverTimer();
      setHoveredOption(null);
    }
  }, [disabled, clearHoverTimer]);

  useEffect(() => {
    const onBlur = () => {
      clearHoverTimer();
      setHoveredOption(null);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      clearHoverTimer();
    };
  }, [clearHoverTimer]);
  const paddingClass =
    size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-1.5 text-xs sm:text-sm";
  const iconClass = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const wrapperClass =
    mode === "advanced"
      ? "border-amber-500/55 bg-amber-500/8 dark:bg-zinc-900"
      : "border-emerald-500/45 bg-slate-100/90 dark:bg-zinc-900";

  return (
    <div
      ref={ref}
      role="group"
      aria-label={tr(
        "Seletor de modo (Padrão ou Avançado)",
        "Mode selector (Standard or Advanced)",
      )}
      className={`relative isolate inline-flex items-center gap-1 rounded-xl border p-1 transition-colors duration-[180ms] ease-out motion-reduce:transition-none ${wrapperClass}`}
    >
      {indicator && (
        <span aria-hidden="true" style={indicator}
          className="mode-selection-indicator pointer-events-none absolute left-0 top-0 rounded-lg shadow-xs"
        >
          <span
            className="mode-selection-base absolute inset-0 rounded-lg bg-emerald-600 ring-1 ring-inset ring-emerald-400/45"
            data-active={mode !== "advanced"}
          />
          <span
            className="mode-selection-color absolute inset-0 rounded-lg bg-amber-600 ring-1 ring-inset ring-amber-400/50"
            data-active={mode === "advanced"}
          />
        </span>
      )}
      {MODE_OPTIONS.map(({ value, labelPt, labelEn }) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            data-action-btn={value}
            disabled={disabled}
            aria-pressed={active}
            onPointerEnter={(e) => {
              if (disabled || e.pointerType === "touch") return;
              clearHoverTimer();
              setHoveredOption((prev) => (prev === value ? prev : null));
              hoverTimerRef.current = window.setTimeout(() => {
                hoverTimerRef.current = null;
                setHoveredOption(value);
              }, HEADER_ACTION_HOVER_DELAY_MS);
            }}
            onPointerLeave={() => {
              clearHoverTimer();
              setHoveredOption((prev) => (prev === value ? null : prev));
            }}
            onPointerCancel={() => {
              clearHoverTimer();
              setHoveredOption((prev) => (prev === value ? null : prev));
            }}
            onClick={() => {
              if (!disabled && mode !== value) onChange(value);
            }}
            className={`relative z-10 inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${paddingClass} ${
              active
                ? "text-white"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
            }`}
          >
            <HeaderActionIcon
              variant={value}
              animate={!disabled && hoveredOption === value}
              className={iconClass}
            />
            <span>{tr(labelPt, labelEn)}</span>
          </button>
        );
      })}
    </div>
  );
}
