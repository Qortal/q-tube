// What a title page shows after the title itself: the movie's collections ("Also in …"), "More like
// this" (Subscreen's scoring) and, at the very end, an endless grid of the same category.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { memo, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Button } from '../../components/ui';
import { isGo } from '../../lib/core';
import { genreTags, inGenre } from '../../lib/genres';
import { useKeep } from '../../lib/gone';
import { navigate } from '../../lib/router';
import { useRatingIndex } from '../../lib/screenQueries';
import { CATEGORY_SERIES, screenTitlePath, titleKey, type CatalogItem, type CreditEntry } from '../../lib/subscreen';
import { publisherNames, samePublisher } from '../../lib/subscreen/utils/publishers';
import { keepFeatureTitles, loadFilmography, loadMovieCollections, searchCatalog, searchCatalogPage } from '../../lib/subscreen/utils/qdn';
import { sameDocument } from '../../lib/subscreen/utils/titleOwnership';
import { PosterGrid, PosterRow } from '../shared';
import '../../styles/screen-title.css';
import { useHiddenNames } from '../../lib/hidden';

const MAX_RELATED = 16;
const EMPTY_CREDITS: CreditEntry[] = [];
const PEOPLE_TIMEOUT_MS = 8000;
/** The endless grid stops here. */
const GRID_CAP = 200;
const GRID_PAGE = 40;

const nameKey = (title?: string) => (title || '').trim().toLowerCase().replace(/\s+/g, ' ');
const refKey = (item: CatalogItem) => `${item.ref.service}:${item.ref.name.toLowerCase()}:${item.ref.identifier}`;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms);
    promise.then(resolve, () => resolve(fallback)).finally(() => window.clearTimeout(timer));
  });
}

/** True once the element comes within `margin` of the page's scrolled view (which is .page-scroll). */
function useNear<T extends Element>(margin = '600px'): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { root: el.closest('.page-scroll'), rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [near, margin]);
  return [ref, near];
}

/** Titles from channels hidden in Settings are left out, and those their publishers deleted. */
function useNotHidden(): (items: CatalogItem[]) => CatalogItem[] {
  const hidden = useHiddenNames();
  const keep = useKeep();
  return useMemo(() => {
    const names = new Set(hidden.map((n) => n.toLowerCase()));
    return (items: CatalogItem[]) => items.filter((i) => keep(i.ref.name, i.ref.identifier) && !(names.size && publisherNames(i).some((n) => names.has(n.toLowerCase()))));
  }, [hidden, keep]);
}

/**
 * "More like this", scored as Subscreen does: the same director or top actor +3, the same genres
 * +2 (half of them +1), the same category +0.5, the same publisher +1; at most 16. Read only once
 * `enabled`.
 */
function useRelatedTitles(item: CatalogItem | null, credits: CreditEntry[], enabled: boolean) {
  const people = useMemo(
    () =>
      credits
        .filter((c) => c.role === 'director')
        .concat(credits.filter((c) => c.role === 'actor'))
        .slice(0, 2),
    [credits],
  );
  const peopleKey = people.map((c) => `${c.role}:${c.displayName}`).join('|');
  return useQuery({
    queryKey: ['scr', 'related', item ? titleKey(item.ref) : '', peopleKey],
    enabled: enabled && Boolean(item),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const current = item!;
      const owners = publisherNames(current);
      const go = isGo();
      const genres = genreTags(current).map((g) => g.id);
      const [byGenre, sameCategory, ...byPeople] = await Promise.all([
        Promise.all(genres.map((genre) => searchCatalog({ category: current.category, genre, limit: 24 }).catch(() => [] as CatalogItem[]))),
        searchCatalog({ category: current.category, limit: 40 }).catch(() => [] as CatalogItem[]),
        ...people.map((c) =>
          withTimeout(loadFilmography({ ref: c.personRef, displayName: c.displayName }, { maxTitles: go ? 12 : 60, scanAll: !go }), PEOPLE_TIMEOUT_MS, [] as CatalogItem[]),
        ),
      ]);
      const title = nameKey(current.title);
      const scored = new Map<string, { item: CatalogItem; score: number }>();
      const bump = (row: CatalogItem, score: number) => {
        if (sameDocument(row.ref, current.ref) || nameKey(row.title) === title) return;
        // Copies of one film share a title: one card.
        const key = nameKey(row.title) || refKey(row);
        const entry = scored.get(key);
        if (entry) entry.score += score;
        else scored.set(key, { item: row, score });
      };
      for (const list of byPeople) for (const row of list) bump(row, 3);
      const sameGenre = new Map(byGenre.flat().map((row) => [refKey(row), row]));
      for (const row of sameGenre.values()) bump(row, (2 * genres.filter((id) => inGenre(row, id)).length) / genres.length);
      for (const row of sameCategory) bump(row, 0.5);
      for (const entry of scored.values()) {
        if (publisherNames(entry.item).some((n) => owners.some((own) => samePublisher(own, n)))) entry.score += 1;
      }
      const ranked = [...scored.values()].sort((a, b) => b.score - a.score || (b.item.created || 0) - (a.item.created || 0)).map((e) => e.item);
      return keepFeatureTitles(ranked).slice(0, MAX_RELATED);
    },
  });
}

/** The movie's collections, each as a row ("Also in “Star Trek”"). */
export const CollectionRows = memo(function CollectionRows({ item, onItems }: { item: CatalogItem; onItems?: (items: CatalogItem[]) => void }): JSX.Element | null {
  const notHidden = useNotHidden();
  const ratings = useRatingIndex();
  const { data } = useQuery({ queryKey: ['scr', 'collections', titleKey(item.ref)], queryFn: () => loadMovieCollections(item), staleTime: 2 * 60_000 });
  useEffect(() => {
    if (data) onItems?.(data.flatMap((c) => c.items));
  }, [data, onItems]);
  if (!data?.length) return null;
  return (
    <>
      {data.map((c) => (
        <PosterRow key={titleKey(c.ref)} title={c.title ? `Also in “${c.title}”` : 'Also in this collection'} items={notHidden(c.items)} ratings={ratings.data} more={() => navigate(screenTitlePath(c.ref))} />
      ))}
    </>
  );
});

/**
 * In place of "More series like this" on a phone that has not put the series together yet: that
 * takes hundreds of reads, so it waits for a tap.
 */
export function MoreSeriesOnTap({ onShow }: { onShow(): void }): JSX.Element {
  return (
    <section className="scr-section" aria-label="More series like this">
      <h2 className="scr-section-title">More series like this</h2>
      <div>
        <Button size="sm" onClick={onShow}>
          Show more series
        </Button>
      </div>
    </section>
  );
}

/** "More like this", read once its row comes near the screen; `onItems` gets what it shows. */
export const MoreLikeThis = memo(function MoreLikeThis({ item, credits, creditsReady, onItems }: { item: CatalogItem; credits: CreditEntry[] | undefined; creditsReady: boolean; onItems?: (items: CatalogItem[]) => void }): JSX.Element {
  const [box, near] = useNear<HTMLDivElement>('600px');
  const notHidden = useNotHidden();
  const ratings = useRatingIndex(near);
  // Once the cast is known: its director and top actor count most.
  const q = useRelatedTitles(item, credits ?? EMPTY_CREDITS, near && creditsReady);
  const shown = useMemo(() => notHidden(q.data ?? []), [q.data, notHidden]);
  useEffect(() => {
    if (q.data) onItems?.(q.data);
  }, [q.data, onItems]);
  return (
    <div ref={box} className="scr-related">
      {(!near || !creditsReady || q.isLoading || shown.length > 0) && (
        <PosterRow title={item.category === CATEGORY_SERIES ? 'More series like this' : 'More like this'} items={shown} ratings={ratings.data} loading={!near || !creditsReady || q.isLoading} />
      )}
    </div>
  );
});

/**
 * The rest of the category, newest first, in pages as you scroll (at most 200), without the titles
 * the page already shows.
 */
export const MoreInCategory = memo(function MoreInCategory({ item, exclude }: { item: CatalogItem; exclude: CatalogItem[] }): JSX.Element | null {
  const [box, near] = useNear<HTMLDivElement>('800px');
  const notHidden = useNotHidden();
  const ratings = useRatingIndex(near);
  const q = useInfiniteQuery({
    queryKey: ['scr', 'moreInCategory', item.category],
    queryFn: ({ pageParam }) => searchCatalogPage({ category: item.category, limit: GRID_PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.hasMore && all.reduce((n, p) => n + p.items.length, 0) < GRID_CAP ? all.length * GRID_PAGE : undefined),
    enabled: near,
    staleTime: 5 * 60_000,
  });
  const items = useMemo(() => {
    const seen = new Set<string>([refKey(item), ...exclude.map(refKey)]);
    const titles = new Set<string>([nameKey(item.title), ...exclude.map((x) => nameKey(x.title))].filter(Boolean));
    const out: CatalogItem[] = [];
    for (const row of q.data?.pages.flatMap((p) => p.items) ?? []) {
      const k = refKey(row);
      const t = nameKey(row.title);
      if (seen.has(k) || (t && titles.has(t)) || row.removed) continue;
      seen.add(k);
      if (t) titles.add(t);
      out.push(row);
      if (out.length >= GRID_CAP) break;
    }
    return notHidden(out);
  }, [q.data, item, exclude, notHidden]);
  const done = !q.hasNextPage || items.length >= GRID_CAP;
  return (
    <section ref={box} className="scr-section scr-more" aria-label={item.category === CATEGORY_SERIES ? 'More series' : 'More movies'}>
      {(near && (q.isLoading || items.length > 0)) || !near ? (
        <h2 className="scr-section-title">{item.category === CATEGORY_SERIES ? 'More series' : 'More movies'}</h2>
      ) : null}
      {near && <PosterGrid items={items} ratings={ratings.data} loading={q.isLoading || q.isFetchingNextPage} done={done} onEnd={() => !q.isFetching && q.hasNextPage && void q.fetchNextPage()} />}
    </section>
  );
});
