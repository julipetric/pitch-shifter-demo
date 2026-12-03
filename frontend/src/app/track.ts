/** A recording the player can load, served as a static file next to the app. */
export interface Track {
  readonly title: string;
  /** Artist and source, shown under the title. */
  readonly credit: string;
  /** Artist, source and licence, phrased to follow the title in the footer. */
  readonly attribution: string;
  /**
   * Path of the audio file relative to the document's base URL (`<base href>`), so the app
   * plays it from wherever it is deployed. The file is served with range requests, which the
   * `<audio>` element needs to seek without downloading the whole file.
   */
  readonly url: string;
  /** File-name stem for downloads of the track and its renders. */
  readonly fileStem: string;
}

/** The track the player opens with. The API renders the same recording for downloads. */
export const DEFAULT_TRACK: Track = {
  title: 'Commercial',
  credit: 'Sub_Clair · Pixabay',
  attribution: 'by Sub_Clair, from Pixabay. Pixabay Content License.',
  url: 'audio/commercial.mp3',
  fileStem: 'commercial',
};
