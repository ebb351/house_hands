// Plain data shared by the mapping table, the mapper and its callers. Pure.

import type { ControlsPatch } from '../audio/controls';
import type { GrooveLayers, MusicControls } from '../music/controls';
import type { FeatureFrame, Slot } from '../features/types';

export type LayerName = keyof GrooveLayers;
export const LAYER_NAMES: readonly LayerName[] = ['bass', 'hats', 'clap', 'perc', 'shaker'];

/** A MusicControls field a gesture can drive; layers are addressed one by one. */
export type LayerTarget = `layers.${LayerName}`;
export type NumberTarget = 'intensity' | 'variant' | 'grooveFilter' | 'pose' | 'voicingHeight' | 'chordCutoff' | 'stabPad' | 'send' | 'riffDensity';
export type BoolTarget = LayerTarget | 'leadOn';
export type ControlTarget = NumberTarget | BoolTarget;
/** Everything a hand can own: the controls plus the one-shot fill. */
export type Target = ControlTarget | 'fill';

export const NUMBER_TARGETS: readonly NumberTarget[] = [
  'intensity',
  'variant',
  'grooveFilter',
  'pose',
  'voicingHeight',
  'chordCutoff',
  'stabPad',
  'send',
  'riffDensity',
];
export const BOOL_TARGETS: readonly BoolTarget[] = [...LAYER_NAMES.map((l): LayerTarget => `layers.${l}`), 'leadOn'];
export const CONTROL_TARGETS: readonly ControlTarget[] = [...BOOL_TARGETS, ...NUMBER_TARGETS];
export const ALL_TARGETS: readonly Target[] = [...CONTROL_TARGETS, 'fill'];

/** Values per control target (layers as `layers.x` booleans). */
export type TargetValues = { [K in NumberTarget]?: number } & { [K in BoolTarget]?: boolean };

/**
 * absent: not in frame, writes nothing, owns nothing.
 * active: in frame, drives its controls from the table.
 * decaying: just left the frame; runs the presence decay (OVERVIEW section 5), still owns its controls.
 */
export type HandState = 'absent' | 'active' | 'decaying';

/** Sounding transport position, from the audio engine. null in MapperInput = stopped. */
export interface TransportInfo {
  bpm: number;
  /** Absolute 16th step sounding now, fractional (step + fraction of the step elapsed). */
  position: number;
  /** Next step the scheduler will generate: steps before it are already fixed. */
  scheduledStep: number;
}

export interface MapperInput {
  /** Latest feature frame (the same one may come again on a tick without a new camera frame). */
  frame: FeatureFrame | null;
  /** Now, same clock as frame.timestamp (performance.now()). */
  nowMs: number;
  /** null while the transport is stopped. */
  transport: TransportInfo | null;
  /** Keyboard override: the mapper writes nothing and owns nothing. */
  override: boolean;
  /** The engine's current controls (what the patch is diffed against). */
  controls: Readonly<MusicControls>;
}

/** A patch the engine applies on the first step of `bar` (see AudioEngine.queueAtBar). Same key replaces. */
export interface BarPatch {
  key: Slot;
  bar: number;
  patch: ControlsPatch;
}

export interface DecayStatus {
  /** 'bar': on the transport's bar grid; 'time': transport stopped, bar length from bpm. */
  mode: 'bar' | 'time';
  /** Bar whose first step ends the sweep (bar mode), else null. */
  bar: number | null;
  /** 0..1 through the whole decay. */
  progress: number;
}

export interface HandStatus {
  state: HandState;
  /** Owns its controls (in frame and keyboard override off). */
  owned: boolean;
  decay: DecayStatus | null;
}

export interface MapperOutput {
  /** Control changes to apply now (diffed against MapperInput.controls), or null. */
  patch: ControlsPatch | null;
  /** Trigger one fill (engine.triggerFill()). */
  fill: boolean;
  /** Patches to queue for a bar line. */
  queue: BarPatch[];
  /** Queued bar patches to cancel, by key. */
  cancel: Slot[];
  hands: Record<Slot, HandStatus>;
  /** Union of the targets owned by the hands right now. */
  owned: ReadonlySet<Target>;
}
