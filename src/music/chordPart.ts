// Chord layer: plays the bar's voicing in the bar's rhythm (stabs .. pad).
//
// Everything is decided at the bar line (beginBar): the voicing (null while
// chords rest) and the rhythm. Stab rhythms produce 'note' events with known
// lengths, cut at the bar line. The pad holds one noteOn per voice from the
// bar line; at the next bar line it is left ringing (no events at all) when
// the rhythm is still the pad and the voicing is identical, and otherwise
// released (noteOffs at the bar line) before anything new starts. So a pad on
// an unchanged chord rings on across bar lines without retriggering.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { CHORD_RHYTHMS, type ChordRhythm } from './patterns';
import { stepInBar, stepToBeats, STEPS_PER_BAR } from './time';
import type { MusicEvent, NoteEvent, NoteOffEvent, NoteOnEvent } from './types';

interface HeldVoice {
  voice: number;
  note: number;
}

export class ChordPart {
  private held: HeldVoice[] = [];
  private voicing: number[] | null = null;
  private rhythm: ChordRhythm = CHORD_RHYTHMS[0] as ChordRhythm;
  private bar = 0;

  constructor(
    private readonly newVoice: () => number,
    private readonly config: MusicConfig = DEFAULT_MUSIC_CONFIG,
  ) {}

  reset(): void {
    this.held = [];
    this.voicing = null;
    this.rhythm = CHORD_RHYTHMS[0] as ChordRhythm;
    this.bar = 0;
  }

  get heldNotes(): number[] {
    return this.held.map((h) => h.note);
  }

  get rhythmName(): string {
    return this.rhythm.name;
  }

  /**
   * Bar line: set the bar's voicing (null = chords rest) and rhythm. Returns
   * the noteOffs / noteOns that happen exactly at the bar line for held pads.
   */
  beginBar(step: number, bar: number, voicing: readonly number[] | null, rhythmIndex: number, swing: number): MusicEvent[] {
    const rhythm = CHORD_RHYTHMS[Math.min(Math.max(0, rhythmIndex), CHORD_RHYTHMS.length - 1)] as ChordRhythm;
    this.rhythm = rhythm;
    this.bar = bar;
    this.voicing = voicing ? [...voicing] : null;
    const time = stepToBeats(step, swing, 0, this.config.time.maxSwing);
    const out: MusicEvent[] = [];
    const keep = rhythm.held && this.voicing !== null && sameNotes(this.heldNotes, this.voicing);
    if (keep) return out;
    out.push(...this.releaseAll(step, swing));
    if (rhythm.held && this.voicing) {
      for (const note of this.voicing) {
        const voice = this.newVoice();
        this.held.push({ voice, note });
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
        out.push(on);
      }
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
    return this.voicing.map((note) => ({ kind: 'note', layer: 'chords', step, time: start, note, velocity, duration: Math.max(0.05, end - start) }));
  }

  /** noteOffs for every held pad voice, at the given step's time. */
  releaseAll(step: number, swing: number): NoteOffEvent[] {
    const time = stepToBeats(step, swing, 0, this.config.time.maxSwing);
    const out = this.held.map<NoteOffEvent>((h) => ({ kind: 'noteOff', layer: 'chords', step, time, voice: h.voice, note: h.note, legato: false }));
    this.held = [];
    return out;
  }
}

function sameNotes(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
