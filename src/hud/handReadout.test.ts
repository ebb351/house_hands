import { describe, expect, it } from 'vitest';
import { defaultControls, type MusicControls } from '../music/controls';
import { Sequencer } from '../music/sequencer';
import type { SequencerStatus } from '../music/types';
import { chordLabel, fingerTags, formatHandReadout, formatHz, grooveFilterLabel, hudHandState, hudReadout, layerLetters, READOUT_LINES, transportReadout } from './handReadout';

const active = { state: 'active', owned: true, decay: null } as const;
const decaying = { state: 'decaying', owned: true, decay: { mode: 'bar', bar: 3, progress: 0.4 } } as const;

function statusFor(c: MusicControls, steps = 1): SequencerStatus {
  const seq = new Sequencer();
  let s: SequencerStatus | null = null;
  for (let i = 0; i < steps; i++) s = seq.advance(i, c).status;
  return s!;
}

describe('hand readout', () => {
  it('left: layers, intensity, variant, filter', () => {
    const c: MusicControls = { ...defaultControls(), layers: { bass: true, hats: true, clap: true, perc: false, shaker: false }, intensity: 0.62, variant: 0.3, grooveFilter: -0.3 };
    const r = formatHandReadout('left', active, c, null);
    expect(r.title).toBe('LEFT   ACTIVE');
    expect(r.lines).toEqual(['LAYERS    K B H C', 'INTENSITY 62', 'VARIANT   skippy', 'FILTER    LP 30']);
    expect(r.dim).toBe(false);
  });

  it('right: chord (sounding ▸ queued), voicing, cutoff, rhythm, send, riff', () => {
    const c: MusicControls = { ...defaultControls(), pose: 1, voicingHeight: 0.55, chordCutoff: 0.5, stabPad: 0.3, send: 0.4 };
    const status = statusFor(c);
    const r = formatHandReadout('right', decaying, { ...c, pose: 3 }, status);
    expect(r.state).toBe('DECAY');
    expect(r.lines[0]).toBe('CHORD   Fm9 ▸ B♭m9');
    expect(r.lines.slice(1, 5)).toEqual(['VOICING 55', 'CUTOFF  1.3 kHz', 'RHYTHM  long stabs', 'SEND    40']);
    expect(r.lines[5]).toBe('RIFF    off');
    expect(r.lines.length).toBeLessThanOrEqual(READOUT_LINES - 1);
  });

  it('same pose sounding and queued shows one chord; stopped shows the queued one', () => {
    const c = { ...defaultControls(), pose: 1 };
    expect(chordLabel(c, statusFor(c))).toBe('Fm9');
    expect(chordLabel({ ...c, pose: 0 }, null)).toBe('rest');
  });

  it('riff: its density while on, plus the note it last played while running', () => {
    const c = { ...defaultControls(), leadOn: true, riffDensity: 0.9 };
    expect(formatHandReadout('right', active, c, null).lines[5]).toBe('RIFF    busy');
    const s = statusFor(c, 4);
    expect(s.leadNote).not.toBeNull();
    expect(formatHandReadout('right', active, c, s).lines[5]).toMatch(/^RIFF {4}busy [A-G][♭♯]?\d$/);
  });

  it('a hand not in control reads — and is dimmed', () => {
    const r = formatHandReadout('right', { state: 'absent', owned: false, decay: null }, defaultControls(), null);
    expect(r.state).toBe('—');
    expect(r.dim).toBe(true);
    expect(formatHandReadout('left', null, defaultControls(), null).state).toBe('—');
  });

  it('helpers', () => {
    expect(formatHz(350.4)).toBe('350 Hz');
    expect(formatHz(1234)).toBe('1.2 kHz');
    expect(grooveFilterLabel(0.03)).toBe('off');
    expect(grooveFilterLabel(0.2)).toBe('HP 20');
    expect(layerLetters({ layers: { bass: false, hats: false, clap: false, perc: true, shaker: true } })).toBe('K P S');
  });
});

describe('HUD readout (phase 5)', () => {
  it('left: every mapped gesture has a row; layers as lit letters, gauges for continuous values', () => {
    const c: MusicControls = { ...defaultControls(), layers: { bass: true, hats: false, clap: true, perc: false, shaker: true }, intensity: 0.62, variant: 0.3, grooveFilter: -0.3 };
    const r = hudReadout('left', active, c, null);
    expect(r).toMatchObject({ hand: 'L', role: 'GROOVE', state: 'ACTIVE', decay: null });
    expect(r.rows.map((x) => x.label)).toEqual(['LAYERS', 'INTENSITY', 'VARIANT', 'FILTER', 'FILL']);
    expect(r.rows[0]!.segments).toEqual([
      { text: 'K', on: true },
      { text: 'B', on: true },
      { text: 'H', on: false },
      { text: 'C', on: true },
      { text: 'P', on: false },
      { text: 'S', on: true },
    ]);
    expect(r.rows[1]).toMatchObject({ value: '62', gauge: { value: 0.62 } });
    expect(r.rows[2]).toMatchObject({ value: 'SKIPPY', gauge: { cells: 4 } });
    expect(r.rows[3]).toMatchObject({ value: 'LP 30', gauge: { value: -0.3, signed: true } });
    expect(r.rows[4]).toMatchObject({ value: 'FLICK', lit: false });
  });

  it('right: chord with the queued chord, voicing, cutoff, rhythm, send, riff', () => {
    const c: MusicControls = { ...defaultControls(), pose: 1, voicingHeight: 0.55, chordCutoff: 0.5, stabPad: 0.3, send: 0.4 };
    const status = statusFor(c);
    const r = hudReadout('right', decaying, { ...c, pose: 3, leadOn: true }, status);
    expect(r).toMatchObject({ hand: 'R', role: 'HARMONY', state: 'DECAY', decay: 0.4 });
    expect(r.rows.map((x) => x.label)).toEqual(['CHORD', 'VOICING', 'CUTOFF', 'RHYTHM', 'SEND', 'RIFF']);
    expect(r.rows[0]!.value).toBe('Fm9 ▸ B♭m9');
    expect(r.rows[2]).toMatchObject({ value: '1.3 KHZ', gauge: { value: 0.5 } });
    expect(r.rows[3]!.value).toBe('LONG STABS');
    expect(r.rows[5]).toMatchObject({ value: 'MEDIUM', lit: true, gauge: { value: 0.5, cells: 3 } });
    expect(hudReadout('right', active, { ...c, riffDensity: 0 }, status).rows[5]).toMatchObject({ value: 'OFF', lit: false, gauge: { cells: 3 } });
  });

  it('state tags: ACTIVE, DECAY, OVERRIDE (hand in frame, keyboard override on), OUT', () => {
    expect(hudHandState(active, false)).toBe('ACTIVE');
    expect(hudHandState(decaying, false)).toBe('DECAY');
    expect(hudHandState({ state: 'active', owned: false, decay: null }, true)).toBe('OVERRIDE');
    expect(hudHandState({ state: 'absent', owned: false, decay: null }, true)).toBe('OUT');
    expect(hudHandState(null, false)).toBe('OUT');
  });

  it('fingertip tags: left = layer letters lit when on; right = pose fingers, thumb RIFF', () => {
    const c: MusicControls = { ...defaultControls(), layers: { bass: false, hats: true, clap: false, perc: true, shaker: false }, pose: 0b1010, leadOn: true };
    expect(fingerTags('left', c)).toEqual({
      thumb: { label: 'B', lit: false },
      index: { label: 'H', lit: true },
      middle: { label: 'C', lit: false },
      ring: { label: 'P', lit: true },
      pinky: { label: 'S', lit: false },
    });
    const r = fingerTags('right', c);
    expect([r.index.lit, r.middle.lit, r.ring.lit, r.pinky.lit]).toEqual([false, true, false, true]);
    expect(r.thumb).toEqual({ label: 'RIFF', lit: true });
  });

  it('transport readout: bar.beat, BPM, key and mood in producer language', () => {
    const c = { ...defaultControls(), pose: 1 };
    const s = statusFor(c, 21);
    expect(transportReadout(c, s, true)).toEqual(['▶ 2.2', '122 BPM', 'F DARK']);
    expect(transportReadout({ ...c, mood: 2 }, null, false)).toEqual(['■ -.-', '122 BPM', 'F WARM']);
    const all = [0, 1, 2, 3].map((mood) => transportReadout({ ...c, mood }, null, false).join(' '));
    for (const t of all) expect(t).not.toMatch(/DORIAN|PHRYGIAN|AEOLIAN|MIXOLYDIAN/);
  });
});
