// Test helper: stands in for the AudioEngine's control handling (controls,
// bar-line queue, fills) so mapper output can be applied without Web Audio,
// with the same rules as AudioEngine.queueAtBar / controlsForStep.

import { BarQueue } from '../../audio/barQueue';
import { mergeControls } from '../../audio/controls';
import { defaultControls, type MusicControls } from '../../music/controls';
import { STEPS_PER_BAR } from '../../music/time';
import { restControls } from '../mapper';
import type { MapperOutput } from '../types';

export class FakeEngine {
  controls: MusicControls;
  readonly queue = new BarQueue();
  fills = 0;
  /** null = stopped; else the next step the scheduler will generate. */
  nextStep: number | null = null;
  /** Every patch applied, in order (for assertions). */
  readonly writes: MapperOutput['patch'][] = [];

  constructor(controls: MusicControls = restControls(defaultControls())) {
    this.controls = controls;
  }

  apply(out: MapperOutput): void {
    for (const k of out.cancel) this.queue.cancel(k);
    for (const q of out.queue) {
      if (this.nextStep === null || this.nextStep >= q.bar * STEPS_PER_BAR) {
        this.queue.cancel(q.key);
        this.controls = mergeControls(this.controls, q.patch);
      } else this.queue.queue(q.key, q.bar, q.patch);
    }
    if (out.patch) {
      this.writes.push(out.patch);
      this.controls = mergeControls(this.controls, out.patch);
    }
    if (out.fill) this.fills++;
  }

  /** What the scheduler would read for `step` (due bar patches applied first). */
  controlsForStep(step: number): MusicControls {
    const due = this.queue.takeDue(step);
    if (due) this.controls = mergeControls(this.controls, due);
    if (this.nextStep !== null) this.nextStep = step + 1;
    return this.controls;
  }

  /** Transport stop: queued patches apply now. */
  stop(): void {
    const all = this.queue.takeAll();
    if (all) this.controls = mergeControls(this.controls, all);
    this.nextStep = null;
  }
}
