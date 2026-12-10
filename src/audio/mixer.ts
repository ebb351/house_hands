// Mixer state for judging sounds: per-channel mute, solo and a user level
// trim on top of the fixed lane levels (config.mix.levelDb). Pure.

import { MIX_CHANNELS, type MixChannel } from './config';
import { dbToGain } from './mapping';

export interface ChannelStrip {
  mute: boolean;
  solo: boolean;
  /** User trim in dB, added to the fixed lane level. */
  levelDb: number;
}

export type MixerState = Record<MixChannel, ChannelStrip>;

export const MIN_TRIM_DB = -60;
export const MAX_TRIM_DB = 12;

export function defaultMixer(): MixerState {
  const out = {} as MixerState;
  for (const ch of MIX_CHANNELS) out[ch] = { mute: false, solo: false, levelDb: 0 };
  return out;
}

export function anySolo(state: MixerState): boolean {
  return MIX_CHANNELS.some((ch) => state[ch].solo);
}

/** Whether a channel is heard: not muted, and soloed when anything is soloed (mute wins over solo). */
export function isAudible(state: MixerState, ch: MixChannel): boolean {
  const s = state[ch];
  if (s.mute) return false;
  return anySolo(state) ? s.solo : true;
}

/** Linear gain per channel: fixed lane level x user trim, 0 when not audible. */
export function channelGains(state: MixerState, laneDb: Record<MixChannel, number>): Record<MixChannel, number> {
  const out = {} as Record<MixChannel, number>;
  for (const ch of MIX_CHANNELS) {
    const trim = Math.min(MAX_TRIM_DB, Math.max(MIN_TRIM_DB, state[ch].levelDb));
    out[ch] = isAudible(state, ch) ? dbToGain(laneDb[ch] + trim) : 0;
  }
  return out;
}

/** A copy of `state` with one strip changed. */
export function updateStrip(state: MixerState, ch: MixChannel, patch: Partial<ChannelStrip>): MixerState {
  return { ...state, [ch]: { ...state[ch], ...patch } };
}

/** Exclusive solo of `channels` (everything else un-soloed); empty = clear solos. */
export function soloOnly(state: MixerState, channels: readonly MixChannel[]): MixerState {
  const out = {} as MixerState;
  for (const ch of MIX_CHANNELS) out[ch] = { ...state[ch], solo: channels.includes(ch) };
  return out;
}
