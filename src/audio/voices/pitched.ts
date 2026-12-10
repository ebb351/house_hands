// Pitched voices: bass (one Voice per note, mono by stealing), chords (one
// Voice per chord note; stabs and held pads) and the mono lead (one Voice
// per attack; legato notes glide inside it, or retrigger, per patch).
//
// Each patch is a stack of optional layers (oscillators, FM pairs, percussion
// pings, the bass's upper layer) into one filter and one amp envelope; a
// layer a patch does not have creates no nodes.

import { midiToHz, velocityGain } from '../mapping';
import type { BassPatch, ChordEnvelope, ChordPatch, LeadPatch, OscSpec } from '../patches';
import { glideFmPair, playFmPair, playPercussion, upperWave, type FmPairNodes } from './fm';
import { tailSec, Voice, type VoiceHost } from './voice';

/** Frequency of an oscillator layer for a note. */
function oscHz(hz: number, o: OscSpec): number {
  const f = hz * Math.pow(2, o.octave);
  return o.ratio === undefined ? f : f * o.ratio;
}

/** A pitch envelope on a detune param: from base + cents back to base. */
function pitchEnv(param: AudioParam, base: number, cents: number, t: number, tau: number): void {
  param.setValueAtTime(base + cents, t);
  param.setTargetAtTime(base, t, tau);
}

// ---------------------------------------------------------------------------
// Bass

/**
 * One bass note. `upperScale` scales the patch's upper layer (AudioConfig
 * bassHarmonics: 1 = as designed, 0 = off). `upperDest`: where the upper layer
 * goes (the graph passes the bass channel after its saturator, so the
 * saturator cannot squash it and its level stays as set); default `dest`.
 */
export function playBass(
  host: VoiceHost,
  dest: AudioNode,
  p: BassPatch,
  note: number,
  velocity: number,
  t: number,
  durSec: number,
  upperScale = 1,
  upperDest: AudioNode | null = null,
): Voice {
  const v = new Voice(host, dest, t);
  const hz = midiToHz(note);
  const vel = velocityGain(velocity, 0.8) * p.level;
  const amp = v.gain(0);
  amp.connect(v.out);
  const pitchCents = p.pitchEnvCents ?? 0;
  const pitchTau = p.pitchTauSec ?? 0.02;
  const bend = (o: OscillatorNode, detune: number): void => {
    if (pitchCents !== 0) pitchEnv(o.detune, detune, pitchCents, t, pitchTau);
  };

  const sub = v.osc('sine', hz);
  bend(sub, 0);
  const sg = v.gain(p.subLevel);
  sub.connect(sg).connect(amp);

  const lp = v.filter('lowpass', Math.max(p.cutoffMinHz, hz * p.cutoffRatio), p.q);
  lp.connect(amp);
  for (const o of p.oscs) {
    const osc = v.osc(o.type, oscHz(hz, o), o.detune);
    bend(osc, o.detune);
    const g = v.gain(o.level);
    osc.connect(g).connect(lp);
  }
  for (const pair of p.fm ?? []) {
    const n = playFmPair(v, hz, pair, t, velocity, lp);
    if (n) {
      bend(n.carrier, pair.detune);
      bend(n.modulator, pair.detune);
    }
  }
  const envScale = 0.55 + 0.45 * velocity;
  lp.detune.setValueAtTime(p.envCents * envScale, t);
  lp.detune.setTargetAtTime(p.sustainCents * envScale, t, p.envTauSec);

  const end = t + Math.max(0.03, durSec);
  amp.gain.setTargetAtTime(vel, t, p.attackTauSec);
  amp.gain.setTargetAtTime(0, end, p.releaseTauSec);

  // Upper layer: harmonics of the note band-passed into the range small
  // speakers play, with its own copy of the amp envelope.
  const upperLevel = p.upper.level * upperScale;
  if (upperLevel > 0) {
    const up = v.osc('sine', hz);
    up.setPeriodicWave(upperWave(host.ctx, p.upper.partials));
    bend(up, 0);
    const hp = v.filter('highpass', p.upper.lowCutHz);
    const ulp = v.filter('lowpass', p.upper.highCutHz);
    if (upperDest) {
      const uamp = v.gain(0);
      up.connect(hp).connect(ulp).connect(uamp).connect(v.extraOut(upperDest));
      uamp.gain.setTargetAtTime(vel * upperLevel, t, p.attackTauSec);
      uamp.gain.setTargetAtTime(0, end, p.releaseTauSec);
    } else {
      up.connect(hp).connect(ulp).connect(v.gain(upperLevel)).connect(amp);
    }
  }
  v.releaseTime = end;
  v.stopAt(end + tailSec(p.releaseTauSec));
  return v;
}

// ---------------------------------------------------------------------------
// Chords

export interface ChordVoice {
  voice: Voice;
  /** Release from `t`, with the envelope's release time constant or `tauSec`. */
  release(t: number, tauSec?: number): void;
}

/**
 * One chord note. `endTime` null = held (a pad noteOn): call release() on
 * the noteOff. The low-pass cutoff comes from `cutoff` (a shared signal
 * carrying the chord cutoff in Hz, smoothed by the graph); the patch's cutoff
 * offset and the filter envelope ride on the filter's detune, so they
 * multiply the cutoff. `transient` (0..1) scales the percussion pings and the
 * FM pairs' attack brightness (the index above its sustain): the dark end of
 * the cutoff turns them down.
 */
export function playChordNote(
  host: VoiceHost,
  dest: AudioNode,
  p: ChordPatch,
  cutoff: AudioNode,
  note: number,
  velocity: number,
  t: number,
  env: ChordEnvelope,
  stabPad: number,
  endTime: number | null,
  random: () => number,
  transient = 1,
): ChordVoice {
  const v = new Voice(host, dest, t);
  const hz = midiToHz(note);
  const peak = velocityGain(velocity, 1.1) * p.noteLevel;
  const amp = v.gain(0);
  amp.connect(v.out);

  const lp = v.filter('lowpass', 0, p.q);
  cutoff.connect(lp.frequency);
  v.onCleanup(() => cutoff.disconnect(lp.frequency));
  lp.connect(amp);
  const envScale = 0.5 + 0.5 * velocity;
  const base = p.cutoffCents ?? 0;
  lp.detune.setValueAtTime(base + env.filterEnvCents * envScale, t);
  lp.detune.setTargetAtTime(base, t, env.filterTauSec);
  if (p.filterLfo && p.filterLfo.cents > 0) {
    const lfo = v.osc('sine', p.filterLfo.hz, 0, random());
    const depth = v.gain(p.filterLfo.cents);
    lfo.connect(depth).connect(lp.detune);
  }

  const oscs: OscillatorNode[] = [];
  for (const o of p.oscs) {
    const spread = Math.sign(o.detune) * p.padExtraDetune * stabPad;
    const osc = v.osc(o.type, oscHz(hz, o), o.detune + spread, random());
    const g = v.gain(o.level);
    const pan = v.panner(o.pan);
    osc.connect(g).connect(pan).connect(lp);
    oscs.push(osc);
  }
  if (p.vibrato && p.vibrato.cents > 0 && oscs.length > 0) {
    const lfo = v.osc('sine', p.vibrato.hz, 0, random());
    const depth = v.gain(p.vibrato.cents);
    lfo.connect(depth);
    for (const o of oscs) depth.connect(o.detune);
  }
  const k = Math.min(1, Math.max(0, transient));
  for (const pair of p.fm ?? []) {
    const bite = k === 1 ? pair : { ...pair, indexAttack: pair.indexSustain + (pair.indexAttack - pair.indexSustain) * k };
    playFmPair(v, hz, bite, t, velocity, lp, random());
  }
  for (const perc of p.percussion ?? []) playPercussion(v, hz, k === 1 ? perc : { ...perc, level: perc.level * k }, t, velocity, lp);

  const decayAt = t + env.attackTauSec * 3;
  const release = (tr: number, tauSec = env.releaseTauSec): void => {
    if (v.finished || tr >= v.releaseTime) return;
    const at = Math.max(tr, t + 0.002);
    amp.gain.cancelScheduledValues(at);
    amp.gain.setTargetAtTime(0, at, tauSec);
    v.releaseTime = at;
    v.stopAt(at + tailSec(tauSec));
  };
  amp.gain.setTargetAtTime(peak, t, env.attackTauSec);
  if (endTime === null || endTime > decayAt) amp.gain.setTargetAtTime(peak * env.sustain, decayAt, env.decayTauSec);
  if (endTime !== null) release(endTime);
  return { voice: v, release };
}

// ---------------------------------------------------------------------------
// Lead

export interface LeadVoice {
  voice: Voice;
  glide(toNote: number, t: number): void;
  release(t: number): void;
}

export function playLead(host: VoiceHost, dest: AudioNode, p: LeadPatch, note: number, velocity: number, t: number): LeadVoice {
  const v = new Voice(host, dest, t);
  const hz = midiToHz(note);
  const peak = velocityGain(velocity, 1) * p.level;
  const amp = v.gain(0);
  amp.connect(v.out);
  const cutoffFor = (h: number): number => Math.min(p.cutoffMaxHz, h * p.cutoffRatio);
  const lp = v.filter('lowpass', cutoffFor(hz), p.q);
  lp.connect(amp);
  lp.detune.setValueAtTime(p.envCents, t);
  lp.detune.setTargetAtTime(0, t, p.envTauSec);

  // Delayed vibrato into every oscillator's (and FM operator's) detune.
  let depth: GainNode | null = null;
  if (p.vibratoCents > 0) {
    const lfo = v.osc('sine', p.vibratoHz);
    depth = v.gain(0);
    lfo.connect(depth);
    depth.gain.setTargetAtTime(p.vibratoCents, t + p.vibratoDelaySec, 0.25);
  }

  const oscs = p.oscs.map((o) => {
    const osc = v.osc(o.type, oscHz(hz, o), o.detune);
    depth?.connect(osc.detune);
    const g = v.gain(o.level);
    const pan = v.panner(o.pan);
    osc.connect(g).connect(pan).connect(lp);
    return { osc, spec: o };
  });
  const pairs: FmPairNodes[] = [];
  for (const pair of p.fm ?? []) {
    const n = playFmPair(v, hz, pair, t, velocity, lp);
    if (!n) continue;
    if (depth) {
      depth.connect(n.carrier.detune);
      depth.connect(n.modulator.detune);
    }
    pairs.push(n);
  }

  amp.gain.setTargetAtTime(peak, t, p.attackTauSec);
  amp.gain.setTargetAtTime(peak * p.sustain, t + p.attackTauSec * 3, p.decayTauSec);

  return {
    voice: v,
    glide(toNote: number, tg: number): void {
      if (v.finished) return;
      const to = midiToHz(toNote);
      for (const { osc, spec } of oscs) osc.frequency.setTargetAtTime(oscHz(to, spec), tg, p.glideTauSec);
      for (const n of pairs) glideFmPair(n, to, tg, p.glideTauSec);
      lp.frequency.setTargetAtTime(cutoffFor(to), tg, p.glideTauSec);
    },
    release(tr: number): void {
      if (v.finished || tr >= v.releaseTime) return;
      const at = Math.max(tr, t + 0.002);
      amp.gain.cancelScheduledValues(at);
      amp.gain.setTargetAtTime(0, at, p.releaseTauSec);
      v.releaseTime = at;
      v.stopAt(at + tailSec(p.releaseTauSec));
    },
  };
}
