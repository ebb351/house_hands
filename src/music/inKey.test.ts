// The phase's headline guarantee: every pitched note is in the scale that is
// active while it sounds. Held notes (pads, riff) are checked at every bar
// line they ring across, so a mood or key change can never leave a stray note.

import { describe, expect, it } from 'vitest';
import { defaultControls, type MusicControls } from './controls';
import { mulberry32 } from './rng';
import { Sequencer } from './sequencer';
import { InKeyChecker } from './testing/inKey';

function walkControls(rng: () => number, c: MusicControls, seq: Sequencer, opts: { selection: boolean }): void {
  const walk = (v: number, amount: number): number => Math.min(1, Math.max(0, v + (rng() - 0.5) * amount));
  // Pose: fingers flicker through other poses mid-bar.
  if (rng() < 0.15) c.pose = Math.floor(rng() * 16);
  if (opts.selection) {
    if (rng() < 0.015) c.mood = Math.floor(rng() * 4);
    if (rng() < 0.015) c.key = Math.floor(rng() * 12);
    if (rng() < 0.015) c.colour = Math.floor(rng() * 4);
  }
  c.intensity = walk(c.intensity, 0.2);
  c.variant = walk(c.variant, 0.2);
  c.stabPad = rng() < 0.03 ? Math.round(rng()) : walk(c.stabPad, 0.2);
  c.voicingHeight = walk(c.voicingHeight, 0.2);
  c.riffDensity = walk(c.riffDensity, 0.3);
  c.swing = walk(c.swing, 0.1);
  if (rng() < 0.06) c.leadOn = !c.leadOn;
  if (rng() < 0.01) c.riffFollowsRoll = !c.riffFollowsRoll;
  if (rng() < 0.03) c.layers = { bass: rng() < 0.8, hats: rng() < 0.6, clap: rng() < 0.6, perc: rng() < 0.5, shaker: rng() < 0.5 };
  if (rng() < 0.01) seq.triggerFill();
}

describe('in key, always', () => {
  it('every key x mood x colour, all 16 poses, random everything else', () => {
    let pitched = 0;
    for (let key = 0; key < 12; key++) {
      for (let mood = 0; mood < 4; mood++) {
        for (let colour = 0; colour < 4; colour++) {
          const rng = mulberry32(key * 100 + mood * 10 + colour + 1);
          const seq = new Sequencer({ seed: key + 31 * mood + 7 * colour });
          const checker = new InKeyChecker();
          const c: MusicControls = { ...defaultControls(), key, mood, colour, leadOn: true, stabPad: 0 };
          c.layers = { bass: true, hats: true, clap: true, perc: true, shaker: true };
          // 17 bars: each of the 16 poses (0..15) is the pose at one bar line, in a shuffled order.
          const order = Array.from({ length: 16 }, (_, i) => i).sort(() => rng() - 0.5);
          for (let s = 0; s < 16 * 17; s++) {
            walkControls(rng, c, seq, { selection: false });
            if (s % 16 === 0) c.pose = order[(s / 16) % 16]!;
            if (s % 16 === 0 && s >= 16 * 8) c.stabPad = 1; // pads in the second half
            const { events, status } = seq.advance(s, c);
            checker.check(events, status);
          }
          pitched += checker.pitched;
        }
      }
    }
    expect(pitched).toBeGreaterThan(40_000);
  });

  it('a long random walk with key, mood and colour changes mid-run, fills, riff and pads', () => {
    let pitched = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const rng = mulberry32(seed * 7919);
      const seq = new Sequencer({ seed });
      const checker = new InKeyChecker();
      const c: MusicControls = { ...defaultControls(), leadOn: true };
      for (let s = 0; s < 16 * 250; s++) {
        walkControls(rng, c, seq, { selection: true });
        const { events, status } = seq.advance(s, c);
        checker.check(events, status);
      }
      pitched += checker.pitched;
    }
    expect(pitched).toBeGreaterThan(40_000);
  });
});
