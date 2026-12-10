import { describe, expect, it } from 'vitest';
import { DEFAULT_AUDIO_CONFIG as CFG } from './config';
import {
  chordCutoffHz,
  chordEnvelope,
  dbToGain,
  delayTimeSec,
  djFilterParams,
  gainToDb,
  midiToHz,
  saturationCurve,
  sendLevels,
  sidechainAutomation,
  sidechainGainAt,
  softClipCurve,
  velocityGain,
  velocityHz,
} from './mapping';
import { DEEP_STAB } from './patches';

describe('unit conversions', () => {
  it('converts dB and MIDI', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(gainToDb(0.5)).toBeCloseTo(-6.02, 2);
    expect(gainToDb(0)).toBe(-Infinity);
    expect(midiToHz(69)).toBe(440);
    expect(midiToHz(57)).toBeCloseTo(220, 9);
  });
});

describe('chordCutoffHz', () => {
  const c = CFG.chordCutoff;
  it('maps 0..1 exponentially onto minHz..maxHz', () => {
    expect(chordCutoffHz(0, c)).toBeCloseTo(c.minHz, 6);
    expect(chordCutoffHz(1, c)).toBeCloseTo(c.maxHz, 6);
    expect(chordCutoffHz(0.5, c)).toBeCloseTo(Math.sqrt(c.minHz * c.maxHz), 6);
    expect(c.minHz).toBeCloseTo(200, -1);
    expect(c.maxHz).toBeCloseTo(8000, -2);
  });
  it('is monotonic and clamps out-of-range input', () => {
    let prev = 0;
    for (let x = 0; x <= 1; x += 0.05) {
      const hz = chordCutoffHz(x, c);
      expect(hz).toBeGreaterThan(prev);
      prev = hz;
    }
    expect(chordCutoffHz(-1, c)).toBeCloseTo(c.minHz, 6);
    expect(chordCutoffHz(2, c)).toBeCloseTo(c.maxHz, 6);
    expect(chordCutoffHz(NaN, c)).toBeCloseTo(c.minHz, 6);
  });
});

describe('djFilterParams', () => {
  const d = CFG.djFilter;
  it('is fully bypassed inside the dead zone', () => {
    for (const x of [0, d.deadZone * 0.5, -d.deadZone, d.deadZone]) {
      const p = djFilterParams(x, d);
      expect(p.wet).toBe(0);
      expect(p.lpHz).toBe(d.lpOpenHz);
      expect(p.hpHz).toBe(d.hpOpenHz);
    }
  });
  it('crossfades in just outside the dead zone with the cutoffs still open', () => {
    const p = djFilterParams(-(d.deadZone + d.fadeWidth / 2), d);
    expect(p.wet).toBeCloseTo(0.5, 6);
    expect(p.lpHz).toBeGreaterThan(d.lpOpenHz * 0.7);
    expect(djFilterParams(d.deadZone + d.fadeWidth, d).wet).toBe(1);
  });
  it('negative closes a low-pass, positive raises a high-pass', () => {
    const lp = djFilterParams(-1, d);
    expect(lp.lpHz).toBeCloseTo(d.lpClosedHz, 6);
    expect(lp.hpHz).toBe(d.hpOpenHz);
    expect(lp.q).toBeCloseTo(d.qMax, 6);
    const hp = djFilterParams(1, d);
    expect(hp.hpHz).toBeCloseTo(d.hpClosedHz, 6);
    expect(hp.lpHz).toBe(d.lpOpenHz);
    let prevLp = Infinity;
    let prevHp = 0;
    for (let a = d.deadZone + 0.01; a <= 1; a += 0.05) {
      const l = djFilterParams(-a, d).lpHz;
      const h = djFilterParams(a, d).hpHz;
      expect(l).toBeLessThan(prevLp);
      expect(h).toBeGreaterThan(prevHp);
      prevLp = l;
      prevHp = h;
    }
  });
  it('clamps beyond -1..1', () => {
    expect(djFilterParams(-5, d)).toEqual(djFilterParams(-1, d));
    expect(djFilterParams(5, d)).toEqual(djFilterParams(1, d));
  });
});

describe('sendLevels', () => {
  it('is dry at 0, at the configured maximum at 1, monotonic between', () => {
    expect(sendLevels(0, CFG.sends)).toEqual({ chordsReverb: 0, chordsDelay: 0, leadReverb: 0, leadDelay: 0 });
    const full = sendLevels(1, CFG.sends);
    expect(full.chordsReverb).toBeCloseTo(CFG.sends.reverbMax, 9);
    expect(full.chordsDelay).toBeCloseTo(CFG.sends.delayMax, 9);
    expect(full.leadReverb).toBeLessThanOrEqual(full.chordsReverb);
    let prev = -1;
    for (let s = 0; s <= 1; s += 0.1) {
      const v = sendLevels(s, CFG.sends).chordsReverb + sendLevels(s, CFG.sends).chordsDelay;
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
});

describe('delayTimeSec', () => {
  it('follows the tempo', () => {
    expect(delayTimeSec(120, 0.75)).toBeCloseTo(0.375, 9);
    expect(delayTimeSec(122, 0.75)).toBeCloseTo(0.36885, 5);
    expect(delayTimeSec(60, 1)).toBe(1);
    expect(delayTimeSec(130, CFG.delay.beats)).toBeLessThan(delayTimeSec(110, CFG.delay.beats));
  });
});

describe('sidechain', () => {
  const sc = CFG.sidechain;
  const beat = 60 / 122;
  it('schedules a duck then a recovery, only with setTargetAtTime', () => {
    const steps = sidechainAutomation(1, 1, -8, sc);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toEqual({ value: dbToGain(-8), time: 1, tau: sc.attackTauSec });
    expect(steps[1]).toEqual({ value: 1, time: 1 + sc.holdSec, tau: sc.releaseTauSec });
  });
  it('ducks bass and chords by at least 4 dB just after the kick and recovers within a beat', () => {
    for (const target of ['bass', 'chords'] as const) {
      const depth = sc.depthDb[target];
      const at = gainToDb(sidechainGainAt(0.015, 1, depth, sc));
      expect(at).toBeLessThanOrEqual(-4);
      expect(gainToDb(sidechainGainAt(beat * 0.9, 1, depth, sc))).toBeGreaterThan(-0.5);
    }
  });
  it('has the expected shape: 1 before, down quickly, monotonic recovery', () => {
    expect(sidechainGainAt(-0.1, 1, -8, sc)).toBe(1);
    expect(sidechainGainAt(0, 1, -8, sc)).toBeCloseTo(1, 9);
    const floor = dbToGain(-8);
    expect(sidechainGainAt(sc.holdSec, 1, -8, sc)).toBeCloseTo(floor, 2);
    let prev = 0;
    for (let t = sc.holdSec; t < 0.6; t += 0.01) {
      const g = sidechainGainAt(t, 1, -8, sc);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });
  it('scales the depth with kick velocity', () => {
    const soft = sidechainGainAt(sc.holdSec, 0.3, -8, sc);
    const hard = sidechainGainAt(sc.holdSec, 1, -8, sc);
    expect(soft).toBeGreaterThan(hard);
    expect(gainToDb(soft)).toBeCloseTo(-2.4, 1);
  });
});

describe('velocity', () => {
  it('makes soft hits quieter and darker', () => {
    expect(velocityGain(1)).toBe(1);
    expect(velocityGain(0)).toBe(0);
    expect(velocityGain(0.5)).toBeLessThan(0.5);
    expect(velocityHz(8000, 1, 0.5)).toBe(8000);
    expect(velocityHz(8000, 0, 0.5)).toBeCloseTo(8000 / Math.SQRT2, 6);
  });
});

describe('chordEnvelope', () => {
  it('is the stab at 0 and the pad at 1, with longer attack and release towards the pad', () => {
    expect(chordEnvelope(0, DEEP_STAB)).toEqual(DEEP_STAB.stab);
    const pad = chordEnvelope(1, DEEP_STAB);
    for (const k of Object.keys(DEEP_STAB.pad) as (keyof typeof pad)[]) expect(pad[k]).toBeCloseTo(DEEP_STAB.pad[k], 9);
    let prev = chordEnvelope(0, DEEP_STAB);
    for (let s = 0.1; s <= 1; s += 0.1) {
      const e = chordEnvelope(s, DEEP_STAB);
      expect(e.attackTauSec).toBeGreaterThan(prev.attackTauSec);
      expect(e.releaseTauSec).toBeGreaterThan(prev.releaseTauSec);
      expect(e.filterEnvCents).toBeLessThan(prev.filterEnvCents);
      prev = e;
    }
  });
});

describe('shaper curves', () => {
  it('saturation is odd, bounded by 1 and maps 1 to 1', () => {
    const c = saturationCurve(2, 1001);
    expect(c[0]).toBeCloseTo(-1, 6);
    expect(c[1000]).toBeCloseTo(1, 6);
    expect(c[500]).toBeCloseTo(0, 6);
    for (let i = 0; i < 1001; i++) expect(Math.abs((c[i] as number) + (c[1000 - i] as number))).toBeLessThan(1e-6);
    // drive <= 1 is a straight line
    const lin = saturationCurve(1, 11);
    expect(Array.from(lin).map((x) => Math.round(x * 10) / 10)).toEqual([-1, -0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
  it('soft clip is the identity below the knee, monotonic, never above the ceiling', () => {
    const knee = 0.6;
    const ceiling = 0.88;
    const range = 4;
    const n = 4001;
    const c = softClipCurve(knee, ceiling, range, n);
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * range;
      const y = c[i] as number;
      expect(Math.abs(y)).toBeLessThanOrEqual(ceiling);
      if (Math.abs(x) <= knee) expect(y).toBeCloseTo(x, 6);
      if (i > 0) expect(y).toBeGreaterThanOrEqual(c[i - 1] as number);
    }
    expect(c[n - 1]).toBeGreaterThan(ceiling - 0.01);
  });
});
