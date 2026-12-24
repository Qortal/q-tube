import clsx from 'clsx';
import { SuperlikeStrip } from '../components/SuperlikeStrip';
import { RevRow, RevsWaiting } from '../components/rev/RevRow';
import { ShowRevsButton, ShowRevsCard } from '../components/rev/ShowRevs';
import { SyncChip } from '../components/SyncStatus';
import { Clock, Flame, Heart, History, ListVideo, Play, Shuffle, Sparkles } from 'lucide-react';
import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PlaylistCardMenu } from '../components/playlist/PlaylistCardMenu';
import { PlaylistPicture } from '../components/playlist/PlaylistPicture';
import { Avatar, Button, EmptyState, Segmented, Skeleton } from '../components/ui';
import { Categories } from '../components/Categories';
import { NoVideosIn } from '../components/NoVideosIn';
import { HiddenNote } from '../components/HiddenNote';
import { ShelfLink } from '../components/ShelfLink';
import { num } from '../lib/format';
import { Ago } from '../components/Ago';
import { readCategories } from '../lib/genres';
import { useChecked } from '../lib/gone';
import { useHiddenKeys } from '../lib/hidden';
import { dropHidden } from '../lib/hiddenNames.ts';
import { useFeed, useFeedNames, useHistory, usePlaylistSummary, useSavedLists, useSession, useTrending } from '../lib/queries';
import { videoKey } from '../lib/recommend';
import { useVisible, type CardInput } from '../components/VideoCard';
import { Link, navigate, pageScroll, playlistPath, useRoute } from '../lib/router';
import { continueItems, feedPath, feedTitle, saveMode, savedMode, type FeedMode } from '../lib/homeSections';
import { removeFromContinue, useDismissed } from '../lib/continueDismissed';
import { watchKey } from '../lib/watched.ts';
import { refreshRevs } from '../lib/rev';
import { refetchShown, usePullRefresh } from '../lib/touchGestures';
import { playlistCardTitle, WATCH_LATER } from '../lib/service';
import { useSettings } from '../lib/store';
import type { PlaylistCard as PlaylistCardData } from '../lib/types';
import { FeedGrid, ForYouGrid, Shelf, SubsChannels, SubsEmpty, SubsFeed, SubsGrid } from './Feed';
import '../styles/playlist-card.css';

// Movies and TV Series (screen mode) load only when one of them opens.
const ScreenHome = lazy(() => import('../screen/browse/ScreenHome'));

/** How many cards of a row made on this device are asked about (deleted since?) before it shows. */
const CHECK_FIRST = 8;

/** Videos you started and did not finish (not from channels you hid, nor those you took off it). */
function ContinueWatching() {
  const { data: history, isLoading } = useHistory();
  const hide = useHiddenKeys();
  const dismissed = useDismissed();
  const items = dropHidden(continueItems(history, dismissed), hide, (v) => v.name).slice(0, 16);
  const checked = useChecked(history ? items : undefined, CHECK_FIRST);
  return (
    <Shelf
      title="Continue watching"
      to="/continue"
      icon={<History />}
      items={items}
      progress
      check
      continued
      onRemove={(v) => removeFromContinue([watchKey(v.name, v.metadataId)], v.title)}
      removeLabel="Remove from Continue watching"
      loading={isLoading || (items.length > 0 && !checked)}
      action={
        <Button size="sm" variant="ghost" onClick={() => navigate('/history')}>
          History
        </Button>
      }
    />
  );
}

function WatchLaterShelf() {
  const { data } = useSavedLists();
  const hide = useHiddenKeys();
  const items = dropHidden(data?.find((l) => l.id === WATCH_LATER)?.videos ?? [], hide, (v) => v.name).slice(0, 16);
  const checked = useChecked(data ? items : undefined, CHECK_FIRST);
  return (
    <Shelf
      title="Watch later"
      to="/bookmarks"
      icon={<Clock />}
      items={items}
      check
      loading={items.length > 0 && !checked}
      action={
        <Button size="sm" variant="ghost" onClick={() => navigate('/bookmarks')}>
          See all
        </Button>
      }
    />
  );
}

function FromSubscriptions() {
  const { names, loading } = useFeedNames();
  // The same request as the Subs tab and the Subscriptions page (and For you's videos from your
  // channels), so whichever shows first fills the others; asked for once every channel is known
  // (the ones your node follows come in later).
  const feed = useFeed({ names, categories: [] }, !loading && names.length > 0);
  if (!names.length) return null;
  return (
    <Shelf
      title="From your subscriptions"
      to="/subscriptions"
      icon={<Heart />}
      items={feed.items.slice(0, 16)}
      loading={loading || feed.isLoading}
      action={
        <Button size="sm" variant="ghost" onClick={() => navigate('/subscriptions')}>
          See all
        </Button>
      }
    />
  );
}

/**
 * Videos people engaged with most this week, at the top of Home. With the Revs row put away
 * (`noRevs`) it always shows: Show Revs is in its head, and its last card.
 */
function TrendingShelf({ items, loading, noRevs }: { items: CardInput[]; loading: boolean; noRevs: boolean }) {
  // The week is kept on this device: a video deleted since it was kept is asked about first.
  const checked = useChecked(loading ? undefined : items, CHECK_FIRST);
  const few = !loading && items.length < 3;
  if (few && !noRevs) return null;
  return (
    <Shelf
      title="Trending"
      to="/trending"
      icon={<Flame />}
      items={few ? [] : items}
      loading={loading || (!few && !checked)}
      check
      action={noRevs && <ShowRevsButton />}
      end={noRevs && <ShowRevsCard />}
    />
  );
}

/** While the Movies / TV Series page loads. */
function ScreenWait() {
  return (
    <div className="col gap-12" role="status" aria-label="Loading">
      <Skeleton h={32} w="min(520px, 80%)" r={16} />
      <Skeleton h={28} w="min(220px, 50%)" />
      <Skeleton h={38} w="min(640px, 100%)" r={10} />
      <Skeleton h={260} r={12} />
    </div>
  );
}

export function HomePage() {
  const { query } = useRoute();
  const raw = query.get('cat');
  const cats = useMemo(() => readCategories(raw), [raw]);
  const cat = cats[0];
  // Home, Movies and TV Series share the path '/', so the router does not see a new page: going
  // from one to another opens it at the top here.
  const place = cat === 1 || cat === 2 ? cat : 0;
  const was = useRef(place);
  useLayoutEffect(() => {
    if (was.current === place) return;
    was.current = place;
    pageScroll()?.scrollTo({ top: 0, behavior: 'instant' });
  }, [place]);
  // Movies and TV Series have their own catalogue (posters, genres, filters).
  if (cat === 1 || cat === 2)
    return (
      <Suspense fallback={<ScreenWait />}>
        <ScreenHome key={cat} kind={cat === 1 ? 'movies' : 'series'} />
      </Suspense>
    );
  return <QtubeHome cats={cats} />;
}

/** The main feed's icon for each mode: the Subs tab has the Subscriptions page's heart. */
const FEED_ICON: Record<FeedMode, ReactNode> = {
  foryou: <Sparkles />,
  subs: <Heart />,
  new: <Clock />,
  mix: <Shuffle />,
};

function QtubeHome({ cats }: { cats: readonly number[] }) {
  const plain = cats.length === 0;
  const catKey = cats.join('-');
  const [mode, setModeState] = useState<FeedMode>(savedMode);
  const head = useRef<HTMLDivElement>(null);
  /** Where the feed's heading was on screen before the mode changed. */
  const headWas = useRef<number | null>(null);
  const setMode = (m: FeedMode) => {
    headWas.current = head.current?.getBoundingClientRect().top ?? null;
    setModeState(m);
    saveMode(m);
  };
  // Subs leaves out the From your subscriptions row above the feed (`rows`): the heading and its
  // switch stay where they were on screen when the row goes or comes back.
  useLayoutEffect(() => {
    const was = headWas.current;
    headWas.current = null;
    const page = pageScroll();
    if (was == null || !head.current || !page) return;
    const moved = head.current.getBoundingClientRect().top - was;
    if (Math.abs(moved) >= 1) page.scrollBy({ top: moved, behavior: 'instant' });
  }, [mode]);
  const subsFeed = mode === 'subs';
  const homeRevs = useSettings((s) => s.homeRevs);
  const trending = useTrending(plain);
  // The feed itself is refreshed by its grid (pages/Feed.tsx).
  usePullRefresh(() => Promise.all([refetchShown('recent-videos', 'engagement', 'recent-superlikes', 'history', 'lists'), refreshRevs(true)]), plain);
  // Trending videos are on their own row: For you does not repeat them.
  const shown = useMemo(() => new Set(trending.items.length >= 3 ? trending.items.map(videoKey) : []), [trending.items]);
  // Trending follows your history, so this page draws again each time it changes (every few
  // seconds while a video plays): the other rows keep up on their own and are not drawn with it.
  // With Subs picked, the feed below is the From your subscriptions list: the row is left out.
  const rows = useMemo(
    () => ({
      revs: homeRevs ? <RevRow /> : <RevsWaiting />,
      rest: (
        <>
          <ContinueWatching />
          {!subsFeed && <FromSubscriptions />}
          <WatchLaterShelf />
          <SuperlikeStrip />
        </>
      ),
    }),
    [subsFeed, homeRevs],
  );
  return (
    <div className="qtube-home">
      {plain && (
        <>
          {rows.revs}
          <TrendingShelf items={trending.items} loading={trending.loading} noRevs={!homeRevs} />
          {rows.rest}
        </>
      )}
      <section>
        <div ref={head} className="section-head">
          {FEED_ICON[mode]}
          <h2 className="grow">
            <ShelfLink to={feedPath(mode, cats)}>{feedTitle(mode, cats)}</ShelfLink>
          </h2>
          <Segmented
            value={mode}
            onChange={(v) => setMode(v as FeedMode)}
            options={[
              { value: 'foryou', label: 'For you', icon: FEED_ICON.foryou },
              { value: 'subs', label: <span data-tip="Newest videos from your subscriptions">Subs</span>, icon: FEED_ICON.subs },
              { value: 'new', label: 'Newest', icon: FEED_ICON.new },
              { value: 'mix', label: <span data-tip="The newest video of each channel">Mixed</span>, icon: FEED_ICON.mix },
            ]}
          />
        </div>
        <Categories cats={cats} />
        {mode === 'foryou' ? (
          <ForYouGrid key={`f-${catKey}`} categories={cats} exclude={plain ? shown : undefined} />
        ) : mode === 'subs' ? (
          <SubsFeed
            key={`s-${catKey}`}
            cats={cats}
            action={
              <Button icon={<Clock />} onClick={() => setMode('new')}>
                Browse Newest
              </Button>
            }
          />
        ) : (
          <FeedGrid key={`l-${catKey}-${mode}`} q={{ categories: cats, mix: mode === 'mix' }} emptyTitle="No videos found" empty={<NoVideosIn cats={cats} />} />
        )}
      </section>
    </div>
  );
}

/** A playlist's QDN header lists at most this many videos: a full one means "this many or more". */
const HEADER_MAX = 10;

/** "17 videos", "Series · 3 seasons", "102 episodes", "8 movies"; null while unknown. */
function stackLabel(kind: 'series' | 'collection' | 'playlist' | undefined, count: number | null, seasons: number): string | null {
  if (kind === 'series') return seasons > 1 ? `Series · ${seasons} seasons` : count != null ? `${count} episode${count === 1 ? '' : 's'}` : 'Series';
  if (count == null) return null;
  if (kind === 'collection') return `${count} movie${count === 1 ? '' : 's'}`;
  return `${count} video${count === 1 ? '' : 's'}`;
}

/**
 * A playlist as a card: its picture (or its first video's poster) drawn whole over a blurred copy,
 * whatever its shape; the count on a stack on the right; "Play all" on hover. The playlist is read
 * once, when the card comes near the screen (kept on this device until the playlist changes).
 */
export function PlaylistCard({ p, showChannel = true }: { p: PlaylistCardData; showChannel?: boolean }) {
  const [ref, visible] = useVisible<HTMLAnchorElement>('300px');
  const { data: sum, isFetched } = usePlaylistSummary(p, visible);
  const title = playlistCardTitle(p, sum);
  // Until the playlist is read (or when it cannot be), the count comes from its QDN header.
  const atLeast = !sum && p.count != null && p.count >= HEADER_MAX;
  const stack = sum?.removed ? 'Removed' : atLeast ? `${p.count}+ videos` : stackLabel(sum?.kind, sum ? sum.count : p.count, sum?.seasons ?? 0);
  const waiting = !isFetched;
  return (
    <Link ref={ref} to={playlistPath(p.name, p.identifier)} className="vcard pl-card" aria-label={`${title}${stack ? `, ${stack}` : ''}`}>
      <PlaylistPicture image={sum?.image} waiting={waiting}>
        {(stack || waiting) && (
          <span className="pl-stack" aria-hidden="true">
            <ListVideo />
            {stack ? <span>{stack}</span> : <span className="skeleton pl-stack-wait" />}
          </span>
        )}
        <span className="pl-play" aria-hidden="true">
          <Play />
          Play all
        </span>
      </PlaylistPicture>
      <div className="vmeta">
        {showChannel && <Avatar name={p.name} size={36} ring="tap" />}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="vtitle clamp-2">{sum?.removed ? 'This playlist was removed' : title}</div>
          <div className="vsub">
            {showChannel && <span className="truncate">{p.name}</span>}
            {sum?.year ? <span className={clsx(showChannel && 'dot')}>{sum.year}</span> : null}
            <span className={clsx((showChannel || Boolean(sum?.year)) && 'dot')}>
              <Ago at={p.updated ?? p.created} />
            </span>
          </div>
        </div>
        {!sum?.removed && <PlaylistCardMenu p={{ name: p.name, identifier: p.identifier, title, created: p.created }} />}
      </div>
    </Link>
  );
}

function PlaylistCardSkeleton() {
  return (
    <div className="vcard pl-card is-skeleton" aria-hidden="true">
      <div className="vthumb pl-thumb">
        <span className="skeleton pl-wait" />
      </div>
      <div className="vmeta">
        <div className="grow col gap-6">
          <Skeleton h={14} w="85%" />
          <Skeleton h={12} w="55%" />
        </div>
      </div>
    </div>
  );
}

/** Playlist cards (Home, a channel's Playlists tab, search). */
export function PlaylistGrid({ items, loading, showChannel = true }: { items: PlaylistCardData[]; loading?: boolean; showChannel?: boolean }) {
  if (loading)
    return (
      <div className="video-grid" role="status" aria-label="Loading playlists">
        {Array.from({ length: 8 }, (_, i) => (
          <PlaylistCardSkeleton key={i} />
        ))}
      </div>
    );
  if (!items.length) return <EmptyState icon={<ListVideo />} title="No playlists found" />;
  return (
    <div className="video-grid">
      {items.map((p) => (
        <PlaylistCard key={`${p.name}/${p.identifier}`} p={p} showChannel={showChannel} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- subscriptions

export function SubscriptionsPage() {
  const { query } = useRoute();
  const raw = query.get('cat');
  const cats = useMemo(() => readCategories(raw), [raw]);
  const session = useSession();
  const { names, hidden, loading } = useFeedNames();
  usePullRefresh(() => refetchShown('subs', 'followed'));
  if (loading) return <Skeleton h={200} />;
  if (!names.length) return <SubsEmpty hidden={hidden} />;
  return (
    <>
      <div className="page-head">
        <div className="titles">
          {/* Phones call this page "Subs", as the bottom bar does. */}
          <h1>
            <span className="hide-sm">Subscriptions</span>
            <span className="show-sm">Subs</span>
          </h1>
          <p>
            {num(names.length)} channel{names.length === 1 ? '' : 's'} · newest videos first
          </p>
        </div>
        <SyncChip />
      </div>
      <HiddenNote n={hidden} />
      <SubsChannels key={session?.address ?? ''} names={names} />
      <Categories cats={cats} />
      <SubsGrid names={names} cats={cats} />
    </>
  );
}
