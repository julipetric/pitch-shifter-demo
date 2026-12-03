import { SPECTRAL_STOPS } from '../../visual/spectral-palette';
import { DifficultyId } from '../difficulty';

/** Colour of a difficulty along the spectral scale: cool for the gentlest, warm for the hardest. */
const DIFFICULTY_COLORS: Record<DifficultyId, string> = {
  easy: SPECTRAL_STOPS[1],
  medium: SPECTRAL_STOPS[2],
  hard: SPECTRAL_STOPS[3],
};

export function difficultyColor(id: DifficultyId): string {
  return DIFFICULTY_COLORS[id];
}
