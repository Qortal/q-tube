import { ListVideo, Search, TextSearch, Tv, Users, X, Zap } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react';
import {
  Avatar,
  Banner,
  Button,
  EmptyState,
  Segmented,
  Skeleton,
  Spinner,
} from '../components/ui';
import { useSearchPanel } from '../components/SearchBox';
import { VideoCard, VideoGridSkeleton } from '../components/VideoCard';
import { isScreenCategory } from '../lib/categories';
import { genreNames, readCategories } from '../lib/genres';
import { Ago } from '../components/Ago';
import { channelPath, Link, navigate, setQuery, useRoute } from '../lib/router';
import {
  AUTO_PAGES,
  dropSlices,
  parseQuery,
  useChannelResults,
  useDidYouMean,
  usePlaylistResults,
  useVideoSearch,
} from '../lib/search';
import { errorText } from '../lib/store';
import { refetchShown, usePullRefresh } from '../lib/touchGestures';
import { Sentinel } from './Feed';
import { Categories } from '../components/Categories';
import { PlaylistGrid } from './Home';
import '../styles/search-page.css';

// The search results page: videos (paged, best match first within each page), channels and
// playlists. The query lives in the URL: ?q=…&tab=channels|playlists&cat=<id>-<id>.
// Deep mode (?mode=deep) searches descriptions, comments, cast and more (DeepResults, loaded on
// demand), with its own filters in the URL: type, cat, genre, yf, yt, len, ch.

const DeepResults = lazy(() => import('./DeepResults'));

type SearchTab = 'videos' | 'channels' | 'playlists';
type SearchMode = 'quick' | 'deep';

const searchPath = (text: string) => `/search?q=${encodeURIComponent(text)}`;

/**
 * A results page can hold about 200 videos, so the grid shows them 24 at a time (as the feeds
 * do) while you scroll; the node is asked for older videos only once every loaded one is shown.
 * The count is kept per search (in memory), so Back shows the same cards at the same scroll spot.
 */
const STEP = 24;
const shownFor = new Map<string, number>();

const DEEP_SUBTITLE =
  'Titles, descriptions, comments, cast and playlists. Best matches first.';
const SUBTITLE: Record<SearchTab, string> = {
  videos: 'Titles, descriptions and channel names. Best matches first.',
  channels: 'Channels with videos whose name holds every word.',
  playlists: 'Playlist titles and channel names.',
};

export function SearchPage() {
  const { query } = useRoute();
  const raw = query.get('q') || '';
  const q = useMemo(() => parseQuery(raw).text, [raw]);
  const rawCats = query.get('cat');
  const cats = useMemo(() => readCategories(rawCats), [rawCats]);
  const cat = cats[0];
  const tabParam = query.get('tab');
  const tab: SearchTab =
    tabParam === 'channels' || tabParam === 'playlists' ? tabParam : 'videos';
  const type = query.get('type');
  const mode: SearchMode = query.get('mode') === 'deep' ? 'deep' : 'quick';
  // Quick search in Movies or TV Series is the screen view of Home (with its own search inside).
  const toScreen = mode === 'quick' && Boolean(q) && isScreenCategory(cat);
  useEffect(() => {
    if (toScreen)
      navigate(`/?cat=${cat}&q=${encodeURIComponent(q)}`, { replace: true });
  }, [toScreen, cat, q]);

  // Deep results refresh themselves (pages/DeepResults.tsx).
  usePullRefresh(
    () => {
      dropSlices();
      return refetchShown('vsearch', 'chresults', 'plresults');
    },
    Boolean(q) && mode === 'quick' && !toScreen
  );

  if (!q) return <EmptySearch />;
  if (toScreen) return null;
  return (
    <>
      <div className="page-head sp-head">
        <div className="titles">
          <h1>Results for “{q}”</h1>
          <p>{mode === 'deep' ? DEEP_SUBTITLE : SUBTITLE[tab]}</p>
        </div>
        <Button variant="ghost" icon={<X />} onClick={() => navigate('/')}>
          Clear search
        </Button>
      </div>
      <div className="toolbar">
        <Segmented
          value={mode}
          onChange={(v) =>
            setQuery(
              v === 'deep'
                ? { mode: 'deep', tab: null }
                : {
                    mode: null,
                    // Deep's Movies and TV Series are categories in Quick.
                    cat: type === 'movie' ? '1' : type === 'series' ? '2' : rawCats,
                    type: null,
                    genre: null,
                    yf: null,
                    yt: null,
                    len: null,
                    ch: null,
                  }
            )
          }
          options={[
            { value: 'quick', label: 'Quick', icon: <Zap /> },
            { value: 'deep', label: 'Deep', icon: <TextSearch /> },
          ]}
        />
        {mode === 'quick' && (
          <Segmented
            value={tab}
            onChange={(v) => setQuery({ tab: v === 'videos' ? null : v })}
            options={[
              { value: 'videos', label: 'Videos', icon: <Tv /> },
              { value: 'channels', label: 'Channels', icon: <Users /> },
              { value: 'playlists', label: 'Playlists', icon: <ListVideo /> },
            ]}
          />
        )}
      </div>
      {mode === 'deep' ? (
        <Suspense fallback={<VideoGridSkeleton />}>
          <DeepResults q={q} />
        </Suspense>
      ) : tab === 'videos' ? (
        <>
          <Categories cats={cats} />
          <VideoResults key={`${q}|${rawCats}`} q={q} cats={cats} />
        </>
      ) : tab === 'channels' ? (
        <ChannelResults q={q} />
      ) : (
        <PlaylistResults q={q} />
      )}
    </>
  );
}

/** /search with nothing typed. */
function EmptySearch() {
  return (
    <div className="empty sp-empty">
      <h1 className="sr-only">Search</h1>
      <div className="empty-icon">
        <Search />
      </div>
      <h3>What would you like to watch?</h3>
      <p className="sp-desk">
        Type in the search box at the top, or press <kbd>/</kbd>.
      </p>
      <p className="sp-desk faint">
        Deep search also looks in descriptions, comments and cast: press{' '}
        <kbd>Shift</kbd>+<kbd>Enter</kbd>.
      </p>
      <Button
        className="sp-phone"
        icon={<Search />}
        onClick={() => useSearchPanel.getState().show()}
      >
        Search
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- videos

function VideoResults({ q, cats }: { q: string; cats: readonly number[] }) {
  const channelId = useId();
  const r = useVideoSearch(q, cats);
  const { items, channel, lastSparse, pages } = r;
  const stepKey = `${q}|${cats.join('-')}`;
  const [limit, setLimit] = useState(() => shownFor.get(stepKey) ?? STEP);
  const empty = r.isSuccess && items.length === 0;
  const dym = useDidYouMean(
    q,
    empty && !cats.length && (!r.hasNextPage || lastSparse)
  );
  const older = () => void r.fetchNextPage();

  if (r.isPending) return <VideoGridSkeleton />;
  if (r.isError && !items.length && !r.isFetchNextPageError)
    return (
      <Banner
        tone="danger"
        action={
          <Button size="sm" onClick={() => void r.refetch()}>
            Try again
          </Button>
        }
      >
        {errorText(r.error)}
      </Banner>
    );
  if (!items.length)
    return (
      <NoVideos
        q={q}
        cats={cats}
        dym={dym}
        more={Boolean(r.hasNextPage)}
        loading={r.isFetchingNextPage}
        error={r.isFetchNextPageError ? errorText(r.error) : null}
        onOlder={older}
      />
    );

  const reveal = items.length > limit;
  const showMore = () => {
    if (shownFor.size > 50) shownFor.clear();
    shownFor.set(stepKey, limit + STEP);
    setLimit(limit + STEP);
  };
  const auto =
    Boolean(r.hasNextPage) &&
    !r.isFetchingNextPage &&
    !r.isFetchNextPageError &&
    !lastSparse &&
    pages < AUTO_PAGES;
  return (
    <>
      {channel && (
        <Link
          to={channelPath(channel.name)}
          className="card interactive sp-channel"
          aria-labelledby={channelId}
        >
          <Avatar name={channel.name} size={56} ring="play" />
          <span id={channelId} className="sp-channel-text">
            <b className="truncate">{channel.name}</b>
            <span className="sp-channel-sub">
              Channel · latest <Ago at={channel.latest} />
            </span>
          </span>
        </Link>
      )}
      <div className="video-grid">
        {(reveal ? items.slice(0, limit) : items).map((v, i) => (
          <VideoCard key={`${v.name}/${v.metadataId}`} v={v} delay={i % 24} />
        ))}
      </div>
      <Sentinel active={reveal || auto} onVisible={reveal ? showMore : older} />
      <div className="sp-more">
        {reveal ? null : r.isFetchingNextPage ? (
          <span className="row faint">
            <Spinner /> Searching older videos…
          </span>
        ) : r.isFetchNextPageError ? (
          <Banner
            tone="danger"
            action={
              <Button size="sm" onClick={older}>
                Try again
              </Button>
            }
          >
            {errorText(r.error)}
          </Banner>
        ) : r.hasNextPage ? (
          !auto && <Button onClick={older}>Search older videos</Button>
        ) : (
          <span className="faint">No more results.</span>
        )}
      </div>
    </>
  );
}

function NoVideos({
  q,
  cats,
  dym,
  more,
  loading,
  error,
  onOlder,
}: {
  q: string;
  cats: readonly number[];
  dym: string | null;
  more: boolean;
  loading: boolean;
  error: string | null;
  onOlder: () => void;
}) {
  const pq = useMemo(() => parseQuery(q), [q]);
  if (cats.length)
    return (
      <EmptyState
        icon={<Tv />}
        title={`No “${q}” videos in ${genreNames(cats)}`}
        action={
          <Button onClick={() => setQuery({ cat: null })}>
            Search all categories
          </Button>
        }
      />
    );
  const words = pq.words.length > 1 ? pq.words.slice(0, 4) : [];
  return (
    <div className="empty sp-none">
      <div className="empty-icon">
        <Search />
      </div>
      <h3>No videos match “{q}”</h3>
      {dym && (
        <p className="sp-dym">
          Did you mean{' '}
          <Link to={searchPath(dym)}>
            <b>{dym}</b>
          </Link>
          ?
        </p>
      )}
      <div className="sp-chips">
        {words.map((w) => {
          const text = pq.node.get(w) ?? w;
          return (
            <button
              key={w}
              type="button"
              className="chip"
              onClick={() => navigate(searchPath(text))}
            >
              <Search aria-hidden />
              <span className="truncate">Search “{text}”</span>
            </button>
          );
        })}
        <button
          type="button"
          className="chip"
          onClick={() => setQuery({ tab: 'channels' })}
        >
          <Users aria-hidden />
          <span className="truncate">Channels named “{q}”</span>
        </button>
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      {more && (
        <Button loading={loading} onClick={onOlder}>
          Search older videos
        </Button>
      )}
      <p>Try fewer or different words.</p>
    </div>
  );
}

// ---------------------------------------------------------------- channels and playlists

function TabError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <Banner
      tone="danger"
      action={
        <Button size="sm" onClick={retry}>
          Try again
        </Button>
      }
    >
      {errorText(error)}
    </Banner>
  );
}

const videosInstead = (
  <Button onClick={() => setQuery({ tab: null })}>Search videos instead</Button>
);

function ChannelResults({ q }: { q: string }) {
  const id = useId();
  const r = useChannelResults(q, true);
  if (r.isPending)
    return (
      <div className="name-grid" aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="card name-card">
            <Skeleton w={64} h={64} r={32} />
            <Skeleton w="70%" h={13} />
            <Skeleton w="50%" h={11} />
          </div>
        ))}
      </div>
    );
  if (r.isError)
    return <TabError error={r.error} retry={() => void r.refetch()} />;
  if (!r.data?.length)
    return (
      <EmptyState
        icon={<Users />}
        title="No channel with videos matches that name"
        action={videosInstead}
      />
    );
  return (
    <div className="name-grid">
      {r.data.map((c, i) => (
        <Link
          key={c.name}
          to={channelPath(c.name)}
          className="card interactive name-card sp-name-card"
          aria-labelledby={`${id}n${i} ${id}t${i}`}
        >
          <Avatar name={c.name} size={64} ring="play" />
          <b id={`${id}n${i}`} className="truncate">
            {c.name}
          </b>
          <span id={`${id}t${i}`} className="sp-channel-sub">
            Latest video <Ago at={c.latest} />
          </span>
        </Link>
      ))}
    </div>
  );
}

function PlaylistResults({ q }: { q: string }) {
  const r = usePlaylistResults(q, true);
  if (r.isError)
    return <TabError error={r.error} retry={() => void r.refetch()} />;
  if (!r.isPending && !r.data?.length)
    return (
      <EmptyState
        icon={<ListVideo />}
        title={`No playlists match “${q}”`}
        action={videosInstead}
      />
    );
  return <PlaylistGrid loading={r.isPending} items={r.data ?? []} />;
}
