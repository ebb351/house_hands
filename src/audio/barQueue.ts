// Control patches waiting for a bar line. Pure. The engine asks takeDue(step)
// right before the scheduler generates each step, so a patch queued for bar B
// is in effect from step B * 16 exactly, however far ahead the scheduler runs.

import { STEPS_PER_BAR } from '../music/time';
import type { ControlsPatch } from './controls';

export interface QueuedPatch {
  key: string;
  bar: number;
  patch: ControlsPatch;
}

export class BarQueue {
  private items: QueuedPatch[] = [];

  /** Queue `patch` for the first step of `bar`, replacing any patch with the same key. */
  queue(key: string, bar: number, patch: ControlsPatch): void {
    this.cancel(key);
    this.items.push({ key, bar, patch });
  }

  /** Drop the patch with this key; true if there was one. */
  cancel(key: string): boolean {
    const n = this.items.length;
    this.items = this.items.filter((q) => q.key !== key);
    return this.items.length !== n;
  }

  /** Remove and return, merged in queue order, every patch due at or before `step`; null if none. */
  takeDue(step: number): ControlsPatch | null {
    return this.take((q) => q.bar * STEPS_PER_BAR <= step);
  }

  /** Remove and return every patch, merged in queue order; null if none. */
  takeAll(): ControlsPatch | null {
    return this.take(() => true);
  }

  get pending(): readonly QueuedPatch[] {
    return this.items;
  }

  private take(due: (q: QueuedPatch) => boolean): ControlsPatch | null {
    const now = this.items.filter(due);
    if (now.length === 0) return null;
    this.items = this.items.filter((q) => !due(q));
    let out: ControlsPatch = {};
    for (const q of now) {
      const layers = out.layers || q.patch.layers ? { ...(out.layers ?? {}), ...(q.patch.layers ?? {}) } : undefined;
      out = { ...out, ...q.patch, ...(layers ? { layers } : {}) };
    }
    return out;
  }
}
