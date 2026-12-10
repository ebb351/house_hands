import { describe, expect, it } from 'vitest';
import { encodeWav } from './wav';

function str(v: DataView, off: number, len: number): string {
  return String.fromCharCode(...Array.from({ length: len }, (_, i) => v.getUint8(off + i)));
}

describe('encodeWav', () => {
  it('writes a 16-bit stereo PCM file with a correct header and interleaved samples', () => {
    const l = new Float32Array([0, 0.5, -0.5, 1]);
    const r = new Float32Array([1, -1, 2, -2]);
    const buf = encodeWav([l, r], 48000);
    const v = new DataView(buf);
    expect(buf.byteLength).toBe(44 + 4 * 2 * 2);
    expect(str(v, 0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(buf.byteLength - 8);
    expect(str(v, 8, 4)).toBe('WAVE');
    expect(str(v, 12, 4)).toBe('fmt ');
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(48000 * 4);
    expect(v.getUint16(32, true)).toBe(4);
    expect(v.getUint16(34, true)).toBe(16);
    expect(str(v, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(16);
    const samples = Array.from({ length: 8 }, (_, i) => v.getInt16(44 + i * 2, true));
    // L0 R0 L1 R1 ...; out-of-range values are clamped.
    expect(samples).toEqual([0, 32767, 16384, -32768, -16384, 32767, 32767, -32768]);
  });

  it('writes 32-bit float without clamping', () => {
    const buf = encodeWav([new Float32Array([1.5, -0.25])], 44100, { format: 'float32' });
    const v = new DataView(buf);
    expect(v.getUint16(20, true)).toBe(3);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint16(34, true)).toBe(32);
    expect(v.getFloat32(44, true)).toBe(1.5);
    expect(v.getFloat32(48, true)).toBe(-0.25);
  });
});
