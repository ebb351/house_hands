// Plain camera-view readout of what each hand is controlling (phase 4; the
// phase 5 HUD pins richer readouts to the hands). Pure formatting.

import { DEFAULT_AUDIO_CONFIG } from '../audio/config';
import { chordCutoffHz } from '../audio/mapping';
import type { Slot } from '../features/types';
import type { HandStatus } from '../mapping/types';
import { bucket, type MusicControls } from '../music/controls';
import { queuedChord } from '../music/harmony';
import { CHORD_RHYTHMS, DRUM_VARIANTS } from '../music/patterns';
import { RIFF_DENSITY_LABELS, riffDensityZone } from '../music/riff';
import { VARIANT_COUNT } from '../music/sequencer';
import { asMood, keyName, midiName, MOOD_LABELS, usesFlats } from '../music/theory';
import type { SequencerStatus } from '../music/types';

export interface HandReadout {
  slot: Slot;
  /** e.g. "LEFT  ACTIVE". */
  title: string;
  /** 'ACTIVE' while the hand drives its controls, 'DECAY' while it fades out, '—' otherwise. */
  state: 'ACTIVE' | 'DECAY' | '—';
  lines: string[];
  /** Draw dimmed: the hand is not driving these controls now. */
  dim: boolean;
}

/** Same threshold as the panel's groove filter label and the audio dead zone. */
const FILTER_OFF = 0.06;
const pct = (v: number): string => String(Math.round(v * 100));

export function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`;
}

export function grooveFilterLabel(v: number): string {
  if (Math.abs(v) < FILTER_OFF) return 'off';
  return v < 0 ? `LP ${pct(-v)}` : `HP ${pct(v)}`;
}

/** Layers as letters, kick first: K B H C P S (bass, hats, clap, perc, shaker). */
export function layerLetters(c: Pick<MusicControls, 'layers'>): string {
  const l = c.layers;
  return ['K', l.bass && 'B', l.hats && 'H', l.clap && 'C', l.perc && 'P', l.shaker && 'S'].filter(Boolean).join(' ');
}

/** The riff while it plays: its density, plus the note it played last this bar (while running); 'off' otherwise. */
function riffLabel(c: MusicControls, status: SequencerStatus | null): string {
  if (!c.leadOn) return 'off';
  const density = RIFF_DENSITY_LABELS[riffDensityZone(c.riffDensity)] ?? '';
  const note = status && status.leadNote !== null ? ` ${midiName(status.leadNote, usesFlats(status.key, asMood(status.mood)))}` : '';
  return `${density}${note}`;
}

/** Sounding chord, then the queued one when it differs: "Fm9 ▸ B♭m9". */
export function chordLabel(c: MusicControls, status: SequencerStatus | null): string {
  const queued = queuedChord(c);
  const q = queued ? queued.name : 'rest';
  if (!status) return q;
  const sounding = status.chord ? status.chord.name : 'rest';
  return (status.chord?.pose ?? 0) === c.pose ? sounding : `${sounding} ▸ ${q}`;
}

export function formatHandReadout(slot: Slot, hand: HandStatus | null, c: MusicControls, status: SequencerStatus | null): HandReadout {
  const state = hand?.owned ? (hand.state === 'decaying' ? 'DECAY' : 'ACTIVE') : '—';
  const lines =
    slot === 'left'
      ? [
          `LAYERS    ${layerLetters(c)}`,
          `INTENSITY ${pct(c.intensity)}`,
          `VARIANT   ${DRUM_VARIANTS[bucket(c.variant, VARIANT_COUNT)]?.name ?? ''}`,
          `FILTER    ${grooveFilterLabel(c.grooveFilter)}`,
        ]
      : [
          `CHORD   ${chordLabel(c, status)}`,
          `VOICING ${pct(c.voicingHeight)}`,
          `CUTOFF  ${formatHz(chordCutoffHz(c.chordCutoff, DEFAULT_AUDIO_CONFIG.chordCutoff))}`,
          `RHYTHM  ${CHORD_RHYTHMS[bucket(c.stabPad, CHORD_RHYTHMS.length)]?.name ?? ''}`,
          `SEND    ${pct(c.send)}`,
          `RIFF    ${riffLabel(c, status)}`,
        ];
  return { slot, title: `${slot === 'left' ? 'LEFT ' : 'RIGHT'}  ${state}`, state, lines, dim: state === '—' };
}

/** Rows a readout box needs: title plus the longest hand's lines. */
export const READOUT_LINES = 7;

// ---------------------------------------------------------------------------
// Phase 5 HUD: the same values as structured rows (label, value, gauge) for
// the readout pinned to each hand, plus the fingertip tags.

export type HudHandState = 'ACTIVE' | 'DECAY' | 'OVERRIDE' | 'OUT';

export interface HudGauge {
  /** 0..1, or -1..1 when signed (drawn from the centre). */
  value: number;
  signed?: boolean;
  /** Draw as this many cells with the current one lit (zones, e.g. the four variants). */
  cells?: number;
}

export interface HudRow {
  label: string;
  value: string;
  gauge?: HudGauge;
  /** Letters drawn lit / unlit instead of `value` (layers). */
  segments?: { text: string; on: boolean }[];
  /** Draw the value in the accent colour (a switch that is on). */
  lit?: boolean;
}

export interface HudReadout {
  slot: Slot;
  /** "L" / "R". */
  hand: string;
  /** What the hand plays: "GROOVE" / "HARMONY". */
  role: string;
  state: HudHandState;
  rows: HudRow[];
  /** 0..1 progress of a decay to its landing, else null. */
  decay: number | null;
}

/** The state tag of a hand: OVERRIDE while the keyboard override is on and the hand is in frame. */
export function hudHandState(hand: HandStatus | null, override: boolean): HudHandState {
  const s = hand?.state ?? 'absent';
  if (s === 'absent') return 'OUT';
  if (override) return 'OVERRIDE';
  return s === 'decaying' ? 'DECAY' : 'ACTIVE';
}

const LAYER_SEGMENTS: readonly { text: string; layer: keyof MusicControls['layers'] | null }[] = [
  { text: 'K', layer: null },
  { text: 'B', layer: 'bass' },
  { text: 'H', layer: 'hats' },
  { text: 'C', layer: 'clap' },
  { text: 'P', layer: 'perc' },
  { text: 'S', layer: 'shaker' },
];

const unit = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

export function hudReadout(slot: Slot, hand: HandStatus | null, c: MusicControls, status: SequencerStatus | null, override = false): HudReadout {
  const state = hudHandState(hand, override);
  const decay = state === 'DECAY' && hand?.decay ? unit(hand.decay.progress) : null;
  if (slot === 'left') {
    const variant = bucket(c.variant, VARIANT_COUNT);
    const filling = status?.fillActive ?? false;
    return {
      slot,
      hand: 'L',
      role: 'GROOVE',
      state,
      decay,
      rows: [
        { label: 'LAYERS', value: layerLetters(c), segments: LAYER_SEGMENTS.map((s) => ({ text: s.text, on: s.layer === null || c.layers[s.layer] })) },
        { label: 'INTENSITY', value: pct(c.intensity), gauge: { value: unit(c.intensity) } },
        { label: 'VARIANT', value: (DRUM_VARIANTS[variant]?.name ?? '').toUpperCase(), gauge: { value: (variant + 0.5) / VARIANT_COUNT, cells: VARIANT_COUNT } },
        { label: 'FILTER', value: grooveFilterLabel(c.grooveFilter).toUpperCase(), gauge: { value: Math.max(-1, Math.min(1, c.grooveFilter)), signed: true } },
        { label: 'FILL', value: filling ? 'ON' : 'FLICK', lit: filling },
      ],
    };
  }
  // The riff row is the density the hand's height sets (on the gauge too) while the thumb is out; no note: the
  // value column has 9 characters next to a gauge, and the riff picks its own notes.
  const zones = RIFF_DENSITY_LABELS.length;
  const density = riffDensityZone(c.riffDensity);
  return {
    slot,
    hand: 'R',
    role: 'HARMONY',
    state,
    decay,
    rows: [
      { label: 'CHORD', value: chordLabel(c, status) },
      { label: 'VOICING', value: pct(c.voicingHeight), gauge: { value: unit(c.voicingHeight) } },
      { label: 'CUTOFF', value: formatHz(chordCutoffHz(c.chordCutoff, DEFAULT_AUDIO_CONFIG.chordCutoff)).toUpperCase(), gauge: { value: unit(c.chordCutoff) } },
      { label: 'RHYTHM', value: (CHORD_RHYTHMS[bucket(c.stabPad, CHORD_RHYTHMS.length)]?.name ?? '').toUpperCase(), gauge: { value: unit(c.stabPad) } },
      { label: 'SEND', value: pct(c.send), gauge: { value: unit(c.send) } },
      { label: 'RIFF', value: c.leadOn ? (RIFF_DENSITY_LABELS[density] ?? '').toUpperCase() : 'OFF', gauge: { value: (density + 0.5) / zones, cells: zones }, lit: c.leadOn },
    ],
  };
}

export interface FingerTag {
  /** Short label drawn at the fingertip ('' = a plain marker). */
  label: string;
  lit: boolean;
}

/**
 * What each fingertip shows (this is how the mapping is learned). Left: the
 * letter of the layer that finger switches, lit while it is on. Right: index
 * to pinky lit while part of the chord pose (the pose that is selected, i.e.
 * what lands on the next bar line), the thumb tagged RIFF and lit while the
 * riff is on.
 */
export function fingerTags(slot: Slot, c: MusicControls): Record<'thumb' | 'index' | 'middle' | 'ring' | 'pinky', FingerTag> {
  if (slot === 'left') {
    return {
      thumb: { label: 'B', lit: c.layers.bass },
      index: { label: 'H', lit: c.layers.hats },
      middle: { label: 'C', lit: c.layers.clap },
      ring: { label: 'P', lit: c.layers.perc },
      pinky: { label: 'S', lit: c.layers.shaker },
    };
  }
  const bit = (i: number): boolean => ((c.pose >> i) & 1) === 1;
  return {
    thumb: { label: 'RIFF', lit: c.leadOn },
    index: { label: '', lit: bit(0) },
    middle: { label: '', lit: bit(1) },
    ring: { label: '', lit: bit(2) },
    pinky: { label: '', lit: bit(3) },
  };
}

/** Top-corner transport readout, producer language only (never mode names): bar.beat, tempo, key and mood. */
export function transportReadout(c: MusicControls, status: SequencerStatus | null, running: boolean): string[] {
  const mood = asMood(c.mood);
  const pos = status && running ? `${status.bar + 1}.${status.beatInBar + 1}` : '-.-';
  const key = status ? status.keyName : keyName(c.key, mood);
  const moodLabel = status ? status.moodLabel : (MOOD_LABELS[mood] ?? '');
  return [running ? `▶ ${pos}` : `■ ${pos}`, `${Math.round(c.bpm)} BPM`, `${key} ${moodLabel}`.toUpperCase()];
}
