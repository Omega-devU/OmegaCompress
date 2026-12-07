import { ResetButton } from "./ResetButton";
import type { CSSProperties } from "react";
import { AudioCodecChoice, ImageCodecChoice, VideoCodecFamily } from "../types";
import { videoResolutionCrfOffset } from "../utils/media";

export interface SliderZoneSpec {
  min: number;
  max: number;
  step: number;
  idealValue: number;
  idealRange: [number, number];
  dangerLowEnd?: number;
  dangerHighStart?: number;
}

export interface VideoCrfZoneSpec extends SliderZoneSpec {
  rfMin: number;
  rfMax: number;
  idealCrf: number;
}

export function getAudioSliderZones(codec: AudioCodecChoice): SliderZoneSpec {
  if (codec === "opus") {
    return {
      min: 32,
      max: 192,
      step: 8,
      idealValue: 96,
      idealRange: [80, 128],
      dangerLowEnd: 48,
      dangerHighStart: 160,
    };
  }
  return {
    min: 32,
    max: 320,
    step: 8,
    idealValue: 128,
    idealRange: [128, 192],
    dangerLowEnd: 96,
    dangerHighStart: 256,
  };
}

export function getImageSliderZones(codec: ImageCodecChoice): SliderZoneSpec {
  switch (codec) {
    case "png":
      return {
        min: 1,
        max: 9,
        step: 1,
        idealValue: 8,
        idealRange: [7, 9],
      };
    case "jpeg":
      return {
        min: 40,
        max: 95,
        step: 1,
        idealValue: 85,
        idealRange: [78, 90],
        dangerLowEnd: 60,
        dangerHighStart: 93,
      };
    case "webp":
      return {
        min: 1,
        max: 100,
        step: 1,
        idealValue: 82,
        idealRange: [76, 88],
        dangerLowEnd: 55,
        dangerHighStart: 92,
      };
    case "avif":
    default:
      return {
        min: 40,
        max: 100,
        step: 1,
        idealValue: 78,
        idealRange: [72, 84],
        dangerLowEnd: 55,
        dangerHighStart: 92,
      };
  }
}

export function getImageSpeedSliderZones(codec: "avif" | "webp"): SliderZoneSpec {
  if (codec === "webp") {
    return {
      min: 2,
      max: 6,
      step: 1,
      idealValue: 6,
      idealRange: [4, 6],
      dangerLowEnd: 2,
    };
  }
  return {
    min: 3,
    max: 8,
    step: 1,
    idealValue: 6,
    idealRange: [5, 6],
    dangerLowEnd: 3,
    dangerHighStart: 8,
  };
}

export function getVideoCrfSliderZones(
  codecFamily: VideoCodecFamily,
  isUsingGpu: boolean,
  outputLongSide = 1920,
): VideoCrfZoneSpec {
  const rfMin =
    codecFamily === "vp9" ? 30 : codecFamily === "hevc" ? 20 : codecFamily === "h264" ? 18 : 28;
  const rfMax =
    codecFamily === "vp9"
      ? 42
      : codecFamily === "hevc"
        ? 36
        : codecFamily === "h264"
          ? 32
          : isUsingGpu
            ? 40
            : 48;
  const offset = videoResolutionCrfOffset(outputLongSide);
  const baseIdeal =
    codecFamily === "vp9"
      ? 36
      : codecFamily === "hevc"
        ? 28
        : codecFamily === "h264"
          ? 24
          : isUsingGpu
            ? 34
            : 40;
  const [baseGoodLow, baseGoodHigh] =
    codecFamily === "vp9"
      ? [34, 38]
      : codecFamily === "hevc"
        ? [26, 30]
        : codecFamily === "h264"
          ? [22, 26]
          : isUsingGpu
            ? [32, 36]
            : [37, 43];

  const clampRf = (rf: number) => Math.min(rfMax, Math.max(rfMin, rf));
  const idealCrf = clampRf(baseIdeal + offset);
  const crfGoodLow = clampRf(baseGoodLow + offset);
  const crfGoodHigh = clampRf(baseGoodHigh + offset);

  const toSlider = (crf: number) => rfMin + rfMax - crf;
  const idealRange: [number, number] = [toSlider(crfGoodHigh), toSlider(crfGoodLow)];
  const dangerLowEnd =
    idealRange[0] > rfMin + 1 ? Math.min(rfMin + 2, idealRange[0] - 1) : undefined;
  const dangerHighStart =
    idealRange[1] < rfMax - 1 ? Math.max(rfMax - 2, idealRange[1] + 1) : undefined;

  return {
    rfMin,
    rfMax,
    min: rfMin,
    max: rfMax,
    step: 1,
    idealCrf,
    idealValue: toSlider(idealCrf),
    idealRange,
    dangerLowEnd,
    dangerHighStart,
  };
}

const ACCENT_HEX: Record<"violet" | "sky" | "yellow" | "emerald", string> = {
  violet: "#7c3aed",
  sky: "#0284c7",
  yellow: "#eab308",
  emerald: "#059669",
};

interface ZoneRangeSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  defaultValue?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  accent: "violet" | "sky" | "yellow" | "emerald";
  idealRange?: [number, number];
  idealValue?: number;
  idealLabel?: string;
  dangerLowEnd?: number;
  dangerHighStart?: number;
  forceRed?: boolean;
  logarithmic?: boolean;
  ariaLabel?: string;
  leftLabel?: string;
  rightLabel?: string;
  className?: string;
}

export function ZoneRangeSlider({
  min,
  max,
  step = 1,
  value,
  defaultValue,
  onChange,
  disabled = false,
  accent,
  idealRange,
  idealValue,
  idealLabel,
  dangerLowEnd,
  dangerHighStart,
  forceRed = false,
  logarithmic = false,
  ariaLabel,
  leftLabel,
  rightLabel,
  className = "",
}: ZoneRangeSliderProps) {
  const span = Math.max(1, max - min);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const ratio = (v: number) => logarithmic
    ? Math.log(clamp(v) / min) / Math.log(max / min)
    : (clamp(v) - min) / span;
  const pct = (v: number) => (ratio(v) * 100).toFixed(2);
  const clampedVal = clamp(value);
  const curPct = pct(clampedVal);
  const sliderSteps = 1000;

  let background: string;
  let thumbColor: string;

  if (forceRed) {
    background = `linear-gradient(to right, #ef4444 0%, #ef4444 ${curPct}%, rgba(239, 68, 68, 0.24) ${curPct}%, rgba(239, 68, 68, 0.24) 100%)`;
    thumbColor = "#ef4444";
  } else {
    const neutral = "rgba(148, 163, 184, 0.28)";
    const green = "rgba(16, 185, 129, 0.52)";
    const amber = "rgba(245, 158, 11, 0.48)";

    const stops: string[] = [];
    let cursor = 0;

    if (dangerLowEnd != null && dangerLowEnd > min) {
      const p = Number(pct(dangerLowEnd));
      stops.push(`${amber} 0%`, `${amber} ${p}%`);
      cursor = p;
    }

    if (idealRange) {
      const i0 = Math.max(cursor, Number(pct(idealRange[0])));
      const i1 = Math.max(i0, Number(pct(idealRange[1])));
      if (i0 > cursor) {
        stops.push(`${neutral} ${cursor}%`, `${neutral} ${i0}%`);
      }
      stops.push(`${green} ${i0}%`, `${green} ${i1}%`);
      cursor = i1;
    }

    if (dangerHighStart != null && dangerHighStart < max) {
      const p = Math.max(cursor, Number(pct(dangerHighStart)));
      if (p > cursor) {
        stops.push(`${neutral} ${cursor}%`, `${neutral} ${p}%`);
      }
      stops.push(`${amber} ${p}%`, `${amber} 100%`);
      cursor = 100;
    }

    if (cursor < 100) {
      stops.push(`${neutral} ${cursor}%`, `${neutral} 100%`);
    }

    background = `linear-gradient(to right, ${stops.join(", ")})`;

    const inIdeal =
      idealRange != null && clampedVal >= idealRange[0] && clampedVal <= idealRange[1];
    const inDanger =
      (dangerLowEnd != null && clampedVal <= dangerLowEnd) ||
      (dangerHighStart != null && clampedVal >= dangerHighStart);
    thumbColor = inDanger ? "#f59e0b" : inIdeal ? "#10b981" : ACCENT_HEX[accent];
  }

  const sliderStyle = {
    background,
    "--thumb-color": thumbColor,
  } as CSSProperties;

  return (
    <div className={`space-y-1 ${className}`}>
      <div className="flex items-center gap-1 min-h-5">
        <div className="relative flex-1">
        <input
          type="range"
          disabled={disabled}
          min={logarithmic ? 0 : min}
          max={logarithmic ? sliderSteps : max}
          step={logarithmic ? 1 : step}
          value={logarithmic ? Math.round(ratio(clampedVal) * sliderSteps) : clampedVal}
          aria-label={ariaLabel || [leftLabel, rightLabel].filter(Boolean).join(" · ") || undefined}
          aria-valuetext={logarithmic ? `${clampedVal} kbps` : undefined}
          onKeyDown={(event) => {
            if (!logarithmic || !["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            const increase = event.key === "ArrowUp" || event.key === "ArrowRight";
            onChange(clamp(clampedVal + (increase ? step : -step)));
          }}
          style={sliderStyle}
          onChange={(e) => {
            const position = Number(e.target.value);
            onChange(logarithmic
              ? clamp(Math.round(min * Math.pow(max / min, position / sliderSteps) / step) * step)
              : position);
          }}
          className="range-zone-slider w-full cursor-pointer disabled:cursor-not-allowed"
        />
        {idealValue != null && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 -bottom-0.5">
            <span className="absolute h-1.5 w-0.5 -translate-x-1/2 bg-emerald-600 dark:bg-emerald-400"
              style={{ left: `${pct(idealValue)}%` }} />
          </span>
        )}
      </div>
        <span className="inline-flex w-5 shrink-0">
          <ResetButton
            visible={defaultValue != null && value !== defaultValue}
            small
            disabled={disabled}
            onClick={() => {
              if (defaultValue != null) onChange(defaultValue);
            }}
          />
        </span>
      </div>
      {(leftLabel || idealLabel || rightLabel) && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
          <span className="truncate">{leftLabel}</span>
          {idealValue != null && idealLabel && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(idealValue)}
              className="shrink-0 px-1.5 py-0.5 -mx-1.5 -my-0.5 rounded font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              {idealLabel}
            </button>
          )}
          <span className="truncate text-right">{rightLabel}</span>
        </div>
      )}
    </div>
  );
}
