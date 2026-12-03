import { cents, peakFrequency } from '../dsp/testing/signal-analysis';
import { GameAudio } from './game-audio';

const SAMPLE_RATE = 48_000;

function offlineContext(seconds: number): OfflineAudioContext {
  return new OfflineAudioContext({ numberOfChannels: 1, length: Math.round(seconds * SAMPLE_RATE), sampleRate: SAMPLE_RATE });
}

function rms(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe('GameAudio', () => {
  it("sounds the player's note at its pitch", async () => {
    const context = offlineContext(1);
    new GameAudio(context).startPlayer(311.13);

    const samples = (await context.startRendering()).getChannelData(0);

    expect(Math.abs(cents(peakFrequency(samples, SAMPLE_RATE, SAMPLE_RATE / 4), 311.13))).toBeLessThan(3);
  });

  it("glides the player's note to a new pitch", async () => {
    const context = offlineContext(1.5);
    const audio = new GameAudio(context);
    audio.startPlayer(220);
    void context.suspend(0.25).then(() => {
      audio.setPlayerHz(261.63);
      return context.resume();
    });

    const samples = (await context.startRendering()).getChannelData(0);

    expect(Math.abs(cents(peakFrequency(samples, SAMPLE_RATE, SAMPLE_RATE / 2), 261.63))).toBeLessThan(3);
  });

  it('starts every note softly, without a click', async () => {
    const context = offlineContext(0.2);
    new GameAudio(context).startPlayer(440);

    const samples = (await context.startRendering()).getChannelData(0);

    expect(Math.abs(samples[0])).toBeLessThan(1e-3);
    expect(rms(samples, 0, 240)).toBeLessThan(rms(samples, 4800, 9600) / 4);
  });

  it('plays the target for its length, then falls silent', async () => {
    const context = offlineContext(2);
    new GameAudio(context).playTarget(330, 0.8);

    const samples = (await context.startRendering()).getChannelData(0);

    expect(rms(samples, SAMPLE_RATE * 0.3, SAMPLE_RATE * 0.7)).toBeGreaterThan(0.02);
    expect(rms(samples, SAMPLE_RATE * 1.6, SAMPLE_RATE * 2)).toBeLessThan(1e-4);
  });

  it('holds a tapped target for its minimum length', async () => {
    const context = offlineContext(2);
    const audio = new GameAudio(context);
    audio.startTarget(330);
    audio.stopTarget();

    const samples = (await context.startRendering()).getChannelData(0);

    expect(rms(samples, SAMPLE_RATE * 0.5, SAMPLE_RATE * 0.8)).toBeGreaterThan(0.02);
    expect(rms(samples, SAMPLE_RATE * 1.7, SAMPLE_RATE * 2)).toBeLessThan(1e-4);
  });

  it('plays the feedback of every rating without clipping', async () => {
    for (const tier of ['perfect', 'great', 'good', 'close', 'off'] as const) {
      const context = offlineContext(1.5);
      const audio = new GameAudio(context);
      audio.startPlayer(300);
      audio.startTarget(300);
      audio.playFeedback(tier, 300);

      const samples = (await context.startRendering()).getChannelData(0);
      const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

      expect(peak).withContext(tier).toBeGreaterThan(0.05);
      expect(peak).withContext(tier).toBeLessThan(1);
    }
  });

  it('ticks when a stepped knob settles, then falls silent', async () => {
    const context = offlineContext(0.5);
    new GameAudio(context).playDetent();

    const samples = (await context.startRendering()).getChannelData(0);
    const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

    expect(peak).toBeGreaterThan(0.01);
    expect(peak).toBeLessThan(0.1);
    expect(rms(samples, SAMPLE_RATE * 0.1, SAMPLE_RATE * 0.5)).toBeLessThan(1e-4);
  });
});
