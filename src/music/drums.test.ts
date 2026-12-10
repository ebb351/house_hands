import { describe, expect, it } from 'vitest';
import type { GrooveLayers } from './controls';
import { drumHits, phraseEndVariation, type DrumContext, type FillWindow } from './drums';
import { DRUM_VARIANTS, FILLS, PHRASE_END_VARIATIONS, type DrumFill } from './patterns';
import { allEvents, ALL_LAYERS_OFF, ALL_LAYERS_ON, run } from './testing/run';
import type { DrumHit, DrumLayer, MusicEvent } from './types';

const fillNamed = (name: string): DrumFill => FILLS.find((f) => f.name === name)!;
const fillIndex = (name: string): number => FILLS.findIndex((f) => f.name === name);
/** A one-bar window on bar 0 (start..15), playing `name`. */
const win = (name: string, start = 0): FillWindow => ({ start, end: 16, pattern: fillNamed(name) });

const ctx = (over: Partial<DrumContext>): DrumContext => ({
  step: 0,
  seed: 1,
  layers: ALL_LAYERS_ON,
  intensity: 0.5,
  variant: 0,
  swing: 0.4,
  fill: null,
  phraseEnd: null,
  ...over,
});

function bar(over: Partial<DrumContext>, barIndex = 0): DrumHit[] {
  const out: DrumHit[] = [];
  for (let s = 0; s < 16; s++) out.push(...drumHits(ctx({ ...over, step: barIndex * 16 + s })));
  return out;
}

const steps = (hits: DrumHit[], layer: DrumLayer): number[] => hits.filter((h) => h.layer === layer).map((h) => h.step % 16);

describe('drums', () => {
  it('kick on every beat, always: every variant, intensity and layer setting', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      for (const intensity of [0, 0.3, 0.7, 1]) {
        for (const layers of [ALL_LAYERS_ON, ALL_LAYERS_OFF]) {
          const kicks = steps(bar({ variant, intensity, layers }), 'kick');
          for (const s of [0, 4, 8, 12]) expect(kicks).toContain(s);
        }
      }
    }
  });

  it('clap on 2 and 4 when on', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const claps = steps(bar({ variant, intensity: 0 }), 'clap');
      expect(claps).toContain(4);
      expect(claps).toContain(12);
    }
  });

  it('layers off -> no events for those layers (no fill)', () => {
    const layers: GrooveLayers = { bass: true, hats: false, clap: false, perc: false, shaker: false };
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const hits = bar({ variant, intensity: 1, layers });
      expect(hits.every((h) => h.layer === 'kick')).toBe(true);
    }
    const onlyShaker = bar({ intensity: 1, layers: { ...ALL_LAYERS_OFF, shaker: true } });
    expect(new Set(onlyShaker.map((h) => h.layer))).toEqual(new Set(['kick', 'shaker']));
  });

  it('intensity never removes hits: density is monotonic per layer', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      let prev: Map<string, number> | null = null;
      for (let i = 0; i <= 10; i++) {
        const counts = new Map<string, number>();
        for (const h of bar({ variant, intensity: i / 10 })) counts.set(h.layer, (counts.get(h.layer) ?? 0) + 1);
        if (prev) {
          // Open hats can take over closed-hat steps, so count the hats together.
          const hats = (m: Map<string, number>): number => (m.get('hatClosed') ?? 0) + (m.get('hatOpen') ?? 0);
          expect(hats(counts)).toBeGreaterThanOrEqual(hats(prev));
          for (const l of ['kick', 'clap', 'perc', 'shaker', 'hatOpen']) expect(counts.get(l) ?? 0, `${variant} ${l}`).toBeGreaterThanOrEqual(prev.get(l) ?? 0);
        }
        prev = counts;
      }
      const low = bar({ variant, intensity: 0 }).length;
      const high = bar({ variant, intensity: 1 }).length;
      expect(high).toBeGreaterThan(low);
    }
  });

  it('intensity opens the hats', () => {
    const open = (i: number): number => bar({ intensity: i }).find((h) => h.layer === 'hatOpen')!.duration;
    expect(open(1)).toBeGreaterThan(open(0));
  });

  it('variants are distinct', () => {
    const sig = (variant: number): string =>
      bar({ variant, intensity: 0.6 })
        .map((h) => `${h.layer}@${h.step}`)
        .join(' ');
    const sigs = DRUM_VARIANTS.map((_, v) => sig(v));
    expect(new Set(sigs).size).toBe(DRUM_VARIANTS.length);
  });

  it('closed hats choke; an open hat replaces the closed hat on its step', () => {
    const hits = bar({ intensity: 1 });
    for (const h of hits) if (h.layer === 'hatClosed') expect(h.choke).toBe(true);
    const openSteps = new Set(steps(hits, 'hatOpen'));
    for (const s of steps(hits, 'hatClosed')) expect(openSteps.has(s)).toBe(false);
  });

  it('times sit inside their step (swing + late micro-timing only), velocities in 0..1', () => {
    for (let s = 0; s < 64; s++) {
      for (const h of drumHits(ctx({ step: s, swing: 1, intensity: 1 }))) {
        expect(h.time).toBeGreaterThanOrEqual(s / 4);
        expect(h.time).toBeLessThan((s + 1) / 4);
        expect(h.velocity).toBeGreaterThan(0);
        expect(h.velocity).toBeLessThanOrEqual(1);
      }
    }
    // The kick is never pushed off the grid.
    for (const h of bar({}).filter((x) => x.layer === 'kick')) expect(h.time).toBe(h.step / 4);
  });

  it('closed hat velocities vary (seeded)', () => {
    const v = bar({ intensity: 1 })
      .filter((h) => h.layer === 'hatClosed')
      .map((h) => h.velocity);
    expect(new Set(v.map((x) => x.toFixed(3))).size).toBeGreaterThan(3);
  });

  it('clap roll: claps on 0, 4, 6, 8, 10..15 getting louder, high then low toms, hats out from 12', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const hits = bar({ variant, intensity: 1, fill: win('clap roll'), layers: { ...ALL_LAYERS_ON, clap: false, perc: false } });
      const claps = hits.filter((h) => h.layer === 'clap');
      expect(claps.map((h) => h.step)).toEqual([0, 4, 6, 8, 10, 11, 12, 13, 14, 15]);
      expect(claps.every((h) => h.fill)).toBe(true);
      // Crescendo towards the bar line (jitter is +-4%, the steps between digits are larger).
      expect(claps[claps.length - 1]!.velocity).toBeGreaterThan(claps[0]!.velocity * 2);
      const toms = hits.filter((h) => h.layer === 'perc');
      expect(toms.map((h) => [h.step, h.sound])).toEqual([[9, 2], [11, 2], [13, 1], [15, 1]]);
      expect(toms.every((h) => h.fill)).toBe(true);
      expect(hits.some((h) => (h.layer === 'hatClosed' || h.layer === 'hatOpen') && h.step >= 12)).toBe(false);
      expect(steps(hits, 'kick')).toEqual(expect.arrayContaining([0, 4, 8, 12]));
    }
  });

  it('kick drop: no kick, hats or normal perc in the last beat; clap 12, pickup 14 and 15, open hat 14, congas 7 and 10', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const hits = bar({ variant, intensity: 1, fill: win('kick drop') });
      const last = hits.filter((h) => h.step >= 12);
      expect(last.some((h) => h.layer === 'kick' || h.layer === 'hatClosed' || h.layer === 'perc')).toBe(false);
      expect(steps(last, 'hatOpen')).toEqual([14]);
      const claps = last.filter((h) => h.layer === 'clap');
      expect(claps.map((h) => h.step)).toEqual([12, 14, 15]);
      expect(claps[0]!.velocity).toBeGreaterThan(claps[2]!.velocity);
      expect(claps[2]!.velocity).toBeGreaterThan(claps[1]!.velocity);
      const congas = hits.filter((h) => h.layer === 'perc' && h.fill);
      expect(congas.map((h) => [h.step, h.sound])).toEqual([[7, 2], [10, 2]]);
      expect(steps(hits, 'kick')).toEqual(expect.arrayContaining([0, 4, 8]));
    }
  });

  it('conga run: the full conga line over the groove, normal perc out, hats out from 12', () => {
    const hits = bar({ intensity: 1, fill: win('conga run') });
    const perc = hits.filter((h) => h.layer === 'perc');
    expect(perc.every((h) => h.fill)).toBe(true);
    expect(perc.map((h) => [h.step, h.sound])).toEqual([[0, 2], [3, 2], [6, 1], [8, 2], [10, 2], [11, 1], [12, 2], [13, 2], [14, 1], [15, 1]]);
    expect(perc[perc.length - 1]!.velocity).toBeGreaterThan(perc[0]!.velocity);
    // Kick and clap carry on as normal.
    const plain = bar({ intensity: 1 });
    for (const layer of ['kick', 'clap'] as const) expect(steps(hits, layer)).toEqual(steps(plain, layer));
    expect(hits.some((h) => (h.layer === 'hatClosed' || h.layer === 'hatOpen') && h.step >= 12)).toBe(false);
  });

  it('kick build: kicks on 0, 4, 8, 10 and 12..15, rising from 8; normal clap stays, perc out from 8', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const hits = bar({ variant, intensity: 1, fill: win('kick build') });
      const kicks = hits.filter((h) => h.layer === 'kick');
      expect(kicks.map((h) => h.step)).toEqual([0, 4, 8, 10, 12, 13, 14, 15]);
      const build = kicks.filter((h) => h.step >= 8).map((h) => h.velocity);
      for (let i = 1; i < build.length; i++) expect(build[i]!).toBeGreaterThanOrEqual(build[i - 1]!);
      expect(build[0]!).toBeLessThan(0.5);
      expect(build[build.length - 1]!).toBeGreaterThan(0.85);
      expect(build[build.length - 1]!).toBeLessThan(1);
      expect(steps(hits, 'clap')).toEqual(expect.arrayContaining([4, 12]));
      expect(hits.some((h) => h.layer === 'perc' && h.step >= 8)).toBe(false);
      expect(hits.some((h) => (h.layer === 'hatClosed' || h.layer === 'hatOpen') && h.step >= 12)).toBe(false);
    }
  });

  it('stop hits: from step 8 only the three unison hits (kick + clap + low tom, open hat on 14)', () => {
    for (let variant = 0; variant < DRUM_VARIANTS.length; variant++) {
      const hits = bar({ variant, intensity: 1, fill: win('stop hits') });
      const late = hits.filter((h) => h.step >= 8);
      expect(late.every((h) => h.fill)).toBe(true);
      expect(late.map((h) => `${h.layer}@${h.step % 16}`).sort()).toEqual(
        ['kick@8', 'clap@8', 'perc@8', 'kick@11', 'clap@11', 'perc@11', 'kick@14', 'clap@14', 'perc@14', 'hatOpen@14'].sort(),
      );
      expect(late.filter((h) => h.layer === 'perc').every((h) => h.sound === 1)).toBe(true);
      // The first half is the plain groove.
      const key = (h: DrumHit): string => `${h.layer}@${h.step}`;
      expect(hits.filter((h) => h.step < 8).map(key)).toEqual(bar({ variant, intensity: 1 }).filter((h) => h.step < 8).map(key));
    }
  });

  it('a late fill plays only the tail of its pattern', () => {
    for (const f of FILLS) {
      const full = bar({ intensity: 1, fill: { start: 0, end: 16, pattern: f } });
      const late = bar({ intensity: 1, fill: { start: 11, end: 16, pattern: f } });
      const key = (h: DrumHit): string => `${h.layer}@${h.step}:${h.velocity.toFixed(6)}`;
      expect(late.filter((h) => h.step >= 11).map(key), f.name).toEqual(full.filter((h) => h.step >= 11).map(key));
      expect(late.some((h) => h.fill && h.step < 11)).toBe(false);
    }
  });

  it('in a window longer than a bar the leading steps are plain groove', () => {
    for (const f of FILLS) {
      // Window 13..31: steps 13..15 are bar 0, the pattern sits on bar 1.
      const fill: FillWindow = { start: 13, end: 32, pattern: f };
      const key = (h: DrumHit): string => `${h.layer}@${h.step}:${h.velocity.toFixed(6)}`;
      const lead = bar({ intensity: 1, fill }, 0).filter((h) => h.step >= 13);
      const plain = bar({ intensity: 1 }, 0).filter((h) => h.step >= 13);
      expect(lead.map(key), f.name).toEqual(plain.map(key));
      expect(bar({ intensity: 1, fill }, 1).map(key)).toEqual(bar({ intensity: 1, fill: { start: 16, end: 32, pattern: f } }, 1).map(key));
    }
  });

  it('fill hits keep swing, micro-timing and velocity jitter (as the normal hits do)', () => {
    const swung = bar({ swing: 1, intensity: 1, fill: win('clap roll') });
    const straight = bar({ swing: 0, intensity: 1, fill: win('clap roll') });
    const at = (hits: DrumHit[], layer: DrumLayer, s: number): DrumHit => hits.find((h) => h.layer === layer && h.step === s)!;
    // Off 16th (step 11) is pushed late by swing; the clap is humanised (late, within its step).
    expect(at(swung, 'clap', 11).time).toBeGreaterThan(at(straight, 'clap', 11).time + 0.02);
    expect(at(straight, 'clap', 12).time).toBeGreaterThan(12 / 4);
    // Jitter: equal pattern velocities ('6' on 8 and 10) come out different.
    expect(at(straight, 'clap', 8).velocity).not.toBe(at(straight, 'clap', 10).velocity);
    // Perc fill hits are intensity-scaled like normal perc hits.
    const soft = bar({ intensity: 0, fill: win('conga run') });
    expect(at(soft, 'perc', 15).velocity).toBeLessThan(at(straight, 'perc', 15).velocity);
  });

  it('fill hits play on layers that are switched off', () => {
    for (const f of FILLS) {
      const hits = bar({ intensity: 1, layers: ALL_LAYERS_OFF, fill: { start: 0, end: 16, pattern: f } });
      for (const layer of Object.keys(f.hits) as DrumLayer[]) expect(hits.some((h) => h.layer === layer && h.fill), `${f.name} ${layer}`).toBe(true);
      expect(hits.every((h) => h.layer === 'kick' || h.fill)).toBe(true);
    }
  });

  it('phrase-end variation only changes the last beat', () => {
    for (const v of PHRASE_END_VARIATIONS) {
      const plain = bar({ intensity: 0.5 });
      const varied = bar({ intensity: 0.5, phraseEnd: v });
      const key = (h: DrumHit): string => `${h.layer}@${h.step}`;
      expect(varied.filter((h) => h.step < 12).map(key)).toEqual(plain.filter((h) => h.step < 12).map(key));
      expect(varied.map(key).join()).not.toBe(plain.map(key).join());
    }
    expect(phraseEndVariation(1, 3)).toBe(phraseEndVariation(1, 3));
  });
});

describe('drums in the sequencer', () => {
  it('fill starts when triggered and ends at the bar line', () => {
    const steps = run(64, (s, _c, seq) => {
      if (s === 21) seq.triggerFill(fillIndex('clap roll'));
    });
    const active = steps.filter((x) => x.status.fillActive).map((x) => x.step);
    expect(active[0]).toBe(21);
    expect(active[active.length - 1]).toBe(31);
    expect(active).toHaveLength(11);
    const fillHits = allEvents(steps).filter((e) => e.kind === 'drum' && e.fill && e.step < 48);
    expect(fillHits.every((e) => e.step >= 21 && e.step < 32)).toBe(true);
    expect(fillHits.length).toBeGreaterThan(5);
    expect(steps.filter((x) => x.status.fillActive).every((x) => x.status.fillName === 'clap roll')).toBe(true);
    expect(steps.filter((x) => !x.status.fillActive).every((x) => x.status.fillName === null)).toBe(true);
  });

  it('a fill triggered late in the bar runs through the next bar', () => {
    const steps = run(64, (s, _c, seq) => {
      if (s === 14) seq.triggerFill();
    });
    const active = steps.filter((x) => x.status.fillActive).map((x) => x.step);
    expect(active[0]).toBe(14);
    expect(active[active.length - 1]).toBe(31);
  });

  it('a trigger during a fill is ignored', () => {
    const steps = run(64, (s, _c, seq) => {
      if (s === 2 || s === 10) seq.triggerFill();
    });
    const active = steps.filter((x) => x.status.fillActive).map((x) => x.step);
    expect(active[0]).toBe(2);
    expect(active[active.length - 1]).toBe(15);
  });

  it('every fill is heard even in a kick-only groove (config.fill.overridesLayerToggles)', () => {
    FILLS.forEach((f, i) => {
      const steps = run(
        32,
        (s, _c, seq) => {
          if (s === 0) seq.triggerFill(i);
        },
        { layers: ALL_LAYERS_OFF },
      );
      const drums = allEvents(steps).filter((e): e is DrumHit => e.kind === 'drum');
      for (const layer of Object.keys(f.hits)) expect(drums.some((e) => e.layer === layer && e.fill), `${f.name} ${layer}`).toBe(true);
      expect(drums.every((e) => e.layer === 'kick' || e.fill), f.name).toBe(true);
      expect(allEvents(steps).some((e) => e.layer === 'bass')).toBe(false);
    });
  });

  it('kick drop has no kick or bass in the last beat; stop hits no bass from step 8', () => {
    // Variant 'rolling' (bass on 14 and 15) and 'offbeat' (bass on 14); intensity 1 = every note.
    for (const variant of [0, 0.3, 0.6, 0.9]) {
      const plain = run(32, () => {}, { layers: ALL_LAYERS_ON, intensity: 1, variant });
      const bassIn = (evs: MusicEvent[], from: number, to: number): number => evs.filter((e) => e.layer === 'bass' && e.step >= from && e.step < to).length;
      const fill = (name: string): MusicEvent[] =>
        allEvents(
          run(
            32,
            (s, _c, seq) => {
              if (s === 0) seq.triggerFill(fillIndex(name));
            },
            { layers: ALL_LAYERS_ON, intensity: 1, variant },
          ),
        );
      const drop = fill('kick drop');
      expect(drop.some((e) => e.kind === 'drum' && e.layer === 'kick' && e.step >= 12 && e.step < 16)).toBe(false);
      expect(bassIn(drop, 12, 16)).toBe(0);
      expect(bassIn(drop, 0, 12)).toBe(bassIn(allEvents(plain), 0, 12));
      const stop = fill('stop hits');
      expect(bassIn(stop, 8, 16)).toBe(0);
      const build = fill('kick build');
      expect(bassIn(build, 12, 16)).toBe(0);
      const conga = fill('conga run');
      expect(bassIn(conga, 0, 16)).toBe(bassIn(allEvents(plain), 0, 16));
    }
  });

  it('the first step after a fill is plain groove: kick and bass back on the downbeat', () => {
    // 'broken' (variant 0.9) has a bass root on the downbeat.
    FILLS.forEach((f, i) => {
      for (const at of [3, 14]) {
        const base = { layers: ALL_LAYERS_ON, intensity: 1, variant: 0.9 };
        const withFill = run(48, (s, _c, seq) => {
          if (s === at) seq.triggerFill(i);
        }, base);
        const plain = run(48, () => {}, base);
        const end = withFill.filter((x) => x.status.fillActive).at(-1)!.step + 1;
        expect(end % 16).toBe(0);
        const evs = withFill[end]!.events;
        expect(evs.some((e) => e.kind === 'drum' && e.layer === 'kick'), f.name).toBe(true);
        expect(evs.some((e) => e.kind === 'note' && e.layer === 'bass'), f.name).toBe(true);
        expect(evs, f.name).toEqual(plain[end]!.events);
        expect(withFill[end]!.status.fillActive).toBe(false);
        expect(withFill[end]!.status.fillName).toBeNull();
      }
    });
  });

  it('random pick: never the same fill twice in a row, all five turn up, deterministic per seed', () => {
    const names = (seed: number): string[] => {
      const steps = run(16 * 200, (s, _c, seq) => {
        if (s % 32 === 5) seq.triggerFill();
      }, {}, { seed });
      return steps.filter((x) => x.status.fillActive && x.step === x.status.step && (x.step % 32 === 5)).map((x) => x.status.fillName!);
    };
    for (const seed of [1, 2, 3, 99]) {
      const seq = names(seed);
      expect(seq).toHaveLength(100);
      for (let i = 1; i < seq.length; i++) expect(seq[i], `seed ${seed} fill ${i}`).not.toBe(seq[i - 1]);
      expect(new Set(seq)).toEqual(new Set(FILLS.map((f) => f.name)));
      expect(names(seed)).toEqual(seq);
    }
    expect(names(1)).not.toEqual(names(2));
  });

  it('a forced index plays that fill (and counts as the previous one for the next pick)', () => {
    FILLS.forEach((f, i) => {
      const steps = run(64, (s, _c, seq) => {
        if (s === 2) seq.triggerFill(i);
        if (s === 20) seq.triggerFill();
      });
      expect(steps[2]!.status.fillName).toBe(f.name);
      expect(steps[20]!.status.fillActive).toBe(true);
      expect(steps[20]!.status.fillName).not.toBe(f.name);
    });
    // An index out of range falls back to the random pick.
    const steps = run(16, (s, _c, seq) => {
      if (s === 0) seq.triggerFill(FILLS.length);
    });
    expect(FILLS.map((f) => f.name)).toContain(steps[0]!.status.fillName);
  });

  it('automatic variation lands on the last beat of each phrase only', () => {
    const steps = run(16 * 16, () => {}, { layers: ALL_LAYERS_ON });
    const auto = allEvents(steps).filter((e) => e.kind === 'drum' && e.fill);
    for (const e of auto) {
      expect(e.step % (16 * 8)).toBeGreaterThanOrEqual(7 * 16 + 12);
    }
  });
});
