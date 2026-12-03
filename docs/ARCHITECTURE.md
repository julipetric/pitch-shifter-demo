# Architecture for Pitch-Shifter Demo

Everything audible happens in the browser: the player plays a static recording, changes its tempo with the media element and its pitch with an `AudioWorklet` written for this project, and the Pitch Match game synthesises its own notes. The .NET API is an optional extra that renders a high-quality SoundTouch version of the track for download. This document follows the stack in [STACK.md](STACK.md).

## System context
```mermaid
flowchart LR
  User[User]
  subgraph Browser
    App[AngularApp]
    Worklet[PitchShifterWorklet]
    WebAudio[WebAudioGraph]
  end
  Track[(StaticTrackFile)]
  Api[DotNetApi]
  SoundTouch[SoundTouchRender]

  User --> App
  App --> Track
  App --> WebAudio
  WebAudio --> Worklet
  App -. "Download HQ, health check" .-> Api
  Api --> SoundTouch
```

## Core components
### Frontend (Angular)
- **Shell** (`AppComponent`): the top bar with the Player / Pitch Match switch, the routed view and the footer. The shortcuts button, the HQ renderer status, the recording credit and the API link belong to the player and show on its route only. Routes (`app.routes.ts`): `''` is the player, part of the initial bundle; `play` loads the game on demand in its own chunk.
- **Playback engine** (`PlaybackEngine`, `playback/`): a root service that owns the player's `<audio>` element once the view attaches it. Tempo is `playbackRate` with `preservesPitch`; tape mode switches preservation off so the rate also moves the pitch. State (playing, buffering, position, volume, parameters) lives in signals. `timeline.ts` converts between the source timeline (the recording) and the playback timeline (what the listener hears). Leaving the player detaches the element and stops playback; coming back attaches a new one at the kept position and parameters.
- **Pitch shifter** (`dsp/`, `playback/pitch-shift-stage.ts`): `PitchShifter` is a plain TypeScript, allocation-free core: two Hann-windowed grains read a circular buffer at `2^(semitones/12)`, restart on correlation-aligned delays, interpolate with Catmull-Rom and smooth the parameter over 20 ms, with a click-free dry bypass at 0 semitones. `pitch-shifter.worklet.ts` wraps it as an `AudioWorkletProcessor`; `scripts/build-worklets.mjs` bundles it into a string module that the app loads through a Blob URL, so the worklet ships inside the hashed main bundle. `PitchShiftStage` hosts it between the element and the analyser, and the pitch knob is disabled where `AudioWorklet` is unavailable.
- **Shared audio context** (`AudioContextService`): one lazily created `AudioContext`, created on the first Play or Start gesture and shared by the player and the game.
- **Live analysis** (`AudioAnalysisService`, `SpectrumAnalyzerComponent`, `StageLightDirective`): the element feeds the pitch stage, then an `AnalyserNode`; the spectrum draws 48 log-spaced bands and the stage light tints a glow behind the stage with the dominant frequency. Both run in `requestAnimationFrame` loops outside Angular's zone with pre-allocated buffers.
- **Waveform lanes** (`WaveformViewComponent`, `TrackAnalysisService`, `WaveformFrequencyService`): the track is fetched and decoded once at 8 kHz; the service reduces it to peaks and, in chunks that yield to the main thread, finds a dominant frequency per time segment with an FFT. Both lanes draw the same bars on a canvas; the processed lane shifts their colours by the pitch change. The playhead arrives as the `--wf-progress` CSS custom property, written per frame outside the zone.
- **Controls** (`KnobComponent`, `music/presets.ts`, `music/intervals.ts`): rotary controls following the WAI-ARIA slider pattern, presets that set all parameters at once, and musical readouts (interval names, speed multipliers). Pitch and tempo changes apply as the knob moves.
- **Pitch Match** (`game/`): three difficulties defined once as data in `difficulty.ts` (target kind, whether the target can be replayed, target duration, knob step) and read by the rules, the session, the sound and the view. On Easy and Medium the target is a note of twelve-tone equal temperament (`music/notes.ts`, A4 = 440 Hz) between A3 and A4, the knob moves in whole semitones and rests on a note, and a round scores 150 for the right note, 50 for a neighbour (Close) and 0 beyond; Hard keeps any frequency in the range, a 5-cent knob and scoring to the cent. Easy lets the player replay the target, Medium and Hard play it once, and Hard plays it for 0.8 s where the others play it for 1.4 s. `pitch-match.ts` holds the pure, seeded rules (rounds for a difficulty, scoring, wording of an error in semitones or cents). `PitchMatchSession` is a signal state machine (intro, listening, tuning, result, summary) whose transitions apply only in their source phase: the difficulty changes only in the intro and the summary, and replaying the target is refused where the difficulty forbids it. `GameAudio` has the Web Audio voices (target and player notes, glide, beating, a detent tick for the stepped knob, chimes), and `PitchMatchComponent` the timing, keyboard and feedback. The title screen's difficulty selector is an ARIA radio group; `/play?level=easy|medium|hard` preselects a level and the choice is written back with `replaceUrl`. The best score is kept per difficulty in `localStorage`, and a score saved by earlier versions under the bare key counts as Hard's. The confetti is a canvas outside the zone.
- **Optional server wiring** (`BackendStatusService`, `HqRenderService`, `AudioApiService`): a health check with capped backoff shows the API's state in the topbar without ever blocking the player; "Download HQ" fetches the render for the current parameters and saves it as an MP3. The API base URL is a build-time constant, empty by default so calls go to the origin that served the page.
- **First paint**: `index.html` carries an inline pre-boot screen that Angular replaces on bootstrap, plus the `og:*` and Twitter card tags.

### Backend (.NET), optional
- **Minimal API endpoints** (`Program.cs`): `/api/audio/stream`, `/api/audio/metadata`, `/health`, `/diagnostics/audio`. The app itself uses `/health` and the stream endpoint for the HQ download.
- **AudioProcessingParameters**: validates and normalises tempo, pitch and preserve-pitch query values.
- **AudioStreamService**: resolves the sample file, serves it as-is for neutral parameters, delegates to the processor otherwise, and falls back to a generated tone when no usable sample exists.
- **IAudioProcessor** / **SoundTouchAudioProcessor**: pitch/tempo processing with SoundTouch, encoded to MP3 with LAME and written to a pipe that backs the HTTP response.
- **NAudio pipeline**: decodes source audio (NLayer's managed decoder for MP3, `WaveFileReader` for WAV).

## What happens when you press Play
```mermaid
flowchart TD
  Click[PlayClick]
  Ctx[AudioContextService]
  Engine[PlaybackEngine]
  Element[AudioElement]
  Shifter[PitchShifterWorklet]
  Analyser[AnalyserNode]
  Out[Speakers]
  Visuals[CanvasVisuals]
  Knobs[TempoAndPitchKnobs]

  Click --> Ctx
  Click --> Engine
  Engine --> Element
  Element --> Shifter
  Shifter --> Analyser
  Analyser --> Out
  Analyser --> Visuals
  Knobs -- "playbackRate" --> Element
  Knobs -- "semitones AudioParam" --> Shifter
```

Neither knob makes a request. The tempo reaches the element as a playback rate, and the pitch reaches the worklet as an `AudioParam`, so a change is heard while the knob moves.

## Responsibilities and boundaries
- **Frontend**: everything the listener hears or sees: playback, tempo, pitch, analysis, visuals and the game.
- **Backend**: an on-demand, high-quality render of the track, stateless per request. The browser preview plays a 128 kbps copy of the track to keep the page light; the backend keeps the original 256 kbps file as the source of the render, which it encodes at 256 kbps. Processed streams use MP3 for size and do not support range requests.
- **Processing layer**: the API's SoundTouch implementation sits behind `IAudioProcessor` so it can be replaced.

## Non-functional considerations
- **Latency**: control changes reach the sound within a render quantum (about 2.7 ms at 48 kHz); the worklet is measured at about 130 times faster than real time for stereo.
- **Performance**: zoneless change detection with `OnPush` components and signals; animation loops that write to the canvas or the DOM without change detection and stop when nothing moves; a lazy game route; peaks and colour lookup tables precomputed for the canvases.
- **Reliability**: the app does not depend on the API to play, shift or play the game. Without `AudioWorklet` the pitch knob is disabled and tempo and tape mode still work. If the source cannot be opened for processing, the API streams the original file, and if no usable sample exists it serves a generated tone.
- **Scalability**: a stateless API with no in-memory session state.

## Deployment layout
- **Docker Compose**: nginx serves the Angular bundle, including the track, and proxies `/api`, `/health`, `/diagnostics` and `/swagger` to the backend container, so the browser uses a single origin.
- **Free-tier cloud**: frontend on Azure Static Web Apps (or Vercel/Netlify), backend on Azure App Service (or Render/Fly.io). `frontend/public/staticwebapp.config.json` rewrites unknown paths to `index.html`, so a deep link such as `/play` reaches the app. The frontend is built with the backend's address and the backend lists the frontend origin under `Cors:AllowedOrigins`.
- **Notes**: a free-tier API can take about 20 seconds to wake; only the HQ download waits for it. See [DEPLOYMENT.md](DEPLOYMENT.md).
