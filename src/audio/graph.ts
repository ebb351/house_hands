// The audio graph: buses, effects, master chain and the voice sink. Written
// against BaseAudioContext, so the identical graph runs live (AudioContext)
// and offline (OfflineAudioContext, see render.ts).
//
// Signal flow:
//
//   kick ─ sat ─┐
//   clap ───────┤ (+ clap room)                     ┌─ dry ──────────────┐
//   hats ─ pan ─┤─ fader ─ meter ─► groove bus ─────┤                    ├─► mix bus
//   perc ───────┤                                   └─ HP ─ LP ─ wet ────┘
//   shaker ─ pan┘
//   bass ─ sat ─(+ bass upper layer)─ fader ─ duck ─ meter ─► groove bus
//   chords ─ entry ─ fader ─ duck ─ meter ─► mix bus  (fader ─► reverb / delay sends)
//   lead ─── fader ─ duck ─ meter ─► mix bus      (fader ─► reverb / delay sends)
//   reverb return ─┬─ fx duck ─► mix bus
//   delay return ──┘
//   mix bus ─ glue comp ─ trim ─ limiter ─ soft clip ─ volume ─► destination
//
// "duck" = sidechain gain, pulled down at each kick (scheduled automation,
// not a compressor), also while the kick channel is muted.
// "entry" = the chords' entry ramp from rest (with a matching multiplier on
// the chord cutoff signal), scheduled from the sequencer's entryBeats.

import { sanitizeControls, type MusicControls } from '../music/controls';
import type { DrumHit, NoteEvent, NoteOffEvent, NoteOnEvent } from '../music/types';
import { DEFAULT_AUDIO_CONFIG, GROOVE_CHANNELS, MIX_CHANNELS, type AudioConfig, type CompressorParams, type DuckTarget, type MixChannel } from './config';
import { reverbImpulse, whiteNoise } from './impulse';
import {
  chordCutoffHz,
  chordDarkness,
  chordEnvelope,
  chordTransientScale,
  darkenChordEnvelope,
  dbToGain,
  delayTimeSec,
  djFilterParams,
  entryCutoffOctaves,
  entryRampAt,
  entryRampPoints,
  gainToDb,
  saturationCurve,
  scaledCutoffControl,
  sendLevels,
  sidechainAutomation,
  softClipCurve,
} from './mapping';
import { channelGains, defaultMixer, type MixerState } from './mixer';
import { defaultPatchSelection, findPatch, type PatchSelection, type VoiceKind } from './patches';
import type { VoiceSink } from './scheduler';
import { ChokeGroup, MonoRouter } from './voiceLogic';
import { createHatBank, playClap, playHat, playKick, playPerc, playShaker, type DrumEnv, type HatBank } from './voices/drums';
import { playBass, playChordNote, playLead, type ChordVoice, type LeadVoice } from './voices/pitched';
import { Voice, type VoiceHost } from './voices/voice';
import { mulberry32 } from '../music/rng';
import { beatsToSeconds } from '../music/time';

export interface GraphOptions {
  config?: AudioConfig;
  patches?: Partial<PatchSelection>;
  seed?: number;
  /** Build AnalyserNodes for the meters (live only). */
  meters?: boolean;
  /** Where the master goes (default ctx.destination). */
  destination?: AudioNode;
}

export interface LevelReading {
  /** dBFS, -Infinity when silent. */
  peakDb: number;
  rmsDb: number;
}

export interface MeterReadings {
  channels: Record<MixChannel, LevelReading>;
  /** After the soft clipper (what leaves the engine, before master volume). */
  master: LevelReading;
  /** Into the soft clipper: above 0 dBFS means the clipper is working. */
  masterPre: LevelReading;
  /** The clip light: the clipper was driven above full scale within the hold time. */
  clip: boolean;
}

const SILENT: LevelReading = { peakDb: -Infinity, rmsDb: -Infinity };
/** Headroom into the channel saturators. */
const DRIVE_INPUT = 0.8;
/** Input range of the master soft-clip curve (signals up to +12 dBFS are shaped, not hard clipped). */
const CLIP_RANGE = 4;
/** Fade for pitched notes cut by a transport stop, s (time constant). */
const STOP_FADE_TAU = 0.02;
/** A new chord entry moves the entry ramp to its start values over this long (only release tails are sounding), s. */
const ENTRY_RESET_SEC = 0.01;

function compressor(ctx: BaseAudioContext, p: CompressorParams): DynamicsCompressorNode {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = p.thresholdDb;
  c.knee.value = p.kneeDb;
  c.ratio.value = p.ratio;
  c.attack.value = p.attackSec;
  c.release.value = p.releaseSec;
  return c;
}

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, hz: number, q = 0.707): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz;
  f.Q.value = q;
  return f;
}

function gainNode(ctx: BaseAudioContext, value: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

function readLevel(a: AnalyserNode, buf: Float32Array<ArrayBuffer>): LevelReading {
  a.getFloatTimeDomainData(buf);
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i] as number;
    const ab = Math.abs(x);
    if (ab > peak) peak = ab;
    sum += x * x;
  }
  return { peakDb: gainToDb(peak), rmsDb: gainToDb(Math.sqrt(sum / buf.length)) };
}

/**
 * Replace a param's automation from time `from` on: it holds `held` there
 * (its value at `from`, which the caller knows), then ramps linearly through
 * `points` (audio times, increasing).
 */
function rampFrom(param: AudioParam, from: number, held: number, points: readonly { time: number; value: number }[]): void {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(from);
  else param.cancelScheduledValues(from);
  param.setValueAtTime(held, from);
  for (const p of points) param.linearRampToValueAtTime(p.value, p.time);
}

function maxLevel(a: LevelReading, b: LevelReading): LevelReading {
  return { peakDb: Math.max(a.peakDb, b.peakDb), rmsDb: Math.max(a.rmsDb, b.rmsDb) };
}

export class AudioGraph implements VoiceSink, VoiceHost {
  readonly ctx: BaseAudioContext;
  readonly config: AudioConfig;
  private patches: PatchSelection;
  private controls: MusicControls = sanitizeControls();
  private mixer: MixerState = defaultMixer();
  private volume: number;

  private readonly channelIn = {} as Record<MixChannel, GainNode>;
  /** The bass channel just after its saturator: where the bass voices' upper layer joins. */
  private bassPostDrive: GainNode | null = null;
  private readonly fader = {} as Record<MixChannel, GainNode>;
  private readonly duck = {} as Record<DuckTarget, GainNode>;
  private readonly analysers: Partial<Record<MixChannel, AnalyserNode>> = {};
  private masterAnalysers: { pre: AnalyserNode[]; post: AnalyserNode[] } | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  private clipUntil = -Infinity;

  private readonly djDry: GainNode;
  private readonly djWet: GainNode;
  private readonly djHp: BiquadFilterNode;
  private readonly djLp: BiquadFilterNode;
  private readonly sends: Record<'chordsReverb' | 'chordsDelay' | 'leadReverb' | 'leadDelay', GainNode>;
  private readonly delayL: DelayNode;
  private readonly delayR: DelayNode;
  private readonly volumeGain: GainNode;
  private readonly cutoff: ConstantSourceNode;
  /** The chord cutoff signal times the entry ramp's multiplier: what every chord voice's filter follows. */
  private readonly chordCutoff: GainNode;
  /** The entry ramp's level on the chord channel (before the fader, so sends and their tails are not cut). */
  private readonly chordEntryGain: GainNode;
  /** The entry ramp in progress or last run (audio times), null before the first entry. */
  private chordEntry: { start: number; durSec: number; octaves: number } | null = null;
  private readonly allNodes: AudioNode[] = [];

  private readonly noise: AudioBuffer;
  private readonly random: () => number;
  private readonly drumEnv: DrumEnv;
  private hatBank: HatBank | null = null;

  private readonly live = new Set<Voice>();
  private readonly heldChords = new Map<number, ChordVoice>();
  private readonly mono = new MonoRouter();
  private lead: LeadVoice | null = null;
  private lastBass: Voice | null = null;
  private readonly choke = new ChokeGroup<Voice>();
  private applied: { dj?: string; cutoff?: number; send?: number; bpm?: number } = {};
  /** Params with a change scheduled for a later audio time (applyControls with `at`), and that time. */
  private readonly futureParams = new Map<AudioParam, number>();
  /** Voices started since creation (health counter). */
  voicesStarted = 0;

  constructor(ctx: BaseAudioContext, opts: GraphOptions = {}) {
    this.ctx = ctx;
    const cfg = (this.config = opts.config ?? DEFAULT_AUDIO_CONFIG);
    this.patches = { ...defaultPatchSelection(), ...(opts.patches ?? {}) };
    this.volume = cfg.master.volume;
    const seed = opts.seed ?? 1;
    this.random = mulberry32((seed * 2654435761) >>> 0);

    const noiseLen = Math.round(cfg.noiseSec * ctx.sampleRate);
    this.noise = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    this.noise.copyToChannel(whiteNoise(noiseLen, seed), 0);
    this.drumEnv = { host: this, noise: this.noise, random: this.random };

    const keep = <T extends AudioNode>(n: T): T => {
      this.allNodes.push(n);
      return n;
    };

    // --- master chain ---
    const mixBus = keep(gainNode(ctx, 1));
    const glue = keep(compressor(ctx, cfg.master.glue));
    const trim = keep(gainNode(ctx, dbToGain(cfg.master.trimDb)));
    const limiter = keep(compressor(ctx, cfg.master.limiter));
    const clipIn = keep(gainNode(ctx, 1 / CLIP_RANGE));
    const clipper = keep(ctx.createWaveShaper());
    clipper.curve = softClipCurve(cfg.master.clipKnee, cfg.master.clipCeiling, CLIP_RANGE);
    clipper.oversample = '4x';
    this.volumeGain = keep(gainNode(ctx, this.volume));
    mixBus.connect(glue).connect(trim).connect(limiter).connect(clipIn).connect(clipper).connect(this.volumeGain).connect(opts.destination ?? ctx.destination);

    // --- groove bus and DJ filter ---
    const grooveBus = keep(gainNode(ctx, 1));
    this.djDry = keep(gainNode(ctx, 1));
    this.djWet = keep(gainNode(ctx, 0));
    this.djHp = keep(biquad(ctx, 'highpass', cfg.djFilter.hpOpenHz, cfg.djFilter.qMin));
    this.djLp = keep(biquad(ctx, 'lowpass', cfg.djFilter.lpOpenHz, cfg.djFilter.qMin));
    grooveBus.connect(this.djDry).connect(mixBus);
    grooveBus.connect(this.djHp).connect(this.djLp).connect(this.djWet).connect(mixBus);

    // --- effect returns (ducked) ---
    for (const t of ['bass', 'chords', 'lead', 'fx'] as DuckTarget[]) this.duck[t] = keep(gainNode(ctx, 1));
    this.duck.fx.connect(mixBus);

    // Reverb: generated hall.
    const reverbIn = keep(gainNode(ctx, 1));
    const rvHp = keep(biquad(ctx, 'highpass', cfg.reverb.lowCutHz));
    const rvLp = keep(biquad(ctx, 'lowpass', cfg.reverb.highCutHz));
    const conv = keep(ctx.createConvolver());
    conv.normalize = false;
    conv.buffer = this.impulseBuffer(cfg.reverb, seed + 101);
    const rvReturn = keep(gainNode(ctx, dbToGain(cfg.reverb.returnDb)));
    reverbIn.connect(rvHp).connect(rvLp).connect(conv).connect(rvReturn).connect(this.duck.fx);

    // Delay: ping-pong, filtered feedback, tempo synced.
    const delayIn = keep(gainNode(ctx, 1));
    this.delayL = keep(ctx.createDelay(cfg.delay.maxDelaySec));
    this.delayR = keep(ctx.createDelay(cfg.delay.maxDelaySec));
    const dt = delayTimeSec(this.controls.bpm, cfg.delay.beats);
    this.delayL.delayTime.value = dt;
    this.delayR.delayTime.value = dt;
    const fbHp = keep(biquad(ctx, 'highpass', cfg.delay.lowCutHz));
    const fbLp = keep(biquad(ctx, 'lowpass', cfg.delay.highCutHz));
    const fbA = keep(gainNode(ctx, cfg.delay.feedback));
    const fbB = keep(gainNode(ctx, cfg.delay.feedback));
    const merger = keep(ctx.createChannelMerger(2));
    const dlReturn = keep(gainNode(ctx, dbToGain(cfg.delay.returnDb)));
    delayIn.connect(this.delayL).connect(fbHp).connect(fbLp);
    fbLp.connect(merger, 0, 0);
    fbLp.connect(fbA).connect(this.delayR);
    this.delayR.connect(merger, 0, 1);
    this.delayR.connect(fbB).connect(this.delayL);
    merger.connect(dlReturn).connect(this.duck.fx);

    // Clap room: short fixed reverb inside the groove bus.
    const roomSend = keep(gainNode(ctx, cfg.sends.clapRoom));
    const room = keep(ctx.createConvolver());
    room.normalize = false;
    room.buffer = this.impulseBuffer({ ...cfg.clapRoom, preDelaySec: 0.008 }, seed + 202);
    const roomReturn = keep(gainNode(ctx, dbToGain(cfg.clapRoom.returnDb)));
    roomSend.connect(room).connect(roomReturn).connect(grooveBus);

    // --- channels ---
    this.chordEntryGain = keep(gainNode(ctx, 1));
    for (const ch of MIX_CHANNELS) {
      const input = (this.channelIn[ch] = keep(gainNode(ctx, 1)));
      let node: AudioNode = input;
      const drive = cfg.drive[ch];
      if (drive > 1) {
        input.gain.value = DRIVE_INPUT;
        const sat = keep(ctx.createWaveShaper());
        sat.curve = saturationCurve(drive);
        sat.oversample = '2x';
        node = node.connect(sat);
      }
      if (ch === 'bass') node = node.connect((this.bassPostDrive = keep(gainNode(ctx, 1))));
      if (ch === 'chords') node = node.connect(this.chordEntryGain);
      if (cfg.lowCutHz[ch] > 0) node = node.connect(keep(biquad(ctx, 'highpass', cfg.lowCutHz[ch])));
      if (cfg.mix.pan[ch] !== 0) {
        const pan = keep(ctx.createStereoPanner());
        pan.pan.value = cfg.mix.pan[ch];
        node = node.connect(pan);
      }
      const fader = (this.fader[ch] = keep(gainNode(ctx, 0)));
      node = node.connect(fader);
      if (ch === 'bass' || ch === 'chords' || ch === 'lead') node = node.connect(this.duck[ch]);
      if (opts.meters) {
        const a = keep(ctx.createAnalyser());
        a.fftSize = cfg.meters.fftSize;
        node.connect(a);
        this.analysers[ch] = a;
      }
      node.connect(GROOVE_CHANNELS.includes(ch) ? grooveBus : mixBus);
    }
    this.fader.clap.connect(roomSend);

    this.sends = {
      chordsReverb: keep(gainNode(ctx, 0)),
      chordsDelay: keep(gainNode(ctx, 0)),
      leadReverb: keep(gainNode(ctx, 0)),
      leadDelay: keep(gainNode(ctx, 0)),
    };
    this.fader.chords.connect(this.sends.chordsReverb).connect(reverbIn);
    this.fader.chords.connect(this.sends.chordsDelay).connect(delayIn);
    this.fader.lead.connect(this.sends.leadReverb).connect(reverbIn);
    this.fader.lead.connect(this.sends.leadDelay).connect(delayIn);

    // Chord cutoff (Hz) as a signal, so every chord voice's filter follows it smoothly.
    this.cutoff = keep(ctx.createConstantSource());
    this.cutoff.offset.value = chordCutoffHz(this.controls.chordCutoff, cfg.chordCutoff);
    this.cutoff.start();
    this.chordCutoff = keep(gainNode(ctx, 1));
    this.cutoff.connect(this.chordCutoff);

    if (opts.meters) {
      const mk = (src: AudioNode): AnalyserNode[] => {
        const split = keep(ctx.createChannelSplitter(2));
        src.connect(split);
        return [0, 1].map((i) => {
          const a = keep(ctx.createAnalyser());
          a.fftSize = cfg.meters.fftSize;
          split.connect(a, i);
          return a;
        });
      };
      this.masterAnalysers = { pre: mk(limiter), post: mk(clipper) };
      this.meterBuf = new Float32Array(cfg.meters.fftSize);
    }

    this.applyMixer(true);
    this.applyControls(this.controls, true);
  }

  private impulseBuffer(p: { decaySec: number; preDelaySec: number; brightHz: number; darkHz: number }, seed: number): AudioBuffer {
    const chans = reverbImpulse(this.ctx.sampleRate, p, seed, 2);
    const len = chans[0]?.length ?? 1;
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    chans.forEach((c, i) => buf.copyToChannel(c, i));
    return buf;
  }

  // ------------------------------------------------------------------
  // Controls, mixer, patches

  private setParam(p: AudioParam, value: number, immediate: boolean, tau = this.config.controlTauSec, at: number | null = null): void {
    if (immediate) {
      p.value = value;
      return;
    }
    const now = this.ctx.currentTime;
    if (at !== null && at > now) {
      // A change for later (a bar line): remember it so a newer change made before then can replace it.
      this.futureParams.set(p, at);
      p.setTargetAtTime(value, at, tau);
      return;
    }
    const pending = this.futureParams.get(p);
    if (pending !== undefined) {
      this.futureParams.delete(p);
      if (pending > now) p.cancelScheduledValues(now);
    }
    p.setTargetAtTime(value, now, tau);
  }

  /**
   * Take new controls. Audio-only ones act now with a short smoothing
   * (grooveFilter, chordCutoff, send, bpm -> delay time), or from audio time
   * `at` when given (a change queued for a bar line); the rest are read when
   * voices start (stabPad shapes the chord envelope).
   */
  applyControls(c: MusicControls, immediate = false, at: number | null = null): void {
    this.controls = c;
    const cfg = this.config;
    const dj = djFilterParams(c.grooveFilter, cfg.djFilter);
    const djKey = `${dj.lpHz}|${dj.hpHz}|${dj.q}|${dj.wet}`;
    if (immediate || djKey !== this.applied.dj) {
      this.applied.dj = djKey;
      this.setParam(this.djLp.frequency, dj.lpHz, immediate, undefined, at);
      this.setParam(this.djHp.frequency, dj.hpHz, immediate, undefined, at);
      this.setParam(this.djLp.Q, dj.q, immediate, undefined, at);
      this.setParam(this.djHp.Q, dj.q, immediate, undefined, at);
      this.setParam(this.djWet.gain, dj.wet, immediate, undefined, at);
      this.setParam(this.djDry.gain, 1 - dj.wet, immediate, undefined, at);
    }
    if (immediate || c.chordCutoff !== this.applied.cutoff) {
      this.applied.cutoff = c.chordCutoff;
      this.setParam(this.cutoff.offset, chordCutoffHz(c.chordCutoff, cfg.chordCutoff), immediate, undefined, at);
    }
    if (immediate || c.send !== this.applied.send) {
      this.applied.send = c.send;
      const s = sendLevels(c.send, cfg.sends);
      this.setParam(this.sends.chordsReverb.gain, s.chordsReverb, immediate, undefined, at);
      this.setParam(this.sends.chordsDelay.gain, s.chordsDelay, immediate, undefined, at);
      this.setParam(this.sends.leadReverb.gain, s.leadReverb, immediate, undefined, at);
      this.setParam(this.sends.leadDelay.gain, s.leadDelay, immediate, undefined, at);
    }
    if (immediate || c.bpm !== this.applied.bpm) {
      this.applied.bpm = c.bpm;
      const dt = delayTimeSec(c.bpm, cfg.delay.beats);
      // Slower glide than the other controls: a delay-time jump would pitch the repeats.
      this.setParam(this.delayL.delayTime, dt, immediate, 0.05, at);
      this.setParam(this.delayR.delayTime, dt, immediate, 0.05, at);
    }
  }

  setMixer(state: MixerState): void {
    this.mixer = state;
    this.applyMixer(false);
  }

  private applyMixer(immediate: boolean): void {
    const g = channelGains(this.mixer, this.config.mix.levelDb);
    for (const ch of MIX_CHANNELS) this.setParam(this.fader[ch].gain, g[ch], immediate);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.setParam(this.volumeGain.gain, this.volume, false, 0.02);
  }

  setPatch(kind: VoiceKind, id: string): void {
    this.patches = { ...this.patches, [kind]: findPatch(kind, id).id };
  }

  get patchSelection(): Readonly<PatchSelection> {
    return this.patches;
  }

  // ------------------------------------------------------------------
  // Voice host

  voiceEnded(v: Voice): void {
    this.live.delete(v);
    if (v.tag === 'hatOpen') this.choke.remove(v);
    if (this.lastBass === v) this.lastBass = null;
    if (this.lead?.voice === v) {
      this.lead = null;
      this.mono.reset();
    }
  }

  private track(v: Voice, tag: string): Voice {
    v.tag = tag;
    this.live.add(v);
    this.voicesStarted++;
    return v;
  }

  get liveVoices(): number {
    return this.live.size;
  }

  // ------------------------------------------------------------------
  // Voice sink

  drum(hit: DrumHit, t: number, durationSec: number): void {
    const env = this.drumEnv;
    switch (hit.layer) {
      case 'kick':
        this.track(playKick(env, this.channelIn.kick, findPatch('kick', this.patches.kick), hit, t), 'kick');
        this.sidechain(t, hit.velocity);
        break;
      case 'clap':
        this.track(playClap(env, this.channelIn.clap, findPatch('clap', this.patches.clap), hit, t), 'clap');
        break;
      case 'hatClosed':
      case 'hatOpen': {
        const p = findPatch('hats', this.patches.hats);
        if (!this.hatBank || this.hatBank.patchId !== p.id) {
          this.hatBank?.stop();
          this.hatBank = createHatBank(this.ctx, p, this.ctx.currentTime);
        }
        if (hit.choke) for (const v of this.choke.choke(t)) v.kill(t, p.chokeTauSec);
        const v = this.track(playHat(env, this.channelIn.hats, p, this.hatBank, hit, t, durationSec), hit.layer);
        if (hit.layer === 'hatOpen') this.choke.add(v, t, v.stopTime);
        break;
      }
      case 'perc':
        this.track(playPerc(env, this.channelIn.perc, findPatch('perc', this.patches.perc), hit, t), 'perc');
        break;
      case 'shaker':
        this.track(playShaker(env, this.channelIn.shaker, findPatch('shaker', this.patches.shaker), hit, t), 'shaker');
        break;
    }
  }

  private sidechain(t: number, velocity: number): void {
    const sc = this.config.sidechain;
    for (const target of ['bass', 'chords', 'lead', 'fx'] as DuckTarget[]) {
      for (const s of sidechainAutomation(t, velocity, sc.depthDb[target], sc)) this.duck[target].gain.setTargetAtTime(s.value, s.time, s.tau);
    }
  }

  note(e: NoteEvent, t: number, durationSec: number): void {
    if (e.layer === 'bass') {
      const prev = this.lastBass;
      if (prev && !prev.finished && prev.releaseTime > t) prev.kill(t, this.config.killTauSec);
      const p = findPatch('bass', this.patches.bass);
      this.lastBass = this.track(playBass(this, this.channelIn.bass, p, e.note, e.velocity, t, durationSec, this.config.bassHarmonics, this.bassPostDrive), 'bass');
      return;
    }
    this.track(this.playChord(e, t, t + durationSec).voice, 'chord');
  }

  noteOn(e: NoteOnEvent, t: number): void {
    if (e.layer === 'chords') {
      const cv = this.playChord(e, t, null);
      this.track(cv.voice, 'pad');
      this.heldChords.get(e.voice)?.release(t);
      this.heldChords.set(e.voice, cv);
      return;
    }
    const p = findPatch('lead', this.patches.lead);
    const action = this.mono.noteOn(e, t);
    // A legato note change glides the sounding voice; plucked / struck patches ('retrigger') attack afresh instead.
    if (action.type === 'glide' && p.legato === 'glide' && this.lead && !this.lead.voice.finished) {
      this.lead.glide(action.to, t);
      return;
    }
    if (this.lead) this.lead.release(t);
    this.lead = playLead(this, this.channelIn.lead, p, e.note, e.velocity, t);
    this.track(this.lead.voice, 'lead');
  }

  noteOff(e: NoteOffEvent, t: number): void {
    if (e.layer === 'chords') {
      this.heldChords.get(e.voice)?.release(t, e.quick ? this.config.chordEntry.quickReleaseTauSec : undefined);
      this.heldChords.delete(e.voice);
      return;
    }
    const action = this.mono.noteOff(e, t);
    if (action.type === 'release' && this.lead) {
      this.lead.release(t);
      this.lead = null;
    }
  }

  /**
   * One chord note (stab or held). Starts the entry ramp when the note
   * carries one, and is darker and softer the lower the cutoff it starts
   * under (chordDark; the entry ramp's lower cutoff counts).
   */
  private playChord(e: NoteEvent | NoteOnEvent, t: number, endTime: number | null): ChordVoice {
    const cfg = this.config;
    if (e.entryBeats !== undefined) this.startChordEntry(t, beatsToSeconds(e.entryBeats, this.controls.bpm));
    const p = findPatch('chords', this.patches.chords);
    // A swell plays as a pad whatever stabPad says: it may become the bar's pad.
    const stabPad = e.kind === 'noteOn' && e.swell ? 1 : this.controls.stabPad;
    const x = scaledCutoffControl(this.controls.chordCutoff, this.chordEntryAt(t).cutoffScale, cfg.chordCutoff);
    const dark = chordDarkness(x, cfg.chordDark);
    const env = darkenChordEnvelope(chordEnvelope(stabPad, p), dark, cfg.chordDark);
    const transient = chordTransientScale(dark, cfg.chordDark);
    return playChordNote(this, this.channelIn.chords, p, this.chordCutoff, e.note, e.velocity, t, env, stabPad, endTime, this.random, transient);
  }

  /** The entry ramp's values at audio time t (unity outside a ramp). */
  private chordEntryAt(t: number): { gain: number; cutoffScale: number } {
    const r = this.chordEntry;
    if (!r || t >= r.start + r.durSec) return { gain: 1, cutoffScale: 1 };
    return entryRampAt(r.durSec > 0 ? (t - r.start) / r.durSec : 1, this.config.chordEntry, r.octaves);
  }

  /** Run the entry ramp from audio time t (once per entry: every note of the entry's first chord calls it). */
  private startChordEntry(t: number, durSec: number): void {
    if (this.chordEntry && Math.abs(this.chordEntry.start - t) < 1e-6) return;
    const cfg = this.config;
    // Move to the start values just before t (only release tails are sounding; nothing is late for it).
    const from = Math.max(this.ctx.currentTime, t - ENTRY_RESET_SEC);
    const held = this.chordEntryAt(from);
    const octaves = entryCutoffOctaves(this.controls.chordCutoff, cfg.chordEntry, cfg.chordCutoff);
    this.chordEntry = { start: t, durSec, octaves };
    const pts = entryRampPoints(durSec, cfg.chordEntry, octaves);
    rampFrom(this.chordEntryGain.gain, from, held.gain, pts.map((q) => ({ time: t + q.time, value: q.gain })));
    rampFrom(this.chordCutoff.gain, from, held.cutoffScale, pts.map((q) => ({ time: t + q.time, value: q.cutoffScale })));
  }

  stopAll(t: number): void {
    const held = this.chordEntryAt(t);
    this.chordEntry = null;
    rampFrom(this.chordEntryGain.gain, t, held.gain, [{ time: t + 0.05, value: 1 }]);
    rampFrom(this.chordCutoff.gain, t, held.cutoffScale, [{ time: t + 0.05, value: 1 }]);
    for (const v of [...this.live]) {
      if (v.start >= t) v.kill(t, this.config.killTauSec);
      else if (v.tag === 'kick' || v.tag === 'clap' || v.tag === 'hatClosed' || v.tag === 'perc' || v.tag === 'shaker') continue;
      else if (v.releaseTime > t) v.kill(t, v.tag === 'hatOpen' ? this.config.killTauSec * 3 : STOP_FADE_TAU);
    }
    this.heldChords.clear();
    this.mono.reset();
    this.lead = null;
    this.lastBass = null;
    this.choke.clear();
    for (const target of ['bass', 'chords', 'lead', 'fx'] as DuckTarget[]) {
      const g = this.duck[target].gain;
      g.cancelScheduledValues(t);
      g.setTargetAtTime(1, t, 0.03);
    }
  }

  // ------------------------------------------------------------------
  // Meters

  readMeters(): MeterReadings {
    const channels = {} as Record<MixChannel, LevelReading>;
    const buf = this.meterBuf;
    for (const ch of MIX_CHANNELS) {
      const a = this.analysers[ch];
      channels[ch] = a && buf ? readLevel(a, buf) : SILENT;
    }
    let master = SILENT;
    let masterPre = SILENT;
    if (this.masterAnalysers && buf) {
      const [l0, r0] = this.masterAnalysers.post.map((a) => readLevel(a, buf)) as [LevelReading, LevelReading];
      master = maxLevel(l0, r0);
      const [l1, r1] = this.masterAnalysers.pre.map((a) => readLevel(a, buf)) as [LevelReading, LevelReading];
      masterPre = maxLevel(l1, r1);
    }
    const now = this.ctx.currentTime;
    if (masterPre.peakDb >= 0) this.clipUntil = now + this.config.meters.clipHoldMs / 1000;
    return { channels, master, masterPre, clip: now < this.clipUntil };
  }

  /** Stop every voice and shared source and disconnect the whole graph. */
  dispose(): void {
    for (const v of [...this.live]) v.dispose();
    this.hatBank?.stop();
    this.hatBank = null;
    try {
      this.cutoff.stop();
    } catch {
      // already stopped
    }
    for (const n of this.allNodes) n.disconnect();
  }
}
