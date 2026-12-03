import { MAX_SHIFT_SEMITONES } from './pitch-shifter';

/**
 * What the pitch shifter's AudioWorklet processor and the main thread agree on. Both sides
 * import these values, so a name cannot drift between the two bundles.
 */

/** Name the processor is registered under, for `new AudioWorkletNode(context, name)`. */
export const PITCH_SHIFTER_PROCESSOR = 'pitch-shifter';

/**
 * The processor's one AudioParam: the shift in semitones, k-rate. The processor smooths it
 * itself, so the main thread can set `.value` on every knob event.
 */
export const SEMITONES_PARAM = 'semitones';

export const SEMITONES_RANGE = { min: -MAX_SHIFT_SEMITONES, max: MAX_SHIFT_SEMITONES } as const;

/**
 * Channels the processor outputs. Its input is mixed to the same count with the speakers rules
 * of Web Audio, so a mono source is heard on both sides.
 */
export const PITCH_SHIFTER_CHANNELS = 2;
