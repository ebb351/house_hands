import { describe, expect, it } from 'vitest';
import { bassInterval, bassNotes, bassRoot } from './bass';
import { DEFAULT_MUSIC_CONFIG } from './config';
import { BASS_VARIANTS } from './patterns';
import { allEvents, run } from './testing/run';
import { buildChord, mod12 } from './theory';
import type { NoteEvent } from './types';

const LOW = DEFAULT_MUSIC_CONFIG.bass.rootLow;

function barNotes(chord = buildChord(5, 1, 2, { degree: 0 }), variant = 0, intensity = 1, swing = 0.4): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (let s = 0; s < 16; s++) out.push(...bassNotes({ step: 32 + s, swing, intensity, variant, chord }));
  return out;
}

describe('bass', () => {
  it('root sits in E1..D#2', () => {
    for (let pc = 0; pc < 12; pc++) {
      const n = bassRoot(pc);
      expect(mod12(n)).toBe(pc);
      expect(n).toBeGreaterThanOrEqual(28);
      expect(n).toBeLessThanOrEqual(39);
    }
  });

  it('plays only root, fifth, octave and flat seventh, in register, for every key/mood/degree', () => {
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        for (let degree = 0; degree < 7; degree++) {
          const chord = buildChord(key, mood as 0, 2, { degree });
          for (let variant = 0; variant < BASS_VARIANTS.length; variant++) {
            for (const n of barNotes(chord, variant)) {
              const iv = n.note - bassRoot(chord.root);
              expect([0, 7, 10, 12]).toContain(iv);
              expect(n.note).toBeGreaterThanOrEqual(LOW);
              expect(n.note).toBeLessThanOrEqual(LOW + 11 + 12);
            }
          }
        }
      }
    }
  });

  it('fifth and seventh only where they are in the scale', () => {
    const half = buildChord(5, 1, 2, { degree: 1 }); // Gm7b5: no perfect fifth in the scale
    expect(bassInterval('5', half)).toBe(0);
    const maj7 = buildChord(5, 1, 2, { degree: 2 }); // Abmaj7: no b7 in the scale
    expect(bassInterval('7', maj7)).toBe(12);
    const m9 = buildChord(5, 1, 2, { degree: 0 });
    expect(bassInterval('5', m9)).toBe(7);
    expect(bassInterval('7', m9)).toBe(10);
  });

  it('mostly avoids the kick downbeats', () => {
    let on = 0;
    let total = 0;
    for (let variant = 0; variant < BASS_VARIANTS.length; variant++) {
      for (const intensity of [0, 0.5, 1]) {
        for (const n of barNotes(undefined, variant, intensity)) {
          total++;
          if (n.step % 4 === 0) on++;
        }
      }
    }
    expect(on / total).toBeLessThan(0.15);
  });

  it('notes end before the bar line and before the next bass note', () => {
    for (let variant = 0; variant < BASS_VARIANTS.length; variant++) {
      const notes = barNotes(undefined, variant, 1, 1);
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]!;
        expect(n.duration).toBeGreaterThan(0);
        // barNotes plays bar 2 (steps 32..47), which ends at beat 12.
        expect(n.time + n.duration).toBeLessThanOrEqual(12 + 1e-9);
        const next = notes[i + 1];
        if (next) expect(n.time + n.duration).toBeLessThanOrEqual(next.time + 1e-9);
      }
    }
  });

  it('intensity adds notes', () => {
    for (let variant = 0; variant < BASS_VARIANTS.length; variant++) {
      expect(barNotes(undefined, variant, 1).length).toBeGreaterThanOrEqual(barNotes(undefined, variant, 0).length);
    }
  });

  it('follows chord changes at the bar line, not before', () => {
    const steps = run(64, (s, c) => {
      c.pose = s < 20 ? 1 : 0b0011; // home, then iv (pose changes mid-bar 1)
      c.intensity = 1;
    });
    const bass = allEvents(steps).filter((e): e is NoteEvent => e.kind === 'note' && e.layer === 'bass');
    const fRoot = bassRoot(5);
    const bbRoot = bassRoot(10);
    for (const n of bass) {
      const allowed = n.step < 32 ? fRoot : bbRoot;
      expect([0, 7, 10, 12]).toContain(n.note - allowed);
    }
    expect(bass.some((n) => n.step >= 32)).toBe(true);
  });

  it('keeps playing the last chord while the chords rest', () => {
    const steps = run(48, (s, c) => {
      c.pose = s < 16 ? 0b0011 : 0;
    });
    const bass = allEvents(steps).filter((e): e is NoteEvent => e.kind === 'note' && e.layer === 'bass' && e.step >= 16);
    expect(bass.length).toBeGreaterThan(0);
    for (const n of bass) expect([0, 7, 10, 12]).toContain(n.note - bassRoot(10));
    expect(steps[20]!.status.chord).toBeNull();
    expect(steps[20]!.status.context.name).toBe('B♭m9');
  });
});
