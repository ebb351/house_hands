import { describe, expect, it } from 'vitest';
import { defaultControls, type MusicControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import { beatsToSeconds, eventOffsetBeats, secondsPerStep, STEPS_PER_BAR } from '../music/time';
import type { MusicEvent, NoteOffEvent, NoteOnEvent, StepResult } from '../music/types';
import { StepScheduler, type SchedulerOptions, type StepScheduled, type StepSource, type VoiceSink } from './scheduler';
import { ChokeGroup, MonoRouter, type MonoAction } from './voiceLogic';

const OPTS: SchedulerOptions = { lookaheadSec: 0.12, minLeadSec: 0.01, resyncAfterSec: 0.4, startDelaySec: 0.05 };
const TICK = 0.025;

interface Delivered {
  kind: MusicEvent['kind'];
  event: MusicEvent;
  t: number;
  /** The clock when it was delivered. */
  now: number;
  durationSec?: number;
}

function harness(base: Partial<MusicControls> = {}, source?: StepSource, opts: SchedulerOptions = OPTS) {
  const clock = { now: 0 };
  const controls: MusicControls = { ...defaultControls(), ...base, layers: { ...defaultControls().layers, ...(base.layers ?? {}) } };
  const log: Delivered[] = [];
  const stops: number[] = [];
  const steps: StepScheduled[] = [];
  const sink: VoiceSink = {
    drum: (e, t, d) => log.push({ kind: 'drum', event: e, t, now: clock.now, durationSec: d }),
    note: (e, t, d) => log.push({ kind: 'note', event: e, t, now: clock.now, durationSec: d }),
    noteOn: (e, t) => log.push({ kind: 'noteOn', event: e, t, now: clock.now }),
    noteOff: (e, t) => log.push({ kind: 'noteOff', event: e, t, now: clock.now }),
    stopAll: (t) => stops.push(t),
  };
  const seq = source ?? new Sequencer({ seed: 1 });
  const sched = new StepScheduler(seq, sink, () => controls, opts, (s) => steps.push(s));
  const runUntil = (end: number, dt = TICK): void => {
    while (clock.now < end - 1e-9) {
      clock.now = Math.min(end, clock.now + dt);
      sched.tick(clock.now);
    }
  };
  return { clock, controls, log, stops, steps, sched, runUntil };
}

/** Voices that got a noteOn and no noteOff yet. */
function heldAfter(log: readonly Delivered[]): Map<number, Delivered> {
  const held = new Map<number, Delivered>();
  for (const d of log) {
    if (d.kind === 'noteOn') held.set((d.event as NoteOnEvent).voice, d);
    if (d.kind === 'noteOff') held.delete((d.event as NoteOffEvent).voice);
  }
  return held;
}

describe('StepScheduler', () => {
  it('schedules every step exactly once, in order, and never in the past', () => {
    const h = harness({ layers: { bass: true, hats: true, clap: true, perc: true, shaker: true }, intensity: 1 });
    h.sched.start(0);
    h.runUntil(5);
    const stepNums = h.steps.map((s) => s.status.step);
    expect(stepNums).toEqual(stepNums.map((_, i) => i));
    // 122 BPM = 8.13 steps per second.
    expect(h.steps.length).toBeGreaterThan(40);
    for (const d of h.log) expect(d.t).toBeGreaterThanOrEqual(d.now + OPTS.minLeadSec - 1e-9);
    // Lookahead: the last scheduled step is within the window, the next one beyond it.
    const last = h.steps[h.steps.length - 1] as StepScheduled;
    expect(last.time).toBeLessThan(5 + OPTS.lookaheadSec);
    expect(h.sched.nextStepTime).toBeGreaterThanOrEqual(5 + OPTS.lookaheadSec);
    expect(h.sched.health.lateTicks).toBe(0);
    expect(h.sched.health.droppedEvents).toBe(0);
  });

  it('places events at step start + their swing / micro-timing offset', () => {
    const h = harness({ swing: 0.6, layers: { bass: true, hats: true, clap: true, perc: true, shaker: true }, intensity: 1 });
    h.sched.start(0);
    h.runUntil(3);
    const stepTime = new Map(h.steps.map((s) => [s.status.step, s.time]));
    const sps = secondsPerStep(h.controls.bpm);
    for (const d of h.log) {
      const start = stepTime.get(d.event.step) as number;
      expect(d.t).toBeCloseTo(start + beatsToSeconds(eventOffsetBeats(d.event), h.controls.bpm), 9);
      expect(d.t).toBeGreaterThanOrEqual(start);
      expect(d.t).toBeLessThan(start + sps);
    }
  });

  it('keeps the grid continuous through a live tempo change', () => {
    const h = harness();
    h.sched.start(0);
    h.runUntil(2);
    h.controls.bpm = 128;
    h.runUntil(4);
    h.controls.bpm = 112;
    h.runUntil(6);
    for (let i = 1; i < h.steps.length; i++) {
      const prev = h.steps[i - 1] as StepScheduled;
      const cur = h.steps[i] as StepScheduled;
      expect(cur.time - prev.time).toBeCloseTo(secondsPerStep(prev.bpm), 9);
    }
    const bpms = new Set(h.steps.map((s) => s.bpm));
    expect([...bpms]).toEqual([122, 128, 112]);
    // Fixed-length notes use the tempo of their own step.
    for (const d of h.log) {
      if (d.kind !== 'note') continue;
      const s = h.steps.find((x) => x.status.step === d.event.step) as StepScheduled;
      expect(d.durationSec).toBeCloseTo(beatsToSeconds((d.event as { duration: number }).duration, s.bpm), 9);
    }
  });

  it('catches up after a late tick: drops past one-shots, no stacked hits, steps stay consecutive', () => {
    const h = harness({ layers: { bass: true, hats: true, clap: true, perc: false, shaker: false } });
    h.sched.start(0);
    h.runUntil(1);
    const before = h.log.length;
    // The timer stalls for 300 ms (less than resyncAfterSec).
    h.clock.now = 1.3;
    h.sched.tick(h.clock.now);
    const after = h.log.slice(before);
    for (const d of after) expect(d.t).toBeGreaterThanOrEqual(1.3 + OPTS.minLeadSec - 1e-9);
    expect(h.sched.health.lateTicks).toBe(1);
    expect(h.sched.health.maxLatenessSec).toBeGreaterThan(0.15);
    expect(h.sched.health.droppedEvents).toBeGreaterThan(0);
    expect(h.sched.health.lateSteps).toBeGreaterThan(0);
    expect(h.sched.health.resyncs).toBe(0);
    // No burst: the surviving kicks are still a beat apart and on the grid.
    const kicks = h.log.filter((d) => d.kind === 'drum' && (d.event as { layer: string }).layer === 'kick').map((d) => d.t);
    const beat = beatsToSeconds(1, 122);
    for (let i = 1; i < kicks.length; i++) {
      const gap = (kicks[i] as number) - (kicks[i - 1] as number);
      expect(gap / beat).toBeCloseTo(Math.round(gap / beat), 6);
      expect(gap).toBeGreaterThanOrEqual(beat - 1e-9);
    }
    const stepNums = h.steps.map((s) => s.status.step);
    expect(stepNums).toEqual(stepNums.map((_, i) => i));
    // Then it carries on normally.
    h.runUntil(3);
    expect(h.sched.health.lateTicks).toBe(1);
  });

  it('moves held-note events of a late step to now instead of dropping them', () => {
    // A fake source: kick every beat, a noteOn at step 5 and its noteOff at step 9.
    const fake: StepSource = {
      advance(step: number): StepResult {
        const events: MusicEvent[] = [];
        const time = step / 4;
        if (step % 4 === 0) events.push({ kind: 'drum', layer: 'kick', step, time, velocity: 1, duration: 0.5, sound: 0, choke: false, fill: false });
        if (step === 5) events.push({ kind: 'noteOn', layer: 'lead', step, time, voice: 1, note: 70, velocity: 0.8, legato: false, glideFrom: null });
        if (step === 9) events.push({ kind: 'noteOff', layer: 'lead', step, time, voice: 1, note: 70, legato: false });
        return { events, status: { step } as StepResult['status'] };
      },
      releaseAll: () => [],
      reset: () => {},
    };
    const h = harness({}, fake, { ...OPTS, resyncAfterSec: 5 });
    h.sched.start(0);
    h.clock.now = 0.02;
    h.sched.tick(h.clock.now);
    // Stall past steps 5..9 (step 9 is at 0.05 + 9 * 0.123 = 1.157 s).
    h.clock.now = 1.25;
    h.sched.tick(h.clock.now);
    const on = h.log.find((d) => d.kind === 'noteOn') as Delivered;
    const off = h.log.find((d) => d.kind === 'noteOff') as Delivered;
    expect(on.t).toBeCloseTo(1.25 + OPTS.minLeadSec, 9);
    expect(off.t).toBeGreaterThanOrEqual(on.t);
    expect(h.log.indexOf(on)).toBeLessThan(h.log.indexOf(off));
  });

  it('moves the grid to now after a very late tick (no skipped steps)', () => {
    const h = harness();
    h.sched.start(0);
    h.runUntil(1);
    const n = h.steps.length;
    h.clock.now = 3;
    h.sched.tick(h.clock.now);
    expect(h.sched.health.resyncs).toBe(1);
    const next = h.steps[n] as StepScheduled;
    expect(next.status.step).toBe(n);
    expect(next.time).toBeCloseTo(3 + OPTS.minLeadSec, 9);
    expect(h.sched.health.droppedEvents).toBe(0);
  });

  it('stop releases every held pad and riff voice and calls stopAll', () => {
    const h = harness({ stabPad: 1, leadOn: true, riffDensity: 0.2 });
    h.sched.start(0);
    h.runUntil(3);
    h.controls.riffDensity = 0.8;
    h.runUntil(4.2);
    expect(heldAfter(h.log).size).toBeGreaterThan(1);
    const stopAt = h.sched.stop(h.clock.now);
    expect(stopAt).toBeCloseTo(4.2 + OPTS.minLeadSec, 9);
    expect(heldAfter(h.log).size).toBe(0);
    expect(h.sched.heldVoices).toEqual([]);
    expect(h.stops).toEqual([stopAt]);
    expect(h.sched.running).toBe(false);
    // Every noteOff is at or after its noteOn.
    const onTime = new Map<number, number>();
    for (const d of h.log) {
      if (d.kind === 'noteOn') onTime.set((d.event as NoteOnEvent).voice, d.t);
      if (d.kind === 'noteOff') expect(d.t).toBeGreaterThanOrEqual(onTime.get((d.event as NoteOffEvent).voice) as number);
    }
    // Restart from step 0.
    const n = h.steps.length;
    h.sched.start(h.clock.now);
    h.sched.tick(h.clock.now + 0.02);
    expect((h.steps[n] as StepScheduled).status.step).toBe(0);
  });

  it('stop never releases a held note before its own (look-ahead) noteOn', () => {
    const h = harness({ stabPad: 1, pose: 1 });
    h.sched.start(0);
    const barLine = OPTS.startDelaySec + STEPS_PER_BAR * secondsPerStep(122);
    h.runUntil(barLine - 0.16); // the bar line is not scheduled yet
    h.controls.pose = 3; // a new pad starts at the bar line ...
    h.clock.now = barLine - 0.07; // ... which this tick schedules ahead of time
    h.sched.tick(h.clock.now);
    const newOns = h.log.filter((d) => d.kind === 'noteOn' && d.t >= barLine - 1e-9);
    expect(newOns.length).toBeGreaterThan(0);
    h.sched.stop(h.clock.now);
    for (const on of newOns) {
      const off = h.log.find((d) => d.kind === 'noteOff' && (d.event as NoteOffEvent).voice === (on.event as NoteOnEvent).voice) as Delivered;
      expect(off).toBeDefined();
      expect(off.t).toBeGreaterThanOrEqual(on.t);
    }
    expect(heldAfter(h.log).size).toBe(0);
  });

  it('delivers riff legato hand-overs in order, and a mono router turns them into glides', () => {
    // Long riff notes (stab <-> pad at the pad end) overlap the next note: legato hand-overs.
    const h = harness({ leadOn: true, stabPad: 1, riffDensity: 0.2 });
    h.sched.start(0);
    h.runUntil(1);
    h.controls.riffDensity = 0.9;
    h.runUntil(3);
    h.controls.leadOn = false;
    h.runUntil(3.5);
    const lead = h.log.filter((d) => (d.kind === 'noteOn' || d.kind === 'noteOff') && (d.event as NoteOnEvent).layer === 'lead');
    // Each legato noteOn is directly preceded by a legato noteOff of the previous note at the same time.
    const legatoOns = lead.filter((d) => d.kind === 'noteOn' && (d.event as NoteOnEvent).legato);
    expect(legatoOns.length).toBeGreaterThanOrEqual(2);
    for (const on of legatoOns) {
      const i = lead.indexOf(on);
      const off = lead[i - 1] as Delivered;
      expect(off.kind).toBe('noteOff');
      expect((off.event as NoteOffEvent).legato).toBe(true);
      expect(off.t).toBe(on.t);
      expect((on.event as NoteOnEvent).glideFrom).toBe((off.event as NoteOffEvent).note);
    }
    const router = new MonoRouter();
    const actions: MonoAction['type'][] = lead.map((d) => (d.kind === 'noteOn' ? router.noteOn(d.event as NoteOnEvent, d.t) : router.noteOff(d.event as NoteOffEvent, d.t)).type).filter((t) => t !== 'none');
    expect(actions[0]).toBe('attack');
    expect(actions[actions.length - 1]).toBe('release');
    const freshOns = lead.filter((d) => d.kind === 'noteOn' && !(d.event as NoteOnEvent).legato);
    expect(actions.filter((a) => a === 'attack')).toHaveLength(freshOns.length);
    expect(actions.filter((a) => a === 'glide').length).toBe(legatoOns.length);
    expect(router.sounding).toBeNull();
  });

  it('passes the closed-hat choke flag so open hats are cut', () => {
    const h = harness({ layers: { bass: false, hats: true, clap: false, perc: false, shaker: false }, intensity: 1 });
    h.sched.start(0);
    h.runUntil(8);
    const group = new ChokeGroup<number>();
    const cut: number[] = [];
    let id = 0;
    for (const d of h.log) {
      if (d.kind !== 'drum') continue;
      const hit = d.event as { layer: string; choke: boolean };
      if (hit.layer === 'hatOpen') group.add(id++, d.t, d.t + (d.durationSec as number) + 0.05);
      if (hit.layer === 'hatClosed') {
        expect(hit.choke).toBe(true);
        cut.push(...group.choke(d.t));
      }
    }
    // At intensity 1 the open hat (on the "and") is followed by a closed hat a 16th later, inside its gate.
    expect(id).toBeGreaterThan(10);
    expect(cut.length).toBeGreaterThan(id / 2);
  });
});
