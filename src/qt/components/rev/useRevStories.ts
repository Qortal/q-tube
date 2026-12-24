// What the Rev viewer plays: the Revs person by person (lib/revStories.ts), more of them made ready
// in the background while it goes on.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useKeep } from '../../lib/gone';
import { useHiddenKeys } from '../../lib/hidden';
import { isHiddenName } from '../../lib/hiddenNames.ts';
import { useSession } from '../../lib/queries';
import {
  loadOlderRevs,
  orderRevs,
  revPostedHere,
  REV_WINDOW,
  searchPastRevs,
  useRecentRevs,
  useRevs,
  type Rev,
} from '../../lib/rev';
import {
  isRevReady,
  onRevReady,
  revReadyState,
  revReadyVersion,
  wantFeedRevs,
} from '../../lib/revReady';
import { gridRows } from '../../lib/revGrid.ts';
import {
  growStories,
  peopleAfter,
  placeOf,
  readyOrder,
  shownStories,
  type Story,
  type StoryPlace,
} from '../../lib/revStories.ts';
import { pickRevs } from '../../lib/revWindow';

/** The next people whose Revs are made ready, so a swipe always has someone to go on to. */
const PEOPLE = 3;
/** Revs made ready past the one on screen: the next ones of the person, and one of each of those. */
const AHEAD = 2 * PEOPLE;
/** Slow Revs that go on beside the others before they hold their place (as on Home). */
const LOOKAHEAD = 8;
/** Places in the grid's window at first, and added each time its end comes near. */
const GRID_PAGE = 24;

const NONE: readonly Story<Rev>[] = [];
const oldestFirst = (revs: Rev[]) => orderRevs(revs, 'oldest');

const isReady = (r: Rev) =>
  revPostedHere(r.identifier) || isRevReady(r.identifier);

/** The day a Rev was posted here, as text that sorts by date. */
const dayOf = (r: Rev) => {
  const d = new Date(r.created);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** The stories it opens with. */
function firstStories(list: Rev[], feed: boolean, days: boolean) {
  if (feed)
    return growStories(NONE, [{ key: 'week', revs: list }], oldestFirst);
  if (!days)
    return growStories(
      NONE,
      [{ key: 'one', revs: list }],
      (revs) => revs,
      Infinity
    );
  const byDay = new Map<string, Rev[]>();
  for (const r of list) {
    const day = dayOf(r);
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const all = [...byDay].sort(([a], [b]) => (a < b ? -1 : 1));
  return growStories(
    NONE,
    all.map(([key, revs]) => ({ key, revs })),
    oldestFirst,
    Infinity
  );
}

export interface RevStories {
  /** The stories as they show now. */
  stories: Story<Rev>[];
  /** Where the Rev on screen is in them. */
  at: StoryPlace | null;
  /** More may still come after the last one. */
  more: boolean;
  /** The Revs could not be listed at all. */
  failed: boolean;
  /** There are Revs, all of channels hidden since (or before). */
  hiddenAll: boolean;
  /** The grid of all Revs: everyone's, also when only one person's play. */
  rows: Story<Rev>[];
  /** More of them are being made ready for it. */
  rowsLoading: boolean;
  /** Has more of them made ready (not there: no more to come). */
  moreRows?: () => void;
  /** Everyone's Revs play from now on, after those it was opened with. */
  joinAll: () => void;
}

export function useRevStories(
  start: { list: Rev[]; feed: boolean; days: boolean },
  current: string | null,
  /** The grid of all Revs is open. */
  grid: boolean,
  /** Watched before: someone's Revs start at the first one that was not. */
  watched: (identifier: string) => boolean
): RevStories {
  const [joined, setJoined] = useState(false);
  const feed = start.feed || joined;
  const joinAll = useCallback(() => setJoined(true), []);
  const { revs: week, loaded, error } = useRecentRevs();
  const hidden = useHiddenKeys();
  const keep = useKeep();
  const cut = useRevs((s) => s.cut);
  // Any Rev turning ready, slow or failed changes what shows.
  const readied = useSyncExternalStore(onRevReady, revReadyVersion);
  const [stories, setStories] = useState(() =>
    firstStories(start.list, feed, start.days)
  );
  const [olderDone, setOlderDone] = useState(false);
  // Pages of Revs from before the week (`next`: where the next one starts; null: none older).
  const [past, setPast] = useState<{ pages: Rev[][]; next?: number | null }>({
    pages: [],
  });
  const reading = useRef(false);
  const grown = useMemo(
    () =>
      feed
        ? growStories(
            stories,
            [
              { key: 'week', revs: week },
              ...past.pages.map((revs, i) => ({ key: `past${i}`, revs })),
            ],
            oldestFirst
          )
        : stories,
    [feed, stories, week, past.pages]
  );
  if (grown !== stories) setStories(grown);

  // The ones it was opened with show whether or not they are ready (the one on screen waits for
  // the node itself); the others join once they are. Not those of hidden channels, nor deleted ones.
  const given = useMemo(
    () => new Set(start.list.map((r) => r.identifier)),
    [start.list]
  );
  const session = useSession();
  // The grid lists everyone, not only who plays.
  const wide = grid && !start.days;
  const { view, ahead, rows, left } = useMemo(() => {
    void readied;
    const ok = (r: Rev) =>
      !isHiddenName(hidden, r.name) && keep(r.name, r.identifier);
    const shows = (r: Rev) => (given.has(r.identifier) || isReady(r)) && ok(r);
    const view = shownStories(grown, shows, current);
    if (!wide) {
      const here = placeOf(grown, current);
      const state = (r: Rev) =>
        isReady(r) ? 'ready' : revReadyState(r.identifier);
      return {
        view,
        rows: view,
        ahead: readyOrder(
          grown,
          here,
          watched,
          (r) => ok(r) && state(r) !== 'failed',
          PEOPLE
        ).filter(ok),
        // Those the node is slow to fetch may take minutes: not counted on.
        left: peopleAfter(
          grown,
          here,
          (r) => ok(r) && state(r) !== 'failed' && state(r) !== 'slow'
        ),
      };
    }
    const own = new Set(session?.names.map((n) => n.toLowerCase()));
    const everyone = gridRows(
      growStories(grown, [{ key: 'week', revs: week }], oldestFirst),
      own,
      oldestFirst
    );
    return {
      view,
      rows: shownStories(everyone, shows, current),
      ahead: everyone.flatMap((s) => s.revs).filter(ok),
      left: Infinity,
    };
  }, [
    grown,
    given,
    hidden,
    keep,
    current,
    watched,
    readied,
    wide,
    week,
    session,
  ]);

  // Made ready the soonest needed first, from the one on screen on, or for the grid from its top.
  // The row and the page wait until the viewer closes.
  const [places, setPlaces] = useState(GRID_PAGE);
  const win = pickRevs(ahead, {
    stateOf: revReadyState,
    isShown: isReady,
    need: wide ? places : AHEAD + 1,
    lookahead: LOOKAHEAD,
  });
  const wantedIds = win.wanted.map((r) => r.identifier).join();
  useEffect(() => {
    const ids = new Set(wantedIds.split(','));
    wantFeedRevs(ahead.filter((r) => ids.has(r.identifier)));
  }, [wantedIds, ahead]);
  useEffect(() => () => wantFeedRevs(null), []);

  // Nothing left to make ready of the Revs known so far.
  const spent = win.pending === 0 && win.rest === 0;
  // Few people left to go on to: the rest of the week's Revs when one search did not list them all,
  // then the ones before it, a page at a time.
  const few = feed && loaded && left <= PEOPLE;
  const older = feed && cut && !olderDone;
  const readOlder = few && older;
  useEffect(() => {
    if (!readOlder) return;
    void loadOlderRevs().then(
      (more) => {
        if (!more) setOlderDone(true);
      },
      () => setOlderDone(true)
    );
  }, [readOlder]);
  const failed = feed && loaded && !week.length && Boolean(error);
  const readPast = few && !older && !failed && past.next !== null;
  useEffect(() => {
    if (!readPast || reading.current) return;
    reading.current = true;
    void searchPastRevs(past.next ?? Date.now() - REV_WINDOW).then(
      (page) => {
        reading.current = false;
        setPast((p) => ({ pages: [...p.pages, page.revs], next: page.next }));
      },
      // The node did not answer: it ends with what it has.
      () => {
        reading.current = false;
        setPast((p) => ({ ...p, next: null }));
      }
    );
  }, [readPast, past.next]);

  return {
    stories: view,
    at: placeOf(view, current),
    more: feed && !failed && (!loaded || !spent || older || past.next !== null),
    failed,
    hiddenAll: !view.length && grown.length > 0,
    rows,
    rowsLoading: wide && (!loaded || win.wanted.length > 0),
    moreRows:
      wide && win.pending === 0 && win.rest > 0
        ? () => setPlaces((n) => n + GRID_PAGE)
        : undefined,
    joinAll,
  };
}
