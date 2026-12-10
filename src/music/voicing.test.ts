import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_CONFIG } from './config';
import { bassRoot } from './bass';
import { chordForPose } from './harmony';
import { mulberry32 } from './rng';
import { buildChord, chordPcs, mod12 } from './theory';
import { hasMinorNinth, targetCentre, voiceChord, voiceMovement, voicingPcs } from './voicing';

const V = DEFAULT_MUSIC_CONFIG.voicing;
const BASS_MAX = bassRoot(DEFAULT_MUSIC_CONFIG.bass.rootLow + 11) + 12;

describe('voicing helpers', () => {
  it('voiceMovement is 0 for identical voicings and symmetric', () => {
    expect(voiceMovement([60, 64, 67], [60, 64, 67])).toBe(0);
    expect(voiceMovement([60, 64, 67], [60, 65, 69])).toBe(voiceMovement([60, 65, 69], [60, 64, 67]));
    expect(voiceMovement([60, 64, 67], [62, 65, 69])).toBe(5);
  });

  it('hasMinorNinth finds minor 2nds and 9ths but not major 7ths', () => {
    expect(hasMinorNinth([60, 61])).toBe(true);
    expect(hasMinorNinth([60, 73])).toBe(true);
    expect(hasMinorNinth([61, 72])).toBe(false); // major 7th
    expect(hasMinorNinth([64, 67, 71, 72])).toBe(true); // B under C
  });

  it('an 11th chord drops its fifth to fit 5 notes', () => {
    const fm11 = buildChord(5, 1, 3, { degree: 0 });
    expect(chordPcs(fm11)).toHaveLength(6);
    const pcs = voicingPcs(fm11, 5);
    expect(pcs).toHaveLength(5);
    expect(pcs).not.toContain(0); // C, the fifth of F
  });
});

describe('voiceChord', () => {
  it('stays in its band, above the whole bass register, 3-5 notes, chord tones only', () => {
    expect(V.minNote).toBeGreaterThan(BASS_MAX);
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        for (let mask = 1; mask < 16; mask++) {
          const pc = chordForPose(key, mood, 3, mask)!;
          for (const h of [0, 0.3, 0.7, 1]) {
            const v = voiceChord(pc.chord, { height: h, style: pc.voicing, registerShift: pc.registerShift });
            expect(v.length).toBeGreaterThanOrEqual(3);
            expect(v.length).toBeLessThanOrEqual(5);
            expect(Math.min(...v)).toBeGreaterThanOrEqual(V.minNote);
            expect(Math.max(...v)).toBeLessThanOrEqual(V.maxNote);
            expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(V[pc.voicing].maxSpan);
            for (const n of v) expect(chordPcs(pc.chord)).toContain(mod12(n));
            expect([...v].sort((a, b) => a - b)).toEqual(v);
          }
        }
      }
    }
  });

  it('voicing height moves the register up', () => {
    const chord = buildChord(5, 1, 2, { degree: 0 });
    const means = [0, 0.25, 0.5, 0.75, 1].map((h) => {
      const v = voiceChord(chord, { height: h });
      return v.reduce((a, b) => a + b, 0) / v.length;
    });
    for (let i = 1; i < means.length; i++) expect(means[i]!).toBeGreaterThanOrEqual(means[i - 1]!);
    expect(means[4]! - means[0]!).toBeGreaterThan(8);
    for (const h of [0, 0.5, 1]) {
      const v = voiceChord(chord, { height: h });
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      expect(Math.abs(mean - targetCentre(h, 0))).toBeLessThan(4);
    }
  });

  it('same chord + same height + previous voicing = the same notes (a held pad does not move)', () => {
    for (let mask = 1; mask < 16; mask++) {
      const pc = chordForPose(5, 1, 2, mask)!;
      const a = voiceChord(pc.chord, { height: 0.5, style: pc.voicing, registerShift: pc.registerShift });
      let prev = a;
      // Converges within a couple of bars and then holds.
      for (let i = 0; i < 3; i++) prev = voiceChord(pc.chord, { height: 0.5, style: pc.voicing, registerShift: pc.registerShift, previous: prev });
      const again = voiceChord(pc.chord, { height: 0.5, style: pc.voicing, registerShift: pc.registerShift, previous: prev });
      expect(again).toEqual(prev);
      expect(voiceChord(pc.chord, { height: 0.5, style: pc.voicing, registerShift: pc.registerShift, previous: a })).toEqual(a);
    }
  });

  it('bounded voice movement between consecutive chords at a fixed height', () => {
    const rng = mulberry32(3);
    let prev: number[] | null = null;
    let total = 0;
    let count = 0;
    for (let i = 0; i < 400; i++) {
      const key = 5;
      const mood = Math.floor(rng() * 4);
      const mask = 1 + Math.floor(rng() * 15);
      const pc = chordForPose(key, mood, 2, mask)!;
      if (pc.voicing === 'open' || pc.registerShift !== 0) continue;
      const v = voiceChord(pc.chord, { height: 0.5, previous: prev });
      if (prev) {
        const m = voiceMovement(prev, v);
        expect(m, `${prev.join(',')} -> ${v.join(',')}`).toBeLessThanOrEqual(12);
        total += m;
        count++;
      }
      prev = v;
    }
    // On average well under 2 semitones per voice.
    expect(total / count).toBeLessThan(7);
  });

  it('voice leading beats a fresh voicing', () => {
    const fm9 = buildChord(5, 1, 2, { degree: 0 });
    const bbm9 = buildChord(5, 1, 2, { degree: 3 });
    const a = voiceChord(fm9, { height: 0.5 });
    const led = voiceChord(bbm9, { height: 0.5, previous: a });
    const fresh = voiceChord(bbm9, { height: 0.5 });
    expect(voiceMovement(a, led)).toBeLessThanOrEqual(voiceMovement(a, fresh));
  });

  it('a slow height sweep (one step per bar) tracks the target with small steps', () => {
    let devSum = 0;
    let devCount = 0;
    for (let mood = 0; mood < 4; mood++) {
      for (let mask = 1; mask < 16; mask++) {
        const pc = chordForPose(5, mood, 2, mask)!;
        const opts = { style: pc.voicing, registerShift: pc.registerShift };
        let prev = voiceChord(pc.chord, { height: 0, ...opts });
        for (let h = 0.05; h <= 1.0001; h += 0.05) {
          const v = voiceChord(pc.chord, { height: h, previous: prev, ...opts });
          expect(voiceMovement(prev, v), `${pc.chord.name} ${prev.join(',')} -> ${v.join(',')}`).toBeLessThanOrEqual(16);
          const mean = v.reduce((a, b) => a + b, 0) / v.length;
          // The band's edges can hold a chord off the target, so only check where the target fits.
          if (targetCentre(h, pc.registerShift) <= V.maxNote - 9) {
            const dev = Math.abs(mean - targetCentre(h, pc.registerShift));
            expect(dev, `${pc.chord.name} at ${h}`).toBeLessThan(6);
            devSum += dev;
            devCount++;
          }
          prev = v;
        }
      }
    }
    expect(devSum / devCount).toBeLessThan(2);
  });
});
