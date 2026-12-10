import { describe, expect, it } from 'vitest';
import { BarQueue } from './barQueue';

describe('BarQueue', () => {
  it('releases a patch on the first step of its bar, not before', () => {
    const q = new BarQueue();
    q.queue('left', 2, { layers: { hats: false } });
    expect(q.takeDue(31)).toBeNull();
    expect(q.takeDue(32)).toEqual({ layers: { hats: false } });
    expect(q.takeDue(33)).toBeNull();
    expect(q.pending).toHaveLength(0);
  });

  it('a step past the bar (after a jump) still releases it', () => {
    const q = new BarQueue();
    q.queue('a', 1, { pose: 0 });
    expect(q.takeDue(20)).toEqual({ pose: 0 });
  });

  it('same key replaces; cancel drops; several due patches merge in order with layers merged', () => {
    const q = new BarQueue();
    q.queue('left', 1, { intensity: 0.2 });
    q.queue('left', 1, { intensity: 0.5, layers: { hats: false } });
    q.queue('right', 1, { pose: 0, layers: { bass: false } });
    q.queue('x', 3, { send: 1 });
    expect(q.cancel('x')).toBe(true);
    expect(q.cancel('x')).toBe(false);
    expect(q.takeDue(16)).toEqual({ intensity: 0.5, pose: 0, layers: { hats: false, bass: false } });
  });

  it('takeAll empties the queue', () => {
    const q = new BarQueue();
    q.queue('a', 5, { pose: 2 });
    q.queue('b', 9, { send: 0.4 });
    expect(q.takeAll()).toEqual({ pose: 2, send: 0.4 });
    expect(q.takeAll()).toBeNull();
  });
});
