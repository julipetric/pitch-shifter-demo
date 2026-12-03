import { PITCH_SHIFTER_WORKLET_SOURCE } from '../dsp/generated/pitch-shifter-worklet.source';
import { PITCH_SHIFTER_CHANNELS, PITCH_SHIFTER_PROCESSOR, SEMITONES_PARAM } from '../dsp/pitch-shifter-protocol';
import { AudioStage } from '../services/audio-analysis.service';

/**
 * Time (s) over which the stage hands over from its direct connection to the shifter once the
 * shifter is loaded. A new shifter starts from its dry input, unchanged and without delay, and
 * fades its grains in from there, so both paths carry the same signal at the handover; the
 * ramp only guards against the two switching at different instants.
 */
const HANDOVER_SECONDS = 0.01;

/**
 * True where Web Audio can run the pitch shifter: AudioWorklet exists and the page is a secure
 * context (https or localhost), the only place browsers expose it.
 */
export function supportsPitchShifting(): boolean {
  return (
    typeof AudioWorkletNode === 'function' &&
    typeof BaseAudioContext === 'function' &&
    'audioWorklet' in BaseAudioContext.prototype
  );
}

/** The processor module, loaded at most once per context. */
const processorModules = new WeakMap<BaseAudioContext, Promise<void>>();

/**
 * Loads the pitch shifter's processor into `context`. The module's source is bundled with the
 * app (see scripts/build-worklets.mjs) and handed to the worklet as a Blob URL.
 */
export function loadPitchShifter(context: BaseAudioContext): Promise<void> {
  let loading = processorModules.get(context);
  if (!loading) {
    const url = URL.createObjectURL(new Blob([PITCH_SHIFTER_WORKLET_SOURCE], { type: 'text/javascript' }));
    loading = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    processorModules.set(context, loading);
  }
  return loading;
}

/**
 * The pitch shifter as an {@link AudioStage}: input → shifter → output.
 *
 * The stage is usable as soon as it is built. Its processor module loads in the background;
 * until it is ready the input reaches the output directly, so the audio plays unshifted rather
 * than not at all. The shift set meanwhile applies once the shifter runs.
 */
export class PitchShiftStage implements AudioStage {
  readonly input: GainNode;
  readonly output: GainNode;
  /** Resolves true once the shifter runs between input and output, false if it cannot load. */
  readonly ready: Promise<boolean>;

  /** The shifter's semitones parameter; null until the shifter runs. */
  private semitonesParam: AudioParam | null = null;
  private semitones: number;

  constructor(
    private readonly context: BaseAudioContext,
    semitones = 0,
  ) {
    this.semitones = semitones;
    this.input = new GainNode(context);
    this.output = new GainNode(context);
    const direct = new GainNode(context);
    this.input.connect(direct).connect(this.output);
    this.ready = supportsPitchShifting()
      ? loadPitchShifter(context).then(
          () => this.insertShifter(direct),
          () => false,
        )
      : Promise.resolve(false);
  }

  /** Sets the shift in semitones; the shifter glides to it. */
  setSemitones(semitones: number): void {
    this.semitones = semitones;
    if (this.semitonesParam) this.semitonesParam.value = semitones;
  }

  /** Routes the input through a new shifter node and fades the direct connection out. */
  private insertShifter(direct: GainNode): boolean {
    const context = this.context;
    let shifter: AudioWorkletNode;
    try {
      shifter = new AudioWorkletNode(context, PITCH_SHIFTER_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [PITCH_SHIFTER_CHANNELS],
        channelCount: PITCH_SHIFTER_CHANNELS,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        parameterData: { [SEMITONES_PARAM]: this.semitones },
      });
    } catch {
      return false;
    }
    const fadeIn = new GainNode(context, { gain: 0 });
    this.input.connect(shifter).connect(fadeIn).connect(this.output);

    const start = context.currentTime;
    const end = start + HANDOVER_SECONDS;
    fadeIn.gain.setValueAtTime(0, start);
    fadeIn.gain.linearRampToValueAtTime(1, end);
    direct.gain.setValueAtTime(1, start);
    direct.gain.linearRampToValueAtTime(0, end);

    // AudioParamMap is a read-only Map; the app's `dom` library declares only its forEach.
    this.semitonesParam = (shifter.parameters as unknown as ReadonlyMap<string, AudioParam>).get(SEMITONES_PARAM) ?? null;
    return true;
  }
}
