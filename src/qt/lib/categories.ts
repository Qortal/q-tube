// The categories of videos as lists and labels need them. What they are, and how they are published,
// is in genres.ts.
import { filedFromHeader, genreName } from './genres';

export function categoryLabel(id: number | null | undefined): string | null {
  if (id == null) return null;
  return genreName(id) || `Category ${id}`;
}

/** Q-Tube stores `**category:12;subcategory:;code:abcde**` at the start of the QDN description. */
export const parseCategoryHeader = filedFromHeader;

export function stripCategoryHeader(description: string | undefined | null): string {
  return String(description || '').replace(/^\*\*category:[^*]*\*\*/, '').trim();
}

/** Movies (1) and TV Series (2): the categories screen mode shows. */
export const isScreenCategory = (c: number | null | undefined): c is 1 | 2 => c === 1 || c === 2;

/**
 * The genre code to publish. Subscreen's "Other" is 116 (movies) / 216 (series), which classic and
 * upstream Q-Tube and LinQ do not know: they use 199 / 299. Both apps read both codes, so every
 * Q-Tube writer publishes 199 / 299. Anything else, null included, is unchanged.
 */
export function genreForWrite(code: number | null | undefined): number | null | undefined {
  if (code === 116) return 199;
  if (code === 216) return 299;
  return code;
}
