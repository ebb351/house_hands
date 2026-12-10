// Integration: the owner's guided capture replayed through the real
// FeatureExtractor -> Mapper -> Sequencer, on a virtual transport. Holds are
// separated by gaps (each starts from a fresh extractor); a gap is shortened
// to at most GAP_MS of virtual time, ticked like animation frames, so the
// presence decays run between holds as they would live.

import { describe, expect, it } from 'vitest';
import { parseAnyCapture } from '../analysis/compactCapture';
import { replayCapture, type ReplayRow } from '../analysis/replay';
import { readGzipJson } from '../analysis/testing/readGzipJson';
import { stepMask } from '../analysis/calibrate';
import type { FeatureFrame } from '../features/types';
import type { MusicControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import { InKeyChecker } from '../music/testing/inKey';
import { Mapper } from './mapper';
import { FakeEngine } from './testing/harness';

const capture = parseAnyCapture(readGzipJson(new URL('../features/__fixtures__/ownerCapture.json.gz', import.meta.url)));
const rows = replayCapture(capture);

const BPM = 122;
const STEP_MS = 60000 / BPM / 4;
const GAP_MS = 3000;
const TICK_MS = 16;

interface Sample {
  row: ReplayRow;
  controls: MusicControls;
}

function run(): { samples: Sample[]; checker: InKeyChecker; engine: FakeEngine; steps: number } {
  const mapper = new Mapper();
  const engine = new FakeEngine();
  engine.nextStep = 0;
  engine.controls = { ...engine.controls, bpm: BPM, key: 5, mood: 1, colour: 2 };
  const seq = new Sequencer({ seed: 7 });
  const checker = new InKeyChecker();
  let generated = 0;
  let vt = 0;
  let lastT: number | null = null;
  let lastFrame: FeatureFrame | null = null;
  const samples: Sample[] = [];

  const tick = (frame: FeatureFrame | null) => {
    const position = vt / STEP_MS;
    while (generated < position + 1) {
      const { events, status } = seq.advance(generated, engine.controlsForStep(generated));
      checker.check(events, status);
      generated++;
    }
    const out = mapper.update({ frame, nowMs: vt, transport: { bpm: BPM, position, scheduledStep: generated }, override: false, controls: engine.controls });
    engine.apply(out);
    if (out.fill) seq.triggerFill();
  };

  for (const row of rows) {
    const dt = lastT === null ? 0 : row.t - lastT;
    if (dt > 100) {
      // Gap between holds: no frames; animation-frame ticks with the last (now stale) frame.
      const end = vt + Math.min(dt, GAP_MS);
      while (vt + TICK_MS < end) {
        vt += TICK_MS;
        tick(lastFrame);
      }
      vt = end;
    } else vt += dt;
    lastT = row.t;
    // The mapper sees the frame on the clock the frame was stamped with, shifted onto the virtual timeline.
    const frame: FeatureFrame = { ...row.frame, timestamp: vt, flicks: row.frame.flicks.map((f) => ({ ...f, timestamp: vt })) };
    lastFrame = frame;
    tick(frame);
    samples.push({ row, controls: structuredClone(engine.controls) });
  }
  return { samples, checker, engine, steps: generated };
}

const result = run();
const of = (id: string) => result.samples.filter((s) => s.row.step.id === id);
/** Frames after the hand has settled (first 200 ms of a hold: appearing, pose debounce). */
const settled = (xs: Sample[]) => xs.filter((s) => s.row.t - xs[0]!.row.t >= 200);
const share = (xs: Sample[], ok: (s: Sample) => boolean) => xs.filter(ok).length / xs.length;

describe('owner capture through the mapper', () => {
  it('runs the whole capture on the transport', () => {
    expect(result.samples.length).toBeGreaterThan(3000);
    expect(result.steps).toBeGreaterThan(500);
  });

  it('pose holds: controls.pose is the labelled pose', () => {
    for (const s of capture.steps.filter((x) => x.kind === 'chord')) {
      const xs = settled(of(s.id));
      expect(share(xs, (x) => x.controls.pose === stepMask(s)), s.id).toBeGreaterThanOrEqual(0.97);
      // The thumb was never out in a chord hold, so the riff stays off.
      expect(share(xs, (x) => !x.controls.leadOn), s.id).toBe(1);
    }
  });

  it('left finger holds: the labelled layers', () => {
    for (const s of capture.steps.filter((x) => x.kind === 'layer')) {
      const [thumb, index, middle, ring, pinky] = s.fingers!;
      const want = { bass: thumb, hats: index, clap: middle, perc: ring, shaker: pinky };
      const xs = settled(of(s.id));
      // layer-M has brief tracker spikes (see features/ownerCapture.test.ts).
      expect(share(xs, (x) => JSON.stringify(x.controls.layers) === JSON.stringify(want)), s.id).toBeGreaterThanOrEqual(s.id === 'layer-M' ? 0.93 : 0.97);
    }
  });

  it('every flick fires one fill and nothing else does', () => {
    expect(result.engine.fills).toBe(12);
  });

  it('every note produced is in key', () => {
    expect(result.checker.pitched).toBeGreaterThan(300);
  });
});
