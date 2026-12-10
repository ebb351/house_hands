// Replays the owner's guided capture through the real extractor and checks the
// targets the pose, pinch and flick logic were tuned for. The fixture holds
// the hold frames of all 33 steps at full frame rate (built from the
// recording by `npm run make-fixture`; see src/analysis/compactCapture.ts).
// Each hold is replayed from a fresh state: the gap between steps resets the extractor.

import { describe, expect, it } from 'vitest';
import { poseSamples, prototypesFrom, stepMask } from '../analysis/calibrate';
import { parseAnyCapture } from '../analysis/compactCapture';
import { fingersMatch } from '../analysis/report';
import { replayCapture, type ReplayRow } from '../analysis/replay';
import { readGzipJson } from '../analysis/testing/readGzipJson';
import type { CaptureFile } from '../capture/format';
import { DEFAULT_FEATURE_CONFIG as CFG, makeFeatureConfig, type FeatureConfig } from './config';
import { PoseTracker } from './pose';
import type { Curl4 } from './prototypes';
import { FINGER_NAMES } from './types';

const capture = parseAnyCapture(readGzipJson(new URL('./__fixtures__/ownerCapture.json.gz', import.meta.url)));
const rows = replayCapture(capture);

const ids = capture.steps.map((s) => s.id);
const chordIds = ids.filter((id) => id.startsWith('chord-'));
const layerIds = ids.filter((id) => id.startsWith('layer-'));
const motionIds = ids.filter((id) => id.startsWith('motion-'));
const FLICK_STEPS = ['motion-fill', 'motion-swipe', 'motion-wrist'];
/** Expected mask per pose step (chord and layer steps assert all of index..pinky). */
const MASK = new Map(capture.steps.map((s) => [s.id, stepMask(s)]));

const stepRows = (id: string, from: readonly ReplayRow[] = rows) => from.filter((r) => r.step.id === id);
const share = (xs: readonly ReplayRow[], ok: (r: ReplayRow) => boolean) => xs.filter(ok).length / xs.length;
const changes = (labels: readonly number[]) => labels.reduce((n, v, i) => n + (i > 0 && v !== labels[i - 1] ? 1 : 0), 0);
const stableMasks = (xs: readonly ReplayRow[]) => xs.map((r) => r.hand?.pose.stableMask ?? -1);

/** Chord steps: stable mask correct >= 97% with at most one change; layer steps: all five fingers. */
function poseTargets(from: readonly ReplayRow[], skip: readonly string[] = []) {
  for (const id of [...chordIds, ...layerIds]) {
    if (skip.includes(id)) continue;
    const xs = stepRows(id, from);
    const mask = MASK.get(id)!;
    const correct = id.startsWith('layer-')
      ? share(xs, (r) => !!r.hand && fingersMatch(FINGER_NAMES.map((f) => r.hand!.fingers[f].up), r.step.fingers!))
      : share(xs, (r) => r.hand?.pose.stableMask === mask);
    expect(correct, id).toBeGreaterThanOrEqual(0.97);
    expect(changes(stableMasks(xs)), id).toBeLessThanOrEqual(1);
  }
}

describe('owner capture: fixture', () => {
  it('holds the hold frames of all 33 steps at about 30 fps, with the hand tracked throughout', () => {
    expect(ids).toHaveLength(33);
    expect(capture.frames.every((f) => f.phase === 'hold')).toBe(true);
    for (const id of ids) {
      const xs = stepRows(id);
      const fps = ((xs.length - 1) * 1000) / (xs.at(-1)!.t - xs[0]!.t);
      expect(xs.length, id).toBeGreaterThanOrEqual(89);
      expect(fps, id).toBeGreaterThan(29);
      expect(fps, id).toBeLessThan(31);
      expect(xs.every((r) => r.detected), id).toBe(true);
    }
  });
});

describe('owner capture: chord and layer poses', () => {
  it('every chord step holds the right stable mask, every layer step (except layer-M) all five fingers', () => {
    poseTargets(rows, ['layer-M']);
  });

  it('layer-M: middle up, with brief tracker spikes in the middle and index curl', () => {
    // The take has single-frame spikes (middle curl 147 and 220, index 46-67) and about
    // 100 ms with the middle half curled (123-134 degrees); the debounce rides them out.
    const xs = stepRows('layer-M');
    const all = share(xs, (r) => !!r.hand && fingersMatch(FINGER_NAMES.map((f) => r.hand!.fingers[f].up), r.step.fingers!));
    expect(all).toBeGreaterThanOrEqual(0.95);
    expect(share(xs, (r) => r.hand?.pose.stableMask === 0b0010)).toBeGreaterThanOrEqual(0.97);
  });

  it('index..pinky up always agree with the stable mask, and the confidence is in range', () => {
    for (const r of rows) {
      if (!r.hand) continue;
      const p = r.hand.pose;
      FINGER_NAMES.slice(1).forEach((f, i) => expect(r.hand!.fingers[f].up).toBe(((p.stableMask >> i) & 1) === 1));
      expect(p.confidence).toBeGreaterThanOrEqual(0);
      expect(p.confidence).toBeLessThanOrEqual(1);
      expect(Math.abs(p.margin)).toBeLessThanOrEqual(2);
    }
  });
});

/** Hold frames split in time order: the first or second half of every step. */
function half(file: CaptureFile, second: boolean): CaptureFile {
  const frames = ids.flatMap((id) => {
    const fs = file.frames.filter((f) => f.step === id).sort((a, b) => a.timestamp - b.timestamp);
    const h = Math.floor(fs.length / 2);
    return second ? fs.slice(h) : fs.slice(0, h);
  });
  return { ...file, frames };
}
const halfCurls = (second: boolean) => (c: Curl4[]) => (second ? c.slice(Math.floor(c.length / 2)) : c.slice(0, Math.floor(c.length / 2)));

describe('owner capture: no fooling ourselves', () => {
  const samples = poseSamples(capture);

  it('the default prototypes are what calibrating on this capture gives (fixture rounding aside)', () => {
    const fresh = prototypesFrom(samples);
    expect(fresh.map((p) => [p.step, p.mask])).toEqual(CFG.pose.prototypes.map((p) => [p.step, p.mask]));
    fresh.forEach((p, i) => p.curlDeg.forEach((c, f) => expect(Math.abs(c - CFG.pose.prototypes[i]!.curlDeg[f]!), p.step).toBeLessThan(1.5)));
  });

  it('prototypes from the first half of each hold classify the second half, and the reverse', () => {
    for (const trainSecond of [false, true]) {
      const prototypes = prototypesFrom(samples, halfCurls(trainSecond));
      const cfg = makeFeatureConfig({ pose: { prototypes } });
      poseTargets(replayCapture(half(capture, !trainSecond), cfg), ['layer-M']);
    }
  });

  /** Share of frames whose stable mask is right, per pose step, with every curl transformed. */
  function perturbed(transform: (c: number) => number, cfg: FeatureConfig = CFG): Map<string, number> {
    const out = new Map<string, number>();
    for (const s of samples) {
      const tracker = new PoseTracker(cfg.pose);
      const ts = stepRows(s.step.id).map((r) => r.t);
      const ok = s.curls.filter((c, i) => tracker.update(c.map(transform), ts[i]!).stableMask === s.mask).length;
      out.set(s.step.id, ok / s.curls.length);
    }
    return out;
  }

  it('survives every curl offset by +-15 degrees or scaled by 0.85..1.15 (bar: 97% per pose but layer-M)', () => {
    const cases: Array<[string, (c: number) => number]> = [
      ['+15', (c) => c + 15],
      ['-15', (c) => c - 15],
      ['x1.15', (c) => c * 1.15],
      ['x0.85', (c) => c * 0.85],
    ];
    for (const [name, f] of cases) {
      for (const [id, acc] of perturbed(f)) if (id !== 'layer-M') expect(acc, `${name} ${id}`).toBeGreaterThanOrEqual(0.97);
    }
  });

  it('degrades gracefully at +-25 degrees or 0.75..1.25 (bar: 90% mean, documented)', () => {
    const cases: Array<[string, (c: number) => number]> = [
      ['+25', (c) => c + 25],
      ['-25', (c) => c - 25],
      ['x1.25', (c) => c * 1.25],
      ['x0.75', (c) => c * 0.75],
    ];
    for (const [name, f] of cases) {
      const accs = [...perturbed(f).values()];
      expect(accs.reduce((a, b) => a + b, 0) / accs.length, name).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('a pose change between any two chord holds is stable within 100-133 ms at 30 fps', () => {
    const dt = 1000 / 30;
    const chords = samples.filter((s) => s.step.kind === 'chord');
    const latencies: number[] = [];
    for (const a of chords) {
      for (const b of chords) {
        if (a === b) continue;
        const seq = [...a.curls.slice(-30), ...b.curls.slice(0, 20)];
        const tracker = new PoseTracker(CFG.pose);
        const out = seq.map((c, i) => tracker.update(c, i * dt).stableMask);
        const k = out.slice(30).findIndex((m) => m === b.mask);
        expect(k, `${a.step.id} -> ${b.step.id}`).toBeGreaterThanOrEqual(0);
        latencies.push((k + 1) * dt);
      }
    }
    expect(latencies).toHaveLength(240);
    expect(Math.max(...latencies)).toBeLessThanOrEqual(4 * dt + 1);
  });
});

describe('owner capture: pinch', () => {
  it('is active through the four pinch holds and never in the near miss or a fist', () => {
    for (const id of ['pinch-curled', 'pinch-ok', 'pinch-toward', 'pinch-moving']) {
      expect(share(stepRows(id), (r) => !!r.hand?.pinch.active), id).toBeGreaterThanOrEqual(0.97);
    }
    for (const id of ['pinch-near-miss', 'chord-fist', 'layer-fist']) {
      expect(share(stepRows(id), (r) => !!r.hand?.pinch.active), id).toBe(0);
    }
  });

  it('is never active on the left hand steps or with the index straight', () => {
    for (const id of [...layerIds, ...motionIds, 'chord-IMRP', 'chord-I', 'chord-IM', 'chord-IMR', 'chord-IP', 'chord-IMP', 'chord-IRP']) {
      expect(share(stepRows(id), (r) => !!r.hand?.pinch.active), id).toBe(0);
    }
  });
});

describe('owner capture: flicks', () => {
  const flicksIn = (id: string) => stepRows(id).flatMap((r) => r.flicks);

  it('fires exactly 4 times in each flick step and never anywhere else', () => {
    for (const id of ids) expect(flicksIn(id), id).toHaveLength(FLICK_STEPS.includes(id) ? 4 : 0);
  });

  it('keeps a margin of at least 2x between the weakest flick and the strongest other movement', () => {
    const fired = FLICK_STEPS.flatMap(flicksIn);
    const weakest = Math.min(...fired.map((e) => e.peakSpeed));
    const strongestOther = Math.max(
      ...ids.filter((id) => !FLICK_STEPS.includes(id)).flatMap((id) => stepRows(id).map((r) => r.hand?.velocity.flickSpeed ?? 0)),
    );
    // Measured: 9.2 vs 4.0 (ratio 2.3), with onSpeed 6 in between.
    expect(weakest / strongestOther).toBeGreaterThanOrEqual(2);
    expect(weakest).toBeGreaterThanOrEqual(CFG.flick.onSpeed * 1.4);
    expect(strongestOther).toBeLessThanOrEqual(CFG.flick.onSpeed / 1.4);
  });

  it('fires one frame after the outward peak and not again on the return stroke', () => {
    for (const id of FLICK_STEPS) {
      const xs = stepRows(id);
      for (const e of flicksIn(id)) {
        const at = xs.findIndex((r) => r.t === e.timestamp);
        expect(xs[at - 1]!.hand!.velocity.flickSpeed, id).toBe(e.peakSpeed);
      }
      const times = flicksIn(id).map((e) => e.timestamp);
      for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!, id).toBeGreaterThan(800);
    }
  });
});
