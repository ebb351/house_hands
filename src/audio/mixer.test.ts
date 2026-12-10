import { describe, expect, it } from 'vitest';
import { MIX_CHANNELS, channelOfLayer } from './config';
import { dbToGain } from './mapping';
import { anySolo, channelGains, defaultMixer, isAudible, soloOnly, updateStrip } from './mixer';

const LANES = { kick: -3, clap: -9, hats: -15, perc: -13, shaker: -19, bass: -6, chords: -13, lead: -15 };

describe('mixer', () => {
  it('passes every channel at its lane level by default', () => {
    const g = channelGains(defaultMixer(), LANES);
    for (const ch of MIX_CHANNELS) expect(g[ch]).toBeCloseTo(dbToGain(LANES[ch]), 9);
  });

  it('mute silences a channel', () => {
    const m = updateStrip(defaultMixer(), 'bass', { mute: true });
    const g = channelGains(m, LANES);
    expect(g.bass).toBe(0);
    expect(g.kick).toBeGreaterThan(0);
  });

  it('solo silences every channel that is not soloed', () => {
    let m = updateStrip(defaultMixer(), 'chords', { solo: true });
    m = updateStrip(m, 'lead', { solo: true });
    expect(anySolo(m)).toBe(true);
    const g = channelGains(m, LANES);
    for (const ch of MIX_CHANNELS) expect(g[ch] > 0).toBe(ch === 'chords' || ch === 'lead');
  });

  it('mute wins over solo', () => {
    const m = updateStrip(updateStrip(defaultMixer(), 'kick', { solo: true }), 'kick', { mute: true });
    expect(isAudible(m, 'kick')).toBe(false);
    expect(isAudible(m, 'bass')).toBe(false);
  });

  it('adds the user trim (clamped) to the lane level', () => {
    const g = channelGains(updateStrip(defaultMixer(), 'hats', { levelDb: 6 }), LANES);
    expect(g.hats).toBeCloseTo(dbToGain(LANES.hats + 6), 9);
    const lo = channelGains(updateStrip(defaultMixer(), 'hats', { levelDb: -500 }), LANES);
    expect(lo.hats).toBeCloseTo(dbToGain(LANES.hats - 60), 12);
  });

  it('soloOnly replaces the solo set and does not mutate', () => {
    const base = updateStrip(defaultMixer(), 'kick', { solo: true });
    const m = soloOnly(base, ['bass']);
    expect(m.kick.solo).toBe(false);
    expect(m.bass.solo).toBe(true);
    expect(base.kick.solo).toBe(true);
    expect(anySolo(soloOnly(m, []))).toBe(false);
  });

  it('maps both hat layers to one channel', () => {
    expect(channelOfLayer('hatClosed')).toBe('hats');
    expect(channelOfLayer('hatOpen')).toBe('hats');
    expect(channelOfLayer('bass')).toBe('bass');
  });
});
