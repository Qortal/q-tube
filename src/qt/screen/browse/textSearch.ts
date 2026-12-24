// What a text typed on Movies or TV Series finds beyond the loaded titles' own words: titles the
// node knows by that text or publisher, people by that name, and the titles those people worked
// on. Subscreen's search page does this in one go (searchTitlesAndPeople, loadFilmography); here
// it comes in two steps that stop once the text changes, and reads only titles of the page's own
// kind (Movies never loads the large TV series grouping).
import { isGo } from '../../lib/core';
import { creditOwners, loadMergedCredits, loadTitle, searchCatalogPage, titleKey, type TitleRef } from '../../lib/subscreen';
import { CATEGORY_MOVIES, CATEGORY_SERIES, QTUBE_PLAYLIST_BASE, SUBSCREEN_CREDITS_BASE, SUBSCREEN_SERIES_BASE } from '../../lib/subscreen/constants/qdn';
import type { CatalogItem, CreditEntry, MergedPerson } from '../../lib/subscreen/types/title';
import { mapLimited } from '../../lib/subscreen/utils/async';
import { parseCreditsDocument } from '../../lib/subscreen/utils/credits';
import { personNameKey, samePersonName } from '../../lib/subscreen/utils/personName';
import { fetchResourceJson, movedTitleCategory, searchPaged, searchPeople, searchResources, type CatalogPage } from '../../lib/subscreen/utils/qdn';
import { titleYear } from '../../lib/subscreen/utils/releaseYear';
import type { CatalogKind } from '../../lib/subscreen/utils/catalogBrowse';
import { queued } from '../shared';

/** Reads of one search at a time, in the cards' read slots: the cards get their turn too. */
const PARALLEL = 3;
const PEOPLE_MAX = 24;

function stopIfOver(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new Error('Cancelled');
}

const categoryOf = (kind: CatalogKind) => (kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES);

/** "Iron Sky 2 (2019)": the text before a typed year, and the year (titles rarely have it written that way). */
function beforeYear(text: string): { text: string; year: number } | null {
  const m = /^(.{2,}?)[\s([-]+((?:19|20)\d{2})\)?$/.exec(text);
  return m ? { text: m[1].trim(), year: Number(m[2]) } : null;
}

async function findTitles(kind: CatalogKind, text: string): Promise<CatalogItem[]> {
  const category = categoryOf(kind);
  const none = (): CatalogPage => ({ items: [], hasMore: false });
  const split = beforeYear(text);
  const [own, dated] = await Promise.all([
    searchCatalogPage({ category, query: text, limit: 20 }).catch(none),
    split ? searchCatalogPage({ category, query: split.text, limit: 20 }).catch(none) : none(),
  ]);
  return [...own.items, ...dated.items.filter((item) => [undefined, split?.year].includes(titleYear(item) || undefined))];
}

/** The typed words are whole words of the name ("reinking", "roy scheider"), or the name is in the text. */
function isNamed(person: MergedPerson, text: string): boolean {
  const name = personNameKey(person.displayName).split(' ');
  const words = personNameKey(text).split(' ');
  return words.every((w) => name.includes(w)) || (name.length > 1 && name.every((w) => words.includes(w)));
}

export interface FoundTitles {
  people: MergedPerson[];
  /** The people whose films are looked up too (at most two). */
  best: MergedPerson[];
  titles: CatalogItem[];
}

/** First step: people, and on computers the titles the node finds by the text. GO: people only. */
export async function findTitlesAndPeople(kind: CatalogKind, text: string, signal: AbortSignal): Promise<FoundTitles> {
  const go = isGo();
  const [titles, found] = await Promise.all([go ? [] : findTitles(kind, text), searchPeople(text, go ? PEOPLE_MAX : 60)]);
  stopIfOver(signal);
  const lower = text.toLowerCase();
  const byName = (p: MergedPerson) => (isNamed(p, text) ? 0 : p.displayName.toLowerCase().includes(lower) ? 1 : 2);
  const people = [...found].sort((a, b) => byName(a) - byName(b)).slice(0, PEOPLE_MAX);
  return { people, best: people.filter((p) => isNamed(p, text)).slice(0, 2), titles };
}

const isSeriesRef = (ref: TitleRef) => ref.service === 'PLAYLIST' || ref.identifier.startsWith(QTUBE_PLAYLIST_BASE) || ref.identifier.startsWith(SUBSCREEN_SERIES_BASE);

/** The titles of this kind whose credits name the person. */
async function creditedTitles(person: MergedPerson, kind: CatalogKind, signal: AbortSignal): Promise<{ refs: TitleRef[]; names: (e: CreditEntry) => boolean }> {
  const key = personNameKey(person.displayName);
  const names = (e: CreditEntry) => (Boolean(key) && samePersonName(e.displayName, person.displayName)) || e.personRef.identifier === person.ref.identifier;
  type Row = Awaited<ReturnType<typeof searchResources>>[number];
  const credited = async (rows: Row[]) => {
    const refs = new Map<string, TitleRef>();
    await mapLimited(rows, PARALLEL, async (row) => {
      const body = await queued(() => fetchResourceJson<unknown>(row), signal).catch(() => null);
      const doc = parseCreditsDocument(body, { expectedIdentifier: row.identifier, publisher: row.name });
      if (doc?.people.some(names)) refs.set(titleKey(doc.titleRef), doc.titleRef);
    });
    stopIfOver(signal);
    return [...refs.values()];
  };
  const rows = new Map<string, Row>();
  for (const query of new Set([person.displayName, key, person.ref.identifier].filter(Boolean))) {
    for (const row of await searchResources({ service: 'DOCUMENT', identifier: SUBSCREEN_CREDITS_BASE, query, limit: 80 })) rows.set(`${row.name}:${row.identifier}`, row);
    stopIfOver(signal);
  }
  let refs = await credited([...rows.values()]);
  if (!refs.length && !isGo()) {
    // Older credits cut their description at 240 bytes, so the search misses them: read them all.
    const { hits } = await searchPaged({ service: 'DOCUMENT', identifier: SUBSCREEN_CREDITS_BASE, prefix: true }, 100, 3);
    stopIfOver(signal);
    refs = await credited(hits);
  }
  // Movies: films only. TV Series: whole series before single episodes.
  if (kind === 'movies') refs = refs.filter((ref) => !isSeriesRef(ref));
  else refs.sort((a, b) => Number(isSeriesRef(b)) - Number(isSeriesRef(a)));
  return { refs, names };
}

/** Second step: the titles of this kind those people worked on (a search for an actor lists their films). */
export async function findFilms(kind: CatalogKind, people: MergedPerson[], signal: AbortSignal): Promise<CatalogItem[]> {
  const category = categoryOf(kind);
  const out = new Map<string, CatalogItem>();
  for (const person of people) {
    const { refs, names } = await creditedTitles(person, kind, signal);
    const items = await mapLimited(refs.slice(0, isGo() ? 6 : 24), PARALLEL, (ref) =>
      queued(async () => {
        const item = await loadTitle(ref);
        if (!item || item.removed || movedTitleCategory(item.ref)) return null;
        if (item.category !== category && !(kind === 'series' && item.episodes?.length && item.category !== CATEGORY_MOVIES)) return null;
        // As on the title page: a credit its publisher took back does not count.
        return (await loadMergedCredits(ref, creditOwners(ref, item))).some(names) ? item : null;
      }, signal).catch(() => null),
    );
    stopIfOver(signal);
    for (const item of items) if (item) out.set(titleKey(item.ref), item);
  }
  return [...out.values()];
}
