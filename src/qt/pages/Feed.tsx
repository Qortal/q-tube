import clsx from 'clsx';
import { ChevronLeft, ChevronRight, ChevronUp, Compass, Eye, EyeOff, Heart, LayoutGrid, Search, Tv, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { NoVideosIn } from '../components/NoVideosIn';
import { ShelfLink } from '../components/ShelfLink';
import { VideoCard, VideoGridSkeleton, type CardInput } from '../components/VideoCard';
import { Avatar, Banner, Button, EmptyState, IconButton, Spinner } from '../components/ui';
import { useSubsRow } from '../lib/subsRow';
import { num } from '../lib/format';
import { useKeep } from '../lib/gone';
import { useEngagementKeys, useFeed, useFeedNames, useRecoContext, useSession } from '../lib/queries';
import { rankForYou, setPool, videoKey } from '../lib/recommend';
import { channelPath, Link, navigate } from '../lib/router';
import { useSync } from '../lib/sync';
import { useFirstInView, useRowSpot } from '../lib/rowSpot';
import { errorText } from '../lib/store';
import { scrollMotion } from '../lib/motion';
import { refetchShown, usePullRefresh } from '../lib/touchGestures';
import type { FeedQuery, VideoCard as Card } from '../lib/types';
import { HIDDEN_CHANNELS_PATH, useHiddenNames } from '../lib/hidden';

// ---------------------------------------------------------------- Subscriptions page: your channels

/** Channels in the sideways strip before a "+N more" chip; "All" shows up to ALL_MAX in rows. */
const STRIP_MAX = 40;
const ALL_MAX = 500;

/**
 * The channels on the Subscriptions page, the one that published last first (lib/subsRow.ts). The
 * filter comes first, so on a phone it is never at the far end of a long sideways strip; "All N"
 * (or the "+N more" chip) shows every channel in rows instead, in the same order.
 */
export function SubsChannels({ names }: { names: string[] }) {
  const input = useRef<HTMLInputElement>(null);
  const { order, filter, setFilter, all, setAll, strip, remember } = useSubsRow(names);
  const f = filter.trim().toLowerCase();
  const shown = useMemo(() => (order && f ? order.filter((n) => n.toLowerCase().includes(f)) : order), [order, f]);
  const tools = names.length > 12;
  const limit = all ? ALL_MAX : STRIP_MAX;
  const more = (shown?.length ?? 0) - limit;
  return (
    <>
      {tools && (
        <div className="toolbar followed-tools">
          <div className="input-wrap followed-filter">
            <Search />
            <input ref={input} className="input" type="search" enterKeyHint="search" autoComplete="off" placeholder={`Filter ${num(names.length)} channels…`} aria-label="Filter your channels" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <Button variant="ghost" size="sm" icon={all ? <ChevronUp /> : <LayoutGrid />} aria-expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? 'Fewer' : `All ${num(names.length)}`}
          </Button>
        </div>
      )}
      {!shown ? (
        // As many places as there will be channels (and "+N more"), so the strip is as wide and as tall.
        <div className={clsx('followed-strip', all && 'all')} aria-busy="true">
          {Array.from({ length: Math.min(names.length, limit) + (names.length > limit ? 1 : 0) }, (_, i) => (
            <span key={i} className="followed-chip followed-ghost" aria-hidden="true">
              <span className="skeleton followed-ghost-face" style={{ borderRadius: '50%' }} />
              <span className="truncate">
                <span className="skeleton followed-ghost-name" />
              </span>
            </span>
          ))}
        </div>
      ) : !shown.length ? (
        <p className="faint followed-none">No channel matches “{filter.trim()}”.</p>
      ) : (
        <div ref={strip} className={clsx('followed-strip', all && 'all')} onScroll={remember}>
          {shown.slice(0, limit).map((n) => (
            <Link key={n} to={channelPath(n)} className="followed-chip" data-tip={n} aria-label={n}>
              <Avatar name={n} size={48} ring="play" />
              <span className="truncate">{n}</span>
            </Link>
          ))}
          {more > 0 && (
            <button
              type="button"
              className="followed-chip followed-more"
              onClick={(e) => {
                if (all) {
                  input.current?.focus();
                  return;
                }
                // In All mode this chip usually goes away: focus moves to the first channel it was
                // hiding, so a keyboard or screen-reader user carries on from there, not from the top.
                // A tap or click (detail > 0) keeps the page where it is.
                flushSync(() => setAll(true));
                strip.current?.querySelectorAll<HTMLElement>('.followed-chip')[STRIP_MAX]?.focus({ preventScroll: e.detail > 0 });
              }}
            >
              <span className="followed-more-icon">+{num(more)}</span>
              <span className="truncate">{all ? 'Filter' : 'more'}</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Why there are no videos from your subscriptions: none yet (what to do, `action` to go on), or
 * every channel you subscribe to is hidden (`hidden` of them).
 */
export function SubsEmpty({ hidden, action }: { hidden: number; action?: ReactNode }) {
  const session = useSession();
  const sync = useSync((x) => x.phase);
  if (hidden)
    return (
      <EmptyState
        icon={<EyeOff />}
        title={hidden === 1 ? 'The channel you subscribe to is hidden' : 'Every channel you subscribe to is hidden'}
        action={
          <Button icon={<Eye />} onClick={() => navigate(HIDDEN_CHANNELS_PATH)}>
            Hidden channels
          </Button>
        }
      >
        {hidden === 1 ? 'Its videos show nowhere while it is hidden. Show it again from its page or Settings.' : 'Their videos show nowhere while they are hidden. Show them again from their pages or Settings.'}
      </EmptyState>
    );
  return (
    <EmptyState
      icon={<Heart />}
      title="No subscriptions yet"
      action={
        action ?? (
          <Button icon={<Compass />} onClick={() => navigate('/')}>
            Explore Q-Tube
          </Button>
        )
      }
    >
      {sync === 'pulling' || sync === 'waiting' ? 'Looking for subscriptions saved from your other devices…' : 'Open a channel and press Subscribe — their new videos collect here.'}
      {!session && ' Sign in to keep subscriptions on all your devices.'}
    </EmptyState>
  );
}

/**
 * The newest videos of the channels you subscribe to, newest first. The Subscriptions page, Home's
 * Subs tab, its From your subscriptions row and For you ask for the same (`{ names, categories }`),
 * so whichever opens first fills the others.
 */
export function SubsGrid({ names, cats, alone }: { names: string[]; cats: readonly number[]; alone?: boolean }) {
  return (
    <FeedGrid
      key={`f-${cats.join('-')}-${names.length}`}
      q={{ names, categories: cats }}
      emptyTitle="Nothing new from your subscriptions"
      empty={cats.length > 0 && <NoVideosIn cats={cats} subs alone={alone} />}
    />
  );
}

/**
 * Home's Subs tab (and its page): your subscriptions' newest videos, or why there are none.
 * `action`: what the empty state offers when you have no subscriptions yet. `alone`: the page has
 * no categories to pick from.
 */
export function SubsFeed({ cats, action, alone }: { cats: readonly number[]; action?: ReactNode; alone?: boolean }) {
  // Asked for once every channel is known: the ones your node follows come in after the
  // subscriptions on this device, and would otherwise start a second search and blank the list.
  const { names, hidden, loading } = useFeedNames();
  if (loading) return <VideoGridSkeleton />;
  if (!names.length) return <SubsEmpty hidden={hidden} action={action} />;
  return <SubsGrid names={names} cats={cats} alone={alone} />;
}

export function Sentinel({ onVisible, active }: { onVisible: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    // The page scrolls inside .page-scroll, which clips: with the default root the margin did
    // nothing and the next page only loaded once this was on screen.
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && onVisible(), { root: el.closest('.page-scroll'), rootMargin: '900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible, active]);
  return <div ref={ref} style={{ height: 1 }} />;
}

/**
 * Under a grid: reads the next videos as the end comes near, and says what is going on. When they do
 * not come, the ones above stay and only the next ones are asked for again.
 */
function GridEnd({ feed, waiting = false }: { feed: ReturnType<typeof useFeed>; waiting?: boolean }) {
  const next = () => void feed.fetchNextPage();
  const failed = feed.isFetchNextPageError;
  return (
    <>
      <Sentinel active={Boolean(feed.hasNextPage) && !feed.isFetchingNextPage && !waiting && !failed} onVisible={next} />
      <div className="row mt-24" style={{ justifyContent: 'center', minHeight: 40 }}>
        {feed.isFetchingNextPage || waiting ? (
          <span className="row faint">
            <Spinner /> Loading more…
          </span>
        ) : failed ? (
          <Banner tone="danger" action={<Button size="sm" onClick={next}>Try again</Button>}>
            Could not load more videos. {errorText(feed.error)}
          </Banner>
        ) : !feed.hasNextPage ? (
          <span className="faint">You have reached the end.</span>
        ) : null}
      </div>
    </>
  );
}

/** An endless grid of videos for a search / channel / category. */
export function FeedGrid({ q, showChannel = true, emptyTitle, emptyText, empty, exclude, enabled = true }: { q: Omit<FeedQuery, 'before'>; showChannel?: boolean; emptyTitle: string; emptyText?: ReactNode; empty?: ReactNode; exclude?: string; enabled?: boolean }) {
  const feed = useFeed(q, enabled);
  usePullRefresh(() => refetchShown('feed'), enabled);
  const items = exclude ? feed.items.filter((v) => v.identifier !== exclude) : feed.items;
  if (feed.isLoading || !enabled) return <VideoGridSkeleton />;
  if (feed.isError && !items.length)
    return (
      <Banner tone="danger" action={<Button size="sm" onClick={() => void feed.refetch()}>Try again</Button>}>
        {errorText(feed.error)}
      </Banner>
    );
  if (!items.length)
    return feed.hasNextPage ? (
      // None among the newest of these: it looks further back.
      <>
        <Sentinel active={!feed.isFetchingNextPage} onVisible={() => void feed.fetchNextPage()} />
        <VideoGridSkeleton />
      </>
    ) : (
      empty || (
        <EmptyState icon={<Tv />} title={emptyTitle}>
          {emptyText}
        </EmptyState>
      )
    );
  return (
    <>
      <div className="video-grid">
        {items.map((v, i) => (
          <VideoCard key={`${v.name}/${v.identifier}`} v={v} showChannel={showChannel} delay={i % 24} />
        ))}
      </div>
      <GridEnd feed={feed} />
    </>
  );
}

/** A For you order, kept when you leave Home so the grid is the same when you come back. */
interface ForYouOrder {
  /** The account and category it is for. */
  key: string;
  poolKey: string;
  order: string[];
  /** The cards in `order`: one that drops off the end of a reloaded feed keeps its place. */
  cards: Map<string, Card>;
  /** The clock the order was made with: pages added later are ordered with the same one. */
  now: number;
  /** The pull to refresh it was made by, if any. */
  redo: Redo | null;
}

/** A pull to refresh: what For You had before it. Videos not in it go to the top. */
interface Redo {
  was: Set<string>;
}

/** Coming back within this time after leaving For you shows the same order; after it, a new one. */
const KEEP_ORDER_MS = 10 * 60_000;
const keptOrders = new Map<string, { order: ForYouOrder; left: number }>();

/**
 * The newest videos ordered for you (lib/recommend.ts). Each page is ordered when it arrives and
 * added below the ones already shown, so the list never jumps while you scroll. The order is kept
 * when you open a video and come back: new videos are added below, and a new order is made only
 * when Q-Tube is reloaded or you were away for KEEP_ORDER_MS. `alone`: as in SubsFeed.
 */
export function ForYouGrid({ categories, exclude, alone }: { categories: readonly number[]; exclude?: Set<string>; alone?: boolean }) {
  const every = categories.length === 0;
  const feed = useFeed({ categories, limit: 60 });
  const session = useSession();
  const hidden = useHiddenNames();
  const keep = useKeep();
  const keepKey = `${session?.address ?? ''}|${categories.join('-') || 'all'}`;
  const { names, loading: namesLoading } = useFeedNames();
  // The same request as the "From your subscriptions" shelf, the Subs tab and the Subscriptions
  // page, so it costs nothing more; asked once every channel is known. For you takes the newest 16
  // of its first page only, so paging the Subs list does not change what For you is made from.
  const subs = useFeed({ names, categories: [] }, !namesLoading && names.length > 0 && every);
  const subsNewest = useMemo(() => {
    const first = new Set((subs.data?.pages[0]?.items ?? []).map(videoKey));
    return subs.items.filter((v) => first.has(videoKey(v))).slice(0, 16);
  }, [subs.data, subs.items]);
  const { ready, ctx } = useRecoContext();
  const pool = useMemo(() => {
    const seen = new Set<string>();
    const out: Card[] = [];
    for (const v of [...feed.items, ...(every ? subsNewest : [])]) {
      const k = videoKey(v);
      if (seen.has(k) || exclude?.has(k)) continue;
      seen.add(k);
      out.push(v);
    }
    return out;
  }, [feed.items, subsNewest, every, exclude]);
  const keysReady = useEngagementKeys(pool);
  const waiting = feed.isLoading || (names.length > 0 && every && (namesLoading || subs.isLoading)) || !ready || !keysReady;
  // Ordered once per new page (React's "adjust state while rendering" pattern): what is already
  // on screen keeps its place, new videos are ordered and added below.
  const poolKey = useMemo(() => pool.map(videoKey).join('\n'), [pool]);
  const [ranked, setRanked] = useState<ForYouOrder | null>(() => {
    const kept = keptOrders.get(keepKey);
    return kept && Date.now() - kept.left < KEEP_ORDER_MS ? kept.order : null;
  });
  const prev = ranked?.key === keepKey ? ranked : null;
  const [redo, setRedo] = useState<Redo | null>(null);
  usePullRefresh(async () => {
    const was = new Set([...pool.map(videoKey), ...(prev?.order ?? [])]);
    await refetchShown('feed');
    setRedo({ was });
  });
  const byKey = useMemo(() => new Map(pool.map((v) => [videoKey(v), v])), [pool]);
  // A card no longer in the pool keeps its place when it only dropped off the end of a reloaded
  // feed (older than all of it); one that left for another reason (a hidden channel, deleted, now
  // on the Trending row) goes.
  const oldest = feed.items.length ? Math.min(...feed.items.map((v) => v.created || Infinity)) : 0;
  const cardOf = (k: string): Card | undefined => {
    const v = byKey.get(k);
    if (v) return v;
    const c = prev?.cards.get(k);
    return c?.created && c.created < oldest && !exclude?.has(k) && !hidden.some((h) => h.toLowerCase() === c.name.toLowerCase()) && keep(c.name, c.metadataId) ? c : undefined;
  };
  // After a pull to refresh the whole list is ordered again, what is new first (newest on top).
  const again = redo !== null && prev !== null && prev.redo !== redo;
  if (!waiting && (again || prev?.poolKey !== poolKey)) {
    const kept = again ? pool.map(videoKey).filter((k) => !redo.was.has(k)) : (prev?.order ?? []).filter((k) => cardOf(k));
    const keptSet = new Set(kept);
    const rest = pool.filter((v) => !keptSet.has(videoKey(v)));
    const before = kept.slice(-3).map((k) => cardOf(k)!.name);
    const now = again ? ctx.now : (prev?.now ?? ctx.now);
    const order = [...kept, ...rankForYou(rest, { ...ctx, now }, before).map(videoKey)];
    setRanked({ key: keepKey, poolKey, order, cards: new Map(order.map((k) => [k, cardOf(k)!])), now, redo: redo ?? prev?.redo ?? null });
  }
  useEffect(() => {
    if (!ranked) return;
    // Saved when made and again when you leave: the time away counts from then.
    const save = () => void keptOrders.set(ranked.key, { order: ranked, left: Date.now() });
    save();
    return save;
  }, [ranked]);
  useEffect(() => {
    if (!waiting) setPool(pool);
  }, [pool, waiting]);
  const items = (prev?.order ?? []).map(cardOf).filter((v): v is Card => Boolean(v));
  // The cards can be your subscriptions' alone: without the newest videos that is not the whole list.
  if (feed.isError && (!feed.data || !items.length))
    return (
      <Banner tone="danger" action={<Button size="sm" onClick={() => void feed.refetch()}>Try again</Button>}>
        {errorText(feed.error)}
      </Banner>
    );
  if (waiting && !items.length) return <VideoGridSkeleton />;
  if (!items.length)
    return feed.hasNextPage ? (
      <>
        <Sentinel active={!feed.isFetchingNextPage} onVisible={() => void feed.fetchNextPage()} />
        <VideoGridSkeleton />
      </>
    ) : (
      <NoVideosIn cats={categories} alone={alone} />
    );
  return (
    <>
      <div className="video-grid">
        {items.map((v, i) => (
          <VideoCard key={videoKey(v)} v={v} delay={i % 24} />
        ))}
      </div>
      <GridEnd feed={feed} waiting={waiting} />
    </>
  );
}

/**
 * A titled row of cards that scrolls sideways, with arrow buttons. `to`: the title opens the row's
 * own page. `onRemove`: each card has an X (`removeLabel`) at its top left. `end`: a last card of
 * its own kind; the row then shows also without videos.
 */
export function Shelf({ title, icon, action, items, progress, onRemove, removeLabel = 'Remove', continued, loading, to, check, end }: {
  title: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  to?: string;
  items: (CardInput & { progress?: number })[];
  progress?: boolean;
  onRemove?: (v: CardInput) => void;
  removeLabel?: string;
  /** Continue watching: a card's actions (long press, right-click) offer its X too (VideoActions). */
  continued?: boolean;
  loading?: boolean;
  /** A list made on this device: its cards ask whether their videos were deleted (VideoCard). */
  check?: boolean;
  end?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const measure = () => {
    const el = track.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  // Back on Home: the row opens where it was scrolled sideways.
  const spot = useRowSpot(to, track, loading ? 0 : items.length);
  const more = Boolean(end);
  useEffect(measure, [items.length, loading, more]);
  useFirstInView(track, items[0] ? `${items[0].name}/${items[0].identifier}` : '', edges.start);
  const scroll = (dir: number) => {
    spot.leave();
    track.current?.scrollBy({ left: dir * track.current.clientWidth * 0.85, behavior: scrollMotion() });
  };
  if (!loading && !items.length && !end) return null;
  return (
    <section className="shelf" data-continue={continued || undefined}>
      <div className="shelf-head">
        {icon}
        <h2>{to ? <ShelfLink to={to}>{title}</ShelfLink> : title}</h2>
        <span className="grow" />
        {action}
        <span className="shelf-arrows">
          <IconButton label="Back" size="sm" disabled={edges.start} onClick={() => scroll(-1)}>
            <ChevronLeft />
          </IconButton>
          <IconButton label="Forward" size="sm" disabled={edges.end} onClick={() => scroll(1)}>
            <ChevronRight />
          </IconButton>
        </span>
      </div>
      <div
        ref={track}
        className={clsx('shelf-track', !edges.start && 'fade-start', !edges.end && 'fade-end')}
        onScroll={() => {
          measure();
          spot.onScroll();
        }}
        onPointerDown={spot.leave}
        onWheel={spot.leave}
      >
        {loading
          ? Array.from({ length: 5 }, (_, i) => <div key={i} className="shelf-item skeleton-card" />)
          : items.map((v, i) => (
              <div key={`${v.name}/${v.identifier}`} className={clsx('shelf-item', onRemove && 'removable')}>
                <VideoCard v={v} delay={i} progress={progress ? v.progress : undefined} check={check} />
                {onRemove && (
                  <IconButton label={removeLabel} size="sm" className="remove-btn" onClick={() => onRemove(v)}>
                    <X />
                  </IconButton>
                )}
              </div>
            ))}
        {end}
      </div>
    </section>
  );
}
