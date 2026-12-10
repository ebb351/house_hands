// Riff: the lead layer is a generated riff that the player conducts (right
// thumb out = on), not a melody they pick note by note.
//
// Notes. Per bar the riff has a "ladder": every note whose pitch class is a
// tone of the harmonic context chord or in the mood's lead pentatonic
// (theory.ts leadPcs), from the riff floor up config.riff.span semitones.
// The floor sits just above the top note of the bar's chord voicing (while
// the chords rest: the voicing they would have, i.e. the context chord at the
// current voicing height, voice-led from the last voicing), clamped to
// config.riff.floorLow..floorHigh. So the riff follows the chords' register:
// raising the right hand lifts both. A motif (RIFF_MOTIFS in patterns.ts) says
// which rung plays on which step; a note on a strong beat
// (config.riff.strongSteps) snaps to the nearest chord tone on the ladder (a
// tie goes the way the motif is moving, so the contour survives).
// Both sources are subsets of the key + mood scale: nothing can sound out of key.
//
// Rhythm. One 2-bar motif per phrase, picked by pickMotif (seeded, never the
// same one twice in a row, like the fills). The density zone (sparse, medium,
// busy; from the riffDensity control) unlocks the motif's notes by their
// `min` level. The articulation (RIFF_ARTICULATIONS: from stabPad when
// riffFollowsRoll, else config.riff.fixedArticulation) sets the note length
// and thins the density towards the pad end.
//
// Events: noteOn / noteOff pairs on layer 'lead', so letting go is immediate.
// - leadOn turns true: a note on that very step: the motif's own, or else an
//   entry note (the motif's next note brought forward, snapped to a chord tone).
// - A note ends after its gate, at the bar line at the latest (it never rings
//   under the next bar's chord or scale), or when the next riff note starts
//   first. In that last case a change of pitch is a legato hand-over
//   (noteOff + noteOn with legato true and glideFrom): the soft mono patch
//   glides, pluck and bell strike afresh (patches.ts `legato`). A repeat of
//   the same pitch is always struck afresh, so the rhythm stays audible.
// - leadOn turns false: noteOff on that step; the note rings out with its release.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { bucket } from './controls';
import { RIFF_ARTICULATIONS, RIFF_MOTIFS, type RiffArticulation, type RiffMotif } from './patterns';
import { hash01 } from './rng';
import { leadPcs, mod12, type Mood } from './theory';
import { barOf, BEATS_PER_BAR, phrasePosition, stepInBar, stepToBeats, STEPS_PER_BAR, STEPS_PER_BEAT } from './time';
import type { MusicEvent, NoteOffEvent, NoteOnEvent } from './types';

/** User-facing names of the density zones, index = zone (riffDensity is split into this many equal slices). */
export const RIFF_DENSITY_LABELS: readonly string[] = ['sparse', 'medium', 'busy'];

/** Density zone (0 sparse .. 2 busy) of a riffDensity control value. */
export function riffDensityZone(riffDensity: number): number {
  return bucket(riffDensity, RIFF_DENSITY_LABELS.length);
}

/** The riffDensity value at the middle of zone `i` (what the panel and the keys write). */
export function riffDensityValue(i: number): number {
  const n = RIFF_DENSITY_LABELS.length;
  return (Math.min(n - 1, Math.max(0, Math.round(i))) + 0.5) / n;
}

/** The articulation for stabPad: bucketed along RIFF_ARTICULATIONS when following the roll, else the fixed one. */
export function riffArticulation(stabPad: number, followsRoll: boolean, config: MusicConfig = DEFAULT_MUSIC_CONFIG): RiffArticulation {
  if (!followsRoll) return RIFF_ARTICULATIONS.find((a) => a.name === config.riff.fixedArticulation) ?? (RIFF_ARTICULATIONS[0] as RiffArticulation);
  return RIFF_ARTICULATIONS[bucket(stabPad, RIFF_ARTICULATIONS.length)] as RiffArticulation;
}

/** Lowest note the riff may use over `voicing`: just above its top note, clamped to the configured band. */
export function riffFloor(voicing: readonly number[], config: MusicConfig = DEFAULT_MUSIC_CONFIG): number {
  const r = config.riff;
  const top = voicing.length > 0 ? Math.max(...voicing) : r.floorLow - 1;
  return Math.min(r.floorHigh, Math.max(r.floorLow, top + 1));
}

/** Every MIDI note from `floor` to floor + span whose pitch class is in `pcs`, ascending. */
export function riffLadder(floor: number, pcs: readonly number[], config: MusicConfig = DEFAULT_MUSIC_CONFIG): number[] {
  const set = new Set(pcs.map(mod12));
  const out: number[] = [];
  for (let n = floor; n <= floor + config.riff.span; n++) if (set.has(mod12(n))) out.push(n);
  return out;
}

/**
 * The chord tone nearest to rung `index` of `ladder`, counted in rungs. A tie
 * goes the way the line is moving (`direction` > 0 up, < 0 down; 0 = down),
 * so a snapped note keeps the motif's contour instead of piling onto one
 * pitch. The rung's own note when the ladder has no chord tone.
 */
export function chordToneRung(ladder: readonly number[], index: number, chordPcs: readonly number[], direction: number): number {
  const i = Math.min(Math.max(0, index), ladder.length - 1);
  const isTone = (k: number): boolean => k >= 0 && k < ladder.length && chordPcs.includes(mod12(ladder[k] as number));
  const first = direction > 0 ? 1 : -1;
  for (let d = 0; d < ladder.length; d++) {
    if (isTone(i + first * d)) return ladder[i + first * d] as number;
    if (isTone(i - first * d)) return ladder[i - first * d] as number;
  }
  return ladder[i] as number;
}

const MOTIF_SALT = 0x41ff;
const VELOCITY_SALT = 0x41fe;

/**
 * Index into RIFF_MOTIFS for `phrase`: seeded by (seed, phrase), never
 * `previous` (unless there is only one motif). Same scheme as pickFill.
 */
export function pickMotif(seed: number, phrase: number, previous: number | null): number {
  const n = RIFF_MOTIFS.length;
  const exclude = previous !== null && previous >= 0 && previous < n && n > 1;
  const choices = exclude ? n - 1 : n;
  let k = Math.min(choices - 1, Math.floor(hash01(seed, MOTIF_SALT, phrase) * choices));
  if (exclude && k >= (previous as number)) k++;
  return k;
}

export interface MotifHit {
  /** Ladder rung, 0 = lowest. */
  rung: number;
  /** 0..1, before config.riff.gain. */
  velocity: number;
}

/** The motif's note on step `stepInBar` of its bar `half` (0 or 1), if the density unlocks it. */
export function motifHit(motif: RiffMotif, half: number, stepInBar: number, density: number): MotifHit | null {
  const b = half % 2 === 0 ? 0 : 1;
  const c = motif.notes[b][stepInBar];
  if (c === undefined || c === '.') return null;
  if (Number(motif.min[b][stepInBar]) > density) return null;
  return { rung: Number(c), velocity: Number(motif.vel[b][stepInBar]) / 9 };
}

/**
 * The nearest note after (`dir` 1) or before (`dir` -1) the given position
 * that the density plays, wrapping round the 2 bars; null if none.
 */
export function adjacentMotifHit(motif: RiffMotif, half: number, stepInBar: number, density: number, dir: 1 | -1): MotifHit | null {
  const cycle = 2 * STEPS_PER_BAR;
  const at = (half % 2) * STEPS_PER_BAR + stepInBar;
  for (let k = 1; k <= cycle; k++) {
    const p = (((at + dir * k) % cycle) + cycle) % cycle;
    const hit = motifHit(motif, Math.floor(p / STEPS_PER_BAR), p % STEPS_PER_BAR, density);
    if (hit) return hit;
  }
  return null;
}

export interface RiffStepInput {
  step: number;
  swing: number;
  on: boolean;
  /** Density zone, 0 sparse .. 2 busy (riffDensityZone). */
  density: number;
  articulation: RiffArticulation;
  /** Key and mood in effect this bar. */
  key: number;
  mood: Mood;
  /** Pitch classes of the harmonic context chord. */
  chordPcs: readonly number[];
  /** The chord voicing the riff sits above this bar; called at most once per bar, when the riff first needs it. */
  voicing: () => readonly number[];
}

interface Sounding {
  voice: number;
  note: number;
  /** Step whose events carry the noteOff, and its time in beats. */
  offStep: number;
  offTime: number;
}

export class RiffPart {
  private phrase: number | null = null;
  private motifIndex = 0;
  private bar: number | null = null;
  /** This bar's ladder; null until the riff needs it. */
  private ladder: number[] | null = null;
  private sounding: Sounding | null = null;
  private playing = false;
  /** The last riff note started in this bar. */
  private last: number | null = null;

  constructor(
    private readonly newVoice: () => number,
    private readonly seed: number,
    private readonly config: MusicConfig = DEFAULT_MUSIC_CONFIG,
  ) {}

  reset(): void {
    this.phrase = null;
    this.motifIndex = 0;
    this.bar = null;
    this.ladder = null;
    this.sounding = null;
    this.playing = false;
    this.last = null;
  }

  /** The riff is playing (on at the last step). */
  get active(): boolean {
    return this.playing;
  }

  /** The last riff note started in the current bar while the riff is on, else null. */
  get note(): number | null {
    return this.last;
  }

  /** The motif of the current phrase. */
  get motif(): RiffMotif {
    return RIFF_MOTIFS[this.motifIndex] as RiffMotif;
  }

  step(input: RiffStepInput): MusicEvent[] {
    const cfg = this.config;
    const { step } = input;
    const bar = barOf(step);
    const sib = stepInBar(step);
    const pos = phrasePosition(step, cfg.time.phraseBars);
    if (pos.phrase !== this.phrase) {
      this.motifIndex = pickMotif(this.seed, pos.phrase, this.phrase === null ? null : this.motifIndex);
      this.phrase = pos.phrase;
    }
    if (bar !== this.bar) {
      this.bar = bar;
      this.ladder = null;
      this.last = null;
    }
    const time = stepToBeats(step, input.swing, 0, cfg.time.maxSwing);
    const due = this.sounding !== null && this.sounding.offStep <= step ? this.sounding.offTime : null;

    if (!input.on) {
      this.playing = false;
      this.last = null;
      return this.release(step, due === null ? time : Math.min(due, time));
    }

    const entering = !this.playing;
    this.playing = true;
    const half = pos.barInPhrase % 2;
    const density = Math.max(0, input.density - input.articulation.thin);
    let hit = motifHit(this.motif, half, sib, density);
    let snap = cfg.riff.strongSteps.includes(sib);
    let direction = 0;
    if (hit && snap) direction = hit.rung - (adjacentMotifHit(this.motif, half, sib, density, -1)?.rung ?? hit.rung);
    if (!hit && entering) {
      hit = adjacentMotifHit(this.motif, half, sib, density, 1);
      snap = true;
    }

    const out: MusicEvent[] = [];
    // A note whose gate ends on this step, before any new note starts, is released first.
    if (due !== null && (!hit || due < time - 1e-9)) out.push(...this.release(step, due));
    if (!hit) return out;

    const ladder = this.ladderFor(input);
    const note = snap ? chordToneRung(ladder, hit.rung, input.chordPcs, direction) : (ladder[Math.min(hit.rung, ladder.length - 1)] as number);
    const prev = this.sounding;
    const legato = prev !== null && prev.note !== note;
    if (prev) out.push(...this.release(step, time, legato));

    const voice = this.newVoice();
    const jitter = (hash01(this.seed, VELOCITY_SALT, step) * 2 - 1) * cfg.riff.velocityJitter;
    const on: NoteOnEvent = {
      kind: 'noteOn',
      layer: 'lead',
      step,
      time,
      voice,
      note,
      velocity: Math.min(1, Math.max(0.05, hit.velocity * cfg.riff.gain * (1 + jitter))),
      legato,
      glideFrom: legato && prev ? prev.note : null,
    };
    out.push(on);
    this.last = note;

    const end = Math.min(time + input.articulation.gate / STEPS_PER_BEAT, (bar + 1) * BEATS_PER_BAR);
    const offStep = Math.floor(end * STEPS_PER_BEAT + 1e-9);
    this.sounding = { voice, note, offStep, offTime: end };
    if (offStep <= step) out.push(...this.release(step, end));
    return out;
  }

  /** noteOff for the sounding riff note, if any, at `time` (never before `step`'s own grid time). */
  release(step: number, time: number, legato = false): NoteOffEvent[] {
    const s = this.sounding;
    if (!s) return [];
    this.sounding = null;
    return [{ kind: 'noteOff', layer: 'lead', step, time: Math.max(time, step / STEPS_PER_BEAT), voice: s.voice, note: s.note, legato }];
  }

  private ladderFor(input: RiffStepInput): number[] {
    if (!this.ladder) {
      const pcs = [...new Set([...input.chordPcs, ...leadPcs(input.key, input.mood)])];
      this.ladder = riffLadder(riffFloor(input.voicing(), this.config), pcs, this.config);
    }
    return this.ladder;
  }
}
