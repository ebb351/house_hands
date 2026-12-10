import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_CONFIG } from './config';
import { defaultControls, type MusicControls } from './controls';
import { CHORD_RHYTHMS } from './patterns';
import { Sequencer } from './sequencer';
import { allEvents, run } from './testing/run';
import type { MusicEvent, NoteEvent, NoteOffEvent, NoteOnEvent } from './types';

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

describe('chords entering from rest', () => {
  const chordsAt = (steps: ReturnType<typeof run>, step: number): MusicEvent[] => chordEvents(steps[step]!.events);
  const ons = (events: MusicEvent[]): NoteOnEvent[] => events.filter((e): e is NoteOnEvent => e.kind === 'noteOn');
  const offs = (events: MusicEvent[]): NoteOffEvent[] => events.filter((e): e is NoteOffEvent => e.kind === 'noteOff');
  const voices = (events: readonly (NoteOnEvent | NoteOffEvent)[]): number[] => events.map((e) => e.voice).sort((a, b) => a - b);
  const cfg = DEFAULT_MUSIC_CONFIG.chords;
  /** A fist for bar 0 and up to step `at`, then `pose` (and `later.pose` from step `later.at`). */
  const entry = (at: number, base: Partial<MusicControls>, pose = 1, later?: { at: number; pose: number }) =>
    run(16 * 4, (s, c) => {
      c.pose = s < at ? 0 : later && s >= later.at ? later.pose : pose;
    }, base);
  const padVelocity = CHORD_RHYTHMS.find((r) => r.held)!.velocity;

  it('a pose formed mid-bar while resting swells in from that step, voiced as the bar line will voice it', () => {
    const steps = entry(20, { stabPad: PAD });
    for (let s = 16; s < 20; s++) expect(chordsAt(steps, s)).toEqual([]);
    const swell = ons(chordsAt(steps, 20));
    expect(swell.map((e) => e.note)).toEqual(steps[32]!.status.voicing);
    for (const e of swell) {
      expect(e.swell).toBe(true);
      expect(e.velocity).toBeCloseTo(padVelocity * cfg.gain);
      // The entry ramp starts with the swell and runs to the bar line (3 beats away: more than the minimum).
      expect(e.entryBeats).toBeCloseTo(3);
    }
    // Still resting until the bar line: the swell is not the bar's chord, and the bass context has not moved.
    expect(steps[25]!.status.chord).toBeNull();
    expect(steps[32]!.status.chord!.name).toBe('Fm9');
  });

  it('the swell rings on as the pad at the bar line (no retrigger), then behaves as an ordinary pad', () => {
    const steps = entry(20, { stabPad: PAD });
    for (let s = 21; s < 64; s++) expect(chordsAt(steps, s)).toEqual([]);
    expect(offs(chordEvents(allEvents(steps)))).toEqual([]);
    // A later chord change releases them at its bar line like any pad (not quickly).
    const change = entry(20, { stabPad: PAD }, 1, { at: 40, pose: 3 });
    const released = offs(chordsAt(change, 48));
    expect(voices(released)).toEqual(voices(ons(chordsAt(change, 20))));
    expect(released.every((e) => !e.quick)).toBe(true);
  });

  it('a stab rhythm on the bar line releases the swell quickly there and starts its hits (no second ramp)', () => {
    const steps = entry(20, { stabPad: STAB });
    const swell = ons(chordsAt(steps, 20));
    expect(swell).toHaveLength(steps[32]!.status.voicing.length);
    const released = offs(chordsAt(steps, 32));
    expect(voices(released)).toEqual(voices(swell));
    for (const e of released) {
      expect(e.quick).toBe(true);
      expect(e.time).toBe(8);
    }
    const hits = chordEvents(allEvents(steps.slice(32))).filter((e): e is NoteEvent => e.kind === 'note');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((e) => e.entryBeats === undefined)).toBe(true);
  });

  it('follows a pose change during the swell: quick release of the old notes, a new swell without a new ramp', () => {
    const steps = entry(18, { stabPad: PAD }, 1, { at: 24, pose: 3 });
    const first = ons(chordsAt(steps, 18));
    const at24 = chordsAt(steps, 24);
    expect(voices(offs(at24))).toEqual(voices(first));
    expect(offs(at24).every((e) => e.quick)).toBe(true);
    const second = ons(at24);
    expect(second.map((e) => e.note)).toEqual(steps[32]!.status.voicing);
    expect(second.every((e) => e.swell && e.entryBeats === undefined)).toBe(true);
    expect(steps[32]!.status.chord!.name).toBe('B♭m9');
    expect(chordsAt(steps, 32)).toEqual([]);
  });

  it('a fist before the bar line fades the swell out quickly (a tease); the chords keep resting', () => {
    const steps = entry(18, { stabPad: PAD }, 1, { at: 24, pose: 0 });
    const at24 = chordsAt(steps, 24);
    expect(voices(offs(at24))).toEqual(voices(ons(chordsAt(steps, 18))));
    expect(offs(at24).every((e) => e.quick)).toBe(true);
    expect(ons(at24)).toEqual([]);
    expect(steps[32]!.status.chord).toBeNull();
    expect(chordEvents(allEvents(steps.slice(25)))).toEqual([]);
  });

  it('a second swell after a tease starts a fresh ramp', () => {
    const steps = run(48, (s, c) => {
      c.pose = s < 18 ? 0 : s < 22 ? 1 : s < 24 ? 0 : 1;
    }, { stabPad: PAD });
    const again = ons(chordsAt(steps, 24));
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((e) => e.swell && e.entryBeats === cfg.entryBeats)).toBe(true);
  });

  it('no swell with too few steps left: the entry ramp starts with the first notes of the bar instead', () => {
    const late = 32 - cfg.swellMinSteps + 1;
    const steps = entry(late, { stabPad: PAD });
    expect(chordEvents(allEvents(steps.slice(0, 32)))).toEqual([]);
    const bar = ons(chordsAt(steps, 32));
    expect(bar.length).toBeGreaterThan(0);
    expect(bar.every((e) => !e.swell && e.entryBeats === cfg.entryBeats)).toBe(true);
    // A stab rhythm: the bar's first hit carries it (and only that hit).
    const stabs = entry(late, { stabPad: STAB });
    const hits = chordEvents(allEvents(stabs.slice(32))).filter((e): e is NoteEvent => e.kind === 'note');
    const first = hits.filter((e) => e.step === hits[0]!.step);
    expect(first.every((e) => e.entryBeats === cfg.entryBeats)).toBe(true);
    expect(hits.filter((e) => e.entryBeats !== undefined)).toHaveLength(first.length);
  });

  it('the first bar is an entry from rest; chord changes while playing are untouched', () => {
    const steps = run(48, (s, c) => {
      c.pose = s < 20 ? 1 : 3;
    }, { stabPad: STAB });
    const ev = chordEvents(allEvents(steps)) as NoteEvent[];
    const withEntry = ev.filter((e) => e.entryBeats !== undefined);
    expect(withEntry).toHaveLength(steps[0]!.status.voicing.length);
    expect(withEntry.every((e) => e.step === withEntry[0]!.step && e.step < 16)).toBe(true);
    // A pose change mid-bar while playing: no swell, only the bar's stabs.
    expect(ev.every((e) => e.kind === 'note')).toBe(true);
  });

  it('the swell does not change what the bar line voices (voice leading from the last chord is kept)', () => {
    // Play pose 5, rest for a bar (the hand left), come back with pose 3 early or late in the bar.
    const back = (at: number) =>
      run(16 * 5, (s, c) => {
        c.pose = s < 16 ? 5 : s < at ? 0 : 3;
        c.voicingHeight = 0.8;
      }, { stabPad: PAD });
    const early = back(36);
    const late = back(47);
    expect(ons(chordsAt(early, 36)).map((e) => e.note)).toEqual(late[48]!.status.voicing);
    expect(early[48]!.status.voicing).toEqual(late[48]!.status.voicing);
    expect(early[64]!.status.voicing).toEqual(late[64]!.status.voicing);
  });

  it('a voicing height change during the swell re-voices it as the bar line will', () => {
    const steps = run(48, (s, c) => {
      c.pose = s < 18 ? 0 : 1;
      c.voicingHeight = s < 24 ? 0 : 1;
    }, { stabPad: PAD });
    const at24 = chordsAt(steps, 24);
    expect(offs(at24).length).toBeGreaterThan(0);
    expect(ons(at24).map((e) => e.note)).toEqual(steps[32]!.status.voicing);
    expect(chordsAt(steps, 32)).toEqual([]);
  });

  it('no swell across a key or mood change queued for the bar line: the entry waits for the bar line', () => {
    for (const change of [{ key: 7 }, { mood: 3 }]) {
      const steps = run(48, (s, c) => {
        c.pose = s < 20 ? 0 : 1;
        if (s >= 18) Object.assign(c, change);
      }, { stabPad: PAD });
      expect(chordEvents(allEvents(steps.slice(0, 32)))).toEqual([]);
      expect(ons(chordsAt(steps, 32)).every((e) => e.entryBeats === cfg.entryBeats)).toBe(true);
    }
  });

  it('releaseAll closes the swell', () => {
    const seq = new Sequencer();
    const c = { ...defaultControls(), pose: 0, stabPad: PAD };
    for (let s = 0; s < 20; s++) seq.advance(s, c);
    c.pose = 1;
    const started = ons(chordEvents(seq.advance(20, c).events));
    expect(started.length).toBeGreaterThan(0);
    expect(voices(offs(seq.releaseAll(21, c.swing)))).toEqual(voices(started));
  });
});
