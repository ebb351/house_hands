// Guided capture state machine, key paced. Pure: driven by key presses and
// by `advance(t)`, both with times on the HandFrame.timestamp clock
// (performance.now()), so a test can drive it without a browser.
//
// intro --start--> review(0) --start--> take(0): lead-in, then hold --> review(1) ... --> done
// Waiting states (intro, review, confirm) never time out, except in auto mode.

import type { HandFrame } from '../tracking/types';
import {
  CAPTURE_FORMAT,
  CAPTURE_VERSION,
  encodeFrame,
  type CaptureFile,
  type CaptureFrame,
  type CaptureSegment,
} from './format';
import type { CaptureStep } from './steps';

/** Countdown between the start key and recording (before the speed multiplier). */
export const LEAD_IN_MS = 1500;
/** Auto mode: time in a waiting state before start is pressed for the owner (before the speed multiplier). */
export const AUTO_DELAY_MS = 500;
/** Start presses this soon after entering a waiting state are ignored, so a double press cannot skip reading. */
export const MIN_WAIT_MS = 300;

export type CaptureKey = 'start' | 'back' | 'forward' | 'escape';

export type CaptureStatus = 'intro' | 'review' | 'leadin' | 'hold' | 'confirm' | 'done' | 'cancelled';

interface Take {
  stepIndex: number;
  leadStartMs: number;
  holdStartMs: number;
  holdEndMs: number;
  frames: CaptureFrame[];
}

type State =
  | { kind: 'intro'; sinceMs: number }
  | { kind: 'review'; step: number; sinceMs: number; justRecorded: number | null }
  | { kind: 'take'; take: Take }
  | { kind: 'confirm'; step: number; sinceMs: number }
  | { kind: 'done' }
  | { kind: 'cancelled' };

export interface CaptureView {
  status: CaptureStatus;
  /** -1 outside the steps (intro, done, cancelled). */
  stepIndex: number;
  stepCount: number;
  step: CaptureStep | null;
  /** Time into and length of the lead-in or hold; 0 in waiting states. */
  phaseElapsedMs: number;
  phaseDurationMs: number;
  /** In a review right after a take completed: the index of the step just recorded. */
  justRecorded: number | null;
  /** The current step already has a kept take. */
  hasTake: boolean;
  /** Steps with a kept take. */
  keptCount: number;
  /** Sum of all hold durations, ms (after the speed multiplier). */
  totalHoldMs: number;
  auto: boolean;
}

export interface SessionOptions {
  /** Time the session opens (intro shown), on the HandFrame.timestamp clock. */
  startMs: number;
  /** Multiplies the lead-in, hold and auto delay. */
  speed?: number;
  /** Press start automatically after AUTO_DELAY_MS in the intro and each review. */
  auto?: boolean;
  leadInMs?: number;
}

const validSpeed = (k: number | undefined) => (k !== undefined && k > 0 && Number.isFinite(k) ? k : 1);

export class CaptureSession {
  readonly steps: readonly CaptureStep[];
  readonly speed: number;
  readonly auto: boolean;
  readonly leadInMs: number;
  private state: State;
  /** Kept take per step; a new take replaces the old one only when it completes. */
  private readonly kept = new Map<number, Take>();
  /** Last completed take, so a frame processed just after completion still lands in it. */
  private lastCompleted: Take | null = null;

  constructor(steps: readonly CaptureStep[], opts: SessionOptions) {
    this.steps = steps;
    this.speed = validSpeed(opts.speed);
    this.auto = !!opts.auto;
    this.leadInMs = opts.leadInMs ?? LEAD_IN_MS;
    this.state = { kind: 'intro', sinceMs: opts.startMs };
  }

  get cancelled(): boolean {
    return this.state.kind === 'cancelled';
  }

  get done(): boolean {
    return this.state.kind === 'done';
  }

  get keptCount(): number {
    return this.kept.size;
  }

  holdMs(step: CaptureStep): number {
    return Math.max(1, Math.round(step.holdMs * this.speed));
  }

  private get leadMs(): number {
    return Math.max(1, Math.round(this.leadInMs * this.speed));
  }

  private get autoDelayMs(): number {
    return Math.round(AUTO_DELAY_MS * this.speed);
  }

  /** Applies time-driven transitions up to `tMs`: take completion, and auto starts. */
  advance(tMs: number): void {
    for (;;) {
      const s = this.state;
      if (s.kind === 'take' && tMs >= s.take.holdEndMs) {
        this.complete(s.take);
      } else if (this.auto && (s.kind === 'intro' || s.kind === 'review') && tMs >= s.sinceMs + this.autoDelayMs) {
        this.start(s.sinceMs + this.autoDelayMs);
      } else {
        return;
      }
    }
  }

  /** Handles a key. Returns whether it changed anything. */
  press(key: CaptureKey, tMs: number): boolean {
    this.advance(tMs);
    const s = this.state;
    const waited = (since: number) => tMs - since >= MIN_WAIT_MS;
    switch (s.kind) {
      case 'intro':
        if (key === 'escape') return this.set({ kind: 'cancelled' });
        if (key === 'start' && waited(s.sinceMs)) return this.start(tMs);
        return false;
      case 'review':
        if (key === 'escape') return this.escape(s.step, tMs);
        if (key === 'start' && waited(s.sinceMs)) return this.start(tMs);
        if (key === 'back' && s.step > 0) return this.review(s.step - 1, tMs, null);
        if (key === 'forward' && this.kept.has(s.step)) {
          return s.step + 1 < this.steps.length ? this.review(s.step + 1, tMs, null) : this.set({ kind: 'done' });
        }
        return false;
      case 'take':
        // The take in progress is dropped; any earlier take of the step stays.
        if (key === 'escape') return this.escape(s.take.stepIndex, tMs);
        return false;
      case 'confirm':
        if (key === 'escape') return this.set({ kind: 'cancelled' });
        if (key === 'start' && waited(s.sinceMs)) return this.review(s.step, tMs, null);
        return false;
      case 'done':
      case 'cancelled':
        return false;
    }
  }

  /** Records the frame if it falls in the lead-in or hold of the current (or just completed) take. */
  record(frame: HandFrame, aspect: number): boolean {
    this.advance(frame.timestamp);
    const t = frame.timestamp;
    const take = this.state.kind === 'take' ? this.state.take : this.lastCompleted;
    if (!take || t < take.leadStartMs || t >= take.holdEndMs || this.state.kind === 'cancelled') return false;
    const step = this.steps[take.stepIndex]!;
    take.frames.push(encodeFrame(frame, aspect, step.id, t < take.holdStartMs ? 'ready' : 'hold'));
    return true;
  }

  viewAt(tMs: number): CaptureView {
    const s = this.state;
    const base = {
      stepCount: this.steps.length,
      keptCount: this.kept.size,
      totalHoldMs: this.steps.reduce((sum, st) => sum + this.holdMs(st), 0),
      auto: this.auto,
      phaseElapsedMs: 0,
      phaseDurationMs: 0,
      justRecorded: null,
    };
    const at = (stepIndex: number) => ({
      stepIndex,
      step: this.steps[stepIndex] ?? null,
      hasTake: this.kept.has(stepIndex),
    });
    switch (s.kind) {
      case 'intro':
        return { ...base, status: 'intro', stepIndex: -1, step: null, hasTake: false };
      case 'review':
        return { ...base, ...at(s.step), status: 'review', justRecorded: s.justRecorded };
      case 'confirm':
        return { ...base, ...at(s.step), status: 'confirm' };
      case 'take': {
        const k = s.take;
        const lead = tMs < k.holdStartMs;
        return {
          ...base,
          ...at(k.stepIndex),
          status: lead ? 'leadin' : 'hold',
          phaseElapsedMs: Math.max(0, tMs - (lead ? k.leadStartMs : k.holdStartMs)),
          phaseDurationMs: lead ? k.holdStartMs - k.leadStartMs : k.holdEndMs - k.holdStartMs,
        };
      }
      case 'done':
      case 'cancelled':
        return { ...base, status: s.kind, stepIndex: -1, step: null, hasTake: false };
    }
  }

  /** The kept takes as a capture file: frames in time order, schedule in step order. */
  toFile(createdAt: Date): CaptureFile {
    const takes = [...this.kept.values()].sort((a, b) => a.stepIndex - b.stepIndex);
    const schedule: CaptureSegment[] = takes.flatMap((k) => {
      const step = this.steps[k.stepIndex]!.id;
      return [
        { step, phase: 'ready' as const, startMs: k.leadStartMs, endMs: k.holdStartMs },
        { step, phase: 'hold' as const, startMs: k.holdStartMs, endMs: k.holdEndMs },
      ];
    });
    return {
      format: CAPTURE_FORMAT,
      version: CAPTURE_VERSION,
      createdAt: createdAt.toISOString(),
      speed: this.speed,
      leadInMs: this.leadInMs,
      auto: this.auto,
      steps: this.steps.map((s) => ({ ...s, fingers: s.fingers ? [...s.fingers] : null })),
      schedule,
      frames: takes.flatMap((k) => k.frames).sort((a, b) => a.timestamp - b.timestamp),
    };
  }

  private set(state: State): true {
    this.state = state;
    return true;
  }

  private review(step: number, tMs: number, justRecorded: number | null): true {
    return this.set({ kind: 'review', step, sinceMs: tMs, justRecorded });
  }

  /** Starts a take of the current review step (from the intro: goes to the first step's review). */
  private start(tMs: number): true {
    const s = this.state;
    if (s.kind === 'intro') return this.review(0, tMs, null);
    if (s.kind !== 'review') throw new Error(`start in ${s.kind}`);
    const holdStartMs = tMs + this.leadMs;
    const take: Take = {
      stepIndex: s.step,
      leadStartMs: tMs,
      holdStartMs,
      holdEndMs: holdStartMs + this.holdMs(this.steps[s.step]!),
      frames: [],
    };
    this.lastCompleted = null;
    return this.set({ kind: 'take', take });
  }

  private complete(take: Take): void {
    this.kept.set(take.stepIndex, take);
    this.lastCompleted = take;
    const next = take.stepIndex + 1;
    if (next < this.steps.length) this.review(next, take.holdEndMs, take.stepIndex);
    else this.set({ kind: 'done' });
  }

  /** With work at stake, Esc asks first; otherwise it cancels at once. */
  private escape(step: number, tMs: number): true {
    this.lastCompleted = null;
    if (this.kept.size === 0) return this.set({ kind: 'cancelled' });
    return this.set({ kind: 'confirm', step, sinceMs: tMs });
  }
}
