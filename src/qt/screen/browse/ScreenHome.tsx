// Movies (/?cat=1) and TV Series (/?cat=2) as a poster catalogue: Subscreen's browse (the same
// lists, filters and sorts) in Q-Tube's looks. Unfiltered: rows (Continue watching, Newest, Top
// rated, the biggest genres) above the whole list; filtered or sorted: the whole list of what
// matches only, read on as you scroll.
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Film, Tv } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, EmptyState, IconButton, Spinner } from '../../components/ui';
import { removeFromContinue, useDismissed } from '../../lib/continueDismissed';
import { qk, useHistory } from '../../lib/queries';
import { cameBack, pageScroll, useIsShown } from '../../lib/router';
import { removeHistory } from '../../lib/service';
import { confirmDialog, toast } from '../../lib/store';
import type { HistoryEntry } from '../../lib/types';
import { DEFAULT_BROWSE, type CatalogBrowse, type CatalogKind } from '../../lib/subscreen/utils/catalogBrowse';
import { forgetCatalogSearches } from '../../lib/subscreen/utils/qdn';
import { refetchShown, usePullRefresh } from '../../lib/touchGestures';
import { watchKey } from '../../lib/watched.ts';
import { Categories } from '../../components/Categories';
import { PosterGrid, PosterRow, useFitFilter } from '../shared';
import { CatalogToolbar } from './CatalogToolbar';
import { useWarmPeople } from '../person/personLink';
import { PeopleRow } from './PeopleRow';
import { clearedSeriesHistory, continueHistory, noteClearedEpisodes, ROW_MAX, useContinueRow, useGenreRows, useTextSearchExtras, useTopRated } from './rows';
import { useAfterFirstPaint, useCatalogData, useHiddenFilter } from './useCatalogData';
import { useBrowse } from './useBrowse';
import '../../styles/screen.css';

/**
 * Where the rows were when a row's title opened its full list, and their own browse (for the
 * list's Back). Kept outside the page: on wide screens a title opened from the list replaces it.
 */
const rowsSpot = new Map<CatalogKind, { browse: CatalogBrowse; top: number }>();

/**
 * How far Newest went and where it was scrolled sideways. Back from a title (on wide screens the
 * title page replaces this one) or from a row's full list, Newest is as it was left; a fresh visit
 * (the menu, a link), a filter or a sort starts it at its newest titles again.
 */
const newestSpot = new Map<CatalogKind, { count: number; left: number }>();
const keepNewest = (kind: CatalogKind, spot: Partial<{ count: number; left: number }>) => newestSpot.set(kind, { count: ROW_MAX, left: 0, ...newestSpot.get(kind), ...spot });

export default function ScreenHome({ kind }: { kind: CatalogKind }) {
  const { browse, update, resetFilters } = useBrowse(kind);
  const text = useTextSearchExtras(kind, browse.q);
  const d = useCatalogData(kind, browse, text.titles);
  // A list that could not be read again says so in its own banner (d.error).
  usePullRefresh(() => {
    forgetCatalogSearches();
    return Promise.all([d.retry(), refetchShown('scr', 'history')]);
  });
  const label = kind === 'movies' ? 'movies' : 'series';
  const pageCats = useMemo(() => [d.category], [d.category]);
  const heading = kind === 'movies' ? 'Movies' : 'TV Series';

  // Rows only on the plain list (no filter, the default sort).
  const plain = !d.filtered && browse.sort === DEFAULT_BROWSE.sort;
  const settled = useAfterFirstPaint(true, 3000);
  useWarmPeople();
  const { data: history } = useHistory();
  // These two rows also show titles the list has not loaded: hidden channels stay out of them too.
  const shown = useHiddenFilter();
  const fit = useFitFilter();
  const dismissed = useDismissed();
  const started = useContinueRow(kind, d.pool, history, d.history, dismissed);
  const continueAll = useMemo(() => fit(shown(started)), [fit, shown, started]);
  const continueRow = useMemo(() => continueAll.slice(0, ROW_MAX), [continueAll]);
  const best = useTopRated(kind, d.pool, d.ratingIndex, plain && settled);
  const topRated = useMemo(() => shown(best), [best, shown]);
  const genreRows = useGenreRows(kind, d.pool, d.allTitles, plain && d.genresKnown);

  // A list page is read only while none is on its way, none is being checked and nothing failed:
  // one page at a time, also with a filter on (a filter shows every title that matches). Kept
  // under a title or a video (phones), the page asks the node for nothing until it shows again.
  const onScreen = useIsShown();
  const ready = d.hasMore && !d.loading && !d.loadingMore && !d.refreshing && !d.error && !d.hydrating && !d.ratingsLoading;
  const canLoad = ready && onScreen;
  // Newest goes on as it is scrolled: the next ROW_MAX loaded titles, then the next page of the
  // list, until the node has nothing older. A full list opened from a row keeps it for the rows'
  // return; a filter or a sort of its own starts it again.
  const [newestCount, setNewestCount] = useState(() => {
    // A filtered list opened afresh (a link, a title's genre or year) is not the one a row's title
    // opened: it has no Back to the rows.
    if (!plain && !cameBack()) rowsSpot.delete(kind);
    if (!(plain ? cameBack() : rowsSpot.has(kind))) newestSpot.delete(kind);
    return newestSpot.get(kind)?.count ?? ROW_MAX;
  });
  const restarted = !plain && !rowsSpot.has(kind);
  if (restarted && newestCount !== ROW_MAX) setNewestCount(ROW_MAX);
  useEffect(() => {
    if (restarted) newestSpot.delete(kind);
    else if (plain) keepNewest(kind, { count: newestCount });
  }, [kind, newestCount, plain, restarted]);
  const newest = useMemo(() => d.visible.slice(0, newestCount), [d.visible, newestCount]);
  const newestMore = newestCount < d.visible.length || (d.hasMore && !d.error);
  // One step per drawing of the row, however many scroll events come before it.
  const newestEnd = () => {
    if (!onScreen) return;
    if (newestCount < d.visible.length) setNewestCount(Math.min(newestCount + ROW_MAX, d.visible.length));
    else if (canLoad) d.loadMore();
  };

  // Continue watching's Clear history: the titles on that row leave the watch history (on this
  // device), with their resume points; nothing else does. The row goes once it is empty.
  const qc = useQueryClient();
  const root = useRef<HTMLDivElement>(null);
  const forget = useCallback(
    (gone: { name: string; metadataId: string }[]) => {
      const keys = new Set(gone.map((g) => `${g.name}/${g.metadataId}`));
      qc.setQueriesData<HistoryEntry[]>({ queryKey: qk.history }, (old) => old?.filter((h) => !keys.has(`${h.name}/${h.metadataId}`)));
      void qc.invalidateQueries({ queryKey: qk.history });
    },
    [qc]
  );
  const clearContinue = async () => {
    const gone = continueHistory(kind, continueAll, history);
    if (!gone.length) return;
    const r = await confirmDialog({
      title: kind === 'movies' ? 'Clear your movie history?' : 'Clear your series history?',
      body:
        kind === 'movies'
          ? 'The movies under Continue watching leave your watch history, with their resume points. Other videos stay. This cannot be undone.'
          : 'The series under Continue watching leave your watch history, with the resume points of their episodes. Other videos stay. This cannot be undone.',
      confirmLabel: 'Clear history',
      tone: 'danger',
    });
    if (!r.ok) return;
    try {
      await removeHistory(gone);
    } catch (e) {
      toast.fail('Could not clear the history', e);
      return;
    }
    if (kind === 'series') noteClearedEpisodes(continueAll);
    forget(gone);
    toast.success(kind === 'movies' ? 'Movie history cleared' : 'Series history cleared');
    // The button goes with its row: the next row's title takes the focus.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.scr-row:not([aria-label="Continue watching"]) .shelf-link')?.focus({ preventScroll: true }));
  };
  // An episode cleared while it stood for itself: once its series is listed, the rest of that
  // series' history goes too.
  useEffect(() => {
    if (kind !== 'series') return;
    const gone = clearedSeriesHistory(d.items, history);
    if (gone.length)
      void removeHistory(gone)
        .then(() => forget(gone))
        .catch(() => undefined);
  }, [d.items, forget, history, kind]);

  // A row's title (or its See all) shows the row's full list: the whole list filtered or sorted,
  // from its top, as a new history entry. The list's own Back (Hub and GO have none for it: the
  // path stays '/'), the browser's Back or clearing the filter bring the rows back where they
  // were, also after a title opened from the list.
  const fromRow = plain ? undefined : rowsSpot.get(kind);
  const allHeading = useRef<HTMLHeadingElement>(null);
  const showAll = (patch: Partial<CatalogBrowse>) => {
    rowsSpot.set(kind, { browse, top: pageScroll()?.scrollTop ?? 0 });
    update(patch, { push: true });
    pageScroll()?.scrollTo({ top: 0, behavior: 'instant' });
  };
  const backToRows = () => {
    if (fromRow) update(fromRow.browse, { push: true });
  };
  // Rows back from a full list open at their spot; rows opened afresh (the menu, a link) do not.
  const wasPlain = useRef(plain);
  useLayoutEffect(() => {
    const was = wasPlain.current;
    wasPlain.current = plain;
    if (!plain) return;
    const spot = rowsSpot.get(kind);
    rowsSpot.delete(kind);
    if (spot && !was) pageScroll()?.scrollTo({ top: spot.top, behavior: 'instant' });
  }, [kind, plain]);
  // Newest: the whole list below the rows is already newest first. The page's own scroller is
  // moved (as everywhere else): a smooth scrollIntoView stopped partway down on phones.
  const toAll = () => {
    const h = allHeading.current;
    const sc = pageScroll();
    if (!h || !sc) return;
    const still = document.documentElement.dataset.motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    sc.scrollTo({ top: sc.scrollTop + h.getBoundingClientRect().top - sc.getBoundingClientRect().top, behavior: still ? 'instant' : 'smooth' });
    h.focus({ preventScroll: true });
  };

  // With a filter, a line under the list says more titles are read for matches, for as long as
  // there are more: it stays from page to page (no button, no line that comes and goes between
  // them), and while nothing matches yet it is the only word on it.
  const lookingOn = d.filtered && d.hasMore && !d.error && !d.loading;
  const showLoadMore = d.hasMore && d.items.length > 0 && !ready && !lookingOn && !d.loading;
  // The end of the whole list: all of it is read (with a filter, every title that matches shows).
  const atEnd = !d.hasMore && !d.loading && !d.error && d.visible.length > 0 && !d.drawMore;
  // Nothing loaded matches yet, and the loaded titles are still being checked: that line alone.
  const checkingFirst = !d.loading && d.items.length > 0 && d.visible.length === 0 && d.checking;

  const title = (
    <h1 className="scr-heading">
      {kind === 'movies' ? <Film aria-hidden="true" /> : <Tv aria-hidden="true" />}
      {heading}
    </h1>
  );

  return (
    <div ref={root} className="scr-home" data-kind={kind}>
      <Categories cats={pageCats} />
      {fromRow ? (
        <div className="scr-heading-row">
          <IconButton className="scr-rows-back" label="Back" onClick={backToRows}>
            <ArrowLeft />
          </IconButton>
          {title}
        </div>
      ) : (
        title
      )}
      <CatalogToolbar
        kind={kind}
        category={d.category}
        items={d.pool}
        genreItems={d.genreItems}
        browse={browse}
        resultCount={d.visible.length}
        total={d.total}
        ratingsLoading={d.ratingsLoading}
        checkingLabel={d.checkingLabel}
        hiddenWithoutQuality={d.withoutQuality}
        moreAvailable={d.hasMore}
        genreTotals={d.genreTotals}
        exactCounts={d.exactCounts}
        along={d.along}
        knownYears={d.knownYears}
        hiddenCount={d.hiddenCount}
        onChange={update}
        onClearFilters={resetFilters}
      />

      {browse.q.trim().length >= 2 && <PeopleRow q={browse.q} people={text.people} />}
      {text.loading && (
        <p className="scr-note" role="status">
          <Spinner /> Looking through cast and crew…
        </p>
      )}

      {d.refreshing && !d.loading && (
        <p className="scr-note" role="status">
          <Spinner /> Updating…
        </p>
      )}
      {d.error && (
        <Banner
          tone="warning"
          action={
            <Button size="sm" onClick={() => void d.retry()}>
              Try again
            </Button>
          }
        >
          {d.error}
        </Banner>
      )}

      {plain && d.items.length > 0 && (
        <>
          <PosterRow
            title="Continue watching"
            items={continueRow}
            ratings={d.ratingIndex}
            more={() => showAll({ progress: 'continue' })}
            onRemove={(item) => removeFromContinue([watchKey(item.ref.name, item.ref.identifier)], item.title)}
            removeLabel="Remove from Continue watching"
            action={
              // "Clear" on phones, so "Continue watching" keeps its whole title next to See all.
              <Button size="sm" variant="ghost" onClick={() => void clearContinue()} aria-label="Clear history">
                <span className="hide-sm">Clear history</span>
                <span className="show-sm">Clear</span>
              </Button>
            }
          />
          <PosterRow
            title="Newest"
            items={newest}
            ratings={d.ratingIndex}
            more={toAll}
            onEnd={newestEnd}
            moreComing={newestMore}
            busy={!canLoad}
            startLeft={newestSpot.get(kind)?.left}
            onMove={(left) => keepNewest(kind, { left })}
          />
          <PosterRow title="Top rated" items={topRated} ratings={d.ratingIndex} more={() => showAll({ sort: 'rating-desc' })} />
          {genreRows.map((g) => (
            <PosterRow key={g.id} title={g.name} items={g.items} ratings={d.ratingIndex} more={() => showAll({ genres: [g.id] })} />
          ))}
          <h2 ref={allHeading} tabIndex={-1} className="scr-section-title">
            {kind === 'movies' ? 'All movies' : 'All series'}
          </h2>
        </>
      )}

      {!d.loading && !d.error && d.items.length === 0 && (
        <EmptyState
          icon={kind === 'movies' ? <Film /> : <Tv />}
          title={kind === 'movies' ? 'No movies yet' : 'No series yet'}
          action={
            <Button variant="secondary" onClick={() => void d.retry()}>
              Try again
            </Button>
          }
        >
          Nothing was found on the network. Try again in a moment.
        </EmptyState>
      )}
      {checkingFirst && (
        <p className="scr-note" role="status">
          <Spinner /> {d.checkingLabel}
        </p>
      )}
      {!d.loading && d.items.length > 0 && d.visible.length === 0 && !d.checking && !text.loading && !lookingOn && (
        <div className="scr-empty">
          <p>
            {d.filtered ? (d.hasMore ? 'No loaded titles match these filters yet.' : 'No titles match these filters.') : 'Nothing here yet.'}
            {d.withoutQuality > 0 && ' Titles without quality info are hidden.'}
          </p>
          {d.filtered && (
            <Button variant="secondary" onClick={resetFilters}>
              Clear filters
            </Button>
          )}
        </div>
      )}

      {/* With a filter, a page often brings no match: no placeholder cards that come and go then. */}
      <PosterGrid items={d.cards} ratings={d.ratingIndex} onEnd={d.drawMore ?? d.loadMore} loading={(d.loading && d.visible.length === 0) || (d.loadingMore && !d.filtered)} done={!(d.drawMore ? onScreen : canLoad)} />
      {lookingOn && !checkingFirst && (
        <p className="scr-note scr-list-note" role="status">
          <Spinner /> Looking for more {label} that match…
        </p>
      )}
      {atEnd && <p className="scr-note scr-list-note faint">You have reached the end.</p>}

      {showLoadMore && (
        <div className="scr-more">
          <Button variant="secondary" onClick={d.loadMore} loading={d.loadingMore} disabled={d.loadingMore}>
            {d.loadingMore ? 'Loading…' : `Load more ${label}`}
          </Button>
        </div>
      )}
    </div>
  );
}
