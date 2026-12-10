// Keys, moods (scales), diatonic chords and their names.
//
// Pitch classes (pc) are integers 0..11 with 0 = C. MIDI notes: 60 = C4.
// A "key" is the pitch class of the tonic; the mood picks the mode built on
// that tonic, so key F + mood "dark" = F natural minor. Every chord tone and
// every lead note comes from the active key + mood scale: nothing borrowed,
// nothing altered.

export type Mood = 0 | 1 | 2 | 3;
export type ChordColour = 0 | 1 | 2 | 3;
export type MoodId = 'phrygian' | 'aeolian' | 'dorian' | 'mixolydian';

export interface MoodDef {
  /** Internal name. Never shown to the user. */
  id: MoodId;
  /** User-facing label. */
  label: string;
  /** Semitones above the tonic of the seven scale degrees. */
  scale: readonly number[];
  /**
   * The lead's pentatonic (semitones above the tonic), a subset of `scale`:
   * - darkest: 1 b2 b3 5 b7, minor pentatonic with the Phrygian b2 for the 4th
   * - dark: 1 b3 4 5 b7, the plain minor pentatonic
   * - warm: 1 2 b3 5 6, the "minor 6/9" pentatonic with Dorian's major 6th
   * - bright: 1 2 3 5 b7, dominant pentatonic with Mixolydian's b7
   */
  lead: readonly number[];
  /** Semitones from the tonic up to the parent major key's tonic (decides flat/sharp spelling). */
  parentOffset: number;
}

export const MOODS: readonly MoodDef[] = [
  { id: 'phrygian', label: 'darkest', scale: [0, 1, 3, 5, 7, 8, 10], lead: [0, 1, 3, 7, 10], parentOffset: 8 },
  { id: 'aeolian', label: 'dark', scale: [0, 2, 3, 5, 7, 8, 10], lead: [0, 3, 5, 7, 10], parentOffset: 3 },
  { id: 'dorian', label: 'warm', scale: [0, 2, 3, 5, 7, 9, 10], lead: [0, 2, 3, 7, 9], parentOffset: 10 },
  { id: 'mixolydian', label: 'bright', scale: [0, 2, 4, 5, 7, 9, 10], lead: [0, 2, 4, 7, 10], parentOffset: 5 },
];

/** User-facing mood labels, index = mood (0 darkest .. 3 brightest). */
export const MOOD_LABELS: readonly string[] = MOODS.map((m) => m.label);

/** User-facing chord colour labels, index = colour. */
export const COLOUR_LABELS: readonly string[] = ['plain', '7th', '9th', '11th'];

export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

export function asMood(n: number): Mood {
  return clampInt(n, 0, 3) as Mood;
}

export function asColour(n: number): ChordColour {
  return clampInt(n, 0, 3) as ChordColour;
}

export function asKey(n: number): number {
  return Number.isFinite(n) ? mod12(Math.round(n)) : 0;
}

function clampInt(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function moodDef(mood: Mood): MoodDef {
  return MOODS[mood] as MoodDef;
}

/** The seven pitch classes of key + mood, starting at the tonic. */
export function scalePcs(key: number, mood: Mood): number[] {
  return moodDef(mood).scale.map((i) => mod12(key + i));
}

export function inScale(pc: number, key: number, mood: Mood): boolean {
  return scalePcs(key, mood).includes(mod12(pc));
}

/** The five lead pentatonic pitch classes of key + mood. */
export function leadPcs(key: number, mood: Mood): number[] {
  return moodDef(mood).lead.map((i) => mod12(key + i));
}

// ---------------------------------------------------------------------------
// Spelling

const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** Parent major keys written with sharps (G D A E B); the rest (C F B♭ E♭ A♭ D♭ G♭) use flats. */
const SHARP_PARENTS = new Set([7, 2, 9, 4, 11]);

/**
 * Whether key + mood is written with flats: decided by the key signature of
 * the parent major scale (F Dorian -> E♭ major -> flats; E Dorian -> D major ->
 * sharps). Spelling is per pitch class, so G♭ major's C♭ shows as B.
 */
export function usesFlats(key: number, mood: Mood): boolean {
  return !SHARP_PARENTS.has(mod12(key + moodDef(mood).parentOffset));
}

export function noteName(pc: number, flats: boolean): string {
  return (flats ? FLAT_NAMES : SHARP_NAMES)[mod12(pc)] as string;
}

/** Name of the tonic as written in key + mood, e.g. keyName(6, 1) = "F♯". */
export function keyName(key: number, mood: Mood): string {
  return noteName(key, usesFlats(key, mood));
}

/** e.g. midiName(65, true) = "F4" (60 = C4). */
export function midiName(note: number, flats: boolean): string {
  return `${noteName(note, flats)}${Math.floor(note / 12) - 1}`;
}

// ---------------------------------------------------------------------------
// Chords

export type ToneRole = 'root' | 'third' | 'sus2' | 'sus4' | 'fifth' | 'seventh' | 'ninth' | 'eleventh' | 'thirteenth';

export interface ChordTone {
  role: ToneRole;
  pc: number;
  /** Semitones above the root as stacked: third 3/4, fifth 6/7, seventh 10/11, ninth 14, eleventh 17/18, thirteenth 21. */
  interval: number;
}

export interface Chord {
  key: number;
  mood: Mood;
  /** Colour actually used (after the table's shift and the no-bare-diminished rule). */
  colour: ChordColour;
  /** Scale degree of the root, 0..6. */
  degree: number;
  root: number;
  /** Root first, then in stacking order. */
  tones: readonly ChordTone[];
  name: string;
}

/** What to build on a scale degree; the chord table is made of these. */
export interface ChordSpec {
  /** Scale degree of the root, 0..6 (0 = tonic). */
  degree: number;
  /** Added to the global chord colour (then clamped to 0..3). Default 0. */
  colourShift?: number;
  /**
   * Replace the third by the scale's 2nd or 4th above the root. Ignored when
   * that note is not a plain major 2nd / perfect 4th above the root in this
   * scale (e.g. Phrygian's b2), or the fifth is not perfect, so a sus can never clash.
   */
  sus?: 'sus2' | 'sus4';
}

/**
 * Minor-9th rule: `pc` clashes when it sits a semitone (mod 12) above any of
 * `lower`, i.e. would sound a minor 9th (or minor 2nd) over that chord tone.
 */
export function clashesAbove(pc: number, lower: readonly number[]): boolean {
  return lower.some((t) => mod12(pc - t) === 1);
}

/**
 * Diatonic chord on `spec.degree`, stacking scale thirds:
 * colour 0 = triad, 1 = 7th, 2 = 9th, 3 = 11th.
 *
 * Avoid notes: an extension that would sit a minor 9th above a lower chord
 * tone (b9 over the root, 11 over a major 3rd, b13 over the fifth) is never
 * added. Instead the next stacked extension is tried (9 -> 11 at colour 2,
 * 11 -> 13 at colour 3) when it is in the scale, new and clash free;
 * otherwise the extension is dropped. A diminished triad is never left bare:
 * it gets at least its 7th (m7♭5).
 */
export function buildChord(key: number, mood: Mood, colour: ChordColour, spec: ChordSpec): Chord {
  const scale = scalePcs(key, mood);
  const degree = mod12(spec.degree) % 7;
  const at = (k: number): ChordTone['pc'] => scale[(degree + k) % 7] as number;
  const root = at(0);
  const interval = (k: number): number => mod12(at(k) - root) + (k >= 7 ? 12 : 0);
  const tone = (role: ToneRole, k: number): ChordTone => ({ role, pc: at(k), interval: interval(k) });

  let level = asColour(colour + (spec.colourShift ?? 0));
  const thirdIv = interval(2);
  const fifthIv = interval(4);
  if (thirdIv === 3 && fifthIv === 6 && level < 1) level = 1;

  // A sus needs a perfect fifth (a sus4 next to a ♭5 would be a semitone cluster).
  let third = tone('third', 2);
  if (spec.sus === 'sus2' && interval(1) === 2 && fifthIv === 7) third = tone('sus2', 1);
  if (spec.sus === 'sus4' && interval(3) === 5 && fifthIv === 7) third = tone('sus4', 3);

  const tones: ChordTone[] = [tone('root', 0), third, tone('fifth', 4)];
  if (level >= 1) tones.push(tone('seventh', 6));

  const tryAdd = (t: ChordTone): boolean => {
    const pcs = tones.map((x) => x.pc);
    if (pcs.includes(t.pc)) return false;
    if (clashesAbove(t.pc, pcs)) return false;
    tones.push(t);
    return true;
  };
  if (level >= 2) {
    const ninth = tone('ninth', 8);
    const addedNinth = tryAdd(ninth);
    // At colour 2 a dropped 9th is replaced by the 11th, so the chord keeps a colour tone.
    if (!addedNinth && level === 2 && !tones.some((t) => t.pc === ninth.pc)) tryAdd(tone('eleventh', 10));
  }
  if (level >= 3) {
    const eleventh = tone('eleventh', 10);
    const already = tones.some((t) => t.pc === eleventh.pc);
    if (!already && !tryAdd(eleventh)) tryAdd(tone('thirteenth', 12));
  }

  return { key: mod12(key), mood, colour: level, degree, root, tones, name: chordName(root, tones, usesFlats(key, mood)) };
}

export function chordPcs(chord: Chord): number[] {
  return chord.tones.map((t) => t.pc);
}

export function chordName(root: number, tones: readonly ChordTone[], flats: boolean): string {
  return noteName(root, flats) + chordSuffix(tones);
}

/** Chord symbol suffix from the tones' roles and intervals, e.g. "m9", "maj9(♯11)", "7sus4", "m7♭5(11)". */
export function chordSuffix(tones: readonly ChordTone[]): string {
  const get = (role: ToneRole): ChordTone | undefined => tones.find((t) => t.role === role);
  const third = get('third');
  const sus = get('sus4') ?? get('sus2');
  const fifth = get('fifth');
  const seventh = get('seventh');
  const ninth = get('ninth');
  const eleventh = get('eleventh');
  const thirteenth = get('thirteenth');
  const minor = third?.interval === 3;
  const flatFive = fifth?.interval === 6;
  const susText = sus ? (sus.role === 'sus4' ? 'sus4' : 'sus2') : '';

  if (!seventh) {
    if (sus) return susText;
    if (minor && flatFive) return 'dim';
    return minor ? 'm' : '';
  }

  let n = 7;
  const extras: string[] = [];
  if (ninth) n = 9;
  if (eleventh) {
    if (eleventh.interval === 18) extras.push('♯11');
    else if (ninth) n = 11;
    else extras.push('11');
  }
  if (thirteenth) {
    if (ninth && !eleventh) n = 13;
    else extras.push('13');
  }
  const maj = seventh.interval === 11 ? 'maj' : '';
  const tail = extras.length ? `(${extras.join(',')})` : '';
  if (sus) return `${maj}${n}${susText}${tail}`;
  if (minor) return `m${maj ? '(maj' + n + ')' : n}${flatFive ? '♭5' : ''}${tail}`;
  return `${maj}${n}${flatFive ? '♭5' : ''}${tail}`;
}
