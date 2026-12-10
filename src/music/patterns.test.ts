import { describe, expect, it } from 'vitest';
import { BASS_VARIANTS, CHORD_RHYTHMS, DRUM_VARIANTS, FILLS, PHRASE_END_VARIATIONS, type StepPattern } from './patterns';
import { DRUM_LAYERS } from './types';

function checkStepPattern(p: StepPattern, where: string): void {
  expect(p.vel, where).toHaveLength(16);
  expect(p.min, where).toHaveLength(16);
  expect(p.vel, where).toMatch(/^[.1-9]{16}$/);
  expect(p.min, where).toMatch(/^[.0-9]{16}$/);
  for (let i = 0; i < 16; i++) expect(p.vel[i] === '.', `${where} step ${i}`).toBe(p.min[i] === '.');
  if (p.sound) {
    expect(p.sound, where).toMatch(/^[.0-2]{16}$/);
    for (let i = 0; i < 16; i++) expect(p.sound[i] === '.', `${where} sound ${i}`).toBe(p.vel[i] === '.');
  }
}

describe('pattern data', () => {
  it('drum variants are well formed', () => {
    expect(DRUM_VARIANTS.length).toBeGreaterThanOrEqual(3);
    for (const v of DRUM_VARIANTS) for (const l of DRUM_LAYERS) checkStepPattern(v.layers[l], `${v.name}.${l}`);
  });

  it('every variant keeps four on the floor at intensity 0 and the clap on 2 and 4', () => {
    for (const v of DRUM_VARIANTS) {
      for (const s of [0, 4, 8, 12]) expect(v.layers.kick.min[s], v.name).toBe('0');
      for (const s of [4, 12]) expect(v.layers.clap.min[s], v.name).toBe('0');
      for (const s of [2, 10]) expect(v.layers.hatOpen.min[s], v.name).toBe('0'); // off-beat open hat
    }
  });

  it('bass variants are well formed, one per drum variant', () => {
    expect(BASS_VARIANTS.length).toBe(DRUM_VARIANTS.length);
    for (const b of BASS_VARIANTS) {
      expect(b.notes).toMatch(/^[.R5O7]{16}$/);
      expect(b.vel).toMatch(/^[.1-9]{16}$/);
      expect(b.min).toMatch(/^[.0-9]{16}$/);
      expect(b.len).toMatch(/^[.1-9]{16}$/);
      for (let i = 0; i < 16; i++) {
        const hit = b.notes[i] !== '.';
        expect(b.vel[i] !== '.', `${b.name} ${i}`).toBe(hit);
        expect(b.min[i] !== '.', `${b.name} ${i}`).toBe(hit);
        expect(b.len[i] !== '.', `${b.name} ${i}`).toBe(hit);
      }
    }
  });

  it('chord rhythms go from short and many to long and few, ending in a held pad', () => {
    let lastHits = Infinity;
    let lastLen = 0;
    for (const r of CHORD_RHYTHMS) {
      const hits = r.bars.flat();
      for (const [s, len] of hits) {
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThan(16);
        expect(len).toBeGreaterThan(0);
      }
      const perBar = hits.length / r.bars.length;
      const meanLen = hits.reduce((a, [, l]) => a + l, 0) / hits.length;
      expect(perBar, r.name).toBeLessThanOrEqual(lastHits);
      expect(meanLen, r.name).toBeGreaterThanOrEqual(lastLen);
      lastHits = perBar;
      lastLen = meanLen;
    }
    expect(CHORD_RHYTHMS[0]!.held).toBe(false);
    expect(CHORD_RHYTHMS[CHORD_RHYTHMS.length - 1]!.held).toBe(true);
    expect(CHORD_RHYTHMS.filter((r) => r.held)).toHaveLength(1);
  });

  it('fills are well formed: five named fills, 16-step hit strings, mutes inside the bar', () => {
    expect(FILLS).toHaveLength(5);
    expect(new Set(FILLS.map((f) => f.name)).size).toBe(FILLS.length);
    for (const f of FILLS) {
      expect(Object.keys(f.hits).length, f.name).toBeGreaterThan(0);
      for (const [layer, h] of Object.entries(f.hits)) {
        const where = `${f.name}.${layer}`;
        expect(DRUM_LAYERS as readonly string[], where).toContain(layer);
        expect(h.vel, where).toMatch(/^[.1-9]{16}$/);
        if (layer === 'perc') {
          expect(h.sound, where).toBeDefined();
          expect(h.sound, where).toMatch(/^[.0-2]{16}$/);
          for (let i = 0; i < 16; i++) expect(h.sound![i] === '.', `${where} sound ${i}`).toBe(h.vel[i] === '.');
        } else {
          expect(h.sound, where).toBeUndefined();
        }
      }
      for (const [layer, from] of Object.entries(f.mute)) {
        expect([...DRUM_LAYERS, 'bass'] as string[], f.name).toContain(layer);
        expect(Number.isInteger(from) && from >= 0 && from <= 15, `${f.name} mute ${layer}`).toBe(true);
      }
    }
  });

  it('the first fill is the clap roll, with the hit positions of the original procedural fill', () => {
    const f = FILLS[0]!;
    expect(f.name).toBe('clap roll');
    const at = (s: string): number[] => [...s].flatMap((c, i) => (c === '.' ? [] : [i]));
    expect(at(f.hits.clap!.vel)).toEqual([0, 4, 6, 8, 10, 11, 12, 13, 14, 15]);
    expect(at(f.hits.perc!.vel)).toEqual([9, 11, 13, 15]);
    expect(f.hits.perc!.sound).toBe('.........2.2.1.1');
    expect(f.mute).toEqual({ clap: 0, perc: 0, hatClosed: 12, hatOpen: 12 });
  });

  it('phrase-end variations stay on the last beat', () => {
    for (const v of PHRASE_END_VARIATIONS) {
      for (const h of v.hits) expect(h.step).toBeGreaterThanOrEqual(12);
      for (const m of v.mute) expect(m.from).toBeGreaterThanOrEqual(12);
    }
  });
});
