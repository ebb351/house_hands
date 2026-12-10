// Musical time. The core works in 16th-note steps and beats (quarter notes),
// never seconds, so tempo can change live.
//
// Grid: 4 steps per beat, 16 steps (4 beats) per bar, bars grouped in phrases
// of config.time.phraseBars. Swing delays the off 16ths (odd steps).
//
// Scheduling with live tempo: absolute beats -> seconds is only valid while
// the tempo is constant. A scheduler should keep its own running clock:
//   stepStartSec[s + 1] = stepStartSec[s] + secondsPerStep(bpm at that moment)
//   eventSec = stepStartSec[e.step] + beatsToSeconds(e.time - e.step / 4, bpm)
// (eventOffsetBeats gives e.time - e.step / 4.)

import { DEFAULT_MUSIC_CONFIG } from './config';

export const STEPS_PER_BEAT = 4;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BAR = 16;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

/** Delay of an off 16th, as a fraction of a 16th, for swing 0..1. */
export function swingDelay(swing: number, maxSwing: number = DEFAULT_MUSIC_CONFIG.time.maxSwing): number {
  return clamp01(swing) * maxSwing;
}

/**
 * Swing as the classic drum-machine percentage: where the second 16th of
 * each 8th falls, 0.5 = straight, 0.667 = triplet.
 */
export function swingRatio(swing: number, maxSwing: number = DEFAULT_MUSIC_CONFIG.time.maxSwing): number {
  return 0.5 + swingDelay(swing, maxSwing) / 2;
}

/**
 * Time in beats of absolute grid step `step` (0-based), with swing applied to
 * odd steps and `microOffset` (fraction of a 16th, may be negative) added.
 */
export function stepToBeats(step: number, swing: number, microOffset = 0, maxSwing: number = DEFAULT_MUSIC_CONFIG.time.maxSwing): number {
  const odd = Math.abs(step % 2) === 1;
  return (step + (odd ? swingDelay(swing, maxSwing) : 0) + microOffset) / STEPS_PER_BEAT;
}

/** Seconds for a duration in beats at a constant tempo. */
export function beatsToSeconds(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

export function secondsToBeats(seconds: number, bpm: number): number {
  return (seconds * bpm) / 60;
}

/** Length of one unswung 16th step in seconds. */
export function secondsPerStep(bpm: number): number {
  return 60 / bpm / STEPS_PER_BEAT;
}

/** An event's offset from the unswung start of its own step, in beats (swing + micro-timing). */
export function eventOffsetBeats(e: { step: number; time: number }): number {
  return e.time - e.step / STEPS_PER_BEAT;
}

export function barOf(step: number): number {
  return Math.floor(step / STEPS_PER_BAR);
}

export function stepInBar(step: number): number {
  return ((step % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR;
}

export function beatInBar(step: number): number {
  return Math.floor(stepInBar(step) / STEPS_PER_BEAT);
}

/** First step of the bar containing `step`. */
export function barStartStep(step: number): number {
  return barOf(step) * STEPS_PER_BAR;
}

/** First step of the next bar after the one containing `step`. */
export function nextBarStep(step: number): number {
  return barStartStep(step) + STEPS_PER_BAR;
}

export interface PhrasePosition {
  phrase: number;
  /** 0..phraseBars-1 */
  barInPhrase: number;
  /** In the last bar of the phrase. */
  lastBar: boolean;
}

export function phrasePosition(step: number, phraseBars: number): PhrasePosition {
  const bar = barOf(step);
  const barInPhrase = ((bar % phraseBars) + phraseBars) % phraseBars;
  return { phrase: Math.floor(bar / phraseBars), barInPhrase, lastBar: barInPhrase === phraseBars - 1 };
}
