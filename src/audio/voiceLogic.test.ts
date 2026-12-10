import { describe, expect, it } from 'vitest';
import type { NoteOffEvent, NoteOnEvent } from '../music/types';
import { ChokeGroup, MonoRouter } from './voiceLogic';

const on = (voice: number, note: number, legato = false, glideFrom: number | null = null): NoteOnEvent => ({
  kind: 'noteOn',
  layer: 'lead',
  step: 0,
  time: 0,
  voice,
  note,
  velocity: 0.8,
  legato,
  glideFrom,
});
const off = (voice: number, note: number, legato = false): NoteOffEvent => ({ kind: 'noteOff', layer: 'lead', step: 0, time: 0, voice, note, legato });

describe('MonoRouter', () => {
  it('attacks, glides on legato hand-overs and releases on a plain noteOff', () => {
    const r = new MonoRouter();
    expect(r.noteOn(on(1, 70), 1)).toEqual({ type: 'attack', note: 70, velocity: 0.8, time: 1, steal: false });
    expect(r.noteOff(off(1, 70, true), 2)).toEqual({ type: 'none' });
    expect(r.noteOn(on(2, 74, true, 70), 2)).toEqual({ type: 'glide', from: 70, to: 74, time: 2 });
    expect(r.sounding).toEqual({ voice: 2, note: 74 });
    expect(r.noteOff(off(2, 74), 3)).toEqual({ type: 'release', time: 3 });
    expect(r.sounding).toBeNull();
  });

  it('ignores a stale noteOff and steals on an unexpected non-legato noteOn', () => {
    const r = new MonoRouter();
    r.noteOn(on(1, 70), 0);
    expect(r.noteOff(off(9, 60), 1)).toEqual({ type: 'none' });
    expect(r.noteOn(on(2, 72), 1)).toMatchObject({ type: 'attack', steal: true });
  });

  it('attacks a legato noteOn when nothing is sounding (e.g. after a stop)', () => {
    const r = new MonoRouter();
    r.noteOn(on(1, 70), 0);
    r.reset();
    expect(r.noteOn(on(2, 72, true, 70), 1)).toMatchObject({ type: 'attack', steal: false });
  });
});

describe('ChokeGroup', () => {
  it('cuts open hats that are ringing at the choke time', () => {
    const g = new ChokeGroup<string>();
    g.add('a', 0, 0.5);
    g.add('b', 1, 1.4);
    expect(g.choke(0.25)).toEqual(['a']);
    expect(g.choke(0.3)).toEqual([]);
    expect(g.size).toBe(1);
  });

  it('does not cut a hat that starts later or one that already ended', () => {
    const g = new ChokeGroup<string>();
    g.add('ended', 0, 0.1);
    g.add('later', 1, 1.5);
    expect(g.choke(0.5)).toEqual([]);
    expect(g.size).toBe(1);
    expect(g.choke(1.2)).toEqual(['later']);
  });

  it('removes members', () => {
    const g = new ChokeGroup<string>();
    g.add('a', 0, 1);
    g.remove('a');
    expect(g.choke(0.5)).toEqual([]);
  });
});
