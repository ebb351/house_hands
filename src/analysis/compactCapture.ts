// A compact, lossy encoding of a capture file for committed test fixtures:
// selected phases only, landmarks quantised to integers and stored as
// differences from the previous frame (which gzip shrinks well). Image z
// (MediaPipe's relative depth) is dropped: no feature uses it.

import {
  parseCaptureFile,
  type CaptureFile,
  type CaptureFrame,
  type CaptureHand,
  type CapturePhaseName,
  type CaptureSegment,
  type Triple,
} from '../capture/format';
import type { CaptureStep } from '../capture/steps';

export const COMPACT_FORMAT = 'gesture-synth-compact-capture';
export const COMPACT_VERSION = 1;

/** Integer steps per unit. */
export interface Quantisation {
  /** Image x, y (display units). 1e4 = 0.13 px on a 1280 px wide frame. */
  image: number;
  /** World x, y, z (metres). 1e4 = 0.1 mm. */
  world: number;
  /** Timestamps (ms) and mediaTime (s, scaled to ms first). */
  timeMs: number;
  score: number;
}

export const DEFAULT_QUANTISATION: Quantisation = { image: 1e4, world: 1e4, timeMs: 100, score: 1000 };

export interface CompactTake {
  step: string;
  phase: CapturePhaseName;
  mirrored: boolean;
  aspect: number;
  frames: number;
  /**
   * Per frame: dt, dMediaMs, hand count, then per hand: handedness (1 = right),
   * score, 21 x (x, y) image, 21 x (x, y, z) world. Times are differences from
   * the previous frame (the first from 0); landmarks are differences from the
   * same hand slot of the previous frame when it had one, else absolute.
   */
  data: number[];
}

export interface CompactCapture {
  format: typeof COMPACT_FORMAT;
  version: number;
  note: string;
  source: string;
  createdAt: string;
  speed: number;
  phases: CapturePhaseName[];
  quant: Quantisation;
  steps: CaptureStep[];
  schedule: CaptureSegment[];
  takes: CompactTake[];
}

const HAND_VALUES = 2 + 21 * 2 + 21 * 3;

function handInts(h: CaptureHand, q: Quantisation): number[] {
  const out = [h.handedness === 'right' ? 1 : 0, Math.round(h.score * q.score)];
  for (const p of h.landmarks) out.push(Math.round(p[0] * q.image), Math.round(p[1] * q.image));
  for (const p of h.worldLandmarks) out.push(Math.round(p[0] * q.world), Math.round(p[1] * q.world), Math.round(p[2] * q.world));
  return out;
}

export function encodeCompact(
  file: CaptureFile,
  opts: { source: string; note: string; phases?: CapturePhaseName[]; quant?: Quantisation },
): CompactCapture {
  const q = opts.quant ?? DEFAULT_QUANTISATION;
  const phases = opts.phases ?? ['hold'];
  const frames = file.frames.filter((f) => phases.includes(f.phase)).sort((a, b) => a.timestamp - b.timestamp);
  const takes: CompactTake[] = [];
  let take: CompactTake | null = null;
  let prevT = 0;
  let prevM = 0;
  let prevHands: number[][] = [];
  for (const f of frames) {
    if (!take || take.step !== f.step || take.phase !== f.phase || take.mirrored !== f.mirrored || take.aspect !== f.aspect) {
      take = { step: f.step, phase: f.phase, mirrored: f.mirrored, aspect: f.aspect, frames: 0, data: [] };
      takes.push(take);
      prevT = 0;
      prevM = 0;
      prevHands = [];
    }
    const t = Math.round(f.timestamp * q.timeMs);
    const m = Math.round(f.mediaTime * 1000 * q.timeMs);
    take.data.push(t - prevT, m - prevM, f.hands.length);
    prevT = t;
    prevM = m;
    const hands = f.hands.map((h) => handInts(h, q));
    hands.forEach((h, i) => {
      const prev = prevHands[i];
      take!.data.push(...(prev ? h.map((v, j) => v - prev[j]!) : h));
    });
    prevHands = hands;
    take.frames++;
  }
  const schedule = file.schedule.filter((s) => phases.includes(s.phase));
  return {
    format: COMPACT_FORMAT,
    version: COMPACT_VERSION,
    note: opts.note,
    source: opts.source,
    createdAt: file.createdAt,
    speed: file.speed,
    phases,
    quant: q,
    steps: file.steps,
    schedule,
    takes,
  };
}

export function isCompactCapture(v: unknown): v is CompactCapture {
  return typeof v === 'object' && v !== null && (v as { format?: unknown }).format === COMPACT_FORMAT;
}

/** Back to a CaptureFile (version 2) holding only the encoded phases. */
export function decodeCompact(c: CompactCapture): CaptureFile {
  if (c.version !== COMPACT_VERSION) throw new Error(`unsupported compact capture version ${c.version}`);
  const q = c.quant;
  const frames: CaptureFrame[] = [];
  for (const take of c.takes) {
    const d = take.data;
    let k = 0;
    let t = 0;
    let m = 0;
    let prevHands: number[][] = [];
    for (let n = 0; n < take.frames; n++) {
      t += d[k++]!;
      m += d[k++]!;
      const count = d[k++]!;
      const hands: number[][] = [];
      for (let i = 0; i < count; i++) {
        const prev = prevHands[i];
        const h = d.slice(k, k + HAND_VALUES).map((v, j) => (prev ? v + prev[j]! : v));
        k += HAND_VALUES;
        hands.push(h);
      }
      prevHands = hands;
      frames.push({
        step: take.step,
        phase: take.phase,
        timestamp: t / q.timeMs,
        mediaTime: m / q.timeMs / 1000,
        mirrored: take.mirrored,
        aspect: take.aspect,
        hands: hands.map((h) => {
          const landmarks: Triple[] = [];
          const worldLandmarks: Triple[] = [];
          for (let j = 0; j < 21; j++) landmarks.push([h[2 + 2 * j]! / q.image, h[3 + 2 * j]! / q.image, 0]);
          for (let j = 0; j < 21; j++) {
            const o = 2 + 42 + 3 * j;
            worldLandmarks.push([h[o]! / q.world, h[o + 1]! / q.world, h[o + 2]! / q.world]);
          }
          return { handedness: h[0] === 1 ? 'right' : 'left', score: h[1]! / q.score, landmarks, worldLandmarks };
        }),
      });
    }
    if (k !== d.length) throw new Error(`compact capture take ${take.step}: ${d.length - k} values left over`);
  }
  return {
    format: 'gesture-synth-capture',
    version: 2,
    createdAt: c.createdAt,
    speed: c.speed,
    steps: c.steps,
    schedule: c.schedule,
    frames,
  };
}

/** A parsed capture file, or a compact fixture decoded back into one. */
export function parseAnyCapture(json: unknown): CaptureFile {
  return parseCaptureFile(isCompactCapture(json) ? decodeCompact(json) : json);
}
