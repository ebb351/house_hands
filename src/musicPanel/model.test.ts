import { describe, expect, it } from 'vitest';
import { defaultControls } from '../music/controls';
import { queuedChord } from '../music/harmony';
import { leadNotes } from '../music/lead';
import { VARIANT_COUNT } from '../music/sequencer';
import { ownedTargets } from '../mapping/table';
import {
  actionTargets,
  applyAction,
  barBeat,
  bindingForCode,
  controlsForAction,
  fingerPattern,
  isTextEntry,
  KEY_BINDINGS,
  keyActionAllowed,
  LEAD_KEYS,
  LeadInput,
  leadNoteForHeight,
  leadSlotHeight,
  meterFill,
  padHeight,
  poseGrid,
  swingPercent,
  variantIndex,
  variantValue,
} from './model';

describe('key bindings', () => {
  it('has unique keys and covers the five layers, fill, four fingers, rest, transport and ten lead keys', () => {
    const codes = KEY_BINDINGS.map((b) => b.code);
    expect(new Set(codes).size).toBe(codes.length);
    const layers = KEY_BINDINGS.flatMap((b) => (b.action.type === 'layer' ? [b.action.layer] : []));
    expect(layers.sort()).toEqual(['bass', 'clap', 'hats', 'perc', 'shaker']);
    const bits = KEY_BINDINGS.flatMap((b) => (b.action.type === 'poseBit' ? [b.action.bit] : []));
    expect(bits.sort()).toEqual([0, 1, 2, 3]);
    expect(KEY_BINDINGS.filter((b) => b.action.type === 'lead')).toHaveLength(LEAD_KEYS);
    for (const t of ['transport', 'fill', 'rest']) expect(KEY_BINDINGS.some((b) => b.action.type === t)).toBe(true);
  });

  it('mirrors the hands: J K L ; are index..pinky, A S D F are shaker..hats, V is bass', () => {
    expect(bindingForCode('KeyJ')?.action).toEqual({ type: 'poseBit', bit: 0 });
    expect(bindingForCode('Semicolon')?.action).toEqual({ type: 'poseBit', bit: 3 });
    expect(bindingForCode('KeyA')?.action).toEqual({ type: 'layer', layer: 'shaker' });
    expect(bindingForCode('KeyF')?.action).toEqual({ type: 'layer', layer: 'hats' });
    expect(bindingForCode('KeyV')?.action).toEqual({ type: 'layer', layer: 'bass' });
    expect(bindingForCode('Digit1')?.action).toEqual({ type: 'lead', slot: 0 });
    expect(bindingForCode('Digit0')?.action).toEqual({ type: 'lead', slot: 9 });
    expect(bindingForCode('KeyQ')).toBeNull();
  });

  it('toggles layers and pose fingers, rests, nudges intensity and steps the variant', () => {
    const c = defaultControls();
    expect(controlsForAction(c, { type: 'layer', layer: 'perc' })).toEqual({ layers: { perc: true } });
    expect(applyAction(c, { type: 'layer', layer: 'bass' }).layers.bass).toBe(false);
    // pose 1 (I...) + middle -> 3 (IM..) -> - index -> 2 (.M..)
    let x = applyAction({ ...c, pose: 1 }, { type: 'poseBit', bit: 1 });
    expect(x.pose).toBe(3);
    x = applyAction(x, { type: 'poseBit', bit: 0 });
    expect(x.pose).toBe(2);
    expect(applyAction(x, { type: 'rest' }).pose).toBe(0);
    expect(applyAction({ ...c, pose: 0 }, { type: 'poseBit', bit: 3 }).pose).toBe(8);
    expect(applyAction({ ...c, intensity: 0.95 }, { type: 'intensity', delta: 0.1 }).intensity).toBe(1);
    expect(applyAction({ ...c, intensity: 0.5 }, { type: 'intensity', delta: -0.1 }).intensity).toBe(0.4);
    let v = { ...c, variant: 0 };
    const seen: number[] = [];
    for (let i = 0; i < VARIANT_COUNT + 1; i++) {
      seen.push(variantIndex(v.variant));
      v = applyAction(v, { type: 'variantNext' });
    }
    expect(seen).toEqual([...Array.from({ length: VARIANT_COUNT }, (_, i) => i), 0]);
    expect(controlsForAction(c, { type: 'transport' })).toBeNull();
    expect(controlsForAction(c, { type: 'fill' })).toBeNull();
    expect(controlsForAction(c, { type: 'lead', slot: 2 })).toBeNull();
  });

  it('variant values sit in the middle of their bucket', () => {
    for (let i = 0; i < VARIANT_COUNT; i++) expect(variantIndex(variantValue(i))).toBe(i);
    expect(variantValue(-1)).toBe(variantValue(VARIANT_COUNT - 1));
  });

  it('leaves text fields alone but not sliders and buttons', () => {
    expect(isTextEntry({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextEntry({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(isTextEntry({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntry({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextEntry({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isTextEntry({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe('lead input', () => {
  it('lead keys sit at the middle of ten equal slices', () => {
    expect(leadSlotHeight(0)).toBeCloseTo(0.05, 9);
    expect(leadSlotHeight(9)).toBeCloseTo(0.95, 9);
    expect(leadSlotHeight(42)).toBeCloseTo(0.95, 9);
  });

  it('every lead key plays a different, rising note in every mood', () => {
    for (let mood = 0; mood < 4; mood++) {
      const notes = Array.from({ length: LEAD_KEYS }, (_, i) => leadNoteForHeight({ key: 5, mood }, leadSlotHeight(i))?.note as number);
      for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1] as number);
    }
  });

  it('key down = on, last pressed wins, releasing falls back, all up = off', () => {
    const l = new LeadInput();
    expect(l.press('k2', 0.25)).toEqual({ leadOn: true, leadHeight: 0.25 });
    expect(l.press('k7', 0.75)).toEqual({ leadOn: true, leadHeight: 0.75 });
    expect(l.release('k7')).toEqual({ leadOn: true, leadHeight: 0.25 });
    expect(l.release('k7')).toBeNull();
    expect(l.release('k2')).toEqual({ leadOn: false });
    expect(l.active).toBe(false);
  });

  it('the pad follows the mouse while held', () => {
    const l = new LeadInput();
    expect(l.move('pad', 0.3)).toBeNull();
    l.press('pad', 0.3);
    expect(l.move('pad', 0.6)).toEqual({ leadOn: true, leadHeight: 0.6 });
    expect(l.releaseAll()).toEqual({ leadOn: false });
  });

  it('pad height: top = 1, bottom = 0, clamped', () => {
    expect(padHeight(100, 100, 200)).toBe(1);
    expect(padHeight(300, 100, 200)).toBe(0);
    expect(padHeight(200, 100, 200)).toBe(0.5);
    expect(padHeight(0, 100, 200)).toBe(1);
    expect(padHeight(999, 100, 200)).toBe(0);
  });

  it('shows the note a height selects, spelled for the key', () => {
    const notes = leadNotes(5, 1);
    expect(leadNoteForHeight({ key: 5, mood: 1 }, 0)?.note).toBe(notes[0]);
    expect(leadNoteForHeight({ key: 5, mood: 1 }, 1)?.note).toBe(notes[notes.length - 1]);
    // F minor pentatonic is written with flats: A♭, not G♯.
    const names = notes.map((_, i) => leadNoteForHeight({ key: 5, mood: 1 }, (i + 0.5) / notes.length)?.name);
    expect(names.some((n) => n?.startsWith('A♭'))).toBe(true);
  });
});

describe('poseGrid', () => {
  const c = { ...defaultControls(), pose: 3 };

  it('has the 15 poses plus rest, grouped 4 / 6 / 4 / 1 / 1 by family, ladder pose first', () => {
    const g = poseGrid(c, null);
    expect(g.map((x) => x.family)).toEqual(['home', 'away', 'tension', 'lift', 'rest']);
    expect(g.map((x) => x.cells.length)).toEqual([4, 6, 4, 1, 1]);
    const masks = g.flatMap((x) => x.cells.map((cell) => cell.mask)).sort((a, b) => a - b);
    expect(masks).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(g.slice(0, 4).map((x) => x.cells[0]?.fingers)).toEqual(['I...', 'IM..', 'IMR.', 'IMRP']);
    expect(g.flatMap((x) => x.cells).filter((cell) => cell.ladder)).toHaveLength(4);
  });

  it('names each pose with the chord the core gives in the current key, mood and colour', () => {
    for (const cell of poseGrid(c, null).flatMap((x) => x.cells)) {
      const expected = cell.mask === 0 ? 'rest' : queuedChord({ ...c, pose: cell.mask })?.name;
      expect(cell.chordName).toBe(expected);
    }
    const inA = poseGrid({ ...c, key: 9, mood: 3 }, null);
    expect(inA[0]?.cells[0]?.chordName).toBe(queuedChord({ key: 9, mood: 3, colour: c.colour, pose: 1 })?.name);
  });

  it('marks the queued pose and the sounding pose separately', () => {
    const cells = poseGrid(c, 1).flatMap((x) => x.cells);
    expect(cells.filter((x) => x.queued).map((x) => x.mask)).toEqual([3]);
    expect(cells.filter((x) => x.sounding).map((x) => x.mask)).toEqual([1]);
    expect(poseGrid(c, null).flatMap((x) => x.cells).some((x) => x.sounding)).toBe(false);
    expect(poseGrid({ ...c, pose: 0 }, 0).flatMap((x) => x.cells).filter((x) => x.sounding || x.queued).map((x) => x.mask)).toEqual([0]);
  });

  it('finger patterns', () => {
    expect(fingerPattern(0b1001)).toBe('I..P');
    expect(fingerPattern(0)).toBe('....');
  });
});

describe('readouts', () => {
  it('formats bar.beat, meters and swing', () => {
    expect(barBeat(0, 0)).toBe('1.1');
    expect(barBeat(11, 2)).toBe('12.3');
    expect(meterFill(0)).toBe(1);
    expect(meterFill(-30)).toBe(0.5);
    expect(meterFill(-Infinity)).toBe(0);
    expect(meterFill(-100)).toBe(0);
    expect(swingPercent(0)).toBe('50%');
    expect(swingPercent(1)).toBe('66.7%');
    expect(swingPercent(0.4)).toBe('56.7%');
  });
});

describe('keys while hands own controls', () => {
  const left = ownedTargets('left');
  const right = ownedTargets('right');
  const both = new Set([...left, ...right]);
  const actionOf = (code: string) => bindingForCode(code)!.action;

  it('no hand in frame: every key works', () => {
    for (const b of KEY_BINDINGS) expect(keyActionAllowed(b.action, new Set()), b.code).toBe(true);
  });

  it('left hand in frame: layer, fill, intensity and variant keys are ignored; chord, lead and transport keys work', () => {
    for (const code of ['KeyV', 'KeyF', 'KeyD', 'KeyS', 'KeyA', 'KeyG', 'KeyZ', 'KeyX', 'KeyC']) expect(keyActionAllowed(actionOf(code), left), code).toBe(false);
    for (const code of ['KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'KeyH', 'Digit1', 'Digit0', 'Space']) expect(keyActionAllowed(actionOf(code), left), code).toBe(true);
  });

  it('right hand in frame: pose, rest and lead keys are ignored; groove and transport keys work', () => {
    for (const code of ['KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'KeyH', 'Digit1', 'Digit5', 'Digit0']) expect(keyActionAllowed(actionOf(code), right), code).toBe(false);
    for (const code of ['KeyV', 'KeyG', 'KeyZ', 'KeyC', 'Space']) expect(keyActionAllowed(actionOf(code), right), code).toBe(true);
  });

  it('both hands: only transport', () => {
    const allowed = KEY_BINDINGS.filter((b) => keyActionAllowed(b.action, both)).map((b) => b.code);
    expect(allowed).toEqual(['Space']);
  });

  it('every action names targets the mapping table knows', () => {
    for (const b of KEY_BINDINGS) for (const t of actionTargets(b.action)) expect(both.has(t), `${b.code} ${t}`).toBe(true);
  });
});
