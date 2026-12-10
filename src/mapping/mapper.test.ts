import { describe, expect, it } from 'vitest';
import type { FeatureFrame } from '../features/types';
import { leadNotes } from '../music/lead';
import { heightToIndex } from '../music/lead';
import { DEFAULT_MUSIC_CONFIG } from '../music/config';
import { Mapper } from './mapper';
import { FakeEngine } from './testing/harness';
import { makeFeatures, type HandSpec } from './testing/features';
import type { MapperOutput, TransportInfo } from './types';

/** One mapper + fake engine, ticked with frames. */
function rig() {
  const mapper = new Mapper();
  const engine = new FakeEngine();
  let t = 0;
  const tick = (frame: FeatureFrame | null, opts: { transport?: TransportInfo | null; override?: boolean; dt?: number } = {}): MapperOutput => {
    t += opts.dt ?? 33;
    const out = mapper.update({ frame, nowMs: t, transport: opts.transport ?? null, override: opts.override ?? false, controls: engine.controls });
    engine.apply(out);
    return out;
  };
  const hands = (left: HandSpec | null, right: HandSpec | null, extra: Partial<Parameters<typeof makeFeatures>[0]> = {}) =>
    makeFeatures({ t: t + 33, left, right, ...extra });
  return { mapper, engine, tick, hands, now: () => t };
}

describe('mapper: left hand rows', () => {
  it('each finger up turns on its layer; a fist is kick only', () => {
    const r = rig();
    r.tick(r.hands({ fingers: 'TIMRP' }, null));
    expect(r.engine.controls.layers).toEqual({ bass: true, hats: true, clap: true, perc: true, shaker: true });
    r.tick(r.hands({ fingers: 'I' }, null));
    expect(r.engine.controls.layers).toEqual({ bass: false, hats: true, clap: false, perc: false, shaker: false });
    r.tick(r.hands({ fingers: 'T' }, null));
    expect(r.engine.controls.layers).toEqual({ bass: true, hats: false, clap: false, perc: false, shaker: false });
    r.tick(r.hands({ fingers: 'MRP' }, null));
    expect(r.engine.controls.layers).toEqual({ bass: false, hats: false, clap: true, perc: true, shaker: true });
    r.tick(r.hands({ fingers: '' }, null));
    expect(Object.values(r.engine.controls.layers).some(Boolean)).toBe(false);
  });

  it('height -> intensity (higher hand = more), x -> variant zones, roll -> groove filter', () => {
    const r = rig();
    r.tick(r.hands({ y: 0.25, x: 0.06, roll: 4 }, null));
    expect(r.engine.controls.intensity).toBe(1);
    expect(r.engine.controls.variant).toBe(0.125);
    expect(r.engine.controls.grooveFilter).toBe(0);
    r.tick(r.hands({ y: 0.85, x: 0.44, roll: -41 }, null));
    expect(r.engine.controls.intensity).toBe(0);
    expect(r.engine.controls.variant).toBe(0.875);
    expect(r.engine.controls.grooveFilter).toBe(-1);
    r.tick(r.hands({ y: 0.55, x: 0.3, roll: 49 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.5);
    expect(r.engine.controls.variant).toBe(0.625);
    expect(r.engine.controls.grooveFilter).toBe(1);
    // Natural resting roll +-10 deg: filter off.
    r.tick(r.hands({ roll: 12 }, null));
    expect(r.engine.controls.grooveFilter).toBe(0);
  });

  it('variant does not flicker with x jitter at a zone edge', () => {
    const r = rig();
    const variants = new Set<number>();
    for (let i = 0; i < 60; i++) {
      r.tick(r.hands({ x: 0.15 + (i % 2 ? 0.01 : -0.01) }, null));
      variants.add(r.engine.controls.variant);
    }
    expect(variants.size).toBe(1);
  });

  it('intensity deadband: jitter of +-0.01 in y writes nothing after the first frame', () => {
    const r = rig();
    r.tick(r.hands({ y: 0.5 }, null));
    const before = r.engine.writes.length;
    for (let i = 0; i < 30; i++) r.tick(r.hands({ y: 0.5 + (i % 2 ? 0.01 : -0.01) }, null));
    expect(r.engine.writes.length).toBe(before);
    r.tick(r.hands({ y: 0.45 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.4 / 0.6);
  });

  it('a flick fires the fill exactly once, however often the mapper is ticked on that frame', () => {
    const r = rig();
    r.tick(r.hands({}, null));
    const f = r.hands({}, null, { flick: 'left' });
    const outs = [r.tick(f), r.tick(f), r.tick({ ...f, timestamp: f.timestamp + 10 })];
    expect(outs.map((o) => o.fill)).toEqual([true, false, false]);
    expect(r.engine.fills).toBe(1);
    r.tick(r.hands({}, null, { flick: 'left' }));
    expect(r.engine.fills).toBe(2);
    // A right-hand flick is not mapped.
    r.tick(r.hands({}, {}, { flick: 'right' }));
    expect(r.engine.fills).toBe(2);
  });
});

describe('mapper: right hand rows', () => {
  it('pose mask, x -> cutoff (left darker), roll -> stab/pad, depth -> send', () => {
    const r = rig();
    r.tick(r.hands(null, { fingers: 'IM', x: 0.55, roll: -41, depth: 0.12 }));
    expect(r.engine.controls).toMatchObject({ pose: 3, chordCutoff: 0.1, stabPad: 0, send: 0.1 });
    r.tick(r.hands(null, { fingers: 'IMRP', x: 0.95, roll: 39, depth: 0.6 }));
    expect(r.engine.controls).toMatchObject({ pose: 15, chordCutoff: 1, stabPad: 1, send: 0.8 });
    r.tick(r.hands(null, { fingers: '', roll: -1 }));
    expect(r.engine.controls.pose).toBe(0);
    expect(r.engine.controls.stabPad).toBe(0.5);
  });

  it('openness does not drive anything (chord cutoff follows x, not the pose)', () => {
    const r = rig();
    r.tick(r.hands(null, { fingers: 'I', openness: 0.35 }));
    const cutoff = r.engine.controls.chordCutoff;
    r.tick(r.hands(null, { fingers: 'IMRP', openness: 0.9 }));
    expect(r.engine.controls.chordCutoff).toBe(cutoff);
  });

  it('thumb out = lead on, height picks the note; voicing height holds while the thumb is out', () => {
    const r = rig();
    r.tick(r.hands(null, { fingers: 'I', y: 0.55 }));
    expect(r.engine.controls.leadOn).toBe(false);
    expect(r.engine.controls.voicingHeight).toBeCloseTo(0.5);
    const lead0 = r.engine.controls.leadHeight;
    r.tick(r.hands(null, { fingers: 'TI', y: 0.25 }));
    expect(r.engine.controls.leadOn).toBe(true);
    expect(r.engine.controls.leadHeight).toBe(1);
    expect(r.engine.controls.voicingHeight).toBeCloseTo(0.5);
    r.tick(r.hands(null, { fingers: 'TI', y: 0.85 }));
    expect(r.engine.controls.leadHeight).toBe(0);
    expect(r.engine.controls.voicingHeight).toBeCloseTo(0.5);
    // Thumb back in: lead off, its height holds, voicing follows the hand again.
    r.tick(r.hands(null, { fingers: 'I', y: 0.4 }));
    expect(r.engine.controls.leadOn).toBe(false);
    expect(r.engine.controls.leadHeight).toBe(0);
    expect(r.engine.controls.voicingHeight).toBeCloseTo(0.75);
    expect(lead0).toBe(0.5);
  });

  it('the lead does not trill: y jitter at a note boundary never changes the note', () => {
    const notes = leadNotes(5, 1);
    const n = notes.length;
    // A y right on the boundary between two lead notes.
    const boundaryHeight = 5 / n;
    const y = 0.85 - boundaryHeight * 0.6;
    const r = rig();
    let index: number | null = null;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const jitter = (i % 2 ? 1 : -1) * 0.012 + Math.sin(i) * 0.004;
      r.tick(r.hands(null, { fingers: 'TI', y: y + jitter }));
      index = heightToIndex(r.engine.controls.leadHeight, n, index, DEFAULT_MUSIC_CONFIG.lead.hysteresis);
      if (i > 0) seen.add(index);
    }
    expect(seen.size).toBe(1);
    // A deliberate move of one and a half notes' height (from the boundary) does change it.
    r.tick(r.hands(null, { fingers: 'TI', y: y - (1.5 * 0.6) / n }));
    expect(heightToIndex(r.engine.controls.leadHeight, n, index, DEFAULT_MUSIC_CONFIG.lead.hysteresis)).not.toBe(index);
  });
});

describe('mapper: absent hands', () => {
  it('writes nothing and owns nothing while no hand was ever in frame', () => {
    const r = rig();
    for (let i = 0; i < 5; i++) {
      const out = r.tick(r.hands(null, null));
      expect(out.patch).toBeNull();
      expect(out.owned.size).toBe(0);
      expect(out.hands.left).toEqual({ state: 'absent', owned: false, decay: null });
    }
    expect(r.tick(null).patch).toBeNull();
  });

  it('a hand still appearing (present false) is not in frame yet', () => {
    const r = rig();
    const out = r.tick(r.hands({ present: false, fingers: 'TIM' }, null));
    expect(out.patch).toBeNull();
    expect(out.hands.left.state).toBe('absent');
  });

  it('only the hand in frame owns its controls; the other hand is not written', () => {
    const r = rig();
    const out = r.tick(r.hands({ fingers: 'TI' }, null));
    expect(out.hands.left.owned).toBe(true);
    expect(out.hands.right.owned).toBe(false);
    expect([...out.owned]).toContain('layers.hats');
    expect([...out.owned]).not.toContain('pose');
    const p = out.patch!;
    expect(Object.keys(p).some((k) => ['pose', 'chordCutoff', 'send', 'stabPad', 'voicingHeight', 'leadOn', 'leadHeight'].includes(k))).toBe(false);
  });
});
