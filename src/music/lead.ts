// Lead: played directly, one note at a time (mono), on the lead grid.
//
// Representation (step-at-a-time scheduling cannot know a held note's
// length, so the lead uses noteOn / noteOff pairs):
// - Lead turns on: at the next lead-grid slot a noteOn (legato false).
// - Height steady: nothing. One held note, never retriggered, however long.
// - Height moves to another note: at the next slot, a noteOff (legato true)
//   immediately followed by a noteOn (legato true, glideFrom = old note) at
//   the same time. A mono synth slides; a simple poly synth may just release
//   and re-attack.
// - Lead turns off: noteOff (legato false) on the very next 16th step, not
//   waiting for a coarser lead grid, so letting go feels immediate.
// - Key or mood change at a bar line: a held note that is not in the new lead
//   scale moves (legato) to the new scale's note for the same height.
//
// Pitch: the height (0..1) is split into equal slices over the lead scale
// notes (pentatonic of the mood, config.lead.lowNote..highNote), with
// hysteresis. A note that starts on a strong beat (config.lead.strongSteps)
// snaps to the nearest lead-scale note that is a chord tone of the harmonic
// context; the snap does not count as a height change, so a steady hand still
// holds one note.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { leadPcs, mod12, type Mood } from './theory';
import { stepInBar, stepToBeats } from './time';
import type { MusicEvent, NoteOffEvent, NoteOnEvent } from './types';

/** All lead-scale MIDI notes for key + mood within the configured range, ascending. */
export function leadNotes(key: number, mood: Mood, config: MusicConfig = DEFAULT_MUSIC_CONFIG): number[] {
  const pcs = new Set(leadPcs(key, mood));
  const out: number[] = [];
  for (let n = config.lead.lowNote; n <= config.lead.highNote; n++) if (pcs.has(mod12(n))) out.push(n);
  return out;
}

/**
 * Index into `count` notes for height 0..1, with hysteresis: the previous
 * index is kept until the height is `hysteresis` of a slice beyond its edges.
 */
export function heightToIndex(height: number, count: number, previous: number | null, hysteresis: number): number {
  const h = Math.min(1, Math.max(0, height));
  const raw = Math.min(count - 1, Math.floor(h * count));
  if (previous === null || previous < 0 || previous >= count) return raw;
  const lo = (previous - hysteresis) / count;
  const hi = (previous + 1 + hysteresis) / count;
  return h >= lo && h < hi ? previous : raw;
}

/** Nearest note of `notes` whose pitch class is in `chordPcs` (ties: the lower); `note` itself if none. */
export function snapToChordTone(note: number, notes: readonly number[], chordPcs: readonly number[]): number {
  let best: number | null = null;
  for (const n of notes) {
    if (!chordPcs.includes(mod12(n))) continue;
    if (best === null || Math.abs(n - note) < Math.abs(best - note)) best = n;
  }
  return best ?? note;
}

export interface LeadStepInput {
  step: number;
  swing: number;
  on: boolean;
  height: number;
  /** Lead scale notes (leadNotes()) for the active key + mood. */
  notes: readonly number[];
  /** Pitch classes of the harmonic context chord. */
  chordPcs: readonly number[];
}

export class LeadPart {
  private held: { voice: number; note: number } | null = null;
  /** Height slice of the held note (before any snapping). */
  private index: number | null = null;

  constructor(
    private readonly newVoice: () => number,
    private readonly config: MusicConfig = DEFAULT_MUSIC_CONFIG,
  ) {}

  reset(): void {
    this.held = null;
    this.index = null;
  }

  get note(): number | null {
    return this.held?.note ?? null;
  }

  step(input: LeadStepInput): MusicEvent[] {
    const cfg = this.config.lead;
    const time = stepToBeats(input.step, input.swing, 0, this.config.time.maxSwing);
    if (!input.on || input.notes.length === 0) {
      this.index = null;
      return this.release(input.step, time, false);
    }
    const sib = stepInBar(input.step);
    const slot = sib % Math.max(1, cfg.gridSteps) === 0;
    const strong = cfg.strongSteps.includes(sib);
    const index = heightToIndex(input.height, input.notes.length, this.index, cfg.hysteresis);
    const outOfScale = this.held !== null && !input.notes.includes(this.held.note);

    if (!slot && !outOfScale) return [];
    if (this.held && index === this.index && !outOfScale) return [];

    const raw = input.notes[index] as number;
    const note = strong ? snapToChordTone(raw, input.notes, input.chordPcs) : raw;
    this.index = index;
    if (this.held && this.held.note === note) return [];

    const out: MusicEvent[] = [];
    const prev = this.held;
    if (prev) out.push(...this.release(input.step, time, true));
    const voice = this.newVoice();
    const on: NoteOnEvent = {
      kind: 'noteOn',
      layer: 'lead',
      step: input.step,
      time,
      voice,
      note,
      velocity: strong ? cfg.strongVelocity : cfg.velocity,
      legato: prev !== null,
      glideFrom: prev ? prev.note : null,
    };
    out.push(on);
    this.held = { voice, note };
    return out;
  }

  /** noteOff for the held note, if any. */
  release(step: number, time: number, legato: boolean): NoteOffEvent[] {
    if (!this.held) return [];
    const off: NoteOffEvent = { kind: 'noteOff', layer: 'lead', step, time, voice: this.held.voice, note: this.held.note, legato };
    this.held = null;
    return [off];
  }
}
