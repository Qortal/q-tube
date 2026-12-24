// Ported from Subscreen src/utils/searchRank.ts @ ee4455e; keep in step with it.
import type { CatalogItem, MergedPerson } from '../types/title';

/** Lowercase, accent-free, punctuation as single spaces: "Spider-Man" -> "spider man". */
export function normalizeSearch(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * A test for a typed search: every word is in the text, in any order, also where the text writes
 * it in parts ("spiderman" finds "Spider-Man"). Nothing typed: every text passes.
 */
export function textMatcher(query: string): (text: string) => boolean {
  const words = normalizeSearch(query).split(' ').filter(Boolean);
  if (!words.length) {
    // Signs only: as they are.
    const raw = query.trim().toLowerCase();
    return (text) => text.toLowerCase().includes(raw);
  }
  const tests = words.map((word) => ({
    word,
    inParts: new RegExp(`(?:^| )${[...word].join(' ?')}(?: |$)`, 'u'),
  }));
  return (text) => {
    const t = normalizeSearch(text);
    return tests.every(({ word, inParts }) => t.includes(word) || inParts.test(t));
  };
}

/** 0 exact, 1 starts with, 2 word starts with, 3 contains, 4 elsewhere (description/publisher). */
export function textRelevance(text: string, query: string) {
  const n = normalizeSearch(query);
  const t = normalizeSearch(text);
  if (!n) {
    const raw = text.toLowerCase();
    const q = query.trim().toLowerCase();
    if (!q) return 4;
    if (raw === q) return 0;
    if (raw.startsWith(q)) return 1;
    return raw.includes(q) ? 3 : 4;
  }
  if (t === n) return 0;
  if (t.startsWith(n)) return 1;
  if (` ${t}`.includes(` ${n}`)) return 2;
  if (t.includes(n)) return 3;
  return 4;
}

/** Best title matches first, newest first within the same rank. Stable for equal scores. */
export function rankTitles(items: CatalogItem[], query: string) {
  return items
    .map((item, index) => ({ item, index, score: textRelevance(item.title, query) }))
    .sort(
      (a, b) =>
        a.score - b.score || (b.item.created || 0) - (a.item.created || 0) || a.index - b.index
    )
    .map((row) => row.item);
}

export function rankPeople(people: MergedPerson[], query: string) {
  return people
    .map((person, index) => ({ person, index, score: textRelevance(person.displayName, query) }))
    .filter((row) => row.score < 4)
    .sort(
      (a, b) =>
        a.score - b.score ||
        (b.person.titleCount || 0) - (a.person.titleCount || 0) ||
        a.index - b.index
    )
    .map((row) => row.person);
}
