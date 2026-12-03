# Sample audio

The API streams the first supported file in this folder (or `Audio:DefaultFileName`, if set).
Supported extensions: `.mp3`, `.wav`, `.wave`, `.ogg`, `.m4a`, `.aac`. MP3 and WAV are decoded
for processing; the other formats are served as-is only when no processing is requested.

If no usable file is found and `Audio:EnableFallbackTone` is `true` (the default), the API
returns a generated 5-second 440 Hz tone so the app still has something to play.

## Bundled sample

`commercial.mp3` — *Commercial* by Sub_Clair, from [Pixabay](https://pixabay.com/), as published
(256 kbps MP3, 48 kHz, about 2 minutes 17 seconds). The frontend ships the same file in
`frontend/public/audio/`, so the player and the HQ render use one recording.

- **License:** [Pixabay Content License](https://pixabay.com/service/license-summary/): free to use,
  attribution not required, not to be sold or redistributed on its own.

Keep demo files short: the processed stream is rendered on the fly for every request.
