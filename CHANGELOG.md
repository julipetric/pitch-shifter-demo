# Changelog

All notable changes to this project are documented here.

The format is inspired by [Keep a Changelog](https://keepachangelog.com/). Entries are grouped by
milestone and dated from the git history.

## [Unreleased]

### Fixed
- **Download HQ** saves only audio: a 200 answer of another type (such as the app's `index.html`, which a static host serves for unknown paths) is reported as a failed render. The HQ renderer status requires the API's JSON health answer, so it reads "unavailable" when the app is built without the API's address.

### Added
- `npm run build:azure`: the production build with the live API's address, for the Static Web Apps deployment. The Live demo workflow checks that the deployed bundle names the API.
- Pitch Match difficulties, defined as data in `game/difficulty.ts`: **Easy** and **Medium** target a note of twelve-tone equal temperament between A3 and A4 and the knob moves in whole semitones, always resting on a note (the readout shows the note name with its frequency, and `aria-valuetext` speaks it); **Hard** is the continuous game, any frequency in the range with a 5-cent knob and scoring to the cent. Easy keeps "Hear target" and the `T` key; Medium and Hard play the target once, and Hard plays it for 0.8 s instead of 1.4 s.
- Scoring on the notes: the right note is Perfect (150 points), a semitone off is Close (50) and two or more is Off (0). The result card words the error in semitones ("1 semitone sharp", "On the note") and its meter reads in semitones with a mark at each; the summary bars and the spoken results do the same.
- A difficulty selector on the title screen, an ARIA radio group with arrow, Home and End keys, which opens on the level played last (Medium at first). `/play?level=easy|medium|hard` preselects a level and the route's query parameter follows the choice (`replaceUrl`). A badge in the game header shows the level, and the summary offers "Play again" on the same level and "Change difficulty".
- A best score per difficulty. The score saved under the old single key counts as Hard's best, since it was earned in the continuous game.
- `music/notes.ts`: MIDI and frequency conversion and note names with sharps ("C#4"), and a short detent tick in `GameAudio` as the stepped knob settles on each note.

### Changed
- Angular 19 to 22, one major at a time with `ng update` (core, CLI, Material and CDK 22.3; TypeScript 6.0; `istanbul-lib-instrument` for Karma coverage). The Karma and Jasmine runner and the `application` builder stay. Angular 22 needs Node 22.22.3 or later, or 24.15 or later, so CI tests Node 22 and 24 instead of 20 and 22. The analyser buffers are typed `Float32Array<ArrayBuffer>` and `Uint8Array<ArrayBuffer>` for TypeScript 5.9 and later; the specs use `TestBed.tick()` instead of the deprecated `TestBed.flushEffects()`.
- Zoneless change detection: `provideZonelessChangeDetection()` replaces zone.js, which leaves the production bundle (the initial bundle goes from 489.1 kB to 483.4 kB raw, 129.8 kB to 120.3 kB estimated transfer, although the framework itself grew). The specs run zoneless and load zone.js only for `fakeAsync`, so `zone.js` moves to `devDependencies`. The `NgZone.runOutsideAngular` wrappers around the animation loops are gone: the loops write straight to the canvas or the DOM and never set a signal, so they trigger no change detection.
- `PitchMatchSession` takes a difficulty (Medium by default), snaps the knob to whole semitones on the notes, goes back to the title from the summary, and refuses to replay the target where the difficulty forbids it.
- `createRounds` and `judgeRound` take the difficulty; a result records the difficulty it was played on. `midiToHz` moved from `game/pitch-match.ts` to `music/notes.ts`.
- The title screen's copy no longer promises scoring to the cent, which only Hard does; `docs/images/pitch-match.png` shows an Easy round.

## [2026-12-03] A wider spectral scale

### Changed
- `visual/spectral-palette.ts`: the colour scale spans five octaves (40 Hz–1.28 kHz) and sweeps about 225 degrees of hue, azure through violet and hot pink to amber and yellow, interpolated in OKLCH with lightness rising with frequency. A pitch shift now recolours the Processed lane clearly: the mean colour difference (OKLab ΔE) for ±12 semitones is about 2.4 times what it was. The spectrum's axis reads 40 Hz, 320 Hz and 1.28 kHz, and the CSS gradient blends in OKLCH too.
- The bundled track is *Commercial* by Sub_Clair (Pixabay Content License); `public/audio/commercial.mp3`, a 128 kbps copy, replaces the previous recording; the backend keeps the original 256 kbps file for the HQ render.

## [2026-12-02] In-browser playback, real-time pitch, Pitch Match and presentation polish

### Added
- A client-side playback engine (`PlaybackEngine`): the player plays the track from a static file (`public/audio/commercial.mp3`) and applies tempo through `playbackRate` and `preservesPitch`, so tempo and tape mode change instantly and need no request.
- A real-time pitch shifter written for this project (`src/app/dsp`): two Hann-windowed grains on a circular buffer with correlation-aligned restarts, Catmull-Rom interpolation, 20 ms parameter smoothing and a click-free bypass, wrapped in an `AudioWorklet` that `scripts/build-worklets.mjs` bundles into a string module (loaded through a Blob URL). The pitch knob is disabled where `AudioWorklet` is unavailable.
- Pitch Match at `/play`: five rounds of tuning a knob to a synthesised target, scored to the cent, with a signal state machine, Web Audio voices, canvas confetti, a count-up score, a best score in `localStorage` and full keyboard play. The route is lazy and adds a separate chunk to the build.
- `BackendStatusService` and the topbar status ("HQ renderer ready / waking up / resting"), and `HqRenderService` with a "Download HQ" button that saves the server's SoundTouch render.
- `AudioContextService`: one `AudioContext` shared by the player and the game.
- `frontend/public/staticwebapp.config.json`: Azure Static Web Apps rewrites unknown paths to `index.html`, so deep links such as `/play` open the app.
- Link previews: `og:*` and `twitter:card` tags with a 1200 × 630 `og-image.png`, and an accurate page description.
- An inline pre-boot screen in `index.html` (brand mark and a loading line) that Angular replaces on bootstrap.
- A pulsing spectral ring on the Play button until the track has played once (a still ring under reduced motion), and a slightly larger Play button.
- `docs/images/pitch-match.png`, a new `hero.png` and a new `demo.gif` (player, then a game round).

### Changed
- `AppComponent` is a shell (top bar with the Player / Pitch Match switch, router outlet, footer); the player is `PlayerComponent` at `/`. Both use `OnPush` and signals.
- The recording credit, the API reference link and the HQ renderer status show on the player route only; the game uses neither a recording nor the server.
- In Pitch Match the knob's focus ring shows only while the last input was a key (the knob exposes `--knob-focus-opacity`), and the score label sits next to its value.
- The waveform lanes decode the track once (`TrackAnalysisService`) and the processed lane shows the same bars in the colours of the processed pitch.
- The README is rewritten for a frontend and game reviewer: the live links and both screenshots first, what to try, what is technically interesting, and the browser-first architecture. `docs/ARCHITECTURE.md`, `docs/STACK.md` and `frontend/README.md` describe the in-browser engine, the game and the optional API.
- The API is optional: the app works while it is asleep, and only "Download HQ" waits for it.

### Removed
- WaveSurfer.js, the server-streamed playback path (`ServerPitchRoute`, the stream reloads and their notices) and `AudioFacadeService`.
- `docs/images/original-only.png` and `docs/images/tempo-115-pitch-minus-4.png`, which the README no longer shows.

## [2026-11-30] Live demo

### Added
- Links to the hosted app and its Swagger UI in the README.
- GitHub Actions workflow (`.github/workflows/live-demo.yml`) that checks the hosted frontend, the API health endpoint and the cross-origin metadata request every six hours, with its status badge in the README.

## [2026-11-21] Frontend redesign

### Added
- A dark "audio console" design system: tokens in `frontend/src/styles.scss`, self-hosted Oxanium and Barlow fonts (`@fontsource-variable/oxanium`, `@fontsource/barlow`), and an Angular Material theme mapped onto the tokens.
- `visual/spectral-palette.ts`: one logarithmic, OKLab-interpolated colour scale (50 Hz–10 kHz, violet to gold, lightness rising with frequency) for everything derived from audio.
- `KnobComponent`: SVG rotary control for tempo and pitch with drag, wheel, WAI-ARIA slider keys, double-click and reset button; the pitch knob names the interval and shows the tape-style shift while pitch preservation is off.
- Presets (Original, Slow motion, Practice, Chipmunk, Giant, Nightcore) with indicator lights, in `music/presets.ts`; interval names and readouts in `music/intervals.ts`.
- `AudioAnalysisService`, `SpectrumAnalyzerComponent` (live 48-band spectrum that doubles as the colour legend) and `StageLightDirective` (a glow behind the stage tinted by the dominant frequency).
- Click-to-seek and hover time on both waveforms; mute; keyboard shortcuts with an on-screen reference (`?`, `ShortcutsDialogComponent`); server status with a retry notice; buffering indicator on the play button.
- `AudioApiService.buildDocsUrl()` for the footer's API reference link; SVG favicon and brand mark.
- OpenSpec change `2026-11-20-frontend-redesign` and the updated `frontend-app`, `frontend-audio-transport` and `frontend-waveform-analyzer` specs.

### Changed
- The waveform views (`WaveformViewComponent`, formerly `WaveformSnippetComponent`) show the whole original and processed tracks, aligned by musical position, and no longer reload when the user seeks. Bars use the spectral scale; the playhead is driven per frame through the `--wf-progress` CSS custom property outside Angular's zone.
- The page is a stage (track, live spectrum, waveforms, transport) and a deck (knobs, pitch mode, presets), side by side from 1180 px and stacked on narrower screens.
- `WaveformFrequencyService` keeps the dominant-frequency analysis only: colour mapping lives in the palette module, and each view scales its bars from the peaks it draws.
- Seek and volume are styled native range inputs; the play button, timecode and volume form a transport strip under the waveforms.
- The `<audio>` element requests streams with `crossorigin="anonymous"`, required to route it through the Web Audio analyser.
- Global styles are SCSS (`src/styles.scss`), including the shared control primitives; the per-component style budget is 8 kB (warning) / 16 kB (error).

### Fixed
- A second tempo change made at the same playback position (for example two changes before pressing Play) was dropped by the update debounce.
- The waveform playhead no longer drifts from the audio after a seek into processed audio.

### Removed
- The prebuilt `azure-blue` Material theme and the Google Fonts links for Roboto and Material Icons.
- `WaveformFrequencyService.getNormalizationPeak()` and the full-track scan behind it.

## [2026-11-12] Containers, tests, CI and documentation

### Added
- `docker-compose.yml`, `backend/Dockerfile` and `frontend/Dockerfile`: `docker compose up --build` serves the app on one port, with nginx proxying `/api`, `/health`, `/diagnostics` and `/swagger` to the backend.
- xUnit test project `backend/pitch-shifter-demo-backend.Tests` and `backend/PitchShifterDemo.sln`, covering parameter validation, sample resolution, the fallback tone, metadata, start offsets and the HTTP endpoints.
- Angular specs for the time pipe, `AudioApiService`, `AudioFacadeService`, `WaveformFrequencyService` and `AppComponent`, with a Karma configuration (`CHROME_BIN`, `ChromeHeadlessNoSandbox`) and an `npm run test:ci` script.
- GitHub Actions workflow (`.github/workflows/ci.yml`): backend build and tests, frontend build and tests on Node 22 and 24, and a Docker Compose smoke test that requests a processed MP3 stream.
- `Cors:AllowedOrigins` and `HttpsRedirection:Enabled` configuration keys for the backend.
- `AUDIO_API_BASE_URL` build-time constant for production frontend builds (`ng build --define`).
- `docs/DEPLOYMENT.md` (Docker and Azure deployment, replacing the personal notes that lived in `scripts/`), screenshots in `docs/images/`, an MIT `LICENSE`, and a rewritten README.
- Public-domain sample recording (*Maple Leaf Rag*, U.S. Air Force Band) with its license and source documented in `backend/pitch-shifter-demo-backend/Content/Samples/README.md`.

### Changed
- The frontend resolves the API base URL against the page origin; an empty base URL targets the origin that served the app.
- Production builds no longer point at a fixed hosted backend.
- `backend/README.md`, `frontend/README.md`, `docs/ARCHITECTURE.md`, `docs/STACK.md` and the Azure guides describe the code as it is: waveform analysis, minimal API endpoints, CORS configuration and Windows App Service hosting.
- `.cursor/` (editor tooling generated by `openspec init`) is no longer tracked.

### Removed
- The original sample recording, which could not be redistributed, and its history. The git history was rewritten to drop it, so existing clones need a fresh `git clone`.

## [2026-02-26] Audio facade

### Changed
- Extracted `AudioFacadeService` from `AppComponent`; it owns the pitch, tempo and preserve-pitch parameters and exposes the track metadata as an observable.

## [2026-02-24] Frontend refactoring

### Added
- `AudioApiService` (stream URL building and metadata requests), `FormatTimePipe` and the `AUDIO_API_BASE_URL` injection token.
- `WaveformFrequencyService`: chunked FFT that finds the dominant frequency per time segment, with an explanatory note in `waveform-frequency.service.md`.

### Changed
- `WaveformSnippetComponent` delegates frequency analysis to the new service and colours bars progressively as chunks finish.
- General clean-up of `AppComponent` and its styles.

## [2026-02-23] Waveform comparison

### Added
- Waveform view (`WaveformSnippetComponent`, WaveSurfer.js): original and processed audio side by side, with bars coloured by dominant frequency (#6).

### Fixed
- Dependency and runtime fixes for deployment builds: NAudio.Core with a managed NLayer MP3 decoder and an `AssemblyResolve` redirect for legacy NAudio references.

## [2026-02-22] Backend, streaming and pitch/tempo control

### Added
- ASP.NET Core 8 Minimal API with `/health`, launch settings, Azure deployment guide and Swagger (#2, #3).
- Audio streaming from a configurable samples folder (`Audio:SamplesPath`, `Audio:DefaultFileName`) with a generated fallback tone (#3).
- Frontend audio transport: play/pause, seek, volume and track metadata from `/api/audio/metadata` (#4).
- `/diagnostics/audio` endpoint and bundling of sample files into build output.
- Pitch and tempo control (#5): `AudioProcessingParameters` validation, `IAudioProcessor` with a SoundTouch implementation, MP3 encoding with LAME, `startSeconds` offsets, a preserve-pitch toggle and the matching sliders.
- Angular frontend boilerplate (#1), Azure Static Web Apps deployment guide and OpenSpec change artifacts under `openspec/`.

## [2026-02-21] Initial setup

### Added
- Repository scaffolding, baseline documents and developer bootstrap scripts (`scripts/dev-setup.ps1`, `scripts/dev-setup.sh`).
