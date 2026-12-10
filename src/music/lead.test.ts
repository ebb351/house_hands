import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_CONFIG, makeMusicConfig } from './config';
import { heightToIndex, LeadPart, leadNotes, snapToChordTone } from './lead';
import { allEvents, run } from './testing/run';
import { leadPcs, mod12, scalePcs } from './theory';
import type { MusicEvent, NoteOnEvent } from './types';

const L = DEFAULT_MUSIC_CONFIG.lead;
const lead = (events: MusicEvent[]): MusicEvent[] => events.filter((e) => e.layer === 'lead');

describe('lead helpers', () => {
  it('lead notes: the mood pentatonic over about two octaves above the chords', () => {
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        const notes = leadNotes(key, mood as 0);
        expect(notes.length).toBeGreaterThanOrEqual(10);
        for (const n of notes) {
          expect(leadPcs(key, mood as 0)).toContain(mod12(n));
          expect(scalePcs(key, mood as 0)).toContain(mod12(n));
          expect(n).toBeGreaterThanOrEqual(L.lowNote);
          expect(n).toBeLessThanOrEqual(L.highNote);
        }
        expect(notes[0]!).toBeGreaterThan(DEFAULT_MUSIC_CONFIG.voicing.centreHigh - 6);
      }
    }
  });

  it('heightToIndex buckets with hysteresis', () => {
    expect(heightToIndex(0, 10, null, 0.3)).toBe(0);
    expect(heightToIndex(1, 10, null, 0.3)).toBe(9);
    expect(heightToIndex(0.55, 10, null, 0.3)).toBe(5);
    // Holding 5, a small move across the edge does not change it ...
    expect(heightToIndex(0.62, 10, 5, 0.3)).toBe(5);
    expect(heightToIndex(0.48, 10, 5, 0.3)).toBe(5);
    // ... a clear move does.
    expect(heightToIndex(0.64, 10, 5, 0.3)).toBe(6);
    expect(heightToIndex(0.46, 10, 5, 0.3)).toBe(4);
  });

  it('snapToChordTone picks the nearest chord tone in the lead scale', () => {
    const notes = leadNotes(5, 1); // F minor pentatonic
    // Fm9 = F Ab C Eb G. Bb4 (70) -> nearest chord tone is Ab4 (68) or C5 (72): tie -> lower.
    expect(snapToChordTone(70, notes, [5, 8, 0, 3, 7])).toBe(68);
    expect(snapToChordTone(72, notes, [5, 8, 0, 3, 7])).toBe(72);
    // No chord tone in the scale -> unchanged.
    expect(snapToChordTone(70, notes, [1])).toBe(70);
  });
});

describe('LeadPart', () => {
  const notes = leadNotes(5, 1);
  const chord = [5, 8, 0, 3, 7];
  const play = (heights: (number | null)[], cfg = DEFAULT_MUSIC_CONFIG): MusicEvent[] => {
    let v = 1;
    const part = new LeadPart(() => v++, cfg);
    return heights.flatMap((h, step) => part.step({ step, swing: 0, on: h !== null, height: h ?? 0, notes, chordPcs: chord }));
  };

  it('steady height = one held note, no retriggering', () => {
    const ev = play(new Array<number>(64).fill(0.42));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.kind).toBe('noteOn');
  });

  it('a note starts on the next grid slot', () => {
    const cfg = makeMusicConfig({ lead: { gridSteps: 4 } });
    const ev = play([null, 0.4, 0.4, 0.4, 0.4, 0.4], cfg);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.step).toBe(4);
  });

  it('height change -> legato hand-over at the next slot', () => {
    const cfg = makeMusicConfig({ lead: { gridSteps: 2 } });
    const ev = play([0.1, 0.1, 0.1, 0.8, 0.8, 0.8], cfg);
    expect(ev.map((e) => `${e.kind}@${e.step}`)).toEqual(['noteOn@0', 'noteOff@4', 'noteOn@4']);
    const off = ev[1]!;
    const on = ev[2] as NoteOnEvent;
    expect(off.kind === 'noteOff' && off.legato).toBe(true);
    expect(on.legato).toBe(true);
    expect(on.glideFrom).toBe((ev[0] as NoteOnEvent).note);
    expect(off.kind === 'noteOff' && off.voice).toBe((ev[0] as NoteOnEvent).voice);
  });

  it('off releases on the next step, even between lead-grid slots', () => {
    const cfg = makeMusicConfig({ lead: { gridSteps: 4 } });
    const ev = play([0.5, 0.5, 0.5, 0.5, 0.5, null, null], cfg);
    expect(ev.map((e) => `${e.kind}@${e.step}`)).toEqual(['noteOn@0', 'noteOff@5']);
    expect(ev[1]!.kind === 'noteOff' && !ev[1]!.legato).toBe(true);
  });

  it('strong-beat notes snap to chord tones; weak-step notes take the height note', () => {
    // Height for Bb (not in Fm9): index of 70 in the scale.
    const i = notes.indexOf(70);
    const h = (i + 0.5) / notes.length;
    const strong = play([h]);
    expect((strong[0] as NoteOnEvent).note).not.toBe(70);
    expect(chord).toContain(mod12((strong[0] as NoteOnEvent).note));
    const weak = play([null, h]);
    expect((weak[0] as NoteOnEvent).note).toBe(70);
    // The snap is not a height change: the held note survives later strong beats.
    expect(play(new Array<number>(32).fill(h))).toHaveLength(1);
  });
});

describe('lead in the sequencer', () => {
  it('quantised to the grid, paired noteOn/noteOff, status shows the note', () => {
    const steps = run(64, (s, c) => {
      c.leadOn = s >= 3 && s < 40;
      c.leadHeight = s < 20 ? 0.3 : 0.7;
    });
    const ev = lead(allEvents(steps));
    const ons = ev.filter((e) => e.kind === 'noteOn');
    const offs = ev.filter((e) => e.kind === 'noteOff');
    expect(ons).toHaveLength(2);
    expect(offs).toHaveLength(2);
    expect(ons[0]!.step).toBe(3);
    expect(ons[1]!.step).toBe(20);
    expect(offs[1]!.step).toBe(40);
    for (const e of ev) expect(e.time).toBeGreaterThanOrEqual(e.step / 4);
    expect(steps[10]!.status.leadNote).toBe((ons[0] as NoteOnEvent).note);
    expect(steps[45]!.status.leadNote).toBeNull();
    expect(steps[10]!.status.layers.lead).toBe(true);
  });

  it('a held note that leaves the scale at a mood change moves at the bar line', () => {
    // F dark -> F darkest: the dark lead scale's Bb is not in the darkest lead scale (F Gb Ab C Eb).
    const notes = leadNotes(5, 1);
    const h = (notes.indexOf(70) + 0.5) / notes.length;
    const steps = run(48, (s, c) => {
      c.leadOn = s >= 1;
      c.leadHeight = h;
      c.mood = s < 20 ? 1 : 0;
    });
    const ev = lead(allEvents(steps));
    expect(ev[0]!.kind === 'noteOn' && ev[0]!.note).toBe(70);
    const change = ev.filter((e) => e.step === 32);
    expect(change.map((e) => e.kind)).toEqual(['noteOff', 'noteOn']);
    expect(leadPcs(5, 0)).toContain(mod12((change[1] as NoteOnEvent).note));
  });
});
