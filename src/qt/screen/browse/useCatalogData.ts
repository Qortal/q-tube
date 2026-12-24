// What the Movies / TV Series page lists, worked out as Subscreen's CatalogPage does (L47-230):
// the catalogue pages, the chosen genre's own pages, the movie listing (text, publisher and genre
// counts), the movies of a chosen year, listing reads where a filter needs them, copies of one
// movie shown once, then the browse filters and sort. Q-Tube's own pieces: its hidden channels,
// its watch history (historyAdapter) and the rating index (no rating request per title).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDismissed } from '../../lib/continueDismissed';
import { isGo } from '../../lib/core';
import { countGenres, genreName, genresAlong, inEveryGenre } from '../../lib/genres';
import { useKeep } from '../../lib/gone';
import { useMissingDetails } from '../../lib/missingDetails';
import { useHistory } from '../../lib/queries';
import { cameBack } from '../../lib/router';
import { useRatingIndex } from '../../lib/screenQueries';
import { ratingsByWatchKey } from '../../lib/subscreen';
import { CATEGORY_MOVIES, CATEGORY_SERIES } from '../../lib/subscreen/constants/qdn';
import type { CatalogItem, RatingSummary } from '../../lib/subscreen/types/title';
import {
  DEFAULT_BROWSE,
  applyCatalogBrowse,
  browseIsFiltered,
  browseNeedsHydration,
  browseNeedsQuality,
  browseNeedsRatings,
  browseText,
  catalogQuality,
  isBrowsable,
  matchesYearFilter,
  parseYearFilter,
  yearFilterText,
  type CatalogBrowse,
  type CatalogKind,
} from '../../lib/subscreen/utils/catalogBrowse';
import { readExactGenreCounts, writeExactGenreCounts } from '../../lib/subscreen/utils/catalogCache';
import { combineMovieCopies } from '../../lib/subscreen/utils/movieCopies';
import { publisherNames, samePublisher } from '../../lib/subscreen/utils/publishers';
import { loadMovieListing, loadMoviesByYear } from '../../lib/subscreen/utils/qdn';
import { titleYear } from '../../lib/subscreen/utils/releaseYear';
import { textMatcher } from '../../lib/subscreen/utils/searchRank';
import { episodeIdentity } from '../../lib/subscreen/utils/seriesGroup';
import { titleWatchKey, type WatchEntry } from '../../lib/subscreen/utils/watchHistory';
import { isDismissed, watchKey, type Dismissed } from '../../lib/watched.ts';
import { historyAdapter, ratingFor, useFitFilter } from '../shared';
import type { GenreChoice } from './labels';
import { useCatalogList } from './useCatalogList';
import { useHydratedCatalog } from './useHydratedCatalog';
import { useMovieCopies } from './useMovieCopies';
import { useHiddenNames } from '../../lib/hidden';

export const catalogKey = (item: { ref: { service: string; name: string; identifier: string } }) => `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;

const NO_HISTORY: WatchEntry[] = [];

/** true once the page has had its first quiet moment (GO waits for it before the heavier reads). */
export function useAfterFirstPaint(waitOnGo: boolean, timeout = 2500): boolean {
  const [ready, setReady] = useState(!waitOnGo || !isGo());
  useEffect(() => {
    if (ready) return;
    const go = () => setReady(true);
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(go, { timeout });
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(go, timeout);
    return () => clearTimeout(t);
  }, [ready, timeout]);
  return ready;
}

/**
 * Titles their publishers deleted, as far as this device knows (Q-Tube's own record, whoever found
 * out): left out of every list at once, also of lists kept from before (the last visit's Movies,
 * the TV Series groups, a list Back shows again).
 */
export function useGoneFilter() {
  const keep = useKeep();
  return useCallback((items: CatalogItem[]) => (items.every((item) => keep(item.ref.name, item.ref.identifier)) ? items : items.filter((item) => keep(item.ref.name, item.ref.identifier))), [keep]);
}

/** Q-Tube's hidden channels (Settings): a title by any hidden channel is left out (and one its publisher deleted). */
export function useHiddenFilter() {
  const hidden = useHiddenNames();
  const gone = useGoneFilter();
  return useCallback(
    (items: CatalogItem[]) => gone(hidden.length ? items.filter((item) => !publisherNames(item).some((name) => hidden.some((h) => samePublisher(h, name)))) : items),
    [hidden, gone],
  );
}

/** Q-Tube's watch history as the browse code reads it. */
export function useWatchEntries(): WatchEntry[] {
  const { data } = useHistory();
  return useMemo(() => (data ? historyAdapter(data) : NO_HISTORY), [data]);
}

/**
 * Q-Tube keeps one history entry per episode; the browse filters look a series up by the series.
 * Each series with a watched episode gets an entry for its latest one: unfinished until the last
 * episode is done, as Subscreen's own series entries are.
 */
export function withSeriesEntries(history: WatchEntry[], series: CatalogItem[]): WatchEntry[] {
  if (!history.length) return history;
  const where = new Map<string, { item: CatalogItem; index: number; count: number }>();
  for (const item of series) {
    const episodes = item.episodes ?? [];
    episodes.forEach((ep, index) => where.set(episodeIdentity(ep), { item, index, count: episodes.length }));
  }
  if (!where.size) return history;
  const added = new Map<string, WatchEntry>();
  for (const entry of [...history].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const at = where.get(episodeIdentity(entry));
    if (!at) continue;
    const key = catalogKey(at.item);
    if (added.has(key)) continue;
    added.set(key, {
      service: at.item.ref.service,
      name: at.item.ref.name,
      identifier: at.item.ref.identifier,
      title: at.item.title,
      episodeIndex: at.index,
      episodeCount: at.count,
      seconds: entry.seconds,
      duration: entry.duration,
      completed: entry.completed && at.index === at.count - 1,
      updatedAt: entry.updatedAt,
    });
  }
  return added.size ? [...history, ...added.values()] : history;
}

/** Each title's entry watched last (titleWatchKey). */
function lastWatched(history: WatchEntry[]): Map<string, WatchEntry> {
  const last = new Map<string, WatchEntry>();
  for (const entry of history) {
    const key = titleWatchKey(entry);
    const was = last.get(key);
    if (!was || (entry.updatedAt || 0) > (was.updatedAt || 0)) last.set(key, entry);
  }
  return last;
}

/** Titles in the order they were last watched, the latest first (a stable sort: ties keep their order). */
function lastWatchedFirst(list: CatalogItem[], last: Map<string, WatchEntry>): CatalogItem[] {
  const at = (item: CatalogItem) => last.get(titleWatchKey(item.ref))?.updatedAt || 0;
  return [...list].sort((a, b) => at(b) - at(a));
}

/**
 * Taken off the Continue watching row (its X) and not watched since: the title, or the episode
 * watched last while it stood for itself there (as useContinueRow reads it).
 */
function takenOff(item: CatalogItem, last: Map<string, WatchEntry>, dismissed: Dismissed): boolean {
  const entry = last.get(titleWatchKey(item.ref));
  if (!entry) return false;
  const at = entry.updatedAt || 0;
  if (isDismissed(dismissed, watchKey(item.ref.name, item.ref.identifier), at)) return true;
  const ep = item.episodes?.[entry.episodeIndex];
  return Boolean(ep && isDismissed(dismissed, watchKey(ep.name, ep.identifier), at));
}

/**
 * The movie listing as last read: back from a title, the genre rows are there at once and the list
 * opens at its old spot, not a few rows off.
 */
let lastMovies: CatalogItem[] | undefined;

/** Oldest and Name put the whole movie listing in order at once: its cards are drawn this many at a time. */
const DRAW_STEP = 48;
/** How far that list was drawn: Back from a title opens it as far, at its old spot. */
let lastDrawn = { list: '', count: DRAW_STEP };

export function useCatalogData(kind: CatalogKind, browse: CatalogBrowse, extraMatches: CatalogItem[]) {
  const category = kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES;
  const settled = useAfterFirstPaint(true);
  const main = useCatalogList(category);
  // One genre has a search of its own. The titles that are several at once come from the whole
  // list: every series is in it already, and every movie is in the movie listing below.
  const { genres } = browse;
  const genreOn = genres.length > 0;
  const several = genres.length > 1;
  const oneGenre = genres.length === 1 ? genres[0] : undefined;
  const byGenre = oneGenre !== undefined;
  const tagged = useCatalogList(category, { genre: oneGenre, enabled: byGenre });

  // Series load whole; Movies load page by page, so their genre counts (and text and publisher
  // matches on pages not loaded yet) come from one listing of the whole category. GO reads it
  // once the first screen is up, unless a filter needs it now.
  const titleFilter = browse.q.trim();
  const publisherFilter = browse.publisher;
  const needsRatings = browseNeedsRatings(browse);
  const ratingIndex = useRatingIndex(settled || needsRatings);
  const index = ratingIndex.data;
  const reloadRatings = ratingIndex.refetch;
  const watched = useWatchEntries();
  const historyRead = useHistory().data !== undefined;
  const wantsWatched = browse.progress === 'continue' || browse.progress === 'watched';
  // These orders are true only over every movie, not over the pages loaded so far. The listing has
  // what they need; where a filter needs each title read first, that would be far too many reads.
  const wholeSort = kind === 'movies' && !genreOn && ['oldest', 'name-asc', 'name-desc'].includes(browse.sort) && !browseNeedsHydration(browse, kind);
  const wantListing = kind === 'movies' && (settled || Boolean(titleFilter || publisherFilter || genreOn || needsRatings || wantsWatched || wholeSort));
  const [allMovies, setAllMovies] = useState(lastMovies);
  const [listingFailed, setListingFailed] = useState(false);
  const [listingTry, setListingTry] = useState(0);
  // Read again once the titles the node's search leaves out are known.
  const found = useMissingDetails((s) => s.v);
  useEffect(() => {
    if (!wantListing) return;
    let active = true;
    // A search the node did not answer comes back empty: that is no listing.
    void loadMovieListing()
      .catch((): CatalogItem[] => [])
      .then((rows) => {
        if (!active) return;
        if (rows.length) setAllMovies((lastMovies = rows));
        setListingFailed(!rows.length);
      });
    return () => {
      active = false;
    };
  }, [found, listingTry, wantListing]);
  // Titles whose listing said they are none (clips, no video) leave every list and count.
  const fit = useFitFilter();
  const listing = useMemo(() => allMovies && fit(allMovies), [allMovies, fit]);

  // A year's movies are read wherever they are in the list.
  const yearFilter = yearFilterText(browse);
  const yearOn = yearFilter !== '';
  const [yearRows, setYearRows] = useState<{ filter: string; items: CatalogItem[] } | null>(null);
  useEffect(() => {
    if (kind !== 'movies' || !yearFilter) return;
    const parsed = parseYearFilter(yearFilter);
    if (!parsed) return;
    let active = true;
    void loadMoviesByYear((year) => matchesYearFilter(year, parsed))
      .then((items) => active && setYearRows({ filter: yearFilter, items }))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [kind, yearFilter]);

  const merged = useMemo(() => {
    const seen = new Map<string, number>();
    const list: CatalogItem[] = [];
    for (const item of main.items) {
      seen.set(catalogKey(item), list.length);
      list.push(item);
    }
    for (const item of tagged.items) {
      const known = seen.get(catalogKey(item));
      if (known !== undefined) {
        // The main list can hold a playlist's copy of a video, which does not know its genre.
        if (!list[known].subcategory) list[known] = item;
        continue;
      }
      seen.set(catalogKey(item), list.length);
      list.push(item);
    }
    if (yearRows?.filter === yearFilter) {
      for (const item of yearRows.items) {
        if (seen.has(catalogKey(item))) continue;
        seen.set(catalogKey(item), list.length);
        list.push(item);
      }
    }
    // Several genres, a publisher or a text also find movies on pages not loaded yet, and the orders
    // that go over every movie need them all.
    if (listing && (several || publisherFilter || titleFilter || wholeSort)) {
      const matchesText = textMatcher(titleFilter);
      for (const item of listing) {
        if (seen.has(catalogKey(item))) continue;
        if (several && !inEveryGenre(item, genres)) continue;
        if (publisherFilter && !publisherNames(item).includes(publisherFilter)) continue;
        if (titleFilter && !matchesText(browseText(item))) continue;
        seen.set(catalogKey(item), list.length);
        list.push(item);
      }
    }
    // So do a rating sort or filter (the index knows every rated title) and the watched titles:
    // the first page alone often has none of them.
    if (listing && (needsRatings || wantsWatched)) {
      const started = new Set(wantsWatched ? watched.map((entry) => titleWatchKey(entry)) : []);
      for (const item of listing) {
        if (seen.has(catalogKey(item))) continue;
        if (!(needsRatings && ratingFor(index, item.ref)) && !started.has(titleWatchKey(item.ref))) continue;
        seen.set(catalogKey(item), list.length);
        list.push(item);
      }
    }
    return list;
  }, [genres, index, listing, main.items, needsRatings, publisherFilter, several, tagged.items, titleFilter, wantsWatched, watched, wholeSort, yearFilter, yearRows]);

  const wholeList = browseNeedsHydration(browse, kind);
  const needsHydration = wholeList || genreOn || yearOn;
  // A chosen genre or year reads its own runtimes, so its count can leave out short videos.
  const hydrateScope = useMemo(
    () =>
      wholeList || (!genreOn && !yearOn)
        ? undefined
        : (item: CatalogItem) => inEveryGenre(item, browse.genres) && matchesYearFilter(titleYear(item), browse),
    [browse, genreOn, wholeList, yearOn],
  );
  const needsQuality = browseNeedsQuality(browse);
  const { items: readItems, loading: hydrating, pending: firstPass } = useHydratedCatalog(merged, needsHydration, needsQuality, hydrateScope);
  const gone = useGoneFilter();
  const loadedItems = useMemo(() => gone(fit(readItems)), [fit, gone, readItems]);
  const shown = useHiddenFilter();
  const items = useMemo(() => shown(loadedItems), [loadedItems, shown]);
  const listingYears = useMemo(() => (listing || []).flatMap((item) => titleYear(item) || []), [listing]);
  // Toolbar counts: rows the grid could ever show.
  const pool = useMemo(() => items.filter((item) => isBrowsable(item, kind)), [items, kind]);
  const history = useMemo(() => (kind === 'series' ? withSeriesEntries(watched, items) : watched), [items, kind, watched]);
  const dismissed = useDismissed();
  const ratings = useMemo<Record<string, RatingSummary>>(() => (index ? ratingsByWatchKey([...items, ...extraMatches], index) : {}), [extraMatches, index, items]);
  // Movies: the rated titles come with the listing, so the order is final only once both are in.
  const ratingsLoading = needsRatings && (ratingIndex.isPending || (kind === 'movies' && !listing && !listingFailed));

  const matching = useMemo(() => {
    // Continue watching in the default order lists the title watched last first, as its row does
    // (the toolbar's sort then reads "Last watched").
    // Titles taken off the row stay off this list too.
    const order = (list: CatalogItem[]) => {
      if (browse.progress !== 'continue') return list;
      const last = lastWatched(history);
      const kept = list.filter((item) => !takenOff(item, last, dismissed));
      return browse.sort === DEFAULT_BROWSE.sort ? lastWatchedFirst(kept, last) : kept;
    };
    const own = applyCatalogBrowse(items, browse, kind, { ratings, history });
    if (!extraMatches.length) return order(own);
    // Titles the text search found another way (cast and crew, the node's own text search) join the
    // list; every other filter and the sort still apply to them.
    const seen = new Set(own.map(catalogKey));
    const extra = fit(shown(extraMatches)).filter((item) => !seen.has(catalogKey(item)));
    if (!extra.length) return order(own);
    return order(applyCatalogBrowse([...own, ...extra], { ...browse, q: '' }, kind, { ratings, history }));
  }, [browse, dismissed, extraMatches, fit, history, items, kind, ratings, shown]);

  // Filtered first, so a filter by publisher or quality finds the copy it asks for.
  const watching = useMemo(() => new Set(history.map((entry) => titleWatchKey(entry))), [history]);
  const preferWatched = useCallback((item: CatalogItem) => watching.has(titleWatchKey(item.ref)), [watching]);
  const listKey = `${kind}|${JSON.stringify(browse)}`;
  const [steps, setSteps] = useState(() => (cameBack() ? lastDrawn : { list: '', count: DRAW_STEP }));
  const drawn = !wholeSort ? Infinity : steps.list === listKey ? steps.count : DRAW_STEP;
  const drawMore = useCallback(() => setSteps((lastDrawn = { list: listKey, count: drawn + DRAW_STEP })), [drawn, listKey]);
  // Placeholders until the listing is in, not an order that changes when it comes.
  const ordering = wholeSort && !listing && !listingFailed;
  const { cards, join } = useMovieCopies(matching, preferWatched, drawn + DRAW_STEP);
  const visible = useMemo(() => (ordering ? [] : cards), [cards, ordering]);

  // The genre chips follow every other filter. The listing answers across pages not loaded yet;
  // ratings, quality, length and progress can only count loaded titles.
  const { genres: _genres, sort: _sort, ...otherFilters } = browse;
  void _genres;
  void _sort;
  const filtersKey = JSON.stringify(otherFilters);
  const noGenre = useMemo(() => ({ ...browse, genres: [] }), [browse]);
  const filteredForGenres = useMemo(
    () => combineMovieCopies(applyCatalogBrowse(items, noGenre, kind, { ratings, history })),
    // The sort does not change the counts: only the other filters do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtersKey, history, items, kind, ratings],
  );
  const listingAnswers = browse.minRating === '' && browse.minQuality === '' && browse.length === 'any' && browse.progress === 'any';
  const listed = useMemo(() => {
    if (!listing || !listingAnswers) return undefined;
    const rows = applyCatalogBrowse(shown(listing), { ...DEFAULT_BROWSE, q: browse.q, year: browse.year, yearFrom: browse.yearFrom, publisher: browse.publisher }, kind, { ratings: {}, history: [] });
    return combineMovieCopies(rows);
  }, [browse.publisher, browse.q, browse.year, browse.yearFrom, kind, listing, listingAnswers, shown]);
  const genreTotals = useMemo(() => listed && countGenres(listed), [listed]);

  // Once a genre's count is final it stays, also after leaving that genre or this page.
  const hiddenKey = useHiddenNames().join('|');
  const countsKey = `qt|${kind}|${hiddenKey}|${filtersKey}`;
  const [exact, setExact] = useState(() => ({ key: countsKey, counts: readExactGenreCounts(countsKey) }));
  if (exact.key !== countsKey) setExact({ key: countsKey, counts: readExactGenreCounts(countsKey) });
  const exactCounts = exact.key === countsKey ? exact.counts : readExactGenreCounts(countsKey);
  const finalCount = kind === 'movies' && byGenre && !tagged.loading && !tagged.hasMore && !firstPass && !ratingsLoading ? visible.length : null;
  if (finalCount !== null && byGenre && exactCounts.get(oneGenre) !== finalCount) {
    const counts = new Map(exactCounts).set(oneGenre, finalCount);
    writeExactGenreCounts(countsKey, counts);
    setExact({ key: countsKey, counts });
  }

  // The genres that go with some others: only those that titles really have together, so that no
  // choice leads to an empty list. A movie count is final once one of the genres was read whole.
  const alongRows = listed ?? filteredForGenres;
  const along = useCallback(
    (ids: number[]): GenreChoice[] =>
      [...genresAlong(alongRows, ids)]
        .map(([id, count]) => ({ id, name: genreName(id), count, exact: ids.some((one) => exactCounts.has(one)) }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    [alongRows, exactCounts],
  );

  // Titles the quality floor hides only because no quality is known for them yet.
  const withoutQuality = useMemo(() => {
    if (browse.minQuality === '') return 0;
    return applyCatalogBrowse(items, { ...browse, minQuality: '' }, kind, { ratings, history }).filter((item) => !catalogQuality(item)).length;
  }, [browse, history, items, kind, ratings]);

  // Every movie in the category, for the genre rows: undefined until it is read, and for series
  // (their list is whole). Clips stay in, so that the genres' order does not change as cards find them.
  const allTitles = useMemo(() => allMovies && shown(allMovies), [allMovies, shown]);

  const checking = needsHydration && firstPass;
  const checkingLabel = checking ? (needsQuality ? 'Checking quality…' : kind === 'movies' ? 'Checking runtimes…' : 'Checking episodes…') : '';
  const loading = main.loading || ordering;
  const error = main.error || (byGenre ? tagged.error : null);
  const refreshing = main.refreshing || (byGenre && tagged.refreshing);
  // The listing holds every movie, so once it is in, a list filtered only by what it answers
  // (watched, publisher, rating) already holds every match: the pages after it add nothing. Nor do
  // they with several genres, whatever else is chosen: every title that is all of them is here. And
  // the orders that go over every movie have taken all of it in.
  const listingWhole =
    kind === 'movies' &&
    Boolean(listing) &&
    !ratingsLoading &&
    (!wantsWatched || historyRead) &&
    (several ||
      wholeSort ||
      ((wantsWatched || browse.progress === 'any') &&
        Boolean(wantsWatched || publisherFilter || browse.minRating) &&
        !titleFilter &&
        !byGenre &&
        !yearOn &&
        browse.minQuality === '' &&
        browse.length === 'any'));
  const hasMore = !listingWhole && (main.hasMore || (byGenre && tagged.hasMore));
  const loadingMore = main.loadingMore || (byGenre && tagged.loadingMore);
  const { loadMore: loadMoreMain, reload: reloadMain, hasMore: mainHasMore } = main;
  const { loadMore: loadMoreTagged, reload: reloadTagged, hasMore: taggedHasMore } = tagged;
  const filtered = browseIsFiltered(browse);
  // How many cards there are without the filters: copies count once here too. The cards can be more
  // (titles found by cast and crew are not in the pool).
  const total = useMemo(() => (loading ? 0 : filtered ? Math.max(visible.length, join(pool).length) : visible.length), [filtered, join, loading, pool, visible]);
  const loadMore = useCallback(() => {
    if (mainHasMore) void loadMoreMain();
    if (byGenre && taggedHasMore) void loadMoreTagged();
  }, [byGenre, loadMoreMain, loadMoreTagged, mainHasMore, taggedHasMore]);
  const retry = useCallback(() => {
    if (listingFailed) {
      setListingFailed(false);
      setListingTry((n) => n + 1);
    }
    // Ratings read while the node did not answer are an empty index.
    if (!index?.size) void reloadRatings();
    return Promise.all([reloadMain(), byGenre ? reloadTagged() : undefined]);
  }, [byGenre, index, listingFailed, reloadMain, reloadRatings, reloadTagged]);

  return {
    category,
    allTitles,
    /** The genres can be ranked: from the whole list, or from the loaded part when there is no listing. */
    genresKnown: kind === 'series' || Boolean(allMovies) || listingFailed,
    /** Every loaded row (hidden channels left out), read where a filter needed it. */
    items,
    pool,
    visible,
    /** The part of `visible` to draw now; `drawMore` adds the next cards, while there are any. */
    cards: useMemo(() => (drawn < visible.length ? visible.slice(0, drawn) : visible), [drawn, visible]),
    drawMore: drawn < visible.length ? drawMore : undefined,
    total,
    genreItems: filteredForGenres,
    genreTotals: hasMore ? genreTotals : undefined,
    exactCounts,
    along,
    knownYears: listingYears,
    hiddenCount: loadedItems.filter((item) => isBrowsable(item, kind)).length - pool.length,
    ratingIndex: index,
    ratingsLoading,
    history,
    withoutQuality: checking ? 0 : withoutQuality,
    checking,
    checkingLabel,
    hydrating,
    loading,
    error,
    refreshing,
    hasMore,
    loadingMore,
    loadMore,
    retry,
    filtered,
  };
}
