// Drum voices: kick, clap, hats, perc, shaker. Pure synthesis (oscillators
// and seeded noise), one Voice per hit.

import type { DrumHit } from '../../music/types';
import { velocityGain, velocityHz } from '../mapping';
import type { ClapPatch, HatPatch, KickPatch, PercPatch, ShakerPatch } from '../patches';
import { tailSec, Voice, type VoiceHost } from './voice';

/** What drum voices need from the graph. */
export interface DrumEnv {
  host: VoiceHost;
  /** Shared seeded white noise (mono). */
  noise: AudioBuffer;
  /** Seeded 0..1 random numbers (noise offsets, tiny timing spread). */
  random: () => number;
}

/** Peak setTarget used for "instant" attacks: ~1 ms to full, no click. */
const SNAP = 0.0004;

function noiseOffset(env: DrumEnv): number {
  return env.random() * Math.max(0, env.noise.duration - 0.5);
}

export function playKick(env: DrumEnv, dest: AudioNode, p: KickPatch, hit: DrumHit, t: number): Voice {
  const v = new Voice(env.host, dest, t);
  const vel = velocityGain(hit.velocity, 1.2) * p.level;
  const end = t + p.holdSec + tailSec(p.decayTauSec);

  const amp = v.gain(0);
  amp.connect(v.out);
  const body = v.osc('sine', p.pitchStartHz);
  body.frequency.setValueAtTime(p.pitchStartHz, t);
  body.frequency.setTargetAtTime(p.pitchEndHz, t, p.pitchTauSec);
  body.connect(amp);
  amp.gain.setTargetAtTime(vel, t, SNAP);
  amp.gain.setTargetAtTime(0, t + p.holdSec, p.decayTauSec);

  // Knock: an octave above the body, gone in a few tens of ms.
  const knock = v.osc('sine', p.pitchStartHz * 2);
  knock.frequency.setValueAtTime(p.pitchStartHz * 2, t);
  knock.frequency.setTargetAtTime(p.pitchEndHz * 2, t, p.pitchTauSec);
  const kg = v.gain(0);
  knock.connect(kg).connect(v.out);
  kg.gain.setTargetAtTime(vel * p.knockLevel, t, SNAP);
  kg.gain.setTargetAtTime(0, t + 0.002, p.knockTauSec);

  // Click: a very short band-passed noise tick.
  const click = v.buffer(env.noise, noiseOffset(env));
  const bp = v.filter('bandpass', p.clickHz, 0.9);
  const cg = v.gain(0);
  click.connect(bp).connect(cg).connect(v.out);
  cg.gain.setTargetAtTime(vel * p.clickLevel * 3, t, 0.0001);
  cg.gain.setTargetAtTime(0, t + 0.0004, p.clickTauSec);

  v.stopAt(end);
  return v;
}

export function playClap(env: DrumEnv, dest: AudioNode, p: ClapPatch, hit: DrumHit, t: number): Voice {
  const v = new Voice(env.host, dest, t);
  const vel = velocityGain(hit.velocity) * p.level;
  const src = v.buffer(env.noise, noiseOffset(env));
  const hp = v.filter('highpass', p.lowCutHz, 0.7);
  const bp = v.filter('bandpass', velocityHz(p.bandHz, hit.velocity, p.velocityBrightness), p.bandQ);
  const amp = v.gain(0);
  src.connect(hp).connect(bp);
  if (p.highCutHz !== undefined) bp.connect(v.filter('lowpass', p.highCutHz, 0.7)).connect(amp);
  else bp.connect(amp);
  amp.connect(v.out);
  // The band-pass removes most of the noise power; make up for it.
  const g = vel * 2.6;
  let bt = t;
  for (let i = 0; i < p.bursts; i++) {
    const level = g * p.burstLevel * (0.8 + (0.2 * (i + 1)) / p.bursts);
    amp.gain.setTargetAtTime(level, bt, SNAP * 0.6);
    amp.gain.setTargetAtTime(0, bt + 0.0012, p.burstTauSec);
    bt += p.spacingSec * (0.85 + 0.3 * env.random());
  }
  amp.gain.setTargetAtTime(g * p.tailLevel, bt, SNAP * 0.6);
  amp.gain.setTargetAtTime(0, bt + 0.0015, p.tailTauSec);
  v.stopAt(bt + tailSec(p.tailTauSec));
  return v;
}

/** The free-running metallic oscillator bank shared by every hat hit (one per patch). */
export interface HatBank {
  patchId: string;
  out: AudioNode;
  stop(): void;
}

export function createHatBank(ctx: BaseAudioContext, p: HatPatch, start: number): HatBank {
  const sum = ctx.createGain();
  sum.gain.value = p.metalLevel / Math.max(1, p.metalHz.length);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 5500;
  hp.Q.value = 0.7;
  sum.connect(hp);
  const oscs = p.metalHz.map((hz) => {
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = hz;
    o.connect(sum);
    o.start(start);
    return o;
  });
  return {
    patchId: p.id,
    out: hp,
    stop() {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // already stopped
        }
        o.disconnect();
      }
      sum.disconnect();
      hp.disconnect();
    },
  };
}

/**
 * A hat hit. Open hats (hit.layer 'hatOpen') ring until their gate
 * (gateSec, from the hit's duration) and are cut by a choking closed hat.
 */
export function playHat(env: DrumEnv, dest: AudioNode, p: HatPatch, bank: HatBank, hit: DrumHit, t: number, gateSec: number): Voice {
  const v = new Voice(env.host, dest, t);
  const open = hit.layer === 'hatOpen';
  const vel = velocityGain(hit.velocity, 1.4) * p.level * (open ? p.openLevel : 1);
  const noise = v.buffer(env.noise, noiseOffset(env));
  const ng = v.gain(p.noiseLevel);
  const amp = v.gain(0);
  noise.connect(ng).connect(amp);
  bank.out.connect(amp);
  v.onCleanup(() => bank.out.disconnect(amp));
  const hp = v.filter('highpass', velocityHz(p.lowCutHz, hit.velocity, p.velocityBrightness), 0.9);
  amp.connect(hp);
  if (p.highCutHz !== undefined) hp.connect(v.filter('lowpass', p.highCutHz, 0.7)).connect(v.out);
  else hp.connect(v.out);

  amp.gain.setTargetAtTime(vel, t, SNAP * 0.5);
  if (open) {
    const gateEnd = t + Math.max(0.03, gateSec);
    amp.gain.setTargetAtTime(0, t + 0.003, p.openTauSec);
    amp.gain.setTargetAtTime(0, gateEnd, p.releaseTauSec);
    v.stopAt(Math.min(t + 0.003 + tailSec(p.openTauSec), gateEnd + tailSec(p.releaseTauSec)));
  } else {
    const tau = p.closedTauSec + p.closedVelocityTauSec * hit.velocity;
    amp.gain.setTargetAtTime(0, t + 0.0015, tau);
    v.stopAt(t + 0.0015 + tailSec(tau));
  }
  return v;
}

export function playPerc(env: DrumEnv, dest: AudioNode, p: PercPatch, hit: DrumHit, t: number): Voice {
  const s = p.sounds[Math.max(0, Math.min(2, hit.sound))] ?? p.sounds[0];
  const v = new Voice(env.host, dest, t);
  const vel = velocityGain(hit.velocity) * s.level;
  const pan = v.panner(s.pan);
  pan.connect(v.out);
  let longest = 0;
  s.partials.forEach((partial, i) => {
    const o = v.osc('sine', partial.hz);
    if (i === 0 && s.sweepRatio !== 1) {
      o.frequency.setValueAtTime(partial.hz * s.sweepRatio, t);
      o.frequency.setTargetAtTime(partial.hz, t, s.sweepTauSec);
    }
    const g = v.gain(0);
    o.connect(g).connect(pan);
    g.gain.setTargetAtTime(vel * partial.level, t, SNAP);
    g.gain.setTargetAtTime(0, t + 0.001, partial.tauSec);
    longest = Math.max(longest, partial.tauSec);
  });
  if (s.noiseLevel > 0) {
    const n = v.buffer(env.noise, noiseOffset(env));
    const bp = v.filter('bandpass', s.noiseHz, 1.2);
    const g = v.gain(0);
    n.connect(bp).connect(g).connect(pan);
    // The slap grows faster than the tone with velocity: harder hits are brighter.
    g.gain.setTargetAtTime(vel * velocityGain(hit.velocity, 0.8) * s.noiseLevel * 2.5, t, 0.0002);
    g.gain.setTargetAtTime(0, t + 0.0008, s.noiseTauSec);
    longest = Math.max(longest, s.noiseTauSec);
  }
  v.stopAt(t + 0.001 + tailSec(longest));
  return v;
}

export function playShaker(env: DrumEnv, dest: AudioNode, p: ShakerPatch, hit: DrumHit, t: number): Voice {
  const v = new Voice(env.host, dest, t);
  const vel = velocityGain(hit.velocity, 1.5) * p.level;
  const src = v.buffer(env.noise, noiseOffset(env));
  const bp = v.filter('bandpass', velocityHz(p.bandHz, hit.velocity, p.velocityBrightness), p.bandQ);
  const hp = v.filter('highpass', p.lowCutHz, 0.7);
  const amp = v.gain(0);
  src.connect(bp).connect(hp);
  if (p.highCutHz !== undefined) hp.connect(v.filter('lowpass', p.highCutHz, 0.7)).connect(amp);
  else hp.connect(amp);
  amp.connect(v.out);
  const peakAt = t + p.attackTauSec * 2.5;
  amp.gain.setTargetAtTime(vel * 2.2, t, p.attackTauSec);
  amp.gain.setTargetAtTime(0, peakAt, p.decayTauSec);
  v.stopAt(peakAt + tailSec(p.decayTauSec));
  return v;
}
