# Stack for Pitch-Shifter Demo

## Goals the stack must support
- Instant, in-browser pitch and tempo control: a knob change is heard while the knob moves.
- Visual comparison of original vs processed waveform, and a live spectrum.
- A small, polished game built on the same audio and design primitives.
- An optional server render for a high-quality download.
- A demo-friendly, low-cost deployment that works while the API is asleep.

## Core stack
### Frontend (Angular)
- **Angular + TypeScript**: standalone components, signals and `OnPush`; the game is a lazily loaded route.
- **Angular Material**: the preserve-pitch slide toggle and tooltips, themed with `mat.theme` and mapped onto the app's design tokens.
- **Design system**: CSS custom properties in `src/styles.scss` (SCSS), self-hosted Oxanium and Barlow fonts (`@fontsource`), and one spectral colour scale (`visual/spectral-palette.ts`) for everything derived from audio.
- **Custom controls**: an SVG rotary knob implementing the WAI-ARIA slider pattern; styled native range inputs for seek and volume; the Popover API for the shortcut reference.
- **Web Audio API**: the shared `AudioContext`; an `AudioWorklet` running the project's own `PitchShifter` (`src/app/dsp`) for pitch at constant tempo; an `AnalyserNode` for the spectrum and the stage light; oscillators and gain envelopes for the game's voices; `decodeAudioData` and `OfflineAudioContext` + `AnalyserNode` for the waveform analysis.
- **HTMLMediaElement**: tempo through `playbackRate` and `preservesPitch`, and tape mode by switching preservation off.
- **esbuild** (already shipped with the Angular CLI): `scripts/build-worklets.mjs` type-checks the worklet entry with `tsconfig.worklet.json` and bundles it into a string module, which the app loads through a Blob URL.
- **Canvas 2D**: waveform, spectrum and confetti rendering.
- **Performance patterns**: zoneless change detection (no zone.js in the bundle), `ChangeDetectionStrategy.OnPush` and signals, `@defer` for the waveform lanes, a lazy route for the game, `requestAnimationFrame` loops that write straight to the canvas or the DOM with pre-allocated buffers, and CSS custom properties driving compositor-only transforms for the playhead.
- **RxJS**: used where streams of time fit, such as the backoff of the server health check.

### Backend (.NET), optional
The API renders a high-quality SoundTouch version of the track for the "Download HQ" button and answers the health check. The app plays, shifts and runs the game without it.

- **ASP.NET Core Web Minimal API**: streaming endpoints and parameterized audio processing.
- **NAudio** with **NLayer** (managed MP3 decoder): audio file decoding and sample pipeline.
- **SoundTouch.Net**: time-stretching and pitch-shifting behind the `IAudioProcessor` abstraction.
- **NAudio.Lame**: MP3 encoding of processed output.
- **Async I/O**: `async/await` streaming to avoid thread starvation.
 - **Processed output**: MP3 streaming for reduced payload size; range disabled for processed streams.

## Supporting tech
- **Logging**: built-in `ILogger`.
- **Testing**: xUnit for .NET (unit tests plus in-process HTTP tests), Jasmine/Karma for the Angular app, including the DSP core on synthetic signals and the game's rules and state machine.
- **Build/CI**: GitHub Actions builds and tests both halves and smoke-tests the Docker Compose stack.
- **Containers**: Docker Compose runs the API and an nginx-served frontend behind one port.
- **Storage**: a bundled sample audio file, served as a static asset by the frontend and read by the API for renders (see `Content/Samples/README.md`).

## Deployment (free-tier first)
### Default recommendation
- **Frontend**: Azure Static Web Apps (free tier) for Angular.
- **Backend**: Azure App Service Free (F1) for ASP.NET Core API.

### Alternatives
- **Frontend**: Vercel or Netlify (free tier).
- **Backend**: Render or Fly.io free tier (expect cold starts).

### Trade-offs to call out in the demo
- Cold starts and limited throughput are acceptable because only the HQ download needs the API.
- Static Web Apps needs `staticwebapp.config.json` (in `frontend/public`) to rewrite deep links such as `/play` to the app.
- CORS must be enabled for the hosted frontend, which fetches the HQ render cross-origin.

## Mapping to requirements and showcase concepts
- **Pitch/tempo control**: the media element's `playbackRate` for tempo and the from-scratch `PitchShifter` in an `AudioWorklet` for pitch, with no request per change; SoundTouch.Net behind `IAudioProcessor` for the optional HQ render.
- **Waveform analyzer**: `decodeAudioData` + a chunked FFT for dominant-frequency colouring, drawn on a Canvas in Angular; a live spectrum of the playing audio.
- **Game**: pure rules, a signal state machine, synthesised voices and canvas feedback, in a lazy route.
- **Performance**: Zoneless change detection, OnPush, signals, animation loops that never trigger change detection, zero per-frame allocation in the render loops and the DSP core.
- **SOLID/DIP**: `IAudioProcessor` and `IAudioStreamService` interfaces on the server; the DSP core has no Web Audio dependency, so tests drive it directly.
- **Networking**: the API's chunked HTTP streaming of MP3 for the HQ render; real-time transports such as UDP/RTP are outside the scope of this demo.
