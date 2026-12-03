import { A4_HZ, hzToMidi, midiToHz, nearestMidi, noteName, spokenNoteName } from './notes';

describe('notes', () => {
  describe('midiToHz and hzToMidi', () => {
    it('puts A4 at 440 Hz and doubles the frequency every octave', () => {
      expect(midiToHz(69)).toBe(A4_HZ);
      expect(midiToHz(57)).toBeCloseTo(220, 9);
      expect(midiToHz(81)).toBeCloseTo(880, 9);
    });

    it('gives the frequencies of the equal-tempered notes', () => {
      expect(midiToHz(60)).toBeCloseTo(261.626, 3);
      expect(midiToHz(64)).toBeCloseTo(329.628, 3);
      expect(midiToHz(61)).toBeCloseTo(277.183, 3);
    });

    it('converts back to the pitch, fractions included', () => {
      for (const midi of [36, 57, 60.25, 64, 69, 72.5, 96]) {
        expect(hzToMidi(midiToHz(midi))).toBeCloseTo(midi, 9);
      }
    });
  });

  describe('noteName', () => {
    it('names the notes with sharps and the octave of middle C as 4', () => {
      expect(noteName(60)).toBe('C4');
      expect(noteName(61)).toBe('C#4');
      expect(noteName(64)).toBe('E4');
      expect(noteName(69)).toBe('A4');
      expect(noteName(57)).toBe('A3');
      expect(noteName(59)).toBe('B3');
      expect(noteName(71)).toBe('B4');
      expect(noteName(72)).toBe('C5');
      expect(noteName(21)).toBe('A0');
    });

    it('names the nearest note of a pitch between two', () => {
      expect(noteName(63.7)).toBe('E4');
      expect(noteName(64.4)).toBe('E4');
      expect(nearestMidi(64.6)).toBe(65);
    });

    it('handles the lowest octaves', () => {
      expect(noteName(12)).toBe('C0');
      expect(noteName(0)).toBe('C-1');
      expect(noteName(-1)).toBe('B-2');
    });
  });

  describe('spokenNoteName', () => {
    it('spells out sharps', () => {
      expect(spokenNoteName(61)).toBe('C sharp 4');
      expect(spokenNoteName(64)).toBe('E4');
    });
  });
});
