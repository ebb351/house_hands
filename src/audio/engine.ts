// AudioEngine: the live engine. Owns the AudioContext (created on the first
// start(), which must come from a user gesture), the graph, the sequencer
// and the lookahead scheduler driven by a worker timer.
//
//   const engine = new AudioEngine();
//   button.onclick = () => void engine.start();
//   engine.setControls({ pose: 3, layers: { perc: true } });
//   engine.status;          // what is sounding now (null when stopped)
//   engine.readMeters();
//
// Controls: musical ones are read by the sequencer step by step (heard at the
// next step or bar line, see src/music/controls.ts); audio-only ones
// (grooveFilter, chordCutoff, send, bpm) act at once with ~25 ms smoothing.

import { defaultControls, type MusicControls } from '../music/controls';
import { queuedChord } from '../music/harmony';
import { Sequencer } from '../music/sequencer';
import { secondsPerStep, STEPS_PER_BAR } from '../music/time';
import type { ChordInfo, DrumHit, MusicEvent, NoteEvent, NoteOffEvent, NoteOnEvent, SequencerStatus } from '../music/types';
import { DEFAULT_AUDIO_CONFIG, type AudioConfig, type MixChannel } from './config';
import { BarQueue, type QueuedPatch } from './barQueue';
import { mergeControls, type ControlsPatch } from './controls';
import { AudioGraph, type MeterReadings } from './graph';
import { defaultMixer, updateStrip, type ChannelStrip, type MixerState } from './mixer';
import { DEFAULT_KIT, defaultPatchSelection, DRUM_KINDS, findKit, findPatch, kitOptions, kitSelection, patchOptions, type PatchSelection, type VoiceKind } from './patches';
import { Listeners, RingBuffer, soundingAudioTime, StatusQueue } from './queues';
import { emptyHealth, StepScheduler, type SchedulerHealth, type StepScheduled, type VoiceSink } from './scheduler';
import { createTicker, type Ticker } from './ticker';

export interface ScheduledEventRecord {
  /** Audio time the event was scheduled at, s. */
  at: number;
  event: MusicEvent;
  /** Sounding length for notes / drum gates, s. */
  durationSec?: number;
}

export interface EngineHealth extends SchedulerHealth {
  timer: 'worker' | 'interval' | 'none';
  /** Voices whose nodes are still alive. */
  liveVoices: number;
  voicesStarted: number;
  contextState: AudioContextState | 'none';
  /** Seconds the scheduler is ahead of the audio clock. */
  aheadSec: number;
  lookaheadSec: number;
}

/** Where the transport is, for code that follows the music (the gesture mapping). */
export interface EngineTransport {
  bpm: number;
  /** Absolute 16th step sounding now (output latency corrected), plus the fraction of it elapsed. */
  position: number;
  /** Next step the scheduler will generate; steps before it are already scheduled. */
  scheduledStep: number;
}

export interface EngineOptions {
  seed?: number;
  config?: AudioConfig;
  controls?: ControlsPatch;
  /** Drum kit id (KITS in patches.ts); `patches` may still override single drums. */
  kit?: string;
  patches?: Partial<PatchSelection>;
  /** Override context creation (tests, custom latency hints). */
  createContext?: () => AudioContext;
}

export class AudioEngine {
  readonly config: AudioConfig;
  private ctx: AudioContext | null = null;
  private graph: AudioGraph | null = null;
  private scheduler: StepScheduler | null = null;
  private ticker: Ticker | null = null;
  private readonly seq: Sequencer;
  private current: MusicControls;
  private mixer: MixerState = defaultMixer();
  private volume: number;
  private patches: PatchSelection;
  private kitId: string;
  private readonly statuses = new StatusQueue<StepScheduled>(1024);
  private readonly barQueue = new BarQueue();
  private readonly log = new RingBuffer<ScheduledEventRecord>(500);
  private readonly scheduled = new Listeners<ScheduledEventRecord>();
  private readonly createContext: () => AudioContext;
  private lookahead: number;
  private readonly onVisibility = (): void => {
    this.lookahead = typeof document !== 'undefined' && document.hidden ? this.config.scheduler.hiddenLookaheadSec : this.config.scheduler.lookaheadSec;
  };

  constructor(opts: EngineOptions = {}) {
    this.config = opts.config ?? DEFAULT_AUDIO_CONFIG;
    this.seq = new Sequencer({ seed: opts.seed ?? 1 });
    this.current = mergeControls(defaultControls(), opts.controls ?? {});
    this.volume = this.config.master.volume;
    this.kitId = findKit(opts.kit ?? DEFAULT_KIT).id;
    this.patches = { ...defaultPatchSelection(), ...kitSelection(this.kitId), ...(opts.patches ?? {}) };
    this.createContext = opts.createContext ?? (() => new AudioContext({ latencyHint: 'interactive' }));
    this.lookahead = this.config.scheduler.lookaheadSec;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  // ------------------------------------------------------------------
  // Transport

  get running(): boolean {
    return this.scheduler?.running ?? false;
  }

  /** The AudioContext (null before the first start()). */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Start playing from bar 1. Call from a user gesture the first time (it
   * creates / resumes the AudioContext).
   */
  async start(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state !== 'running') await ctx.resume();
    if (this.running || !this.scheduler) return;
    this.statuses.clear();
    this.scheduler.start(ctx.currentTime);
    this.ticker?.start();
    this.tick();
  }

  /**
   * Stop: held notes are released, anything scheduled ahead is cut, effect
   * tails ring out. Patches queued for a bar line are applied now.
   */
  stop(): void {
    if (!this.ctx || !this.scheduler || !this.running) return;
    this.ticker?.stop();
    this.scheduler.stop(this.ctx.currentTime);
    this.statuses.clear();
    const pending = this.barQueue.takeAll();
    if (pending) this.setControls(pending);
  }

  async toggle(): Promise<void> {
    if (this.running) this.stop();
    else await this.start();
  }

  /**
   * A fill starting at the next generated step (ends on a bar line), picked
   * at random; `index` forces FILLS[index] (debugging).
   */
  triggerFill(index?: number): void {
    this.seq.triggerFill(index);
  }

  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = (this.ctx = this.createContext());
    const graph = (this.graph = new AudioGraph(ctx, { config: this.config, patches: this.patches, meters: true }));
    graph.setMixer(this.mixer);
    graph.setVolume(this.volume);
    graph.applyControls(this.current, true);
    const log = this.log;
    const listeners = this.scheduled;
    const record = (r: ScheduledEventRecord): void => {
      log.push(r);
      if (listeners.size > 0) listeners.emit(r);
    };
    const sink: VoiceSink = {
      drum(hit: DrumHit, t: number, d: number) {
        record({ at: t, event: hit, durationSec: d });
        graph.drum(hit, t, d);
      },
      note(e: NoteEvent, t: number, d: number) {
        record({ at: t, event: e, durationSec: d });
        graph.note(e, t, d);
      },
      noteOn(e: NoteOnEvent, t: number) {
        record({ at: t, event: e });
        graph.noteOn(e, t);
      },
      noteOff(e: NoteOffEvent, t: number) {
        record({ at: t, event: e });
        graph.noteOff(e, t);
      },
      stopAll: (t: number) => graph.stopAll(t),
    };
    this.scheduler = new StepScheduler(this.seq, sink, (step, time) => this.controlsForStep(step, time), this.config.scheduler, (s) => this.statuses.push(s.time, s));
    this.ticker = createTicker(this.config.scheduler.tickMs, () => this.tick());
    this.onVisibility();
    return ctx;
  }

  /** The scheduler's controls for each step: bar-line patches that are due are applied first (audio-only ones at the step's time). */
  private controlsForStep(step: number, time: number): MusicControls {
    const due = this.barQueue.takeDue(step);
    if (due) {
      this.current = mergeControls(this.current, due);
      this.graph?.applyControls(this.current, false, time);
    }
    return this.current;
  }

  private tick(): void {
    if (!this.ctx || !this.scheduler) return;
    this.scheduler.tick(this.ctx.currentTime, this.lookahead);
  }

  // ------------------------------------------------------------------
  // Controls

  /** The full current controls (sanitised). */
  get controls(): Readonly<MusicControls> {
    return this.current;
  }

  /** Change some controls; `layers` merges. Audio-only controls act immediately. */
  setControls(patch: ControlsPatch): void {
    this.current = mergeControls(this.current, patch);
    this.graph?.applyControls(this.current);
  }

  /**
   * Apply `patch` exactly from the first step of `bar` (the step the
   * scheduler generates, ~lookahead before it sounds; audio-only controls
   * change at that step's audio time). A patch with the same key is replaced.
   * Applied at once when stopped, when that step was already generated, and
   * on stop(). Nothing else about the engine changes.
   */
  queueAtBar(key: string, bar: number, patch: ControlsPatch): void {
    if (!this.running || !this.scheduler || this.scheduler.nextStep >= bar * STEPS_PER_BAR) {
      this.barQueue.cancel(key);
      this.setControls(patch);
      return;
    }
    this.barQueue.queue(key, bar, patch);
  }

  /** Drop a queued bar patch; true if one was pending. */
  cancelQueued(key: string): boolean {
    return this.barQueue.cancel(key);
  }

  get queuedPatches(): readonly QueuedPatch[] {
    return this.barQueue.pending;
  }

  /**
   * Audio time reaching the speakers now (context clock minus output
   * latency), on the same clock as ScheduledEventRecord.at; null while stopped.
   */
  get soundingTime(): number | null {
    if (!this.ctx || !this.running) return null;
    return soundingAudioTime(this.ctx);
  }

  /** Sounding position and scheduler position; null while stopped. */
  get transport(): EngineTransport | null {
    if (!this.ctx || !this.scheduler || !this.running) return null;
    const now = soundingAudioTime(this.ctx);
    const s = this.statuses.at(now);
    const position = s ? s.status.step + Math.min(0.999, Math.max(0, (now - s.time) / secondsPerStep(s.bpm))) : 0;
    return { bpm: this.current.bpm, position, scheduledStep: this.scheduler.nextStep };
  }

  /** What the current pose plays at the next bar line (null = rest). */
  get queuedChord(): ChordInfo | null {
    return queuedChord(this.current);
  }

  /**
   * The status of the step that is sounding now (statuses are generated
   * ahead of time and released by the audio clock, corrected for output
   * latency). null while stopped.
   */
  get status(): SequencerStatus | null {
    if (!this.ctx || !this.running) return null;
    return this.statuses.at(soundingAudioTime(this.ctx))?.status ?? null;
  }

  // ------------------------------------------------------------------
  // Mixer and patches

  get mix(): Readonly<MixerState> {
    return this.mixer;
  }

  setStrip(channel: MixChannel, patch: Partial<ChannelStrip>): void {
    this.setMixer(updateStrip(this.mixer, channel, patch));
  }

  setMixer(state: MixerState): void {
    this.mixer = state;
    this.graph?.setMixer(state);
  }

  get masterVolume(): number {
    return this.volume;
  }

  set masterVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.graph?.setVolume(this.volume);
  }

  get patchSelection(): Readonly<PatchSelection> {
    return this.patches;
  }

  /** Patch ids and labels per voice. */
  patchOptions(): Record<VoiceKind, { id: string; label: string }[]> {
    return patchOptions();
  }

  /** Choose a voice's patch (heard from the next note of that voice). Drums are normally chosen as a kit (setKit). */
  setPatch(kind: VoiceKind, id: string): void {
    this.patches = { ...this.patches, [kind]: findPatch(kind, id).id };
    this.graph?.setPatch(kind, id);
  }

  /** The drum kit last chosen (setKit or the constructor option). */
  get kit(): string {
    return this.kitId;
  }

  /** Kit ids and labels. */
  kitOptions(): { id: string; label: string }[] {
    return kitOptions();
  }

  /** Choose the drum kit: all five drum voices change patch together, each from its next hit. Unknown id = default kit. */
  setKit(id: string): void {
    const kit = findKit(id);
    this.kitId = kit.id;
    for (const k of DRUM_KINDS) this.setPatch(k, kit.patches[k]);
  }

  // ------------------------------------------------------------------
  // Inspection

  readMeters(): MeterReadings | null {
    return this.graph?.readMeters() ?? null;
  }

  get health(): EngineHealth {
    const s = this.scheduler;
    return {
      ...(s ? s.health : emptyHealth()),
      timer: this.ticker?.kind ?? 'none',
      liveVoices: this.graph?.liveVoices ?? 0,
      voicesStarted: this.graph?.voicesStarted ?? 0,
      contextState: this.ctx?.state ?? 'none',
      aheadSec: s && this.ctx && s.running ? s.nextStepTime - this.ctx.currentTime : 0,
      lookaheadSec: this.lookahead,
    };
  }

  /**
   * Call `listener` with every event as the scheduler hands it to the voices
   * (about a lookahead before it sounds), with its audio time. Cheaper than
   * polling recentEvents(); the record must not be mutated. Returns the
   * function that unsubscribes.
   */
  onScheduled(listener: (record: ScheduledEventRecord) => void): () => void {
    return this.scheduled.add(listener);
  }

  /** The last ~500 scheduled events with their audio times, oldest first. */
  recentEvents(): ScheduledEventRecord[] {
    return this.log.toArray();
  }

  /** Stop and release the AudioContext. */
  async dispose(): Promise<void> {
    this.stop();
    this.ticker?.dispose();
    this.ticker = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.graph?.dispose();
    this.graph = null;
    this.scheduler = null;
    const ctx = this.ctx;
    this.ctx = null;
    await ctx?.close();
  }
}
