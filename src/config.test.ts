import { describe, expect, it } from 'vitest';
import { parseConfig, resolveMirror } from './config';
import { fileNameFromUrl } from './tracking/videoSource';

describe('parseConfig', () => {
  it('defaults to camera with no mirror override', () => {
    expect(parseConfig('')).toEqual({ videoUrl: null, mirror: null, captureSpeed: 1, captureAuto: false });
  });

  it('reads video and mirror params', () => {
    expect(parseConfig('?video=/test/hands.mp4&mirror=1')).toMatchObject({ videoUrl: '/test/hands.mp4', mirror: true });
    expect(parseConfig('?mirror=0')).toMatchObject({ videoUrl: null, mirror: false });
    expect(parseConfig('?video=%2Ftest%2Fa%20b.mp4')).toMatchObject({ videoUrl: '/test/a b.mp4', mirror: null });
  });

  it('ignores empty video and unknown mirror values', () => {
    expect(parseConfig('?video=&mirror=maybe')).toEqual({ videoUrl: null, mirror: null, captureSpeed: 1, captureAuto: false });
  });

  it('reads captureSpeed, defaulting to 1 for missing or invalid values and clamping extremes', () => {
    expect(parseConfig('?captureSpeed=0.1').captureSpeed).toBe(0.1);
    expect(parseConfig('?captureSpeed=2').captureSpeed).toBe(2);
    for (const v of ['', 'fast', '0', '-1', 'Infinity']) expect(parseConfig(`?captureSpeed=${v}`).captureSpeed, v).toBe(1);
    expect(parseConfig('?captureSpeed=0.0001').captureSpeed).toBe(0.01);
    expect(parseConfig('?captureSpeed=1000').captureSpeed).toBe(10);
  });

  it('reads captureAuto, default off', () => {
    expect(parseConfig('?captureAuto=1').captureAuto).toBe(true);
    expect(parseConfig('?captureAuto=0').captureAuto).toBe(false);
    expect(parseConfig('?captureAuto=yes').captureAuto).toBe(false);
    expect(parseConfig('').captureAuto).toBe(false);
  });
});

describe('resolveMirror', () => {
  it('uses the source default unless overridden', () => {
    expect(resolveMirror(null, true)).toBe(true);
    expect(resolveMirror(null, false)).toBe(false);
    expect(resolveMirror(false, true)).toBe(false);
    expect(resolveMirror(true, false)).toBe(true);
  });
});

describe('fileNameFromUrl', () => {
  it('takes the last path segment without query or hash', () => {
    expect(fileNameFromUrl('/test/hands.mp4')).toBe('hands.mp4');
    expect(fileNameFromUrl('https://x.test/a/my%20clip.webm?v=2#t=3')).toBe('my clip.webm');
  });
});
