import { SPECTRAL_STOPS } from '../../visual/spectral-palette';
import { Tier } from '../pitch-match';

/**
 * Colour of a rating, from the top of the spectral scale down: the brighter the colour, the
 * closer the match. A semitone off, the best a miss can be on the tempered levels, takes the
 * violet below Good. A miss is neutral grey, so it never reads as an alarm.
 */
const TIER_COLORS: Record<Tier, string> = {
  perfect: SPECTRAL_STOPS[4],
  great: SPECTRAL_STOPS[3],
  good: SPECTRAL_STOPS[2],
  close: SPECTRAL_STOPS[1],
  off: '#8a899f',
};

export function tierColor(tier: Tier): string {
  return TIER_COLORS[tier];
}
