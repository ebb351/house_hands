// Bass generator: sub-heavy line from the root, fifth, octave and flat
// seventh of the current chord (fifth and seventh only where they are in the
// scale), syncopated around the kick. Pure function of step + context.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { BASS_VARIANTS, type BassPattern } from './patterns';
import { inScale, mod12, type Chord } from './theory';
import { stepInBar, stepToBeats, STEPS_PER_BAR } from './time';
import type { NoteEvent } from './types';

export interface BassContext {
  step: number;
  swing: number;
  intensity: number;
  variant: number;
  /** The harmonic context chord (sounding, or the last one while chords rest). */
  chord: Chord;
}

/** MIDI note of the bass root: the chord root's pitch class in rootLow..rootLow+11. */
export function bassRoot(rootPc: number, config: MusicConfig = DEFAULT_MUSIC_CONFIG): number {
  const low = config.bass.rootLow;
  return low + mod12(rootPc - low);
}

/** Semitones above the bass root for a pattern symbol, with out-of-scale fifth / seventh replaced. */
export function bassInterval(symbol: string, chord: Chord): number | null {
  switch (symbol) {
    case 'R':
      return 0;
    case 'O':
      return 12;
    case '5':
      return inScale(chord.root + 7, chord.key, chord.mood) ? 7 : 0;
    case '7':
      return inScale(chord.root + 10, chord.key, chord.mood) ? 10 : 12;
    default:
      return null;
  }
}

function active(p: BassPattern, sib: number, intensity: number): boolean {
  const sym = p.notes[sib];
  const m = p.min[sib];
  if (sym === undefined || sym === '.' || m === undefined || m === '.') return false;
  return intensity + 1e-9 >= Number(m) / 10;
}

export function bassNotes(ctx: BassContext, config: MusicConfig = DEFAULT_MUSIC_CONFIG): NoteEvent[] {
  const p = BASS_VARIANTS[Math.min(Math.max(0, ctx.variant), BASS_VARIANTS.length - 1)];
  if (!p) return [];
  const sib = stepInBar(ctx.step);
  if (!active(p, sib, ctx.intensity)) return [];
  const iv = bassInterval(p.notes[sib] as string, ctx.chord);
  if (iv === null) return [];

  // Length: the pattern's, cut at the next sounding bass note and at the bar line.
  let end = Math.min(STEPS_PER_BAR, sib + Math.max(1, Number(p.len[sib]) || 1));
  for (let s = sib + 1; s < end; s++) {
    if (active(p, s, ctx.intensity)) {
      end = s;
      break;
    }
  }
  const barStart = ctx.step - sib;
  const start = stepToBeats(ctx.step, ctx.swing, 0, config.time.maxSwing);
  const endBeats = stepToBeats(barStart + end, ctx.swing, 0, config.time.maxSwing) - config.bass.releaseGapSteps / 4;
  const duration = Math.max(0.05, endBeats - start);
  const vel = Number(p.vel[sib]) / 9;
  return [
    {
      kind: 'note',
      layer: 'bass',
      step: ctx.step,
      time: start,
      note: bassRoot(ctx.chord.root, config) + iv,
      velocity: Math.min(1, vel * config.bass.gain * (0.85 + 0.15 * ctx.intensity)),
      duration,
    },
  ];
}
