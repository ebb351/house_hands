# House Hands

Play a deep house track with your hands in the air. The app tracks both hands through your webcam and turns their pose, position and movement into drums, bass, chords and a riff. A music engine keeps everything in key and on the grid, so any combination of gestures sounds like music. A HUD is drawn over your hands, and coloured light around the picture pulses with what is playing.

Everything runs in the browser. There is no server, no account, and no audio or video leaves your machine. (The app calls itself "Gesture Synth" on screen.)

## Requirements

- Chrome on a laptop or desktop with a webcam
- Node.js 22 or newer
- Headphones or decent speakers (the bass is deep)

## Getting started

```bash
npm install
npm run dev
```

`npm install` also copies the MediaPipe runtime into `public/mediapipe/` and downloads the hand tracking model (a few MB, from Google's model storage). If that step fails, run `npm run fetch-assets`.

Then:

1. Open http://localhost:5173/ in Chrome and allow the camera.
2. Click the page and press **Space** to start the music. You will hear the kick on its own.
3. Raise your hands into the picture and play.

## How to play

The left hand runs the groove, the right hand runs the harmony. Every control is live: it only has effect while the hand is in the picture.

### Left hand: drums and bass

| Gesture | What it does |
|---|---|
| Each finger up | Switches one layer on: thumb = bass, index = hats, middle = clap, ring = percussion, pinky = shaker. A fist leaves only the kick. |
| Height | Intensity: busier patterns, more ghost notes, more open hats |
| Left ↔ right | Pattern variant (classic, skippy, driving, broken) |
| Roll (tilt the hand) | DJ filter on the groove: one way cuts the highs, the other cuts the lows |
| Flick | A drum fill into the next bar, picked at random from five |

### Right hand: chords and riff

| Gesture | What it does |
|---|---|
| Chord pose (which of index, middle, ring, pinky are up) | Picks the chord, which lands on the next bar. A fist rests the chords. Coming from a fist, the chord swells in quietly from the moment you form the pose (see Tips). |
| Height | How high the chords are voiced (the riff sits just above them), and how busy the riff is: low = sparse, middle = medium, high = busy |
| Left ↔ right | Chord brightness (filter). The far left also softens every hit (no bright click at the start of a chord). |
| Roll | Short stabs ↔ held pad; also the riff's notes, from tight plucks to long notes |
| Distance from the camera | Reverb and delay (further away = more) |
| Thumb out | Brings in the riff on the next 16th; thumb in stops it at once. You conduct it, you do not pick notes: it plays a short motif from the current chord, always in key, and changes motif every 8 bars |

### Chord poses

There are 15 poses, and every one maps to a chord that fits the current key and mood, so no pose can sound wrong. The number of fingers picks how far from home the chord feels:

| Fingers up | Feel |
|---|---|
| 1 | Home (settled) |
| 2 | Away (moving) |
| 3 | Tension (wants to resolve) |
| 4 | Lift (one big open chord) |

Which fingers you raise picks the variant within that group. The HUD and the control panel show the chord that is queued for the next bar.

### When a hand leaves the picture

- **Left hand out:** the groove plays to the end of the bar while its filter closes, then drops to the kick alone.
- **Right hand out:** the chord rings out through the reverb and delay, then rests.

So taking your hands away sounds like a breakdown, and bringing them back sounds like a drop.

## The screen

| Key | What it does |
|---|---|
| `Space` | Start / stop the music |
| `P` | Switch view: camera, control panel, or both |
| `T` | Open the tuning drawer |
| `I` | Show the tracking debug readout |
| `Shift+C` | Guided capture (see "If the chord poses misread") |

- **Control panel:** shows everything the hands are doing, and lets you set the key, mood (darker ↔ brighter), tempo, swing and chord richness. It also has the riff's controls (on / off, density, and "follows roll": turn it off to keep the riff's notes one medium length whatever the roll), the mixer, a sound chooser for bass, chords and the riff (the mixer's lead strip; pluck by default), and three drum kits. A hand in the picture owns its controls; the computer button on the panel hands everything back to keyboard and mouse.
- **Tuning drawer:** sliders for how far a hand has to move for each control. Use it to fit the ranges to where you sit and how you move.
- **Light strength:** a slider that turns the pulsing edge light down.

Your choices (sounds, kit, key, tempo, mixer, tuning, riff follows roll) are remembered in the browser.

### Without a camera

http://localhost:5173/music.html is the control panel on its own, played from the keyboard and mouse: `Space` start/stop, `V F D S A` for the layers, `G` for a fill, `J K L ;` for the chord fingers, `H` to rest the chords, `N` to start and stop the riff, and `1` `2` `3` for its density (sparse, medium, busy). The full key list is on the page.

To run the tracking on a video file instead of the camera, put the file in `public/test/` and open `/?video=/test/your-clip.mp4`.

## If the chord poses misread

The chord poses are recognised by comparing your fingers with stored examples, and those examples were recorded from one person's hands. If poses are often misread for you, record your own:

1. Press `Shift+C` in the camera view and follow the on-screen steps. The capture is saved to `recordings/` (or downloaded, if the dev server cannot save it).
2. Run `npm run calibrate -- recordings/<your-capture>.json`. This rewrites `src/features/posePrototypes.json` from your recording.
3. Reload the page.

## Tips

- Sit so both hands fit in the picture at a comfortable height, with even light on them.
- Chords change on the bar line, so form the pose a little early.
- Bringing the chords in from a fist: form the pose early in the bar and the chord swells in, darker and quieter, and arrives in full on beat 1. Form it at the last moment and it comes in on beat 1 quietly, then opens up over the first two beats. Close the fist again before the bar line to tease a chord without playing it.
- Try the patterns from a fist first: add one finger at a time on the left hand to bring the groove in.

## Development

```bash
npm test             # unit tests (Vitest)
npm run typecheck    # TypeScript
npm run build        # production build into dist/
npm run render -- out.wav   # render the engine to a WAV offline and print levels
```

The code is vanilla TypeScript on Vite, with MediaPipe for hand tracking and plain Web Audio for sound (no audio library).

| Folder | What it holds |
|---|---|
| `src/tracking/`, `src/features/` | Camera, hand landmarks, and the smoothed features made from them (fingers, roll, depth, speed) |
| `src/mapping/` | The table that says which hand feature drives which control, and the code that reads it |
| `src/music/` | The music core: keys, chords, voicing, patterns, fills, the riff, sequencer. Pure logic, no sound |
| `src/audio/` | The Web Audio engine: scheduler, synth and drum voices, effects, mixer |
| `src/hud/`, `src/light/` | The HUD over the hands and the edge light |
| `src/musicPanel/`, `src/tuning/` | The control panel and the tuning drawer |

To change what a gesture does, edit its row in `src/mapping/table.ts`.
