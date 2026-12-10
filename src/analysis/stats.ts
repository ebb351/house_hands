// Small statistics helpers for the capture analysis.

import { wrapDeg } from '../features/vec';

export interface Distribution {
  n: number;
  min: number;
  p10: number;
  median: number;
  p90: number;
  max: number;
}

/** Linear-interpolated percentile of an ascending array, q in 0..1. */
export function percentile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * Math.min(Math.max(q, 0), 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** null when there are no finite values. */
export function distribution(values: readonly number[]): Distribution | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length === 0) return null;
  return { n: v.length, min: v[0]!, p10: percentile(v, 0.1), median: percentile(v, 0.5), p90: percentile(v, 0.9), max: v.at(-1)! };
}

export interface Sample {
  t: number;
  v: number;
}

/**
 * Local maxima: samples that are the largest within +-`windowMs` and at least
 * `minValue`. Plateaus report their first sample.
 */
export function localPeaks(samples: readonly Sample[], windowMs: number, minValue: number): Sample[] {
  const out: Sample[] = [];
  samples.forEach((s, i) => {
    if (!(s.v >= minValue)) return;
    for (let j = i - 1; j >= 0 && s.t - samples[j]!.t <= windowMs; j--) if (samples[j]!.v >= s.v) return;
    for (let j = i + 1; j < samples.length && samples[j]!.t - s.t <= windowMs; j++) if (samples[j]!.v > s.v) return;
    out.push(s);
  });
  return out;
}

export interface Counts {
  /** Label -> frames, in order of first appearance. */
  counts: Map<string, number>;
  /** Number of times the label changed between consecutive entries. */
  changes: number;
}

export function countLabels(labels: readonly string[]): Counts {
  const counts = new Map<string, number>();
  let changes = 0;
  labels.forEach((l, i) => {
    counts.set(l, (counts.get(l) ?? 0) + 1);
    if (i > 0 && l !== labels[i - 1]) changes++;
  });
  return { counts, changes };
}

export interface Dropout {
  /** Timestamp of the last frame with a detection before the gap (or the first frame). */
  startT: number;
  durationMs: number;
  /** Frames without a detection. */
  frames: number;
}

/**
 * Runs of frames without a detection. A run lasts from the last detected frame
 * before it (or the first frame) to the next detected frame (or the last frame).
 */
export function dropouts(rows: ReadonlyArray<{ t: number; detected: boolean }>): Dropout[] {
  const out: Dropout[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i]!.detected) {
      i++;
      continue;
    }
    const first = i;
    while (i < rows.length && !rows[i]!.detected) i++;
    const startT = first > 0 ? rows[first - 1]!.t : rows[first]!.t;
    const endT = i < rows.length ? rows[i]!.t : rows[i - 1]!.t;
    out.push({ startT, durationMs: endT - startT, frames: i - first });
  }
  return out;
}

/** Range of angles in degrees, unwrapped around their circular mean, so -170 and 170 give a 20 degree range. */
export function angleRange(degs: readonly number[]): { min: number; max: number } | null {
  if (degs.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const d of degs) {
    sx += Math.cos((d * Math.PI) / 180);
    sy += Math.sin((d * Math.PI) / 180);
  }
  const mean = (Math.atan2(sy, sx) * 180) / Math.PI;
  const rel = degs.map((d) => wrapDeg(d - mean));
  return { min: mean + Math.min(...rel), max: mean + Math.max(...rel) };
}
