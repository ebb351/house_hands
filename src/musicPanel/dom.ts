// Tiny DOM helpers for the music page (no framework).

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: { class?: string; text?: string; title?: string; data?: Record<string, string> } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (attrs.class) e.className = attrs.class;
  if (attrs.text !== undefined) e.textContent = attrs.text;
  if (attrs.title) e.title = attrs.title;
  for (const [k, v] of Object.entries(attrs.data ?? {})) e.dataset[k] = v;
  for (const c of children) e.append(c);
  return e;
}

/** Set text only when it changed (cheap to call every frame). */
export function setText(e: HTMLElement, text: string): void {
  if (e.textContent !== text) e.textContent = text;
}

export function setFlag(e: HTMLElement, name: string, on: boolean): void {
  e.classList.toggle(name, on);
}

/** A button that never keeps focus (so Space stays the transport key). */
export function button(text: string, onClick: (ev: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const b = el('button', { class: `gs-btn ${cls}`.trim(), text });
  b.type = 'button';
  b.addEventListener('click', (ev) => {
    onClick(ev);
    b.blur();
  });
  return b;
}

export interface Slider {
  root: HTMLElement;
  input: HTMLInputElement;
  /** Show `value` unless the user is dragging this slider. */
  sync(value: number): void;
}

export interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
  /** Double-click resets to this value. */
  reset?: number;
  title?: string;
}

export function slider(spec: SliderSpec): Slider {
  const input = el('input', { class: 'gs-range' });
  input.type = 'range';
  input.min = String(spec.min);
  input.max = String(spec.max);
  input.step = String(spec.step);
  const value = el('span', { class: 'gs-slider-value' });
  const root = el('label', { class: 'gs-slider', title: spec.title ?? '' }, [el('span', { class: 'gs-slider-label', text: spec.label }), input, value]);
  let dragging = false;
  input.addEventListener('pointerdown', () => (dragging = true));
  const stop = (): void => {
    dragging = false;
  };
  input.addEventListener('pointerup', stop);
  input.addEventListener('pointercancel', stop);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    setText(value, spec.format(v));
    spec.onInput(v);
  });
  input.addEventListener('change', () => input.blur());
  if (spec.reset !== undefined) {
    const r = spec.reset;
    input.addEventListener('dblclick', () => {
      input.value = String(r);
      setText(value, spec.format(r));
      spec.onInput(r);
    });
  }
  return {
    root,
    input,
    sync(v: number) {
      if (!dragging && Number(input.value) !== v) input.value = String(v);
      setText(value, spec.format(dragging ? Number(input.value) : v));
    },
  };
}
