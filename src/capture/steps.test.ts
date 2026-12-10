import { describe, expect, it } from 'vitest';
import { LEAD_IN_MS } from './session';
import { CAPTURE_STEPS } from './steps';

const chordMask = (f: readonly (boolean | null)[]) => f.slice(1).reduce<number>((m, up, i) => m | (up ? 1 << i : 0), 0);

describe('capture step table', () => {
  it('has unique ids and well-formed expectations', () => {
    expect(new Set(CAPTURE_STEPS.map((s) => s.id)).size).toBe(CAPTURE_STEPS.length);
    for (const s of CAPTURE_STEPS) {
      if (s.fingers) expect(s.fingers, s.id).toHaveLength(5);
      expect(s.holdMs).toBeGreaterThan(0);
    }
  });

  it('covers all 16 right-hand chord masks once, thumb not asserted', () => {
    const chords = CAPTURE_STEPS.filter((s) => s.kind === 'chord');
    expect(chords.every((s) => s.hand === 'right' && s.fingers && s.fingers[0] === null && s.fingers.slice(1).every((f) => f !== null))).toBe(true);
    expect(new Set(chords.map((s) => chordMask(s.fingers!))).size).toBe(16);
    expect(chords).toHaveLength(16);
  });

  it('never asks for two awkward chord poses in a row', () => {
    const awkward = new Set([0b0100, 0b0101, 0b0110, 0b1010, 0b1101]); // R, IR, MR, MP, IRP
    const order = CAPTURE_STEPS.filter((s) => s.kind === 'chord').map((s) => chordMask(s.fingers!));
    for (let i = 1; i < order.length; i++) expect(awkward.has(order[i]!) && awkward.has(order[i - 1]!), `position ${i}`).toBe(false);
  });

  it('has the pinch, layer and motion sections with their negatives', () => {
    const of = (k: string) => CAPTURE_STEPS.filter((s) => s.kind === k);
    expect(of('pinch').map((s) => s.pinch)).toEqual([true, true, true, true, false]);
    expect(of('layer')).toHaveLength(8);
    expect(of('layer').every((s) => s.hand === 'left' && s.fingers?.every((f) => f !== null))).toBe(true);
    expect(of('motion').map((s) => s.flicks)).toEqual([4, 4, 4, 0]);
    expect(of('motion').every((s) => s.holdMs >= 5000)).toBe(true);
  });

  it('records for about two minutes in total at speed 1, plus a lead-in per step', () => {
    const hold = CAPTURE_STEPS.reduce((s, x) => s + x.holdMs, 0);
    expect(hold).toBe(109_000);
    expect(hold + CAPTURE_STEPS.length * LEAD_IN_MS).toBe(158_500);
  });
});
