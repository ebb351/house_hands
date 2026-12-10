import { describe, expect, it } from 'vitest';
import { makeHand } from '../features/testing/syntheticHand';
import type { HandFrame } from '../tracking/types';
import { captureFileName, CaptureFormatError, decodeFrame, encodeFrame, parseCaptureFile, round5 } from './format';

const minimal = () => ({
  format: 'gesture-synth-capture',
  version: 2,
  createdAt: '2026-12-09T10:00:00.000Z',
  speed: 1,
  steps: [{ id: 'a', hand: 'right', kind: 'chord', instruction: '', fingers: null, tilt: false, holdMs: 1 }],
  schedule: [{ step: 'a', phase: 'hold', startMs: 0, endMs: 1 }],
  frames: [] as unknown[],
});

describe('capture format', () => {
  it('rounds to 5 decimals', () => {
    expect(round5(0.123456789)).toBe(0.12346);
    expect(round5(-1.000004)).toBe(-1);
    expect(round5(1234.5678912)).toBe(1234.56789);
  });

  it('encode/decode keeps every field to 5 decimals', () => {
    const frame: HandFrame = { timestamp: 1234.5678912, mediaTime: 0.1234567, mirrored: true, hands: [makeHand({}, { rollDeg: 33 })] };
    const enc = encodeFrame(frame, 16 / 9, 'step', 'hold');
    expect(enc).toMatchObject({ step: 'step', phase: 'hold', timestamp: 1234.56789, mediaTime: 0.12346, aspect: 1.77778 });
    expect(enc.hands[0]!.landmarks).toHaveLength(21);
    expect(enc.hands[0]!.landmarks[0]).toHaveLength(3);
    const dec = decodeFrame(JSON.parse(JSON.stringify(enc)));
    expect(dec.mirrored).toBe(true);
    expect(dec.hands[0]!.handedness).toBe('right');
    dec.hands[0]!.landmarks.forEach((p, i) => {
      const q = frame.hands[0]!.landmarks[i]!;
      expect(Math.abs(p.x - q.x)).toBeLessThanOrEqual(5e-6);
      expect(Math.abs(p.z - q.z)).toBeLessThanOrEqual(5e-6);
    });
    dec.hands[0]!.worldLandmarks.forEach((p, i) => expect(Math.abs(p.y - frame.hands[0]!.worldLandmarks[i]!.y)).toBeLessThanOrEqual(5e-6));
  });

  it('file name is capture-YYYYMMDD-HHMMSS.json in local time', () => {
    expect(captureFileName(new Date(2026, 11, 9, 7, 5, 3))).toBe('capture-20261209-070503.json');
    expect(captureFileName(new Date(2027, 0, 31, 23, 59, 59))).toBe('capture-20270131-235959.json');
  });

  it('parseCaptureFile accepts a valid file and rejects malformed ones', () => {
    const ok = minimal();
    ok.frames.push(JSON.parse(JSON.stringify(encodeFrame({ timestamp: 1, mediaTime: 0, mirrored: false, hands: [makeHand()] }, 1, 'a', 'hold'))));
    expect(parseCaptureFile(ok).frames).toHaveLength(1);
    // Version 1 (timer paced, steps with readyMs) is still readable.
    expect(parseCaptureFile({ ...ok, version: 1 }).version).toBe(1);

    const bad: Array<[string, (f: ReturnType<typeof minimal>) => unknown]> = [
      ['not an object', () => [1, 2]],
      ['format', (f) => ({ ...f, format: 'other' })],
      ['version', (f) => ({ ...f, version: 3 })],
      ['steps', (f) => ({ ...f, steps: [{ id: 'a' }] })],
      ['unknown step', (f) => ({ ...f, frames: [{ ...(ok.frames[0] as object), step: 'zzz' }] })],
      ['bad phase', (f) => ({ ...f, frames: [{ ...(ok.frames[0] as object), phase: 'intro' }] })],
      ['bad landmark', (f) => ({ ...f, frames: [{ ...(ok.frames[0] as object), hands: [{ handedness: 'left', score: 1, landmarks: [[1, 2]], worldLandmarks: [] }] }] })],
    ];
    for (const [name, make] of bad) expect(() => parseCaptureFile(make(minimal())), name).toThrow(CaptureFormatError);
  });
});
