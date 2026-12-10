// Lookahead step scheduler: the pure timing logic between the music core and
// the voices. No Web Audio and no timers here: the caller passes "now" (the
// audio clock) to tick(), and events go to a VoiceSink, so all of it is
// testable with a fake clock and a fake sink.
//
// Grid clock: the step's unswung start time is kept as a running sum,
//   nextStepTime += secondsPerStep(bpm at that step)
// so a tempo change bends the grid without a jump. An event lands at
//   stepStart + beatsToSeconds(eventOffsetBeats(e), bpm).
//
// Late ticks (main-thread jank, throttled timers). Nothing is ever scheduled
// before now + minLeadSec:
// - one-shots (drum hits, fixed-length notes) that would land in the past are
//   dropped, so a late tick never plays a burst of stacked hits;
// - noteOn / noteOff are moved to now + minLeadSec instead, so held pads and
//   the lead stay correctly paired;
// - a tick more than resyncAfterSec behind the grid moves the grid to now
//   (the groove pauses for the gap rather than skipping it).

import type { MusicControls } from '../music/controls';
import { beatsToSeconds, eventOffsetBeats, secondsPerStep } from '../music/time';
import type { DrumHit, MusicEvent, NoteEvent, NoteOffEvent, NoteOnEvent, SequencerStatus, StepResult } from '../music/types';

/** Receives events with their audio times. */
export interface VoiceSink {
  /** durationSec: the hit's gate (open-hat openness) at the tempo it was scheduled with. */
  drum(hit: DrumHit, time: number, durationSec: number): void;
  /** durationSec: the note's length at the tempo it was scheduled with. */
  note(e: NoteEvent, time: number, durationSec: number): void;
  noteOn(e: NoteOnEvent, time: number): void;
  noteOff(e: NoteOffEvent, time: number): void;
  /** Transport stop at `time`: cut anything that would start at or after it and wind down the rest. */
  stopAll(time: number): void;
}

/** The part of Sequencer the scheduler uses (a fake can stand in for tests). */
export interface StepSource {
  advance(step: number, controls: MusicControls): StepResult;
  releaseAll(step: number, swing?: number): MusicEvent[];
  reset(): void;
}

export interface SchedulerOptions {
  lookaheadSec: number;
  minLeadSec: number;
  resyncAfterSec: number;
  startDelaySec: number;
}

export interface SchedulerHealth {
  ticks: number;
  /** Ticks that found the next step already behind now + minLeadSec. */
  lateTicks: number;
  /** Largest lateness seen (how far the grid was behind now + minLeadSec), s. */
  maxLatenessSec: number;
  /** Steps generated late (some or all of their one-shots dropped or their notes moved). */
  lateSteps: number;
  /** One-shot events dropped because they would have been in the past. */
  droppedEvents: number;
  /** Times the grid was moved to now after a very late tick. */
  resyncs: number;
  /** Largest gap between two ticks, s. */
  maxTickGapSec: number;
  stepsScheduled: number;
}

export function emptyHealth(): SchedulerHealth {
  return { ticks: 0, lateTicks: 0, maxLatenessSec: 0, lateSteps: 0, droppedEvents: 0, resyncs: 0, maxTickGapSec: 0, stepsScheduled: 0 };
}

export interface StepScheduled {
  status: SequencerStatus;
  /** Grid start of the step (unswung), s. */
  time: number;
  /** Tempo the step was scheduled with. */
  bpm: number;
}

export class StepScheduler {
  private step = 0;
  private stepTime = 0;
  private isRunning = false;
  private lastTick: number | null = null;
  /** Held notes delivered to the sink and not yet released: voice -> its noteOn time and event. */
  private readonly held = new Map<number, { time: number; event: NoteOnEvent }>();
  private lastSwing = 0;
  health: SchedulerHealth = emptyHealth();

  constructor(
    private readonly source: StepSource,
    private readonly sink: VoiceSink,
    /**
     * Controls for the step about to be generated (`step`, grid start `time`
     * in s). Called once per step, just before the source's advance().
     */
    private readonly getControls: (step: number, time: number) => MusicControls,
    private readonly opts: SchedulerOptions,
    private readonly onStep: (s: StepScheduled) => void = () => {},
  ) {}

  get running(): boolean {
    return this.isRunning;
  }

  /** The next step to be generated. */
  get nextStep(): number {
    return this.step;
  }

  /** Grid time of the next step to be generated, s. */
  get nextStepTime(): number {
    return this.stepTime;
  }

  /** Voices currently held (noteOn sent, no noteOff yet). */
  get heldVoices(): number[] {
    return [...this.held.keys()];
  }

  /** Start from step 0 with the first downbeat at now + startDelaySec. */
  start(now: number): void {
    if (this.isRunning) return;
    this.source.reset();
    this.held.clear();
    this.step = 0;
    this.stepTime = now + Math.max(this.opts.startDelaySec, this.opts.minLeadSec);
    this.lastTick = null;
    this.isRunning = true;
  }

  /**
   * Schedule every step whose grid time is before now + lookahead. Returns
   * the number of steps generated.
   */
  tick(now: number, lookaheadSec: number = this.opts.lookaheadSec): number {
    if (!this.isRunning) return 0;
    const h = this.health;
    h.ticks++;
    if (this.lastTick !== null) h.maxTickGapSec = Math.max(h.maxTickGapSec, now - this.lastTick);
    this.lastTick = now;

    const earliest = now + this.opts.minLeadSec;
    const lateness = earliest - this.stepTime;
    if (lateness > 0) {
      h.lateTicks++;
      h.maxLatenessSec = Math.max(h.maxLatenessSec, lateness);
      if (lateness > this.opts.resyncAfterSec) {
        h.resyncs++;
        this.stepTime = earliest;
      }
    }

    const horizon = now + lookaheadSec;
    let count = 0;
    while (this.stepTime < horizon) {
      this.scheduleStep(earliest);
      count++;
    }
    return count;
  }

  private scheduleStep(earliest: number): void {
    const controls = this.getControls(this.step, this.stepTime);
    const bpm = controls.bpm;
    this.lastSwing = controls.swing;
    const { events, status } = this.source.advance(this.step, controls);
    const start = this.stepTime;
    let late = start < earliest;
    for (const e of events) {
      const t = start + beatsToSeconds(eventOffsetBeats(e), bpm);
      switch (e.kind) {
        case 'drum':
          if (t < earliest) {
            this.health.droppedEvents++;
            late = true;
          } else this.sink.drum(e, t, beatsToSeconds(e.duration, bpm));
          break;
        case 'note':
          if (t < earliest) {
            this.health.droppedEvents++;
            late = true;
          } else this.sink.note(e, t, beatsToSeconds(e.duration, bpm));
          break;
        case 'noteOn': {
          const at = Math.max(t, earliest);
          this.held.set(e.voice, { time: at, event: e });
          this.sink.noteOn(e, at);
          break;
        }
        case 'noteOff': {
          const on = this.held.get(e.voice);
          const at = Math.max(t, earliest, on ? on.time : -Infinity);
          this.held.delete(e.voice);
          this.sink.noteOff(e, at);
          break;
        }
      }
    }
    if (late) this.health.lateSteps++;
    this.health.stepsScheduled++;
    this.onStep({ status, time: start, bpm });
    this.stepTime = start + secondsPerStep(bpm);
    this.step++;
  }

  /**
   * Stop: every held voice gets its noteOff at now + minLeadSec (or at its
   * own noteOn time when that is later, so nothing is left hanging), the sink
   * cuts everything scheduled after that, and the sequencer is reset.
   * Returns the stop time.
   */
  stop(now: number): number {
    const t = now + this.opts.minLeadSec;
    if (!this.isRunning) return t;
    const releases = this.source.releaseAll(this.step, this.lastSwing);
    for (const e of releases) {
      if (e.kind !== 'noteOff') continue;
      const on = this.held.get(e.voice);
      this.held.delete(e.voice);
      this.sink.noteOff(e, Math.max(t, on ? on.time : -Infinity));
    }
    // Anything the source did not release (should not happen) is released here.
    for (const [voice, on] of this.held) {
      const off: NoteOffEvent = { kind: 'noteOff', layer: on.event.layer, step: this.step, time: on.event.time, voice, note: on.event.note, legato: false };
      this.sink.noteOff(off, Math.max(t, on.time));
    }
    this.held.clear();
    this.sink.stopAll(t);
    this.source.reset();
    this.isRunning = false;
    this.lastTick = null;
    return t;
  }

  resetHealth(): void {
    this.health = emptyHealth();
  }
}
