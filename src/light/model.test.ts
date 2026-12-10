import { describe, expect, it } from 'vitest';
import { DEFAULT_AUDIO_CONFIG } from '../audio/config';
import type { ScheduledEventRecord } from '../audio/engine';
import { sidechainGainAt } from '../audio/mapping';
import { defaultMixer, updateStrip } from '../audio/mixer';
import { defaultControls, type MusicControls } from '../music/controls';
import { DEFAULT_MUSIC_CONFIG } from '../music/config';
import { FILLS } from '../music/patterns';
import { Sequencer } from '../music/sequencer';
import type { DrumLayer, SequencerStatus } from '../music/types';
import { fifthsPosition, positionHue } from './colour';
import { DEFAULT_LIGHT_CONFIG as CFG } from './config';
import { hitEnv, noteEnv } from './envelope';
import { chasePoint, frameCoverage, glowTop, leadY, LightModel, rimPoint, type Glow, type LightFrame, type LightInput, type LightSource } from './model';
import { lightRig } from './testing/rig';

// ---------------------------------------------------------------------------
// Builders

function statusFor(c: Partial<MusicControls>): SequencerStatus {
  return new Sequencer().advance(0, { ...defaultControls(), ...c }).status;
}

const CHORD = statusFor({ pose: 1 }); // F minor home chord (key F, dark)
const REST = statusFor({ pose: 0 });

function drum(at: number, layer: DrumLayer, velocity = 1, extra: { sound?: number; step?: number; fill?: boolean; dur?: number } = {}): ScheduledEventRecord {
  return {
    at,
    event: { kind: 'drum', layer, step: extra.step ?? 0, time: 0, velocity, duration: 0.25, sound: extra.sound ?? 0, choke: false, fill: extra.fill ?? false },
    durationSec: extra.dur ?? 0.1,
  };
}

function stab(at: number, dur: number, note = 65, velocity = 1, layer: 'chords' | 'bass' = 'chords'): ScheduledEventRecord {
  return { at, event: { kind: 'note', layer, step: 0, time: 0, note, velocity, duration: 1 }, durationSec: dur };
}

function on(at: number, voice: number, note: number, layer: 'chords' | 'lead' = 'chords', glideFrom: number | null = null): ScheduledEventRecord {
  return { at, event: { kind: 'noteOn', layer, step: 0, time: 0, voice, note, velocity: 1, legato: glideFrom !== null, glideFrom } };
}

function off(at: number, voice: number, note: number, layer: 'chords' | 'lead' = 'chords', legato = false): ScheduledEventRecord {
  return { at, event: { kind: 'noteOff', layer, step: 0, time: 0, voice, note, legato } };
}

function input(time: number | null, over: Partial<LightInput> = {}): LightInput {
  return {
    time,
    wallSec: time ?? 0,
    position: time === null ? null : time * 8,
    status: CHORD,
    controls: { ...defaultControls(), chordCutoff: 1, send: 0 },
    mix: defaultMixer(),
    strength: 1,
    aspect: 16 / 9,
    ...over,
  };
}

function model(records: ScheduledEventRecord[] = []): LightModel {
  const m = new LightModel();
  for (const r of records) m.push(r);
  return m;
}

const bySource = (f: LightFrame, s: LightSource): Glow[] => f.glows.filter((g) => g.source === s);
const alphaOf = (f: LightFrame, s: LightSource): number => Math.max(0, ...bySource(f, s).map((g) => g.alpha));

// ---------------------------------------------------------------------------

describe('envelopes from events', () => {
  it('a hit: nothing before, peak right after, exponential decay after', () => {
    const m = model([drum(1, 'kick', 0.8)]);
    expect(m.update(input(0.999)).levels.kick).toBe(0);
    expect(bySource(m.frame, 'kick')).toHaveLength(0);
    expect(m.update(input(1 + CFG.kick.attackSec)).levels.kick).toBeCloseTo(0.8, 5);
    const later = m.update(input(1 + CFG.kick.attackSec + CFG.kick.decaySec)).levels.kick;
    expect(later).toBeCloseTo(0.8 / Math.E, 3);
    expect(m.update(input(3)).levels.kick).toBeLessThan(0.001);
  });

  it('an event is not shown before its audio time, even when pushed early', () => {
    const m = model([drum(2, 'clap')]);
    m.update(input(1.5));
    expect(m.events.pendingCount).toBe(1);
    expect(bySource(m.frame, 'clap')).toHaveLength(0);
    m.update(input(2.001));
    expect(bySource(m.frame, 'clap').length).toBeGreaterThan(0);
  });

  it('a chord stab holds for its duration, then releases', () => {
    const p = { attackSec: 0.002, decaySec: 0.16, sustain: 0.38, releaseSec: 0.14 };
    expect(noteEnv(0.99, 1, 1.3, p)).toBe(0);
    const held = noteEnv(1.29, 1, 1.3, p);
    expect(held).toBeGreaterThan(0.38);
    expect(noteEnv(1.3 + 0.14, 1, 1.3, p)).toBeCloseTo(noteEnv(1.3, 1, 1.3, p) / Math.E, 4);

    const m = model([stab(1, 0.3)]);
    const controls = { ...defaultControls(), stabPad: 0, chordCutoff: 1, send: 0 };
    m.update(input(0.9, { controls }));
    const during = m.update(input(1.25, { controls })).levels.chords;
    const after = m.update(input(1.7, { controls })).levels.chords;
    const muchLater = m.update(input(3, { controls })).levels.chords;
    expect(during).toBeGreaterThan(after);
    expect(after).toBeGreaterThan(muchLater);
    // Long after the stab only the steady chord colour (the floor) is left.
    expect(muchLater).toBeCloseTo(CFG.chord.floor, 2);
  });

  it('a pad sustains until its noteOff, then releases', () => {
    const controls = { ...defaultControls(), stabPad: 1, chordCutoff: 1, send: 0 };
    const m = model([on(1, 7, 65), off(3, 7, 65)]);
    m.update(input(0.5, { controls }));
    const early = m.update(input(1.8, { controls })).levels.chords;
    const late = m.update(input(2.99, { controls })).levels.chords;
    expect(late).toBeGreaterThan(0.85);
    expect(Math.abs(late - early)).toBeLessThan(0.08);
    const released = m.update(input(4.5, { controls })).levels.chords;
    expect(released).toBeLessThan(late - 0.3);
  });

  it('send lengthens the afterglow', () => {
    const lvl = (send: number): number => {
      const m = model([stab(1, 0.2)]);
      const controls = { ...defaultControls(), stabPad: 0, send, chordCutoff: 1 };
      m.update(input(0.5, { controls }));
      return m.update(input(1.8, { controls })).levels.chords;
    };
    expect(lvl(1)).toBeGreaterThan(lvl(0) + 0.05);
  });
});

describe('kick ducking', () => {
  it('ducks the chord light with the audio sidechain shape', () => {
    const controls = { ...defaultControls(), stabPad: 1, chordCutoff: 1 };
    const m = model([on(0.5, 1, 65), drum(1, 'kick', 1)]);
    const sc = DEFAULT_AUDIO_CONFIG.sidechain;
    for (const dt of [0, 0.01, 0.035, 0.06, 0.1, 0.2, 0.4]) {
      const f = m.update(input(1 + dt, { controls }));
      const expected = 1 - CFG.duck.chords * (1 - sidechainGainAt(dt, 1, sc.depthDb.chords, sc));
      expect(f.duck).toBeCloseTo(expected, 6);
    }
    expect(m.update(input(1.8, { controls })).duck).toBeGreaterThan(0.995);
    // Deepest around the end of the hold.
    const m2 = model([on(0.5, 1, 65), drum(1, 'kick', 1)]);
    const dips = [0.002, 0.035, 0.3].map((dt) => m2.update(input(1 + dt, { controls })).duck);
    expect(dips[1]).toBeLessThan(dips[0] as number);
    expect(dips[2]).toBeGreaterThan(dips[1] as number);
  });

  it('ducks the bass and lead light too, and a muted kick still ducks (the audio does)', () => {
    const mix = updateStrip(defaultMixer(), 'kick', { mute: true });
    const base = model([stab(0.9, 0.5, 41, 1, 'bass'), on(0.9, 3, 79, 'lead')]);
    const ducked = model([stab(0.9, 0.5, 41, 1, 'bass'), on(0.9, 3, 79, 'lead'), drum(1, 'kick')]);
    const a = base.update(input(1.03, { mix }));
    const b = ducked.update(input(1.03, { mix }));
    expect(b.levels.bass).toBeLessThan(a.levels.bass * 0.75);
    expect(b.levels.lead).toBeLessThan(a.levels.lead * 0.9);
    expect(bySource(b, 'kick')).toHaveLength(0);
  });
});

describe('mixer and rest', () => {
  const busy = (): ScheduledEventRecord[] => [
    drum(1, 'kick'),
    drum(1, 'clap'),
    drum(1, 'hatOpen', 1, { dur: 0.2 }),
    drum(1, 'perc'),
    drum(1, 'shaker'),
    stab(1, 0.4, 41, 1, 'bass'),
    stab(1, 0.4, 65),
    on(1, 9, 79, 'lead'),
  ];

  it('a muted layer gives no light', () => {
    const mix = updateStrip(updateStrip(defaultMixer(), 'chords', { mute: true }), 'hats', { mute: true });
    const f = model(busy()).update(input(1.02, { mix }));
    expect(bySource(f, 'chord')).toHaveLength(0);
    expect(bySource(f, 'patch')).toHaveLength(0);
    expect(bySource(f, 'hats')).toHaveLength(0);
    expect(bySource(f, 'kick').length).toBeGreaterThan(0);
    expect(bySource(f, 'lead').length).toBeGreaterThan(0);
  });

  it("a layer silenced by another layer's solo gives no light", () => {
    const mix = updateStrip(defaultMixer(), 'kick', { solo: true });
    const f = model(busy()).update(input(1.02, { mix }));
    expect(new Set(f.glows.map((g) => g.source))).toEqual(new Set(['kick']));
    expect(f.grain.alpha).toBe(0);
  });

  it('rest (no chord) gives no chord light', () => {
    const m = model([drum(1, 'kick')]);
    for (let t = 0.5; t < 2; t += 0.05) m.update(input(t, { status: REST }));
    const f = m.update(input(2, { status: REST }));
    expect(bySource(f, 'chord')).toHaveLength(0);
    expect(bySource(f, 'patch')).toHaveLength(0);
    expect(f.chordColour).toBeNull();
  });

  it('a sounding chord lights both sides and the top in its root colour, other notes as patches', () => {
    const m = model();
    const f = m.update(input(1));
    const chord = bySource(f, 'chord');
    expect(chord).toHaveLength(3);
    const spots = chord.filter((g) => g.kind === 'spot') as Extract<Glow, { kind: 'spot' }>[];
    expect(spots.map((g) => g.x).sort()).toEqual([0, 1]);
    expect(chord.some((g) => g.kind === 'band' && g.side === 'top')).toBe(true);
    const root = CHORD.chord!;
    expect(chord[0]!.colour.h).toBeCloseTo(positionHue(fifthsPosition(root.root, CHORD.key)), 6);
    const patches = bySource(f, 'patch');
    expect(patches).toHaveLength(root.pcs.length - 1);
    // Root strongest, then decreasing weights.
    for (let i = 1; i < patches.length; i++) expect(patches[i]!.alpha).toBeLessThanOrEqual(patches[i - 1]!.alpha);
    expect(patches[0]!.colour.h).toBeCloseTo(positionHue(fifthsPosition(root.pcs[1]!, CHORD.key)), 6);
    expect(f.chordColour).not.toBeNull();
  });

  it('cutoff brightens and deepens the chord glow; voicing height moves it up', () => {
    const at = (c: Partial<MusicControls>, status = CHORD): Extract<Glow, { kind: 'spot' }> =>
      bySource(model().update(input(1, { status, controls: { ...defaultControls(), ...c } })), 'chord')[0] as Extract<Glow, { kind: 'spot' }>;
    const dark = at({ chordCutoff: 0 });
    const bright = at({ chordCutoff: 1 });
    expect(bright.alpha).toBeGreaterThan(dark.alpha);
    expect(bright.rx).toBeGreaterThan(dark.rx);
    const low = at({}, { ...CHORD, voicing: [52, 55, 58] });
    const high = at({}, { ...CHORD, voicing: [74, 77, 80] });
    expect(high.y).toBeLessThan(low.y);
    expect(high.colour.l).toBeGreaterThan(low.colour.l);
  });

  it('the colour changes with the chord on the bar line (short crossfade)', () => {
    const m = model();
    const a = m.update(input(1)).chordColour!;
    const away = statusFor({ pose: 3 });
    const start = m.update(input(1.01, { status: away })).chordColour!;
    expect(start.h).toBeCloseTo(a.h, 6);
    const mid = m.update(input(1.01 + CFG.chord.crossfadeSec / 2, { status: away })).chordColour!;
    const b = m.update(input(1.01 + CFG.chord.crossfadeSec * 2, { status: away })).chordColour!;
    expect(b.h).toBeCloseTo(positionHue(fifthsPosition(away.chord!.root, away.key)), 6);
    expect(b.h).not.toBeCloseTo(a.h, 1);
    expect(mid.h).toBeGreaterThan(Math.min(a.h, b.h));
    expect(mid.h).toBeLessThan(Math.max(a.h, b.h));
  });
});

describe('bass and riff (lead)', () => {
  it("bass: a deep shade of the bass note's own fifths colour on the bottom edge", () => {
    const f = model([stab(1, 0.4, 36 + 8, 1, 'bass')]).update(input(1.05)); // A♭ in F
    const g = bySource(f, 'bass')[0]!;
    expect(g.kind).toBe('band');
    expect(g.kind === 'band' && g.side).toBe('bottom');
    expect(g.colour.l).toBe(CFG.bass.lightness);
    expect(g.colour.h).toBeCloseTo(positionHue(fifthsPosition(8, 5)), 6);
  });

  it('riff: a light tint of its note colour on the right edge, height from pitch over the riff register', () => {
    const r = DEFAULT_MUSIC_CONFIG.riff;
    const lo = r.floorLow;
    const hi = r.floorHigh + 12;
    expect(leadY(lo)).toBeCloseTo(CFG.lead.yLow, 6);
    expect(leadY(hi)).toBeCloseTo(CFG.lead.yHigh, 6);
    expect(leadY(lo - 5)).toBeCloseTo(CFG.lead.yLow, 6);
    expect(leadY(hi + 5)).toBeCloseTo(CFG.lead.yHigh, 6);
    for (let n = lo + 1; n <= hi; n++) expect(leadY(n)).toBeLessThan(leadY(n - 1));

    const f = model([on(1, 4, hi, 'lead')]).update(input(1.1));
    const g = bySource(f, 'lead')[0] as Extract<Glow, { kind: 'spot' }>;
    expect(g.x).toBe(1);
    expect(g.y).toBeCloseTo(CFG.lead.yHigh, 6);
    expect(g.colour.l).toBe(CFG.lead.lightness);
    expect(g.colour.h).toBeCloseTo(positionHue(fifthsPosition(hi, 5)), 6);
  });

  it('riff follows a legato glide without a new attack, and goes dark after its noteOff', () => {
    const a = 68;
    const b = 84;
    const m = model([on(1, 1, a, 'lead'), off(2, 1, a, 'lead', true), on(2, 2, b, 'lead', a), off(3, 2, b, 'lead')]);
    const y = (t: number): number => (bySource(m.update(input(t)), 'lead')[0] as Extract<Glow, { kind: 'spot' }>).y;
    const y0 = y(1.9);
    const y1 = y(2.02);
    const y2 = y(2.6);
    expect(y0).toBeCloseTo(leadY(a), 6);
    expect(y1).toBeLessThan(y0);
    expect(y1).toBeGreaterThan(y2);
    expect(y2).toBeCloseTo(leadY(b), 3);
    expect(m.update(input(2.02)).levels.lead).toBeGreaterThan(0.9);
    expect(m.update(input(4)).levels.lead).toBeLessThan(0.01);
  });
});

describe('fill chase', () => {
  it('progress is monotonic and ends exactly at the bar line; the heads meet at the top centre', () => {
    const m = model();
    const start = 2 * 16 + 6;
    const fillStatus = { ...CHORD, step: start, stepInBar: 6, bar: 2, fillActive: true };
    let prev = -1;
    let last: LightFrame | null = null;
    for (let pos = start; pos < 48; pos += 0.25) {
      const f = m.update(input(pos / 8, { position: pos, status: pos < 48 ? { ...fillStatus, step: Math.floor(pos) } : CHORD }));
      expect(f.fill).not.toBeNull();
      expect(f.fill!.progress).toBeGreaterThanOrEqual(prev);
      expect(f.fill!.progress).toBeLessThan(1);
      prev = f.fill!.progress;
      last = f;
    }
    expect(bySource(last!, 'fill').length).toBeGreaterThan(0);
    const atBar = m.update(input(48 / 8, { position: 48, status: { ...CHORD, step: 48 } }));
    expect(atBar.fill!.progress).toBe(1);
    const heads = bySource(atBar, 'fill').filter((g) => g.alpha >= Math.max(...bySource(atBar, 'fill').map((x) => x.alpha)) - 1e-9);
    for (const h of heads) {
      expect(h.kind === 'spot' && h.x).toBeCloseTo(0.5, 6);
      expect(h.kind === 'spot' && h.y).toBe(0);
    }
    // Then it fades out and goes.
    const fading = m.update(input(49 / 8, { position: 49, status: { ...CHORD, step: 49 } }));
    expect(Math.max(...bySource(fading, 'fill').map((g) => g.alpha))).toBeLessThan(Math.max(...bySource(atBar, 'fill').map((g) => g.alpha)));
    const gone = m.update(input(56 / 8, { position: 56, status: { ...CHORD, step: 56 } }));
    expect(gone.fill).toBeNull();
  });

  it('every fill gets the same chase into the bar line (real sequencer)', () => {
    FILLS.forEach((f, i) => {
      const r = lightRig({ layers: { bass: true, hats: true, clap: true, perc: true, shaker: true }, intensity: 1, pose: 1 });
      const dt = 1 / 240;
      let maxProgress = 0;
      let chaseFrames = 0;
      let fillGlows = 0;
      for (let k = 0; k < 240 * 5; k++) {
        if (k === 240) r.triggerFill(i);
        const fr = r.step(dt);
        expect(frameCoverage(fr, 16 / 9)).toBeLessThanOrEqual(CFG.flash.maxCoverage);
        if (fr.fill) {
          chaseFrames++;
          maxProgress = Math.max(maxProgress, fr.fill.progress);
        }
        fillGlows += bySource(fr, 'fill').length;
      }
      expect(chaseFrames, f.name).toBeGreaterThan(0);
      expect(maxProgress, f.name).toBe(1);
      expect(fillGlows, f.name).toBeGreaterThan(0);
    });
  });

  it('a fill starting less than 4 steps before a bar line runs through the next bar (as the sequencer does)', () => {
    const m = model();
    const f = m.update(input(30 / 8, { position: 30, status: { ...CHORD, step: 30, fillActive: true } }));
    expect(f.fill!.progress).toBe(0);
    const half = m.update(input(39 / 8, { position: 39, status: { ...CHORD, step: 39, fillActive: true } }));
    expect(half.fill!.progress).toBeCloseTo(9 / 18, 6);
  });

  it('chase geometry: along the bottom, up the side, across the top', () => {
    const aspect = 16 / 9;
    expect(chasePoint(0, -1, aspect)).toEqual({ x: 0.5, y: 1 });
    expect(chasePoint(aspect / 2, -1, aspect)).toEqual({ x: 0, y: 1 });
    expect(chasePoint(aspect / 2 + 1, 1, aspect)).toEqual({ x: 1, y: 0 });
    expect(chasePoint(aspect + 1, 1, aspect).x).toBeCloseTo(0.5, 9);
    expect(rimPoint(0, aspect)).toEqual({ x: 0, y: 0.85 });
    expect(rimPoint(0.5, aspect).y).toBe(0);
  });
});

describe('strength and stop', () => {
  it('strength scales the pulse depth; 0 leaves only the steady harmony colour', () => {
    const recs = (): ScheduledEventRecord[] => [drum(1, 'kick'), drum(1, 'clap'), stab(1, 0.3, 65)];
    const full = model(recs()).update(input(1.01, { strength: 1 }));
    const half = model(recs()).update(input(1.01, { strength: 0.5 }));
    const none = model(recs()).update(input(1.01, { strength: 0 }));
    expect(alphaOf(half, 'kick')).toBeCloseTo(alphaOf(full, 'kick') / 2, 6);
    expect(alphaOf(half, 'clap')).toBeCloseTo(alphaOf(full, 'clap') / 2, 6);
    expect(bySource(none, 'kick')).toHaveLength(0);
    expect(bySource(none, 'clap')).toHaveLength(0);
    expect(none.duck).toBe(1);
    expect(alphaOf(none, 'chord')).toBeCloseTo(CFG.chord.alpha * CFG.chord.floor, 6);
  });

  it('transport stopped: the light fades to nothing', () => {
    const m = model([drum(1, 'kick'), on(1, 1, 65)]);
    m.update(input(1.01, { wallSec: 10 }));
    const a = m.update(input(null, { wallSec: 10.05, status: null }));
    const b = m.update(input(null, { wallSec: 10.3, status: null }));
    const c = m.update(input(null, { wallSec: 12, status: null }));
    expect(a.glows.length).toBeGreaterThan(0);
    expect(alphaOf(b, 'chord')).toBeLessThan(alphaOf(a, 'chord'));
    expect(c.glows).toHaveLength(0);
    expect(m.events.pendingCount).toBe(0);
  });
});

describe('flash safety (real sequencer, maximum settings)', () => {
  const W = CFG.flash.riseWindowSec;
  const sources: Record<keyof typeof CFG.flash.maxRise, LightSource[]> = {
    harmony: ['chord', 'patch'],
    bass: ['bass'],
    hats: ['hats'],
    perc: ['perc'],
    lead: ['lead'],
    fill: ['fill'],
  };

  for (const stabPad of [0, 0.5, 1]) {
    it(`caps hold with every layer on at full intensity (stab/pad ${stabPad})`, () => {
      const r = lightRig({ layers: { bass: true, hats: true, clap: true, perc: true, shaker: true }, intensity: 1, pose: 15, colour: 3, stabPad, chordCutoff: 1, send: 0, leadOn: true });
      const dt = 1 / 240;
      const aspect = 16 / 9;
      const series: Record<string, number[]> = {};
      let kickTimes = 0;
      for (let i = 0; i < 240 * 10; i++) {
        if (i === 240 * 5) r.triggerFill();
        if (i % 120 === 0) r.setControls({ riffDensity: (i / 120) % 3 === 0 ? 0.1 : (i / 120) % 3 === 1 ? 0.9 : 0.5, pose: i % 480 === 0 ? 15 : 7 });
        const f = r.step(dt);
        const total = frameCoverage(f, aspect);
        expect(total).toBeLessThanOrEqual(CFG.flash.maxCoverage);
        expect(frameCoverage(f, aspect, ['kick'])).toBeLessThanOrEqual(CFG.flash.kickMax);
        expect(frameCoverage(f, aspect, ['clap'])).toBeLessThanOrEqual(CFG.flash.clapMax);
        for (const g of f.glows) {
          if (g.source === 'kick') {
            kickTimes++;
            expect(glowTop(g)).toBeGreaterThanOrEqual(CFG.kick.maxTop - 1e-9);
          }
          if (g.source === 'hats') {
            expect(g.alpha).toBeLessThanOrEqual(CFG.hats.alphaMax);
            expect(g.kind === 'band' && g.side === 'top' && g.depth <= 0.05).toBe(true);
          }
        }
        for (const [k, s] of Object.entries(sources)) (series[k] ??= []).push(frameCoverage(f, aspect, s));
      }
      expect(kickTimes).toBeGreaterThan(0);
      const w = Math.round(W / dt);
      const skip = 480; // steady playing (the first chord's onset is a one-off swell)
      for (const [k, v] of Object.entries(series)) {
        let rise = 0;
        for (let i = skip; i < v.length; i++) for (let j = i - w; j < i; j++) rise = Math.max(rise, v[i]! - v[j]!);
        expect(rise, k).toBeLessThanOrEqual(CFG.flash.maxRise[k as keyof typeof CFG.flash.maxRise]);
      }
    });
  }

  it('the kick light lands when the kick sounds (event time), not when it is scheduled', () => {
    const r = lightRig({});
    const dt = 1 / 500;
    let firstLit: number | null = null;
    for (let i = 0; i < 500 && firstLit === null; i++) {
      const f = r.step(dt);
      if (f.levels.kick > 0.5) firstLit = r.time();
    }
    const kick = r.records.find((x) => x.event.kind === 'drum' && x.event.layer === 'kick')!;
    expect(firstLit).not.toBeNull();
    expect(firstLit! - kick.at).toBeGreaterThanOrEqual(0);
    expect(firstLit! - kick.at).toBeLessThan(0.01);
  });

  it('hand-off: when the groove strips to kick only, so does the drum light', () => {
    const r = lightRig({ layers: { bass: false, hats: false, clap: false, perc: false, shaker: false }, pose: 0 });
    const seen = new Set<string>();
    for (let i = 0; i < 240 * 4; i++) for (const g of r.step(1 / 240).glows) seen.add(g.source);
    expect([...seen]).toEqual(['kick']);
  });
});

describe('hitEnv', () => {
  it('rises linearly over the attack', () => {
    expect(hitEnv(1.002, 1, 0.004, 0.1)).toBeCloseTo(0.5, 6);
    expect(hitEnv(0.5, 1, 0.004, 0.1)).toBe(0);
  });
});

describe('groove filter', () => {
  it('closing the filter dims the drum light; low-pass softer, high-pass thinner', () => {
    const recs = (): ScheduledEventRecord[] => [drum(1, 'kick'), drum(1, 'hatClosed')];
    const at = (grooveFilter: number): LightFrame => model(recs()).update(input(1.005, { controls: { ...defaultControls(), grooveFilter } }));
    const open = at(0);
    const dead = at(0.05);
    const lp = at(-1);
    const hp = at(1);
    expect(alphaOf(dead, 'kick')).toBeCloseTo(alphaOf(open, 'kick'), 9);
    expect(alphaOf(lp, 'kick')).toBeLessThan(alphaOf(open, 'kick'));
    expect(alphaOf(lp, 'hats')).toBeLessThan(alphaOf(open, 'hats') * 0.2);
    expect(bySource(lp, 'kick')[0]!.soft).toBeGreaterThan(0);
    expect(alphaOf(hp, 'kick')).toBeLessThan(alphaOf(open, 'kick') * 0.3);
    const band = (f: LightFrame): number => (bySource(f, 'kick').find((g) => g.kind === 'band') as Extract<Glow, { kind: 'band' }>).depth;
    expect(band(hp)).toBeLessThan(band(open));
  });
});
