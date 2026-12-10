import { describe, expect, it } from 'vitest';
import type { FeatureFrame } from '../features/types';
import { Mapper } from './mapper';
import { DEFAULT_TABLE, type RangeRow, type ZoneRow } from './table';
import {
  applyOverrides,
  editRow,
  effectiveRow,
  loadOverrides,
  OVERRIDES_STORAGE_KEY,
  overridesReport,
  overridesReportJson,
  parseStoredOverrides,
  resetRow,
  saveOverrides,
  serialiseOverrides,
  tuningRows,
  validateOverrides,
  type OverridesStorage,
  type TableOverrides,
} from './tableOverrides';
import { FakeEngine } from './testing/harness';
import { makeFeatures, type HandSpec } from './testing/features';
import type { MapperOutput, TransportInfo } from './types';

const row = <T extends RangeRow | ZoneRow>(target: string): T => DEFAULT_TABLE.find((r) => r.target === target) as T;

describe('tuning rows', () => {
  it('lists every range row and the zones rows, in table order, with plain labels', () => {
    const rows = tuningRows();
    expect(rows.map((r) => r.target)).toEqual(['intensity', 'variant', 'grooveFilter', 'voicingHeight', 'chordCutoff', 'stabPad', 'send', 'riffDensity']);
    expect(rows.find((r) => r.target === 'grooveFilter')).toMatchObject({ deadZone: true, label: 'left hand roll → groove filter', invert: true });
    expect(rows.find((r) => r.target === 'variant')).toMatchObject({ kind: 'zones', invert: false, out: null, deadZone: false });
    expect(rows.find((r) => r.target === 'riffDensity')).toMatchObject({ kind: 'zones', hand: 'right', label: 'right hand height → riff density' });
    // Output tunable only where the default row limits it.
    expect(rows.filter((r) => r.out).map((r) => r.target)).toEqual(['chordCutoff', 'send']);
    for (const r of rows) expect(r.label).not.toMatch(/undefined|curve|row/);
  });

  it('every default value sits inside its slider limits', () => {
    for (const r of tuningRows()) {
      const e = effectiveRow(DEFAULT_TABLE, {}, r.target)!;
      expect(e.in[0]).toBeGreaterThanOrEqual(r.limits.min);
      expect(e.in[1]).toBeLessThanOrEqual(r.limits.max);
    }
    // ... so validating the defaults themselves is "no change".
    const raw: Record<string, unknown> = {};
    for (const r of tuningRows()) raw[r.target] = effectiveRow(DEFAULT_TABLE, {}, r.target);
    expect(validateOverrides(raw)).toEqual({});
  });
});

describe('applyOverrides', () => {
  it('no overrides: the very same rows (bit-for-bit default behaviour)', () => {
    const t = applyOverrides(DEFAULT_TABLE, {});
    expect(t).toHaveLength(DEFAULT_TABLE.length);
    t.forEach((r, i) => expect(r).toBe(DEFAULT_TABLE[i]));
  });

  it('changes only the overridden rows and fields', () => {
    const o = validateOverrides({ intensity: { in: [0.3, 0.8] }, stabPad: { invert: true }, send: { out: [0.2, 0.9] }, grooveFilter: { deadZone: { centre: 0, halfWidth: 5 } } });
    const t = applyOverrides(DEFAULT_TABLE, o);
    t.forEach((r, i) => {
      if (['intensity', 'stabPad', 'send', 'grooveFilter'].includes(r.target)) expect(r).not.toBe(DEFAULT_TABLE[i]);
      else expect(r).toBe(DEFAULT_TABLE[i]);
    });
    const by = (target: string) => t.find((r) => r.target === target) as RangeRow;
    expect(by('intensity').curve).toEqual({ ...row<RangeRow>('intensity').curve, in: [0.3, 0.8] });
    expect(by('stabPad').curve.invert).toBe(true);
    expect(by('send').curve.out).toEqual([0.2, 0.9]);
    expect(by('grooveFilter').curve.deadZone).toEqual({ centre: 0, halfWidth: 5 });
    expect(by('grooveFilter').curve.in).toEqual(row<RangeRow>('grooveFilter').curve.in);
  });

  it('zones row: input range only', () => {
    const o = validateOverrides({ variant: { in: [0.1, 0.6], out: [0, 0.5], invert: true } });
    expect(o).toEqual({ variant: { in: [0.1, 0.6] } });
    const v = applyOverrides(DEFAULT_TABLE, o).find((r) => r.target === 'variant') as ZoneRow;
    expect(v.curve).toEqual({ ...row<ZoneRow>('variant').curve, in: [0.1, 0.6] });
  });
});

describe('validateOverrides', () => {
  it('drops unknown rows, untunable rows and unknown fields; ignores junk', () => {
    expect(validateOverrides(null)).toEqual({});
    expect(validateOverrides([1, 2])).toEqual({});
    expect(validateOverrides('x')).toEqual({});
    expect(validateOverrides({ pose: { in: [0, 1] }, 'layers.bass': { invert: true }, nonsense: {}, intensity: { foo: 1, in: 'a' } })).toEqual({});
    // Output on a row that does not limit it: ignored.
    expect(validateOverrides({ intensity: { out: [0.2, 0.5] } })).toEqual({});
  });

  it('clamps to the feature limits and keeps low below high', () => {
    expect(validateOverrides({ intensity: { in: [-1, 3] } })).toEqual({ intensity: { in: [0, 1] } });
    expect(validateOverrides({ stabPad: { in: [-200, 200] } })).toEqual({ stabPad: { in: [-90, 90] } });
    const swapped = validateOverrides({ intensity: { in: [0.7, 0.3] } }).intensity!.in!;
    expect(swapped[1] - swapped[0]).toBeGreaterThanOrEqual(0.04 - 1e-9);
    const atTop = validateOverrides({ intensity: { in: [1, 1] } }).intensity!.in!;
    expect(atTop).toEqual([0.96, 1]);
    expect(validateOverrides({ send: { out: [0.9, 0.2] } }).send!.out![1]).toBeLessThanOrEqual(1);
    expect(validateOverrides({ intensity: { in: [NaN, Infinity] } })).toEqual({});
  });

  it('keeps the dead zone inside the range', () => {
    const o = validateOverrides({ grooveFilter: { in: [-20, 20], deadZone: { centre: 30, halfWidth: 50 } } });
    const dz = o.grooveFilter!.deadZone!;
    expect(dz.centre - dz.halfWidth).toBeGreaterThan(-20);
    expect(dz.centre + dz.halfWidth).toBeLessThan(20);
    expect(dz.halfWidth).toBeGreaterThanOrEqual(0);
    // Narrowing the range alone pulls a default dead zone inside it.
    const n = validateOverrides({ grooveFilter: { in: [10, 40] } }).grooveFilter!;
    expect(n.deadZone!.centre - n.deadZone!.halfWidth).toBeGreaterThan(10);
  });
});

describe('editRow', () => {
  it('one end stops at its partner minus the gap; the other end never moves', () => {
    let o: TableOverrides = {};
    o = editRow(DEFAULT_TABLE, o, 'intensity', { field: 'inLow', value: 0.99 });
    expect(o.intensity!.in).toEqual([0.81, 0.85]);
    o = editRow(DEFAULT_TABLE, o, 'intensity', { field: 'inHigh', value: 0 });
    expect(o.intensity!.in).toEqual([0.81, 0.85]);
    o = editRow(DEFAULT_TABLE, o, 'intensity', { field: 'inHigh', value: 0.95 });
    expect(o.intensity!.in).toEqual([0.81, 0.95]);
  });

  it('invert toggles; flipping back to the default removes the override', () => {
    let o = editRow(DEFAULT_TABLE, {}, 'stabPad', { field: 'invert', value: true });
    expect(o).toEqual({ stabPad: { invert: true } });
    o = editRow(DEFAULT_TABLE, o, 'stabPad', { field: 'invert', value: false });
    expect(o).toEqual({});
  });

  it('dead zone and output edits; resetRow removes one row', () => {
    let o = editRow(DEFAULT_TABLE, {}, 'grooveFilter', { field: 'dzHalfWidth', value: 15 });
    o = editRow(DEFAULT_TABLE, o, 'chordCutoff', { field: 'outLow', value: 0.3 });
    expect(o).toEqual({ grooveFilter: { deadZone: { centre: 4, halfWidth: 15 } }, chordCutoff: { out: [0.3, 1] } });
    expect(resetRow(o, 'grooveFilter')).toEqual({ chordCutoff: { out: [0.3, 1] } });
  });
});

describe('storage and copy', () => {
  class MemStorage implements OverridesStorage {
    data = new Map<string, string>();
    fail = false;
    getItem(k: string): string | null {
      if (this.fail) throw new Error('blocked');
      return this.data.get(k) ?? null;
    }
    setItem(k: string, v: string): void {
      if (this.fail) throw new Error('blocked');
      this.data.set(k, v);
    }
    removeItem(k: string): void {
      if (this.fail) throw new Error('blocked');
      this.data.delete(k);
    }
  }

  it('round-trips, validates on load, ignores corrupt or other-version entries', () => {
    const o = validateOverrides({ intensity: { in: [0.3, 0.8] }, stabPad: { invert: true } });
    expect(parseStoredOverrides(serialiseOverrides(o))).toEqual(o);
    expect(parseStoredOverrides('{oops')).toEqual({});
    expect(parseStoredOverrides(JSON.stringify({ version: 99, rows: o }))).toEqual({});
    expect(parseStoredOverrides(JSON.stringify({ version: 1, rows: { intensity: { in: [5, 9] } } }))).toEqual({ intensity: { in: [0.96, 1] } });
    expect(parseStoredOverrides(null)).toEqual({});
  });

  it('save / load through a storage; no overrides removes the entry; failures are silent', () => {
    const s = new MemStorage();
    const o = validateOverrides({ send: { out: [0.2, 0.9] } });
    saveOverrides(s, o);
    expect(s.data.has(OVERRIDES_STORAGE_KEY)).toBe(true);
    expect(loadOverrides(s)).toEqual(o);
    saveOverrides(s, {});
    expect(s.data.has(OVERRIDES_STORAGE_KEY)).toBe(false);
    s.fail = true;
    expect(() => saveOverrides(s, o)).not.toThrow();
    expect(loadOverrides(s)).toEqual({});
    expect(loadOverrides(null)).toEqual({});
  });

  it('the copied JSON keeps number pairs on one line', () => {
    const o = validateOverrides({ grooveFilter: { in: [-50, 40] } });
    expect(overridesReportJson(o)).toContain('"in": [-50, 40]');
    expect(JSON.parse(overridesReportJson(o))).toEqual(overridesReport(o));
  });

  it('the copy report lists changed rows with labels, new values and the defaults they replace', () => {
    const o = validateOverrides({ intensity: { in: [0.3, 0.8] }, stabPad: { invert: true } });
    expect(overridesReport(o)).toEqual({
      mappingOverrides: 1,
      rows: {
        intensity: { label: 'left hand height → intensity', feature: 'left y', in: [0.3, 0.8], default: { in: [0.25, 0.85] } },
        stabPad: { label: 'right hand roll → stab ↔ pad', feature: 'right roll', invert: true, default: { invert: false } },
      },
    });
  });
});

// ---------------------------------------------------------------------------
// Live table swap in the mapper

function rig(mapper = new Mapper()) {
  const engine = new FakeEngine();
  let t = 0;
  const tick = (frame: FeatureFrame | null, transport: TransportInfo | null = null): MapperOutput => {
    t += 33;
    const out = mapper.update({ frame, nowMs: t, transport, override: false, controls: engine.controls });
    engine.apply(out);
    return out;
  };
  const hands = (left: HandSpec | null, right: HandSpec | null) => makeFeatures({ t: t + 33, left, right });
  return { mapper, engine, tick, hands };
}

describe('Mapper.setTable', () => {
  it('default-overrides table gives identical output over a scripted run', () => {
    const a = rig();
    const b = rig();
    b.mapper.setTable(applyOverrides(DEFAULT_TABLE, {}));
    const script: Array<[HandSpec | null, HandSpec | null]> = [
      [{ fingers: 'TIM', y: 0.4, x: 0.1, roll: 20 }, { fingers: 'IM', x: 0.7, roll: 10, depth: 0.3 }],
      [{ fingers: 'TI', y: 0.45, x: 0.3, roll: -30 }, { fingers: 'TIM', y: 0.3 }],
      [null, { fingers: 'IMR', x: 0.9, depth: 0.5 }],
      [null, null],
      [{ fingers: 'P', y: 0.8 }, null],
    ];
    for (const [l, r] of script) for (let i = 0; i < 3; i++) expect(b.tick(b.hands(l, r))).toEqual(a.tick(a.hands(l, r)));
    expect(b.engine.controls).toEqual(a.engine.controls);
  });

  it('a changed range changes the output as expected, immediately', () => {
    const r = rig();
    r.tick(r.hands({ y: 0.55 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.5);
    r.mapper.setTable(applyOverrides(DEFAULT_TABLE, validateOverrides({ intensity: { in: [0.45, 0.65] } })));
    r.tick(r.hands({ y: 0.55 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.5);
    r.tick(r.hands({ y: 0.5 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.75);
    // Flip: the same hand now gives the mirrored value.
    r.mapper.setTable(applyOverrides(DEFAULT_TABLE, validateOverrides({ intensity: { in: [0.45, 0.65], invert: false } })));
    r.tick(r.hands({ y: 0.5 }, null));
    expect(r.engine.controls.intensity).toBeCloseTo(0.25);
  });

  it('keeps presence and decay state across a swap', () => {
    const r = rig();
    const tr = (step: number): TransportInfo => ({ bpm: 120, position: step, scheduledStep: step + 2 });
    r.tick(r.hands({ fingers: 'TIM' }, null), tr(1));
    const lost = r.tick(r.hands(null, null), tr(2));
    expect(lost.hands.left.state).toBe('decaying');
    expect(lost.queue).toHaveLength(1);
    r.mapper.setTable(applyOverrides(DEFAULT_TABLE, validateOverrides({ grooveFilter: { in: [-60, 60] } })));
    const after = r.tick(r.hands(null, null), tr(3));
    expect(after.hands.left.state).toBe('decaying');
    expect(after.hands.left.decay).toEqual(lost.hands.left.decay && { ...lost.hands.left.decay, progress: after.hands.left.decay!.progress });
    expect(after.queue).toEqual([]);
    expect(after.cancel).toEqual([]);
  });

  it('keeps zone memory (hysteresis) across a swap that does not move the input', () => {
    const r = rig();
    // x 0.15 = zone 1 of [0.05, 0.45]; then just past the zone edge (0.15 - 0.025 hysteresis not reached).
    r.tick(r.hands({ x: 0.16 }, null));
    expect(r.engine.controls.variant).toBe(0.375);
    r.tick(r.hands({ x: 0.145 }, null));
    expect(r.engine.controls.variant).toBe(0.375);
    r.mapper.setTable(applyOverrides(DEFAULT_TABLE, validateOverrides({ grooveFilter: { invert: true } })));
    r.tick(r.hands({ x: 0.145 }, null));
    expect(r.engine.controls.variant).toBe(0.375);
  });

  it('rejects a table with different rows', () => {
    const m = new Mapper();
    expect(() => m.setTable(DEFAULT_TABLE.slice(1))).toThrow();
    const swapped = [...DEFAULT_TABLE];
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    expect(() => m.setTable(swapped)).toThrow();
  });
});
