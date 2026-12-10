import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_CONFIG } from './config';
import type { MusicControls } from './controls';
import { RIFF_ARTICULATIONS, RIFF_MOTIFS } from './patterns';
import {
  adjacentMotifHit,
  chordToneRung,
  motifHit,
  pickMotif,
  RIFF_DENSITY_LABELS,
  riffArticulation,
  riffDensityValue,
  riffDensityZone,
  riffFloor,
  riffLadder,
} from './riff';
import { allEvents, run, type RunStep } from './testing/run';
import { leadPcs, mod12, type Mood } from './theory';
import { stepInBar } from './time';
import type { MusicEvent, NoteOffEvent, NoteOnEvent } from './types';

const R = DEFAULT_MUSIC_CONFIG.riff;
const riffEvents = (steps: readonly RunStep[]): (NoteOnEvent | NoteOffEvent)[] =>
  allEvents(steps).filter((e): e is NoteOnEvent | NoteOffEvent => e.layer === 'lead' && (e.kind === 'noteOn' || e.kind === 'noteOff'));
const ons = (steps: readonly RunStep[]): NoteOnEvent[] => riffEvents(steps).filter((e): e is NoteOnEvent => e.kind === 'noteOn');

/** Sounding length (beats) of every riff note that ends on its own (not handed over legato). */
function lengths(steps: readonly RunStep[]): number[] {
  const start = new Map<number, number>();
  const out: number[] = [];
  for (const e of riffEvents(steps)) {
    if (e.kind === 'noteOn') start.set(e.voice, e.time);
    else if (!e.legato) out.push(e.time - (start.get(e.voice) as number));
  }
  return out;
}

describe('riff helpers', () => {
  it('density zones: three equal slices; the panel values sit in the middle of each', () => {
    expect(RIFF_DENSITY_LABELS).toEqual(['sparse', 'medium', 'busy']);
    expect([0, 0.33, 0.34, 0.66, 0.67, 1].map(riffDensityZone)).toEqual([0, 0, 1, 1, 2, 2]);
    for (let i = 0; i < 3; i++) expect(riffDensityZone(riffDensityValue(i))).toBe(i);
    expect(riffDensityValue(1)).toBeCloseTo(0.5, 9);
  });

  it('articulation: stab <-> pad picks short to long when following the roll, else the fixed medium one', () => {
    expect(riffArticulation(0, true).name).toBe('pluck');
    expect(riffArticulation(1, true).name).toBe('held');
    for (const sp of [0, 0.3, 0.6, 1]) expect(riffArticulation(sp, false)).toEqual({ name: 'medium', gate: 2, thin: 0 });
  });

  it('floor: just above the voicing top, clamped to the band; ladder: the pool pitch classes over the span', () => {
    expect(riffFloor([60, 64, 67])).toBe(68);
    expect(riffFloor([48, 55])).toBe(R.floorLow);
    expect(riffFloor([70, 77, 84])).toBe(R.floorHigh);
    expect(riffFloor([])).toBe(R.floorLow);
    const ladder = riffLadder(68, [5, 8, 0, 3, 10]);
    expect(ladder[0]).toBe(68);
    expect(ladder[ladder.length - 1]!).toBeLessThanOrEqual(68 + R.span);
    for (const n of ladder) expect([5, 8, 0, 3, 10]).toContain(mod12(n));
  });

  it('every motif rung exists on every ladder: 8+ rungs for any key, mood and chord', () => {
    const maxRung = Math.max(...RIFF_MOTIFS.flatMap((m) => [...m.notes.join('')].filter((c) => c !== '.').map(Number)));
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        // The thinnest pool: the lead pentatonic alone (a triad inside it adds nothing).
        for (const floor of [R.floorLow, R.floorHigh]) expect(riffLadder(floor, leadPcs(key, mood as Mood)).length).toBeGreaterThan(maxRung);
      }
    }
  });

  it('chordToneRung: the nearest chord tone in rungs; a tie goes the way the motif moves', () => {
    // F Ab C chord tones on a ladder F G Ab Bb C Eb.
    const ladder = [65, 67, 68, 70, 72, 75];
    const fm = [5, 8, 0];
    expect(chordToneRung(ladder, 4, fm, 1)).toBe(72); // C is a chord tone itself
    expect(chordToneRung(ladder, 3, fm, 1)).toBe(72); // Bb, moving up -> C
    expect(chordToneRung(ladder, 3, fm, -1)).toBe(68); // Bb, moving down -> Ab
    expect(chordToneRung(ladder, 3, fm, 0)).toBe(68); // no direction: down
    expect(chordToneRung(ladder, 5, fm, 1)).toBe(72); // Eb at the top: only below
    expect(chordToneRung(ladder, 9, fm, 1)).toBe(72); // past the top: clamped first
    expect(chordToneRung(ladder, 3, [1], 1)).toBe(70); // no chord tone: the rung itself
  });

  it('motif hits are nested by density; the neighbouring playing notes are found either way', () => {
    for (const m of RIFF_MOTIFS) {
      for (let half = 0; half < 2; half++) {
        for (let s = 0; s < 16; s++) {
          for (let d = 0; d < 2; d++) if (motifHit(m, half, s, d)) expect(motifHit(m, half, s, d + 1), m.name).toEqual(motifHit(m, half, s, d));
        }
      }
    }
    const hook = RIFF_MOTIFS.find((m) => m.name === 'hook')!;
    expect(motifHit(hook, 0, 0, 2)).toBeNull();
    expect(adjacentMotifHit(hook, 0, 0, 0, 1)).toEqual({ rung: 3, velocity: 8 / 9 });
    // Past either end of the 2 bars it wraps round.
    expect(adjacentMotifHit(hook, 1, 15, 0, 1)).toEqual(motifHit(hook, 0, 2, 0));
    expect(adjacentMotifHit(hook, 0, 2, 0, -1)).toEqual(motifHit(hook, 1, 10, 0));
  });

  it('pickMotif: seeded, never the previous one, every motif reachable', () => {
    for (let prev = 0; prev < RIFF_MOTIFS.length; prev++) {
      const seen = new Set<number>();
      for (let phrase = 0; phrase < 300; phrase++) {
        const k = pickMotif(3, phrase, prev);
        expect(k).not.toBe(prev);
        expect(pickMotif(3, phrase, prev)).toBe(k);
        seen.add(k);
      }
      expect(seen.size).toBe(RIFF_MOTIFS.length - 1);
    }
    expect(new Set(Array.from({ length: 200 }, (_, p) => pickMotif(1, p, null))).size).toBe(RIFF_MOTIFS.length);
  });
});

describe('riff in the sequencer', () => {
  it('starts on the very step the thumb goes out, and stops on the step it goes in', () => {
    for (const out of [3, 5, 17, 42]) {
      const steps = run(96, (s, c) => {
        c.leadOn = s >= out && s < out + 30;
      });
      const ev = riffEvents(steps);
      expect(ev[0]!.kind).toBe('noteOn');
      expect(ev[0]!.step).toBe(out);
      // Thumb in: the sounding note (if any) is released on that step; nothing after it.
      const after = ev.filter((e) => e.step >= out + 30);
      expect(after.every((e) => e.kind === 'noteOff' && e.step === out + 30 && !e.legato)).toBe(true);
      expect(steps[out]!.status.layers.lead).toBe(true);
      expect(steps[out + 30]!.status.layers.lead).toBe(false);
      expect(steps[out + 30]!.status.leadNote).toBeNull();
    }
  });

  it('thumb in releases a long note at once', () => {
    const steps = run(40, (s, c) => {
      c.leadOn = s >= 16 && s < 18;
    }, { stabPad: 1, riffDensity: 0 });
    const ev = riffEvents(steps);
    expect(ev.map((e) => `${e.kind}@${e.step}`)).toEqual(['noteOn@16', 'noteOff@18']);
  });

  it('the entry note off the motif grid is a chord tone of the context', () => {
    // 'hook' has nothing on step 1; enter there.
    const steps = run(20, (s, c) => {
      c.leadOn = s >= 1;
    }, {}, { seed: 1 });
    const first = ons(steps)[0]!;
    expect(first.step).toBe(1);
    expect(steps[1]!.status.context.pcs).toContain(mod12(first.note));
  });

  it('every note is in the lead pentatonic or the context chord, and strong beats are chord tones: all keys, moods and poses', () => {
    let notes = 0;
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        // 16 bars: every pose 0..15 at a bar line (0 = chords rest), busy, short notes.
        const steps = run(16 * 16, (s, c) => {
          c.pose = Math.floor(s / 16) % 16;
          c.colour = Math.floor(s / 64) % 4;
        }, { key, mood, leadOn: true, riffDensity: 1, stabPad: 0 }, { seed: key * 4 + mood + 1 });
        for (const st of steps) {
          const pool = new Set([...leadPcs(key, mood as Mood), ...st.status.context.pcs]);
          for (const e of st.events) {
            if (e.layer !== 'lead' || e.kind !== 'noteOn') continue;
            notes++;
            expect(pool.has(mod12(e.note)), `${e.note} key ${key} mood ${mood} bar ${st.status.bar}`).toBe(true);
            if (R.strongSteps.includes(stepInBar(e.step))) expect(st.status.context.pcs, `strong ${e.step}`).toContain(mod12(e.note));
          }
        }
      }
    }
    expect(notes).toBeGreaterThan(12 * 4 * 16 * 6);
  });

  it('register follows the voicing: above its top, and higher with the hand', () => {
    const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    const at = (voicingHeight: number): { steps: RunStep[]; notes: number[] } => {
      const steps = run(16 * 8, () => {}, { leadOn: true, riffDensity: 1, voicingHeight });
      return { steps, notes: ons(steps).map((e) => e.note) };
    };
    const low = at(0);
    const high = at(1);
    for (const r of [low, high]) {
      for (const st of r.steps) {
        const top = Math.max(...st.status.voicing);
        for (const e of st.events) if (e.layer === 'lead' && e.kind === 'noteOn') expect(e.note).toBeGreaterThanOrEqual(Math.min(top + 1, R.floorHigh));
      }
    }
    expect(mean(high.notes) - mean(low.notes)).toBeGreaterThan(6);
  });

  it('while the chords rest, the register follows the hand height over the context chord', () => {
    const notes = (voicingHeight: number): number[] => ons(run(16 * 4, () => {}, { pose: 0, leadOn: true, riffDensity: 1, voicingHeight })).map((e) => e.note);
    const low = notes(0);
    const high = notes(1);
    expect(low.length).toBeGreaterThan(0);
    expect(Math.min(...high)).toBeGreaterThan(Math.min(...low));
  });

  it('density: busier zones only add notes (sparse on the 8th grid), more notes per bar', () => {
    const onsets = (zone: number): Set<number> => new Set(ons(run(16 * 16, () => {}, { leadOn: true, riffDensity: riffDensityValue(zone), stabPad: 0 })).map((e) => e.step));
    const [sparse, medium, busy] = [onsets(0), onsets(1), onsets(2)];
    for (const s of sparse) expect(medium.has(s)).toBe(true);
    for (const s of medium) expect(busy.has(s)).toBe(true);
    // The very first note is the entry note (step 0 is a downbeat anyway); everything else follows the motif grid.
    for (const s of sparse) expect(s % 2).toBe(0);
    expect(sparse.size).toBeLessThan(medium.size);
    expect(medium.size).toBeLessThan(busy.size);
    expect([...busy].some((s) => s % 2 === 1)).toBe(true);
  });

  it('note length follows stab <-> pad while riffFollowsRoll; fixed medium when off', () => {
    const lens = (stabPad: number, riffFollowsRoll: boolean): number[] => lengths(run(16 * 8, () => {}, { leadOn: true, riffDensity: 0, stabPad, riffFollowsRoll }));
    const mx = (xs: number[]): number => Math.max(...xs);
    const pluck = lens(0, true);
    const held = lens(1, true);
    expect(mx(pluck)).toBeLessThanOrEqual(RIFF_ARTICULATIONS[0]!.gate / 4 + 1e-9);
    expect(mx(held)).toBeGreaterThan(mx(pluck) * 3);
    const fixedStab = lens(0, false);
    const fixedPad = lens(1, false);
    expect(fixedStab).toEqual(fixedPad);
    expect(mx(fixedStab)).toBeCloseTo(2 / 4, 9);
  });

  it('the pad end thins the density (long notes are not crowded)', () => {
    const count = (stabPad: number): number => ons(run(16 * 8, () => {}, { leadOn: true, riffDensity: 1, stabPad })).length;
    expect(count(1)).toBeLessThan(count(0));
  });

  it('long notes hand over legato on a pitch change, re-strike on a repeat; nothing rings past the bar line', () => {
    const steps = run(16 * 16, () => {}, { leadOn: true, riffDensity: 0.5, stabPad: 1 });
    const ev = riffEvents(steps);
    let handovers = 0;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i]!;
      if (e.kind === 'noteOff' && e.legato) {
        const next = ev[i + 1] as NoteOnEvent;
        expect(next.kind === 'noteOn' && next.legato && next.time === e.time && next.glideFrom === e.note && next.note !== e.note).toBe(true);
        handovers++;
      }
      if (e.kind === 'noteOn' && !e.legato) expect(e.glideFrom).toBeNull();
    }
    expect(handovers).toBeGreaterThan(0);
    const start = new Map<number, number>();
    for (const e of ev) {
      if (e.kind === 'noteOn') start.set(e.voice, e.step);
      else expect(e.time).toBeLessThanOrEqual((Math.floor((start.get(e.voice) as number) / 16) + 1) * 4 + 1e-9);
    }
  });

  it('the motif changes every phrase, never to the same one, and holds within a phrase', () => {
    const steps = run(16 * 8 * 12, () => {}, {}, { seed: 9 });
    const perPhrase: string[] = [];
    for (const st of steps) {
      if (st.status.barInPhrase === 0 && st.status.stepInBar === 0) perPhrase.push(st.status.riffMotif);
      else expect(st.status.riffMotif).toBe(perPhrase[perPhrase.length - 1]);
    }
    expect(perPhrase).toHaveLength(12);
    for (let i = 1; i < perPhrase.length; i++) expect(perPhrase[i]).not.toBe(perPhrase[i - 1]);
    expect(new Set(perPhrase).size).toBeGreaterThan(2);
  });

  it('is deterministic for a seed (events depend only on seed and control history)', () => {
    const walk = (s: number, c: MusicControls): void => {
      c.leadOn = s % 48 < 36;
      c.riffDensity = ((s >> 5) % 3) / 2;
      c.stabPad = ((s >> 6) % 5) / 4;
      c.pose = 1 + ((s >> 4) % 15);
    };
    const a = riffEvents(run(16 * 40, walk, {}, { seed: 7 }));
    const b = riffEvents(run(16 * 40, walk, {}, { seed: 7 }));
    const c = riffEvents(run(16 * 40, walk, {}, { seed: 8 }));
    expect(a.length).toBeGreaterThan(100);
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('every riff event lies within its own step', () => {
    const ev: MusicEvent[] = riffEvents(run(16 * 16, (s, c) => {
      c.leadOn = s % 37 < 30;
      c.stabPad = (s % 64) / 63;
      c.swing = 0.8;
    }, { riffDensity: 1 }));
    for (const e of ev) {
      expect(e.time).toBeGreaterThanOrEqual(e.step / 4 - 1e-12);
      expect(e.time).toBeLessThan((e.step + 1) / 4);
    }
  });
});
