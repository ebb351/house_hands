import { describe, expect, it } from 'vitest';
import { defaultControls } from '../music/controls';
import { DEFAULT_MAPPING_CONFIG as CFG } from './config';
import { BOOL_FEATURES, NUM_FEATURES } from './features';
import { DEFAULT_TABLE, mappedTargets, ownedTargets } from './table';
import { readTarget } from './targets';
import { makeHand } from './testing/features';
import { ALL_TARGETS, BOOL_TARGETS, CONTROL_TARGETS, NUMBER_TARGETS } from './types';

describe('mapping table', () => {
  it('every gesture-driven control (and the fill) has exactly one row', () => {
    for (const t of ALL_TARGETS) expect(DEFAULT_TABLE.filter((r) => r.target === t), t).toHaveLength(1);
    expect(DEFAULT_TABLE).toHaveLength(ALL_TARGETS.length);
  });

  it('assigns the OVERVIEW section 4 tables (with chord cutoff on the right hand x)', () => {
    const row = (t: string) => DEFAULT_TABLE.find((r) => r.target === t)!;
    const left = { 'layers.bass': 'thumbUp', 'layers.hats': 'indexUp', 'layers.clap': 'middleUp', 'layers.perc': 'ringUp', 'layers.shaker': 'pinkyUp', intensity: 'y', variant: 'x', grooveFilter: 'roll' };
    for (const [t, f] of Object.entries(left)) expect([row(t).hand, 'feature' in row(t) ? (row(t) as { feature: string }).feature : null], t).toEqual(['left', f]);
    expect(row('fill')).toMatchObject({ hand: 'left', kind: 'event', event: 'flick' });
    const right = { pose: 'pose', voicingHeight: 'y', chordCutoff: 'x', stabPad: 'roll', send: 'depth', leadOn: 'thumbUp', leadHeight: 'y' };
    for (const [t, f] of Object.entries(right)) expect([row(t).hand, (row(t) as { feature: string }).feature], t).toEqual(['right', f]);
    // Openness is unmapped (its row is the commented-out alternative).
    expect(DEFAULT_TABLE.some((r) => 'feature' in r && r.feature === 'openness')).toBe(false);
  });

  it('rows reference valid features, matching target types, and sane curves', () => {
    const controls = defaultControls();
    const hand = makeHand('right');
    for (const r of DEFAULT_TABLE) {
      if (r.kind === 'event') continue;
      if (r.kind === 'switch') {
        expect(BOOL_FEATURES[r.feature], r.target).toBeTypeOf('function');
        expect(BOOL_TARGETS).toContain(r.target);
        expect(typeof readTarget(controls, r.target)).toBe('boolean');
      } else {
        expect(NUM_FEATURES[r.feature], r.target).toBeTypeOf('function');
        expect(Number.isFinite(NUM_FEATURES[r.feature](hand))).toBe(true);
        expect(NUMBER_TARGETS).toContain(r.target);
        expect(typeof readTarget(controls, r.target)).toBe('number');
      }
      if (r.kind === 'range' || r.kind === 'zones') expect(r.curve.in[0], r.target).toBeLessThan(r.curve.in[1]);
      if (r.onlyWhile) expect(BOOL_FEATURES[r.onlyWhile.feature]).toBeTypeOf('function');
    }
  });

  it('owned sets come from the table: left = groove + fill, right = harmony + lead', () => {
    expect([...ownedTargets('left')].sort()).toEqual(
      ['fill', 'grooveFilter', 'intensity', 'layers.bass', 'layers.clap', 'layers.hats', 'layers.perc', 'layers.shaker', 'variant'].sort(),
    );
    expect([...ownedTargets('right')].sort()).toEqual(['chordCutoff', 'leadHeight', 'leadOn', 'pose', 'send', 'stabPad', 'voicingHeight'].sort());
    expect(mappedTargets().size).toBe(ALL_TARGETS.length);
  });

  it('rest values cover exactly the controls each hand owns', () => {
    for (const slot of ['left', 'right'] as const) {
      const owned = [...ownedTargets(slot)].filter((t) => t !== 'fill').sort();
      expect(Object.keys(CFG.rest[slot]).sort(), slot).toEqual(owned);
      for (const t of CFG.decay[slot].atBar) expect(owned).toContain(t);
      for (const t of Object.keys(CFG.decay[slot].sweep)) expect(owned).toContain(t);
    }
    expect(CONTROL_TARGETS.length).toBe(15);
  });

  it('rest state is kick only: all layers off, chords resting, lead off, intensity below the ghost kicks', () => {
    expect(Object.values(CFG.rest.left).filter((v) => v === true)).toHaveLength(0);
    expect(CFG.rest.right.pose).toBe(0);
    expect(CFG.rest.right.leadOn).toBe(false);
    expect(CFG.rest.left.intensity).toBeLessThan(0.8);
  });
});
