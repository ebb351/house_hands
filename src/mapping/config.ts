// Every tunable of the presence behaviour (OVERVIEW section 5, option A,
// per hand, short musical decay), same style as src/features/config.ts.
// The gesture -> control assignments themselves are in table.ts.

import type { Slot } from '../features/types';
import type { ControlTarget, NumberTarget, TargetValues } from './types';

export interface HandDecay {
  /** Written the moment the hand is lost. */
  immediate: TargetValues;
  /**
   * Rest values (from `rest`) that take effect exactly on the first step of
   * the decay's bar line (queued with the engine, so no step is late).
   */
  atBar: readonly ControlTarget[];
  /** Continuous controls swept linearly from their value at the loss to these values by the bar line. */
  sweep: { [K in NumberTarget]?: number };
  /** Steps after the bar line before the decay ends and the rest values return (lets tails ring). */
  tailSteps: number;
}

export interface MappingConfig {
  presence: {
    /** No feature frame for this long = tracking stalled: hands count as gone. */
    staleMs: number;
    /** Fewer than this many steps left in the bar when a hand is lost: the decay runs through the next bar too (like the fill). */
    minSteps: number;
    /** Transport stopped: the decay lasts this many bars of the current tempo (time based). */
    stoppedDecayBars: number;
  };
  decay: Record<Slot, HandDecay>;
  /**
   * Values a hand's controls return to after its decay (and the camera app's
   * start state): every control the hand's table rows drive.
   */
  rest: Record<Slot, TargetValues>;
  /** Written when the keyboard override goes on (a riff the thumb started stops with the hand's control). */
  releaseOnOverride: TargetValues;
}

export const DEFAULT_MAPPING_CONFIG: MappingConfig = {
  presence: { staleMs: 500, minSteps: 4, stoppedDecayBars: 1 },
  decay: {
    // Groove finishes the bar, filter closes, then kick only from the bar line with the filter open again.
    left: {
      immediate: {},
      atBar: ['layers.bass', 'layers.hats', 'layers.clap', 'layers.perc', 'layers.shaker', 'intensity', 'variant', 'grooveFilter'],
      // -0.75 = low-pass at about 600 Hz (audio config djFilter: 18 kHz .. 180 Hz exponential): muffled, not shut.
      sweep: { grooveFilter: -0.75 },
      tailSteps: 0,
    },
    // Riff stops at once; the last chord plays to the bar line while its filter closes and the send opens,
    // chords rest from the bar line, and the reverb / delay tail rings for half a bar before the rest values return.
    right: {
      immediate: { leadOn: false },
      atBar: ['pose'],
      // Cutoff 0.15 = about 350 Hz (audio config chordCutoff 200..8000 Hz exponential). Send 0.85 = most of the reverb.
      sweep: { chordCutoff: 0.15, send: 0.85 },
      tailSteps: 8,
    },
  },
  rest: {
    // Intensity below 0.8 keeps the kick plain four-on-the-floor in every variant (the ghost kicks of
    // 'skippy' and 'broken' unlock at 0.8, patterns.ts; kick velocity does not depend on intensity).
    left: {
      'layers.bass': false,
      'layers.hats': false,
      'layers.clap': false,
      'layers.perc': false,
      'layers.shaker': false,
      intensity: 0.5,
      variant: 0,
      grooveFilter: 0,
    },
    // The core's defaults for the continuous controls (src/music/controls.ts); pose 0 = chords rest.
    right: { pose: 0, voicingHeight: 0.5, chordCutoff: 0.6, stabPad: 0.3, send: 0.3, leadOn: false, riffDensity: 0.5 },
  },
  releaseOnOverride: { leadOn: false },
};
