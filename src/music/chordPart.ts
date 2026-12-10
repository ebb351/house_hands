// Chord layer: plays the bar's voicing in the bar's rhythm (stabs .. pad).
//
// Everything is decided at the bar line (beginBar): the voicing (null while
// chords rest) and the rhythm. Stab rhythms produce 'note' events with known
// lengths, cut at the bar line. The pad holds one noteOn per voice from the
// bar line; at the next bar line it is left ringing (no events at all) when
// the rhythm is still the pad and the voicing is identical, and otherwise
// released (noteOffs at the bar line) before anything new starts. So a pad on
// an unchanged chord rings on across bar lines without retriggering.
//
// Entry from rest (the chords rested the bar before; also the very first bar):
// - Swell: while resting, a pose formed mid-bar (swell(), called every
//   resting step with what the bar line would voice) starts held noteOns of
//   that voicing on its step, flagged `swell` (the audio plays them as a pad
//   and fades them in). A different voicing (another pose, another height)
//   replaces them, a fist drops them, both with `quick` noteOffs. No swell
//   starts with fewer than config.chords.swellMinSteps steps left.
// - At the bar line the swell becomes the bar's pad when the rhythm is the
//   pad and the voicing is identical (no events: it rings on); otherwise it is
//   let go with `quick` noteOffs and the bar starts as usual.
// - entryBeats: the swell's first noteOns carry the entry ramp length (at
//   least config.chords.entryBeats, and to the bar line). Without a swell the
//   bar's first notes carry config.chords.entryBeats. Exactly one set of
//   notes per entry carries it.
// The bass and the harmonic context are not involved: they change at the bar line only.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { CHORD_RHYTHMS, type ChordRhythm } from './patterns';
import { stepInBar, stepToBeats, STEPS_PER_BAR } from './time';
import type { MusicEvent, NoteEvent, NoteOffEvent, NoteOnEvent } from './types';

interface HeldVoice {
  voice: number;
  note: number;
}

/** The rhythm a swell plays as (the held pad). */
const PAD_RHYTHM = (CHORD_RHYTHMS.find((r) => r.held) ?? CHORD_RHYTHMS[CHORD_RHYTHMS.length - 1]) as ChordRhythm;

export class ChordPart {
  private held: HeldVoice[] = [];
  private voicing: number[] | null = null;
  private rhythm: ChordRhythm = CHORD_RHYTHMS[0] as ChordRhythm;
  private bar = 0;
  /** Swell notes sounding while the chords rest. */
  private swelling: HeldVoice[] = [];
  /** Entry ramp length (beats) still to be put on the next chord notes, null = none. */
  private pendingEntry: number | null = null;

  constructor(
    private readonly newVoice: () => number,
    private readonly config: MusicConfig = DEFAULT_MUSIC_CONFIG,
  ) {}

  reset(): void {
    this.held = [];
    this.voicing = null;
    this.rhythm = CHORD_RHYTHMS[0] as ChordRhythm;
    this.bar = 0;
    this.swelling = [];
    this.pendingEntry = null;
  }

  get heldNotes(): number[] {
    return this.held.map((h) => h.note);
  }

  get rhythmName(): string {
    return this.rhythm.name;
  }

  /**
   * Bar line: set the bar's voicing (null = chords rest) and rhythm. Returns
   * the noteOffs / noteOns that happen exactly at the bar line for held pads
   * and the swell.
   */
  beginBar(step: number, bar: number, voicing: readonly number[] | null, rhythmIndex: number, swing: number): MusicEvent[] {
    const rhythm = CHORD_RHYTHMS[Math.min(Math.max(0, rhythmIndex), CHORD_RHYTHMS.length - 1)] as ChordRhythm;
    const fromRest = this.voicing === null;
    this.rhythm = rhythm;
    this.bar = bar;
    this.voicing = voicing ? [...voicing] : null;
    const swell = this.swelling;
    this.swelling = [];
    // An entry without a swell ramps from the bar's first notes; a swell has started the ramp already.
    this.pendingEntry = fromRest && this.voicing && swell.length === 0 ? this.config.chords.entryBeats : null;
    const time = stepToBeats(step, swing, 0, this.config.time.maxSwing);
    const out: MusicEvent[] = [];
    if (rhythm.held && this.voicing && swell.length > 0 && sameNotes(swell.map((h) => h.note), this.voicing)) {
      // The swell becomes the bar's pad (the chords rested, so nothing else is held).
      this.held = swell;
      return out;
    }
    out.push(...release(swell, step, time, true));
    const keep = rhythm.held && this.voicing !== null && sameNotes(this.heldNotes, this.voicing);
    if (keep) return out;
    out.push(...this.releaseAll(step, swing));
    if (rhythm.held && this.voicing) {
      const entryBeats = this.takeEntry();
      for (const note of this.voicing) {
        const voice = this.newVoice();
        this.held.push({ voice, note });
        out.push(this.noteOn(step, time, voice, note, rhythm, entryBeats, false));
      }
    }
    return out;
  }

  /**
   * A step while the chords rest, after the bar line: `voicing` is what the
   * current pose would play at the next bar line (null = a fist). Starts,
   * follows or drops the swell. Does nothing while the chords play.
   */
  swell(step: number, voicing: readonly number[] | null, swing: number): MusicEvent[] {
    if (this.voicing !== null) return [];
    const maxSwing = this.config.time.maxSwing;
    const time = stepToBeats(step, swing, 0, maxSwing);
    const sounding = this.swelling;
    if (voicing && sameNotes(sounding.map((h) => h.note), voicing)) return [];
    const out: MusicEvent[] = release(sounding, step, time, true);
    this.swelling = [];
    if (!voicing) return out;
    let entryBeats: number | null = null;
    if (sounding.length === 0) {
      const left = STEPS_PER_BAR - stepInBar(step);
      if (left < this.config.chords.swellMinSteps) return out;
      // A new entry: the ramp runs at least entryBeats, and on to the bar line.
      const barLine = stepToBeats(step + left, swing, 0, maxSwing);
      entryBeats = Math.max(this.config.chords.entryBeats, barLine - time);
    }
    for (const note of voicing) {
      const voice = this.newVoice();
      this.swelling.push({ voice, note });
      out.push(this.noteOn(step, time, voice, note, PAD_RHYTHM, entryBeats, true));
    }
    return out;
  }

  /** Stab hits that start on this step (none for the pad, which beginBar handles). */
  stepEvents(step: number, swing: number): NoteEvent[] {
    if (!this.voicing || this.rhythm.held) return [];
    const sib = stepInBar(step);
    const hits = this.rhythm.bars[this.bar % this.rhythm.bars.length] ?? [];
    const hit = hits.find(([s]) => s === sib);
    if (!hit) return [];
    const maxSwing = this.config.time.maxSwing;
    const start = stepToBeats(step, swing, 0, maxSwing);
    const endStep = Math.min(STEPS_PER_BAR, sib + hit[1]);
    // Detached a little (0.1 of a 16th) so consecutive stabs re-articulate.
    const end = stepToBeats(step - sib + endStep, swing, 0, maxSwing) - 0.025;
    const velocity = clamp01(this.rhythm.velocity * this.config.chords.gain * (sib % 4 === 0 ? 1 : 0.94));
    const entryBeats = this.takeEntry();
    return this.voicing.map((note) => {
      const e: NoteEvent = { kind: 'note', layer: 'chords', step, time: start, note, velocity, duration: Math.max(0.05, end - start) };
      if (entryBeats !== null) e.entryBeats = entryBeats;
      return e;
    });
  }

  /** noteOffs for every held pad voice and swell note, at the given step's time. */
  releaseAll(step: number, swing: number): NoteOffEvent[] {
    const time = stepToBeats(step, swing, 0, this.config.time.maxSwing);
    const out = [...release(this.held, step, time, false), ...release(this.swelling, step, time, true)];
    this.held = [];
    this.swelling = [];
    return out;
  }

  private takeEntry(): number | null {
    const e = this.pendingEntry;
    this.pendingEntry = null;
    return e;
  }

  private noteOn(step: number, time: number, voice: number, note: number, rhythm: ChordRhythm, entryBeats: number | null, swell: boolean): NoteOnEvent {
    const on: NoteOnEvent = {
      kind: 'noteOn',
      layer: 'chords',
      step,
      time,
      voice,
      note,
      velocity: clamp01(rhythm.velocity * this.config.chords.gain),
      legato: false,
      glideFrom: null,
    };
    if (entryBeats !== null) on.entryBeats = entryBeats;
    if (swell) on.swell = true;
    return on;
  }
}

function release(voices: readonly HeldVoice[], step: number, time: number, quick: boolean): NoteOffEvent[] {
  return voices.map((h) => {
    const off: NoteOffEvent = { kind: 'noteOff', layer: 'chords', step, time, voice: h.voice, note: h.note, legato: false };
    if (quick) off.quick = true;
    return off;
  });
}

function sameNotes(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
