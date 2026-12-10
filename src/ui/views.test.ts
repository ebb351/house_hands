import { describe, expect, it } from 'vitest';
import { initialView, nextView, parseView } from './views';

describe('views', () => {
  it('URL beats the stored choice, which beats the default', () => {
    expect(initialView('', null)).toBe('both');
    expect(initialView('', 'panel')).toBe('panel');
    expect(initialView('?view=camera', 'panel')).toBe('camera');
    expect(initialView('?view=nonsense', 'panel')).toBe('panel');
    expect(initialView('?view=Both', 'junk')).toBe('both');
  });

  it('parses only the three views', () => {
    expect(parseView('PANEL')).toBe('panel');
    expect(parseView('')).toBeNull();
    expect(parseView(null)).toBeNull();
  });

  it('P cycles through all three', () => {
    expect(nextView('both')).toBe('camera');
    expect(nextView('camera')).toBe('panel');
    expect(nextView('panel')).toBe('both');
  });
});
