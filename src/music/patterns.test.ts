import { describe, expect, it } from 'vitest';
import { BASS_VARIANTS, CHORD_RHYTHMS, DRUM_VARIANTS, FILLS, PHRASE_END_VARIATIONS, RIFF_ARTICULATIONS, RIFF_MOTIFS, type StepPattern } from './patterns';
import { DEFAULT_MUSIC_CONFIG } from './config';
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

  it('riff motifs are well formed: two 16-step bars, aligned strings, rungs 0..7, unique names', () => {
    expect(RIFF_MOTIFS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(RIFF_MOTIFS.map((m) => m.name)).size).toBe(RIFF_MOTIFS.length);
    for (const m of RIFF_MOTIFS) {
      for (let b = 0; b < 2; b++) {
        const where = `${m.name} bar ${b + 1}`;
        expect(m.notes[b], where).toMatch(/^[.0-7]{16}$/);
        expect(m.vel[b], where).toMatch(/^[.1-9]{16}$/);
        expect(m.min[b], where).toMatch(/^[.0-2]{16}$/);
        for (let i = 0; i < 16; i++) {
          const note = m.notes[b]![i] !== '.';
          expect(m.vel[b]![i] !== '.', `${where} step ${i}`).toBe(note);
          expect(m.min[b]![i] !== '.', `${where} step ${i}`).toBe(note);
        }
      }
    }
  });

  it('riff motifs: sparse is a few 8ths, busy adds 16ths, and nothing is a mechanical run', () => {
    for (const m of RIFF_MOTIFS) {
      for (let b = 0; b < 2; b++) {
        const where = `${m.name} bar ${b + 1}`;
        const steps = (level: number): number[] => [...m.min[b]!].flatMap((c, i) => (c !== '.' && Number(c) <= level ? [i] : []));
        const [sparse, medium, busy] = [steps(0), steps(1), steps(2)];
        // Sparse leaves space: 2..4 notes a bar.
        expect(sparse.length, where).toBeGreaterThanOrEqual(2);
        expect(sparse.length, where).toBeLessThanOrEqual(4);
        // Sparse and medium stay on the 8th grid; busy adds 16ths.
        for (const s of medium) expect(s % 2, `${where} step ${s}`).toBe(0);
        expect(medium.length, where).toBeGreaterThan(sparse.length);
        expect(busy.some((s) => s % 2 === 1), where).toBe(true);
        // Busy is never every 16th, and never a straight climb.
        expect(busy.length, where).toBeLessThanOrEqual(12);
        const rungs = busy.map((s) => Number(m.notes[b]![s]));
        expect(rungs.every((r, i) => i === 0 || r > rungs[i - 1]!), where).toBe(false);
      }
      // The two bars are an answer, not a copy.
      expect(m.notes[0], m.name).not.toBe(m.notes[1]);
    }
  });

  it('riff articulations go from short to long (stab to pad), the pad end thinning the density', () => {
    expect(RIFF_ARTICULATIONS.length).toBe(CHORD_RHYTHMS.length);
    for (let i = 1; i < RIFF_ARTICULATIONS.length; i++) {
      expect(RIFF_ARTICULATIONS[i]!.gate).toBeGreaterThan(RIFF_ARTICULATIONS[i - 1]!.gate);
      expect(RIFF_ARTICULATIONS[i]!.thin).toBeGreaterThanOrEqual(RIFF_ARTICULATIONS[i - 1]!.thin);
    }
    expect(RIFF_ARTICULATIONS[0]!.thin).toBe(0);
    expect(RIFF_ARTICULATIONS[RIFF_ARTICULATIONS.length - 1]!.thin).toBeGreaterThan(0);
    const fixed = RIFF_ARTICULATIONS.find((a) => a.name === DEFAULT_MUSIC_CONFIG.riff.fixedArticulation);
    expect(fixed).toMatchObject({ thin: 0 });
  });

  it('phrase-end variations stay on the last beat', () => {
    for (const v of PHRASE_END_VARIATIONS) {
      for (const h of v.hits) expect(h.step).toBeGreaterThanOrEqual(12);
      for (const m of v.mute) expect(m.from).toBeGreaterThanOrEqual(12);
    }
  });
});
