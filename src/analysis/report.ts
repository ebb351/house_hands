// Compact per-step text report of a replayed capture.

import type { CaptureFile, CapturePhaseName } from '../capture/format';
import type { CaptureStep, FingerExpectation } from '../capture/steps';
import { DEFAULT_FEATURE_CONFIG, type FeatureConfig } from '../features/config';
import { FINGER_NAMES, poseLabel } from '../features/types';
import { replayCapture, type ReplayRow } from './replay';
import { angleRange, countLabels, distribution, dropouts, localPeaks, percentile, type Sample } from './stats';

export interface ReportOptions {
  phases: ReadonlySet<CapturePhaseName>;
  /** Only steps whose id contains this text. */
  stepFilter?: string;
  cfg?: FeatureConfig;
}

/** A speed peak within this of a missing frame is marked as coinciding with a dropout. */
const DROPOUT_NEAR_MS = 100;
const PEAK_WINDOW_MS = 200;
/** Peaks below this (palm lengths/s) are not listed. */
const PEAK_MIN = 4;
const MAX_LISTED = 12;

const FINGER_LETTERS = ['T', 'I', 'M', 'R', 'P'] as const;

/** Thumb..pinky, e.g. [true, true, false, null, false] -> "TI.?.". */
export function fingerPattern(ups: ReadonlyArray<boolean | null>): string {
  return ups.map((u, i) => (u === null ? '?' : u ? FINGER_LETTERS[i] : '.')).join('');
}

/** Expected chord mask in poseLabel's style (index..pinky), '?' for fingers not asserted. */
export function expectedMaskLabel(f: FingerExpectation): string {
  return fingerPattern(f).slice(1);
}

/** Whether a 4-bit chord mask agrees with every asserted finger. */
export function maskMatches(mask: number, f: FingerExpectation): boolean {
  return f.slice(1).every((want, i) => want === null || ((mask >> i) & 1) === (want ? 1 : 0));
}

export function fingersMatch(ups: readonly boolean[], f: FingerExpectation): boolean {
  return f.every((want, i) => want === null || ups[i] === want);
}

const num = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '-');
const pct = (part: number, whole: number) => (whole > 0 ? `${((100 * part) / whole).toFixed(1)}%` : '-');
const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));
const lpad = (s: string, n: number) => (s.length >= n ? s : ' '.repeat(n - s.length) + s);

const LABEL_W = 24;
function distLine(label: string, values: readonly number[], digits = 2): string {
  const d = distribution(values);
  if (!d) return `${pad(label, LABEL_W)}  (no data)`;
  return pad(label, LABEL_W) + [d.min, d.p10, d.median, d.p90, d.max].map((v) => lpad(num(v, digits), 8)).join('');
}
const distHeader = (title: string) => pad(title, LABEL_W) + ['min', 'p10', 'med', 'p90', 'max'].map((h) => lpad(h, 8)).join('');

function countsText(labels: readonly string[], good?: (label: string) => boolean): string {
  const { counts, changes } = countLabels(labels);
  const total = labels.length;
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([l, n]) => `${l} ${n} (${pct(n, total)})${good?.(l) ? '*' : ''}`);
  const more = counts.size > 6 ? ` +${counts.size - 6} more` : '';
  return `${parts.join(', ')}${more} | ${changes} change${changes === 1 ? '' : 's'}`;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

interface StepResult {
  step: CaptureStep;
  /** The capture kept a take of this step. */
  recorded: boolean;
  total: number;
  /** Stable mask matched (index..pinky). */
  maskMatched: number;
  /** All asserted fingers (debounced up) matched. */
  fingersMatched: number;
  /** Changes of the stable mask between consecutive frames. */
  maskChanges: number;
  /** 5th percentile of pose.margin over tracked frames (NaN without frames). */
  marginP5: number;
  pinchActive: number;
  flicks: number;
  /** Largest flick measure (velocity.flickSpeed) on a detected frame. */
  flickMax: number;
}

function stepSection(
  rows: ReplayRow[],
  step: CaptureStep,
  recorded: boolean,
  n: number,
  count: number,
  origin: number,
  phases: string,
): { text: string[]; result: StepResult } {
  const out: string[] = [];
  out.push(`=== ${n}/${count} ${step.id}  ${step.hand.toUpperCase()} hand, ${step.kind}  [${phases}]`);
  out.push(`    "${step.instruction}"`);
  const result: StepResult = {
    step,
    recorded,
    total: rows.length,
    maskMatched: 0,
    fingersMatched: 0,
    maskChanges: 0,
    marginP5: Number.NaN,
    pinchActive: 0,
    flicks: 0,
    flickMax: 0,
  };
  if (!recorded) {
    out.push('not recorded (the capture has no take of this step)');
    return { text: out, result };
  }
  if (rows.length === 0) {
    out.push('no frames in the selected phases');
    return { text: out, result };
  }

  const detected = rows.filter((r) => r.detected);
  const drops = dropouts(rows);
  const longest = drops.reduce((m, d) => Math.max(m, d.durationMs), 0);
  const labels = detected.map((r) => r.hand!.handedness);
  const flips = countLabels(labels).changes;
  const fps = rows.length > 1 ? ((rows.length - 1) * 1000) / (rows.at(-1)!.t - rows[0]!.t) : 0;
  out.push(
    `frames ${rows.length} (${num(fps, 1)} fps)  expected hand detected ${detected.length} (${pct(detected.length, rows.length)})  ` +
      `dropouts ${drops.length}, longest ${Math.round(longest)} ms  label flips ${flips}`,
  );

  const raw = detected.map((r) => r.raw!).filter(Boolean);
  const f = step.fingers;
  if (step.kind !== 'motion') {
    out.push(distHeader('raw (unfiltered)'));
    FINGER_NAMES.forEach((name, i) => {
      const want = f ? f[i] : null;
      const tag = want === null || want === undefined ? '' : want ? ' (UP)' : ' (down)';
      out.push(distLine(`ext ${name}${tag}`, raw.map((s) => s.measures.extension[i]!)));
    });
    FINGER_NAMES.slice(1).forEach((name, i) => {
      out.push(distLine(`curl ${name} deg`, raw.map((s) => s.measures.curlDeg[i]!), 0));
      out.push(distLine('  pip', raw.map((s) => s.curl[i]!.pip), 0));
      out.push(distLine('  dip', raw.map((s) => s.curl[i]!.dip), 0));
      out.push(distLine('  mcp', raw.map((s) => s.curl[i]!.mcp), 0));
    });
    out.push(distLine('thumb offset (palm)', raw.map((s) => s.measures.thumbOffset)));
    out.push(distLine('thumb dir (cos)', raw.map((s) => s.measures.thumbDir)));
  }

  const tracked = rows.filter((r) => r.hand);
  if (f) {
    const stable = rows.map((r) => (r.hand ? poseLabel(r.hand.pose.stableMask) : 'none'));
    const inst = rows.map((r) => (r.hand ? poseLabel(r.hand.pose.mask) : 'none'));
    const ok = (l: string) => l !== 'none' && maskMatches(maskFromLabel(l), f);
    out.push(`pose expect ${expectedMaskLabel(f)}  (* = matches)`);
    out.push(`  stable  ${countsText(stable, ok)}`);
    out.push(`  instant ${countsText(inst, ok)}`);
    const pattern = rows.map((r) => (r.hand ? fingerPattern(FINGER_NAMES.map((nm) => r.hand!.fingers[nm].up)) : 'none'));
    const okFingers = (l: string) => l !== 'none' && fingersMatch(patternUps(l), f);
    out.push(`fingers up expect ${fingerPattern(f)}: ${countsText(pattern, okFingers)}`);
    result.maskMatched = rows.filter((r) => r.hand && maskMatches(r.hand.pose.stableMask, f)).length;
    result.fingersMatched = rows.filter((r) => r.hand && fingersMatch(FINGER_NAMES.map((nm) => r.hand!.fingers[nm].up), f)).length;
    result.maskChanges = countLabels(stable).changes;
  }
  if (tracked.length) {
    out.push(distHeader('pose (distance units)'));
    out.push(distLine('margin over next mask', tracked.map((r) => r.hand!.pose.margin)));
    out.push(distLine('distance to prototype', tracked.map((r) => r.hand!.pose.distance)));
    result.marginP5 = percentile(tracked.map((r) => r.hand!.pose.margin).sort((a, b) => a - b), 0.05);
  }

  result.pinchActive = rows.filter((r) => r.hand?.pinch.active).length;
  const expect = step.pinch === undefined ? '' : `expect ${step.pinch ? 'ON' : 'OFF'}  `;
  out.push(`pinch ${expect}active ${result.pinchActive}/${rows.length} frames (${pct(result.pinchActive, rows.length)})`);
  if (step.kind === 'pinch') {
    out.push(distHeader('pinch distances (palm)'));
    out.push(distLine('tip-tip 2D / size', raw.map((s) => s.pinchTip2d)));
    out.push(distLine('extractor 2D (active)', tracked.map((r) => r.hand!.pinch.distance)));
    out.push(distLine('tip-tip 3D (debug)', raw.map((s) => s.pinchTip3d)));
    out.push(distLine('thumb-index end 3D', raw.map((s) => s.thumbIndex3d)));
    out.push(distLine('thumb-index end 2D', raw.map((s) => s.thumbIndex2d)));
    out.push(distLine('index curl deg (gate)', raw.map((s) => s.measures.curlDeg[0]), 0));
  }

  result.flickMax = detected.reduce((m, r) => Math.max(m, r.hand!.velocity.flickSpeed), 0);
  if (step.kind === 'motion') out.push(...motionLines(rows, origin));
  const allFlicks = rows.flatMap((r) => r.flicks);
  result.flicks = allFlicks.length;
  if (step.kind !== 'motion') {
    out.push(`flick measure max ${num(result.flickMax, 1)} palm/s, flicks fired ${allFlicks.length}`);
  }

  const dist = distribution(tracked.map((r) => r.hand!.depth.distanceM));
  const roll = angleRange(tracked.map((r) => r.hand!.rollDeg));
  const facing = distribution(tracked.map((r) => r.hand!.facing));
  const pitch = distribution(tracked.map((r) => r.hand!.pitchDeg));
  out.push(
    `depth median ${dist ? num(dist.median) : '-'} m  roll ${roll ? `${num(roll.min, 0)}..${num(roll.max, 0)}` : '-'} deg  ` +
      `facing ${facing ? `${num(facing.min)}..${num(facing.max)}` : '-'}  pitch ${pitch ? `${num(pitch.min, 0)}..${num(pitch.max, 0)}` : '-'} deg`,
  );
  return { text: out, result };
}

function motionLines(rows: ReplayRow[], origin: number): string[] {
  const out: string[] = [];
  const detected = rows.filter((r) => r.detected);
  const palm: Sample[] = detected.map((r) => ({ t: r.t, v: r.hand!.velocity.speedNorm }));
  const knuckle: Sample[] = detected.map((r) => ({ t: r.t, v: r.hand!.velocity.knuckleSpeed }));
  const flick: Sample[] = detected.map((r) => ({ t: r.t, v: r.hand!.velocity.flickSpeed }));
  out.push(distHeader('motion (palm lengths/s)'));
  out.push(distLine('palm speed', palm.map((s) => s.v), 1));
  out.push(distLine('knuckles rel. wrist', knuckle.map((s) => s.v), 1));
  out.push(distLine('flick measure', flick.map((s) => s.v), 1));

  const missing = rows.filter((r) => !r.detected).map((r) => r.t);
  const nearDrop = (t: number) => missing.some((m) => Math.abs(m - t) <= DROPOUT_NEAR_MS);
  const peakText = (samples: Sample[]) => {
    const peaks = localPeaks(samples, PEAK_WINDOW_MS, PEAK_MIN);
    if (peaks.length === 0) return 'none';
    const listed = peaks.slice(0, MAX_LISTED).map((p) => `${sec(p.t - origin)} ${num(p.v, 1)}${nearDrop(p.t) ? '!' : ''}`);
    return listed.join(', ') + (peaks.length > MAX_LISTED ? `, +${peaks.length - MAX_LISTED} more` : '');
  };
  out.push(`  flick measure peaks (>= ${PEAK_MIN}; ! = dropout within ${DROPOUT_NEAR_MS} ms): ${peakText(flick)}`);
  out.push(`  palm peaks: ${peakText(palm)}`);
  out.push(`  knuckle peaks: ${peakText(knuckle)}`);
  const drops = dropouts(rows).filter((d) => d.frames > 0);
  out.push(
    `  dropouts: ${drops.length === 0 ? 'none' : drops.slice(0, MAX_LISTED).map((d) => `${sec(d.startT - origin)} ${Math.round(d.durationMs)}ms`).join(', ')}`,
  );
  const flicks = rows.flatMap((r) => r.flicks);
  const other = rows.reduce((s, r) => s + r.otherFlicks, 0);
  const step = rows[0]!.step;
  const expect = step.flicks === undefined ? '' : ` (expect ${step.flicks})`;
  out.push(
    `  flicks fired ${flicks.length}${expect}${other ? `, +${other} on the other hand` : ''}` +
      (flicks.length
        ? ': ' +
          flicks
            .map((e) => {
              const peak = flick.filter((s) => s.t <= e.timestamp && s.v === e.peakSpeed).at(-1);
              const after = peak ? ` (+${Math.round(e.timestamp - peak.t)} ms after its peak)` : '';
              return `${sec(e.timestamp - origin)} ${e.direction} ${num(e.peakSpeed, 1)} p/s str ${num(e.strength)}${after}`;
            })
            .join(', ')
        : ''),
  );
  return out;
}

function maskFromLabel(l: string): number {
  return [...l].reduce((m, c, i) => (c !== '.' ? m | (1 << i) : m), 0);
}

function patternUps(l: string): boolean[] {
  return [...l].map((c) => c !== '.');
}

function summary(all: StepResult[], phases: string): string[] {
  const out = [`=== SUMMARY [${phases} frames; a frame without the hand counts as a miss]`];
  const missing = all.filter((r) => !r.recorded);
  const results = all.filter((r) => r.recorded);
  if (missing.length) out.push(`not recorded: ${missing.map((r) => r.step.id).join(', ')}`);
  const chords = results.filter((r) => r.step.kind === 'chord' && r.step.fingers);
  const changes = (r: StepResult) => `${r.maskChanges} change${r.maskChanges === 1 ? '' : 's'}`;
  const margin = (r: StepResult) => `margin p5 ${num(r.marginP5)}`;
  if (chords.length) {
    out.push('chord poses: stable mask matches expected');
    for (const r of chords) {
      out.push(`  ${pad(r.step.id, 18)} ${expectedMaskLabel(r.step.fingers!)}  ${lpad(pct(r.maskMatched, r.total), 7)}  ${changes(r)}  ${margin(r)}  (${r.total} frames)`);
    }
  }
  const left = results.filter((r) => r.step.hand === 'left' && r.step.fingers);
  if (left.length) {
    out.push('left hand: all five fingers (debounced) match expected');
    for (const r of left) {
      out.push(`  ${pad(r.step.id, 18)} ${fingerPattern(r.step.fingers!)} ${lpad(pct(r.fingersMatched, r.total), 7)}  ${changes(r)}  ${margin(r)}  (${r.total} frames)`);
    }
  }
  if (results.length) {
    out.push('pinch: frames with pinch active (every step)');
    for (const r of results) {
      const expect = r.step.pinch === undefined ? '   ' : r.step.pinch ? 'ON ' : 'OFF';
      out.push(`  ${pad(r.step.id, 18)} expect ${expect} ${lpad(pct(r.pinchActive, r.total), 7)}`);
    }
    out.push('flicks: fired vs expected (every step; steps without an expectation expect 0)');
    for (const r of results) {
      out.push(`  ${pad(r.step.id, 18)} expect ${r.step.flicks ?? 0}  fired ${r.flicks}  measure max ${num(r.flickMax, 1)}`);
    }
  }
  return out;
}

export function analyzeCapture(file: CaptureFile, opts: ReportOptions): string {
  const rows = replayCapture(file, opts.cfg ?? DEFAULT_FEATURE_CONFIG);
  const phases = ['ready', 'hold'].filter((p) => opts.phases.has(p as CapturePhaseName)).join('+');
  const lines: string[] = [];
  const duration = rows.length > 1 ? (rows.at(-1)!.t - rows[0]!.t) / 1000 : 0;
  const recordedIds = new Set(file.schedule.map((s) => s.step));
  for (const f of file.frames) recordedIds.add(f.step);
  lines.push(
    `capture ${file.createdAt}  format v${file.version}  speed ${file.speed}${file.auto ? '  auto' : ''}  ` +
      `${recordedIds.size}/${file.steps.length} steps recorded  ${file.frames.length} frames  ${num(duration, 1)} s span`,
  );
  lines.push('distributions: min / p10 / median / p90 / max over frames where the expected hand was detected');
  const results: StepResult[] = [];
  file.steps.forEach((step, i) => {
    if (opts.stepFilter && !step.id.includes(opts.stepFilter)) return;
    const sel = rows.filter((r) => r.stepIndex === i && opts.phases.has(r.phase));
    const segs = file.schedule.filter((s) => s.step === step.id && opts.phases.has(s.phase));
    const origin = segs.length ? Math.min(...segs.map((s) => s.startMs)) : (sel[0]?.t ?? 0);
    const { text, result } = stepSection(sel, step, recordedIds.has(step.id), i + 1, file.steps.length, origin, phases);
    lines.push('', ...text);
    results.push(result);
  });
  lines.push('', ...summary(results, phases));
  return lines.join('\n') + '\n';
}
