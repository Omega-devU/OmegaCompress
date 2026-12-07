import type { Category, ImageCodecChoice, VideoCodecFamily } from "../types";

export interface ProgressSample {
  tMs: number;
  percent: number;
}

export interface VideoWeightContext {
  durationS?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  codecFamily?: VideoCodecFamily;
  preset?: number | null;
}

export interface ImageWeightContext {
  width?: number | null;
  height?: number | null;
  isAnimated?: boolean;
  frameCount?: number | null;
  codec?: ImageCodecChoice;
  speed?: number | null;
  lossless?: boolean;
}

export interface EtaTracker {
  initialHeadroom: number;
  sustainedHeadroom: number;
  samples: ProgressSample[];
  firstSampleMs: number | null;
  firstSamplePercent: number;
  smoothedRatePctPerSec: number | null;
  lastAdvanceMs: number | null;
  lastPercent: number;
  lastDisplayEta: number | null;
  lastDisplayMs: number | null;
}

const WINDOW_MS = 32_000;
const MIN_SPAN_MS = 1_800;
const MIN_DELTA_PCT = 0.6;
const STALL_RESET_MS = 45_000;
const MAX_INTER_TICK_COUNTDOWN_SEC = 4;

function videoPresetSpeedFactor(
  codecFamily: VideoCodecFamily | undefined,
  usingGpuVideo: boolean,
  preset: number | null | undefined,
): number {
  if (preset == null || !Number.isFinite(preset)) return 1.0;
  if (usingGpuVideo) {
    if (preset <= 5) return 1.3;
    if (preset === 6) return 1.15;
    if (preset === 7) return 1.0;
    if (preset === 8) return 0.85;
    return 0.75;
  }
  if (codecFamily === "vp9") {
    if (preset <= 2) return 2.1;
    if (preset === 3) return 1.4;
    return 1.0;
  }
  if (codecFamily === "hevc") {
    if (preset <= 5) return 2.9;
    if (preset === 6) return 1.85;
    if (preset === 7) return 1.0;
    if (preset === 8) return 0.72;
    return 0.52;
  }
  if (codecFamily === "h264") {
    if (preset <= 5) return 2.7;
    if (preset === 6) return 1.6;
    if (preset === 7) return 1.0;
    if (preset === 8) return 0.72;
    return 0.52;
  }
  // SVT-AV1 4.3 empirical curve relative to preset 6
  if (preset <= 4) return 1.95;
  if (preset === 5) return 1.4;
  if (preset === 6) return 1.0;
  if (preset === 7) return 0.78;
  if (preset === 8) return 0.56;
  return 0.42;
}

function avifSpeedFactor(speed: number | null | undefined): number {
  const s = speed == null ? 6 : Math.min(8, Math.max(3, Math.round(speed)));
  switch (s) {
    case 3:
      return 5.5;
    case 4:
      return 3.2;
    case 5:
      return 1.8;
    case 6:
      return 1.0;
    case 7:
      return 0.65;
    default:
      return 0.45;
  }
}

export function estimateMediaItemWeight(
  category: Category,
  sizeBytes: number,
  usingGpuVideo: boolean,
  twoPassVideo = false,
  videoCtx?: VideoWeightContext,
  imageCtx?: ImageWeightContext,
): number {
  if (category === "Video" && videoCtx?.durationS != null && videoCtx.durationS > 0) {
    const rawW = videoCtx.width && videoCtx.width > 0 ? videoCtx.width : 1920;
    const rawH = videoCtx.height && videoCtx.height > 0 ? videoCtx.height : 1080;
    const pixels = Math.max(320 * 240, rawW * rawH);
    const fps = Math.min(120, Math.max(15, videoCtx.fps || 30));
    const codecFactor = usingGpuVideo
      ? 0.18
      : videoCtx.codecFamily === "h264"
        ? 0.35
        : videoCtx.codecFamily === "hevc"
          ? 1.4
          : videoCtx.codecFamily === "vp9"
            ? 1.15
            : 1.0;
    const presetFactor = videoPresetSpeedFactor(videoCtx.codecFamily, usingGpuVideo, videoCtx.preset);
    const passFactor =
      twoPassVideo && !usingGpuVideo
        ? videoCtx.codecFamily === "vp9"
          ? 1.15
          : videoCtx.codecFamily === "av1"
            ? 1.5
            : videoCtx.codecFamily === "h264"
              ? 1.55
              : 2.0
        : 1.0;
    return Math.max(
      1,
      videoCtx.durationS *
        Math.pow(pixels / (1920 * 1080), 0.9) *
        Math.pow(fps / 30, 0.5) *
        codecFactor *
        presetFactor *
        passFactor *
        1_000_000,
    );
  }

  const bytes = Math.max(sizeBytes, 64 * 1024);
  if (category === "Video") {
    const base = bytes * (usingGpuVideo ? 3.0 : 8.0);
    return twoPassVideo && !usingGpuVideo ? base * 1.5 : base;
  }
  if (category === "Image") {
    if (imageCtx) {
      const w = imageCtx.width && imageCtx.width > 0 ? imageCtx.width : 1920;
      const h = imageCtx.height && imageCtx.height > 0 ? imageCtx.height : 1080;
      const mpScale = Math.pow(Math.max(0.15, (w * h) / (1920 * 1080)), 0.75);
      const codec = imageCtx.codec ?? "avif";
      const baseCost =
        codec === "avif"
          ? 550_000 * avifSpeedFactor(imageCtx.speed) * (imageCtx.lossless ? 1.4 : 1.0)
          : codec === "webp"
            ? 180_000 * (imageCtx.lossless ? 1.6 : 1.0)
            : 100_000;
      const animMult = imageCtx.isAnimated
        ? Math.min(180, Math.max(4, imageCtx.frameCount || 24)) * 0.35
        : 1.0;
      return Math.max(100_000, Math.round(mpScale * baseCost * animMult));
    }
    return bytes * 0.45;
  }
  if (category === "Audio") return bytes * 0.08;
  return bytes * 0.1;
}

export function computeWeightedProgress(
  progressByPath: ReadonlyMap<string, number>,
  weightByPath: ReadonlyMap<string, number>,
  totalWeight: number,
): number {
  if (totalWeight <= 0) return 0;
  let weightedDone = 0;
  for (const [path, weight] of weightByPath.entries()) {
    const pct = Math.min(100, Math.max(0, progressByPath.get(path) ?? 0));
    weightedDone += weight * pct;
  }
  return Math.min(100, Math.max(0, weightedDone / totalWeight));
}

export function createEtaTracker(initialHeadroom = 0, sustainedHeadroom = 0): EtaTracker {
  return {
    initialHeadroom,
    sustainedHeadroom,
    samples: [],
    firstSampleMs: null,
    firstSamplePercent: 0,
    smoothedRatePctPerSec: null,
    lastAdvanceMs: null,
    lastPercent: 0,
    lastDisplayEta: null,
    lastDisplayMs: null,
  };
}

function findAnchorRate(
  samples: ProgressSample[],
  nowMs: number,
  percent: number,
): { rate: number; spanMs: number } | null {
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const spanMs = nowMs - s.tMs;
    const deltaPct = percent - s.percent;
    if (spanMs >= MIN_SPAN_MS && (deltaPct >= MIN_DELTA_PCT || percent >= 99)) {
      return { rate: deltaPct / (spanMs / 1000), spanMs };
    }
  }
  return null;
}

export function recordProgressSample(
  tracker: EtaTracker,
  rawPercent: number,
  nowMs: number,
): void {
  const percent = Math.min(100, Math.max(0, rawPercent));

  if (percent < tracker.lastPercent - 5) {
    tracker.samples = [];
    tracker.firstSampleMs = null;
    tracker.firstSamplePercent = 0;
    tracker.smoothedRatePctPerSec = null;
    tracker.lastAdvanceMs = null;
    tracker.lastPercent = 0;
    tracker.lastDisplayEta = null;
    tracker.lastDisplayMs = null;
  }

  if (percent <= tracker.lastPercent) {
    return;
  }

  if (tracker.firstSampleMs == null) {
    tracker.firstSampleMs = nowMs;
    tracker.firstSamplePercent = percent;
  }

  tracker.lastPercent = percent;
  tracker.lastAdvanceMs = nowMs;

  if (
    tracker.samples.length >= 2 &&
    nowMs - tracker.samples[tracker.samples.length - 1].tMs < 250
  ) {
    tracker.samples[tracker.samples.length - 1] = { tMs: nowMs, percent };
  } else {
    tracker.samples.push({ tMs: nowMs, percent });
  }

  while (tracker.samples.length >= 2 && tracker.samples[1].tMs < nowMs - WINDOW_MS) {
    tracker.samples.shift();
  }
  if (tracker.samples.length > 150) {
    tracker.samples.splice(0, tracker.samples.length - 150);
  }

  const winAnchor = findAnchorRate(tracker.samples, nowMs, percent);
  if (winAnchor == null || winAnchor.rate <= 0.0005) {
    return;
  }

  // Steady-state cumulative throughput from the first non-zero tick excludes
  // one-time encoder lookahead startup latency (e.g. ~20s on 4K SVT-AV1).
  const elapsedFirstMs = tracker.firstSampleMs != null ? nowMs - tracker.firstSampleMs : 0;
  const cumRate =
    elapsedFirstMs >= 3_000 && percent > tracker.firstSamplePercent + 1.0
      ? (percent - tracker.firstSamplePercent) / (elapsedFirstMs / 1000)
      : null;

  let measuredRate = winAnchor.rate;
  if (cumRate != null && cumRate > 0.0005) {
    const relDiff = Math.abs(winAnchor.rate - cumRate) / Math.max(winAnchor.rate, cumRate);
    const cumWeight = relDiff > 0.4 && winAnchor.spanMs >= 14_000 ? 0.25 : 0.5;
    measuredRate = cumWeight * cumRate + (1 - cumWeight) * winAnchor.rate;
  }

  if (tracker.smoothedRatePctPerSec == null) {
    tracker.smoothedRatePctPerSec = measuredRate;
  } else {
    const slowed = measuredRate < tracker.smoothedRatePctPerSec * 0.75;
    const alpha = slowed ? 0.28 : 0.18;
    tracker.smoothedRatePctPerSec =
      alpha * measuredRate + (1 - alpha) * tracker.smoothedRatePctPerSec;
  }
}

export function computeEtaSeconds(tracker: EtaTracker, nowMs: number): number | null {
  if (tracker.lastPercent >= 99.95) {
    tracker.lastDisplayEta = 0;
    tracker.lastDisplayMs = nowMs;
    return 0;
  }
  if (
    tracker.smoothedRatePctPerSec == null ||
    tracker.smoothedRatePctPerSec <= 0.0005 ||
    tracker.lastAdvanceMs == null
  ) {
    return null;
  }

  const sinceAdvanceMs = Math.max(0, nowMs - tracker.lastAdvanceMs);
  if (sinceAdvanceMs > STALL_RESET_MS) {
    return null;
  }

  const sinceAdvanceSec = sinceAdvanceMs / 1000;
  const earlyProgress = Math.max(0, 1 - tracker.lastPercent / 25);
  const sustainedReserve = Math.min(1, Math.max(0, (90 - tracker.lastPercent) / 25));
  const rawRemaining =
    ((100 - tracker.lastPercent) / tracker.smoothedRatePctPerSec) *
    (1 + tracker.initialHeadroom * earlyProgress + tracker.sustainedHeadroom * sustainedReserve);
  let est = Math.max(
    1,
    Math.round(rawRemaining - Math.min(sinceAdvanceSec, MAX_INTER_TICK_COUNTDOWN_SEC)),
  );

  if (tracker.lastDisplayEta != null && tracker.lastDisplayMs != null) {
    const dtMs = Math.max(0, nowMs - tracker.lastDisplayMs);
    if (dtMs < 500) {
      return tracker.lastDisplayEta;
    }
    const dtSec = dtMs / 1000;
    const refEta = Math.max(tracker.lastDisplayEta, est);
    const maxUp = Math.max(2, Math.round(refEta * 0.12 * dtSec));
    const maxDown = Math.max(3, Math.round(refEta * 0.18 * dtSec));
    if (est > tracker.lastDisplayEta + maxUp) {
      est = tracker.lastDisplayEta + maxUp;
    } else if (est < tracker.lastDisplayEta - maxDown) {
      est = Math.max(1, tracker.lastDisplayEta - maxDown);
    }
  }

  tracker.lastDisplayEta = est;
  tracker.lastDisplayMs = nowMs;
  return est;
}
