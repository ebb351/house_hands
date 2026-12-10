import { describe, expect, it } from 'vitest';
import { popcount4, poseLabel } from '../features/types';
import { CHORD_TABLE, chordEntry, LADDER_POSES, poseFamily } from './chordTable';
import { chordForPose, queuedChord } from './harmony';
import { chordPcs, MOODS, scalePcs, type ChordColour, type Mood } from './theory';
import { hasMinorNinth, voiceChord } from './voicing';

const moods: Mood[] = [0, 1, 2, 3];
const colours: ChordColour[] = [0, 1, 2, 3];

describe('chord-pose table', () => {
  it('has an entry for every mood x mask 1..15 and nothing for the fist', () => {
    for (const m of MOODS) {
      expect(Object.keys(CHORD_TABLE[m.id]).sort()).toHaveLength(15);
      for (let mask = 1; mask < 16; mask++) {
        const e = chordEntry(m.id, mask);
        expect(e, `${m.id} ${poseLabel(mask)}`).toBeTruthy();
        expect(e!.degree).toBeGreaterThanOrEqual(0);
        expect(e!.degree).toBeLessThan(7);
      }
      expect(chordEntry(m.id, 0)).toBeNull();
    }
  });

  it('families follow the finger count', () => {
    expect(poseFamily(0)).toBeNull();
    const counts: Record<string, number> = {};
    for (let mask = 1; mask < 16; mask++) {
      const fam = poseFamily(mask)!;
      counts[fam] = (counts[fam] ?? 0) + 1;
      expect(fam).toBe(['home', 'away', 'tension', 'lift'][popcount4(mask) - 1]);
      expect(chordForPose(5, 1, 2, mask)!.family).toBe(fam);
    }
    expect(counts).toEqual({ home: 4, away: 6, tension: 4, lift: 1 });
  });

  it('ladder poses are the plain core chord of each family', () => {
    expect(Object.values(LADDER_POSES).map(poseLabel)).toEqual(['I...', 'IM..', 'IMR.', 'IMRP']);
    for (const m of MOODS) {
      for (const fam of ['home', 'away', 'tension'] as const) {
        const e = chordEntry(m.id, LADDER_POSES[fam])!;
        expect(e.colourShift ?? 0, `${m.id} ${fam}`).toBe(0);
        expect(e.voicing ?? 'close').toBe('close');
        expect(e.registerShift ?? 0).toBe(0);
      }
      // Home core is the tonic; lift is one big open chord.
      expect(chordEntry(m.id, LADDER_POSES.home)!.degree).toBe(0);
      expect(chordEntry(m.id, LADDER_POSES.lift)!.voicing).toBe('open');
    }
  });

  it('within each family the poses give more than one chord (variety)', () => {
    for (let mi = 0; mi < 4; mi++) {
      for (const count of [1, 2, 3]) {
        const names = new Set<string>();
        for (let mask = 1; mask < 16; mask++) {
          if (popcount4(mask) === count) names.add(chordForPose(5, mi, 2, mask)!.chord.name);
        }
        expect(names.size).toBeGreaterThanOrEqual(count === 2 ? 4 : 2);
      }
    }
  });

  it('every chord tone is in the scale for all keys x moods x colours x poses, and the voicings have no minor-9th clashes', () => {
    for (let key = 0; key < 12; key++) {
      for (const m of moods) {
        const scale = scalePcs(key, m);
        for (const c of colours) {
          for (let mask = 1; mask < 16; mask++) {
            const pc = chordForPose(key, m, c, mask)!;
            for (const p of chordPcs(pc.chord)) expect(scale).toContain(p);
            // No bare diminished triad anywhere.
            expect(pc.chord.name).not.toMatch(/dim$/);
            for (const h of [0, 0.5, 1]) {
              const v = voiceChord(pc.chord, { height: h, style: pc.voicing, registerShift: pc.registerShift });
              expect(hasMinorNinth(v), `${pc.chord.name} ${v.join(',')}`).toBe(false);
              for (const n of v) expect(scale).toContain(n % 12);
            }
          }
        }
      }
    }
  });

  it('queuedChord is a pure lookup from the controls', () => {
    expect(queuedChord({ key: 5, mood: 1, colour: 2, pose: 1 })!.name).toBe('Fm9');
    expect(queuedChord({ key: 5, mood: 1, colour: 2, pose: 0 })).toBeNull();
    expect(queuedChord({ key: 5, mood: 1, colour: 1, pose: 0b0011 })!.name).toBe('B♭m7');
    expect(queuedChord({ key: 5, mood: 1, colour: 2, pose: 0b0011 })!.family).toBe('away');
  });
});
