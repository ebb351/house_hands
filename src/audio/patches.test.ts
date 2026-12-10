import { describe, expect, it } from 'vitest';
import { MIX_CHANNELS } from './config';
import { chordEnvelope } from './mapping';
import {
  DEEP_BASS,
  DEEP_STAB,
  DEFAULT_KIT,
  defaultPatchSelection,
  DRUM_KINDS,
  findKit,
  findPatch,
  KITS,
  kitOptions,
  kitSelection,
  PATCHES,
  patchOptions,
  PITCHED_KINDS,
  SOFT_LEAD,
} from './patches';
import { fmAttackIndex, upperHarmonics } from './voices/fm';

describe('patch lists', () => {
  it('every voice has patches with unique ids and short plain labels; the first is the default', () => {
    const def = defaultPatchSelection();
    for (const ch of MIX_CHANNELS) {
      const list = PATCHES[ch];
      expect(list.length, ch).toBeGreaterThan(0);
      expect(new Set(list.map((p) => p.id)).size, ch).toBe(list.length);
      expect(list[0]?.id, ch).toBe(def[ch]);
      for (const p of list) {
        expect(p.label.length, `${ch} ${p.id}`).toBeGreaterThan(0);
        expect(p.label.length, `${ch} ${p.id}`).toBeLessThanOrEqual(20);
      }
      expect(new Set(list.map((p) => p.label)).size, `${ch} labels`).toBe(list.length);
    }
  });

  it('has the phase 6 list: 4 bass, 4 chords, 3 lead, 3 per drum', () => {
    expect(PATCHES.bass.map((p) => p.id)).toEqual(['deep', 'sub', 'fmOrgan', 'rubber']);
    expect(PATCHES.chords.map((p) => p.id)).toEqual(['deepStab', 'fmKeys', 'organ', 'warmPad']);
    expect(PATCHES.lead.map((p) => p.id)).toEqual(['pluck', 'soft', 'bell']);
    for (const d of DRUM_KINDS) expect(PATCHES[d], d).toHaveLength(3);
  });

  it('keeps the phase 3 ids as defaults, except the riff (lead), which defaults to the pluck', () => {
    expect(defaultPatchSelection()).toEqual({ kick: 'deep', clap: 'house', hats: 'metal', perc: 'house', shaker: 'soft', bass: 'deep', chords: 'deepStab', lead: 'pluck' });
  });

  it('findPatch falls back to the default; patchOptions lists ids and labels', () => {
    expect(findPatch('chords', 'nope')).toBe(DEEP_STAB);
    expect(findPatch('chords', 'organ').id).toBe('organ');
    expect(patchOptions().lead).toEqual(PATCHES.lead.map((p) => ({ id: p.id, label: p.label })));
  });

  it('every bass patch has an upper layer in the small-speaker band', () => {
    for (const p of PATCHES.bass) {
      expect(p.upper.level, p.id).toBeGreaterThan(0);
      expect(p.upper.lowCutHz, p.id).toBeGreaterThanOrEqual(100);
      expect(p.upper.highCutHz, p.id).toBeLessThanOrEqual(800);
      expect(p.upper.lowCutHz).toBeLessThan(p.upper.highCutHz);
      expect(p.upper.partials).toBeGreaterThanOrEqual(3);
    }
    expect(DEEP_BASS.upper.level).toBeGreaterThan(0);
  });

  it('chord patches all have stab and pad envelopes the light and the voices can use', () => {
    for (const p of PATCHES.chords) {
      for (const sp of [0, 0.5, 1]) {
        const e = chordEnvelope(sp, p);
        for (const v of Object.values(e)) expect(Number.isFinite(v), `${p.id} ${sp}`).toBe(true);
        expect(e.attackTauSec).toBeGreaterThan(0);
        expect(e.sustain).toBeGreaterThanOrEqual(0);
        expect(e.sustain).toBeLessThanOrEqual(1);
      }
      expect(p.oscs.length + (p.fm?.length ?? 0), p.id).toBeGreaterThan(1);
    }
  });

  it('riff legato hand-overs: the soft lead glides, plucked and struck sounds retrigger', () => {
    expect(SOFT_LEAD.legato).toBe('glide');
    expect(findPatch('lead', 'pluck').legato).toBe('retrigger');
    expect(findPatch('lead', 'bell').legato).toBe('retrigger');
  });
});

describe('kits', () => {
  it('three kits; deep is exactly the phase 3 drums and the default', () => {
    expect(KITS.map((k) => k.id)).toEqual(['deep', 'punch', 'dusty']);
    expect(DEFAULT_KIT).toBe('deep');
    const def = defaultPatchSelection();
    expect(kitSelection('deep')).toEqual({ kick: def.kick, clap: def.clap, hats: def.hats, perc: def.perc, shaker: def.shaker });
  });

  it('every kit names a real patch for every drum, and every drum patch is in exactly one kit', () => {
    for (const k of KITS) for (const d of DRUM_KINDS) expect(PATCHES[d].some((p) => p.id === k.patches[d]), `${k.id} ${d}`).toBe(true);
    for (const d of DRUM_KINDS) for (const p of PATCHES[d]) expect(KITS.filter((k) => k.patches[d] === p.id), `${d} ${p.id}`).toHaveLength(1);
  });

  it('findKit falls back to the default; kitOptions has labels', () => {
    expect(findKit('nope').id).toBe('deep');
    expect(kitOptions().map((k) => k.label)).toEqual(KITS.map((k) => k.label));
    expect(kitOptions().every((k) => k.label.length > 0 && k.label.length <= 20)).toBe(true);
  });

  it('the pitched voices are not part of a kit', () => {
    for (const k of KITS) for (const p of PITCHED_KINDS) expect(k.patches).not.toHaveProperty(p);
  });
});

describe('FM and upper-layer helpers', () => {
  it('attack index follows velocity by velocityIndex', () => {
    expect(fmAttackIndex({ indexAttack: 2, velocityIndex: 0 }, 0.2)).toBe(2);
    expect(fmAttackIndex({ indexAttack: 2, velocityIndex: 1 }, 0.25)).toBeCloseTo(0.5, 9);
    expect(fmAttackIndex({ indexAttack: 2, velocityIndex: 0.5 }, 0)).toBeCloseTo(1, 9);
    expect(fmAttackIndex({ indexAttack: 2, velocityIndex: 1 }, 1)).toBe(2);
    expect(fmAttackIndex({ indexAttack: 2, velocityIndex: 1 }, NaN)).toBe(0);
  });

  it('upper wave: harmonics 2..n+1 at 1/n with saw signs, no fundamental, no DC', () => {
    const { real, imag } = upperHarmonics(4);
    expect(Array.from(real).every((x) => x === 0)).toBe(true);
    expect(imag[0]).toBe(0);
    expect(imag[1]).toBe(0);
    expect(imag[2]).toBeCloseTo(-1 / 2, 6);
    expect(imag[3]).toBeCloseTo(1 / 3, 6);
    expect(imag[5]).toBeCloseTo(1 / 5, 6);
    expect(imag).toHaveLength(6);
  });
});
