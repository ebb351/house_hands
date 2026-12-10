// Presence behaviour (OVERVIEW section 5): per-hand decay to kick only.
// A small simulation stands in for the engine: the transport advances with
// the clock, the "scheduler" generates steps one step ahead of the sounding
// position and reads the controls (with due bar patches) for each step.

import { describe, expect, it } from 'vitest';
import type { FeatureFrame } from '../features/types';
import { DEFAULT_MUSIC_CONFIG } from '../music/config';
import type { MusicControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import { DEFAULT_MAPPING_CONFIG as CFG } from './config';
import { Mapper } from './mapper';
import { FakeEngine } from './testing/harness';
import { makeFeatures, type HandSpec } from './testing/features';
import type { MapperOutput } from './types';

const BPM = 120;
const STEP_MS = 60000 / BPM / 4; // 125 ms

function sim(opts: { running?: boolean } = {}) {
  const mapper = new Mapper();
  const engine = new FakeEngine();
  let running = opts.running ?? true;
  engine.nextStep = running ? 0 : null;
  engine.controls = { ...engine.controls, bpm: BPM };
  let ms = 0;
  let startMs = 0;
  let generated = 0;
  const atStep: MusicControls[] = [];
  let last: MapperOutput | null = null;
  const position = () => (ms - startMs) / STEP_MS;
  const tick = (frame: FeatureFrame | null, dt = 16, override = false): MapperOutput => {
    ms += dt;
    if (running) {
      while (generated < position() + 1) {
        atStep[generated] = structuredClone(engine.controlsForStep(generated));
        generated++;
      }
    }
    const transport = running ? { bpm: BPM, position: position(), scheduledStep: generated } : null;
    last = mapper.update({ frame, nowMs: ms, transport, override, controls: engine.controls });
    engine.apply(last);
    return last;
  };
  const frame = (left: HandSpec | null, right: HandSpec | null = null) => makeFeatures({ t: ms + 16, left, right });
  /** Tick every 16 ms with a frame from `make` until the sounding position reaches `pos` (or the time `untilMs`). */
  const runTo = (pos: number, make: () => FeatureFrame | null) => {
    while (position() < pos) tick(make());
  };
  const runFor = (durMs: number, make: () => FeatureFrame | null) => {
    const end = ms + durMs;
    while (ms < end) tick(make());
  };
  return {
    mapper,
    engine,
    tick,
    frame,
    runTo,
    runFor,
    atStep,
    position,
    now: () => ms,
    last: () => last as MapperOutput,
    stop() {
      running = false;
      engine.stop();
    },
    start() {
      running = true;
      startMs = ms;
      generated = 0;
      engine.nextStep = 0;
    },
  };
}

const ALL_ON = { bass: true, hats: true, clap: true, perc: true, shaker: true };
const ALL_OFF = { bass: false, hats: false, clap: false, perc: false, shaker: false };

describe('left hand decay (transport running)', () => {
  it('finishes the bar, closes the filter, strips to kick exactly on the bar line, then rests', () => {
    const s = sim();
    const groove = () => s.frame({ fingers: 'TIMRP', y: 0.3, x: 0.4, roll: 30 });
    s.runTo(4.5, groove);
    expect(s.engine.controls.layers).toEqual(ALL_ON);
    const gf0 = s.engine.controls.grooveFilter;
    expect(gf0).toBeGreaterThan(0.3);

    const out = s.tick(s.frame(null));
    expect(out.hands.left.state).toBe('decaying');
    expect(out.hands.left.owned).toBe(true);
    expect(out.queue).toEqual([{ key: 'left', bar: 1, patch: expect.objectContaining({ layers: ALL_OFF, intensity: 0.5 }) }]);

    const filter: number[] = [];
    while (s.position() < 16) {
      s.tick(s.frame(null));
      filter.push(s.engine.controls.grooveFilter);
    }
    // Groove plays to the end of bar 0, kick only (and rest intensity / variant / open filter) from step 16.
    for (let st = 5; st < 16; st++) expect(s.atStep[st]!.layers, `step ${st}`).toEqual(ALL_ON);
    expect(s.atStep[16]!.layers).toEqual(ALL_OFF);
    expect(s.atStep[16]).toMatchObject({ intensity: 0.5, variant: 0, grooveFilter: 0 });
    // The filter swept down from the hand's value towards the floor before reopening at the bar line.
    const floor = CFG.decay.left.sweep.grooveFilter!;
    const sweep = filter.slice(0, filter.indexOf(0));
    expect(sweep.length).toBeGreaterThan(20);
    for (let i = 1; i < sweep.length; i++) expect(sweep[i]!).toBeLessThanOrEqual(sweep[i - 1]! + 1e-12);
    expect(Math.min(...sweep)).toBeCloseTo(floor, 1);
    expect(s.last().hands.left.state).toBe('absent');
    expect(s.engine.controls.grooveFilter).toBe(0);
    // Absent: nothing more is written.
    const n = s.engine.writes.length;
    s.runFor(500, () => s.frame(null));
    expect(s.engine.writes.length).toBe(n);
    expect(s.last().owned.size).toBe(0);
  });

  it('fewer than minSteps steps left in the bar: the decay runs through the next bar too', () => {
    const s = sim();
    const groove = () => s.frame({ fingers: 'TIMRP' });
    // Scheduler at step 13 (3 steps before the line): too close, so bar 2.
    s.runTo(11.8, groove);
    const out = s.tick(s.frame(null));
    expect(out.queue[0]?.bar).toBe(2);
    s.runTo(33, () => s.frame(null));
    expect(s.atStep[16]!.layers).toEqual(ALL_ON);
    expect(s.atStep[31]!.layers).toEqual(ALL_ON);
    expect(s.atStep[32]!.layers).toEqual(ALL_OFF);
  });

  it('a hand that returns during the decay cancels it and takes over at once (the drop)', () => {
    const s = sim();
    s.runTo(3, () => s.frame({ fingers: 'TIM', roll: 30 }));
    s.tick(s.frame(null));
    s.runTo(10, () => s.frame(null));
    expect(s.engine.controls.grooveFilter).toBeLessThan(0.3);
    const out = s.tick(s.frame({ fingers: 'TI', roll: 4 }));
    expect(out.cancel).toEqual(['left']);
    expect(out.hands.left.state).toBe('active');
    expect(s.engine.queue.pending).toHaveLength(0);
    expect(s.engine.controls.grooveFilter).toBe(0);
    expect(s.engine.controls.layers).toMatchObject({ bass: true, hats: true, clap: false });
    s.runTo(18, () => s.frame({ fingers: 'TI' }));
    expect(s.atStep[16]!.layers).toMatchObject({ bass: true, hats: true });
  });
});

describe('right hand decay (transport running)', () => {
  it('lead stops at once, the last chord plays to the bar line with the filter closing and the send opening, then rest', () => {
    const s = sim();
    const play = () => s.frame(null, { fingers: 'TIM', x: 0.9, depth: 0.12, y: 0.4 });
    s.runTo(2.5, play);
    expect(s.engine.controls).toMatchObject({ pose: 3, leadOn: true });
    const cut0 = s.engine.controls.chordCutoff;

    const out = s.tick(s.frame(null, null));
    expect(out.patch).toMatchObject({ leadOn: false });
    expect(out.queue).toEqual([{ key: 'right', bar: 1, patch: { pose: 0 } }]);
    expect(s.engine.controls.pose).toBe(3);

    const cut: number[] = [];
    const send: number[] = [];
    while (s.position() < 16) {
      s.tick(s.frame(null, null));
      cut.push(s.engine.controls.chordCutoff);
      send.push(s.engine.controls.send);
    }
    expect(s.atStep[15]!.pose).toBe(3);
    expect(s.atStep[16]!.pose).toBe(0);
    for (let i = 1; i < cut.length; i++) {
      expect(cut[i]!).toBeLessThanOrEqual(cut[i - 1]! + 1e-12);
      expect(send[i]!).toBeGreaterThanOrEqual(send[i - 1]! - 1e-12);
    }
    expect(cut[0]!).toBeLessThanOrEqual(cut0);
    expect(cut.at(-1)!).toBeCloseTo(CFG.decay.right.sweep.chordCutoff!, 1);
    expect(send.at(-1)!).toBeCloseTo(CFG.decay.right.sweep.send!, 1);
    // Tail: the ring-out holds for tailSteps, then the rest values return.
    expect(s.last().hands.right.state).toBe('decaying');
    s.runTo(16 + CFG.decay.right.tailSteps - 0.5, () => s.frame(null, null));
    expect(s.last().hands.right.state).toBe('decaying');
    s.runTo(16 + CFG.decay.right.tailSteps + 0.1, () => s.frame(null, null));
    expect(s.last().hands.right.state).toBe('absent');
    expect(s.engine.controls).toMatchObject(CFG.rest.right);
  });
});

describe('right hand returning after its decay', () => {
  it('the chords come back through a swell from the step the pose reappears, then play from the bar line', () => {
    const s = sim();
    const play = () => s.frame(null, { fingers: 'IM', x: 0.9, y: 0.4 });
    s.runTo(2.5, play);
    s.runTo(26, () => s.frame(null, null));
    s.runTo(40, play);
    const seq = new Sequencer();
    const steps = s.atStep.slice(0, 40).map((c, i) => seq.advance(i, c));
    expect(steps[16]!.status.chord).toBeNull();
    const back = s.atStep.findIndex((c, i) => i >= 16 && c.pose !== 0);
    expect(back).toBeGreaterThan(24);
    expect(back).toBeLessThanOrEqual(32 - DEFAULT_MUSIC_CONFIG.chords.swellMinSteps);
    const swell = steps[back]!.events.filter((e) => e.kind === 'noteOn' && e.layer === 'chords');
    expect(swell.length).toBeGreaterThan(0);
    expect(swell.every((e) => e.kind === 'noteOn' && e.swell && e.entryBeats !== undefined)).toBe(true);
    expect(steps[32]!.status.chord?.pose).toBe(3);
  });
});

describe('decay with the transport stopped (time based)', () => {
  it('left: over one bar of the current tempo, then kick only and rest', () => {
    const s = sim({ running: false });
    s.runFor(200, () => s.frame({ fingers: 'TIMRP', roll: -30 }));
    const t0 = s.now();
    const out = s.tick(s.frame(null));
    expect(out.queue).toEqual([]);
    expect(out.hands.left.decay?.mode).toBe('time');
    s.runFor(16 * STEP_MS * 0.5, () => s.frame(null));
    expect(s.last().hands.left.state).toBe('decaying');
    expect(s.engine.controls.layers).toEqual(ALL_ON);
    expect(s.last().hands.left.decay!.progress).toBeGreaterThan(0.4);
    while (s.now() < t0 + 16 * STEP_MS + 20) s.tick(s.frame(null));
    expect(s.last().hands.left.state).toBe('absent');
    expect(s.engine.controls.layers).toEqual(ALL_OFF);
    expect(s.engine.controls.grooveFilter).toBe(0);
  });

  it('transport stopping mid-decay re-plans it in time; starting mid-decay re-plans it on the bar grid', () => {
    const s = sim();
    s.runTo(3, () => s.frame({ fingers: 'TIMRP' }));
    s.tick(s.frame(null));
    s.runTo(6, () => s.frame(null));
    s.stop();
    // The engine applies queued patches on stop; the mapper continues the decay by the clock.
    const out = s.tick(s.frame(null));
    expect(out.hands.left.decay?.mode).toBe('time');
    s.runFor(800, () => s.frame(null));
    s.start();
    const out2 = s.tick(s.frame(null));
    expect(out2.hands.left.decay?.mode).toBe('bar');
    expect(out2.queue[0]?.key).toBe('left');
    s.runTo(40, () => s.frame(null));
    expect(s.last().hands.left.state).toBe('absent');
  });
});

describe('stalled tracking', () => {
  it('no new feature frame for staleMs counts as the hands leaving', () => {
    const s = sim();
    const f = s.frame({ fingers: 'TI' }, { fingers: 'I' });
    s.tick(f);
    // The same (old) frame keeps coming back on animation frames.
    let out = s.tick(f, CFG.presence.staleMs - 40);
    expect(out.hands.left.state).toBe('active');
    out = s.tick(f, 60);
    expect(out.hands.left.state).toBe('decaying');
    expect(out.hands.right.state).toBe('decaying');
    // Tracking resumes: both hands back at once.
    out = s.tick(s.frame({ fingers: 'TI' }, { fingers: 'I' }));
    expect(out.hands.left.state).toBe('active');
    expect(out.cancel.sort()).toEqual(['left', 'right']);
  });
});
