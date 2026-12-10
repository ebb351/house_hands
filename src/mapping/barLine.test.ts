// Exact bar-line landing: with the real Sequencer and the lookahead scheduler
// on a fake audio clock, a left hand that leaves the frame leaves the groove
// playing up to the bar line and nothing but the kick from it on.

import { describe, expect, it } from 'vitest';
import { BarQueue } from '../audio/barQueue';
import { DEFAULT_AUDIO_CONFIG } from '../audio/config';
import { mergeControls } from '../audio/controls';
import { StatusQueue } from '../audio/queues';
import { StepScheduler, type StepScheduled, type VoiceSink } from '../audio/scheduler';
import { defaultControls, type MusicControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import { secondsPerStep } from '../music/time';
import type { MusicEvent } from '../music/types';
import { Mapper, restControls } from './mapper';
import { makeFeatures, type HandSpec } from './testing/features';

/** The engine's control path (AudioEngine.controlsForStep / queueAtBar) around a real scheduler. */
function rig() {
  let controls: MusicControls = restControls(defaultControls());
  const queue = new BarQueue();
  const events: MusicEvent[] = [];
  const sink: VoiceSink = {
    drum: (e) => events.push(e),
    note: (e) => events.push(e),
    noteOn: (e) => events.push(e),
    noteOff: (e) => events.push(e),
    stopAll: () => {},
  };
  const statuses = new StatusQueue<StepScheduled>(1024);
  const scheduler = new StepScheduler(
    new Sequencer({ seed: 3 }),
    sink,
    (step) => {
      const due = queue.takeDue(step);
      if (due) controls = mergeControls(controls, due);
      return controls;
    },
    DEFAULT_AUDIO_CONFIG.scheduler,
    (s) => statuses.push(s.time, s),
  );
  const mapper = new Mapper();
  let audio = 0;
  scheduler.start(audio);

  /** Advance the audio clock by 16 ms: scheduler ticks (25 ms timer), then the mapper ticks with a frame. */
  let lastSchedTick = -1;
  const tick = (left: HandSpec | null) => {
    audio += 0.016;
    if (audio - lastSchedTick >= 0.025) {
      scheduler.tick(audio);
      lastSchedTick = audio;
    }
    const s = statuses.at(audio);
    const position = s ? s.status.step + Math.min(0.999, (audio - s.time) / secondsPerStep(s.bpm)) : 0;
    const ms = audio * 1000;
    const out = mapper.update({
      frame: makeFeatures({ t: ms, left }),
      nowMs: ms,
      transport: { bpm: controls.bpm, position, scheduledStep: scheduler.nextStep },
      override: false,
      controls,
    });
    for (const k of out.cancel) queue.cancel(k);
    for (const q of out.queue) {
      if (scheduler.nextStep >= q.bar * 16) controls = mergeControls(controls, q.patch);
      else queue.queue(q.key, q.bar, q.patch);
    }
    if (out.patch) controls = mergeControls(controls, out.patch);
    return { out, position };
  };
  return { tick, events, mapper };
}

const grooveOnly = (e: MusicEvent) => (e.kind === 'drum' && e.layer !== 'kick') || (e.kind === 'note' && e.layer === 'bass');

describe('left hand loss lands on the bar line', () => {
  for (const lossAt of [4.2, 9.7, 12.3, 13.6, 15.4, 16.1, 30.9]) {
    it(`hand lost at sounding step ${lossAt}`, () => {
      const r = rig();
      let pos = 0;
      while (pos < lossAt) pos = r.tick({ fingers: 'TIMRP', y: 0.3 }).position;
      const lost = r.tick(null);
      expect(lost.out.queue).toHaveLength(1);
      const bar = lost.out.queue[0]!.bar;
      const line = bar * 16;
      while (pos < line + 40) pos = r.tick(null).position;

      // Zero non-kick drums or bass at or after the bar line ...
      const after = r.events.filter((e) => e.step >= line);
      expect(after.filter(grooveOnly)).toEqual([]);
      // ... the kick goes on, four on the floor ...
      const kicks = after.filter((e) => e.kind === 'drum' && e.layer === 'kick');
      expect(kicks.length).toBeGreaterThanOrEqual(10);
      expect(kicks.every((e) => e.step % 4 === 0)).toBe(true);
      // ... and the groove was still playing in the last beat before it.
      const lastBeat = r.events.filter((e) => e.step >= line - 4 && e.step < line);
      expect(lastBeat.filter(grooveOnly).length).toBeGreaterThan(0);
      expect(lastBeat.some((e) => e.kind === 'drum' && (e.layer === 'hatClosed' || e.layer === 'hatOpen'))).toBe(true);
      // The line is the next one with room for the decay (scheduler ~1-2 steps ahead, minSteps 4).
      expect(line - lossAt).toBeGreaterThan(4);
      expect(line - lossAt).toBeLessThanOrEqual(16 + 6);
      expect(r.tick(null).out.hands.left.state).toBe('absent');
    });
  }
});
