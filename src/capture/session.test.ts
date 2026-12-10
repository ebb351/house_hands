import { describe, expect, it } from 'vitest';
import { makeHand } from '../features/testing/syntheticHand';
import type { HandFrame } from '../tracking/types';
import { CAPTURE_VERSION, parseCaptureFile } from './format';
import { AUTO_DELAY_MS, CaptureSession, LEAD_IN_MS, MIN_WAIT_MS } from './session';
import type { CaptureStep } from './steps';

const step = (id: string, holdMs = 3000): CaptureStep => ({
  id,
  hand: 'right',
  kind: 'chord',
  instruction: id,
  fingers: [null, true, false, false, false],
  tilt: true,
  holdMs,
});
const STEPS = [step('a'), step('b', 5000), step('c', 1000)];
const T0 = 10_000;
const frame = (t: number): HandFrame => ({ timestamp: t, mediaTime: t / 1000, mirrored: true, hands: [makeHand()] });

/** Opens a session and leaves the intro; returns it with the time of the first review. */
function opened(opts: { speed?: number; auto?: boolean } = {}) {
  const s = new CaptureSession(STEPS, { startMs: T0, ...opts });
  const t = T0 + 1000;
  expect(s.press('start', t)).toBe(true);
  return { s, t };
}

/** Records one complete take of the current review step starting at `t`; returns the time it ended. */
function take(s: CaptureSession, t: number, fps = 30): number {
  expect(s.press('start', t)).toBe(true);
  const index = s.viewAt(t).stepIndex;
  let tf = t;
  while (true) {
    s.advance(tf);
    const v = s.viewAt(tf);
    if (v.stepIndex !== index || (v.status !== 'leadin' && v.status !== 'hold')) return tf;
    s.record(frame(tf), 16 / 9);
    tf += 1000 / fps;
  }
}

describe('CaptureSession: waiting', () => {
  it('waits in the intro and in each review indefinitely', () => {
    const s = new CaptureSession(STEPS, { startMs: T0 });
    s.advance(T0 + 3_600_000);
    expect(s.viewAt(T0 + 3_600_000).status).toBe('intro');
    s.press('start', T0 + 3_600_000);
    s.advance(T0 + 7_200_000);
    expect(s.viewAt(T0 + 7_200_000)).toMatchObject({ status: 'review', stepIndex: 0, step: STEPS[0], hasTake: false });
  });

  it('does not record while waiting', () => {
    const { s, t } = opened();
    expect(s.record(frame(T0 + 10), 1)).toBe(false);
    expect(s.record(frame(t + 5000), 1)).toBe(false);
    expect(s.toFile(new Date(0)).frames).toEqual([]);
  });

  it('ignores a start press right after entering a waiting state (double press)', () => {
    const s = new CaptureSession(STEPS, { startMs: T0 });
    expect(s.press('start', T0 + MIN_WAIT_MS - 1)).toBe(false);
    expect(s.press('start', T0 + MIN_WAIT_MS)).toBe(true);
    expect(s.press('start', T0 + MIN_WAIT_MS + 50)).toBe(false);
    expect(s.viewAt(T0 + MIN_WAIT_MS + 50).status).toBe('review');
  });
});

describe('CaptureSession: a take', () => {
  it('start key -> lead-in -> hold -> next review, with the lead-in and hold durations', () => {
    const { s, t } = opened();
    const t1 = t + 2000;
    s.press('start', t1);
    expect(s.viewAt(t1 + 10)).toMatchObject({ status: 'leadin', stepIndex: 0, phaseElapsedMs: 10, phaseDurationMs: LEAD_IN_MS });
    expect(s.viewAt(t1 + LEAD_IN_MS)).toMatchObject({ status: 'hold', phaseElapsedMs: 0, phaseDurationMs: 3000 });
    s.advance(t1 + LEAD_IN_MS + 2999);
    expect(s.viewAt(t1 + LEAD_IN_MS + 2999).status).toBe('hold');
    s.advance(t1 + LEAD_IN_MS + 3000);
    expect(s.viewAt(t1 + LEAD_IN_MS + 3000)).toMatchObject({ status: 'review', stepIndex: 1, justRecorded: 0, keptCount: 1 });
  });

  it('start, back and forward do nothing during the lead-in or the recording', () => {
    const { s, t } = opened();
    s.press('start', t + 1000);
    for (const dt of [5, 200, LEAD_IN_MS + 10, LEAD_IN_MS + 2000]) {
      for (const key of ['start', 'back', 'forward'] as const) expect(s.press(key, t + 1000 + dt)).toBe(false);
    }
    s.advance(t + 1000 + LEAD_IN_MS + 3000);
    expect(s.viewAt(t + 1000 + LEAD_IN_MS + 3000)).toMatchObject({ status: 'review', stepIndex: 1 });
  });

  it('tags lead-in frames "ready" and recording frames "hold", and keeps a late frame of a completed take', () => {
    const { s, t } = opened();
    const t1 = t + 1000;
    s.press('start', t1);
    expect(s.record(frame(t1 - 1), 1)).toBe(false);
    expect(s.record(frame(t1), 1)).toBe(true);
    expect(s.record(frame(t1 + LEAD_IN_MS - 1), 1)).toBe(true);
    s.advance(t1 + LEAD_IN_MS + 3005); // the take completes before the next frame is processed
    expect(s.record(frame(t1 + LEAD_IN_MS + 2990), 1)).toBe(true);
    expect(s.record(frame(t1 + LEAD_IN_MS + 3000), 1)).toBe(false);
    expect(s.toFile(new Date(0)).frames.map((f) => `${f.step}:${f.phase}`)).toEqual(['a:ready', 'a:ready', 'a:hold']);
  });

  it('finishes after the last step', () => {
    const { s, t } = opened();
    let tt = t;
    for (let i = 0; i < STEPS.length; i++) tt = take(s, tt + 1000);
    expect(s.done).toBe(true);
    expect(s.viewAt(tt).status).toBe('done');
    expect(s.press('start', tt + 1000)).toBe(false);
  });
});

describe('CaptureSession: going back and retaking', () => {
  it('back returns to the previous step; a new take replaces the old one only when it completes', () => {
    const { s, t } = opened();
    let tt = take(s, t + 1000); // a
    tt = take(s, tt + 1000); // b
    expect(s.viewAt(tt)).toMatchObject({ status: 'review', stepIndex: 2, keptCount: 2 });
    expect(s.press('back', tt + 500)).toBe(true);
    expect(s.viewAt(tt + 500)).toMatchObject({ status: 'review', stepIndex: 1, hasTake: true, justRecorded: null });
    const firstB = s.toFile(new Date(0)).schedule.find((x) => x.step === 'b' && x.phase === 'hold')!;

    // Start a retake of b and abandon it with Esc: the old take stays.
    s.press('start', tt + 1000);
    s.record(frame(tt + 1100), 1);
    s.press('escape', tt + 1200);
    expect(s.viewAt(tt + 1200).status).toBe('confirm');
    s.press('start', tt + 2000);
    expect(s.viewAt(tt + 2000)).toMatchObject({ status: 'review', stepIndex: 1, hasTake: true });
    expect(s.toFile(new Date(0)).schedule.find((x) => x.step === 'b' && x.phase === 'hold')).toEqual(firstB);

    // A completed retake replaces it, and the session moves on to c.
    const retakeStart = tt + 3000;
    const end = take(s, retakeStart);
    expect(s.viewAt(end)).toMatchObject({ status: 'review', stepIndex: 2, justRecorded: 1, keptCount: 2 });
    const file = s.toFile(new Date(0));
    const bHold = file.schedule.filter((x) => x.step === 'b' && x.phase === 'hold');
    expect(bHold).toHaveLength(1);
    expect(bHold[0]!.startMs).toBe(retakeStart + LEAD_IN_MS);
    // Only the retake's frames (timestamps are stored rounded to 5 decimals).
    expect(file.frames.filter((f) => f.step === 'b').every((f) => f.timestamp >= retakeStart - 1e-4)).toBe(true);
    expect(file.frames.map((f) => f.timestamp)).toEqual([...file.frames.map((f) => f.timestamp)].sort((x, y) => x - y));
  });

  it('forward skips only over a step that already has a take; back stops at the first step', () => {
    const { s, t } = opened();
    expect(s.press('back', t + 500)).toBe(false);
    expect(s.press('forward', t + 500)).toBe(false);
    const tt = take(s, t + 1000);
    s.press('back', tt + 500);
    expect(s.press('forward', tt + 600)).toBe(true);
    expect(s.viewAt(tt + 600)).toMatchObject({ status: 'review', stepIndex: 1 });
    expect(s.press('forward', tt + 700)).toBe(false);
  });
});

describe('CaptureSession: Esc', () => {
  it('cancels at once when nothing has been recorded yet', () => {
    const s = new CaptureSession(STEPS, { startMs: T0 });
    expect(s.press('escape', T0 + 10)).toBe(true);
    expect(s.cancelled).toBe(true);
    const o = opened();
    o.s.press('start', o.t + 1000);
    o.s.press('escape', o.t + 1500); // during the lead-in of the first step
    expect(o.s.cancelled).toBe(true);
  });

  it('asks first once a step is recorded: Esc again discards, a start key continues', () => {
    const { s, t } = opened();
    const tt = take(s, t + 1000);
    s.press('escape', tt + 100);
    expect(s.viewAt(tt + 100)).toMatchObject({ status: 'confirm', stepIndex: 1, keptCount: 1 });
    expect(s.cancelled).toBe(false);
    s.press('start', tt + 1000);
    expect(s.viewAt(tt + 1000).status).toBe('review');
    s.press('escape', tt + 2000);
    s.press('escape', tt + 2100);
    expect(s.cancelled).toBe(true);
    expect(s.record(frame(tt + 2200), 1)).toBe(false);
  });
});

describe('CaptureSession: auto mode and speed', () => {
  it('auto presses start after AUTO_DELAY_MS in the intro and every review, and runs to the end', () => {
    const s = new CaptureSession(STEPS, { startMs: T0, auto: true });
    s.advance(T0 + AUTO_DELAY_MS - 1);
    expect(s.viewAt(T0 + AUTO_DELAY_MS - 1).status).toBe('intro');
    s.advance(T0 + AUTO_DELAY_MS);
    expect(s.viewAt(T0 + AUTO_DELAY_MS).status).toBe('review');
    s.advance(T0 + 2 * AUTO_DELAY_MS);
    expect(s.viewAt(T0 + 2 * AUTO_DELAY_MS)).toMatchObject({ status: 'leadin', stepIndex: 0, phaseElapsedMs: 0 });
    const perStep = (hold: number) => AUTO_DELAY_MS + LEAD_IN_MS + hold;
    const end = T0 + 2 * AUTO_DELAY_MS + LEAD_IN_MS + 3000 + perStep(5000) + perStep(1000);
    s.advance(end - 1);
    expect(s.done).toBe(false);
    s.advance(end);
    expect(s.done).toBe(true);
    expect(s.toFile(new Date(0)).schedule).toHaveLength(6);
  });

  it('captureSpeed scales the lead-in, the hold and the auto delay', () => {
    const s = new CaptureSession(STEPS, { startMs: T0, speed: 0.1, auto: true });
    s.advance(T0 + 100);
    expect(s.viewAt(T0 + 100)).toMatchObject({ status: 'leadin', phaseDurationMs: LEAD_IN_MS * 0.1 });
    expect(s.viewAt(T0 + 100 + 150)).toMatchObject({ status: 'hold', phaseDurationMs: 300 });
    expect(s.viewAt(T0).totalHoldMs).toBe(300 + 500 + 100);
  });
});

describe('CaptureSession: file', () => {
  it('writes a version-2 file that parses, with one ready + hold entry per kept step', () => {
    const { s, t } = opened({ speed: 0.5 });
    const tt = take(s, t + 1000);
    take(s, tt + 1000);
    const file = parseCaptureFile(JSON.parse(JSON.stringify(s.toFile(new Date('2026-12-09T10:00:00Z')))));
    expect(file).toMatchObject({ version: CAPTURE_VERSION, speed: 0.5, leadInMs: LEAD_IN_MS, auto: false });
    expect(CAPTURE_VERSION).toBe(2);
    expect(file.steps.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(file.schedule.map((x) => `${x.step}:${x.phase}:${x.endMs - x.startMs}`)).toEqual([
      `a:ready:${LEAD_IN_MS / 2}`,
      'a:hold:1500',
      `b:ready:${LEAD_IN_MS / 2}`,
      'b:hold:2500',
    ]);
    expect(file.frames.length).toBeGreaterThan(100);
    expect(file.frames.some((f) => f.step === 'c')).toBe(false);
  });
});
