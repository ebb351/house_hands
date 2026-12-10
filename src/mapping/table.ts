// THE MAPPING TABLE: which hand feature drives which music control, and how.
// Data, not code paths (OVERVIEW section 4): to change an assignment or a
// range, edit one row. The mapper (mapper.ts) interprets the rows generically;
// table.test.ts checks every gesture-driven control has exactly one row.
//
// Where the numbers come from: the owner's guided capture
// (src/features/__fixtures__/ownerCapture.json.gz), replayed through the
// FeatureExtractor. The capture is 33 held poses with the hands at
// 0.21-0.25 m from the camera, so it gives RESTING values (roll, x, y,
// depth, openness per pose) but no deliberate sweeps of height, side to side
// or depth. Spans marked "untested" are guesses around the measured rest.
//
// Measured (median [p5, p95] over all hold frames of that hand):
//   left  roll +4 deg [-12, +13]   x 0.20 [0.14, 0.27] (swipes to 0.085)   y 0.57 [0.48, 0.65]   depth 0.17 [0.12, 0.26]
//   right roll -1 deg [-10, +10]   x 0.79 [0.74, 0.82]                     y 0.60 [0.48, 0.65]   depth 0.18 [0.11, 0.25]
// (roll spread includes the slow deliberate tilts most holds asked for; the
// one left hold without them, motion-none, stayed within 0..+10 deg.)

import type { Slot } from '../features/types';
import type { RangeCurve, ZoneCurve } from './curves';
import type { BoolFeature, NumFeature } from './features';
import type { BoolTarget, NumberTarget, Target } from './types';
import { VARIANT_COUNT } from '../music/sequencer';

/** A row only acts while a finger is (or is not) up; otherwise its control holds its value. */
export interface Condition {
  feature: BoolFeature;
  is: boolean;
}

interface RowBase {
  hand: Slot;
  /** While false the row's control holds (not written). */
  onlyWhile?: Condition;
}

/** Finger up -> boolean control. */
export interface SwitchRow extends RowBase {
  kind: 'switch';
  feature: BoolFeature;
  target: BoolTarget;
}

/** Continuous feature -> continuous control. */
export interface RangeRow extends RowBase {
  kind: 'range';
  feature: NumFeature;
  target: NumberTarget;
  curve: RangeCurve;
}

/** Continuous feature -> one of N zones (e.g. pattern variant). */
export interface ZoneRow extends RowBase {
  kind: 'zones';
  feature: NumFeature;
  target: NumberTarget;
  curve: ZoneCurve;
}

/** Feature value written as is (the chord pose mask). */
export interface DirectRow extends RowBase {
  kind: 'direct';
  feature: NumFeature;
  target: NumberTarget;
}

/** One-shot event -> one-shot action (flick -> fill), once per event. */
export interface EventRow extends RowBase {
  kind: 'event';
  event: 'flick';
  target: 'fill';
}

export type MappingRow = SwitchRow | RangeRow | ZoneRow | DirectRow | EventRow;
export type MappingTable = readonly MappingRow[];

/** Comfortable height range for both hands (display y; smaller = higher). Rest y 0.57-0.60 from the capture; span untested. */
const HEIGHT: readonly [number, number] = [0.25, 0.85];

export const DEFAULT_TABLE: MappingTable = [
  // ---------------- Left hand: groove ----------------
  // Fingers -> layers (fist = kick only). Capture: all layer-* holds read their labelled fingers.
  { hand: 'left', kind: 'switch', feature: 'thumbUp', target: 'layers.bass' },
  { hand: 'left', kind: 'switch', feature: 'indexUp', target: 'layers.hats' },
  { hand: 'left', kind: 'switch', feature: 'middleUp', target: 'layers.clap' },
  { hand: 'left', kind: 'switch', feature: 'ringUp', target: 'layers.perc' },
  { hand: 'left', kind: 'switch', feature: 'pinkyUp', target: 'layers.shaker' },
  // Height -> intensity (higher = more). Rest y 0.57 (capture) reads ~0.47; span untested.
  // Deadband 0.02: pattern hits unlock at intensity steps of 0.1 (patterns.ts), so jitter cannot flick a hit in and out.
  { hand: 'left', kind: 'range', feature: 'y', target: 'intensity', curve: { in: HEIGHT, out: [0, 1], invert: true, deadband: 0.02 } },
  // Left <-> right -> variant, 4 zones. Capture: x 0.14-0.27 at rest (median 0.20, zone 1), swipes reached 0.085;
  // the inner end (0.45, towards the screen centre) is untested. Hysteresis 0.25 of a zone (0.025 in x).
  { hand: 'left', kind: 'zones', feature: 'x', target: 'variant', curve: { in: [0.05, 0.45], out: [0, 1], zones: VARIANT_COUNT, hysteresis: 0.25 } },
  // Roll -> DJ filter: tilt left on screen (anticlockwise) = low-pass, right = high-pass, like the panel slider.
  // Dead zone: rest +4 deg (capture median) +-10 (resting jitter 0..+10 in the untilted hold). Full at +-45 from rest: untested.
  {
    hand: 'left',
    kind: 'range',
    feature: 'roll',
    target: 'grooveFilter',
    curve: { in: [4 - 45, 4 + 45], out: [-1, 1], deadZone: { centre: 4, halfWidth: 10 }, deadband: 0.01 },
  },
  // Flick -> fill. Capture: 12/12 flicks fire, none elsewhere (feature tuning, phase 2).
  { hand: 'left', kind: 'event', event: 'flick', target: 'fill' },

  // ---------------- Right hand: harmony and lead ----------------
  // Chord pose mask as is (the core reads it on the bar line). Capture: all 16 chord holds read right.
  { hand: 'right', kind: 'direct', feature: 'pose', target: 'pose' },
  // Height -> voicing height, held while the thumb is out (the lead uses the height then).
  // Deadband 0.04: the voicing is re-chosen each bar from its centre (58..71 MIDI); 0.04 = half a semitone of centre.
  {
    hand: 'right',
    kind: 'range',
    feature: 'y',
    target: 'voicingHeight',
    onlyWhile: { feature: 'thumbUp', is: false },
    curve: { in: HEIGHT, out: [0, 1], invert: true, deadband: 0.04 },
  },
  // Left <-> right -> chord cutoff: further left on screen = darker, right = brighter (the slider's direction).
  // Capture: x 0.74-0.82 at rest (median 0.79 -> cutoff ~0.64, near the 0.6 default); span 0.55-0.95 untested.
  { hand: 'right', kind: 'range', feature: 'x', target: 'chordCutoff', curve: { in: [0.55, 0.95], out: [0.1, 1], deadband: 0.01 } },
  // Alternative (OVERVIEW's original assignment), swap for the row above: openness -> chord cutoff.
  // Capture: openness follows the pose (one finger 0.35-0.54, two 0.57-0.74, three 0.73-0.85, four 0.89).
  // { hand: 'right', kind: 'range', feature: 'openness', target: 'chordCutoff', curve: { in: [0.3, 0.95], out: [0.1, 1], deadband: 0.01 } },
  // Roll -> stab <-> pad: tilt right on screen (clockwise) = towards pad. Rest -1 deg (capture median) reads 0.5
  // (the middle rhythm, 'chops'); +-40 deg span untested. Deadband 0.03 so a rest on a rhythm boundary does not flip per bar.
  { hand: 'right', kind: 'range', feature: 'roll', target: 'stabPad', curve: { in: [-1 - 40, -1 + 40], out: [0, 1], deadband: 0.03 } },
  // Depth -> send, further away = wetter. Capture: depth 0.11-0.25 (0.20-0.26 m); rest 0.18 reads 0.18.
  // Far end 0.6 (0.42 m) untested; capped at 0.8 (high send may sound grainy, OVERVIEW open questions).
  { hand: 'right', kind: 'range', feature: 'depth', target: 'send', curve: { in: [0.12, 0.6], out: [0.1, 0.8], deadband: 0.01 } },
  // Thumb out -> lead on. Capture: the thumb read down in every chord hold (0% up), so chords alone never play the lead.
  { hand: 'right', kind: 'switch', feature: 'thumbUp', target: 'leadOn' },
  // Height -> lead note while the thumb is out. Deadband 0.025 of the height range: the lead scale has
  // ~11 notes (1/11 = 0.09 each) and lead.ts keeps a note until 0.3 of a slice (0.027) past its edge, so
  // together a hand needs ~0.55 of a slice past an edge to change note; jitter of +-0.025 never moves it.
  {
    hand: 'right',
    kind: 'range',
    feature: 'y',
    target: 'leadHeight',
    onlyWhile: { feature: 'thumbUp', is: true },
    curve: { in: HEIGHT, out: [0, 1], invert: true, deadband: 0.025 },
  },
];

/** The targets a hand's rows drive: what that hand owns while it is in frame. */
export function ownedTargets(slot: Slot, table: MappingTable = DEFAULT_TABLE): ReadonlySet<Target> {
  return new Set(table.filter((r) => r.hand === slot).map((r) => r.target));
}

/** Every target any row drives. */
export function mappedTargets(table: MappingTable = DEFAULT_TABLE): ReadonlySet<Target> {
  return new Set(table.map((r) => r.target));
}
