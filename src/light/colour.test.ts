import { describe, expect, it } from 'vitest';
import { buildChord, MOODS, mod12, scalePcs, type Mood } from '../music/theory';
import { DEFAULT_LIGHT_CONFIG } from './config';
import { cssOklch, fifthsPosition, inWarmGap, moodLightness, noteColour, positionHue } from './colour';

const P = DEFAULT_LIGHT_CONFIG.palette;

describe('line-of-fifths palette', () => {
  it('the key note is the home hue (cyan) in every key', () => {
    for (let key = 0; key < 12; key++) {
      expect(fifthsPosition(key, key)).toBe(0);
      expect(noteColour(key, key, 1).h).toBe(P.homeHue);
    }
    expect(P.homeHue).toBeCloseTo(208, 0);
  });

  it('positions: +1 = a fifth up, -1 = a fifth down, folded to -5..+6', () => {
    expect(fifthsPosition(7, 0)).toBe(1); // G in C
    expect(fifthsPosition(5, 0)).toBe(-1); // F in C
    expect(fifthsPosition(2, 0)).toBe(2);
    expect(fifthsPosition(1, 0)).toBe(-5);
    expect(fifthsPosition(6, 0)).toBe(6);
    const all = Array.from({ length: 12 }, (_, pc) => fifthsPosition(pc, 3)).sort((a, b) => a - b);
    expect(all).toEqual([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6]);
  });

  it('flat side runs blue -> violet -> magenta -> pink, sharp side teal -> green -> yellow-green', () => {
    expect(positionHue(-1)).toBeGreaterThan(P.homeHue);
    expect(positionHue(-5)).toBeCloseTo(343, 0);
    expect(positionHue(1)).toBeLessThan(P.homeHue);
    expect(positionHue(4)).toBeCloseTo(100, 0);
  });

  it('every scale note of all four moods in every key stays out of the reserved warm gap', () => {
    for (let key = 0; key < 12; key++) {
      for (let m = 0; m < MOODS.length; m++) {
        for (const pc of scalePcs(key, m as Mood)) {
          const c = noteColour(pc, key, m);
          expect(inWarmGap(c.h), `key ${key} mood ${m} pc ${pc} hue ${c.h}`).toBe(false);
        }
      }
    }
  });

  it('even out-of-scale notes are clamped out of the warm gap; the kick red and percussion amber are in it', () => {
    for (let pc = 0; pc < 12; pc++) expect(inWarmGap(noteColour(pc, 0, 0).h)).toBe(false);
    expect(inWarmGap(DEFAULT_LIGHT_CONFIG.colours.kick.h)).toBe(true);
    expect(inWarmGap(DEFAULT_LIGHT_CONFIG.colours.perc.h)).toBe(true);
  });

  it('a minor third lands on the cool (flat) side of its root, a major third on the warm (sharp) side', () => {
    for (let root = 0; root < 12; root++) {
      const key = mod12(root + 5);
      // Hue grows towards the flat side (blue, violet) and falls towards the sharp side (green).
      expect(fifthsPosition(root + 3, key) - fifthsPosition(root, key)).toBe(-3);
      expect(fifthsPosition(root + 4, key) - fifthsPosition(root, key)).toBe(4);
    }
    // In F minor: A♭ (minor third of F) is cooler than F, A (major third, only in other keys) warmer.
    expect(noteColour(8, 5, 1).h).toBeGreaterThan(noteColour(5, 5, 1).h);
    expect(noteColour(9, 5, 3).h).toBeLessThan(noteColour(5, 5, 3).h);
  });

  it("an m11 chord's notes are six consecutive fifths positions", () => {
    for (let key = 0; key < 12; key++) {
      const chord = buildChord(key, 1, 3, { degree: 0 });
      expect(chord.name.endsWith('m11')).toBe(true);
      const pos = chord.tones.map((t) => fifthsPosition(t.pc, key)).sort((a, b) => a - b);
      expect(pos).toHaveLength(6);
      for (let i = 1; i < pos.length; i++) expect((pos[i] as number) - (pos[i - 1] as number)).toBe(1);
    }
  });

  it('mood sets the lightness, darkest 0.62 .. brightest 0.80; voicing height tints lighter', () => {
    expect([0, 1, 2, 3].map((m) => moodLightness(m))).toEqual([0.62, 0.68, 0.74, 0.8]);
    const plain = noteColour(5, 5, 1, 0);
    const tinted = noteColour(5, 5, 1, 1);
    expect(tinted.l).toBeGreaterThan(plain.l);
    expect(tinted.c).toBeLessThan(plain.c);
    expect(tinted.h).toBe(plain.h);
  });

  it('formats CSS oklch() with alpha', () => {
    expect(cssOklch({ l: 0.62, c: 0.25, h: 27 }, 0.5)).toBe('oklch(0.620 0.250 27.0 / 0.500)');
    expect(cssOklch({ l: 0.5, c: 0.1, h: 200 }, 2)).toContain('/ 1.000');
  });
});
