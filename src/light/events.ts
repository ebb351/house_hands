// What the light needs to know about the hits and notes the engine has
// scheduled, as they become audible. Pure (no DOM, no Web Audio).
//
// The engine hands over each event ~120 ms before it sounds, stamped with its
// audio time (AudioEngine.onScheduled). push() keeps them in a time-ordered
// pending list; advance(now) applies every event whose time has come, in
// order, to a small "sounding state": the latest hit per drum sound, the
// recent percussion hits, the bass note, the chord notes (stabs with their
// length, held pads until their noteOff), and the riff note with its glide.
// Nothing is applied early, so the light never runs ahead of the sound.

import type { ScheduledEventRecord } from '../audio/engine';
import type { MusicEvent } from '../music/types';

export interface HitState {
  /** Audio time of the hit, s. */
  at: number;
  velocity: number;
  /** Gate (open hats: openness), s. */
  durationSec: number;
  /** Perc: 0 rim, 1 low conga, 2 high conga; else 0. */
  sound: number;
  /** Absolute grid step (deterministic per hit: used for spark positions and grain). */
  step: number;
  fill: boolean;
}

export interface NoteState {
  /** Attack time, s. */
  at: number;
  /** Release time, s (null while a pad / lead is still held). */
  end: number | null;
  velocity: number;
  note: number;
}

export interface LeadState extends NoteState {
  /** The current pitch started here (a legato change keeps `at`, the attack, and moves this). */
  noteAt: number;
  /** Pitch the glide started from (null = no glide). */
  glideFrom: number | null;
  voice: number;
}

export type TrackedDrum = 'kick' | 'clap' | 'hatClosed' | 'hatOpen' | 'shaker';

/** Most recent chord notes kept (two stab groups of a five-note voicing, plus pads). */
const CHORD_NOTES = 16;
/** More pending events than this (a hidden tab without animation frames): apply the oldest at once. */
const MAX_PENDING = 2048;

export class LightEvents {
  private pending: ScheduledEventRecord[] = [];
  readonly drums: Record<TrackedDrum, HitState | null> = { kick: null, clap: null, hatClosed: null, hatOpen: null, shaker: null };
  /** Recent percussion hits, oldest first. */
  readonly perc: HitState[] = [];
  bass: NoteState | null = null;
  /** Recent chord notes (stabs and pads), oldest first. */
  readonly chordNotes: NoteState[] = [];
  /** Chord pad voices still held, by voice id. */
  private readonly pads = new Map<number, NoteState>();
  lead: LeadState | null = null;
  /** Step of the most recent fill-flagged hit that has sounded (null = none yet). */
  lastFillStep: number | null = null;

  constructor(private readonly maxPerc = 6) {}

  /** Add a scheduled event (any order; normally slightly ahead of time and in time order). */
  push(r: ScheduledEventRecord): void {
    const p = this.pending;
    let i = p.length;
    // Stable: after every event at the same time (the sequencer puts noteOffs first).
    while (i > 0 && (p[i - 1] as ScheduledEventRecord).at > r.at) i--;
    if (i === p.length) p.push(r);
    else p.splice(i, 0, r);
    if (p.length > MAX_PENDING) {
      const old = p.splice(0, p.length - MAX_PENDING / 2);
      for (const e of old) this.apply(e);
    }
  }

  /** Apply every pending event with at <= now. */
  advance(now: number): void {
    const p = this.pending;
    let n = 0;
    while (n < p.length && (p[n] as ScheduledEventRecord).at <= now) {
      this.apply(p[n] as ScheduledEventRecord);
      n++;
    }
    if (n > 0) p.splice(0, n);
  }

  /** Forget everything (transport stopped). */
  clear(): void {
    this.pending = [];
    for (const k of Object.keys(this.drums) as TrackedDrum[]) this.drums[k] = null;
    this.perc.length = 0;
    this.bass = null;
    this.chordNotes.length = 0;
    this.pads.clear();
    this.lead = null;
    this.lastFillStep = null;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  private apply(r: ScheduledEventRecord): void {
    const e: MusicEvent = r.event;
    switch (e.kind) {
      case 'drum': {
        const hit: HitState = { at: r.at, velocity: e.velocity, durationSec: r.durationSec ?? 0, sound: e.sound, step: e.step, fill: e.fill };
        if (e.fill) this.lastFillStep = e.step;
        if (e.layer === 'perc') {
          this.perc.push(hit);
          if (this.perc.length > this.maxPerc) this.perc.splice(0, this.perc.length - this.maxPerc);
        } else {
          this.drums[e.layer] = hit;
          // The closed hat chokes a ringing open hat (as the audio does).
          if (e.layer === 'hatClosed' && e.choke) {
            const open = this.drums.hatOpen;
            if (open && open.at + open.durationSec > r.at) this.drums.hatOpen = { ...open, durationSec: Math.max(0, r.at - open.at) };
          }
        }
        return;
      }
      case 'note': {
        const n: NoteState = { at: r.at, end: r.at + (r.durationSec ?? 0), velocity: e.velocity, note: e.note };
        if (e.layer === 'bass') this.bass = n;
        else this.addChordNote(n);
        return;
      }
      case 'noteOn': {
        if (e.layer === 'chords') {
          const n: NoteState = { at: r.at, end: null, velocity: e.velocity, note: e.note };
          this.pads.set(e.voice, n);
          this.addChordNote(n);
          return;
        }
        const prev = this.lead;
        if (e.legato && prev) {
          this.lead = { ...prev, end: null, note: e.note, noteAt: r.at, glideFrom: e.glideFrom ?? prev.note, voice: e.voice };
        } else {
          this.lead = { at: r.at, noteAt: r.at, end: null, velocity: e.velocity, note: e.note, glideFrom: null, voice: e.voice };
        }
        return;
      }
      case 'noteOff': {
        if (e.layer === 'chords') {
          const n = this.pads.get(e.voice);
          if (n) {
            n.end = r.at;
            this.pads.delete(e.voice);
          }
          return;
        }
        // A legato noteOff hands over to the noteOn at the same time: the lead keeps sounding.
        if (!e.legato && this.lead && this.lead.voice === e.voice && this.lead.end === null) this.lead = { ...this.lead, end: r.at };
        return;
      }
    }
  }

  private addChordNote(n: NoteState): void {
    this.chordNotes.push(n);
    if (this.chordNotes.length > CHORD_NOTES) {
      // Drop the oldest finished note (a held pad must not be forgotten while it sounds).
      const i = this.chordNotes.findIndex((x) => x.end !== null);
      this.chordNotes.splice(i >= 0 ? i : 0, 1);
    }
  }
}
