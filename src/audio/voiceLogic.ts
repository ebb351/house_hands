// Pure bookkeeping for the voices: the mono lead's legato handling and the
// hat choke group. The graph turns the decisions into node automation.

import type { NoteOffEvent, NoteOnEvent } from '../music/types';

export type MonoAction =
  | { type: 'attack'; note: number; velocity: number; time: number; /** Release this voice first (mono steal). */ steal: boolean }
  | { type: 'glide'; from: number; to: number; time: number }
  | { type: 'release'; time: number }
  | { type: 'none' };

/**
 * Mono voice router for the lead. A legato noteOn glides the sounding voice
 * to the new note (no new attack); a legato noteOff is a hand-over and does
 * nothing; a plain noteOff releases only if it belongs to the sounding voice.
 */
export class MonoRouter {
  private current: { voice: number; note: number } | null = null;

  get sounding(): { voice: number; note: number } | null {
    return this.current;
  }

  noteOn(e: NoteOnEvent, time: number): MonoAction {
    const prev = this.current;
    this.current = { voice: e.voice, note: e.note };
    if (e.legato && prev) return { type: 'glide', from: prev.note, to: e.note, time };
    return { type: 'attack', note: e.note, velocity: e.velocity, time, steal: prev !== null };
  }

  noteOff(e: NoteOffEvent, time: number): MonoAction {
    if (e.legato) return { type: 'none' };
    if (!this.current || this.current.voice !== e.voice) return { type: 'none' };
    this.current = null;
    return { type: 'release', time };
  }

  /** Forget the sounding voice (after a transport stop cut it). */
  reset(): void {
    this.current = null;
  }
}

/**
 * Choke group: open hats register with their start and natural end; a
 * closed hat with choke=true at time t cuts every open hat that has started
 * by t and would still ring after it.
 */
export class ChokeGroup<V> {
  private members: { voice: V; start: number; end: number }[] = [];

  add(voice: V, start: number, end: number): void {
    this.members.push({ voice, start, end });
  }

  /** Voices to cut at `time`; they leave the group. Members that ended before `time` are forgotten. */
  choke(time: number): V[] {
    const cut: V[] = [];
    const keep: { voice: V; start: number; end: number }[] = [];
    for (const m of this.members) {
      if (m.end <= time) continue;
      if (m.start < time) cut.push(m.voice);
      else keep.push(m);
    }
    this.members = keep;
    return cut;
  }

  remove(voice: V): void {
    this.members = this.members.filter((m) => m.voice !== voice);
  }

  get size(): number {
    return this.members.length;
  }

  clear(): void {
    this.members = [];
  }
}
