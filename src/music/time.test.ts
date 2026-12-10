import { describe, expect, it } from 'vitest';
import {
  barOf,
  barStartStep,
  beatInBar,
  beatsToSeconds,
  eventOffsetBeats,
  nextBarStep,
  phrasePosition,
  secondsPerStep,
  secondsToBeats,
  stepInBar,
  stepToBeats,
  swingDelay,
  swingRatio,
} from './time';

describe('time', () => {
  it('straight grid: 4 steps per beat', () => {
    expect(stepToBeats(0, 0)).toBe(0);
    expect(stepToBeats(1, 0)).toBe(0.25);
    expect(stepToBeats(4, 0)).toBe(1);
    expect(stepToBeats(16, 0)).toBe(4);
  });

  it('swing delays only the odd 16ths', () => {
    expect(stepToBeats(0, 1)).toBe(0);
    expect(stepToBeats(2, 1)).toBe(0.5);
    expect(stepToBeats(1, 1)).toBeCloseTo(0.25 + 1 / 12, 12); // triplet: 1/3 of a 16th late
    expect(stepToBeats(1, 0.5)).toBeCloseTo(0.25 + 1 / 24, 12);
    expect(swingDelay(0)).toBe(0);
    expect(swingDelay(2)).toBeCloseTo(1 / 3); // clamped
    expect(swingRatio(0)).toBe(0.5);
    expect(swingRatio(1)).toBeCloseTo(2 / 3);
    expect(swingRatio(0.4)).toBeCloseTo(0.5667, 3);
  });

  it('micro-timing offset is in fractions of a 16th', () => {
    expect(stepToBeats(4, 0, 0.5)).toBe(1.125);
    expect(stepToBeats(5, 1, 0.1)).toBeCloseTo((5 + 1 / 3 + 0.1) / 4, 12);
    expect(eventOffsetBeats({ step: 5, time: stepToBeats(5, 1, 0.1) })).toBeCloseTo((1 / 3 + 0.1) / 4, 12);
  });

  it('beats <-> seconds', () => {
    expect(beatsToSeconds(4, 120)).toBe(2);
    expect(beatsToSeconds(1, 122)).toBeCloseTo(0.4918, 4);
    expect(secondsToBeats(beatsToSeconds(3.3, 122), 122)).toBeCloseTo(3.3, 12);
    expect(secondsPerStep(120)).toBe(0.125);
  });

  it('bar, beat and phrase arithmetic', () => {
    expect(barOf(15)).toBe(0);
    expect(barOf(16)).toBe(1);
    expect(stepInBar(37)).toBe(5);
    expect(beatInBar(37)).toBe(1);
    expect(barStartStep(37)).toBe(32);
    expect(nextBarStep(37)).toBe(48);
    expect(nextBarStep(32)).toBe(48);
    expect(phrasePosition(0, 8)).toEqual({ phrase: 0, barInPhrase: 0, lastBar: false });
    expect(phrasePosition(7 * 16 + 3, 8)).toEqual({ phrase: 0, barInPhrase: 7, lastBar: true });
    expect(phrasePosition(8 * 16, 8)).toEqual({ phrase: 1, barInPhrase: 0, lastBar: false });
    expect(phrasePosition(3 * 16, 4).lastBar).toBe(true);
    expect(phrasePosition(17 * 16, 16)).toEqual({ phrase: 1, barInPhrase: 1, lastBar: false });
  });
});
