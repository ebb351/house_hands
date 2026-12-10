import { describe, expect, it } from 'vitest';
import { captureKey, describeSave, isOpenKey } from './controller';
import { describeCapture, fingerDiagram, PRIVACY_LINE, screenSide, type OverlayContext } from './overlay';
import { CaptureSession, LEAD_IN_MS, MIN_WAIT_MS } from './session';
import { CAPTURE_STEPS } from './steps';

const seen: OverlayContext = { handSeen: true, mirrored: true };
const T0 = 1000;

function session() {
  const s = new CaptureSession(CAPTURE_STEPS, { startMs: T0 });
  s.press('start', T0 + MIN_WAIT_MS);
  return { s, t: T0 + MIN_WAIT_MS };
}

describe('capture overlay model', () => {
  it('intro waits for a key, keeps the privacy line and lists the keys', () => {
    const s = new CaptureSession(CAPTURE_STEPS, { startMs: T0 });
    const m = describeCapture(s.viewAt(T0 + 60_000), seen)!;
    expect(m.mode).toBe('intro');
    expect(m.privacy).toBe(true);
    expect(PRIVACY_LINE).toContain('No video or images');
    expect(m.prompt).toContain('SPACE, ENTER or C');
    for (const k of ['SPACE', 'ENTER', 'BACKSPACE', 'ESC']) expect(m.keys).toContain(k);
    expect(m.counter).toContain(`${CAPTURE_STEPS.length} steps`);
    expect(m.countdown).toBeNull();
  });

  it('review shows the step, the diagram and what to press, without a timer', () => {
    const { s, t } = session();
    const m = describeCapture(s.viewAt(t + 600_000), seen)!;
    expect(m).toMatchObject({ mode: 'review', counter: `Step 1 of ${CAPTURE_STEPS.length}`, hand: 'YOUR RIGHT HAND', arrow: 'right', remaining: 0, note: '' });
    expect(m.prompt).toContain('press SPACE, ENTER or C');
    expect(m.diagram?.map((b) => b.label).join('')).toBe('TIMRP');
  });

  it('lead-in counts down 3, 2, 1 with the instruction still shown, then RECORDING', () => {
    const { s, t } = session();
    const t1 = t + 1000;
    s.press('start', t1);
    const at = (dt: number) => describeCapture(s.viewAt(t1 + dt), seen)!;
    expect(at(0)).toMatchObject({ mode: 'leadin', countdown: 3, instruction: CAPTURE_STEPS[0]!.instruction });
    expect(at(LEAD_IN_MS / 2).countdown).toBe(2);
    expect(at(LEAD_IN_MS - 1).countdown).toBe(1);
    const hold = at(LEAD_IN_MS + 10);
    expect(hold).toMatchObject({ mode: 'hold', banner: 'RECORDING', countdown: null, warnHand: false });
    expect(hold.hint).toContain('tilt and turn');
  });

  it('warns prominently when the hand is not seen during the lead-in or recording, not while reading', () => {
    const { s, t } = session();
    const lost: OverlayContext = { handSeen: false, mirrored: true };
    expect(describeCapture(s.viewAt(t + 10), lost)!.warnHand).toBe(false);
    s.press('start', t + 1000);
    expect(describeCapture(s.viewAt(t + 1100), lost)!.warnHand).toBe(true);
    expect(describeCapture(s.viewAt(t + 1000 + LEAD_IN_MS + 100), lost)!.warnHand).toBe(true);
  });

  it('confirms the previous step and offers to keep an existing take', () => {
    const { s, t } = session();
    s.press('start', t + 1000);
    const end = t + 1000 + LEAD_IN_MS + CAPTURE_STEPS[0]!.holdMs;
    s.advance(end);
    expect(describeCapture(s.viewAt(end), seen)!.note).toContain('Step 1 recorded');
    s.press('back', end + 500);
    expect(describeCapture(s.viewAt(end + 500), seen)!.note).toContain('already recorded');
    s.press('escape', end + 600);
    const c = describeCapture(s.viewAt(end + 600), seen)!;
    expect(c.mode).toBe('confirm');
    expect(c.prompt).toContain('ESC again discards all 1 recorded step');
  });

  it('motion steps have no diagram and no tilt request', () => {
    const idx = CAPTURE_STEPS.findIndex((x) => x.kind === 'motion');
    const s = new CaptureSession(CAPTURE_STEPS, { startMs: 0, auto: true, speed: 0.01 });
    let t = 0;
    while (s.viewAt(t).stepIndex !== idx || s.viewAt(t).status !== 'hold') s.advance((t += 1));
    const m = describeCapture(s.viewAt(t), { handSeen: true, mirrored: true })!;
    expect(m.diagram).toBeNull();
    expect(m.hint).not.toContain('tilt');
    expect(m.hand).toBe('YOUR LEFT HAND');
  });

  it('hand arrows follow the mirroring of the source', () => {
    expect(screenSide('right', true)).toBe('right');
    expect(screenSide('left', true)).toBe('left');
    expect(screenSide('right', false)).toBe('left');
    expect(screenSide('left', false)).toBe('right');
    expect(screenSide('right', null)).toBeNull();
    const { s, t } = session();
    expect(describeCapture(s.viewAt(t), { handSeen: true, mirrored: false })!.arrow).toBe('left');
  });

  it('finger diagram: filled = up, "any" for not asserted, thumb on the outside of each hand', () => {
    const right = fingerDiagram([null, true, false, true, false], 'right');
    expect(right.map((b) => `${b.label}:${b.state}`)).toEqual(['T:any', 'I:up', 'M:down', 'R:up', 'P:down']);
    expect(fingerDiagram([true, false, false, false, false], 'left').map((b) => b.label).join('')).toBe('PRMIT');
  });

  it('nothing to show once done or cancelled', () => {
    const s = new CaptureSession(CAPTURE_STEPS, { startMs: T0 });
    s.press('escape', T0 + 1);
    expect(describeCapture(s.viewAt(T0 + 2), seen)).toBeNull();
  });
});

describe('capture keys', () => {
  const k = (key: string, mods: Partial<KeyboardEvent> = {}) => captureKey({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods });

  it('maps Space, Enter and C to start, Backspace to back, Right to forward, Esc to escape', () => {
    expect([' ', 'Enter', 'c', 'C'].map((x) => k(x))).toEqual(['start', 'start', 'start', 'start']);
    expect(k('Backspace')).toBe('back');
    expect(k('ArrowRight')).toBe('forward');
    expect(k('Escape')).toBe('escape');
    expect(k('x')).toBeNull();
    expect(k('ArrowLeft')).toBeNull();
  });

  it('leaves modified keys alone (Cmd+C, Ctrl+Enter)', () => {
    expect(k('c', { metaKey: true })).toBeNull();
    expect(k('Enter', { ctrlKey: true })).toBeNull();
  });

  it('opens on Shift+C only (plain C is the music panel next-variant key)', () => {
    const o = (code: string, mods: Partial<KeyboardEvent> = {}) => isOpenKey({ code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
    expect(o('KeyC', { shiftKey: true })).toBe(true);
    expect(o('KeyC')).toBe(false);
    expect(o('KeyC', { shiftKey: true, metaKey: true })).toBe(false);
    expect(o('KeyV', { shiftKey: true })).toBe(false);
  });
});

describe('save result text', () => {
  it('says where the file went', () => {
    expect(describeSave({ via: 'server', path: 'recordings/capture-x.json' }, 10).text).toContain('recordings/capture-x.json');
    const dl = describeSave({ via: 'download', fileName: 'capture-x.json', serverError: 'HTTP 404' }, 10);
    expect(dl.text).toContain('Downloads');
    expect(dl.text).toContain('HTTP 404');
    expect(describeSave({ via: 'failed', error: 'boom' }, 10).kind).toBe('error');
  });
});
