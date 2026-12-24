// Copied from Subscreen src/utils/rating.ts @ ee4455e (formatting helpers only); keep in step with it.
// No imports on purpose: static UI (chips, stars) reads these without pulling rating.ts → qdn.ts.

type Summary = { average: number; count: number; userScore?: number };

export const RATING_MAX = 10;
export const RATING_GOLD = '#E4C25A';
export const RATING_GOLD_FILL = '#C9A227';

export const RATING_WORDS = [
  '',
  'Awful',
  'Terrible',
  'Bad',
  'Weak',
  'Mixed',
  'Good',
  'Great',
  'Excellent',
  'Outstanding',
  'Masterpiece',
] as const;

/** "7.4", or "8" for a whole number. */
export function formatAverage(average: number) {
  const rounded = Math.round(average * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** The summary after the viewer's score changes to `score` (0 removes it). */
export function applyScore(before: Summary, score: number): Summary {
  const had = before.userScore ?? 0;
  const count = Math.max(0, before.count - (had ? 1 : 0) + (score ? 1 : 0));
  const sum = before.average * before.count - had + score;
  return {
    average: count ? Math.min(RATING_MAX, Math.max(0, sum / count)) : 0,
    count,
    userScore: score || undefined,
  };
}
