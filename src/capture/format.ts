// The capture file: raw tracking data only (no video, no images, no features),
// tagged with the step and phase it was recorded in.

import type { HandFrame, Handedness, Point3 } from '../tracking/types';
import type { CaptureStep } from './steps';

export const CAPTURE_FORMAT = 'gesture-synth-capture';
/** 2: key-paced capture (steps without readyMs; leadInMs and auto added). 1 is still readable. */
export const CAPTURE_VERSION = 2;
const READABLE_VERSIONS: readonly number[] = [1, 2];

/** 'ready' = the lead-in countdown after the start key, 'hold' = recording. */
export type CapturePhaseName = 'ready' | 'hold';

/** One landmark as [x, y, z]. */
export type Triple = [number, number, number];

export interface CaptureHand {
  handedness: Handedness;
  score: number;
  /** 21 display-space landmarks, see TrackedHand.landmarks. */
  landmarks: Triple[];
  /** 21 world landmarks in metres, see TrackedHand.worldLandmarks. */
  worldLandmarks: Triple[];
}

export interface CaptureFrame {
  step: string;
  phase: CapturePhaseName;
  /** HandFrame.timestamp, ms (performance.now() clock). */
  timestamp: number;
  mediaTime: number;
  mirrored: boolean;
  /** Video width / height used for this frame. */
  aspect: number;
  hands: CaptureHand[];
}

/** When a phase of a kept take ran, on the same clock as CaptureFrame.timestamp. */
export interface CaptureSegment {
  step: string;
  phase: CapturePhaseName;
  startMs: number;
  endMs: number;
}

export interface CaptureFile {
  format: typeof CAPTURE_FORMAT;
  /** CAPTURE_VERSION when written; 1 for older timer-paced files. */
  version: number;
  /** ISO time the capture finished. */
  createdAt: string;
  /** The ?captureSpeed multiplier the durations were scaled by. */
  speed: number;
  /** Lead-in between the start key and recording, ms before the speed multiplier. Absent in version 1. */
  leadInMs?: number;
  /** Recorded with ?captureAuto=1 (start pressed automatically). Absent in version 1. */
  auto?: boolean;
  /** The step table as recorded (durations before the speed multiplier). Steps never recorded have no frames. */
  steps: CaptureStep[];
  /** One ready + one hold entry per step with a kept take; a retaken step keeps only its final take. */
  schedule: CaptureSegment[];
  frames: CaptureFrame[];
}

export function round5(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}

const triple = (p: Point3): Triple => [round5(p.x), round5(p.y), round5(p.z)];
const point = (t: Triple): Point3 => ({ x: t[0], y: t[1], z: t[2] });

export function encodeFrame(frame: HandFrame, aspect: number, step: string, phase: CapturePhaseName): CaptureFrame {
  return {
    step,
    phase,
    timestamp: round5(frame.timestamp),
    mediaTime: round5(frame.mediaTime),
    mirrored: frame.mirrored,
    aspect: round5(aspect),
    hands: frame.hands.map((h) => ({
      handedness: h.handedness,
      score: round5(h.score),
      landmarks: h.landmarks.map(triple),
      worldLandmarks: h.worldLandmarks.map(triple),
    })),
  };
}

export function decodeFrame(f: CaptureFrame): HandFrame {
  return {
    timestamp: f.timestamp,
    mediaTime: f.mediaTime,
    mirrored: f.mirrored,
    hands: f.hands.map((h) => ({
      handedness: h.handedness,
      score: h.score,
      landmarks: h.landmarks.map(point),
      worldLandmarks: h.worldLandmarks.map(point),
    })),
  };
}

/** `capture-YYYYMMDD-HHMMSS.json` in local time. */
export function captureFileName(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const d = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`;
  const t = `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `capture-${d}-${t}.json`;
}

export class CaptureFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaptureFormatError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkPoints(v: unknown, where: string): void {
  if (!Array.isArray(v)) throw new CaptureFormatError(`${where}: not an array`);
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(isNum)) throw new CaptureFormatError(`${where}: bad landmark`);
  }
}

/** Checks the shape of a parsed capture file and returns it typed. Throws CaptureFormatError. */
export function parseCaptureFile(data: unknown): CaptureFile {
  if (!isObj(data)) throw new CaptureFormatError('not a JSON object');
  if (data.format !== CAPTURE_FORMAT) throw new CaptureFormatError(`format is not "${CAPTURE_FORMAT}"`);
  if (typeof data.version !== 'number' || !READABLE_VERSIONS.includes(data.version)) throw new CaptureFormatError(`unsupported version ${String(data.version)}`);
  if (!Array.isArray(data.steps) || !Array.isArray(data.frames) || !Array.isArray(data.schedule)) {
    throw new CaptureFormatError('steps, schedule and frames must be arrays');
  }
  const ids = new Set<string>();
  data.steps.forEach((s: unknown, i) => {
    if (!isObj(s) || typeof s.id !== 'string' || (s.hand !== 'left' && s.hand !== 'right') || typeof s.kind !== 'string') {
      throw new CaptureFormatError(`steps[${i}]: needs id, hand and kind`);
    }
    if (s.fingers !== null && (!Array.isArray(s.fingers) || s.fingers.length !== 5)) {
      throw new CaptureFormatError(`steps[${i}]: fingers must be null or five entries`);
    }
    ids.add(s.id);
  });
  data.schedule.forEach((s: unknown, i) => {
    if (!isObj(s) || typeof s.step !== 'string' || !isNum(s.startMs) || !isNum(s.endMs)) {
      throw new CaptureFormatError(`schedule[${i}]: needs step, startMs and endMs`);
    }
  });
  data.frames.forEach((f: unknown, i) => {
    const where = `frames[${i}]`;
    if (!isObj(f) || typeof f.step !== 'string' || !ids.has(f.step)) throw new CaptureFormatError(`${where}: unknown step`);
    if (f.phase !== 'ready' && f.phase !== 'hold') throw new CaptureFormatError(`${where}: bad phase`);
    if (!isNum(f.timestamp) || !isNum(f.mediaTime) || !isNum(f.aspect) || typeof f.mirrored !== 'boolean') {
      throw new CaptureFormatError(`${where}: needs timestamp, mediaTime, aspect and mirrored`);
    }
    if (!Array.isArray(f.hands)) throw new CaptureFormatError(`${where}: hands must be an array`);
    f.hands.forEach((h: unknown, j) => {
      if (!isObj(h) || (h.handedness !== 'left' && h.handedness !== 'right') || !isNum(h.score)) {
        throw new CaptureFormatError(`${where}.hands[${j}]: needs handedness and score`);
      }
      checkPoints(h.landmarks, `${where}.hands[${j}].landmarks`);
      checkPoints(h.worldLandmarks, `${where}.hands[${j}].worldLandmarks`);
    });
  });
  return data as unknown as CaptureFile;
}
