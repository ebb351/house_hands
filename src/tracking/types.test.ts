import { HandLandmarker } from '@mediapipe/tasks-vision';
import { describe, expect, it } from 'vitest';
import { HAND_CONNECTIONS } from './types';

describe('HAND_CONNECTIONS', () => {
  it('matches MediaPipe', () => {
    const mp = HandLandmarker.HAND_CONNECTIONS.map((c) => [c.start, c.end]);
    expect(HAND_CONNECTIONS.map((c) => [...c])).toEqual(mp);
  });
});
