// The rows above the full list on an unfiltered Movies / TV Series page: Top rated (the rating
// index, plus a few rated titles not loaded yet), Continue watching (Q-Tube's history) and the
// biggest genres; and the text search's extra matches (cast and crew).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useDebounced } from '../../components/ui';
import { isGo } from '../../lib/core';
import { currentSession } from '../../lib/service';
import type { HistoryEntry } from '../../lib/types';
import { titleHash, type TitleRef } from '../../lib/subscreen';
import { inGenre, NO_GENRE } from '../../lib/genres';
import { CATEGORY_MOVIES, CATEGORY_SERIES, SUBSCREEN_RATING_BASE } from '../../lib/subscreen/constants/qdn';
import type { CatalogItem, MergedPerson, RatingSummary } from '../../lib/subscreen/types/title';
import { applyCatalogBrowse, DEFAULT_BROWSE, isBrowsable, presentGenres, type CatalogKind } from '../../lib/subscreen/utils/catalogBrowse';
import { combineMovieCopies } from '../../lib/subscreen/utils/movieCopies';
import { loadTitle, searchPaged } from '../../lib/subscreen/utils/qdn';
import { episodeIdentity } from '../../lib/subscreen/utils/seriesGroup';
import { isWatchComplete, type WatchEntry } from '../../lib/subscreen/utils/watchHistory';
import { isDismissed, watchKey, type Dismissed } from '../../lib/watched.ts';
import { queued, useFitFilter } from '../shared';
import { findFilms, findTitlesAndPeople } from './textSearch';
import { catalogKey } from './useCatalogData';

/** Titles a row shows (Newest grows from it as you scroll). */
export const ROW_MAX = 20;
const TOP_MIN_AVERAGE = 7;

/** A title's key in the rating index; a Q-Tube VIDEO ref counts as its listing. */
function hashOf(ref: TitleRef): string[] {
  const own = titleHash(ref.service, ref.name, ref.identifier);
  if (ref.service === 'VIDEO' && /^qtube_vid_/.test(ref.identifier) && !/_metadata$/.test(ref.identifier)) return [own, titleHash('DOCUMENT', ref.name, `${ref.identifier}_metadata`)];
  return [own];
}

const RATED_TITLE = /^title:(.+):([^:\s]+)\s+score:/;
const SERVICES: TitleRef['service'][] = ['DOCUMENT', 'PLAYLIST', 'VIDEO'];

/**
 * The refs behind the rating index's keys, read from the same rows (the index's own search, so
 * the answer usually comes from the search cache). A rating's description names the title
 * ("title:<name>:<identifier> score:8"); the service is the one whose hash is the row's.
 */
async function ratedRefs(): Promise<Map<string, TitleRef>> {
  const { hits } = await searchPaged({ service: 'DOCUMENT', identifier: SUBSCREEN_RATING_BASE, prefix: true, includeMetadata: true }, 100, 5);
  const out = new Map<string, TitleRef>();
  for (const row of hits) {
    const hash = (row.identifier ?? '').slice(SUBSCREEN_RATING_BASE.length);
    if (!/^[0-9a-f]{16}$/.test(hash) || out.has(hash)) continue;
    const m = RATED_TITLE.exec(row.metadata?.description || row.description || '');
    if (!m) continue;
    const [, name, identifier] = m;
    const service = SERVICES.find((s) => titleHash(s, name, identifier) === hash);
    if (service) out.set(hash, { service, name, identifier });
  }
  return out;
}

/** Could this rated ref be a title of this kind? (Read before loading it.) */
function fitsKind(ref: TitleRef, kind: CatalogKind) {
  if (kind === 'movies') return ref.service !== 'PLAYLIST' && /^qtube_vid_/.test(ref.identifier);
  // A grouped series needs the whole grouping: the loaded list already has those.
  return ref.service === 'PLAYLIST' && /^qtube_playlist_/.test(ref.identifier);
}

const byScore = (a: RatingSummary, b: RatingSummary) => b.average - a.average || b.count - a.count;

/** "Top rated": loaded titles scoring 7 or more, plus up to 12 (6 on GO) rated titles not loaded yet. */
export function useTopRated(kind: CatalogKind, items: CatalogItem[], index: Map<string, RatingSummary> | undefined, enabled: boolean): CatalogItem[] {
  const category = kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES;
  const loaded = useMemo(() => {
    if (!index?.size) return [] as Array<{ item: CatalogItem; s: RatingSummary }>;
    const out: Array<{ item: CatalogItem; s: RatingSummary }> = [];
    for (const item of items) {
      const s = hashOf(item.ref)
        .map((h) => index.get(h))
        .find(Boolean);
      if (s && s.count >= 1 && s.average >= TOP_MIN_AVERAGE) out.push({ item, s });
    }
    return out;
  }, [index, items]);

  // Rated titles of this kind that the loaded pages do not have yet, best first. Read once per
  // rating index: a page that loads later and has one of them only makes it known twice.
  const best = useMemo(() => {
    if (!index?.size) return [] as string[];
    return [...index.entries()]
      .filter(([, s]) => s.count >= 1 && s.average >= TOP_MIN_AVERAGE)
      .sort((a, b) => byScore(a[1], b[1]))
      .map(([hash]) => hash);
  }, [index]);
  const limit = isGo() ? 6 : 12;
  const extra = useQuery({
    queryKey: ['scr', 'topRated', kind, best.slice(0, 60).join(',')],
    enabled: enabled && best.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const refs = await ratedRefs();
      // There are rated titles, so none here is a failed search: what was read before stays.
      if (!refs.size) throw new Error('The node did not answer.');
      const known = new Set(items.flatMap((item) => hashOf(item.ref)));
      const picks = best
        .filter((hash) => !known.has(hash))
        .map((hash) => ({ hash, ref: refs.get(hash) }))
        .filter((p): p is { hash: string; ref: TitleRef } => Boolean(p.ref) && fitsKind(p.ref!, kind))
        .slice(0, limit);
      const rows = await Promise.all(picks.map((p) => queued(() => loadTitle(p.ref), signal).catch(() => null)));
      return rows.filter((item): item is CatalogItem => Boolean(item) && item!.category === category && isBrowsable(item!, kind));
    },
  });

  const fit = useFitFilter();
  return useMemo(() => {
    const all = [...loaded];
    const seen = new Set(loaded.map((r) => catalogKey(r.item)));
    for (const item of fit(extra.data ?? [])) {
      if (seen.has(catalogKey(item))) continue;
      const s = hashOf(item.ref)
        .map((h) => index?.get(h))
        .find(Boolean);
      if (s) all.push({ item, s });
      seen.add(catalogKey(item));
    }
    return combineMovieCopies(all.sort((a, b) => byScore(a.s, b.s)).map((r) => r.item)).slice(0, ROW_MAX);
  }, [extra.data, fit, index, loaded]);
}

/**
 * "Continue watching": titles of this kind you started and did not finish, newest first, all of
 * them (the row shows the first ROW_MAX; its Clear history takes them all). A series stands for its
 * episodes (its page opens at the episode you were on) and stays until its last episode is done:
 * `series` are the catalogue's own entries (withSeriesEntries), the ones the progress filter
 * reads. A movie not loaded yet shows from its history entry (the card reads the rest). Titles you
 * took off the row (`dismissed`) stay off until you watch them again: a series until you watch
 * one of its episodes again.
 */
export function useContinueRow(kind: CatalogKind, items: CatalogItem[], history: HistoryEntry[] | undefined, series: WatchEntry[], dismissed: Dismissed): CatalogItem[] {
  return useMemo(() => {
    const started = (history ?? []).filter((h) => h.name && h.metadataId && h.position > 10 && !isWatchComplete(h.position, h.duration && h.duration > 0 ? h.duration : 0) && !isDismissed(dismissed, watchKey(h.name, h.metadataId), h.watchedAt));
    const found: { item: CatalogItem; at: number }[] = [];
    if (kind === 'movies') {
      const byKey = new Map(items.map((item) => [`${item.ref.name.toLowerCase()}/${item.ref.identifier}`, item]));
      for (const h of started) {
        const own = byKey.get(`${h.name.toLowerCase()}/${h.metadataId}`);
        if (own) found.push({ item: own, at: h.watchedAt });
        else if (h.category === CATEGORY_MOVIES)
          found.push({ at: h.watchedAt, item: { ref: { service: 'DOCUMENT', name: h.name, identifier: h.metadataId }, kind: 'video', title: h.title, description: '', category: CATEGORY_MOVIES } });
      }
    } else {
      const entries = new Map(series.map((entry) => [`${entry.service}:${entry.name}:${entry.identifier}`, entry]));
      const listed = new Set<string>();
      for (const item of items) {
        for (const ep of item.episodes ?? []) listed.add(episodeIdentity(ep));
        const entry = item.episodes?.length ? entries.get(catalogKey(item)) : undefined;
        // Taken off the row: the series, or its episode watched last while it stood for itself.
        const ep = entry ? item.episodes?.[entry.episodeIndex] : undefined;
        const off = entry && (isDismissed(dismissed, watchKey(item.ref.name, item.ref.identifier), entry.updatedAt) || (ep && isDismissed(dismissed, watchKey(ep.name, ep.identifier), entry.updatedAt)));
        // The next episode opened for a moment still counts; the first one does not.
        if (entry && !off && !entry.completed && (entry.seconds > 10 || entry.episodeIndex > 0)) found.push({ item, at: entry.updatedAt });
      }
      // An episode no loaded series lists stands for itself (its page finds the series).
      for (const h of started) {
        const ref: TitleRef = { service: 'DOCUMENT', name: h.name, identifier: h.metadataId };
        if (h.category === CATEGORY_SERIES && !listed.has(episodeIdentity(ref)))
          found.push({ at: h.watchedAt, item: { ref, kind: 'video', title: h.title, description: '', category: CATEGORY_SERIES } });
      }
    }
    const out = new Map<string, CatalogItem>();
    for (const { item } of found.sort((a, b) => b.at - a.at)) if (!out.has(catalogKey(item))) out.set(catalogKey(item), item);
    return [...out.values()];
  }, [dismissed, history, items, kind, series]);
}

/**
 * The history entries behind titles of a Continue watching row: a movie's own; for a series, every
 * episode of it you watched (one left would keep the series on the row), or the episode that
 * stands for itself. Clearing them takes those titles off the row and nothing else.
 */
export function continueHistory(kind: CatalogKind, titles: CatalogItem[], history: HistoryEntry[] | undefined): { name: string; metadataId: string }[] {
  const wanted = new Set<string>();
  for (const item of titles) {
    if (kind === 'series' && item.episodes?.length) for (const ep of item.episodes) wanted.add(episodeIdentity(ep));
    else wanted.add(episodeIdentity(item.ref));
  }
  return (history ?? [])
    .filter((h) => h.name && h.metadataId && wanted.has(episodeIdentity({ service: 'DOCUMENT', name: h.name, identifier: h.metadataId })))
    .map((h) => ({ name: h.name, metadataId: h.metadataId }));
}

/**
 * Episodes cleared from Continue watching while they stood for themselves (their series was not
 * listed yet: GO lists the grouped series a little after the first ones), with when. Once the
 * series is listed, the rest of its history from before then goes too (clearedSeriesHistory), or
 * the series would come back on the row at the next episode.
 */
const clearedEpisodes = new Map<string, number>();
/** The account whose history they were cleared from: another account's history is never touched. */
let clearedFor: string | null = null;
const historyOwner = () => currentSession()?.address || 'anonymous';

export function noteClearedEpisodes(titles: CatalogItem[]): void {
  const at = Date.now();
  if (clearedFor !== historyOwner()) clearedEpisodes.clear();
  clearedFor = historyOwner();
  for (const item of titles) if (!item.episodes?.length) clearedEpisodes.set(episodeIdentity(item.ref), at);
}

/** The history entries still left of listed series whose lone episodes were cleared (noteClearedEpisodes). */
export function clearedSeriesHistory(series: CatalogItem[], history: HistoryEntry[] | undefined): { name: string; metadataId: string }[] {
  if (clearedEpisodes.size && clearedFor !== historyOwner()) clearedEpisodes.clear();
  if (!clearedEpisodes.size || !history?.length) return [];
  const out: { name: string; metadataId: string }[] = [];
  for (const item of series) {
    const episodes = (item.episodes ?? []).map((ep) => episodeIdentity(ep));
    const at = Math.max(0, ...episodes.map((id) => clearedEpisodes.get(id) ?? 0));
    if (!at) continue;
    for (const id of episodes) clearedEpisodes.delete(id);
    const own = new Set(episodes);
    const before = history.filter((h) => h.name && h.metadataId && h.watchedAt <= at);
    for (const h of before) if (own.has(episodeIdentity({ service: 'DOCUMENT', name: h.name, identifier: h.metadataId }))) out.push({ name: h.name, metadataId: h.metadataId });
  }
  return out;
}

/** Sci-Fi goes before a genre with just as many titles: most of the old "Fantasy & Science Fiction" are. */
const SCI_FI = [133, 233];
/** A genre with more of its titles than this in the rows above it gets no row of its own. */
const REPEATED = 0.6;

/**
 * Up to 4 genres with the most titles, each with its newest titles. `all` is the listing of the
 * whole category (Movies load page by page): the genres and their order come from it, so they do
 * not change while pages load. Without it, from the loaded titles.
 */
export function useGenreRows(kind: CatalogKind, pool: CatalogItem[], all: CatalogItem[] | undefined, enabled: boolean): Array<{ id: number; name: string; items: CatalogItem[] }> {
  const fit = useFitFilter();
  const source = all ?? pool;
  const genres = useMemo(() => {
    if (!enabled) return [];
    const titles = combineMovieCopies(applyCatalogBrowse(source, DEFAULT_BROWSE, kind, { ratings: {}, history: [] }));
    const ranked = presentGenres(titles, kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES)
      .filter((g) => g.id !== NO_GENRE && g.count >= 3)
      .sort((a, b) => b.count - a.count || Number(SCI_FI.includes(b.id)) - Number(SCI_FI.includes(a.id)));
    // What was published as "Action & Adventure" is under both: one row of them, not two.
    const above = new Set<CatalogItem>();
    const out: typeof ranked = [];
    for (const g of ranked) {
      const own = titles.filter((item) => inGenre(item, g.id));
      if (own.filter((item) => above.has(item)).length > own.length * REPEATED) continue;
      for (const item of own) above.add(item);
      if (out.push(g) === 4) break;
    }
    return out;
  }, [enabled, kind, source]);
  return useMemo(() => {
    if (!genres.length) return [];
    // Loaded rows first: they may already know more than the listing's.
    const rows = new Map(pool.map((item) => [catalogKey(item), item]));
    for (const item of all ?? []) if (!rows.has(catalogKey(item))) rows.set(catalogKey(item), item);
    const newest = applyCatalogBrowse(fit([...rows.values()]), DEFAULT_BROWSE, kind, { ratings: {}, history: [] });
    return genres
      .map((g) => ({ id: g.id, name: g.name, items: combineMovieCopies(newest.filter((item) => inGenre(item, g.id))).slice(0, ROW_MAX) }))
      .filter((g) => g.items.length >= 3);
  }, [all, fit, genres, kind, pool]);
}

/** Shorter texts match too much to look people up for. */
const EXTRAS_MIN = 3;
/** On top of the 300 ms the address waits after the last key. */
const EXTRAS_DELAY = 600;
const NONE: CatalogItem[] = [];

/**
 * The text search's extras, once the typing has stopped: people by that name (the "Cast & crew"
 * row), the node's own text matches (computers), and the titles those people worked on. A new text
 * stops the search for the old one. `loading`: more may still come.
 */
export function useTextSearchExtras(kind: CatalogKind, q: string): { people: MergedPerson[]; titles: CatalogItem[]; loading: boolean } {
  const text = q.trim();
  const key = text.toLowerCase();
  const active = text.length >= EXTRAS_MIN;
  const settled = useDebounced(text, EXTRAS_DELAY);
  const found = useQuery({
    queryKey: ['scr', 'browseText', kind, key],
    enabled: active && settled === text,
    staleTime: 2 * 60_000,
    queryFn: ({ signal }) => findTitlesAndPeople(kind, text, signal),
  });
  const best = active ? (found.data?.best ?? []) : [];
  const films = useQuery({
    queryKey: ['scr', 'browseFilms', kind, best.map((p) => `${p.displayName}/${p.ref.name}/${p.ref.identifier}`).join('|')],
    enabled: best.length > 0,
    staleTime: 2 * 60_000,
    queryFn: ({ signal }) => findFilms(kind, best, signal),
  });
  const titles = useMemo(() => {
    const out = new Map<string, CatalogItem>();
    for (const item of [...(found.data?.titles ?? NONE), ...(best.length ? (films.data ?? NONE) : NONE)]) if (!out.has(catalogKey(item))) out.set(catalogKey(item), item);
    return out.size ? [...out.values()] : NONE;
  }, [best.length, films.data, found.data]);
  if (!active) return { people: [], titles: NONE, loading: false };
  return { people: found.data?.people ?? [], titles, loading: found.isPending || (best.length > 0 && films.isPending) };
}
