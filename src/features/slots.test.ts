import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_CONFIG } from './config';
import { assignSlots, dedupeDetections, nextMismatchMs, shouldMoveSlot, type SlotDetection, type SlotTrack } from './slots';

const CFG = DEFAULT_FEATURE_CONFIG.slots;
const ASPECT = 16 / 9;
const ctx = (tMs = 1033, mirrored = true) => ({ tMs, aspect: ASPECT, mirrored });
const track = (x: number, y: number, lastSeenMs = 1000, size = 0.15): SlotTrack => ({ x, y, size, lastSeenMs });
const det = (handedness: 'left' | 'right', x: number, y: number): SlotDetection => ({ handedness, x, y });

describe('assignSlots', () => {
  it('new hands go to the slot of their label', () => {
    const a = assignSlots({ left: null, right: null }, [det('right', 1.2, 0.5), det('left', 0.4, 0.5)], ctx(), CFG);
    expect(a.left).toEqual({ detection: 1, continuous: false });
    expect(a.right).toEqual({ detection: 0, continuous: false });
  });

  it('a one-frame label flip does not move a tracked hand', () => {
    const tracks = { left: null, right: track(1.2, 0.5) };
    const a = assignSlots(tracks, [det('left', 1.21, 0.5)], ctx(), CFG);
    expect(a.right).toEqual({ detection: 0, continuous: true });
    expect(a.left).toBeNull();
  });

  it('a label flip on a fast-moving hand (near the edge of the gate) still stays', () => {
    const tracks = { left: null, right: track(1.2, 0.5) };
    // Gate at 33 ms: 0.15 * (0.5 + 40 * 0.033) = 0.273 fh.
    const a = assignSlots(tracks, [det('left', 1.2 + 0.26, 0.5)], ctx(), CFG);
    expect(a.right?.continuous).toBe(true);
  });

  it('two hands with the same label get one slot each, by position continuity', () => {
    const tracks = { left: track(0.5, 0.5), right: track(1.3, 0.5) };
    const dets = [det('right', 1.31, 0.52), det('right', 0.51, 0.49)];
    const a = assignSlots(tracks, dets, ctx(), CFG);
    expect(a.left).toEqual({ detection: 1, continuous: true });
    expect(a.right).toEqual({ detection: 0, continuous: true });
  });

  it('a second hand with the same label as the tracked one goes to the free slot', () => {
    const tracks = { left: null, right: track(1.3, 0.5) };
    const dets = [det('right', 0.4, 0.5), det('right', 1.3, 0.5)];
    const a = assignSlots(tracks, dets, ctx(), CFG);
    expect(a.right).toEqual({ detection: 1, continuous: true });
    expect(a.left).toEqual({ detection: 0, continuous: false });
  });

  it('two new hands with the same label are split by screen side (selfie view: left hand on the left)', () => {
    const dets = [det('left', 1.4, 0.5), det('left', 0.3, 0.5)];
    const mirrored = assignSlots({ left: null, right: null }, dets, ctx(1033, true), CFG);
    expect(mirrored.left?.detection).toBe(1);
    expect(mirrored.right?.detection).toBe(0);
    const unmirrored = assignSlots({ left: null, right: null }, dets, ctx(1033, false), CFG);
    expect(unmirrored.left?.detection).toBe(0);
    expect(unmirrored.right?.detection).toBe(1);
  });

  it('hands crossing over keep their slots while labels agree with continuity', () => {
    let left = track(0.8, 0.5);
    let right = track(1.0, 0.5);
    for (let i = 1; i <= 10; i++) {
      const t = 1000 + i * 33;
      const lx = 0.8 + i * 0.03;
      const rx = 1.0 - i * 0.03;
      // Labels swap halfway (as a confused classifier might when hands overlap).
      const dets = [det(i > 5 ? 'left' : 'right', rx, 0.5), det(i > 5 ? 'right' : 'left', lx, 0.5)];
      const a = assignSlots({ left, right }, dets, ctx(t), CFG);
      expect(a.left?.detection, `frame ${i}`).toBe(1);
      expect(a.right?.detection, `frame ${i}`).toBe(0);
      left = track(lx, 0.5, t);
      right = track(rx, 0.5, t);
    }
  });

  it('an implausible jump continues the same-label track but is flagged as not continuous', () => {
    const tracks = { left: null, right: track(1.3, 0.5) };
    const a = assignSlots(tracks, [det('right', 0.3, 0.2)], ctx(), CFG);
    expect(a.right).toEqual({ detection: 0, continuous: false });
    expect(a.left).toBeNull();
  });

  it('a far-away detection with the other label starts a new track instead of stealing', () => {
    const tracks = { left: null, right: track(1.3, 0.5) };
    const a = assignSlots(tracks, [det('left', 0.3, 0.5)], ctx(), CFG);
    expect(a.left).toEqual({ detection: 0, continuous: false });
    expect(a.right).toBeNull();
  });

  it('the gate grows with the time since the track was last seen (dropout)', () => {
    const tracks = { left: null, right: track(1.0, 0.5, 1000) };
    const d = [det('right', 1.4, 0.5)];
    expect(assignSlots(tracks, d, ctx(1033), CFG).right?.continuous).toBe(false);
    expect(assignSlots(tracks, d, ctx(1140), CFG).right?.continuous).toBe(true);
  });

  it('drops extra detections beyond two', () => {
    const dets = [det('left', 0.3, 0.5), det('right', 1.4, 0.5), det('right', 1.0, 0.2)];
    const a = assignSlots({ left: null, right: null }, dets, ctx(), CFG);
    expect(a.left).not.toBeNull();
    expect(a.right).not.toBeNull();
  });

  it('no detections, no assignment', () => {
    expect(assignSlots({ left: track(0.5, 0.5), right: null }, [], ctx(), CFG)).toEqual({ left: null, right: null });
  });
});

describe('slot correction', () => {
  it('accumulates mismatch time and clears it on a matching label', () => {
    let m = 0;
    m = nextMismatchMs(m, 'right', 'left', 33);
    m = nextMismatchMs(m, 'right', 'left', 33);
    expect(m).toBe(66);
    expect(nextMismatchMs(m, 'right', 'right', 33)).toBe(0);
  });

  it('moves only after correctionMs and only into a free slot', () => {
    expect(shouldMoveSlot(CFG.correctionMs - 1, false, CFG)).toBe(false);
    expect(shouldMoveSlot(CFG.correctionMs, false, CFG)).toBe(true);
    expect(shouldMoveSlot(CFG.correctionMs * 10, true, CFG)).toBe(false);
  });
});

describe('dedupeDetections', () => {
  it('drops the lower-score copy of a hand reported twice', () => {
    const dets = [
      { x: 1.0, y: 0.5, size: 0.15, score: 0.8 },
      { x: 1.02, y: 0.51, size: 0.15, score: 0.95 },
    ];
    expect(dedupeDetections(dets, CFG)).toEqual([1]);
  });

  it('keeps two separate hands, even when close', () => {
    const dets = [
      { x: 1.0, y: 0.5, size: 0.15, score: 0.8 },
      { x: 1.0 + 0.15, y: 0.5, size: 0.15, score: 0.95 },
    ];
    expect(dedupeDetections(dets, CFG)).toEqual([0, 1]);
  });
});
