// Test helper: checks that every pitched note is in the scale active while it
// sounds (see inKey.test.ts). Feed it each step's events and status in order.

import { expect } from 'vitest';
import { mod12, scalePcs, type Mood } from '../theory';
import type { MusicEvent, SequencerStatus } from '../types';

export class InKeyChecker {
  private scale = new Set<number>();
  private bar = -1;
  private readonly held = new Map<number, { note: number; layer: string }>();
  pitched = 0;

  check(events: MusicEvent[], status: SequencerStatus): void {
    const newBar = status.bar !== this.bar;
    if (newBar) {
      this.bar = status.bar;
      this.scale = new Set(scalePcs(status.key, status.mood as Mood));
    }
    const barEnd = (status.bar + 1) * 4;
    for (const e of events) {
      if (e.kind === 'drum') continue;
      if (e.kind === 'noteOff') {
        expect(this.held.get(e.voice)?.note, `noteOff without noteOn (voice ${e.voice})`).toBe(e.note);
        this.held.delete(e.voice);
        continue;
      }
      this.pitched++;
      expect(this.scale.has(mod12(e.note)), `${e.layer} ${e.note} not in key ${status.keyName} ${status.moodLabel} (bar ${status.bar})`).toBe(true);
      if (e.kind === 'note') {
        // A known-length note must not ring into the next bar (whose scale may differ).
        expect(e.time + e.duration).toBeLessThanOrEqual(barEnd + 1e-9);
      } else {
        expect(this.held.has(e.voice)).toBe(false);
        this.held.set(e.voice, { note: e.note, layer: e.layer });
      }
    }
    if (newBar) {
      // After the bar line's own releases / re-pitches, everything still ringing must fit the new scale.
      for (const h of this.held.values()) {
        expect(this.scale.has(mod12(h.note)), `held ${h.layer} ${h.note} not in key ${status.keyName} ${status.moodLabel} (bar ${status.bar})`).toBe(true);
      }
    }
    // Chord tones of what is sounding, and the voicing / riff note on display, are in the scale too.
    for (const pc of status.context.pcs) expect(this.scale.has(pc)).toBe(true);
    for (const n of status.voicing) expect(this.scale.has(mod12(n))).toBe(true);
    if (status.leadNote !== null) expect(this.scale.has(mod12(status.leadNote))).toBe(true);
  }
}
