import { describe, expect, it, vi } from 'vitest';
import { Listeners, RingBuffer, soundingAudioTime, StatusQueue } from './queues';

describe('Listeners', () => {
  it('calls every listener in order; removed ones are not called', () => {
    const l = new Listeners<number>();
    const got: string[] = [];
    const offA = l.add((v) => got.push(`a${v}`));
    l.add((v) => got.push(`b${v}`));
    l.emit(1);
    offA();
    l.emit(2);
    expect(got).toEqual(['a1', 'b1', 'b2']);
    expect(l.size).toBe(1);
  });

  it('a throwing listener does not stop the others', () => {
    const l = new Listeners<number>();
    const got: number[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    l.add(() => {
      throw new Error('boom');
    });
    l.add((v) => got.push(v));
    l.emit(7);
    expect(got).toEqual([7]);
    spy.mockRestore();
  });
});

describe('soundingAudioTime', () => {
  it('subtracts the output latency, else the base latency, else nothing', () => {
    expect(soundingAudioTime({ currentTime: 10, outputLatency: 0.04, baseLatency: 0.01 })).toBeCloseTo(9.96);
    expect(soundingAudioTime({ currentTime: 10, outputLatency: 0, baseLatency: 0.01 })).toBeCloseTo(9.99);
    expect(soundingAudioTime({ currentTime: 10 })).toBe(10);
  });
});

describe('StatusQueue', () => {
  it('returns what is sounding at the given audio time, not what was generated last', () => {
    const q = new StatusQueue<string>();
    expect(q.at(0)).toBeNull();
    q.push(1.0, 'step0');
    q.push(1.1, 'step1');
    q.push(1.2, 'step2');
    expect(q.at(0.99)).toBeNull();
    expect(q.at(1.0)).toBe('step0');
    expect(q.at(1.15)).toBe('step1');
    expect(q.pending).toBe(1);
    // Asking for an earlier time later keeps the current value (no going back).
    expect(q.at(1.05)).toBe('step1');
    expect(q.at(5)).toBe('step2');
    expect(q.pending).toBe(0);
  });

  it('clears and bounds its size', () => {
    const q = new StatusQueue<number>(3);
    for (let i = 0; i < 10; i++) q.push(i, i);
    expect(q.pending).toBe(3);
    expect(q.at(100)).toBe(9);
    q.clear();
    expect(q.at(100)).toBeNull();
  });

  it('drops queued values that a non-increasing push supersedes (after a restart)', () => {
    const q = new StatusQueue<string>();
    q.push(2, 'a');
    q.push(3, 'b');
    q.push(1, 'c');
    expect(q.at(1.5)).toBe('c');
    expect(q.pending).toBe(0);
  });
});

describe('RingBuffer', () => {
  it('keeps the last N items, oldest first', () => {
    const r = new RingBuffer<number>(3);
    expect(r.toArray()).toEqual([]);
    r.push(1);
    r.push(2);
    expect(r.toArray()).toEqual([1, 2]);
    r.push(3);
    r.push(4);
    r.push(5);
    expect(r.toArray()).toEqual([3, 4, 5]);
    expect(r.size).toBe(3);
    r.clear();
    expect(r.size).toBe(0);
  });
});
