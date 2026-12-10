// Pure model of the music page: key bindings and what they do to the
// controls, the chord-pose grid, the lead pad / lead keys. No DOM here.

import { mergeControls, type ControlsPatch } from '../audio/controls';
import type { GrooveLayers, MusicControls } from '../music/controls';
import { poseFamily } from '../music/chordTable';
import { queuedChord } from '../music/harmony';
import { heightToIndex, leadNotes } from '../music/lead';
import { VARIANT_COUNT } from '../music/sequencer';
import { asMood, midiName, usesFlats } from '../music/theory';
import type { ChordFamily } from '../music/types';
import type { Target } from '../mapping/types';

// ---------------------------------------------------------------------------
// Keyboard

export type LayerName = keyof GrooveLayers;

export type KeyAction =
  | { type: 'transport' }
  | { type: 'layer'; layer: LayerName }
  | { type: 'fill' }
  | { type: 'intensity'; delta: number }
  | { type: 'variantNext' }
  | { type: 'poseBit'; bit: number }
  | { type: 'rest' }
  | { type: 'lead'; slot: number };

export interface KeyBinding {
  /** KeyboardEvent.code (physical key, layout independent). */
  code: string;
  /** What is printed on the key (US layout). */
  label: string;
  group: 'transport' | 'left' | 'right' | 'lead';
  help: string;
  action: KeyAction;
}

/** Number of lead keys (the number row 1..0). */
export const LEAD_KEYS = 10;

const LEAD_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];

/**
 * The keyboard mirrors the two hands: the left hand rests on A S D F (pinky
 * to index, like the left hand's fingers: shaker, perc, clap, hats) with the
 * thumb on V (bass); the right hand rests on J K L ; (index to pinky = the
 * chord-pose fingers). The number row plays the lead, low to high.
 */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  { code: 'Space', label: 'Space', group: 'transport', help: 'start / stop', action: { type: 'transport' } },
  { code: 'KeyV', label: 'V', group: 'left', help: 'bass (thumb)', action: { type: 'layer', layer: 'bass' } },
  { code: 'KeyF', label: 'F', group: 'left', help: 'hats (index)', action: { type: 'layer', layer: 'hats' } },
  { code: 'KeyD', label: 'D', group: 'left', help: 'clap (middle)', action: { type: 'layer', layer: 'clap' } },
  { code: 'KeyS', label: 'S', group: 'left', help: 'percussion (ring)', action: { type: 'layer', layer: 'perc' } },
  { code: 'KeyA', label: 'A', group: 'left', help: 'shaker (pinky)', action: { type: 'layer', layer: 'shaker' } },
  { code: 'KeyG', label: 'G', group: 'left', help: 'fill (flick)', action: { type: 'fill' } },
  { code: 'KeyZ', label: 'Z', group: 'left', help: 'intensity down', action: { type: 'intensity', delta: -0.1 } },
  { code: 'KeyX', label: 'X', group: 'left', help: 'intensity up', action: { type: 'intensity', delta: 0.1 } },
  { code: 'KeyC', label: 'C', group: 'left', help: 'next variant', action: { type: 'variantNext' } },
  { code: 'KeyJ', label: 'J', group: 'right', help: 'index finger', action: { type: 'poseBit', bit: 0 } },
  { code: 'KeyK', label: 'K', group: 'right', help: 'middle finger', action: { type: 'poseBit', bit: 1 } },
  { code: 'KeyL', label: 'L', group: 'right', help: 'ring finger', action: { type: 'poseBit', bit: 2 } },
  { code: 'Semicolon', label: ';', group: 'right', help: 'pinky', action: { type: 'poseBit', bit: 3 } },
  { code: 'KeyH', label: 'H', group: 'right', help: 'rest (fist)', action: { type: 'rest' } },
  ...LEAD_CODES.map<KeyBinding>((code, slot) => ({
    code,
    label: code.slice(5),
    group: 'lead',
    help: slot === 0 ? 'lead, lowest' : slot === LEAD_KEYS - 1 ? 'lead, highest' : 'lead',
    action: { type: 'lead', slot },
  })),
];

const BY_CODE = new Map(KEY_BINDINGS.map((b) => [b.code, b]));

export function bindingForCode(code: string): KeyBinding | null {
  return BY_CODE.get(code) ?? null;
}

/** Height 0..1 of a lead key: the middle of its slice. */
export function leadSlotHeight(slot: number, count = LEAD_KEYS): number {
  return (Math.min(count - 1, Math.max(0, slot)) + 0.5) / count;
}

/** Index of the variant bucket for a continuous 0..1 variant value. */
export function variantIndex(variant: number): number {
  return Math.min(VARIANT_COUNT - 1, Math.max(0, Math.floor(variant * VARIANT_COUNT)));
}

/** The variant value at the middle of bucket `i`. */
export function variantValue(i: number): number {
  const k = ((i % VARIANT_COUNT) + VARIANT_COUNT) % VARIANT_COUNT;
  return (k + 0.5) / VARIANT_COUNT;
}

/**
 * The control change for a key-down action that changes controls directly
 * (layers, intensity, variant, pose). Transport, fill and lead keys are
 * handled by the caller (they are not plain control edits); null for those.
 */
export function controlsForAction(c: MusicControls, a: KeyAction): ControlsPatch | null {
  switch (a.type) {
    case 'layer':
      return { layers: { [a.layer]: !c.layers[a.layer] } };
    case 'intensity':
      return { intensity: Math.round(Math.min(1, Math.max(0, c.intensity + a.delta)) * 100) / 100 };
    case 'variantNext':
      return { variant: variantValue(variantIndex(c.variant) + 1) };
    case 'poseBit':
      return { pose: c.pose ^ (1 << a.bit) };
    case 'rest':
      return { pose: 0 };
    default:
      return null;
  }
}

/** The hand-owned targets a key action would change (empty for transport). */
export function actionTargets(a: KeyAction): readonly Target[] {
  switch (a.type) {
    case 'transport':
      return [];
    case 'layer':
      return [`layers.${a.layer}`];
    case 'fill':
      return ['fill'];
    case 'intensity':
      return ['intensity'];
    case 'variantNext':
      return ['variant'];
    case 'poseBit':
    case 'rest':
      return ['pose'];
    case 'lead':
      return ['leadOn', 'leadHeight'];
  }
}

/**
 * Whether a key action may act while the hands own `owned` (OVERVIEW section
 * 8: a hand in frame owns its controls, the panel only shows them). Keys for
 * controls no hand owns, and transport, always work.
 */
export function keyActionAllowed(a: KeyAction, owned: ReadonlySet<Target>): boolean {
  return !actionTargets(a).some((t) => owned.has(t));
}

/** Convenience for tests and the panel: apply an action's control change. */
export function applyAction(c: MusicControls, a: KeyAction): MusicControls {
  const p = controlsForAction(c, a);
  return p ? mergeControls(c, p) : c;
}

/** True when keyboard shortcuts must leave the event alone (typing in a field). */
export function isTextEntry(target: { tagName?: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const t = (target.type ?? 'text').toLowerCase();
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(t);
}

/**
 * The lead is played by two sources (held number keys, the mouse pad). The
 * most recently pressed one sets the height; the lead is on while any is held.
 */
export class LeadInput {
  /** Held sources, most recent last: key slots as 'k0'..'k9', the pad as 'pad'. */
  private held: { id: string; height: number }[] = [];

  press(id: string, height: number): ControlsPatch {
    this.held = this.held.filter((h) => h.id !== id);
    this.held.push({ id, height });
    return this.state();
  }

  /** Move a held source (the mouse dragging on the pad). */
  move(id: string, height: number): ControlsPatch | null {
    const h = this.held.find((x) => x.id === id);
    if (!h) return null;
    h.height = height;
    return this.state();
  }

  release(id: string): ControlsPatch | null {
    const before = this.held.length;
    this.held = this.held.filter((h) => h.id !== id);
    return this.held.length === before ? null : this.state();
  }

  releaseAll(): ControlsPatch {
    this.held = [];
    return this.state();
  }

  get active(): boolean {
    return this.held.length > 0;
  }

  private state(): ControlsPatch {
    const top = this.held[this.held.length - 1];
    return top ? { leadOn: true, leadHeight: top.height } : { leadOn: false };
  }
}

// ---------------------------------------------------------------------------
// Lead pad

/** Vertical position in a box -> lead height (top = 1, bottom = 0), clamped. */
export function padHeight(clientY: number, top: number, height: number): number {
  if (height <= 0) return 0.5;
  return Math.min(1, Math.max(0, 1 - (clientY - top) / height));
}

/**
 * The lead note a height selects in the controls' key and mood (before the
 * core's strong-beat snap to a chord tone), with its name.
 */
export function leadNoteForHeight(c: Pick<MusicControls, 'key' | 'mood'>, height: number): { note: number; name: string } | null {
  const mood = asMood(c.mood);
  const notes = leadNotes(c.key, mood);
  if (notes.length === 0) return null;
  const note = notes[heightToIndex(height, notes.length, null, 0)] as number;
  return { note, name: midiName(note, usesFlats(c.key, mood)) };
}

// ---------------------------------------------------------------------------
// Chord-pose grid

export interface PoseCell {
  mask: number;
  /** Finger pattern, e.g. "IM.." (index, middle, ring, pinky). */
  fingers: string;
  /** Chord this pose gives in the controls' key, mood and colour ('rest' for the fist). */
  chordName: string;
  /** The family's core ("ladder") pose. */
  ladder: boolean;
  /** Pose of the chord sounding now. */
  sounding: boolean;
  /** Pose selected now, i.e. what lands on the next bar line. */
  queued: boolean;
}

export interface PoseGroup {
  family: ChordFamily | 'rest';
  label: string;
  cells: PoseCell[];
}

/** Display order: the ladder pose first, then the comfortable ones, then the awkward ones (see chordTable.ts). */
export const POSE_ORDER: Readonly<Record<ChordFamily | 'rest', readonly number[]>> = {
  home: [0b0001, 0b1000, 0b0010, 0b0100],
  away: [0b0011, 0b1001, 0b1100, 0b0110, 0b1010, 0b0101],
  tension: [0b0111, 0b1110, 0b1011, 0b1101],
  lift: [0b1111],
  rest: [0],
};

export const FAMILY_LABELS: Readonly<Record<ChordFamily | 'rest', string>> = {
  home: 'home',
  away: 'away',
  tension: 'tension',
  lift: 'lift',
  rest: 'rest',
};

const LADDER = new Set([0b0001, 0b0011, 0b0111, 0b1111]);

export function fingerPattern(mask: number): string {
  return ['I', 'M', 'R', 'P'].map((c, i) => ((mask >> i) & 1 ? c : '.')).join('');
}

/**
 * The 15 poses plus rest, grouped by family, each with the chord name it
 * gives for the controls' key / mood / colour. `soundingPose`: pose of the
 * chord heard now (0 = resting), null when stopped.
 */
export function poseGrid(c: MusicControls, soundingPose: number | null): PoseGroup[] {
  const families: (ChordFamily | 'rest')[] = ['home', 'away', 'tension', 'lift', 'rest'];
  return families.map((family) => ({
    family,
    label: FAMILY_LABELS[family],
    cells: POSE_ORDER[family].map((mask) => {
      const chord = mask === 0 ? null : queuedChord({ ...c, pose: mask });
      return {
        mask,
        fingers: fingerPattern(mask),
        chordName: chord ? chord.name : 'rest',
        ladder: LADDER.has(mask),
        sounding: soundingPose !== null && soundingPose === mask,
        queued: c.pose === mask,
      };
    }),
  }));
}

/** Family of a pose mask, 'rest' for 0. */
export function familyOf(mask: number): ChordFamily | 'rest' {
  return poseFamily(mask) ?? 'rest';
}

// ---------------------------------------------------------------------------
// Readouts

/** "bar.beat" (1-based), e.g. "12.3". */
export function barBeat(bar: number, beatInBar: number): string {
  return `${bar + 1}.${beatInBar + 1}`;
}

export function formatDb(db: number): string {
  return Number.isFinite(db) ? db.toFixed(1) : '-inf';
}

/** Meter fill 0..1 for a dBFS reading over a floor..0 dB scale. */
export function meterFill(db: number, floorDb = -60): number {
  if (!Number.isFinite(db)) return 0;
  return Math.min(1, Math.max(0, (db - floorDb) / -floorDb));
}

/** Swing as the drum-machine percentage the control gives (0.5..0.667 -> "50%".."67%"). */
export function swingPercent(swing: number, maxSwing = 1 / 3): string {
  return `${Math.round((0.5 + (Math.min(1, Math.max(0, swing)) * maxSwing) / 2) * 1000) / 10}%`;
}
