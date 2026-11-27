export type ThreadZone = "low" | "normal" | "high";

export interface ThreadThresholds {
  min: number;
  max: number;
  lowRedMax: number;
  highRedMin: number;
  recommended: number;
}

/**
 * Maximum threads allowed in Advanced mode: always at least 1 thread reserved for OS responsiveness.
 */
export function maxAdvancedThreads(totalThreads: number): number {
  const safeTotal = Math.max(1, Math.round(totalThreads));
  return Math.max(1, safeTotal - 1);
}

/**
 * Balanced thread count used by Standard mode (2->1, 4->2, 8->5, 16->11, 20->14).
 */
export function recommendedDefaultThreads(totalThreads: number): number {
  const safeTotal = Math.max(1, Math.round(totalThreads));
  if (safeTotal <= 1) return 1;
  const maxAllowed = maxAdvancedThreads(safeTotal);
  const rec = Math.round(safeTotal * 0.75 - 1);
  return Math.min(maxAllowed, Math.max(1, rec));
}

export function clampAdvancedThreads(
  requested: number | null | undefined,
  totalThreads: number,
): number {
  const maxAllowed = maxAdvancedThreads(totalThreads);
  if (requested == null || !Number.isFinite(requested)) {
    return recommendedDefaultThreads(totalThreads);
  }
  return Math.min(maxAllowed, Math.max(1, Math.round(requested)));
}

/**
 * Computes red-warning boundaries based on available logical threads.
 * For many-core CPUs (e.g. 20 threads), allows 4 up to 17 without red warning.
 */
export function getThreadThresholds(totalThreads: number): ThreadThresholds {
  const safeTotal = Math.max(1, Math.round(totalThreads));
  const max = maxAdvancedThreads(safeTotal);
  const recommended = recommendedDefaultThreads(safeTotal);

  if (safeTotal <= 2) {
    return {
      min: 1,
      max,
      lowRedMax: 0,
      highRedMin: max + 1,
      recommended,
    };
  }

  const lowRedMax = Math.min(3, Math.max(1, Math.floor(safeTotal * 0.25)));
  const safeHighMax = Math.max(
    lowRedMax + 1,
    Math.min(max - 1, Math.floor(safeTotal * 0.85)),
  );
  const highRedMin = safeHighMax + 1;

  return {
    min: 1,
    max,
    lowRedMax,
    highRedMin,
    recommended,
  };
}

export function evaluateThreadZone(threads: number, totalThreads: number): ThreadZone {
  const { lowRedMax, highRedMin } = getThreadThresholds(totalThreads);
  if (lowRedMax > 0 && threads <= lowRedMax) return "low";
  if (threads >= highRedMin) return "high";
  return "normal";
}
