// Pose -> chord lookups (pure). Combines the chord table with buildChord.

import { chordEntry, poseFamily } from './chordTable';
import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { sanitizeControls, type MusicControls } from './controls';
import { asColour, asKey, asMood, buildChord, chordPcs, moodDef, type Chord } from './theory';
import type { ChordFamily, ChordInfo } from './types';

/** A chord chosen by a pose, with the voicing hints from its table entry. */
export interface PoseChord {
  chord: Chord;
  pose: number;
  family: ChordFamily;
  voicing: 'close' | 'open';
  registerShift: number;
}

/** The pose that sets the harmonic context before any pose has been chosen: the home core. */
export const HOME_POSE = 1;

/** Chord for key + mood + colour + pose mask; null for the fist (0). Numbers are sanitised. */
export function chordForPose(key: number, mood: number, colour: number, pose: number): PoseChord | null {
  const m = asMood(mood);
  const mask = Math.round(pose) & 15;
  const entry = chordEntry(moodDef(m).id, mask);
  const family = poseFamily(mask);
  if (!entry || !family) return null;
  return {
    chord: buildChord(asKey(key), m, asColour(colour), entry),
    pose: mask,
    family,
    voicing: entry.voicing ?? 'close',
    registerShift: entry.registerShift ?? 0,
  };
}

export function toChordInfo(pc: PoseChord): ChordInfo {
  return {
    name: pc.chord.name,
    pose: pc.pose,
    family: pc.family,
    degree: pc.chord.degree,
    root: pc.chord.root,
    pcs: chordPcs(pc.chord),
  };
}

/**
 * What the controls' pose would play at the next bar line (null = rest).
 * Callable at any time, e.g. for the HUD's "queued chord" readout. Uses the
 * controls' key, mood and colour, which also take effect at that bar line.
 */
export function queuedChord(controls: Partial<MusicControls>, config: MusicConfig = DEFAULT_MUSIC_CONFIG): ChordInfo | null {
  const c = sanitizeControls(controls, config);
  const pc = chordForPose(c.key, c.mood, c.colour, c.pose);
  return pc ? toChordInfo(pc) : null;
}
