/**
 * Twelve-tone equal temperament with A4 = 440 Hz. Pitches are MIDI note numbers: 69 is A4,
 * 60 is C4 (middle C) and one unit is one semitone, 100 cents. Free of Angular and of Web
 * Audio.
 */

/** Concert pitch: the frequency of MIDI note 69 (A4). */
export const A4_HZ = 440;
export const A4_MIDI = 69;

/** Note names within an octave, from C, with sharps for the black keys. */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** Frequency of a pitch in MIDI units, which may carry a fractional part. */
export function midiToHz(midi: number): number {
  return A4_HZ * Math.pow(2, (midi - A4_MIDI) / 12);
}

/** Pitch of a frequency in MIDI units, fractional when the frequency is between two notes. */
export function hzToMidi(hz: number): number {
  return A4_MIDI + 12 * Math.log2(hz / A4_HZ);
}

/** The note a pitch is nearest to, as a whole MIDI number. */
export function nearestMidi(midi: number): number {
  return Math.round(midi);
}

/** Name of the note nearest to a pitch, with its octave: "A4", "C#3". */
export function noteName(midi: number): string {
  const note = nearestMidi(midi);
  const octave = Math.floor(note / 12) - 1;
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${octave}`;
}

/** A note name as a screen reader should say it: "C sharp 4", "E4". */
export function spokenNoteName(midi: number): string {
  return noteName(midi).replace('#', ' sharp ');
}
