# Pitch Shifter

[![CI](https://github.com/julipetric/pitch-shifter-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/julipetric/pitch-shifter-demo/actions/workflows/ci.yml)
[![Live demo](https://github.com/julipetric/pitch-shifter-demo/actions/workflows/live-demo.yml/badge.svg)](https://github.com/julipetric/pitch-shifter-demo/actions/workflows/live-demo.yml)

A real-time pitch and tempo shifter that runs entirely in the browser, with a colour-coded live
spectrum, and **Pitch Match**, a small game built on top of it. Angular 22, Web Audio, Canvas.

**[Open the player](https://red-bay-079c0471e.4.azurestaticapps.net)** ·
**[Play Pitch Match](https://red-bay-079c0471e.4.azurestaticapps.net/play)** ·
[Source](https://github.com/julipetric/pitch-shifter-demo)

![The player mid-playback with the Giant preset, an octave down: the original and processed waveforms coloured by frequency, the live spectrum, and the tempo and pitch knobs beside them](docs/images/hero.png)

![Pitch Match: a Perfect round with confetti bursting from the knob](docs/images/pitch-match.png)

## Try it in 30 seconds

1. Open the [player](https://red-bay-079c0471e.4.azurestaticapps.net) and press **Play**.
2. Pick the **Giant** or **Chipmunk** preset, or drag the **Pitch** knob (or press `[` and `]`). The sound
   follows your hand with no wait, and the processed waveform takes the colours of its new pitch.
3. Open [Pitch Match](https://red-bay-079c0471e.4.azurestaticapps.net/play) and pick a difficulty:
   **Easy** (notes of the scale, replay the target with `T`), **Medium** (notes, one listen) or **Hard**
   (any frequency, one short listen, scored to the cent). Turn the knob until your note matches the target
   and press `Enter` to lock in. Five rounds. Headphones help. `/play?level=hard` opens a level directly.

![Playing the track, picking presets and dragging the knobs, then a round of Pitch Match](docs/images/demo.gif)

Everything you hear and see runs in the browser. Only the **Download HQ** button calls the .NET API,
which is hosted on a free tier, so that one button can take about 20 seconds the first time.

## What's interesting for a frontend engineer

- **A real-time pitch shifter, written from scratch** (`frontend/src/app/dsp`). Two Hann-windowed
  grains read a circular buffer at `2^(semitones/12)`, restart on correlation-aligned delays, use
  Catmull-Rom interpolation and smooth the knob over 20 ms; at 0 semitones it bypasses cleanly. The
  core is plain TypeScript with no Web Audio dependency, unit-tested on synthetic signals, and wrapped by
  an `AudioWorklet`. Measured on a 440 Hz tone across 14 shifts from −12 to +12 semitones, the worst pitch
  error is 0.5 cent; stereo runs about 130 times faster than real time (0.02 ms of the 2.7 ms render
  quantum, Node 24); `process()` allocates nothing; sweeps and preset jumps are tested for clicks.
- **Instant tempo.** Tempo is the media element's `playbackRate` with `preservesPitch`, and tape mode
  switches preservation off, so there is no request and no wait.
- **Canvas at 60 fps, without change detection.** The spectrum, the waveform lanes, the stage glow and the
  confetti draw in `requestAnimationFrame` loops with pre-allocated buffers (no allocation per frame)
  that stop when nothing moves. The playhead is a CSS custom property read by a compositor-only
  `transform`.
- **One colour scale for sound.** `spectral-palette.ts` maps 40 Hz–1.28 kHz (five octaves)
  logarithmically onto an OKLCH-interpolated scale, azure through violet and pink to yellow, whose
  lightness rises with frequency (a unit test guards it), so a pitch shift visibly recolours the
  Processed lane. Interface chrome stays neutral, so colour always means pitch.
- **An accessible custom knob.** WAI-ARIA slider with drag, Shift for fine control, wheel, arrows, Page
  Up/Down, Home/End and double-click reset; spoken values such as "plus 7 semitones, perfect fifth up";
  forced-colours and reduced-motion support.
- **The minigame.** Three difficulties defined as data (`game/difficulty.ts`): Easy and Medium target the
  notes of the scale with a knob that moves in whole semitones and scores by semitone, Hard targets any
  frequency and scores to the cent. Pure rules (`game/pitch-match.ts`: seeded rounds, scoring) under a
  signal state machine (intro, listening, tuning, result, summary) in which every transition applies only
  in its source phase, and replaying the target is illegal where the difficulty forbids it. Synthesised
  voices with glide and beating as the notes converge, a detent tick on the stepped knob, tiered chimes, a
  count-up score, canvas confetti, a best score per difficulty in `localStorage` and full keyboard play.
- **Modern Angular.** Zoneless change detection (no zone.js in the bundle), standalone components,
  signals, `OnPush`, `@defer` for the waveform lanes and a lazy route for the game: the initial bundle is
  483.4 kB (120.3 kB estimated transfer) and the game adds a separate 57.3 kB chunk (14.8 kB) only when
  `/play` is opened. 502 specs.
- **First paint.** An inline pre-boot screen (brand mark and a loading line) covers the dark gap before
  Angular boots, and `og:*` tags give shared links a preview.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser: everything you hear"]
    UI["Angular app<br/>player + Pitch Match (lazy)"]
    ENG["PlaybackEngine<br/>&lt;audio&gt; + playbackRate"]
    WK["AudioWorklet<br/>PitchShifter"]
    AN["AnalyserNode"]
    CV["Canvas<br/>spectrum, waveforms, glow, confetti"]
    GA["GameAudio<br/>oscillator voices"]
  end
  MP3[("commercial.mp3<br/>static asset")]
  OUT(("Speakers"))
  subgraph Server["Optional: .NET 8 API"]
    API["/api/audio/stream, /health"]
    ST["SoundTouch + LAME"]
  end

  UI --> ENG
  MP3 --> ENG
  ENG --> WK --> AN --> OUT
  AN --> CV
  UI --> GA --> OUT
  UI -. "Download HQ" .-> API --> ST
```

The track is a static asset. The player plays it through the media element (tempo), an `AudioWorklet`
(pitch) and an analyser that feeds the visuals; the game synthesises its own notes. The .NET API renders
a high-quality SoundTouch version of the track on demand for **Download HQ** and is optional: the app
works while it sleeps, and the topbar shows its state. More detail:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/STACK.md](docs/STACK.md).

## Quick start

With Docker (the app and the API behind one port):

```bash
git clone https://github.com/julipetric/pitch-shifter-demo.git
cd pitch-shifter-demo
docker compose up --build        # http://localhost:8080 (APP_PORT=9000 for another port)
```

Frontend only (Node.js 22.22.3 or later, or 24.15 or later):

```bash
cd frontend
npm ci
npm start                        # http://localhost:4200
npm run build                    # production bundle in dist/pitch-shifter-demo-frontend/browser
```

`npm start`, `build`, `watch` and `test` first run `npm run build:worklets`, which type-checks and bundles
the AudioWorklet into `src/app/dsp/generated/` (gitignored). Run it yourself before calling `ng`
directly. Add the API with `dotnet run --project backend/pitch-shifter-demo-backend` (.NET 8 SDK) when you
want **Download HQ**; see [docs/SETUP.md](docs/SETUP.md), [frontend/README.md](frontend/README.md) and
[backend/README.md](backend/README.md) (endpoints, parameters and configuration).

## Tests

```bash
cd frontend && npm run test:ci   # 502 Jasmine specs in headless Chromium or Edge (CHROME_BIN)
dotnet test backend/PitchShifterDemo.sln                  # backend, xUnit
```

The frontend specs cover the DSP core (pitch accuracy, clicks, real-time factor), the playback engine,
the game's rules, state machine and view, the knob, the palette and the shell. GitHub Actions
([`ci.yml`](.github/workflows/ci.yml)) builds and tests both halves and smoke-tests the Docker stack.

## Project structure

```
.
├── frontend/                          Angular 22 app
│   ├── public/                        track, favicon, og-image, staticwebapp.config.json
│   ├── scripts/build-worklets.mjs     bundles the AudioWorklet into a string module
│   └── src/app/
│       ├── dsp/                       PitchShifter core and its worklet
│       ├── playback/                  PlaybackEngine (tempo, tape mode), pitch stage
│       ├── player/                    the player view
│       ├── game/                      Pitch Match: rules, session, audio, view, confetti
│       ├── ui/                        knob, spectrum, stage light, shortcuts, HQ download
│       ├── waveform/                  waveform lanes and frequency analysis
│       └── visual/, music/, services/ palette, intervals and presets, analysis and API clients
├── backend/                           ASP.NET Core 8 Minimal API (HQ render) and its tests
├── docs/                              architecture, stack, setup, deployment, images
├── openspec/                          specifications and archived change proposals
├── CHANGELOG.md
└── docker-compose.yml
```

## Deployment

`docker compose up --build` runs the whole app on any host with Docker. The
[live demo](https://red-bay-079c0471e.4.azurestaticapps.net) splits it: Azure Static Web Apps serves the
bundle (`staticwebapp.config.json` routes deep links such as `/play` to the app) and Azure App Service
runs the API, documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), with guides for
[the backend](docs/AZURE-BACKEND-DEPLOY.md) and [the frontend](docs/azure-frontend-deploy.md). The
[Live demo workflow](.github/workflows/live-demo.yml) checks the hosted frontend and API every six hours.

## Sample audio

The bundled track is *Commercial* by Sub_Clair (Pixabay track 588311), used under the
[Pixabay Content License](https://pixabay.com/service/license-summary/), which allows free use, including
commercial use and modification, without attribution; the credit is given here as a courtesy. The
recording is not covered by this repository's MIT license.

The browser preview streams a 128 kbps copy (`frontend/public/audio/commercial.mp3`) to keep the page
light. The backend keeps the original 256 kbps file as the source of the HQ render, which it encodes at
256 kbps.
See [`backend/pitch-shifter-demo-backend/Content/Samples/README.md`](backend/pitch-shifter-demo-backend/Content/Samples/README.md).

## License

[MIT](LICENSE) © 2026 Julian Petric. The bundled recording is under the Pixabay Content License (see above).
