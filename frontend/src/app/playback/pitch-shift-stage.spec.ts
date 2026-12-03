import { cents, peakFrequency } from '../dsp/testing/signal-analysis';
import { loadPitchShifter, PitchShiftStage, supportsPitchShifting } from './pitch-shift-stage';

const SAMPLE_RATE = 48_000;
const A4 = 440;

/** Renders a 440 Hz tone through a stage shifted by `semitones`, as the bundled worklet plays it. */
async function renderTone(semitones: number, seconds = 1.5): Promise<AudioBuffer> {
  const context = new OfflineAudioContext({ numberOfChannels: 2, length: seconds * SAMPLE_RATE, sampleRate: SAMPLE_RATE });
  const stage = new PitchShiftStage(context);
  expect(await stage.ready).toBeTrue();
  stage.setSemitones(semitones);
  const tone = new OscillatorNode(context, { frequency: A4 });
  tone.connect(new GainNode(context, { gain: 0.5 })).connect(stage.input);
  stage.output.connect(context.destination);
  tone.start();
  return context.startRendering();
}

describe('PitchShiftStage', () => {
  it('finds AudioWorklet in this browser', () => {
    expect(supportsPitchShifting()).toBeTrue();
  });

  it('shifts a tone in a real audio graph through the bundled worklet', async () => {
    const rendered = await renderTone(7);

    const expected = A4 * Math.pow(2, 7 / 12);
    for (let channel = 0; channel < rendered.numberOfChannels; channel++) {
      const hz = peakFrequency(rendered.getChannelData(channel), SAMPLE_RATE, SAMPLE_RATE / 2);
      expect(Math.abs(cents(hz, expected))).toBeLessThan(10);
    }
  });

  it('passes the tone through unchanged at 0 semitones', async () => {
    const rendered = await renderTone(0, 0.5);

    const samples = rendered.getChannelData(0);
    expect(Math.abs(cents(peakFrequency(samples, SAMPLE_RATE, SAMPLE_RATE / 4), A4))).toBeLessThan(1);
    // The bypass adds no delay: the output follows the oscillator sample for sample.
    const step = (2 * Math.PI * A4) / SAMPLE_RATE;
    for (const i of [1000, 5000, 20_000]) expect(samples[i]).toBeCloseTo(0.5 * Math.sin(step * i), 4);
  });

  it('loads the processor module once per audio context', async () => {
    const context = new OfflineAudioContext({ numberOfChannels: 2, length: 128, sampleRate: SAMPLE_RATE });
    const addModule = spyOn(context.audioWorklet, 'addModule').and.callThrough();

    await Promise.all([loadPitchShifter(context), new PitchShiftStage(context).ready, new PitchShiftStage(context).ready]);

    expect(addModule).toHaveBeenCalledTimes(1);
  });

  it('plays unshifted where the processor cannot load', async () => {
    const context = new OfflineAudioContext({ numberOfChannels: 2, length: SAMPLE_RATE / 4, sampleRate: SAMPLE_RATE });
    spyOn(context.audioWorklet, 'addModule').and.rejectWith(new DOMException('Blocked', 'AbortError'));
    const stage = new PitchShiftStage(context, 7);

    expect(await stage.ready).toBeFalse();
    const tone = new OscillatorNode(context, { frequency: A4 });
    tone.connect(stage.input);
    stage.output.connect(context.destination);
    tone.start();
    const rendered = await context.startRendering();

    expect(Math.abs(cents(peakFrequency(rendered.getChannelData(0), SAMPLE_RATE), A4))).toBeLessThan(5);
  });
});
