// Keyboard override (OVERVIEW section 8): on = the mapper writes nothing and
// owns nothing, values are kept, a thumb-started riff stops, pending decays
// are cancelled. Off = hands in frame take over at once.

import { describe, expect, it } from 'vitest';
import { Mapper } from './mapper';
import { FakeEngine } from './testing/harness';
import { makeFeatures, type HandSpec } from './testing/features';

function rig() {
  const mapper = new Mapper();
  const engine = new FakeEngine();
  engine.nextStep = 0;
  let t = 0;
  let step = 0;
  const tick = (left: HandSpec | null, right: HandSpec | null, override: boolean) => {
    t += 33;
    engine.controlsForStep(step++);
    const out = mapper.update({
      frame: makeFeatures({ t, left, right }),
      nowMs: t,
      transport: { bpm: 120, position: step - 1, scheduledStep: step },
      override,
      controls: engine.controls,
    });
    engine.apply(out);
    return out;
  };
  return { mapper, engine, tick };
}

describe('keyboard override', () => {
  it('on: no writes, no ownership, values kept, the thumb-started riff stopped', () => {
    const r = rig();
    r.tick({ fingers: 'TIM', roll: 30 }, { fingers: 'TIM', y: 0.3 }, false);
    const before = structuredClone(r.engine.controls);
    expect(before.leadOn).toBe(true);

    const out = r.tick({ fingers: 'TIM', roll: 30 }, { fingers: 'TIM', y: 0.3 }, true);
    expect(out.patch).toEqual({ leadOn: false });
    expect(out.owned.size).toBe(0);
    expect(out.hands.left).toEqual({ state: 'active', owned: false, decay: null });
    expect({ ...r.engine.controls, leadOn: true }).toEqual(before);

    // Hands keep moving and leave: nothing is written.
    for (let i = 0; i < 20; i++) {
      const o = r.tick(i < 10 ? { fingers: 'I', y: 0.8, roll: -40 } : null, i < 10 ? { fingers: 'IMRP', x: 0.55 } : null, true);
      expect(o.patch).toBeNull();
      expect(o.queue).toEqual([]);
      expect(o.fill).toBe(false);
    }
    expect(r.engine.controls).toEqual({ ...before, leadOn: false });
  });

  it('on during a decay: the decay and its queued bar patch are cancelled, the values stay where they are', () => {
    const r = rig();
    r.tick({ fingers: 'TIMRP', roll: 30 }, null, false);
    const lost = r.tick(null, null, false);
    expect(lost.queue).toHaveLength(1);
    for (let i = 0; i < 3; i++) r.tick(null, null, false);
    const mid = structuredClone(r.engine.controls);
    const out = r.tick(null, null, true);
    expect(out.cancel).toEqual(['left']);
    expect(out.patch).toBeNull();
    expect(out.hands.left.state).toBe('absent');
    expect(r.engine.queue.pending).toHaveLength(0);
    for (let i = 0; i < 40; i++) r.tick(null, null, true);
    expect(r.engine.controls).toEqual(mid);
    expect(r.engine.controls.layers.hats).toBe(true);
  });

  it('a flick during the override never fires a fill, not even after the override ends', () => {
    const r = rig();
    const mapper = r.mapper;
    const flick = makeFeatures({ t: 100, left: {}, flick: 'left' });
    const o1 = mapper.update({ frame: flick, nowMs: 100, transport: null, override: true, controls: r.engine.controls });
    expect(o1.fill).toBe(false);
    const o2 = mapper.update({ frame: flick, nowMs: 110, transport: null, override: false, controls: r.engine.controls });
    expect(o2.fill).toBe(false);
  });

  it('off: hands in frame take over at once; absent hands change nothing', () => {
    const r = rig();
    r.tick(null, null, true);
    r.engine.controls = { ...r.engine.controls, pose: 9, chordCutoff: 0.33, layers: { ...r.engine.controls.layers, clap: true } };
    r.tick({ fingers: 'TI' }, null, true);
    const out = r.tick({ fingers: 'TI' }, null, false);
    expect(out.hands.left.owned).toBe(true);
    expect(out.patch).toMatchObject({ layers: { bass: true, hats: true, clap: false } });
    // The right hand is absent: its keyboard values stand.
    expect(r.engine.controls.pose).toBe(9);
    expect(r.engine.controls.chordCutoff).toBe(0.33);
    expect(out.owned.has('pose')).toBe(false);
  });
});
