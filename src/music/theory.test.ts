import { describe, expect, it } from 'vitest';
import {
  buildChord,
  chordPcs,
  clashesAbove,
  keyName,
  leadPcs,
  midiName,
  mod12,
  MOODS,
  scalePcs,
  usesFlats,
  type ChordColour,
  type Mood,
} from './theory';

const F = 5;
const moods: Mood[] = [0, 1, 2, 3];
const colours: ChordColour[] = [0, 1, 2, 3];

describe('scales', () => {
  it('mood order is darkest -> brightest: Phrygian, natural minor, Dorian, Mixolydian', () => {
    expect(MOODS.map((m) => m.id)).toEqual(['phrygian', 'aeolian', 'dorian', 'mixolydian']);
    expect(scalePcs(F, 1)).toEqual([5, 7, 8, 10, 0, 1, 3]);
    expect(scalePcs(0, 0)).toEqual([0, 1, 3, 5, 7, 8, 10]);
    expect(scalePcs(0, 2)).toEqual([0, 2, 3, 5, 7, 9, 10]);
    expect(scalePcs(0, 3)).toEqual([0, 2, 4, 5, 7, 9, 10]);
    // Brighter = more raised notes: the interval sums grow with the mood.
    const sums = MOODS.map((m) => m.scale.reduce((a, b) => a + b, 0));
    for (let i = 1; i < sums.length; i++) expect(sums[i]!).toBeGreaterThan(sums[i - 1]!);
  });

  it('each lead pentatonic is a 5-note subset of its mood scale, containing the tonic', () => {
    for (const key of [0, 5, 11]) {
      for (const m of moods) {
        const lead = leadPcs(key, m);
        expect(new Set(lead).size).toBe(5);
        expect(lead).toContain(key);
        for (const pc of lead) expect(scalePcs(key, m)).toContain(pc);
      }
    }
  });
});

describe('spelling', () => {
  it('uses the parent key signature', () => {
    expect(keyName(F, 1)).toBe('F');
    expect(usesFlats(F, 1)).toBe(true); // F minor: 4 flats
    expect(usesFlats(4, 1)).toBe(false); // E minor: 1 sharp
    expect(keyName(6, 1)).toBe('F♯'); // F# minor, not Gb minor
    expect(keyName(1, 1)).toBe('C♯'); // C# minor
    expect(keyName(3, 1)).toBe('E♭'); // Eb minor
    expect(keyName(10, 1)).toBe('B♭'); // Bb minor
    expect(keyName(1, 3)).toBe('D♭'); // Db Mixolydian (parent Gb)
    expect(keyName(2, 2)).toBe('D'); // D Dorian: no accidentals
    expect(midiName(60, true)).toBe('C4');
    expect(midiName(68, true)).toBe('A♭4');
    expect(midiName(68, false)).toBe('G♯4');
  });
});

describe('buildChord', () => {
  const name = (key: number, mood: Mood, colour: ChordColour, degree: number, sus?: 'sus2' | 'sus4'): string =>
    buildChord(key, mood, colour, { degree, ...(sus ? { sus } : {}) }).name;

  it('stacks thirds by colour', () => {
    expect([0, 1, 2, 3].map((c) => name(F, 1, c as ChordColour, 0))).toEqual(['Fm', 'Fm7', 'Fm9', 'Fm11']);
    expect(name(F, 1, 1, 2)).toBe('A♭maj7');
    expect(name(F, 1, 1, 6)).toBe('E♭7');
    expect(name(F, 2, 2, 3)).toBe('B♭9');
    expect(name(F, 3, 2, 0)).toBe('F9');
  });

  it('drops or replaces avoid notes', () => {
    // Phrygian tonic: the 9th would be b9 -> replaced by the 11th.
    expect(name(F, 0, 2, 0)).toBe('Fm7(11)');
    // Major chord: the 11th would sit a semitone above the 3rd -> 13th instead.
    expect(name(F, 1, 3, 2)).toBe('A♭maj13');
    expect(name(F, 3, 3, 0)).toBe('F13');
    // Lydian chord keeps its #11.
    expect(name(F, 1, 3, 5)).toBe('D♭maj9(♯11)');
    // Half-diminished: b9 dropped, 11th added.
    expect(name(F, 1, 2, 1)).toBe('Gm7♭5(11)');
  });

  it('never leaves a diminished triad bare', () => {
    expect(name(F, 1, 0, 1)).toBe('Gm7♭5');
    expect(name(F, 3, 0, 2)).toBe('Am7♭5');
  });

  it('sus chords, and a sus that would clash is ignored', () => {
    expect(name(F, 1, 1, 4, 'sus4')).toBe('C7sus4');
    expect(name(F, 1, 2, 0, 'sus4')).toBe('F9sus4');
    expect(name(F, 1, 0, 0, 'sus2')).toBe('Fsus2');
    // Phrygian tonic: the 2nd is a semitone -> sus2 ignored.
    expect(name(F, 0, 1, 0, 'sus2')).toBe('Fm7');
    // Aeolian VI: the 4th is augmented -> sus4 ignored.
    expect(name(F, 1, 1, 5, 'sus4')).toBe('D♭maj7');
  });

  it('every chord tone is in the scale and no tone clashes a minor 9th above a lower one, for every key/mood/colour/degree', () => {
    for (let key = 0; key < 12; key++) {
      for (const m of moods) {
        const scale = scalePcs(key, m);
        for (const c of colours) {
          for (let d = 0; d < 7; d++) {
            for (const sus of [undefined, 'sus2', 'sus4'] as const) {
              const chord = buildChord(key, m, c, { degree: d, ...(sus ? { sus } : {}) });
              const pcs = chordPcs(chord);
              expect(new Set(pcs).size).toBe(pcs.length);
              expect(pcs.length).toBeGreaterThanOrEqual(3);
              expect(pcs.length).toBeLessThanOrEqual(6);
              for (const pc of pcs) expect(scale).toContain(pc);
              // In stacking order, no tone is a semitone above a tone stacked below it.
              const stacked = [...chord.tones].sort((a, b) => a.interval - b.interval);
              for (let i = 0; i < stacked.length; i++) {
                const lower = stacked.slice(0, i).map((t) => t.pc);
                expect(clashesAbove(stacked[i]!.pc, lower)).toBe(false);
              }
              expect(mod12(chord.root - key)).toBe(MOODS[m]!.scale[d]);
              expect(chord.name.length).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });
});
