# Frontend (Angular)

Angular 22 client for the pitch-shifter demo (**pitch-shifter-demo-frontend**), two views in one dark
audio-console design:

- **Player** (`/`): tempo and pitch knobs, presets, a live spectrum and the original and processed
  waveforms side by side, coloured by frequency. Tempo is the media element's `playbackRate`; pitch is
  a from-scratch `AudioWorklet` shifter. Both react as the knob moves, with no server involved.
- **Pitch Match** (`/play`): a five-round game in which the player turns a knob until a note matches a
  target. It loads on demand in its own chunk.

The .NET API is optional: the app uses it only for the "Download HQ" render and a health check.

## Run

```bash
npm ci
npm start            # http://localhost:4200
```

Angular 22 needs Node.js 22.22.3 or later, or 24.15 or later.

`npm start`, `build`, `watch` and `test` run `npm run build:worklets` first, which bundles the
AudioWorklet into `src/app/dsp/generated/` (gitignored). Run it yourself before calling `ng` directly.

Everything but "Download HQ" works without a backend. For that button, start the API
(`dotnet run --project ../backend/pitch-shifter-demo-backend`); the development build calls it at
`http://localhost:5041` (see `src/environments/environment.ts`), and the backend allows
`http://localhost:4200` by default.

## Structure

```
public/
├── audio/commercial.mp3             the 128 kbps preview of the track, a static file
├── favicon.*, og-image.png          icons and the link-preview image
└── staticwebapp.config.json         Azure Static Web Apps: unknown paths fall back to index.html
scripts/build-worklets.mjs           type-checks and bundles the AudioWorklet into a string module
src/
├── index.html                       pre-boot screen, social meta tags
├── styles.scss                      design tokens, Material theme, element defaults
└── app/
    ├── app.component.*              shell: top bar with the section switch, router outlet, footer
    ├── app.routes.ts                '' → player, 'play' → game (lazy)
    ├── audio-api.token.ts           AUDIO_API_BASE_URL injection token
    ├── track.ts                     the track's metadata and URL
    ├── player/                      the player view: stage, transport, deck, keyboard shortcuts
    ├── playback/
    │   ├── playback-engine.service.ts   owns the <audio> element: tempo, tape mode, seeking, volume
    │   ├── pitch-shift-stage.ts         loads the worklet and hosts it in the analysis graph
    │   └── timeline.ts                  source timeline ↔ playback timeline
    ├── dsp/
    │   ├── pitch-shifter.ts         real-time pitch shifter (aligned two-grain delay line), no Web Audio
    │   ├── pitch-shifter.worklet.ts AudioWorklet processor around it
    │   ├── testing/                 signal helpers for the specs
    │   └── generated/               worklet bundle as a string, from scripts/build-worklets.mjs
    ├── game/                        Pitch Match
    │   ├── pitch-match.ts               pure rules: seeded rounds, cents, scoring
    │   ├── pitch-match-session.ts       signal state machine over the rules
    │   ├── game-audio.ts                Web Audio voices: target, player note, chimes
    │   ├── pitch-match.component.*      the view: timing, keyboard, feedback
    │   └── ui/                          round pips, result, summary, confetti, count-up
    ├── music/
    │   ├── intervals.ts             interval names, semitone and tempo readouts, tape pitch
    │   └── presets.ts               presets and matching against the current parameters
    ├── pipes/format-time.pipe.ts    seconds to m:ss
    ├── services/
    │   ├── audio-context.service.ts   the one AudioContext, shared by the player and the game
    │   ├── audio-analysis.service.ts  analyser behind the pitch stage, feeding the visuals
    │   ├── audio-api.service.ts       builds stream and docs URLs for the optional API
    │   ├── backend-status.service.ts  health check with capped backoff, for the topbar
    │   └── hq-render.service.ts       downloads the server's HQ render
    ├── ui/
    │   ├── knob/                    rotary control (WAI-ARIA slider), SVG
    │   ├── shortcuts/               keyboard shortcut reference, a popover
    │   ├── spectrum/                live spectrum analyser, canvas
    │   ├── stage-light/             glow tinted by the dominant frequency
    │   ├── backend-status/          topbar indicator of the HQ renderer
    │   └── hq-download/             "Download HQ" button
    ├── visual/spectral-palette.ts   frequency → colour scale shared by every visual
    └── waveform/
        ├── track-analysis.service.ts      decodes the track once, peaks and frequency colouring
        ├── waveform-view.component.*      canvas lane, playhead, click to seek
        └── waveform-frequency.service.*   chunked FFT: dominant frequency per segment (see the .md)
```

## Design system

- **Tokens** live in `src/styles.scss` as CSS custom properties: neutral graphite surfaces
  (`--c-bg`, `--c-surface*`, `--c-line*`), text (`--c-text*`), the spectral stops (`--spectral-0` to
  `--spectral-4`), a major-third type scale (`--fs-*`), spacing, radii and motion timings. The same
  file holds the shared control primitives: `.ghost-button`, `.icon-button`, `.section-label`, the
  `.range` input and `kbd`.
- **Layout:** the stage (track, live spectrum, waveforms, transport) and the deck (knobs, pitch mode,
  presets) sit side by side from 1180 px, so the controls and the waveforms they change are always in
  view together. Narrower screens put the deck under the stage, as a faceplate on tablets and as one
  column on phones.
- **Colour means frequency.** `visual/spectral-palette.ts` maps 40 Hz–1.28 kHz (five octaves) logarithmically onto
  the spectral stops (OKLCH interpolation, azure to yellow, lightness rising with frequency) and precomputes a lookup
  table for the canvases. Chrome stays neutral; saturated colour appears only where it encodes sound.
- **Type:** Oxanium for the wordmark, readouts and timecodes (its figures share one width), Barlow for
  interface text. Both are self-hosted from `@fontsource` packages listed under `styles` in
  `angular.json`.
- **Angular Material** provides the pitch-mode slide toggle and the tooltips; `mat.theme` plus a few
  `--mat-sys-*` overrides map them onto the tokens.
- **Motion** answers sound or input. The playhead, spectrum and stage light animate in
  `requestAnimationFrame` loops that skip change detection and stop when playback stops;
  `prefers-reduced-motion` turns off non-essential animation.

## Keyboard

| Keys | Action |
|------|--------|
| Space, K | Play or pause |
| ← → | Back or forward 5 seconds |
| `[` `]` | Pitch down or up a semitone |
| `-` `+` | Tempo down or up 5 % |
| 1–6 | Presets |
| 0 | Back to the original |
| M | Mute |
| ? | Shortcut reference |

A focused knob takes the arrow keys, Page Up/Down, Home and End, following the WAI-ARIA slider pattern.

In Pitch Match, `T` plays the target while held, the arrow keys tune by 5 cents (Page Up/Down by a
semitone), and `Enter` locks the note in and moves on. The knob's focus ring shows while the last
input was a key and stays hidden after a pointer press.

## API base URL

Only the optional API uses it. `AudioApiService` resolves the base URL against the page origin, so it can be absolute
(`https://api.example.com`), a path (`/backend`) or empty (same origin).

- `ng serve` uses `src/environments/environment.ts`.
- Production builds read the `AUDIO_API_BASE_URL` build-time constant, which is empty unless
  overridden:

  ```bash
  npm run build:worklets
  npx ng build --configuration production --define AUDIO_API_BASE_URL="'https://api.example.com'"
  ```

  An empty value suits the Docker image, where nginx serves the bundle and proxies `/api` to the
  backend. A non-empty value needs the backend's `Cors:AllowedOrigins` to include the page origin.

## Build

```bash
npm run build        # dist/pitch-shifter-demo-frontend/browser
```

The `Dockerfile` builds the bundle and serves it with nginx; `nginx/default.conf.template` holds the
proxy rules. See [Deployment](../docs/DEPLOYMENT.md). For Azure Static Web Apps, `public/staticwebapp.config.json`
is copied to the root of the output and rewrites unknown paths to `index.html`, so a deep link such as
`/play` opens the game.

## Tests

```bash
npm test             # Karma + Jasmine, watch mode
npm run test:ci      # single run, headless, no sandbox
```

Karma needs a Chromium-based browser. It uses the one named by the `CHROME_BIN` environment
variable, falling back to the usual Chrome locations; Microsoft Edge works too:

```powershell
$env:CHROME_BIN = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
npm run test:ci
```

The specs cover the DSP core (pitch accuracy, clicks, robustness, real-time factor), the playback engine
and its timeline, the pitch stage, the shell, the player view, the game's rules, session, audio and view,
the knob's pointer, wheel and keyboard handling, the spectral palette (including its lightness order),
the interval and preset helpers, the analysis, spectrum and stage light, the waveform view and its
frequency analysis against synthetic sine tones (it runs in a real browser), and the services behind
the optional API.

The application is zoneless and ships no zone.js. The specs run zoneless too (`src/zoneless-testing.spec.ts`
provides the same change detection scheduler to every `TestBed`), but load zone.js and `zone.js/testing`
through the test polyfills in `angular.json`, because `fakeAsync` and `tick` patch timers and promises
through it.
