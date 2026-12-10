import { describe, expect, it } from 'vitest';
import { defaultControls, type MusicControls } from './controls';
import { queuedChord } from './harmony';
import { mulberry32 } from './rng';
import { FILLS } from './patterns';
import { pickFill, Sequencer } from './sequencer';
import { allEvents, ALL_LAYERS_ON, run } from './testing/run';
import type { MusicEvent } from './types';

/** A busy control history driven by a seeded walk (fills included). */
function busy(seed: number) {
  const rng = mulberry32(seed);
  return (s: number, c: MusicControls, seq: Sequencer): void => {
    if (rng() < 0.08) c.pose = Math.floor(rng() * 16);
    if (rng() < 0.02) c.mood = Math.floor(rng() * 4);
    if (rng() < 0.02) c.key = Math.floor(rng() * 12);
    if (rng() < 0.02) c.colour = Math.floor(rng() * 4);
    c.intensity = Math.min(1, Math.max(0, c.intensity + (rng() - 0.5) * 0.1));
    c.variant = Math.min(1, Math.max(0, c.variant + (rng() - 0.5) * 0.1));
    c.stabPad = Math.min(1, Math.max(0, c.stabPad + (rng() - 0.5) * 0.1));
    c.voicingHeight = Math.min(1, Math.max(0, c.voicingHeight + (rng() - 0.5) * 0.1));
    c.riffDensity = Math.min(1, Math.max(0, c.riffDensity + (rng() - 0.5) * 0.15));
    if (rng() < 0.05) c.leadOn = !c.leadOn;
    if (rng() < 0.03) c.layers = { bass: rng() < 0.7, hats: rng() < 0.7, clap: rng() < 0.7, perc: rng() < 0.5, shaker: rng() < 0.5 };
    if (rng() < 0.01) seq.triggerFill();
    c.swing = s % 100 < 50 ? 0.4 : 0.7;
  };
}

describe('Sequencer', () => {
  it('is deterministic: same seed + same control history = identical output', () => {
    const a = run(16 * 40, busy(9), {}, { seed: 42 });
    const b = run(16 * 40, busy(9), {}, { seed: 42 });
    expect(a.map((s) => s.events)).toEqual(b.map((s) => s.events));
    expect(a.map((s) => s.status)).toEqual(b.map((s) => s.status));
    const c = run(16 * 40, busy(9), {}, { seed: 43 });
    expect(c.map((s) => s.events)).not.toEqual(a.map((s) => s.events));
  });

  it('reset() returns to the freshly constructed state', () => {
    const seq = new Sequencer({ seed: 5 });
    const walk = busy(3);
    const c1 = defaultControls();
    const first: MusicEvent[][] = [];
    for (let s = 0; s < 200; s++) {
      walk(s, c1, seq);
      first.push(seq.advance(s, c1).events);
    }
    seq.reset();
    expect(seq.status).toBeNull();
    const walk2 = busy(3);
    const c2 = defaultControls();
    for (let s = 0; s < 200; s++) {
      walk2(s, c2, seq);
      expect(seq.advance(s, c2).events).toEqual(first[s]);
    }
  });

  it('reset() also restarts the fill picks (no memory of the previous fill)', () => {
    const seq = new Sequencer({ seed: 7 });
    const picks = (): (string | null)[] => {
      const out: (string | null)[] = [];
      const c = defaultControls();
      for (let s = 0; s < 16 * 24; s++) {
        if (s % 32 === 3) seq.triggerFill();
        const { status } = seq.advance(s, c);
        if (s % 32 === 3) out.push(status.fillName);
      }
      return out;
    };
    const first = picks();
    expect(first.every((n) => n !== null)).toBe(true);
    seq.reset();
    expect(picks()).toEqual(first);
  });

  it('pickFill: seeded, never the previous index, every index reachable', () => {
    for (let prev = 0; prev < FILLS.length; prev++) {
      const seen = new Set<number>();
      for (let start = 0; start < 400; start++) {
        const k = pickFill(3, start, start % 7, prev);
        expect(k).not.toBe(prev);
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThan(FILLS.length);
        expect(pickFill(3, start, start % 7, prev)).toBe(k);
        seen.add(k);
      }
      expect(seen.size).toBe(FILLS.length - 1);
    }
    const first = new Set(Array.from({ length: 200 }, (_, i) => pickFill(1, i, 0, null)));
    expect(first.size).toBe(FILLS.length);
  });

  it('rejects steps that do not increase', () => {
    const seq = new Sequencer();
    seq.advance(0, defaultControls());
    expect(() => seq.advance(0, defaultControls())).toThrow();
    expect(() => seq.advance(-1, defaultControls())).toThrow();
    expect(() => seq.advance(1.5, defaultControls())).toThrow();
    expect(() => seq.advance(1, defaultControls())).not.toThrow();
  });

  it('a jump forward is treated as a new bar', () => {
    const seq = new Sequencer();
    const c = defaultControls();
    seq.advance(0, c);
    c.pose = 3;
    const { status } = seq.advance(37, c);
    expect(status.bar).toBe(2);
    expect(status.chord!.name).toBe('B♭m9');
  });

  it('every event lies within its own step, events are time-sorted, noteOffs first at equal times', () => {
    const steps = run(16 * 30, busy(4), { layers: ALL_LAYERS_ON });
    for (const st of steps) {
      let last = -Infinity;
      for (const e of st.events) {
        expect(e.step).toBe(st.step);
        expect(e.time).toBeGreaterThanOrEqual(st.step / 4 - 1e-12);
        expect(e.time).toBeLessThan((st.step + 1) / 4);
        expect(e.time).toBeGreaterThanOrEqual(last);
        last = e.time;
        if ('velocity' in e) {
          expect(e.velocity).toBeGreaterThan(0);
          expect(e.velocity).toBeLessThanOrEqual(1);
        }
      }
      for (let i = 1; i < st.events.length; i++) {
        const a = st.events[i - 1]!;
        const b = st.events[i]!;
        if (a.time === b.time && b.kind === 'noteOff') expect(a.kind).toBe('noteOff');
      }
    }
  });

  it('noteOn/noteOff pair up; releaseAll closes whatever is held', () => {
    const seq = new Sequencer({ seed: 2 });
    const walk = busy(8);
    const c = defaultControls();
    const open = new Map<number, number>();
    const track = (events: MusicEvent[]): void => {
      for (const e of events) {
        if (e.kind === 'noteOn') {
          expect(open.has(e.voice)).toBe(false);
          open.set(e.voice, e.note);
        } else if (e.kind === 'noteOff') {
          expect(open.get(e.voice)).toBe(e.note);
          open.delete(e.voice);
        }
      }
    };
    let s = 0;
    for (; s < 16 * 50; s++) {
      walk(s, c, seq);
      c.stabPad = s < 400 ? 1 : c.stabPad;
      c.leadOn = true;
      track(seq.advance(s, c).events);
    }
    expect(open.size).toBeGreaterThan(0);
    track(seq.releaseAll(s, c.swing));
    expect(open.size).toBe(0);
    // Riff legato hand-overs: a legato noteOff is always followed by a legato noteOn at the same time.
    const lead = allEvents(run(16 * 30, busy(8), { leadOn: true })).filter((e) => e.layer === 'lead');
    for (let i = 0; i < lead.length; i++) {
      const e = lead[i]!;
      if (e.kind === 'noteOff' && e.legato) {
        const next = lead[i + 1]!;
        expect(next.kind === 'noteOn' && next.legato && next.time === e.time && next.glideFrom === e.note).toBe(true);
      }
    }
  });

  it('key, mood and colour change at the next bar line', () => {
    const steps = run(48, (s, c) => {
      if (s === 5) {
        c.key = 0;
        c.mood = 3;
        c.colour = 1;
      }
    });
    expect(steps[15]!.status.key).toBe(5);
    expect(steps[15]!.status.chord!.name).toBe('Fm9');
    expect(steps[15]!.status.queued!.name).toBe('C7'); // what will play next bar
    expect(steps[16]!.status.key).toBe(0);
    expect(steps[16]!.status.moodLabel).toBe('bright');
    expect(steps[16]!.status.chord!.name).toBe('C7');
    expect(steps[16]!.status.keyName).toBe('C');
  });

  it('status snapshot: position, layers, queued chord', () => {
    const steps = run(16 * 9, (s, c) => {
      c.pose = s >= 20 ? 0b0111 : 1;
    }, { layers: { bass: true, hats: false, clap: true, perc: false, shaker: false } });
    const st = steps[16 * 8 + 6]!.status;
    expect(st.bar).toBe(8);
    expect(st.stepInBar).toBe(6);
    expect(st.beatInBar).toBe(1);
    expect(st.phrase).toBe(1);
    expect(st.barInPhrase).toBe(0);
    expect(st.phraseBars).toBe(8);
    expect(st.layers).toEqual({ kick: true, clap: true, hatClosed: false, hatOpen: false, perc: false, shaker: false, bass: true, chords: true, lead: false });
    expect(steps[22]!.status.chord!.name).toBe('Fm9');
    expect(steps[22]!.status.queued!.name).toBe('C7sus4');
    expect(steps[22]!.status.queued).toEqual(queuedChord(steps[22]!.controls));
    expect(steps[32]!.status.chord!.name).toBe('C7sus4');
    expect(steps[32]!.status.chord!.family).toBe('tension');
    expect(steps[32]!.status.voicing.length).toBeGreaterThanOrEqual(3);
  });

  it('audio-only controls do not change the events', () => {
    const c = run(16 * 8, (s, cc) => {
      cc.grooveFilter = Math.sin(s);
      cc.chordCutoff = (s % 7) / 7;
      cc.send = (s % 5) / 5;
      cc.bpm = 100 + (s % 30);
    });
    const d = run(16 * 8);
    expect(c.map((x) => x.events)).toEqual(d.map((x) => x.events));
  });
});
