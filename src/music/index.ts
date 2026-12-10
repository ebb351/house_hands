// Public API of the music core (pure TypeScript: no DOM, no Web Audio, no
// clocks; deterministic). It decides which notes and hits happen when; the
// audio engine turns them into sound.
//
// Typical use by an audio scheduler (lookahead loop):
//
//   const seq = new Sequencer({ seed: 1 });
//   let step = 0;                        // next step to schedule
//   let stepSec = audioCtx.currentTime;  // audio time of that step's grid position
//   // each tick, while stepSec < currentTime + lookahead:
//   const { events, status } = seq.advance(step, controls);
//   for (const e of events) {
//     const t = stepSec + beatsToSeconds(eventOffsetBeats(e), controls.bpm);
//     // e.kind: 'drum' -> trigger e.layer (choke open hat when e.choke)
//     //         'note' -> play e.note for beatsToSeconds(e.duration, bpm)
//     //         'noteOn' / 'noteOff' -> hold / release voice e.voice
//     //         (lead: legato noteOn = glide from e.glideFrom, no new attack)
//   }
//   stepSec += secondsPerStep(controls.bpm); step++;
//   // fill: seq.triggerFill() (random pick; triggerFill(i) forces FILLS[i]);  stop: schedule seq.releaseAll(step, swing), then seq.reset().
//
// HUD / panel: status (bar, beat, chord, queued chord, layers, voicing, riff
// note and motif, fill) comes with every step; queuedChord(controls) works any time.

export { DEFAULT_MUSIC_CONFIG, makeMusicConfig } from './config';
export type { MusicConfig, MusicConfigOverrides } from './config';

export { DEFAULT_CONTROLS, defaultControls, sanitizeControls, bucket } from './controls';
export type { GrooveLayers, MusicControls } from './controls';

export { Sequencer, VARIANT_COUNT } from './sequencer';
export type { SequencerOptions } from './sequencer';

export { queuedChord, chordForPose, toChordInfo, HOME_POSE } from './harmony';
export type { PoseChord } from './harmony';

export {
  BEATS_PER_BAR,
  STEPS_PER_BAR,
  STEPS_PER_BEAT,
  barOf,
  beatInBar,
  beatsToSeconds,
  eventOffsetBeats,
  phrasePosition,
  secondsPerStep,
  secondsToBeats,
  stepInBar,
  stepToBeats,
  swingDelay,
  swingRatio,
} from './time';

export {
  COLOUR_LABELS,
  MOOD_LABELS,
  MOODS,
  buildChord,
  keyName,
  leadPcs,
  midiName,
  noteName,
  scalePcs,
  usesFlats,
} from './theory';
export type { Chord, ChordColour, Mood, MoodId } from './theory';

export { CHORD_TABLE, poseFamily } from './chordTable';
export { voiceChord } from './voicing';
export { RIFF_DENSITY_LABELS, riffArticulation, riffDensityValue, riffDensityZone } from './riff';
export { CHORD_RHYTHMS, DRUM_VARIANTS, BASS_VARIANTS, FILLS, RIFF_ARTICULATIONS, RIFF_MOTIFS } from './patterns';
export type { DrumFill, RiffArticulation, RiffMotif } from './patterns';

export { DRUM_LAYERS, LAYERS } from './types';
export type {
  ChordFamily,
  ChordInfo,
  DrumHit,
  DrumLayer,
  Layer,
  MusicEvent,
  NoteEvent,
  NoteOffEvent,
  NoteOnEvent,
  PitchedLayer,
  SequencerStatus,
  StepResult,
} from './types';
