// Offline rendering: the same graph and scheduler as live, driven through an
// OfflineAudioContext. For checking levels per layer from the browser
// console (window.__gsMusic.renderOffline) and from Node (scripts/render.mjs).

import { defaultControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import { secondsPerStep, STEPS_PER_BAR } from '../music/time';
import type { DrumHit, MusicControls, NoteEvent, NoteOffEvent, NoteOnEvent } from '../music';
import { DEFAULT_AUDIO_CONFIG, type AudioConfig, type MixChannel } from './config';
import { mergeControls, type ControlsPatch } from './controls';
import { AudioGraph } from './graph';
import { defaultMixer, soloOnly, updateStrip } from './mixer';
import { kitSelection, type PatchSelection } from './patches';
import { StepScheduler, type StepSource, type VoiceSink } from './scheduler';
import { computeStats, type AudioStats } from './stats';
import { bufferChannels, wavBlob } from './wav';

export interface RenderOptions {
  bars: number;
  /** Changes from the default controls. */
  controls?: ControlsPatch;
  /** Only these channels are heard (the rest of the graph still runs, e.g. the sidechain). */
  solo?: MixChannel | readonly MixChannel[];
  mute?: readonly MixChannel[];
  seed?: number;
  sampleRate?: number;
  /** Extra time after the last bar for tails, s. Default 1. */
  tailSec?: number;
  /** Drum kit id (KITS in patches.ts); `patches` may still override single drums. */
  kit?: string;
  patches?: Partial<PatchSelection>;
  /**
   * Control changes over time: each entry is applied from its absolute step
   * on (in order, on top of `controls`). E.g. a lead melody (see leadMelody).
   */
  script?: readonly { step: number; patch: ControlsPatch }[];
  config?: AudioConfig;
  /** Trigger a fill just before generating these absolute steps. */
  fillAtSteps?: readonly number[];
  /** Force which fill those triggers play (index into FILLS); default: the sequencer's random pick. */
  fillIndex?: number;
  /** Context factory (default: the global OfflineAudioContext). */
  createContext?: (channels: number, length: number, sampleRate: number) => OfflineAudioContext;
}

export interface RenderResult {
  buffer: AudioBuffer;
  stats: AudioStats;
  /** Audio times of the kicks (for sidechain measurements). */
  kickTimes: number[];
  /** Grid time of step 0, s. */
  startSec: number;
  controls: MusicControls;
  eventCount: number;
  /** Voices started, and voices still alive after rendering (should be 0: every voice ended and was disconnected). */
  voicesStarted: number;
  voicesLeft: number;
}

export async function renderOffline(opts: RenderOptions): Promise<RenderResult> {
  const cfg = opts.config ?? DEFAULT_AUDIO_CONFIG;
  const sampleRate = opts.sampleRate ?? 48000;
  const controls = mergeControls(defaultControls(), opts.controls ?? {});
  const startSec = 0.05;
  const steps = Math.max(1, Math.round(opts.bars * STEPS_PER_BAR));
  const endSec = startSec + steps * secondsPerStep(controls.bpm);
  const length = Math.ceil((endSec + (opts.tailSec ?? 1)) * sampleRate);
  const make = opts.createContext ?? ((c: number, l: number, sr: number) => new OfflineAudioContext({ numberOfChannels: c, length: l, sampleRate: sr }));
  const ctx = make(2, length, sampleRate);

  const patches = { ...(opts.kit !== undefined ? kitSelection(opts.kit) : {}), ...(opts.patches ?? {}) };
  const graph = new AudioGraph(ctx, { config: cfg, patches, seed: opts.seed ?? 1, meters: false });
  let mixer = defaultMixer();
  const solo = opts.solo === undefined ? [] : typeof opts.solo === 'string' ? [opts.solo] : opts.solo;
  if (solo.length) mixer = soloOnly(mixer, solo);
  for (const ch of opts.mute ?? []) mixer = updateStrip(mixer, ch, { mute: true });
  graph.setMixer(mixer);
  graph.applyControls(controls, true);

  const kickTimes: number[] = [];
  let eventCount = 0;
  const sink: VoiceSink = {
    drum(hit: DrumHit, t: number, d: number) {
      eventCount++;
      if (hit.layer === 'kick') kickTimes.push(t);
      graph.drum(hit, t, d);
    },
    note(e: NoteEvent, t: number, d: number) {
      eventCount++;
      graph.note(e, t, d);
    },
    noteOn(e: NoteOnEvent, t: number) {
      eventCount++;
      graph.noteOn(e, t);
    },
    noteOff(e: NoteOffEvent, t: number) {
      eventCount++;
      graph.noteOff(e, t);
    },
    stopAll: (t: number) => graph.stopAll(t),
  };
  const seq = new Sequencer({ seed: opts.seed ?? 1 });
  const fills = new Set(opts.fillAtSteps ?? []);
  const source: StepSource = {
    advance(step, c) {
      if (fills.has(step)) seq.triggerFill(opts.fillIndex);
      return seq.advance(step, c);
    },
    releaseAll: (step, swing) => seq.releaseAll(step, swing),
    reset: () => seq.reset(),
  };
  const script = [...(opts.script ?? [])].sort((a, b) => a.step - b.step);
  let current = controls;
  let next = 0;
  // Everything is scheduled up front, so audio-only changes are timed at their step (not at "now").
  const controlsAt = (step: number, time: number): MusicControls => {
    let changed = false;
    while (next < script.length && (script[next] as { step: number }).step <= step) {
      current = mergeControls(current, (script[next] as { patch: ControlsPatch }).patch);
      next++;
      changed = true;
    }
    if (changed) graph.applyControls(current, false, time);
    return current;
  };
  const sched = new StepScheduler(source, sink, controlsAt, { ...cfg.scheduler, startDelaySec: startSec, minLeadSec: 0 });
  sched.start(0);
  // Everything up front: the horizon is half a step before the end, so exactly `steps` steps.
  sched.tick(0, endSec - secondsPerStep(controls.bpm) / 2);
  sched.stop(endSec);

  const buffer = await ctx.startRendering();
  // 'ended' events are delivered after rendering completes; give them a turn.
  await new Promise((r) => setTimeout(r, 0));
  const voicesLeft = graph.liveVoices;
  graph.dispose();
  return { buffer, stats: computeStats(bufferChannels(buffer), sampleRate), kickTimes, startSec, controls, eventCount, voicesStarted: graph.voicesStarted, voicesLeft };
}

/**
 * Lead test material: per bar the lead plays three notes legato (a new height
 * every beat for three beats, cycling through `heights`) and rests on beat 4,
 * so a render has re-attacks as well as legato note changes. As a script for
 * RenderOptions.script.
 */
export function leadMelody(bars: number, heights: readonly number[] = [0.2, 0.55, 0.35, 0.8, 0.6, 0.3, 0.9, 0.45, 0.7, 0.15, 0.5, 0.65]): { step: number; patch: ControlsPatch }[] {
  const out: { step: number; patch: ControlsPatch }[] = [];
  let k = 0;
  for (let bar = 0; bar < bars; bar++) {
    const s = bar * STEPS_PER_BAR;
    for (let beat = 0; beat < 3; beat++) out.push({ step: s + beat * 4, patch: { leadOn: true, leadHeight: heights[k++ % heights.length] as number } });
    out.push({ step: s + 12, patch: { leadOn: false } });
  }
  return out;
}

/** Render and download (browser console helper). */
export async function renderToWav(opts: RenderOptions, fileName = 'gesture-synth.wav'): Promise<RenderResult> {
  const r = await renderOffline(opts);
  const url = URL.createObjectURL(wavBlob(r.buffer));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return r;
}
