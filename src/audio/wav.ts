// WAV encoding (pure; the Blob helper is the only browser-facing part).

export interface WavOptions {
  /** 16-bit PCM (default, clamped to full scale) or 32-bit float (keeps overs, for analysis). */
  format?: 'pcm16' | 'float32';
}

/** Interleaved RIFF/WAVE file of the given channels (equal lengths). */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number, opts: WavOptions = {}): ArrayBuffer {
  const float = opts.format === 'float32';
  const numCh = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const bytesPerSample = float ? 4 : 2;
  const blockAlign = numCh * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, float ? 3 : 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bytesPerSample * 8, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      const x = channels[c]?.[i] ?? 0;
      if (float) {
        v.setFloat32(off, x, true);
        off += 4;
      } else {
        const s = Math.max(-1, Math.min(1, x));
        v.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
        off += 2;
      }
    }
  }
  return buf;
}

/** Channels of an AudioBuffer as Float32Arrays. */
export function bufferChannels(buffer: AudioBuffer): Float32Array[] {
  const out: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) out.push(buffer.getChannelData(c));
  return out;
}

/** An AudioBuffer as a WAV Blob (browser). */
export function wavBlob(buffer: AudioBuffer, opts: WavOptions = {}): Blob {
  return new Blob([encodeWav(bufferChannels(buffer), buffer.sampleRate, opts)], { type: 'audio/wav' });
}
