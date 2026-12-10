// Chord voicing: which MIDI notes play a chord.
//
// Every way of placing the chord's pitch classes inside the voicing band
// (config.voicing.minNote..maxNote, above the whole bass register) is scored,
// and the cheapest wins:
//   cost = moveWeight   x total voice movement from the previous voicing
//        + centreWeight x |mean pitch - target centre|
//        + spanWeight   x |span - the style's preferred span|
//        + bottomExtensionCost when the lowest note is a 9th/11th/13th/sus2
//        + omitCost per left-out root / fifth
//        + the style's clusterCost per neighbouring pair <= 2 semitones apart
// The target centre follows the voicing height (plus the table entry's
// register shift). Because movement is part of the cost, a height change
// walks the voicing up or down through inversions instead of jumping, and an
// unchanged chord at an unchanged height keeps exactly the same notes (so a
// held pad is not retriggered).
//
// Hard rules for every candidate:
// - 3..maxNotes notes (an 11th chord drops its perfect fifth; with 4+ tones
//   the root and the perfect fifth may also be left out, as the bass plays the root);
// - span within the style's maxSpan;
// - no note a semitone (mod 12) above a lower note, i.e. no minor 2nd or
//   minor 9th anywhere in the voicing (a maj7 keeps its 7th above the root,
//   a 9th stays above a minor 3rd);
// - no close interval at the bottom (below lowIntervalNote the two lowest
//   notes are at least lowIntervalMin apart).

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { mod12, type Chord, type ChordTone } from './theory';

export type VoicingStyle = 'close' | 'open';

/** Chord tones the voicing may use, at most `maxNotes` of them (perfect fifth dropped first, then the root). */
export function voicingTones(chord: Chord, maxNotes: number): ChordTone[] {
  const tones = [...chord.tones];
  const drop = (pred: (t: ChordTone) => boolean): void => {
    if (tones.length <= maxNotes) return;
    const i = tones.findIndex(pred);
    if (i >= 0) tones.splice(i, 1);
  };
  drop((t) => t.role === 'fifth' && t.interval === 7);
  drop((t) => t.role === 'root');
  drop((t) => t.role === 'fifth');
  return tones.slice(0, Math.max(3, maxNotes));
}

/** Pitch classes of voicingTones(). */
export function voicingPcs(chord: Chord, maxNotes: number): number[] {
  return voicingTones(chord, maxNotes).map((t) => t.pc);
}

/**
 * Total voice movement between two voicings, in semitones: each note's
 * distance to the nearest note of the other voicing, summed both ways and
 * halved (so it works when the note counts differ). 0 for identical voicings.
 */
export function voiceMovement(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const nearest = (x: number, set: readonly number[]): number => Math.min(...set.map((y) => Math.abs(x - y)));
  let sum = 0;
  for (const x of a) sum += nearest(x, b);
  for (const y of b) sum += nearest(y, a);
  return sum / 2;
}

/** True when some note is a semitone (mod 12) above a lower note: a minor 2nd / minor 9th clash. */
export function hasMinorNinth(notes: readonly number[]): boolean {
  const s = [...notes].sort((x, y) => x - y);
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length; j++) {
      if (mod12((s[j] as number) - (s[i] as number)) === 1) return true;
    }
  }
  return false;
}

export function targetCentre(height: number, registerShift: number, config: MusicConfig = DEFAULT_MUSIC_CONFIG): number {
  const v = config.voicing;
  const h = Math.min(1, Math.max(0, height));
  return v.centreLow + h * (v.centreHigh - v.centreLow) + registerShift;
}

export interface VoiceOptions {
  /** 0..1 */
  height: number;
  style?: VoicingStyle;
  /** Semitones added to the target centre. */
  registerShift?: number;
  /** The voicing currently sounding (or last sounded), for voice leading; null/empty = none. */
  previous?: readonly number[] | null;
}

/** MIDI notes (ascending) for `chord`. Deterministic. */
export function voiceChord(chord: Chord, opts: VoiceOptions, config: MusicConfig = DEFAULT_MUSIC_CONFIG): number[] {
  const v = config.voicing;
  const style = v[opts.style ?? 'close'];
  const tones = voicingTones(chord, v.maxNotes);
  const optional = tones.map((t) => tones.length >= 4 && (t.role === 'root' || (t.role === 'fifth' && t.interval === 7)));
  const extensions = new Set(
    tones.filter((t) => t.role === 'ninth' || t.role === 'eleventh' || t.role === 'thirteenth' || t.role === 'sus2').map((t) => t.pc),
  );
  const target = targetCentre(opts.height, opts.registerShift ?? 0, config);
  const prev = opts.previous && opts.previous.length > 0 ? opts.previous : null;

  const cost = (cand: readonly number[], omitted: number): number => {
    const span = (cand[cand.length - 1] as number) - (cand[0] as number);
    const mean = cand.reduce((s, x) => s + x, 0) / cand.length;
    return (
      (prev ? v.moveWeight * voiceMovement(prev, cand) : 0) +
      v.centreWeight * Math.abs(mean - target) +
      v.spanWeight * Math.abs(span - style.preferredSpan) +
      (extensions.has(mod12(cand[0] as number)) ? v.bottomExtensionCost : 0) +
      v.omitCost * omitted +
      style.clusterCost * clusters(cand)
    );
  };

  // Relax the soft rules step by step if nothing fits (not expected with the defaults; tested).
  const attempts = [
    { maxSpan: style.maxSpan, lowRule: true },
    { maxSpan: style.maxSpan, lowRule: false },
    { maxSpan: style.maxSpan + 12, lowRule: false },
  ];
  const pcs = tones.map((t) => t.pc);
  for (const a of attempts) {
    const best = search(pcs, optional, a.maxSpan, a.lowRule, cost, config);
    if (best) return best;
  }
  // Last resort: stack upward from the band's bottom.
  const out: number[] = [];
  let n = v.minNote;
  for (const pc of pcs) {
    while (mod12(n) !== pc) n++;
    out.push(n);
  }
  return out;
}

function search(
  pcs: readonly number[],
  optional: readonly boolean[],
  maxSpan: number,
  lowRule: boolean,
  cost: (cand: readonly number[], omitted: number) => number,
  config: MusicConfig,
): number[] | null {
  const v = config.voicing;
  const options = pcs.map((pc, i) => {
    const notes: (number | null)[] = [];
    for (let n = v.minNote; n <= v.maxNote; n++) if (mod12(n) === pc) notes.push(n);
    if (optional[i]) notes.push(null);
    return notes;
  });
  let best: number[] | null = null;
  let bestCost = Infinity;
  const pick: number[] = [];
  let omitted = 0;
  const visit = (i: number): void => {
    if (i === options.length) {
      if (pick.length < 3) return;
      const cand = [...pick].sort((x, y) => x - y);
      const span = (cand[cand.length - 1] as number) - (cand[0] as number);
      if (span > maxSpan) return;
      if (hasMinorNinth(cand)) return;
      if (lowRule && (cand[0] as number) < v.lowIntervalNote && (cand[1] as number) - (cand[0] as number) < v.lowIntervalMin) return;
      const c = cost(cand, omitted);
      // Ties: the lower voicing wins (deterministic).
      if (c < bestCost - 1e-9 || (Math.abs(c - bestCost) <= 1e-9 && best !== null && lexLess(cand, best))) {
        best = cand;
        bestCost = c;
      }
      return;
    }
    for (const n of options[i] as (number | null)[]) {
      if (n === null) {
        omitted++;
        visit(i + 1);
        omitted--;
      } else {
        pick.push(n);
        visit(i + 1);
        pick.pop();
      }
    }
  };
  visit(0);
  return best;
}

/** Neighbouring notes (sorted voicing) 2 semitones or less apart. */
function clusters(sorted: readonly number[]): number {
  let n = 0;
  for (let i = 1; i < sorted.length; i++) if ((sorted[i] as number) - (sorted[i - 1] as number) <= 2) n++;
  return n;
}

function lexLess(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if ((a[i] as number) !== (b[i] as number)) return (a[i] as number) < (b[i] as number);
  }
  return a.length < b.length;
}
