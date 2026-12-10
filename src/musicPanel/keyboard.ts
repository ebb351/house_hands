// Keyboard input for the music page: maps physical keys to KeyActions (see
// model.ts). Ignores key repeat and modifier shortcuts, leaves text fields
// alone, and never lets Space activate a focused button.

import { bindingForCode, isTextEntry, type KeyAction } from './model';

export interface KeyboardHandlers {
  /** A bound key went down (once per press). */
  down(action: KeyAction): void;
  /** A bound key came up. */
  up(action: KeyAction): void;
  /** The window lost focus: release anything held. */
  blur(): void;
}

export interface KeyboardOptions {
  /** Key-downs to leave alone entirely (e.g. while another feature has the keyboard). */
  ignore?: (e: KeyboardEvent) => boolean;
}

export function installKeyboard(target: Window, h: KeyboardHandlers, opts: KeyboardOptions = {}): () => void {
  const held = new Set<string>();
  const onDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTextEntry(e.target as HTMLElement | null)) return;
    if (opts.ignore?.(e)) return;
    const b = bindingForCode(e.code);
    if (!b) return;
    e.preventDefault();
    if (e.repeat || held.has(e.code)) return;
    held.add(e.code);
    h.down(b.action);
  };
  const onUp = (e: KeyboardEvent): void => {
    const b = bindingForCode(e.code);
    if (!b) return;
    // Space on a focused button would click it on keyup.
    if (e.code === 'Space' && !isTextEntry(e.target as HTMLElement | null)) e.preventDefault();
    if (!held.delete(e.code)) return;
    h.up(b.action);
  };
  const onBlur = (): void => {
    held.clear();
    h.blur();
  };
  target.addEventListener('keydown', onDown);
  target.addEventListener('keyup', onUp);
  target.addEventListener('blur', onBlur);
  return () => {
    target.removeEventListener('keydown', onDown);
    target.removeEventListener('keyup', onUp);
    target.removeEventListener('blur', onBlur);
  };
}
