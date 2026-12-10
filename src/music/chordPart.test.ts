import { describe, expect, it } from 'vitest';
import { CHORD_RHYTHMS } from './patterns';
import { allEvents, run } from './testing/run';
import type { MusicEvent, NoteEvent } from './types';

const chordEvents = (events: MusicEvent[]): MusicEvent[] => events.filter((e) => e.layer === 'chords');
const PAD = 1;
const STAB = 0;

describe('chords in the sequencer', () => {
  it('change only at bar lines: the pose at the bar line counts, poses passed mid-bar do not', () => {
    const poses = [1, 3, 5, 9, 7, 15, 2, 0b1010];
    const steps = run(16 * 4, (s, c) => {
      // Pass through several poses inside each bar; the one at step 0 of a bar is 1, 3, 7, 15.
      c.pose = s % 16 === 0 ? [1, 3, 7, 15][s / 16]! : poses[s % poses.length]!;
    });
    const names = [0, 1, 2, 3].map((b) => steps[b * 16]!.status.chord!.name);
    expect(names).toEqual(['Fm9', 'B♭m9', 'C7sus4', 'D♭maj9(♯11)']);
    for (const st of steps) expect(st.status.chord!.name).toBe(names[Math.floor(st.step / 16)]);
    // The queued chord follows the pose immediately.
    expect(steps[18]!.status.queued!.name).not.toBe(steps[18]!.status.chord!.name);
  });

  it('pose 0 rests from the next bar line; context stays on the last chord', () => {
    const steps = run(16 * 3, (s, c) => {
      c.pose = s < 8 ? 3 : 0;
    });
    expect(steps[0]!.status.chord!.name).toBe('B♭m9');
    expect(steps[15]!.status.chord!.name).toBe('B♭m9'); // fist made mid-bar: bar plays out
    expect(steps[16]!.status.chord).toBeNull();
    expect(steps[16]!.status.voicing).toEqual([]);
    expect(steps[16]!.status.context.name).toBe('B♭m9');
    expect(steps[16]!.status.layers.chords).toBe(false);
    expect(chordEvents(allEvents(steps.slice(16)))).toEqual([]);
  });

  it('before any pose the context is the home chord', () => {
    const steps = run(16, () => {}, { pose: 0 });
    expect(steps[0]!.status.chord).toBeNull();
    expect(steps[0]!.status.context.name).toBe('Fm9');
    expect(steps[0]!.status.context.pose).toBe(1);
  });

  it('stabs: several short notes per bar, all ending by the bar line', () => {
    const steps = run(16 * 4, () => {}, { stabPad: STAB });
    const notes = chordEvents(allEvents(steps)) as NoteEvent[];
    expect(notes.every((e) => e.kind === 'note')).toBe(true);
    const voices = steps[0]!.status.voicing.length;
    const hitsPerBar = notes.length / voices / 4;
    expect(hitsPerBar).toBeGreaterThanOrEqual(3);
    for (const n of notes) {
      expect(n.duration).toBeLessThanOrEqual(0.5);
      const barEnd = (Math.floor(n.step / 16) + 1) * 4;
      expect(n.time + n.duration).toBeLessThanOrEqual(barEnd + 1e-9);
    }
  });

  it('stab <-> pad: fewer, longer hits towards the pad end', () => {
    let lastCount = Infinity;
    let lastLen = 0;
    for (let level = 0; level < CHORD_RHYTHMS.length; level++) {
      const stabPad = (level + 0.5) / CHORD_RHYTHMS.length;
      const steps = run(16 * 4, () => {}, { stabPad });
      expect(steps[0]!.status.chordRhythm).toBe(CHORD_RHYTHMS[level]!.name);
      const ev = chordEvents(allEvents(steps));
      const onsets = ev.filter((e) => e.kind === 'note' || e.kind === 'noteOn');
      const voices = steps[0]!.status.voicing.length;
      const count = onsets.length / voices;
      // Length of each sounding note in beats (held pad: until the end of the run).
      const lens = onsets.map((e) => (e.kind === 'note' ? e.duration : 16 - e.time));
      const meanLen = lens.reduce((a, b) => a + b, 0) / lens.length;
      expect(count).toBeLessThanOrEqual(lastCount);
      expect(meanLen).toBeGreaterThan(lastLen);
      lastCount = count;
      lastLen = meanLen;
    }
  });

  it('a held pad on an unchanged chord rings across bar lines without retriggering', () => {
    const steps = run(16 * 4, () => {}, { stabPad: PAD });
    const ev = chordEvents(allEvents(steps));
    const ons = ev.filter((e) => e.kind === 'noteOn');
    expect(ons).toHaveLength(steps[0]!.status.voicing.length);
    expect(ons.every((e) => e.step === 0)).toBe(true);
    expect(ev.filter((e) => e.kind === 'noteOff')).toHaveLength(0);
  });

  it('a pad releases at the bar line when the chord changes or the chords rest', () => {
    const steps = run(16 * 3, (s, c) => {
      c.pose = s < 16 ? 1 : s < 32 ? 3 : 0;
    }, { stabPad: PAD });
    const ev = chordEvents(allEvents(steps));
    const offs = ev.filter((e) => e.kind === 'noteOff');
    const ons = ev.filter((e) => e.kind === 'noteOn');
    expect(new Set(offs.map((e) => e.step))).toEqual(new Set([16, 32]));
    expect(new Set(ons.map((e) => e.step))).toEqual(new Set([0, 16]));
    // Every noteOn has exactly one noteOff, at a bar line.
    expect(offs).toHaveLength(ons.length);
    for (const off of offs) expect(off.time).toBe(off.step / 4);
  });

  it('switching from pad to stabs releases the pad at the bar line', () => {
    const steps = run(32, (s, c) => {
      c.stabPad = s < 16 ? PAD : STAB;
    });
    const ev = chordEvents(allEvents(steps));
    expect(ev.filter((e) => e.kind === 'noteOff').every((e) => e.step === 16)).toBe(true);
    expect(ev.filter((e) => e.kind === 'noteOff').length).toBe(ev.filter((e) => e.kind === 'noteOn').length);
    expect(ev.some((e) => e.kind === 'note' && e.step > 16)).toBe(true);
  });

  it('stabPad and voicing height only change at the bar line', () => {
    const steps = run(32, (s, c) => {
      c.stabPad = s < 5 ? STAB : PAD;
      c.voicingHeight = s < 5 ? 0 : 1;
    });
    expect(steps[15]!.status.chordRhythm).toBe('stabs');
    expect(steps[15]!.status.voicing).toEqual(steps[0]!.status.voicing);
    expect(steps[16]!.status.chordRhythm).toBe('pad');
    const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
    expect(mean(steps[16]!.status.voicing)).toBeGreaterThan(mean(steps[0]!.status.voicing));
  });
});
