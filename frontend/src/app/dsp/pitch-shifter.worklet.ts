/**
 * AudioWorklet entry of the pitch shifter: a thin processor around {@link PitchShifter}.
 *
 * This file runs in the AudioWorkletGlobalScope, not in the page. `scripts/build-worklets.mjs`
 * type-checks it against `tsconfig.worklet.json` (ES library only, no DOM) and bundles it with
 * everything it imports into one self-contained script; the app loads that script with
 * `audioWorklet.addModule()`.
 */
import { PitchShifter } from './pitch-shifter';
import { PITCH_SHIFTER_CHANNELS, PITCH_SHIFTER_PROCESSOR, SEMITONES_PARAM, SEMITONES_RANGE } from './pitch-shifter-protocol';

// The globals of the AudioWorkletGlobalScope that this processor uses. TypeScript's libraries
// do not describe that scope, and these declarations stay local to this module.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  constructor();
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

type ParameterValues = Readonly<Record<string, Float32Array>>;

/** The input of a node with nothing connected: no channels. */
const NO_CHANNELS: readonly Float32Array[] = [];

class PitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: SEMITONES_PARAM,
        defaultValue: 0,
        minValue: SEMITONES_RANGE.min,
        maxValue: SEMITONES_RANGE.max,
        automationRate: 'k-rate',
      },
    ];
  }

  private readonly shifter = new PitchShifter({ sampleRate, maxChannels: PITCH_SHIFTER_CHANNELS });

  /**
   * Runs one render quantum. It returns true even without input, so the node lives as long as
   * the graph holds it. Should the shifter ever throw, the quantum plays dry: an exception
   * would stop the processor for good and silence the player.
   */
  process(inputs: readonly (readonly Float32Array[])[], outputs: readonly (readonly Float32Array[])[], parameters: ParameterValues): boolean {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const input = inputs[0] ?? NO_CHANNELS;
    try {
      this.shifter.process(input, output, parameters[SEMITONES_PARAM]?.[0] ?? 0);
    } catch {
      for (let c = 0; c < output.length; c++) {
        const source = input.length > 0 ? input[Math.min(c, input.length - 1)] : null;
        if (source) output[c].set(source);
        else output[c].fill(0);
      }
    }
    return true;
  }
}

registerProcessor(PITCH_SHIFTER_PROCESSOR, PitchShifterProcessor);
