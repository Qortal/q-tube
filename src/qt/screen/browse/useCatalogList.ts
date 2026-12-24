// One catalogue list (Movies or TV Series, optionally one genre or a text), page by page, with
// Subscreen's per-tab cache: a remount (Back) shows the cached list at once and checks it again in
// the background once it is older than a minute. A search the node did not answer comes back
// empty (the port swallows the error): that is told apart from a list that is really empty, so a
// failed check never replaces what is shown. Based on Subscreen src/hooks/useCatalog.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { isGo, search } from '../../lib/core';
import { useMissingDetails } from '../../lib/missingDetails';
import { CATEGORY_MOVIES, CATEGORY_SERIES } from '../../lib/subscreen/constants/qdn';
import type { CatalogItem } from '../../lib/subscreen/types/title';
import { catalogSessionKey, readCatalogSession, writeCatalogSession, type CatalogSessionEntry } from '../../lib/subscreen/utils/catalogCache';
import { keepList, keptList } from '../../lib/subscreen/utils/keptLists';
import { collectGroupedSeries, loadStoredSeriesGroups, shownGroupedSeries, searchCatalogPage, type CatalogPage } from '../../lib/subscreen/utils/qdn';
import { publishedSeriesPage } from './seriesFirstPaint';

export const PAGE_SIZE = 40;
// Backstop only: Movies alone has hundreds of rows, older ones must stay reachable.
const MAX_PAGES = 200;
const FRESH_FOR = 60_000;
// GO: checking TV Series reads the whole grouping again (hundreds of requests, some 20 MB).
const GO_SERIES_FRESH_FOR = 20 * 60_000;
const CHECK_NODE = 'Check your node connection and try again.';
const LOAD_ERROR = `Could not load the catalogue. ${CHECK_NODE}`;
const UPDATE_ERROR = `Could not update the list. ${CHECK_NODE}`;
const MORE_ERROR = `Could not load more. ${CHECK_NODE}`;

const itemKey = (item: CatalogItem) => `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;

function appendUnique(current: CatalogItem[], next: CatalogItem[]) {
  const seen = new Set(current.map(itemKey));
  const merged = [...current];
  for (const item of next) {
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

/** The whole TV Series list (no text, no genre) is the grouping of every series video and playlist. */
const isWholeSeries = (category: number, query?: string, genre?: number) => category === CATEGORY_SERIES && !query && !genre;

const isWholeMovies = (category: number, query?: string, genre?: number) => category === CATEGORY_MOVIES && !query && genre === undefined;
const MOVIES_KEY = 'movies';

/** The list of the last visit, shown while the node is asked: the first page of Movies, or all TV Series. */
async function lastVisit(key: string, category: number, query?: string, genre?: number): Promise<CatalogSessionEntry | null> {
  if (isWholeSeries(category, query, genre)) {
    await loadStoredSeriesGroups();
    return initialEntry(key, category, query, genre);
  }
  if (!isWholeMovies(category, query, genre)) return null;
  const items = await keptList<CatalogItem[]>(MOVIES_KEY);
  const now = initialEntry(key, category, query, genre);
  if (now || !Array.isArray(items) || !items.length) return now;
  const entry: CatalogSessionEntry = { at: 0, items, page0Keys: items.map(itemKey), hasMore: true, nextOffset: PAGE_SIZE, pages: 1 };
  writeCatalogSession(key, entry);
  return entry;
}

const nodeAnswers = () =>
  search({ service: 'DOCUMENT', identifier: 'qtube_vid_', limit: 1 }).then(
    () => true,
    () => false,
  );

/**
 * A page that `looksFailed` (nothing in it, though there should be something) counts only when the
 * node answers: then it is asked for once more (a real answer comes from the search cache).
 */
async function checkedPage(options: Parameters<typeof searchCatalogPage>[0], looksFailed: (page: CatalogPage) => boolean): Promise<CatalogPage> {
  const page = await searchCatalogPage(options);
  if (!looksFailed(page)) return page;
  if (!(await nodeAnswers())) throw new Error('The node did not answer.');
  return searchCatalogPage(options);
}

function initialEntry(key: string, category: number, query?: string, genre?: number): CatalogSessionEntry | null {
  const cached = readCatalogSession(key);
  if (cached) return cached;
  if (isWholeSeries(category, query, genre)) {
    const items = shownGroupedSeries();
    if (items.length) return { at: 0, items, hasMore: false, nextOffset: 0, pages: 1 };
  }
  return null;
}

/** Runs `run` once the browser is idle (at the latest after `timeout` ms); returns a cancel. */
function whenIdle(run: () => void, timeout: number): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const t = window.setTimeout(run, Math.min(timeout, 1200));
  return () => clearTimeout(t);
}

interface ListState {
  key: string;
  items: CatalogItem[];
  hasMore: boolean;
  loading: boolean;
}

export function useCatalogList(category: number, options?: { query?: string; genre?: number; enabled?: boolean }) {
  const query = options?.query;
  const genre = options?.genre;
  const enabled = options?.enabled !== false;
  const key = catalogSessionKey(category, query, genre);
  const fresh = (): ListState => {
    const entry = enabled ? initialEntry(key, category, query, genre) : null;
    return { key, items: entry?.items ?? [], hasMore: entry?.hasMore ?? false, loading: enabled && !entry };
  };
  const [state, setState] = useState<ListState>(fresh);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const moreRef = useRef(0);

  // A new key (genre, text) shows its own cached list, never the previous one, and starts without
  // the previous key's error or flags.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setState(fresh());
    setError(null);
    setRefreshing(false);
    setLoadingMore(false);
  }

  const load = useCallback(
    async (force = true, everyPage = false) => {
      const id = ++requestRef.current;
      if (!enabled) {
        setState({ key, items: [], hasMore: false, loading: false });
        setRefreshing(false);
        setError(null);
        return;
      }
      let cached = initialEntry(key, category, query, genre);
      if (!cached) {
        cached = await lastVisit(key, category, query, genre);
        if (id !== requestRef.current) return;
        if (cached) setState({ key, items: cached.items, hasMore: cached.hasMore, loading: false });
      }
      const goSeries = isGo() && isWholeSeries(category, query, genre);
      if (!force && cached && cached.at && Date.now() - cached.at < (goSeries ? GO_SERIES_FRESH_FOR : FRESH_FOR)) {
        setState({ key, items: cached.items, hasMore: cached.hasMore && cached.pages < MAX_PAGES, loading: false });
        return;
      }
      const hasItems = Boolean(cached?.items.length);
      if (!hasItems) setState((prev) => ({ ...prev, loading: true }));
      else if (!goSeries) setRefreshing(true);
      setError(null);

      // GO, TV Series: the published series first (one search), the full grouping (6+8+N
      // searches) once the phone is idle; it then takes the list's place. A grouping that is
      // already shown is checked again in the same way, and seldom (GO_SERIES_FRESH_FOR).
      if (goSeries) {
        let shown = hasItems;
        if (!hasItems) {
          try {
            const first = await publishedSeriesPage();
            if (id !== requestRef.current) return;
            if (first.length) {
              shown = true;
              setState({ key, items: first, hasMore: false, loading: false });
              setRefreshing(true); // more series are on their way
            }
          } catch {
            /* the grouping below still runs */
          }
        }
        await new Promise<void>((resolve) => whenIdle(resolve, hasItems ? 10_000 : 2500));
        if (id !== requestRef.current) return;
        if (hasItems) setRefreshing(true);
        try {
          const grouped = await collectGroupedSeries();
          if (id !== requestRef.current) return;
          if (grouped.length) {
            writeCatalogSession(key, { at: Date.now(), items: grouped, hasMore: false, nextOffset: 0, pages: 1 });
            setState({ key, items: grouped, hasMore: false, loading: false });
          } else {
            if (!shown && !(await nodeAnswers())) throw new Error('The node did not answer.');
            if (id !== requestRef.current) return;
            setState((prev) => ({ ...prev, loading: false }));
          }
        } catch {
          if (id !== requestRef.current) return;
          if (!shown) setError(LOAD_ERROR);
          setState((prev) => ({ ...prev, loading: false }));
        } finally {
          if (id === requestRef.current) setRefreshing(false);
        }
        return;
      }

      try {
        // Failed, it looks empty, or (Movies) holds only the few videos of movie playlists.
        const hadMore = Boolean(cached?.hasMore || (cached?.pages ?? 0) > 1);
        const wholeMovies = isWholeMovies(category, query, genre);
        const page = await checkedPage({ category, query, genre, limit: PAGE_SIZE, offset: 0 }, (p) => !p.hasMore && (!p.items.length || hadMore || wholeMovies));
        if (id !== requestRef.current) return;
        if (hasItems && (!page.items.length || (hadMore && !page.hasMore && page.items.length < (cached?.page0Keys?.length ?? 0) / 2))) throw new Error('The node did not answer.');
        // Keep pages loaded further down; the new page 0 replaces only the rows the previous page 0
        // gave, so titles gone upstream leave the list. A page that landed meanwhile is kept.
        const current = readCatalogSession(key) ?? cached;
        const kept = current && current.pages > 1 ? current : null;
        const oldPage0 = new Set(kept?.page0Keys ?? []);
        let extra = kept ? kept.items.filter((item) => !oldPage0.has(itemKey(item))) : [];
        let hasMore = kept ? kept.hasMore : page.hasMore;
        if (everyPage && kept) {
          // The pages further down again too, in one search.
          const rest = await searchCatalogPage({ category, query, genre, limit: kept.nextOffset - PAGE_SIZE, offset: PAGE_SIZE });
          if (id !== requestRef.current) return;
          if (rest.items.length) ({ items: extra, hasMore } = rest);
        }
        const items = appendUnique(page.items, extra);
        const entry: CatalogSessionEntry = {
          at: Date.now(),
          items,
          page0Keys: page.items.map(itemKey),
          hasMore,
          nextOffset: kept ? kept.nextOffset : PAGE_SIZE,
          pages: kept ? kept.pages : 1,
        };
        writeCatalogSession(key, entry);
        if (wholeMovies) void keepList(MOVIES_KEY, page.items);
        setState({ key, items, hasMore: entry.hasMore && entry.pages < MAX_PAGES, loading: false });
      } catch {
        if (id !== requestRef.current) return;
        setError(hasItems ? UPDATE_ERROR : LOAD_ERROR);
        setState((prev) => ({ ...prev, loading: false }));
      } finally {
        if (id === requestRef.current) setRefreshing(false);
      }
    },
    [category, enabled, key, query, genre],
  );

  const loadMore = useCallback(async () => {
    const entry = readCatalogSession(key);
    if (!enabled || !entry || !entry.hasMore || entry.pages >= MAX_PAGES || loadingMore) return;
    const id = requestRef.current;
    const more = ++moreRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await checkedPage({ category, query, genre, limit: PAGE_SIZE, offset: entry.nextOffset }, (p) => !p.hasMore && !p.items.length);
      if (id !== requestRef.current) return;
      const latest = readCatalogSession(key) ?? entry;
      if (latest.nextOffset !== entry.nextOffset) return; // another page already landed
      const next: CatalogSessionEntry = {
        at: latest.at,
        items: appendUnique(latest.items, page.items),
        hasMore: page.hasMore,
        nextOffset: latest.nextOffset + PAGE_SIZE,
        pages: latest.pages + 1,
        page0Keys: latest.page0Keys,
      };
      writeCatalogSession(key, next);
      setState({ key, items: next.items, hasMore: next.hasMore && next.pages < MAX_PAGES, loading: false });
    } catch {
      if (id === requestRef.current) setError(MORE_ERROR);
    } finally {
      // Only the flag this request set: a cut-off request never leaves it on.
      if (more === moreRef.current) setLoadingMore(false);
    }
  }, [category, enabled, key, loadingMore, query, genre]);

  useEffect(() => {
    // The first state came from the cache already (above): the check runs a moment later.
    let live = true;
    void Promise.resolve().then(() => {
      if (live) void load(false);
    });
    return () => {
      live = false;
      requestRef.current += 1;
    };
  }, [load]);

  // More of the titles that the node's search leaves out are known: all that is shown is read again.
  const found = useMissingDetails((s) => s.v);
  const madeWith = useRef(found);
  useEffect(() => {
    if (madeWith.current === found) return;
    madeWith.current = found;
    void load(true, true);
  }, [found, load]);

  const reload = useCallback(() => load(true), [load]);

  return {
    items: state.items,
    loading: state.loading,
    /** Checking a list that is already shown (a small hint, not a spinner). */
    refreshing,
    error,
    reload,
    loadMore,
    hasMore: state.hasMore,
    loadingMore,
  };
}
