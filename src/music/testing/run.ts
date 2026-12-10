// Test helpers: drive a Sequencer over many steps.

import { defaultControls, type MusicControls } from '../controls';
import { Sequencer, type SequencerOptions } from '../sequencer';
import type { MusicEvent, SequencerStatus } from '../types';

export interface RunStep {
  step: number;
  controls: MusicControls;
  events: MusicEvent[];
  status: SequencerStatus;
}

/**
 * Run `steps` steps from 0. `update(step, controls, seq)` may mutate the
 * controls (a fresh copy of the defaults plus `base`) before each step.
 */
export function run(
  steps: number,
  update: (step: number, c: MusicControls, seq: Sequencer) => void = () => {},
  base: Partial<MusicControls> = {},
  opts: SequencerOptions = {},
): RunStep[] {
  const seq = new Sequencer(opts);
  const c: MusicControls = { ...defaultControls(), ...base };
  c.layers = { ...c.layers, ...(base.layers ?? {}) };
  const out: RunStep[] = [];
  for (let s = 0; s < steps; s++) {
    update(s, c, seq);
    const { events, status } = seq.advance(s, c);
    out.push({ step: s, controls: structuredClone(c), events, status });
  }
  return out;
}

export function allEvents(steps: readonly RunStep[]): MusicEvent[] {
  return steps.flatMap((s) => s.events);
}

export const ALL_LAYERS_ON = { bass: true, hats: true, clap: true, perc: true, shaker: true };
export const ALL_LAYERS_OFF = { bass: false, hats: false, clap: false, perc: false, shaker: false };
