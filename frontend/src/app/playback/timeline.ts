/**
 * Conversions between the two timelines of the player.
 *
 * - The source timeline is the recording as published. The `<audio>` element reports
 *   `currentTime` and `duration` on it at any playback rate, and seeking writes to it.
 * - The playback timeline is what the listener hears: at 50% tempo every source second lasts
 *   two seconds. The transport's time, duration and seek slider are on it.
 *
 * The waveform lanes are aligned by musical position, so both show the same fraction of the
 * source timeline whatever the tempo.
 */

/** Playback rate of a tempo: 80% plays at 0.8×. Non-finite or non-positive tempos play at 1×. */
export function tempoToRate(tempoPercent: number): number {
  return Number.isFinite(tempoPercent) && tempoPercent > 0 ? tempoPercent / 100 : 1;
}

/** Seconds heard on the playback timeline for `sourceSeconds` of the recording at `rate`. */
export function toPlaybackSeconds(sourceSeconds: number, rate: number): number {
  if (!Number.isFinite(sourceSeconds) || !(rate > 0)) return 0;
  return sourceSeconds / rate;
}

/** Position on the source timeline of a moment `playbackSeconds` into playback at `rate`. */
export function toSourceSeconds(playbackSeconds: number, rate: number): number {
  if (!Number.isFinite(playbackSeconds) || !(rate > 0)) return 0;
  return playbackSeconds * rate;
}

/** Fraction (0 to 1) of the recording before `sourceSeconds`; 0 while the duration is unknown. */
export function progressFraction(sourceSeconds: number, sourceDuration: number): number {
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0 || !Number.isFinite(sourceSeconds)) return 0;
  return Math.min(1, Math.max(0, sourceSeconds / sourceDuration));
}

/** `sourceSeconds` kept inside the recording; 0 while the duration is unknown. */
export function clampToSource(sourceSeconds: number, sourceDuration: number): number {
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0 || !Number.isFinite(sourceSeconds)) return 0;
  return Math.min(sourceDuration, Math.max(0, sourceSeconds));
}
