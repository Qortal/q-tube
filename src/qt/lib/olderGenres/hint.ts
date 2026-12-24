// What a title's own words say about its old genre, which was two ideas in one: shown beside it as
// what it is, a quote. Nobody but the owner picks a genre by it.
import { genreName } from '../genres';

/** The words that say one of two genres outright, by its name. The others are said by their name alone. */
const SAID: Record<string, readonly string[]> = {
  'Sci-Fi': ['sci fi', 'science fiction'],
  Biography: ['biography', 'biopic', 'biographical'],
  'True Story': ['true story', 'true stories', 'true events', 'real events'],
  History: ['history', 'historical', 'historic'],
  // "A family moves to …" says nothing about who it is for.
  Family: ['family film', 'family movie', 'family friendly', 'whole family'],
  Kids: ['kids', 'children'],
  Music: ['concert', 'music film', 'live music'],
  'Game Show': ['game show', 'competition', 'contest'],
  Politics: ['politics', 'political'],
  Crafts: ['crafts', 'craft', 'handmade'],
  Outdoors: ['outdoors', 'hiking', 'camping'],
  Finance: ['finance', 'financial', 'economy'],
};

const patterns = new Map<string, RegExp>();
function patternOf(genre: string): RegExp {
  let found = patterns.get(genre);
  if (!found) {
    const words = (SAID[genre] ?? [genre.toLowerCase()]).map((w) =>
      w.replace(/[^a-z0-9]+/g, '[\\s-]*')
    );
    found = new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`,
      'iu'
    );
    patterns.set(genre, found);
  }
  return found;
}

/**
 * The one of these genres that the title's own words name, and those words as written. Null when they
 * name none of them, or more than one.
 */
export function genreSaid(
  halves: readonly number[],
  title: string,
  text: string
): { genre: number; words: string; where: 'title' | 'description' } | null {
  const said = halves.flatMap((genre) => {
    const pattern = patternOf(genreName(genre));
    const inTitle = pattern.exec(title)?.[0];
    const words = inTitle ?? pattern.exec(text)?.[0];
    return words
      ? [
          {
            genre,
            words,
            where: inTitle ? ('title' as const) : ('description' as const),
          },
        ]
      : [];
  });
  return said.length === 1 ? said[0] : null;
}
