// Chord pose calibration: one prototype per held pose of a guided capture
// (chord and layer steps that assert all of index..pinky), the per-finger
// median of the raw curl over the hold frames. Pure; file access is in
// scripts/calibrate.mjs.

import type { CaptureFile } from '../capture/format';
import type { CaptureStep } from '../capture/steps';
import { DEFAULT_FEATURE_CONFIG, type FeatureConfig } from '../features/config';
import { maskDistances, maskMargin, nearestMask, preparePrototypes, saturateCurl } from '../features/pose';
import { PROTOTYPE_FORMAT, PROTOTYPE_VERSION, type Curl4, type PosePrototype, type PrototypeFile } from '../features/prototypes';
import { poseLabel } from '../features/types';
import { replayCapture } from './replay';
import { percentile } from './stats';

/** Chord mask a step asks for, or null when it does not assert all four fingers or is not a pose step. */
export function stepMask(step: CaptureStep): number | null {
  if (step.kind !== 'chord' && step.kind !== 'layer') return null;
  const f = step.fingers;
  if (!f || f.slice(1).some((v) => v === null)) return null;
  return f.slice(1).reduce<number>((m, up, i) => (up ? m | (1 << i) : m), 0);
}

export interface PoseSamples {
  step: CaptureStep;
  mask: number;
  /** Raw curls (index..pinky, degrees) of the expected hand, one per hold frame where it was detected. */
  curls: Curl4[];
}

/** Hold-frame curls of every pose step, in step-table order. */
export function poseSamples(file: CaptureFile, cfg: FeatureConfig = DEFAULT_FEATURE_CONFIG): PoseSamples[] {
  const rows = replayCapture(file, cfg);
  const out: PoseSamples[] = [];
  file.steps.forEach((step, i) => {
    const mask = stepMask(step);
    if (mask === null) return;
    const curls = rows
      .filter((r) => r.stepIndex === i && r.phase === 'hold' && r.raw)
      .map((r) => r.raw!.measures.curlDeg as Curl4);
    if (curls.length > 0) out.push({ step, mask, curls });
  });
  return out;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function medianCurl(curls: readonly Curl4[]): Curl4 {
  return [0, 1, 2, 3].map((f) => round1(percentile(curls.map((c) => c[f]!).sort((a, b) => a - b), 0.5))) as unknown as Curl4;
}

/** One prototype per sample set; `pick` selects the frames to use (default all). */
export function prototypesFrom(samples: readonly PoseSamples[], pick: (curls: Curl4[]) => Curl4[] = (c) => c): PosePrototype[] {
  return samples.map((s) => {
    const curls = pick(s.curls);
    return { mask: s.mask, curlDeg: medianCurl(curls), step: s.step.id, hand: s.step.hand, frames: curls.length };
  });
}

export function prototypeFile(
  capture: CaptureFile,
  sourceName: string,
  cfg: FeatureConfig = DEFAULT_FEATURE_CONFIG,
): { file: PrototypeFile; samples: PoseSamples[] } {
  const samples = poseSamples(capture, cfg);
  const file: PrototypeFile = {
    format: PROTOTYPE_FORMAT,
    version: PROTOTYPE_VERSION,
    source: sourceName,
    sourceCreatedAt: capture.createdAt,
    mcpWeight: cfg.fingers.mcpWeight,
    prototypes: prototypesFrom(samples),
  };
  return { file, samples };
}

/** Stable JSON text for the generated file: one prototype per line. */
export function prototypeFileText(file: PrototypeFile): string {
  const { prototypes, ...head } = file;
  const headText = JSON.stringify(head, null, 2).replace(/\n}$/, '');
  const lines = prototypes.map((p) => `    ${JSON.stringify(p)}`);
  return `${headText},\n  "prototypes": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));
const lpad = (s: string, n: number) => (s.length >= n ? s : ' '.repeat(n - s.length) + s);

/**
 * Text summary: the prototype table, and how the frames of each step classify
 * against these prototypes (single frames, no filtering or hysteresis).
 */
export function calibrationReport(file: PrototypeFile, samples: readonly PoseSamples[], cfg: FeatureConfig = DEFAULT_FEATURE_CONFIG): string {
  const poseCfg = { ...cfg.pose, prototypes: file.prototypes };
  const prepared = preparePrototypes(poseCfg);
  const out = [`${file.prototypes.length} prototypes from ${file.source} (${file.sourceCreatedAt})`];
  out.push(`${pad('step', 14)} ${pad('hand', 6)} mask  ${['index', 'middle', 'ring', 'pinky'].map((h) => lpad(h, 7)).join('')}  frames  nearest other prototype`);
  file.prototypes.forEach((p, i) => {
    const d = maskDistances(prepared[i]!.v, prepared, poseCfg.commonModeWeight);
    d[p.mask] = Infinity;
    const other = d.indexOf(Math.min(...d));
    out.push(
      `${pad(p.step, 14)} ${pad(p.hand, 6)} ${poseLabel(p.mask)}  ${p.curlDeg.map((c) => lpad(c.toFixed(0), 7)).join('')}  ${lpad(String(p.frames), 6)}  ${poseLabel(other)} at ${d[other]!.toFixed(2)}`,
    );
  });
  out.push('', 'self-check, single frames: share of hold frames whose nearest prototype has the step mask;');
  out.push('margin of the step mask (nearest other mask minus it; negative = misclassified) p5 / median');
  for (const s of samples) {
    const dists = s.curls.map((c) => maskDistances(c.map((v) => saturateCurl(v, poseCfg)), prepared, poseCfg.commonModeWeight));
    const ok = dists.filter((d) => nearestMask(d) === s.mask).length;
    const margins = dists.map((d) => maskMargin(d, s.mask)).sort((a, b) => a - b);
    out.push(
      `  ${pad(s.step.id, 14)} ${poseLabel(s.mask)}  ${lpad(((100 * ok) / dists.length).toFixed(1), 5)}%  margin ${percentile(margins, 0.05).toFixed(2)} / ${percentile(margins, 0.5).toFixed(2)}`,
    );
  }
  return out.join('\n') + '\n';
}
