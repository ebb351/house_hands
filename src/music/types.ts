// Output of the music core: plain JSON-serialisable data.
//
// Time units:
// - "step": one 16th note on the grid. Absolute steps count from 0 at the
//   start of the run; 16 steps per bar, 4 per beat.
// - "beats": quarter notes since step 0, with swing and micro-timing already
//   applied. Convert to seconds with time.ts (beatsToSeconds); see the note on
//   live tempo changes there.

export type DrumLayer = 'kick' | 'clap' | 'hatClosed' | 'hatOpen' | 'perc' | 'shaker';
export type PitchedLayer = 'bass' | 'chords' | 'lead';
export type Layer = DrumLayer | PitchedLayer;

export const DRUM_LAYERS: readonly DrumLayer[] = ['kick', 'clap', 'hatClosed', 'hatOpen', 'perc', 'shaker'];
export const LAYERS: readonly Layer[] = [...DRUM_LAYERS, 'bass', 'chords', 'lead'];

interface EventBase {
  /** Absolute grid step whose advance() produced the event. */
  step: number;
  /**
   * Start time in beats since step 0, swing and micro-timing applied. Always
   * within [step / 4, (step + 1) / 4): an event never lands before its own grid
   * step, so a scheduler that calls advance(step) ahead of the step is never late.
   */
  time: number;
}

/** One drum hit (unpitched one-shot). */
export interface DrumHit extends EventBase {
  kind: 'drum';
  layer: DrumLayer;
  /** 0..1 */
  velocity: number;
  /** Gate in beats. For open hats this is the openness (longer with intensity). */
  duration: number;
  /**
   * Which sound of the layer, 0..2. Only perc uses it (0 = rim/click,
   * 1 = low conga/tom, 2 = high conga/tom); 0 elsewhere.
   */
  sound: number;
  /** Closed hats: true = cut any open hat that is still ringing (hat choke group). */
  choke: boolean;
  /** Part of a manual fill or the automatic phrase-end variation (information only). */
  fill: boolean;
}

/**
 * A pitched note whose length is known when it is generated: bass notes and
 * chord stabs. Ends at or before the next bar line, so it never sounds under
 * a different chord, key or mood.
 */
export interface NoteEvent extends EventBase {
  kind: 'note';
  layer: 'bass' | 'chords';
  /** MIDI note number. */
  note: number;
  velocity: number;
  /** Sounding length in beats. */
  duration: number;
  /**
   * Chords entering from rest (see chordPart.ts), on the first notes of the
   * entry only: from this note's time the chords' level and brightness ramp
   * up over this many beats (the audio layer shapes the ramp). Absent otherwise.
   */
  entryBeats?: number;
}

/**
 * Start of a held note whose end is not known yet: held chord pads and the
 * riff (which stops the moment the thumb goes in). Every noteOn is later
 * followed by exactly one noteOff with the same `voice` (or released by
 * Sequencer.releaseAll when the transport stops).
 */
export interface NoteOnEvent extends EventBase {
  kind: 'noteOn';
  layer: 'chords' | 'lead';
  /** Unique id pairing this noteOn with its noteOff. */
  voice: number;
  note: number;
  velocity: number;
  /**
   * Lead only. True = this riff note takes over from the previous one, still
   * sounding, at the same time: a mono voice should keep its envelope and
   * glide from `glideFrom` to `note`. False = a fresh attack.
   */
  legato: boolean;
  /** MIDI note the glide starts from (the replaced riff note), else null. */
  glideFrom: number | null;
  /** Chords: as NoteEvent.entryBeats. */
  entryBeats?: number;
  /**
   * Chords: a swell note, held from the step a pose appeared mid-bar while
   * the chords rested and fading in towards the bar line (chordPart.ts). Play
   * it as a pad whatever stabPad says: it becomes the bar's pad when the
   * bar's rhythm is the pad.
   */
  swell?: boolean;
}

export interface NoteOffEvent extends EventBase {
  kind: 'noteOff';
  layer: 'chords' | 'lead';
  /** The voice id of the matching noteOn. */
  voice: number;
  /** MIDI note of that noteOn (for convenience). */
  note: number;
  /**
   * True = hand-over to a legato noteOn of the same layer at the same time
   * (in the same step's events, after this one): a mono voice should not release.
   */
  legato: boolean;
  /** Chords: let go faster than the patch's release (a swell dropped for a fist, another chord, or a stab rhythm). */
  quick?: boolean;
}

export type MusicEvent = DrumHit | NoteEvent | NoteOnEvent | NoteOffEvent;

/** How far from home a chord pose feels, from the number of raised fingers. */
export type ChordFamily = 'home' | 'away' | 'tension' | 'lift';

/** A chord for display (HUD, panel) and for the in-key bookkeeping. */
export interface ChordInfo {
  /** Display name with key-appropriate spelling, e.g. "Fm9", "A♭maj7". */
  name: string;
  /** The pose mask (1..15) that chose it. */
  pose: number;
  family: ChordFamily;
  /** Scale degree of the root, 0..6 (0 = the key's tonic). */
  degree: number;
  /** Pitch class of the root, 0..11. */
  root: number;
  /** All chord tones as pitch classes (after avoid-note handling), root first. */
  pcs: readonly number[];
}

export interface SequencerStatus {
  /** The absolute step just generated. */
  step: number;
  bar: number;
  /** 0..3 */
  beatInBar: number;
  /** 0..15 */
  stepInBar: number;
  phrase: number;
  /** 0..phraseBars-1 */
  barInPhrase: number;
  phraseBars: number;
  /** Key, mood and colour in effect (they change only at bar lines). */
  key: number;
  keyName: string;
  mood: number;
  moodLabel: string;
  colour: number;
  /** Chord sounding in this bar; null while chords rest (fist). */
  chord: ChordInfo | null;
  /** Harmonic context for bass and riff: the sounding chord, or the last one while resting (home chord before any pose). */
  context: ChordInfo;
  /** What the current pose would play at the next bar line (null = rest). Same as queuedChord(controls). */
  queued: ChordInfo | null;
  /** Layers that are on at this step (kick always; chords while not resting; lead while the riff plays). */
  layers: Record<Layer, boolean>;
  /** MIDI notes of the current chord voicing, low to high; empty while resting. */
  voicing: readonly number[];
  /** MIDI note of the last riff note started in this bar while the riff plays, else null. */
  leadNote: number | null;
  /** Name of the riff motif of this phrase (one of RIFF_MOTIFS), whether or not the riff plays. */
  riffMotif: string;
  /** A manual fill is playing at this step. */
  fillActive: boolean;
  /** Name of the fill playing at this step (one of FILLS), null when none. */
  fillName: string | null;
  /** Drum/bass pattern variant index in use (0..variantCount-1). */
  variant: number;
  /** Name of the chord rhythm (stab..pad) in effect this bar. */
  chordRhythm: string;
}

export interface StepResult {
  /** Events of this step, sorted by time (noteOffs first at equal times). */
  events: MusicEvent[];
  status: SequencerStatus;
}
