// The sequencer: the stateful heart of the music core. The audio scheduler
// calls advance(step, controls) once per 16th step, in increasing step order
// (normally consecutive, a little ahead of time), and gets that step's events
// plus a status snapshot.
//
// At each bar line (the first step of a bar, or the first step generated in a
// new bar after a jump):
// - key, mood and colour from the controls take effect;
// - the pose is read: 1..15 picks the bar's chord (and harmonic context), 0
//   rests the chords for the bar while the context stays on the last chord.
//   Before any pose the context is the home chord (pose 1). Poses held only
//   between bar lines do not change the chord, with one exception: while the
//   chords rest, a pose formed mid-bar swells in towards the bar line
//   (chordPart.ts, "Entry from rest"); the bar's chord still comes from the
//   bar line;
// - the voicing is made (voice-led from the previous one, at the current
//   voicing height) and the chord rhythm is read from stabPad;
// - held pads continue or are released.
// Every other control acts on the step it is read.
//
// The riff (lead layer, riff.ts) follows the bar's voicing and context chord;
// its motif changes per phrase.
//
// Fills: triggerFill() is a one-shot. The fill starts on the next step that
// is generated and ends on a bar line: the end of the current bar, or of the
// following bar when fewer than config.fill.minSteps steps are left. A
// trigger during a fill is ignored. Which fill plays (FILLS in patterns.ts)
// is picked when the window opens: hash01(seed, salt, start step, fill count)
// over the fills other than the previous one (all of them for the first), so
// the same fill never plays twice in a row. triggerFill(index) forces one.
//
// Deterministic: all randomness is a hash of (seed, step, ...), so the same
// seed and the same control history give identical events. reset() returns
// to the freshly constructed state.

import { BASS_VARIANTS, CHORD_RHYTHMS, DRUM_VARIANTS, FILLS, type DrumFill } from './patterns';
import { bassNotes } from './bass';
import { ChordPart } from './chordPart';
import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { bucket, sanitizeControls, type MusicControls } from './controls';
import { drumHits, fillMutes, phraseEndVariation, type FillWindow } from './drums';
import { chordForPose, HOME_POSE, toChordInfo, type PoseChord } from './harmony';
import { hash01 } from './rng';
import { riffArticulation, riffDensityZone, RiffPart } from './riff';
import { asColour, asMood, keyName, MOOD_LABELS, type ChordColour, type Mood } from './theory';
import { barOf, beatInBar, phrasePosition, stepInBar, stepToBeats, STEPS_PER_BAR } from './time';
import type { Layer, MusicEvent, SequencerStatus, StepResult } from './types';
import { voiceChord } from './voicing';

export interface SequencerOptions {
  /** Seed for all variation (velocity jitter, micro-timing, phrase-end picks). Default 1. */
  seed?: number;
  config?: MusicConfig;
}

/** Number of pattern variants the variant control is split into. */
export const VARIANT_COUNT = Math.min(DRUM_VARIANTS.length, BASS_VARIANTS.length);

const FILL_SALT = 0xf111;

/**
 * Index into FILLS for the next fill: seeded by (seed, start step, number of
 * fills so far), never `previous` (unless there is only one fill).
 */
export function pickFill(seed: number, start: number, count: number, previous: number | null): number {
  const n = FILLS.length;
  const exclude = previous !== null && previous >= 0 && previous < n && n > 1;
  const choices = exclude ? n - 1 : n;
  let k = Math.min(choices - 1, Math.floor(hash01(seed, FILL_SALT, start, count) * choices));
  if (exclude && k >= (previous as number)) k++;
  return k;
}

export class Sequencer {
  readonly seed: number;
  readonly config: MusicConfig;

  private nextVoice = 1;
  private readonly chords: ChordPart;
  private readonly riff: RiffPart;

  private lastStep: number | null = null;
  private bar: number | null = null;
  private key = 0;
  private mood: Mood = 1;
  private colour: ChordColour = 2;
  /** Pose of the harmonic context (last non-zero pose read at a bar line). */
  private contextPose = HOME_POSE;
  private context: PoseChord | null = null;
  /** Chord sounding this bar, null while resting. */
  private playing: PoseChord | null = null;
  private voicing: number[] = [];
  private lastVoicing: number[] | null = null;
  private fill: FillWindow | null = null;
  /** A pending trigger: undefined = none, null = random pick, else the forced FILLS index. */
  private fillRequest: number | null | undefined = undefined;
  /** Fills started so far, and the FILLS index of the last one. */
  private fillCount = 0;
  private lastFill: number | null = null;
  private lastStatus: SequencerStatus | null = null;

  constructor(opts: SequencerOptions = {}) {
    this.seed = (opts.seed ?? 1) >>> 0;
    this.config = opts.config ?? DEFAULT_MUSIC_CONFIG;
    const newVoice = (): number => this.nextVoice++;
    this.chords = new ChordPart(newVoice, this.config);
    this.riff = new RiffPart(newVoice, this.seed, this.config);
  }

  /** Back to the freshly constructed state (same seed). Held notes are forgotten: release them first with releaseAll(). */
  reset(): void {
    this.nextVoice = 1;
    this.chords.reset();
    this.riff.reset();
    this.lastStep = null;
    this.bar = null;
    this.contextPose = HOME_POSE;
    this.context = null;
    this.playing = null;
    this.voicing = [];
    this.lastVoicing = null;
    this.fill = null;
    this.fillRequest = undefined;
    this.fillCount = 0;
    this.lastFill = null;
    this.lastStatus = null;
  }

  /**
   * Request a fill (one-shot). It starts on the next advance() and ends on a
   * bar line. `index` forces FILLS[index] (tests, renders, debugging); without
   * it the fill is picked at random, never the previous one again. Ignored
   * while a fill is playing.
   */
  triggerFill(index?: number): void {
    this.fillRequest = index !== undefined && Number.isInteger(index) && index >= 0 && index < FILLS.length ? index : null;
  }

  /** The status of the last advance(), or null before the first. */
  get status(): SequencerStatus | null {
    return this.lastStatus;
  }

  /**
   * noteOffs for every held note (pads and the riff) at `step`'s grid time, for
   * stopping the transport. The sequencer keeps running state otherwise.
   */
  releaseAll(step: number, swing = 0): MusicEvent[] {
    const out: MusicEvent[] = [...this.chords.releaseAll(step, swing)];
    out.push(...this.riff.release(step, stepToBeats(step, swing, 0, this.config.time.maxSwing)));
    return out;
  }

  /**
   * Generate step `step` (absolute 16th, starting at 0). Steps must increase;
   * normally they are consecutive. Throws on a step that is not after the last one.
   */
  advance(step: number, controlsIn: Partial<MusicControls>): StepResult {
    if (!Number.isInteger(step) || step < 0) throw new Error(`Sequencer.advance: bad step ${step}`);
    if (this.lastStep !== null && step <= this.lastStep) {
      throw new Error(`Sequencer.advance: step ${step} is not after ${this.lastStep} (call reset() to start over)`);
    }
    this.lastStep = step;
    const c = sanitizeControls(controlsIn, this.config);
    const events: MusicEvent[] = [];
    const bar = barOf(step);
    const sib = stepInBar(step);
    const phrase = phrasePosition(step, this.config.time.phraseBars);

    // --- bar line ---
    if (bar !== this.bar) {
      this.bar = bar;
      this.key = c.key;
      this.mood = asMood(c.mood);
      this.colour = asColour(c.colour);
      if (c.pose !== 0) this.contextPose = c.pose;
      this.context = chordForPose(this.key, this.mood, this.colour, this.contextPose);
      this.playing = c.pose !== 0 ? this.context : null;
      if (this.playing) {
        this.voicing = this.voice(this.playing, c.voicingHeight);
        this.lastVoicing = this.voicing;
      } else {
        this.voicing = [];
      }
      const rhythm = bucket(c.stabPad, CHORD_RHYTHMS.length);
      events.push(...this.chords.beginBar(step, bar, this.playing ? this.voicing : null, rhythm, c.swing));
    }
    const context = this.context as PoseChord;

    // --- fill ---
    if (this.fill && step >= this.fill.end) this.fill = null;
    if (this.fillRequest !== undefined) {
      const forced = this.fillRequest;
      this.fillRequest = undefined;
      if (!this.fill) {
        let end = (bar + 1) * STEPS_PER_BAR;
        if (end - step < this.config.fill.minSteps) end += STEPS_PER_BAR;
        const index = forced ?? pickFill(this.seed, step, this.fillCount, this.lastFill);
        this.fillCount++;
        this.lastFill = index;
        this.fill = { start: step, end, pattern: FILLS[index] as DrumFill };
      }
    }

    // --- drums ---
    const variant = bucket(c.variant, VARIANT_COUNT);
    const phraseEnd = this.config.drums.phraseEndVariation && phrase.lastBar ? phraseEndVariation(this.seed, phrase.phrase) : null;
    events.push(
      ...drumHits(
        { step, seed: this.seed, layers: c.layers, intensity: c.intensity, variant, swing: c.swing, fill: this.fill, phraseEnd },
        this.config,
      ),
    );

    // --- bass ---
    if (c.layers.bass && !fillMutes(this.fill, step, 'bass')) {
      events.push(...bassNotes({ step, swing: c.swing, intensity: c.intensity, variant, chord: context.chord }, this.config));
    }

    // --- chords ---
    if (!this.playing) {
      // Resting: a pose formed mid-bar swells in towards the bar line, voiced exactly as the bar line
      // will voice it (same controls, voice-led from lastVoicing, which the swell leaves alone). Not
      // across a key or mood change queued for the bar line: the swell must fit the bar it sounds in.
      const sameScale = c.key === this.key && asMood(c.mood) === this.mood;
      const queued = c.pose !== 0 && sameScale ? chordForPose(c.key, c.mood, c.colour, c.pose) : null;
      events.push(...this.chords.swell(step, queued ? this.voice(queued, c.voicingHeight) : null, c.swing));
    }
    events.push(...this.chords.stepEvents(step, c.swing));

    // --- lead: the riff, over this bar's voicing (while the chords rest, the one they would have now) ---
    events.push(
      ...this.riff.step({
        step,
        swing: c.swing,
        on: c.leadOn,
        density: riffDensityZone(c.riffDensity),
        articulation: riffArticulation(c.stabPad, c.riffFollowsRoll, this.config),
        key: this.key,
        mood: this.mood,
        chordPcs: context.chord.tones.map((t) => t.pc),
        voicing: () => (this.voicing.length > 0 ? this.voicing : this.voice(context, c.voicingHeight)),
      }),
    );

    events.sort((a, b) => a.time - b.time || order(a) - order(b));

    const queuedPose = chordForPose(c.key, c.mood, c.colour, c.pose);
    const layers: Record<Layer, boolean> = {
      kick: true,
      clap: c.layers.clap,
      hatClosed: c.layers.hats,
      hatOpen: c.layers.hats,
      perc: c.layers.perc,
      shaker: c.layers.shaker,
      bass: c.layers.bass,
      chords: this.playing !== null,
      lead: this.riff.active,
    };
    const fillActive = this.fill !== null && step >= this.fill.start && step < this.fill.end;
    const status: SequencerStatus = {
      step,
      bar,
      beatInBar: beatInBar(step),
      stepInBar: sib,
      phrase: phrase.phrase,
      barInPhrase: phrase.barInPhrase,
      phraseBars: this.config.time.phraseBars,
      key: this.key,
      keyName: keyName(this.key, this.mood),
      mood: this.mood,
      moodLabel: MOOD_LABELS[this.mood] ?? '',
      colour: this.colour,
      chord: this.playing ? toChordInfo(this.playing) : null,
      context: toChordInfo(context),
      queued: queuedPose ? toChordInfo(queuedPose) : null,
      layers,
      voicing: [...this.voicing],
      leadNote: this.riff.note,
      riffMotif: this.riff.motif.name,
      fillActive,
      fillName: fillActive && this.fill ? this.fill.pattern.name : null,
      variant,
      chordRhythm: this.chords.rhythmName,
    };
    this.lastStatus = status;
    return { events, status };
  }

  /** The voicing of `chord` at `height`, voice-led from the last bar's voicing. */
  private voice(chord: PoseChord, height: number): number[] {
    return voiceChord(chord.chord, { height, style: chord.voicing, registerShift: chord.registerShift, previous: this.lastVoicing }, this.config);
  }
}

/** At equal times: noteOffs first, then everything else in generation order (sort is stable). */
function order(e: MusicEvent): number {
  return e.kind === 'noteOff' ? 0 : 1;
}
