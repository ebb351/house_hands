import { describe, expect, it } from 'vitest';
import type { ScheduledEventRecord } from '../audio/engine';
import { LightEvents } from './events';

const hit = (at: number, layer: 'kick' | 'hatOpen' | 'hatClosed' | 'perc', extra: Partial<{ choke: boolean; dur: number; step: number }> = {}): ScheduledEventRecord => ({
  at,
  event: { kind: 'drum', layer, step: extra.step ?? 0, time: 0, velocity: 1, duration: 0.5, sound: 0, choke: extra.choke ?? false, fill: false },
  durationSec: extra.dur ?? 0.1,
});

describe('LightEvents', () => {
  it('applies events in time order as their time comes, whatever order they were pushed in', () => {
    const e = new LightEvents();
    e.push(hit(2, 'kick', { step: 2 }));
    e.push(hit(1, 'kick', { step: 1 }));
    e.advance(1.5);
    expect(e.drums.kick?.step).toBe(1);
    e.advance(2);
    expect(e.drums.kick?.step).toBe(2);
    expect(e.pendingCount).toBe(0);
  });

  it('a closed hat chokes a ringing open hat', () => {
    const e = new LightEvents();
    e.push(hit(1, 'hatOpen', { dur: 0.4 }));
    e.push(hit(1.1, 'hatClosed', { choke: true }));
    e.advance(2);
    expect(e.drums.hatOpen?.durationSec).toBeCloseTo(0.1, 9);
  });

  it('keeps the most recent percussion hits only, and bounds the pending list', () => {
    const e = new LightEvents(3);
    for (let i = 0; i < 10; i++) e.push(hit(i, 'perc', { step: i }));
    e.advance(100);
    expect(e.perc.map((h) => h.step)).toEqual([7, 8, 9]);
    const f = new LightEvents();
    for (let i = 0; i < 5000; i++) f.push(hit(i * 0.01, 'kick', { step: i }));
    expect(f.pendingCount).toBeLessThanOrEqual(2048);
    f.advance(1e9);
    expect(f.drums.kick?.step).toBe(4999);
  });

  it('pads: noteOn held until its noteOff; clear() forgets everything', () => {
    const e = new LightEvents();
    e.push({ at: 1, event: { kind: 'noteOn', layer: 'chords', step: 0, time: 0, voice: 5, note: 60, velocity: 1, legato: false, glideFrom: null } });
    e.advance(1.5);
    expect(e.chordNotes[0]?.end).toBeNull();
    e.push({ at: 2, event: { kind: 'noteOff', layer: 'chords', step: 0, time: 0, voice: 5, note: 60, legato: false } });
    e.advance(2.5);
    expect(e.chordNotes[0]?.end).toBe(2);
    e.clear();
    expect(e.chordNotes).toHaveLength(0);
    expect(e.drums.kick).toBeNull();
  });
});
