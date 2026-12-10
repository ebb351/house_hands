// Guided-capture overlay: a pure view model (tested) and a small DOM view.

import type { CaptureView } from './session';
import type { FingerExpectation } from './steps';

export const PRIVACY_LINE = 'Only hand landmark positions are recorded. No video or images are saved.';
export const START_KEYS = 'SPACE, ENTER or C';
export const KEY_LIST =
  'SPACE / ENTER / C: start the step  ·  BACKSPACE: back one step to redo it  ·  →: skip a step already recorded  ·  ESC: cancel';

export interface DiagramBox {
  label: 'T' | 'I' | 'M' | 'R' | 'P';
  state: 'up' | 'down' | 'any';
}

export type OverlayMode = 'intro' | 'review' | 'leadin' | 'hold' | 'confirm';

export interface OverlayModel {
  mode: OverlayMode;
  banner: string;
  counter: string;
  /** e.g. "YOUR RIGHT HAND"; empty when no step. */
  hand: string;
  /** Side of the screen the hand appears on (depends on mirroring); null when unknown. */
  arrow: 'left' | 'right' | null;
  instruction: string;
  /** What to press or do now. */
  prompt: string;
  /** Confirmation of the previous step, or that this step is already recorded. */
  note: string;
  /** Extra instruction while recording (tilt, keep going). */
  hint: string;
  /** Key reference line. */
  keys: string;
  privacy: boolean;
  diagram: DiagramBox[] | null;
  /** Fraction of the lead-in or hold still to go, 1..0 (0 when waiting). */
  remaining: number;
  secondsLeft: number;
  /** 3, 2, 1 during the lead-in, else null. */
  countdown: number | null;
  /** Expected hand detected in the latest frame; null when unknown. */
  handSeen: boolean | null;
  /** Show HAND NOT SEEN prominently (lead-in or recording without the hand). */
  warnHand: boolean;
}

export interface OverlayContext {
  handSeen: boolean | null;
  /** Whether the current source is displayed mirrored; null before the first frame. */
  mirrored: boolean | null;
}

const LABELS = ['T', 'I', 'M', 'R', 'P'] as const;

/**
 * Finger boxes in the order the owner sees their own hand, palm toward the
 * camera: thumb on the left for the right hand, on the right for the left hand.
 */
export function fingerDiagram(fingers: FingerExpectation, hand: 'left' | 'right'): DiagramBox[] {
  const boxes = LABELS.map((label, i) => {
    const f = fingers[i];
    return { label, state: f === null || f === undefined ? 'any' : f ? 'up' : 'down' } as DiagramBox;
  });
  return hand === 'right' ? boxes : boxes.reverse();
}

/** Screen side of the owner's hand: mirrored (selfie) view keeps sides, an unmirrored one swaps them. */
export function screenSide(hand: 'left' | 'right', mirrored: boolean | null): 'left' | 'right' | null {
  if (mirrored === null) return null;
  if (mirrored) return hand;
  return hand === 'left' ? 'right' : 'left';
}

const minutes = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${Math.round(ms / 1000)} s`);

export function describeCapture(view: CaptureView, ctx: OverlayContext): OverlayModel | null {
  const remaining = view.phaseDurationMs > 0 ? Math.max(0, 1 - view.phaseElapsedMs / view.phaseDurationMs) : 0;
  const leftMs = Math.max(0, view.phaseDurationMs - view.phaseElapsedMs);
  const empty = {
    hand: '',
    arrow: null,
    note: '',
    hint: '',
    privacy: false,
    diagram: null,
    remaining,
    secondsLeft: leftMs / 1000,
    countdown: null,
    handSeen: null,
    warnHand: false,
  };
  if (view.status === 'intro') {
    return {
      ...empty,
      mode: 'intro',
      banner: 'GUIDED CAPTURE',
      counter: `${view.stepCount} steps, ${minutes(view.totalHoldMs)} of recording`,
      instruction: 'Each step waits for you. Read it, get your hand into position, then press a start key. Recording begins after a 3-2-1 countdown.',
      prompt: view.auto ? 'Auto mode: starting by itself.' : `Press ${START_KEYS} to begin.`,
      keys: KEY_LIST,
      privacy: true,
    };
  }
  const step = view.step;
  if (!step || view.status === 'done' || view.status === 'cancelled') return null;
  const atStep = {
    counter: `Step ${view.stepIndex + 1} of ${view.stepCount}`,
    hand: `YOUR ${step.hand.toUpperCase()} HAND`,
    arrow: screenSide(step.hand, ctx.mirrored),
    instruction: step.instruction,
    diagram: step.fingers ? fingerDiagram(step.fingers, step.hand) : null,
    handSeen: ctx.handSeen,
  };
  if (view.status === 'confirm') {
    return {
      ...empty,
      ...atStep,
      mode: 'confirm',
      banner: 'DISCARD THE CAPTURE?',
      prompt: `ESC again discards all ${view.keptCount} recorded step${view.keptCount === 1 ? '' : 's'}. ${START_KEYS} continues.`,
      keys: '',
      diagram: null,
    };
  }
  if (view.status === 'review') {
    const notes: string[] = [];
    if (view.justRecorded !== null) notes.push(`✓ Step ${view.justRecorded + 1} recorded.`);
    if (view.hasTake) notes.push('This step is already recorded: a new take replaces it once it completes; → keeps it.');
    return {
      ...empty,
      ...atStep,
      mode: 'review',
      banner: 'READY WHEN YOU ARE',
      prompt: view.auto ? 'Auto mode: starting by itself.' : `Get into position, then press ${START_KEYS} to record.`,
      note: notes.join(' '),
      keys: KEY_LIST,
    };
  }
  const warnHand = ctx.handSeen === false;
  if (view.status === 'leadin') {
    const third = view.phaseDurationMs / 3;
    return {
      ...empty,
      ...atStep,
      mode: 'leadin',
      banner: 'GET READY',
      prompt: 'Recording starts after the countdown.',
      keys: '',
      remaining,
      countdown: Math.min(3, Math.max(1, Math.ceil(leftMs / third))),
      warnHand,
    };
  }
  let hint: string;
  if (step.tilt) hint = 'Keep the pose and slowly tilt and turn your hand a little.';
  else hint = step.kind === 'motion' ? 'Go! Keep doing it until the bar runs out.' : 'Keep doing it until the bar runs out.';
  return { ...empty, ...atStep, mode: 'hold', banner: 'RECORDING', prompt: '', hint, keys: '', warnHand };
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement) => {
  const e = document.createElement(tag);
  e.className = className;
  parent?.append(e);
  return e;
};

/** DOM view over the stage. Positioned by CSS (see style.css, .capture*), per mode. */
export class CaptureOverlay {
  private readonly frame: HTMLDivElement;
  private readonly banner: HTMLSpanElement;
  private readonly countdown: HTMLSpanElement;
  private readonly counter: HTMLSpanElement;
  private readonly hand: HTMLDivElement;
  private readonly instruction: HTMLDivElement;
  private readonly diagram: HTMLDivElement;
  private readonly note: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly warn: HTMLDivElement;
  private readonly progress: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly seconds: HTMLSpanElement;
  private readonly seen: HTMLSpanElement;
  private readonly privacy: HTMLDivElement;
  private readonly keys: HTMLDivElement;
  private readonly result: HTMLDivElement;
  private readonly keyHint: HTMLDivElement;
  private diagramKey = '';

  constructor(root: HTMLElement) {
    this.frame = el('div', 'capture');
    this.frame.hidden = true;
    const card = el('div', 'capture-card', this.frame);
    const top = el('div', 'capture-top', card);
    this.banner = el('span', 'capture-banner', top);
    this.countdown = el('span', 'capture-countdown', top);
    this.counter = el('span', 'capture-counter', top);
    this.hand = el('div', 'capture-hand', card);
    this.instruction = el('div', 'capture-instruction', card);
    this.diagram = el('div', 'capture-diagram', card);
    this.note = el('div', 'capture-note', card);
    this.prompt = el('div', 'capture-prompt', card);
    this.hint = el('div', 'capture-phase-hint', card);
    this.warn = el('div', 'capture-warn', card);
    this.warn.textContent = 'HAND NOT SEEN';
    this.progress = el('div', 'capture-progress', card);
    const track = el('div', 'capture-bar-track', this.progress);
    this.bar = el('div', 'capture-bar', track);
    this.seconds = el('span', 'capture-seconds', this.progress);
    this.seen = el('span', 'capture-seen', card);
    this.privacy = el('div', 'capture-privacy', card);
    this.privacy.textContent = PRIVACY_LINE;
    this.keys = el('div', 'capture-keys', card);

    this.result = el('div', 'capture-result');
    this.result.hidden = true;
    this.result.setAttribute('role', 'status');
    this.keyHint = el('div', 'capture-key-hint');
    this.keyHint.textContent = 'Shift+C  guided capture';
    this.keyHint.hidden = true;
    root.append(this.frame, this.result, this.keyHint);
  }

  setKeyHintVisible(visible: boolean): void {
    this.keyHint.hidden = !visible;
  }

  show(m: OverlayModel): void {
    this.result.hidden = true;
    this.frame.hidden = false;
    this.frame.dataset.mode = m.mode;
    this.banner.textContent = m.mode === 'hold' ? '● RECORDING' : m.banner;
    this.countdown.textContent = m.countdown === null ? '' : String(m.countdown);
    this.counter.textContent = m.counter;
    const arrowed = m.arrow === 'left' ? `◀ ${m.hand}` : m.arrow === 'right' ? `${m.hand} ▶` : m.hand;
    this.hand.textContent = arrowed;
    this.hand.dataset.hand = m.hand.includes('LEFT') ? 'left' : 'right';
    this.hand.dataset.arrow = m.arrow ?? '';
    this.instruction.textContent = m.instruction;
    setText(this.note, m.note);
    setText(this.prompt, m.prompt);
    setText(this.hint, m.hint);
    setText(this.keys, m.keys);
    this.privacy.hidden = !m.privacy;
    this.warn.hidden = !m.warnHand;
    const timed = m.mode === 'leadin' || m.mode === 'hold';
    this.progress.hidden = !timed;
    this.bar.style.width = `${(m.remaining * 100).toFixed(1)}%`;
    this.seconds.textContent = `${m.secondsLeft.toFixed(1)} s`;
    this.seen.hidden = m.handSeen === null || m.warnHand;
    this.seen.textContent = m.handSeen ? 'hand tracked' : 'hand not seen';
    this.seen.dataset.seen = String(m.handSeen);
    this.renderDiagram(m.diagram);
  }

  showResult(text: string, kind: 'ok' | 'error' | 'info'): void {
    this.frame.hidden = true;
    this.result.hidden = false;
    this.result.dataset.kind = kind;
    this.result.textContent = text;
  }

  hide(): void {
    this.frame.hidden = true;
    this.result.hidden = true;
  }

  private renderDiagram(boxes: DiagramBox[] | null): void {
    const key = boxes ? boxes.map((b) => b.label + b.state).join() : '';
    if (key === this.diagramKey) return;
    this.diagramKey = key;
    this.diagram.replaceChildren();
    this.diagram.hidden = !boxes;
    for (const b of boxes ?? []) {
      const cell = el('div', 'capture-finger', this.diagram);
      cell.dataset.state = b.state;
      el('div', 'capture-finger-box', cell).textContent = b.state === 'any' ? '?' : '';
      el('div', 'capture-finger-label', cell).textContent = b.label;
    }
  }
}

function setText(e: HTMLElement, text: string): void {
  e.textContent = text;
  e.hidden = text === '';
}
