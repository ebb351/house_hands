// The chord-pose table: mood x right-hand pose -> chord. DATA, tuned by ear.
//
// Poses are written like poseLabel() in src/features/types.ts: four
// characters for index, middle, ring, pinky, a letter when the finger is up
// ("IM.." = index + middle). Mask bit 0 = index ... bit 3 = pinky.
//
// Scheme (OVERVIEW "Chord poses"):
// - Finger count picks the family: 1 = home (settled), 2 = away (moving),
//   3 = tension (wants to resolve), 4 = lift (one big open chord).
// - The ladder poses (I..., IM.., IMR., IMRP) are each family's core chord and
//   are written plain (no variant fields). Comfortable poses (I..P, ..RP, .MRP)
//   get the next most useful chords; awkward ones (..R., I.R., .M.P, I.RP) get
//   rarer colours and voicings.
// - The same pose keeps the same job across moods where the scale allows, so
//   what you learn in one mood carries over:
//     home    I... tonic | ...P tonic, high and open, one colour richer
//             .M.. tonic substitute (relative major / minor) | ..R. tonic sus4
//     away    IM.. subdominant | I..P 6th-degree chord | ..RP 7th- or 3rd-degree chord
//             .MR. subdominant, richer and higher | .M.P and I.R. rarer moving chords
//     tension IMR. dominant sus (v7sus4) or the mode's cadence chord | .MRP v
//             IM.P / I.RP sus and half-diminished colours
//     lift    IMRP the mode's "Lydian" chord (maj9♯11), open, one colour richer:
//             the brightest diatonic sound there is, which is what a lift wants.
// - Minor-centred deep house taste: m7/m9/m11, maj7/maj9, 7sus4/9sus4. A
//   diminished chord only ever appears as a m7♭5 tension chord (buildChord never
//   leaves a diminished triad bare).
//
// Every entry is a scale degree of the active key + mood (0 = tonic), so every
// pose is in key in every key; colour comes from the global colour control
// plus the entry's shift. Chord names in the comments are for key F at the
// default colour (9th).

import { popcount4, poseLabel } from '../features/types';
import type { ChordSpec, MoodId } from './theory';
import type { ChordFamily } from './types';

export type PoseLabel =
  | 'I...' | '.M..' | '..R.' | '...P'
  | 'IM..' | 'I.R.' | 'I..P' | '.MR.' | '.M.P' | '..RP'
  | 'IMR.' | 'IM.P' | 'I.RP' | '.MRP'
  | 'IMRP';

export interface ChordTableEntry extends ChordSpec {
  /** 'open' = wide spread voicing (lift). Default 'close'. */
  voicing?: 'close' | 'open';
  /** Semitones added to the voicing's target centre (a "higher voicing" variant). Default 0. */
  registerShift?: number;
}

/** Shorthands for the table. */
const tonicHigh: ChordTableEntry = { degree: 0, colourShift: 1, voicing: 'open', registerShift: 5 };
const tonicSus: ChordTableEntry = { degree: 0, sus: 'sus4' };
const lift = (degree: number): ChordTableEntry => ({ degree, colourShift: 1, voicing: 'open', registerShift: 3 });

export const CHORD_TABLE: Readonly<Record<MoodId, Readonly<Record<PoseLabel, ChordTableEntry>>>> = {
  // Darkest. F Phrygian: F G♭ A♭ B♭ C D♭ E♭. The ♭2 makes the tonic's 9th an
  // avoid note, so the tonic is m7(11). The ♭II-i "Phrygian cadence" is the
  // mode's tension core; the 5th degree is diminished so it only appears as a
  // m7♭5 colour.
  phrygian: {
    // home
    'I...': { degree: 0 }, //               Fm7(11)  tonic
    '...P': tonicHigh, //                   Fm7(11)  high, open
    '.M..': { degree: 5 }, //               D♭maj9   relative major
    '..R.': tonicSus, //                    F7sus4
    // away
    'IM..': { degree: 3 }, //               B♭m9     iv
    'I..P': { degree: 6 }, //               E♭m9     ♭vii (minor in Phrygian: moving, not pulling)
    '..RP': { degree: 2 }, //               A♭9      ♭III7
    '.MR.': { degree: 3, colourShift: 1, registerShift: 4 }, // B♭m11
    '.M.P': { degree: 2, sus: 'sus4' }, //  A♭9sus4
    'I.R.': { degree: 6, colourShift: 1, registerShift: 4 }, // E♭m11
    // tension
    'IMR.': { degree: 1 }, //               G♭maj9   ♭II, resolves down a semitone to i
    '.MRP': { degree: 4 }, //               Cm7♭5(11) v°
    'IM.P': { degree: 6, sus: 'sus4' }, //  E♭9sus4
    'I.RP': { degree: 2, colourShift: 1 }, // A♭13
    // lift
    'IMRP': lift(1), //                     G♭maj9(♯11) open
  },
  // Dark. F natural minor: F G A♭ B♭ C D♭ E♭. The classic deep house palette:
  // i, iv, ♭VI, ♭VII; tension from the v7sus4 (a dominant without the
  // borrowed major 3rd) and the minor v.
  aeolian: {
    'I...': { degree: 0 }, //               Fm9
    '...P': tonicHigh, //                   Fm11     high, open
    '.M..': { degree: 2 }, //               A♭maj9   relative major
    '..R.': tonicSus, //                    F9sus4
    'IM..': { degree: 3 }, //               B♭m9     iv
    'I..P': { degree: 5 }, //               D♭maj9   ♭VI
    '..RP': { degree: 6 }, //               E♭9      ♭VII
    '.MR.': { degree: 3, colourShift: 1, registerShift: 4 }, // B♭m11
    '.M.P': { degree: 6, sus: 'sus4' }, //  E♭9sus4
    'I.R.': { degree: 3, sus: 'sus4' }, //  B♭9sus4
    'IMR.': { degree: 4, sus: 'sus4' }, //  C7sus4   v sus, pulls home
    '.MRP': { degree: 4 }, //               Cm7(11)  minor v
    'IM.P': { degree: 6, colourShift: 1 }, // E♭13
    'I.RP': { degree: 1 }, //               Gm7♭5(11) ii°
    'IMRP': lift(5), //                     D♭maj9(♯11) open
  },
  // Warm. F Dorian: F G A♭ B♭ C D E♭. The major IV (B♭9) is the Dorian
  // signature, so it is the away core.
  dorian: {
    'I...': { degree: 0 }, //               Fm9
    '...P': tonicHigh, //                   Fm11     high, open
    '.M..': { degree: 2 }, //               A♭maj9   ♭III
    '..R.': tonicSus, //                    F9sus4
    'IM..': { degree: 3 }, //               B♭9      IV
    'I..P': { degree: 6 }, //               E♭maj9   ♭VII (relative major)
    '..RP': { degree: 1 }, //               Gm7(11)  ii
    '.MR.': { degree: 3, colourShift: 1, registerShift: 4 }, // B♭13
    '.M.P': { degree: 6, colourShift: 1, registerShift: 4 }, // E♭maj13
    'I.R.': { degree: 3, sus: 'sus4' }, //  B♭9sus4
    'IMR.': { degree: 4, sus: 'sus4' }, //  C9sus4   v sus
    '.MRP': { degree: 4 }, //               Cm9      v
    'IM.P': { degree: 5 }, //               Dm7♭5(11) vi°
    'I.RP': { degree: 4, colourShift: 1, voicing: 'open' }, // Cm11 open
    'IMRP': lift(2), //                     A♭maj9(♯11) open
  },
  // Bright. F Mixolydian: F G A B♭ C D E♭. The tonic is a dominant chord
  // (F9); ♭VII-I is the mode's cadence and its Lydian chord is the lift.
  mixolydian: {
    'I...': { degree: 0 }, //               F9
    '...P': tonicHigh, //                   F13      high, open
    '.M..': { degree: 5 }, //               Dm7(11)  vi (relative minor)
    '..R.': tonicSus, //                    F9sus4
    'IM..': { degree: 3 }, //               B♭maj9   IV
    'I..P': { degree: 1 }, //               Gm9      ii
    '..RP': { degree: 4 }, //               Cm9      v
    '.MR.': { degree: 3, colourShift: 1, registerShift: 4 }, // B♭maj13
    '.M.P': { degree: 1, colourShift: 1, registerShift: 4 }, // Gm11
    'I.R.': { degree: 1, sus: 'sus4' }, //  G9sus4
    'IMR.': { degree: 4, sus: 'sus4' }, //  C9sus4
    '.MRP': { degree: 6 }, //               E♭maj9   ♭VII, the Mixolydian cadence back to I
    'IM.P': { degree: 2 }, //               Am7♭5(11) iii°
    'I.RP': { degree: 4, colourShift: 1, voicing: 'open' }, // Cm11 open
    'IMRP': lift(6), //                     E♭maj9(♯11) open
  },
};

/** The ladder poses: the core chord of each family. */
export const LADDER_POSES: Readonly<Record<ChordFamily, number>> = { home: 0b0001, away: 0b0011, tension: 0b0111, lift: 0b1111 };

const FAMILIES: readonly (ChordFamily | null)[] = [null, 'home', 'away', 'tension', 'lift'];

/** Family of a pose mask by its finger count; null for 0 (fist = rest). */
export function poseFamily(mask: number): ChordFamily | null {
  return FAMILIES[popcount4(mask & 15)] ?? null;
}

/** Table entry for mood + mask, or null for the fist (0). */
export function chordEntry(moodId: MoodId, mask: number): ChordTableEntry | null {
  const m = mask & 15;
  if (m === 0) return null;
  return CHORD_TABLE[moodId][poseLabel(m) as PoseLabel];
}
