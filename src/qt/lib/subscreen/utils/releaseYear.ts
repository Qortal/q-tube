// Ported from Subscreen src/utils/releaseYear.ts @ ee4455e; keep in step with it.
const EARLIEST_YEAR = 1888;

/** A year a film could have been released in, or undefined. */
export function validYear(value: unknown) {
  const year = Number(value);
  if (!Number.isInteger(year)) return undefined;
  return year >= EARLIEST_YEAR && year <= new Date().getFullYear() + 1 ? year : undefined;
}

// "Takes place in 2022", "the world of 2073": a year in the story, not the release.
const STORY_YEAR = /(?:^|[^\p{L}])(?:in|of|from|since|until|till|to|by|after|before|year|circa)\s+$/iu;

/**
 * The year a title mentions, if it reads like a release year: "(1999)" first, then the
 * first year after the name. Only a guess: "2001: A Space Odyssey" starts with one, "Blade
 * Runner 2049" is in the future and "Set in 2022" is the story's, so none of those count,
 * but "Escape from New York 1997" would.
 */
export function yearFromTitle(title?: string) {
  const text = title?.trim() || '';
  const marked = [...text.matchAll(/[([]\s*(\d{4})\s*[)\]]/g)];
  const inBrackets = validYear(marked[marked.length - 1]?.[1]);
  if (inBrackets) return inBrackets;
  for (const match of text.matchAll(/(?<![\p{L}\p{N}])(\d{4})(?![\p{L}\p{N}])/gu)) {
    const index = match.index ?? 0;
    if (index === 0 || STORY_YEAR.test(text.slice(0, index))) continue;
    const year = validYear(match[1]);
    if (year) return year;
  }
  return undefined;
}

/** A title's release year: the one its publisher set, otherwise the one in its name. */
export function titleYear(item: { year?: number; title?: string }) {
  return item.year || yearFromTitle(item.title);
}
