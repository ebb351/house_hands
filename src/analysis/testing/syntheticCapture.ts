// Test helper: a synthetic guided capture, recorded through the real
// key-paced CaptureSession, with the synthetic hand doing what each step asks.

import type { CaptureFile, CapturePhaseName } from '../../capture/format';
import { CaptureSession, MIN_WAIT_MS } from '../../capture/session';
import { CAPTURE_STEPS, type CaptureStep } from '../../capture/steps';
import { makeHand, seededRng, type HandPose } from '../../features/testing/syntheticHand';
import type { HandFrame, TrackedHand } from '../../tracking/types';

export interface SyntheticCaptureOptions {
  steps?: readonly CaptureStep[];
  speed?: number;
  fps?: number;
  seed?: number;
  /** Time spent reading each step before pressing start (no frames are produced while waiting). */
  reviewMs?: number;
  /** Return true to drop the hand from this frame (simulated detection dropout). `tMs` is ms into the phase. */
  drop?: (stepId: string, phase: CapturePhaseName, tMs: number) => boolean;
  /**
   * Steps recorded twice: the first take uses this (wrong) pose, then the owner
   * presses Backspace and records the step again correctly.
   */
  retakes?: Readonly<Record<string, HandPose>>;
  /** Stop after this many steps have been recorded (a capture saved with fewer steps). */
  stopAfter?: number;
}

export const SYNTHETIC_ASPECT = 16 / 9;
/** Flick-like out-and-back movement: amplitude (display units) and duration. */
const FLICK_AMP = 0.2;
const FLICK_MS = 250;
/** Hold-relative times of the four quick movements in a motion step. */
export const SYNTHETIC_FLICK_TIMES_MS = [500, 1500, 2500, 3500];

/** A small default subset: two chords, a pinch and its negative, a layer pose, a flick step and its negative. */
export const SYNTHETIC_STEP_IDS = ['chord-IM', 'chord-R', 'pinch-curled', 'pinch-near-miss', 'layer-T', 'motion-fill', 'motion-none'];

const bit = (b: boolean | null | undefined) => (b ? 0 : 1);

function poseFor(step: CaptureStep): HandPose {
  const f = step.fingers;
  if (step.kind === 'pinch') {
    const others = f ? [bit(f[2]), bit(f[3]), bit(f[4])] : [1, 1, 1];
    // Index half curled, as in a real pinch (the pinch gate needs about 65-130 degrees of index curl).
    return { curl: [0.45, others[0]!, others[1]!, others[2]!], thumbFold: 0.2, pinch: step.pinch ? 1 : 0.55 };
  }
  if (!f) return { curl: [0.2, 0.2, 0.2, 0.2], thumbFold: 0.3 };
  return { curl: [bit(f[1]), bit(f[2]), bit(f[3]), bit(f[4])], thumbFold: f[0] === null ? 0.6 : bit(f[0]) };
}

/** Out-and-back offset at `tMs` into a motion hold: (1 - cos) bumps at SYNTHETIC_FLICK_TIMES_MS. */
function flickOffset(tMs: number): number {
  for (const start of SYNTHETIC_FLICK_TIMES_MS) {
    const u = (tMs - start) / FLICK_MS;
    if (u >= 0 && u <= 1) return (FLICK_AMP * (1 - Math.cos(2 * Math.PI * u))) / 2;
  }
  return 0;
}

function handFor(step: CaptureStep, pose: HandPose, phase: CapturePhaseName, tPhase: number, rng: () => number): TrackedHand {
  const s = tPhase / 1000;
  const hold = phase === 'hold';
  let dx = 0;
  let dy = 0;
  if (step.kind === 'motion' && hold && (step.flicks ?? 0) > 0) dx = flickOffset(tPhase);
  else if (step.kind === 'motion' && hold) {
    dx = 0.08 * Math.sin(2 * Math.PI * 0.4 * s);
    dy = 0.05 * Math.sin(2 * Math.PI * 0.3 * s);
  } else if (step.id === 'pinch-moving' && hold) dy = 0.1 * Math.sin(2 * Math.PI * 0.5 * s);
  const tilt = step.tilt && hold;
  // Screen position and roll as the owner sees them in the mirrored view.
  const screenX = (step.hand === 'right' ? 0.65 : 0.35) + dx;
  const screenRoll = tilt ? 15 * Math.sin(2 * Math.PI * 0.5 * s) : 0;
  return makeHand(pose, {
    handedness: step.hand,
    mirrored: true,
    centerX: 1 - screenX,
    centerY: 0.55 + dy,
    rollDeg: -screenRoll,
    pitchDeg: tilt ? 10 * Math.sin(2 * Math.PI * 0.3 * s) : 0,
    yawDeg: tilt ? 15 * Math.sin(2 * Math.PI * 0.4 * s) : 0,
    distanceM: 0.45,
    noise: { image: 0.0008, world: 0.0008, rng },
  });
}

export function syntheticCapture(opts: SyntheticCaptureOptions = {}): CaptureFile {
  const steps = opts.steps ?? CAPTURE_STEPS.filter((s) => SYNTHETIC_STEP_IDS.includes(s.id));
  const dt = 1000 / (opts.fps ?? 30);
  const reviewMs = Math.max(MIN_WAIT_MS, opts.reviewMs ?? 800);
  const rng = seededRng(opts.seed ?? 7);
  let t = 5000;
  const session = new CaptureSession(steps, { startMs: t, speed: opts.speed ?? 1 });
  t += reviewMs;
  session.press('start', t); // leave the intro

  /** Presses start and feeds frames until the take ends; returns the time after it. */
  const recordTake = (step: CaptureStep, pose: HandPose): void => {
    t += reviewMs;
    if (!session.press('start', t)) throw new Error(`start not accepted for ${step.id}`);
    const index = session.viewAt(t).stepIndex;
    for (;; t += dt) {
      session.advance(t);
      const v = session.viewAt(t);
      if (v.stepIndex !== index || (v.status !== 'leadin' && v.status !== 'hold')) return;
      const phase: CapturePhaseName = v.status === 'leadin' ? 'ready' : 'hold';
      const dropped = opts.drop?.(step.id, phase, v.phaseElapsedMs) ?? false;
      const hands = dropped ? [] : [handFor(step, pose, phase, v.phaseElapsedMs, rng)];
      const frame: HandFrame = { timestamp: t, mediaTime: (t - 5000) / 1000, mirrored: true, hands };
      session.record(frame, SYNTHETIC_ASPECT);
    }
  };

  const limit = Math.min(opts.stopAfter ?? steps.length, steps.length);
  for (let i = 0; i < limit; i++) {
    const step = steps[i]!;
    const wrong = opts.retakes?.[step.id];
    if (wrong) {
      recordTake(step, wrong);
      t += reviewMs;
      if (!session.press('back', t)) throw new Error(`could not go back to ${step.id}`);
    }
    recordTake(step, poseFor(step));
  }
  return session.toFile(new Date('2026-12-09T12:00:00Z'));
}
