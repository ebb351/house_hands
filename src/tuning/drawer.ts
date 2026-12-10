// Mapping tuning drawer (camera app only, the T key): a slider per mapping
// range so the owner can set, while playing, how far a hand has to move for
// each control. Each row draws the range on a scale with the hand's live raw
// value as a marker, so it shows where the hand sits relative to the ends.
//
// Thin DOM over the pure overrides (src/mapping/tableOverrides.ts): every
// slider move becomes editRow(...) and the new overrides go to onChange (the
// app applies them to the mapper and stores them). Values the hands produce
// are read from the feature frame and the engine's controls each frame.

import type { FeatureFrame, Slot } from '../features/types';
import { BOOL_FEATURES, NUM_FEATURES } from '../mapping/features';
import type { MappingTable } from '../mapping/table';
import {
  editRow,
  effectiveRow,
  isChanged,
  overridesReportJson,
  resetRow,
  tuningRows,
  TUNING_LIMITS,
  type RowEdit,
  type TableOverrides,
  type TuningRow,
} from '../mapping/tableOverrides';
import type { HandStatus } from '../mapping/types';
import type { MusicControls } from '../music/controls';
import { button, el, setFlag, setText, slider, type Slider } from '../musicPanel/dom';
import { formatControl, formatFeature, formatLimitValue, scalePos } from './model';

export interface TuningDrawerDeps {
  /** The table the overrides are laid over (DEFAULT_TABLE). */
  base: MappingTable;
  initial: TableOverrides;
  /** Called with the new overrides after every change (slider, flip, reset). */
  onChange(overrides: TableOverrides): void;
}

export interface TuningView {
  /** The feature frame the mapper reads (tracker or scripted). */
  frame: FeatureFrame | null;
  controls: Readonly<MusicControls>;
  /** The mapper's hand states: a hand that is not active shows "no hand". */
  hands?: Record<Slot, HandStatus>;
}

const pctStyle = (x: number): string => `${(x * 100).toFixed(2)}%`;

interface RowUi {
  row: TuningRow;
  root: HTMLElement;
  range: HTMLElement;
  deadZone: HTMLElement | null;
  defaultRange: HTMLElement;
  marker: HTMLElement;
  lowOut: HTMLElement;
  highOut: HTMLElement;
  live: HTMLElement;
  flip: HTMLButtonElement | null;
  sliders: { s: Slider; read(): number }[];
}

export class TuningDrawer {
  readonly root: HTMLElement;
  private overrides: TableOverrides;
  private readonly rows: RowUi[];
  private readonly status: HTMLElement;
  private statusUntil = 0;
  private isOpen = false;
  private readonly listeners: ((open: boolean) => void)[] = [];

  constructor(private readonly deps: TuningDrawerDeps) {
    this.overrides = deps.initial;
    const close = button('×', () => this.setOpen(false), 'gs-tune-close');
    close.title = 'Close (T)';
    const copy = button('copy values', () => void this.copy(), 'gs-tune-copy');
    copy.title = 'Copy the changed ranges as JSON (to hand over as new defaults)';
    const resetAll = button('reset all', () => this.change({}), 'gs-tune-resetall');
    resetAll.title = 'Every row back to the mapping table defaults';
    this.status = el('span', { class: 'gs-tune-status' });
    const list = el('div', { class: 'gs-tune-rows' });
    this.rows = tuningRows(deps.base).map((r) => this.buildRow(r));
    for (const r of this.rows) list.append(r.root);
    this.root = el('aside', { class: 'gs-tune' }, [
      el('header', { class: 'gs-tune-head' }, [el('span', { class: 'gs-tune-title', text: 'MAPPING TUNING' }), el('kbd', { text: 'T' }), el('span', { class: 'gs-tune-spacer' }), close]),
      el('div', { class: 'gs-tune-note' }, [
        'How far a hand moves for each control. ',
        el('span', { class: 'gs-tune-key-live', text: '▮' }),
        ' = your hand now; bright band = the range; ',
        el('span', { class: 'gs-tune-key-changed', text: '●' }),
        ' = changed from default.',
      ]),
      el('div', { class: 'gs-tune-actions' }, [copy, resetAll, this.status]),
      list,
    ]);
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Mapping tuning');
    this.sync();
  }

  get open(): boolean {
    return this.isOpen;
  }

  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.root.hidden = !open;
    for (const l of this.listeners) l(open);
  }

  toggle(): void {
    this.setOpen(!this.isOpen);
  }

  onOpenChange(fn: (open: boolean) => void): void {
    this.listeners.push(fn);
  }

  get current(): TableOverrides {
    return this.overrides;
  }

  /** Replace the overrides (e.g. from the console); they must be validated. */
  set(overrides: TableOverrides): void {
    this.change(overrides);
  }

  get json(): string {
    return overridesReportJson(this.overrides, this.deps.base);
  }

  /** Put the readable JSON on the clipboard; false when the browser refused. */
  async copy(): Promise<boolean> {
    const text = this.json;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = copyFallback(text);
    }
    this.flash(ok ? 'copied' : 'copy failed: see __gs.tuning.json');
    return ok;
  }

  private flash(text: string): void {
    setText(this.status, text);
    this.statusUntil = performance.now() + 2500;
  }

  private change(next: TableOverrides): void {
    this.overrides = next;
    this.deps.onChange(next);
    this.sync();
  }

  private edit(target: TuningRow['target'], e: RowEdit): void {
    this.change(editRow(this.deps.base, this.overrides, target, e));
  }

  private buildRow(row: TuningRow): RowUi {
    const lim = row.limits;
    const t = row.target;
    const fmt = (v: number): string => formatLimitValue(v, lim.step);
    const sliders: RowUi['sliders'] = [];
    const cur = () => effectiveRow(this.deps.base, this.overrides, t);
    const add = (label: string, min: number, max: number, step: number, field: Exclude<RowEdit['field'], 'invert'>, read: () => number, format: (v: number) => string): void => {
      const s = slider({
        label,
        min,
        max,
        step,
        format,
        onInput: (v) => {
          this.edit(t, { field, value: v });
          // Show where the value actually landed (an end stops short of its partner).
          const landed = read();
          if (Number(s.input.value) !== landed) s.input.value = String(landed);
        },
      });
      sliders.push({ s, read });
    };
    add(`from (${lim.lowEnd})`, lim.min, lim.max, lim.step, 'inLow', () => cur()?.in[0] ?? 0, fmt);
    add(`to (${lim.highEnd})`, lim.min, lim.max, lim.step, 'inHigh', () => cur()?.in[1] ?? 0, fmt);
    if (row.deadZone) {
      add('dead zone centre', lim.min, lim.max, lim.step, 'dzCentre', () => cur()?.deadZone?.centre ?? 0, fmt);
      add('dead zone ±', 0, (lim.max - lim.min) / 2, lim.step, 'dzHalfWidth', () => cur()?.deadZone?.halfWidth ?? 0, fmt);
    }
    if (row.out) {
      const os = TUNING_LIMITS.out.step;
      add('output low', row.out.min, row.out.max, os, 'outLow', () => cur()?.out[0] ?? 0, (v) => formatControl(t, v));
      add('output high', row.out.min, row.out.max, os, 'outHigh', () => cur()?.out[1] ?? 0, (v) => formatControl(t, v));
    }

    const flip = row.invert
      ? button('flip', () => {
          const c = cur();
          if (c) this.edit(t, { field: 'invert', value: !c.invert });
        }, 'gs-tune-flip')
      : null;
    if (flip) flip.title = 'Swap which end of the movement gives the low and the high value';
    const reset = button('reset', () => this.change(resetRow(this.overrides, t)), 'gs-tune-reset');
    reset.title = 'This row back to its default';

    const range = el('div', { class: 'gs-tune-range' });
    const defaultRange = el('div', { class: 'gs-tune-default' });
    const deadZone = row.deadZone ? el('div', { class: 'gs-tune-dz' }) : null;
    const marker = el('div', { class: 'gs-tune-marker' });
    const lowOut = el('span', { class: 'gs-tune-end' });
    const highOut = el('span', { class: 'gs-tune-end' });
    const scale = el('div', { class: 'gs-tune-scale', title: `${lim.lowEnd} ← ${row.feature} → ${lim.highEnd}` }, [defaultRange, range, ...(deadZone ? [deadZone] : []), lowOut, highOut, marker]);
    const live = el('div', { class: 'gs-tune-live' });
    const root = el('section', { class: `gs-tune-row hand-${row.hand}` }, [
      el('div', { class: 'gs-tune-row-head' }, [el('span', { class: 'gs-tune-dot', text: '●' }), el('span', { class: 'gs-tune-label', text: row.label }), ...(flip ? [flip] : []), reset]),
      el('div', { class: 'gs-tune-ends' }, [el('span', { text: `${lim.min} ${lim.lowEnd}` }), el('span', { text: `${lim.highEnd} ${lim.max}` })]),
      scale,
      live,
      ...sliders.map((x) => x.s.root),
    ]);
    return { row, root, range, deadZone, defaultRange, marker, lowOut, highOut, live, flip, sliders };
  }

  /** Redraw the ranges from the overrides (after a change; not per frame). */
  private sync(): void {
    for (const u of this.rows) {
      const t = u.row.target;
      const lim = u.row.limits;
      const e = effectiveRow(this.deps.base, this.overrides, t);
      const d = effectiveRow(this.deps.base, {}, t);
      if (!e || !d) continue;
      setFlag(u.root, 'changed', isChanged(this.overrides, t));
      const a = scalePos(e.in[0], lim);
      const b = scalePos(e.in[1], lim);
      u.range.style.left = pctStyle(a);
      u.range.style.width = pctStyle(b - a);
      const da = scalePos(d.in[0], lim);
      u.defaultRange.style.left = pctStyle(da);
      u.defaultRange.style.width = pctStyle(scalePos(d.in[1], lim) - da);
      if (u.deadZone && e.deadZone) {
        const za = scalePos(e.deadZone.centre - e.deadZone.halfWidth, lim);
        u.deadZone.style.left = pctStyle(za);
        u.deadZone.style.width = pctStyle(scalePos(e.deadZone.centre + e.deadZone.halfWidth, lim) - za);
      }
      // What each end of the range gives (zones: the first and last zone).
      const [o0, o1] = u.row.kind === 'zones' ? [0.125, 0.875] : e.out;
      setText(u.lowOut, formatControl(t, e.invert ? o1 : o0));
      setText(u.highOut, formatControl(t, e.invert ? o0 : o1));
      u.lowOut.style.left = pctStyle(a);
      u.highOut.style.left = pctStyle(b);
      if (u.flip) setFlag(u.flip, 'on', e.invert !== d.invert);
      for (const x of u.sliders) x.s.sync(x.read());
    }
  }

  /** Per animation frame while open: live hand markers and control values. */
  update(v: TuningView): void {
    if (this.statusUntil > 0 && performance.now() > this.statusUntil) {
      this.statusUntil = 0;
      setText(this.status, '');
    }
    if (!this.isOpen) return;
    for (const u of this.rows) {
      const slot = u.row.hand;
      const h = v.frame?.hands[slot] ?? null;
      const active = !!h && h.present && (v.hands ? v.hands[slot].state === 'active' : true);
      const control = v.controls[u.row.target];
      const out = formatControl(u.row.target, control);
      if (!active || !h) {
        u.marker.hidden = true;
        setText(u.live, `no hand · ${out}`);
        setFlag(u.live, 'absent', true);
        continue;
      }
      const raw = NUM_FEATURES[u.row.feature](h);
      u.marker.hidden = false;
      u.marker.style.left = pctStyle(scalePos(raw, u.row.limits));
      const row = this.deps.base.find((r) => r.target === u.row.target);
      const cond = row?.onlyWhile;
      const held = cond && BOOL_FEATURES[cond.feature](h) !== cond.is ? '  (held)' : '';
      setText(u.live, `hand ${formatFeature(u.row.feature, raw)} → ${out}${held}`);
      setFlag(u.live, 'absent', false);
    }
  }
}

/** Clipboard fallback for when the async API is refused (no focus, no permission). */
function copyFallback(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}
