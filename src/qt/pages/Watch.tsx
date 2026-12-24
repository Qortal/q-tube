import clsx from 'clsx';
import { ArrowLeft, Bell, Captions, Check, Clock, Copy, Download, Eye, EyeOff, Film, HardDrive, Home, Music, ExternalLink, ListVideo, ListPlus, Loader2, MoreHorizontal, Pencil, ScrollText, Share2, Tags, Trash2, VideoOff } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SaveMenuLazy } from '../components/playlist/lazy';
import { CategoryIcon } from '../components/CategoryIcon';
import { CommentCount } from '../components/CommentCount';
import { LikeCount } from '../components/LikeCount';
import { LikersLine } from '../components/Likers';
import { PagePlayer } from '../components/PagePlayer';
import type { QPlayerHandle } from '../components/QPlayer';
import { Comments, LikeBar, SuperLikeButton, SuperLikes } from '../components/QSocial';
import { Thumb, useVisible } from '../components/VideoCard';
import { openSubtitles, useSubtitleRows } from '../lib/subtitles/find';
import { useSubtitleTarget } from '../lib/subtitles/target';
import { Avatar, Badge, Banner, Button, Menu, MenuItem, Skeleton, Switch } from '../components/ui';
import { bytes, dateTime, duration, parseChapters, timeAgo } from '../lib/format';
import { scrollMotion } from '../lib/motion';
import { leaveWatch, useMinimizeGesture } from '../lib/minimize';
import { setActivePlayer } from '../lib/playerBus';
import { close as closePlayer, keepInBar, usePlayerHost } from '../lib/playerHost';
import { RichText } from '../components/RichText';
import { useRunsPast } from '../lib/useRunsPast';
import { VideoLinks } from '../components/VideoLinks';
import { deleteVideoFlow, qk, queryClient, saveProgress, warmNext, useAccountKnown, useCard, useEngagementKeys, useRecoContext, useChannel, useExtracts, useFeed, useFollow, useFollowed, useHistory, usePlaceState, usePoster, useShownPlaylist, useResourceStatus, useSession, useSubscribe, useVideo, useWatchLater } from '../lib/queries';
import { genreTags, mainGenre } from '../lib/genres';
import { check as checkGone, isGoneError, needsCheck, useIsGone, useKeep } from '../lib/gone';
import { backTarget, cameBack, channelPath, goBack, Link, navigate, onStartAsked, useRoute, watchPath } from '../lib/router';
import { parseStart, videoLink } from '../lib/startAt';
import { startSave } from '../lib/saves';
import { isMine, video as loadVideo, videoSrc } from '../lib/service';
import { openWebLink } from '../components/WebLink';
import { errorText, toast, useSettings, useUi } from '../lib/store';
import { claimTransition, markTransition } from '../lib/transitions';
import { getPool, notePlayed, rankUpNext, videoKey } from '../lib/recommend';
import { fetchRawVideoDocument } from '../lib/metaDoc';
import { threadFor } from '../lib/threads';
import { useWatchQueue, type QueuedVideo, type WatchQueue } from '../lib/watchQueue';
import type { PlaylistNav } from '../components/PlaylistQueue';
import type { SupportItem } from '../components/QSocial';
import type { VideoCard, VideoDetail } from '../lib/types';
import '../styles/upnext.css';

// Loaded when needed: the Watch next window (owners only), the playlist panels (playlists only)
// and the movie and series extras (Movies and TV Series only, over the Subscreen data facade).
const WatchNextDialog = lazy(() => import('../components/WatchNextDialog'));
const GenresDialog = lazy(() => import('../components/GenresDialog'));
const PlaylistWatch = lazy(() => import('../components/PlaylistQueue'));
const WatchScreenExtras = lazy(() => import('../components/WatchScreenExtras'));
// The transcript (from the video's subtitles), the first time it is opened.
const Transcript = lazy(() => import('../components/Transcript'));
/** Movies (1) and TV Series (2): the categories Subscreen shares with Q-Tube. */
const isScreenCategory = (c: number | null | undefined) => c === 1 || c === 2;

import { copyAndSay } from '../lib/clipboard';
import { downloadVideo } from '../lib/downloadVideo';
import { hideChannel, showChannel, useChannelHidden, useHiddenKeys, useHiddenNames } from '../lib/hidden';
import { isHiddenName } from '../lib/hiddenNames.ts';
import { listedPlace, shownPlace } from '../lib/playlistOrder.ts';
import { goOnTo, placeIn, startPlace, wentOnTo } from '../lib/startPlace.ts';

/**
 * A phone (short side up to 500 px) turned sideways. Read from the screen, not from the app's
 * frame: the on-screen keyboard makes a portrait frame wide and short (GO resizes the frame for it).
 */
function heldSideways(): boolean {
  const s = window.screen;
  if (!s || Math.min(s.width, s.height) > 500) return false;
  const type = s.orientation?.type;
  return type ? type.startsWith('landscape') : s.width > s.height;
}

export function PlaylistPage({ name, id }: { name: string; id: string }) {
  const { path, query } = useRoute();
  const { listed, pl, at, isLoading, error } = useShownPlaylist(name, id);
  const hide = useHiddenKeys();
  const keep = useKeep();
  if (isLoading) return <WatchSkeleton />;
  if (error || !pl || !listed) return <Banner tone="danger">{error ? errorText(error) : 'This playlist could not be loaded.'}</Banner>;
  if (pl.removed) return <Banner tone="info">This playlist was removed by its publisher.</Banner>;
  if (!pl.videos.length) {
    if (!listed.videos.length) return <Banner tone="info">This playlist is empty.</Banner>;
    // Every video is from a channel you hid: they can be shown again from here.
    const names = [...new Map(listed.videos.filter((v) => isHiddenName(hide, v.name)).map((v) => [v.name.toLowerCase(), v.name])).values()];
    return (
      <Banner
        tone="info"
        icon={<EyeOff />}
        action={
          <Button size="sm" icon={<Eye />} onClick={() => showChannel(...names)}>
            Show again
          </Button>
        }
      >
        Every video in this playlist is from {names.length === 1 ? `${names[0]}, a channel you hid` : 'channels you hid'}.
      </Banner>
    );
  }
  const playable = pl.videos.findIndex((v) => keep(v.name, v.metadataId));
  if (playable < 0) return <Banner tone="info">Every video in this playlist was deleted by its publisher.</Banner>;
  // `?i=` is the entry's place in the playlist as listed (on every device the same video). Opened
  // without an entry: at the first one its publisher did not delete.
  let place = query.get('i') ? Math.max(0, Math.floor(Number(query.get('i')) || 0)) : listedPlace(at, playable);
  // A classic Q-Tube link names the entry instead: /playlist/<channel>/<id>/DOCUMENT/<name>/<metadataId>.
  if (!query.get('i')) {
    const tail = path.split('/').filter(Boolean).slice(3).map(decodeURIComponent);
    if (tail.length >= 3 && tail[0] === 'DOCUMENT') {
      const found = listed.videos.findIndex((v) => v.name.toLowerCase() === tail[1].toLowerCase() && v.metadataId === (tail[2].endsWith('_metadata') ? tail[2] : `${tail[2]}_metadata`));
      if (found >= 0) place = found;
    }
  }
  return (
    <Suspense fallback={<WatchSkeleton />}>
      <PlaylistWatch pl={pl} index={shownPlace(at, place, pl.videos.length)} at={at} listed={listed.videos.length} />
    </Suspense>
  );
}

function WatchSkeleton() {
  return (
    <div className="watch2">
      <div className="watch-player">
        <div className="qplayer">
          <Skeleton style={{ position: 'absolute', inset: 0, height: 'auto' }} r={0} />
        </div>
      </div>
      <div className="watch-main col gap-10 mt-16">
        <Skeleton h={24} w="70%" />
        <Skeleton h={14} w="40%" />
      </div>
    </div>
  );
}

/** The least room under the player for the transcript to share the screen with it: its head, search and a few lines. */
const TRANSCRIPT_LEAST = 300;

/** Wide enough for the side column beside the player (qtube.css, .watch2). */
const WIDE = '(min-width: 1181px)';
const onWideChange = (cb: () => void) => {
  const m = matchMedia(WIDE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const isWide = () => matchMedia(WIDE).matches;

/** Up next never grows past this many videos. */
const MAX_UP_NEXT = 200;
/** The list shows this many at first and this many more each time its end comes near. */
const UP_NEXT_STEP = 30;
/** The first order takes at most this many videos, so Home's newest ones do not fill the whole list. */
const FIRST_BATCH = 60;
/** Up next does not wait longer than this for a publisher's pick (one that loads later still joins). */
const PICK_WAIT_MS = 3000;
/** The Up next order is fixed once the signals are in, or this long after the video's details. */
const FREEZE_AFTER_MS = 4000;

/** One video of the Up next list: a queued or picked video (with who picked it) or a ranked one. */
interface UpItem {
  name: string;
  identifier: string;
  metadataId: string;
  title: string;
  created: number;
  /** "Picked by …": the channel that picked it (queued and picked videos only). */
  by?: string;
  picked?: boolean;
}

const upItem = (v: VideoCard): UpItem => ({ name: v.name, identifier: v.identifier, metadataId: v.metadataId, title: v.title, created: v.created });

/** The order Up next shows, kept while new videos are added below (never reshuffled). */
interface RankedOrder {
  items: UpItem[];
  /** Every candidate already considered (a batch is ranked once). */
  seen: Set<string>;
}

/** How the Up next list goes on: what its end does, and what to say there. */
interface Endless {
  /** The list's end came near: show more of it, or ask the node for more. */
  more: () => void;
  active: boolean;
  /** Changes with each step, so an end that stays in view asks again. */
  step: string;
  fetching: boolean;
  failed: boolean;
  retry: () => void;
  done: boolean;
}

export function WatchPage({ name, identifier, playlist }: { name: string; identifier: string; playlist?: PlaylistNav }) {
  const videoQuery = useVideo(name, identifier);
  const { data: video, isLoading, error } = videoQuery;
  const settings = useSettings();
  const session = useSession();
  const { data: ch, isLoading: channelLoading } = useChannel(name);
  // A subscription made before the account is known would not be the account's.
  const accountKnown = useAccountKnown();
  const { data: history } = useHistory();
  const subscribe = useSubscribe();
  const { query: watchQuery } = useRoute();
  // A shared link's moment (t=90, 90s, 1:30, 1m30s, 1h2m3s).
  const [linkAt] = useState(() => parseStart(watchQuery.get('t')));
  const player = useRef<QPlayerHandle>(null);
  // A link with a moment opened for this page while it shows (Hub, a notification): it goes there.
  useEffect(() => onStartAsked((s) => player.current?.seek(s)), []);
  const shell = useRef<HTMLDivElement>(null);

  const metadataId = identifier.endsWith('_metadata') ? identifier : `${identifier}_metadata`;
  const vid = metadataId.replace(/_metadata$/, '');
  // Deleted by its publisher: no picture, no player, one calm message (Up next stays).
  const gone = useIsGone(name, metadataId) || isGoneError(error);
  const title = video?.title || '';
  const ref = video ? { name, metadataId, created: video.created } : null;
  const mine = isMine(name);
  const { data: cachedPoster } = usePoster(name, metadataId, !gone);
  // A picture kept from an earlier visit shows at once only for a listing seen on the node within the
  // hour; any other waits for its row, which can say it was deleted since.
  const poster = gone ? undefined : video || !needsCheck(name, metadataId) ? cachedPoster : undefined;
  const { data: frames } = useExtracts(name, metadataId, Boolean(video?.extracts));

  // Opened by Next, Up next or its playlist going on, not by hand.
  const [goesOn] = useState(() => wentOnTo(videoKey({ name, metadataId })));
  useEffect(() => goOnTo(''), []);
  // Where to start: where you stopped last time.
  const startAt = useMemo(() => {
    if (linkAt != null) return linkAt;
    if (!settings.resume) return 0;
    return startPlace(placeIn(history, name, metadataId), goesOn);
  }, [linkAt, history, name, metadataId, settings.resume, goesOn]);
  // That place is in the account's history, and as the app opens the account is still being asked
  // for: the video waits for it a moment. If it comes later, the video goes there then.
  const place = usePlaceState();
  const wantsPlace = linkAt == null && settings.resume && settings.keepHistory;
  const unread = wantsPlace && place !== 'read';
  // Coming from the mini player or moving inside a playlist: keep playing.
  const [fromMini] = useState(() => usePlayerHost.getState().place === 'mini' || Boolean(playlist?.moved()));
  // This video plays already (in the mini player): it goes on here, or from the shared link's moment.
  const [playsOn] = useState(() => {
    const now = usePlayerHost.getState().session?.item;
    return Boolean(now && now.name.toLowerCase() === name.toLowerCase() && now.metadataId === metadataId);
  });
  useEffect(() => {
    if (playsOn && linkAt != null) player.current?.seek(linkAt);
  }, [playsOn, linkAt]);
  // Found deleted while it played in the mini player: the page says so, and the bar stops playing it.
  useEffect(() => {
    if (!gone) return;
    const now = usePlayerHost.getState().session?.item;
    if (now && now.name.toLowerCase() === name.toLowerCase() && now.metadataId === metadataId) closePlayer();
  }, [gone, name, metadataId]);

  const videoRef = video?.videoRef ?? null;
  const status = useResourceStatus(videoRef);
  const src = videoRef ? videoSrc(videoRef) : null;
  const st = status.data?.status;
  const ready = st === 'READY';
  const notPublished = st === 'NOT_PUBLISHED';
  const statusText = !status.data
    ? 'Contacting your node…'
    : notPublished
      ? 'This video is not on the network (it may have been removed).'
      : st === 'BUILDING' || st === 'DOWNLOADED' || st === 'BUILT' || ready
        ? 'Preparing the video…'
        : st === 'MISSING_DATA'
          ? 'Some pieces are missing on the network — still trying…'
          : `Fetching from the Qortal network${status.data.totalChunkCount ? ` · ${status.data.localChunkCount ?? 0}/${status.data.totalChunkCount} pieces` : ''}`;

  // ------------------------------------------------------------ up next
  //
  // [queued picks (from the video before), this video's picks, ranked videos], the ranked part
  // endless: this channel and this category first, then more of the category, then the newest
  // videos of Q-Tube. Inside a playlist the playlist plays next and the list is "More videos".

  const here = videoKey({ name, metadataId });
  const hidden = useHiddenNames();
  const isHidden = useCallback((n: string) => hidden.some((h) => h.toLowerCase() === n.toLowerCase()), [hidden]);
  // Videos found deleted while the page is open leave Up next (and are never played next).
  const keep = useKeep();
  // Opened from a link although its channel is hidden (never one of your own).
  const channelHidden = isHidden(name);

  // The publisher picks still to come, armed for this video by the page before; any other way here clears them.
  const inPlaylist = Boolean(playlist);
  const [queue] = useState<WatchQueue>(() => (playlist ? null : useWatchQueue.getState().take(here)) ?? { items: [], played: [] });
  useEffect(() => {
    if (inPlaylist || !useWatchQueue.getState().take(here)) useWatchQueue.getState().clear();
  }, [inPlaylist, here]);

  // Queued first, then this video's own picks (not inside a playlist), each once, never this video
  // and never one the same chain of picks already played (two videos that pick each other).
  const wanted = useMemo<QueuedVideo[]>(() => {
    if (inPlaylist) return [];
    const seen = new Set([here, ...queue.played]);
    const out: QueuedVideo[] = [];
    const by = video?.rowName ?? name;
    for (const w of [...queue.items, ...(video?.watchNext ?? []).map((p) => ({ name: p.name, metadataId: p.identifier, by }))]) {
      const k = videoKey(w);
      if (seen.has(k) || isHidden(w.name)) continue;
      seen.add(k);
      out.push(w);
    }
    return out;
  }, [inPlaylist, here, queue, video?.watchNext, video?.rowName, name, isHidden]);
  const wantedKey = wanted.map(videoKey).join('\n');
  // Each pick is read; one that cannot be read (deleted, missing) is left out. After 3 s Up next no
  // longer waits for a slow one, which still joins when it loads before Up next is fixed.
  const [resolved, setResolved] = useState<Record<string, VideoDetail | null>>({});
  const [late, setLate] = useState<ReadonlySet<string>>(() => new Set());
  const nextFixed = useRef(false);
  useEffect(() => {
    let live = true;
    const timers: number[] = [];
    for (const w of wanted) {
      const k = videoKey(w);
      if (k in resolved) continue;
      timers.push(window.setTimeout(() => setLate((l) => new Set(l).add(k)), PICK_WAIT_MS));
      queryClient.fetchQuery({ queryKey: qk.video(w.name, w.metadataId), queryFn: () => loadVideo(w.name, w.metadataId), staleTime: 5 * 60_000, retry: 0 }).then(
        (d) => live && !nextFixed.current && setResolved((r) => (k in r ? r : { ...r, [k]: d })),
        () => live && setResolved((r) => (k in r ? r : { ...r, [k]: null })),
      );
    }
    return () => {
      live = false;
      timers.forEach((t) => clearTimeout(t));
    };
    // `resolved` is read only to skip finished picks; the list of picks drives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey]);
  const picksSettled = wanted.every((w) => videoKey(w) in resolved || late.has(videoKey(w)));
  const pickItems = useMemo<UpItem[]>(
    () =>
      wanted.flatMap((w) => {
        const d = resolved[videoKey(w)];
        return d && keep(d.name, d.metadataId) ? [{ name: d.name, identifier: d.identifier, metadataId: d.metadataId, title: d.title, created: d.created ?? 0, by: w.by, picked: true }] : [];
      }),
    [wanted, resolved, keep],
  );

  const channelFeed = useFeed({ names: [name], limit: 16 });
  const topic = video ? mainGenre(video) : null;
  const related = useFeed({ categories: topic ? [topic] : [], limit: 16 }, Boolean(topic));
  // Endless: 1 = more of the category, 2 = the newest videos (Home's For you list: free once Home was open), 3 = done.
  const [stage, setStage] = useState(1);
  const latest = useFeed({ categories: [], limit: 60 }, stage >= 2);
  // Up next (lib/recommend.ts): this channel, this category and the newest videos Home already
  // loaded, ordered by how much they are like this one and how well they fit your taste.
  const reco = useRecoContext();
  const [order, setOrder] = useState<RankedOrder | null>(null);
  // The newest videos count for the first order; what it left out waits until the category is done.
  const withNewest = !order || stage >= 2;
  const candidates = useMemo(() => {
    // A video can be in this channel's list, the category's and the pool at once: it counts once.
    const seen = new Set([here]);
    return [...channelFeed.items, ...related.items, ...(withNewest ? [...getPool(), ...latest.items] : [])].filter((v) => {
      const k = videoKey(v);
      if (seen.has(k) || isHidden(v.name) || !keep(v.name, v.metadataId)) return false;
      seen.add(k);
      return true;
    });
  }, [channelFeed.items, related.items, latest.items, withNewest, here, isHidden, keep]);
  const keysReady = useEngagementKeys(candidates);
  // The order needs this video's title (the next part of a series) and category, so it waits for
  // the details, and up to 4 s more for the category's first page and the signals.
  const listReady = !channelFeed.isLoading && (Boolean(video) || Boolean(error));
  const relatedPending = Boolean(topic) && related.isPending;
  const [timeUp, setTimeUp] = useState(false);
  useEffect(() => {
    if (!listReady) return;
    const t = window.setTimeout(() => setTimeUp(true), FREEZE_AFTER_MS);
    return () => clearTimeout(t);
  }, [listReady]);
  // Ordered once (React's "adjust state while rendering" pattern): what is on screen keeps its
  // place; each new batch is ordered among itself and added below.
  if (order ? keysReady : listReady && ((!relatedPending && reco.ready && keysReady) || timeUp)) {
    const fresh = candidates.filter((v) => !order?.seen.has(videoKey(v)));
    if (!order || (fresh.length && order.items.length < MAX_UP_NEXT)) {
      // The title as the lists have it (cut short there): parts of a series are found by comparing titles.
      const listTitle = channelFeed.items.find((v) => videoKey(v) === here)?.title || video?.title || '';
      const batch = rankUpNext({ name, metadataId, title: listTitle, category: video?.category, subcategory: video?.subcategory, genres: video?.genres }, fresh, reco.ctx).slice(0, order ? MAX_UP_NEXT : FIRST_BATCH);
      const seen = new Set(order?.seen);
      for (const v of order ? fresh : batch) seen.add(videoKey(v));
      setOrder({ items: [...(order?.items ?? []), ...batch.map(upItem)].slice(0, MAX_UP_NEXT), seen });
    }
  }
  // Until the order is fixed: the plain order (this channel first, then the category).
  const ranked = useMemo<UpItem[]>(() => (order ? order.items.filter((v) => !isHidden(v.name) && keep(v.name, v.metadataId)) : candidates.map(upItem)), [order, candidates, isHidden, keep]);
  const upList = useMemo<UpItem[]>(() => {
    const taken = new Set([here, ...pickItems.map(videoKey)]);
    return [...pickItems, ...ranked.filter((v) => !taken.has(videoKey(v)))].slice(0, MAX_UP_NEXT);
  }, [pickItems, ranked, here]);
  useEffect(() => notePlayed({ name, metadataId }), [name, metadataId]);

  // What plays next is fixed once this video's details, its picks and the order are all in, and
  // the video ended once: from then on it never changes (unless its channel is hidden).
  const [endedOnce, setEndedOnce] = useState(false);
  const [locked, setLocked] = useState<UpItem | null>(null);
  const frozen = (Boolean(video) || Boolean(error)) && picksSettled && order != null;
  if (!playlist && endedOnce && frozen && !locked && upList[0]) setLocked(upList[0]);
  useEffect(() => {
    nextFixed.current = locked != null;
  }, [locked]);
  const nextItem = playlist ? null : locked && !isHidden(locked.name) && keep(locked.name, locked.metadataId) ? locked : (upList[0] ?? null);
  /** Plays `target`: a queued or picked video brings the picks after it along. */
  const playItem = useCallback(
    (target: UpItem) => {
      if (target.picked) {
        const k = videoKey(target);
        const after = wanted.slice(wanted.findIndex((w) => videoKey(w) === k) + 1).filter((w) => resolved[videoKey(w)] !== null);
        useWatchQueue.getState().arm(target, after, [...queue.played.filter((p) => p !== here), here]);
      } else useWatchQueue.getState().clear();
      navigate(watchPath(target.name, target.metadataId));
    },
    [wanted, resolved, queue, here],
  );
  const nextEntry = playlist && playlist.next != null ? playlist.pl.videos[playlist.next] : null;
  const upNext = useMemo(() => {
    if (playlist) {
      if (!nextEntry || playlist.next == null) return null;
      const at = playlist.next;
      // Counted over the entries the queue shows (those their publishers deleted are left out).
      const nextAt = playlist.shown.indexOf(at);
      const label = nextAt <= playlist.at ? 'Playlist · from the start' : `Playlist · ${nextAt + 1}/${playlist.shown.length}`;
      return { title: playlist.title(at), name: nextEntry.name, metadataId: nextEntry.metadataId, label, page: playlist.pathOf(at), play: () => playlist.go(at) };
    }
    if (!nextItem) return null;
    return {
      title: nextItem.title,
      name: nextItem.name,
      metadataId: nextItem.metadataId,
      label: nextItem.by ? `Picked by ${nextItem.by}` : undefined,
      page: watchPath(nextItem.name, nextItem.metadataId),
      play: () => {
        goOnTo(videoKey(nextItem));
        playItem(nextItem);
      },
    };
  }, [playlist, nextEntry, nextItem, playItem]);
  const previous = useMemo(() => {
    if (!playlist || playlist.prev == null) return null;
    const at = playlist.prev;
    const entry = playlist.pl.videos[at];
    return { title: playlist.title(at), name: entry?.name, metadataId: entry?.metadataId, page: playlist.pathOf(at), play: () => playlist.go(at) };
  }, [playlist]);
  const next = playlist ? nextEntry : nextItem;
  // What plays next is asked about once (when the lists did not show its row within the hour), and
  // again near the end of this video when Autoplay is on, so Autoplay goes on to the one after it
  // when it was deleted meanwhile.
  useEffect(() => {
    if (next) void checkGone(next.name, next.metadataId);
  }, [next]);
  const askedNext = useRef<string | null>(null);
  const autoplayOn = playlist ? playlist.autoplay : settings.autoplayNext;
  const askNearEnd = (t: number, d: number) => {
    if (!next || !autoplayOn || !(d > 0) || d - t > 30) return;
    const k = videoKey(next);
    if (askedNext.current === k) return;
    askedNext.current = k;
    void checkGone(next.name, next.metadataId, { force: true });
  };
  // Test hook (development builds only): what the end card would play.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __qtUpNext?: unknown }).__qtUpNext = upNext ? { title: upNext.title, name: upNext.name, metadataId: upNext.metadataId, label: upNext.label ?? null } : null;
  }, [upNext]);

  // Endless list: each time its end comes near, it shows a step more of what it has, then asks for
  // one more page from the current source. A page that fails waits for "Try again".
  const [shown, setShown] = useState(UP_NEXT_STEP);
  const allShown = shown >= upList.length;
  const full = upList.length >= MAX_UP_NEXT || (order?.items.length ?? 0) >= MAX_UP_NEXT;
  const source = stage === 1 ? related : latest;
  const moreFetching = stage === 1 ? relatedPending || related.isFetchingNextPage : stage === 2 && latest.isFetching;
  // (A category whose first page failed has no next page: the newest videos follow.)
  const moreFailed = !moreFetching && !full && stage < 3 && (source.isFetchNextPageError || (stage === 2 && latest.isLoadingError));
  // (A page that just came in joins the list once its signals are worked out: keysReady.)
  const canLoad = order != null && keysReady && stage < 3 && !full && !moreFetching && !moreFailed;
  const loadMore = () => {
    if (!allShown) setShown((n) => n + UP_NEXT_STEP);
    else if (!canLoad) return;
    else if (source.hasNextPage && (stage === 2 || topic)) void source.fetchNextPage();
    else setStage((s) => s + 1);
  };
  const endless: Endless = {
    more: loadMore,
    active: !allShown || canLoad,
    step: `${stage}/${shown}/${upList.length}/${source.data?.pages.length ?? 0}`,
    fetching: allShown && !full && (moreFetching || (!order && !upList.length)),
    failed: allShown && moreFailed,
    retry: () => void (source.isFetchNextPageError ? source.fetchNextPage() : source.refetch()),
    done: allShown && (full || (stage >= 3 && !moreFetching)),
  };
  // Nothing to play next yet (a channel's only video): go on at once, also with the list off screen.
  const empty = !inPlaylist && canLoad && !upList.length;
  const nextSource = useRef(loadMore);
  useEffect(() => {
    nextSource.current = loadMore;
  });
  useEffect(() => {
    if (empty) nextSource.current();
  }, [empty, stage]);

  // ------------------------------------------------------------ playlists: skip what cannot play

  // An entry that is not on the network, has no listing or that the node cannot play is skipped
  // after a few seconds (with a way to stay), so one missing video does not stop the playlist.
  const [playerFailed, setPlayerFailed] = useState(false);
  const [skipCancelled, setSkipCancelled] = useState(false);
  const [playlistEnded, setPlaylistEnded] = useState(false);
  useEffect(() => {
    const el = shell.current;
    if (!el || !inPlaylist) return;
    const onError = (e: Event) => e.target instanceof HTMLVideoElement && setPlayerFailed(true);
    // Loading again ("Try again") or playing after all: it is not skipped, and the playlist is not over.
    const onLoad = (e: Event) => e.target instanceof HTMLVideoElement && setPlayerFailed(false);
    const onPlaying = (e: Event) => {
      onLoad(e);
      setPlaylistEnded(false);
    };
    el.addEventListener('error', onError, true);
    el.addEventListener('loadstart', onLoad, true);
    el.addEventListener('playing', onPlaying, true);
    return () => {
      el.removeEventListener('error', onError, true);
      el.removeEventListener('loadstart', onLoad, true);
      el.removeEventListener('playing', onPlaying, true);
    };
  }, [inPlaylist]);
  const unavailable = Boolean(playlist) && (gone || notPublished || Boolean(error) || videoQuery.failureCount > 0 || playerFailed);
  // Deleted by its publisher (not merely slow or missing): the playlist goes on at once, or shows
  // its end when this was its last entry.
  const passGone = Boolean(playlist?.autoplay) && gone;
  const goneNext = passGone && playlist && playlist.next != null && playlist.next !== playlist.index ? playlist.next : null;
  const [goneEndClosed, setGoneEndClosed] = useState(false);
  const goneEnd = passGone && goneNext == null && !goneEndClosed;
  const skipping = Boolean(playlist?.autoplay) && unavailable && !skipCancelled && !playlistEnded && !passGone;
  const passed = useRef(false);
  useEffect(() => {
    if (goneNext == null || !playlist || passed.current) return;
    passed.current = true;
    toast.info('Skipped a deleted video', 'Its publisher deleted it.');
    playlist.go(goneNext, { replace: true });
  }, [goneNext, playlist]);
  // Going to the entry that is already open (Replay, Loop with one video, Play all on the first):
  // its video starts again, or a new player starts it when there is no video yet.
  const [replays, setReplays] = useState(0);
  const onReplay = playlist?.onReplay;
  useEffect(
    () =>
      onReplay?.(() => {
        setPlaylistEnded(false);
        setSkipCancelled(false);
        if (player.current?.video) player.current.seek(0);
        else setReplays((n) => n + 1);
      }),
    [onReplay],
  );

  // ------------------------------------------------------------ history and the mini player

  const playback = useRef({ time: 0 });
  // The account's saved place is still to be read: it is not written over.
  const save = (position: number, duration: number | null, force = false) => {
    if (!(unread && (session || !accountKnown))) saveProgress({ name, identifier: vid, metadataId, title, position, duration, created: video?.created, category: video?.category }, force);
  };

  // Timestamps in the description and comments jump this player.
  useEffect(
    () =>
      setActivePlayer({
        seek: (s) => {
          player.current?.seek(s);
          shell.current?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
        },
        time: () => player.current?.video?.currentTime ?? playback.current.time,
      }),
    [],
  );
  const chapters = useMemo(() => parseChapters(video?.description || '', video?.duration), [video?.description, video?.duration]);
  const mediaMeta = useMemo(() => (video ? { title: video.title, artist: name, artwork: poster } : undefined), [video, name, poster]);
  // Opened again later, this video starts without the picks queued for it now (the mini player keeps them).
  useEffect(
    () => () => {
      const now = usePlayerHost.getState().session?.item;
      if (now && videoKey(now) === here) return;
      if (useWatchQueue.getState().take(here)) useWatchQueue.getState().clear();
    },
    [here],
  );
  useEffect(() => claimTransition(shell.current), []);
  useMinimizeGesture(shell, () => keepInBar(leaveWatch));
  // Marks the watch page on the root, as "side" while a phone is held sideways: the video then
  // takes the whole frame (styles/player-touch.css). Turning sideways closes the phone drawer,
  // which that view hides. A layout effect, so the next video keeps it without a frame in between.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      const side = heldSideways();
      if (side && root.dataset.watch !== 'side' && useUi.getState().drawer) useUi.getState().setDrawer(false);
      root.dataset.watch = side ? 'side' : '';
    };
    sync();
    const turn = window.screen?.orientation;
    turn?.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      turn?.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
      delete root.dataset.watch;
    };
  }, []);
  useEffect(() => {
    if (title) document.title = `${title} · Q-Tube`;
    return () => {
      document.title = 'Q-Tube';
    };
  }, [title]);

  // ------------------------------------------------------------ the shared title data (movies, series)

  const thread = useMemo(() => (video ? threadFor({ ref: { service: 'DOCUMENT', name: video.rowName, identifier: metadataId }, commentsId: video.commentsId, created: video.created }) : null), [video, metadataId]);
  // A movie's Subscreen tips (from WatchScreenExtras) join its Super Likes.
  const [tips, setTips] = useState<{ items: SupportItem[]; loading: boolean } | undefined>(undefined);
  const whoId = useId();
  const screen = Boolean(video && isScreenCategory(video.category));
  const playerVideo = useMemo(() => (video ? { name: video.rowName, metadataId, mine } : null), [video, metadataId, mine]);

  // ------------------------------------------------------------ the transcript
  // Offered when the video has subtitles: the same search the player has made already. The panel
  // heads the side column when that is beside the page (theater too). Elsewhere it goes right under
  // the player: opened, the player goes to the top and the panel takes the room left below it, so
  // a line played is seen playing. A player too tall to share the screen (a phone held sideways)
  // comes back into view when a line is played.
  const subsTarget = useSubtitleTarget(playerVideo);
  const { rows: subRows } = useSubtitleRows(subsTarget);
  const [transcript, setTranscript] = useState(false);
  const wide = useSyncExternalStore(onWideChange, isWide);
  const showSide = Boolean(playlist) || settings.showUpNext;
  const transcriptBeside = wide && showSide;
  const transcriptOpen = Boolean(transcript && subsTarget && subRows.length > 0 && video);
  // Under the player: the height the panel may take with the whole player on screen (null: beside it).
  const roomUnder = useCallback(() => {
    const el = shell.current;
    const scroller = el?.closest<HTMLElement>('.page-scroll');
    return el && scroller ? Math.floor(scroller.clientHeight - el.offsetHeight - 28) : null;
  }, []);
  const [trRoom, setTrRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    // Cleared before the page is painted, so a closed or moved transcript never keeps its old room.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!transcriptOpen || transcriptBeside) return setTrRoom(null);
    const measure = () => setTrRoom(roomUnder());
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [transcriptOpen, transcriptBeside, roomUnder]);
  const trShares = trRoom != null && trRoom >= TRANSCRIPT_LEAST;
  /** The player at the top of the page, or (`ifHidden`) only when most of it is out of view. */
  const playerToTop = useCallback((ifHidden: boolean) => {
    const el = shell.current;
    const scroller = el?.closest<HTMLElement>('.page-scroll');
    if (!el || !scroller) return;
    const r = el.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    if (ifHidden && Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) >= r.height * 0.6) return;
    const reduced = document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: scroller.scrollTop + r.top - box.top, behavior: reduced ? 'instant' : 'smooth' });
  }, []);
  // Another entry of the playlist (from its queue, Next, or the one before ending) is the same page
  // at another address, which keeps the page's spot, far down maybe: its player comes into view.
  // Back and Forward land where they were.
  const [pickedHere] = useState(() => Boolean(playlist?.moved()) && !cameBack());
  useEffect(() => {
    if (pickedHere) playerToTop(true);
  }, [pickedHere, playerToTop]);
  const seekTo = useCallback(
    (s: number) => {
      player.current?.seek(s);
      if (!transcriptBeside) playerToTop(true);
    },
    [transcriptBeside, playerToTop],
  );
  // Opened under the player with room for both: the player goes to the top, the panel right below it.
  const revealTranscript = useCallback(() => {
    const room = transcriptBeside ? null : roomUnder();
    if (room == null || room < TRANSCRIPT_LEAST) return false;
    playerToTop(false);
    return true;
  }, [transcriptBeside, roomUnder, playerToTop]);
  const transcriptPanel =
    transcriptOpen && subsTarget && video ? (
      <Suspense fallback={null}>
        <Transcript target={subsTarget} channel={video.rowName} rows={subRows} seek={seekTo} onClose={() => setTranscript(false)} room={trShares ? trRoom : null} reveal={revealTranscript} />
      </Suspense>
    ) : null;
  return (
    <div className={clsx('watch2', settings.theater && 'theater', !showSide && 'no-side', playlist && 'has-playlist')}>
      <div className="watch-player" ref={shell}>
        {gone ? (
          <GoneNotice />
        ) : (
        <PagePlayer
          key={replays}
          item={{ name, identifier: vid, metadataId, title, created: video?.created, category: video?.category, videoRef, page: playlist ? playlist.pathOf(playlist.index) : watchPath(name, metadataId) }}
          ref={player}
          src={src}
          poster={poster ?? ''}
          ready={ready && !(wantsPlace && place === 'wait')}
          failed={notPublished || Boolean(error)}
          status={error ? errorText(error) : statusText}
          progress={(status.data?.percentLoaded ?? 0) / 100}
          frames={frames}
          startAt={startAt}
          startExact={linkAt != null}
          startUnread={unread}
          autoPlay={settings.autoplay || fromMini || replays > 0}
          theater={settings.theater}
          onTheater={() => settings.update({ theater: !settings.theater })}
          onTime={(t, d) => {
            playback.current.time = t;
            if (t > 20 && next && autoplayOn) warmNext(next.name, next.metadataId);
            askNearEnd(t, d);
            save(t, d || null);
          }}
          onPause={(t, d) => {
            playback.current.time = t;
            save(t, d || null, true);
          }}
          onEnded={() => {
            save(video?.duration ?? 0, video?.duration ?? null, true);
            setEndedOnce(true);
            if (playlist && playlist.next == null) setPlaylistEnded(true);
          }}
          upNext={upNext}
          previous={previous}
          video={playerVideo}
          autoplayNext={playlist ? playlist.autoplay : settings.autoplayNext}
          chapters={chapters}
          meta={mediaMeta}
          seekStep={settings.seekStep}
        />
        )}
        {playlist && skipping && (
          <playlist.ui.Skip
            onSkip={() => {
              if (playlist.next != null && playlist.next !== playlist.index) playlist.go(playlist.next, { replace: true });
              else setPlaylistEnded(true);
            }}
            onCancel={() => setSkipCancelled(true)}
          />
        )}
        {playlist && (playlistEnded || goneEnd) && (
          <playlist.ui.End
            nav={playlist}
            onClose={() => {
              setPlaylistEnded(false);
              setGoneEndClosed(true);
            }}
          />
        )}
      </div>

      <div className="watch-main">
        {!transcriptBeside && transcriptPanel}
        {playlist && <playlist.ui.Bar nav={playlist} />}
        {gone ? null : isLoading ? (
          <div className="col gap-10 mt-16">
            <Skeleton h={24} w="70%" />
            <Skeleton h={14} w="40%" />
          </div>
        ) : error ? (
          <Banner tone="danger">{errorText(error)}</Banner>
        ) : video ? (
          <>
            <h1 className="watch-title">{video.title}</h1>
            {channelHidden && (
              <Banner
                tone="info"
                icon={<EyeOff />}
                action={
                  <Button size="sm" icon={<Eye />} onClick={() => showChannel(name)}>
                    Show again
                  </Button>
                }
              >
                You hid this channel. Its comments and Super Likes are left out.
              </Banner>
            )}
            <div className="watch-bar">
              <Link to={channelPath(name)} className="channel" aria-labelledby={whoId}>
                <Avatar name={name} size={42} ring="play" />
                <div id={whoId} style={{ minWidth: 0 }}>
                  <b className="truncate" style={{ color: 'var(--text-1)', display: 'block' }}>
                    {name}
                  </b>
                  <div className="faint" style={{ fontSize: 12.5 }}>
                    {[video.created ? timeAgo(video.created) : '', genreTags(video).map((g) => g.name).join(', ')].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </Link>
              {!mine && (!channelHidden || ch?.subscribed) && (
                <Button variant={ch?.subscribed ? 'secondary' : 'primary'} size="sm" icon={ch?.subscribed ? <Check /> : <Bell />} disabled={!accountKnown || (!ch && channelLoading)} onClick={() => subscribe.mutate({ name, on: !ch?.subscribed })}>
                  {ch?.subscribed ? 'Subscribed' : 'Subscribe'}
                </Button>
              )}
              {screen && (
                <Suspense fallback={<ScreenExtrasPlace movie={video.category === 1} />}>
                  <WatchScreenExtras video={video} metadataId={metadataId} onTips={setTips} />
                </Suspense>
              )}
              <div className="watch-actions">
                {ref && <LikeBar v={ref} />}
                {ref && session && <SuperLikeButton v={ref} disabled={mine} extra={screen ? tips : undefined} />}
                <SaveButton video={video} />
                <ShareButton name={name} metadataId={metadataId} />
                <DownloadButton video={video} ready={ready} />
                <MoreMenu video={video} mine={mine} link={{ name, metadataId, time: () => Math.floor(player.current?.video?.currentTime ?? playback.current.time) }} />
              </div>
            </div>
            {ref && <LikersLine v={ref} />}
            <VideoLinks text={video.description} />

            <WatchDescription
              text={video.description}
              transcript={subRows.length > 0 ? { open: transcript, toggle: () => setTranscript((v) => !v) } : null}
              chips={
                <div className="row gap-8 wrap" style={{ marginBottom: 8, fontSize: 12.5 }}>
                  {genreTags(video).map((g) => (
                    <Link key={g.id} className="badge genre-link" to={isScreenCategory(video.category) ? `/?cat=${video.category}&genre=${g.id}` : `/?cat=${g.id}`}>
                      <CategoryIcon id={g.id} /> {g.name}
                    </Link>
                  ))}
                  {video.created && <Badge>{dateTime(video.created)}</Badge>}
                  {video.fileSize ? <Badge>{bytes(video.fileSize)}</Badge> : null}
                  {video.duration ? <Badge>{duration(video.duration)}</Badge> : null}
                  {playlist && (
                    <Badge icon={<ListVideo />}>
                      {playlist.pl.title} · {playlist.at + 1}/{playlist.shown.length}
                    </Badge>
                  )}
                </div>
              }
            />

            {ref && <SuperLikes v={ref} extra={screen ? tips : undefined} talk={settings.showComments} thread={thread} />}
            {settings.showComments && <Comments metadataId={metadataId} owner={name} thread={thread} superlike={ref} />}
          </>
        ) : null}
      </div>

      <aside className="watch-side">
        {transcriptBeside && transcriptPanel}
        {playlist && <playlist.ui.Queue nav={playlist} />}
        {playlist ? (
          settings.showUpNext && (
            <div className="more-videos">
              <h3 className="more-videos-head">More videos</h3>
              <UpNextList items={upList.slice(0, shown)} loading={channelFeed.isLoading} current={name} endless={endless} />
            </div>
          )
        ) : !settings.showUpNext ? null : (
          <>
            <div className="row" style={{ marginBottom: 12 }}>
              <h3 className="grow">Up next</h3>
              <span className="row gap-6 faint" style={{ fontSize: 12.5 }} data-tip="Play the next video when this one ends">
                Autoplay
                <Switch checked={settings.autoplayNext} onChange={(v) => settings.update({ autoplayNext: v })} label="Autoplay the next video" />
              </span>
            </div>
            <UpNextList items={upList.slice(0, shown)} loading={channelFeed.isLoading && !pickItems.length} current={name} endless={endless} onPlay={playItem} />
          </>
        )}
      </aside>
    </div>
  );
}

/**
 * In the player's place, for a video its publisher deleted: what it was is not shown, and the way
 * on is (Back only when this visit came from another page: opened from a link, Back is Home).
 */
function GoneNotice() {
  const [canGoBack] = useState(() => backTarget() !== null);
  return (
    <div className="watch-gone" role="status">
      <span className="watch-gone-icon" aria-hidden="true">
        <VideoOff />
      </span>
      <p className="watch-gone-text">This video was deleted by its publisher.</p>
      <div className="row gap-8 wrap watch-gone-actions">
        {canGoBack && (
          <Button icon={<ArrowLeft />} onClick={() => goBack()}>
            Back
          </Button>
        )}
        <Button variant="primary" icon={<Home />} onClick={() => navigate('/')}>
          Home
        </Button>
      </div>
    </div>
  );
}

/** Lines of a description shown before Show more (the date and size chips above are not counted). */
const DESCRIPTION_LINES = 5;

/**
 * The description under the video: folded to whole lines when it runs longer (measured at the
 * page's width, so a short text with many lines folds too), with Show more whenever text is hidden.
 */
function WatchDescription({ text, chips, transcript }: { text: string; chips: ReactNode; transcript: { open: boolean; toggle: () => void } | null }) {
  const [open, setOpen] = useState(() => useSettings.getState().expandDescription);
  const body = useRef<HTMLDivElement>(null);
  const long = useRunsPast(body, DESCRIPTION_LINES, text);
  const folded = long && !open;
  return (
    <>
      <div className={folded ? 'description collapsed' : 'description'} onClick={() => folded && setOpen(true)}>
        {chips}
        <div ref={body} className="description-text">
          <RichText text={text || 'No description.'} mentions="known" />
        </div>
        {/* With the whole description, as the last thing in it: the transcript, from the subtitles. */}
        {transcript && !folded && (
          <Button variant="secondary" size="sm" icon={<ScrollText />} className={clsx('desc-transcript', transcript.open && 'on')} aria-expanded={transcript.open} onClick={transcript.toggle}>
            {transcript.open ? 'Hide transcript' : 'Show transcript'}
          </Button>
        )}
      </div>
      {long && (
        <Button variant="ghost" size="sm" className="mt-8" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </>
  );
}

/**
 * The Up next list (or "More videos" under a playlist): picks first under "Picked by …", then the
 * ranked videos; it grows as its end comes near, up to MAX_UP_NEXT.
 */
function UpNextList({
  items,
  loading,
  current,
  endless,
  onPlay,
}: {
  items: UpItem[];
  loading: boolean;
  current: string;
  endless: Endless;
  onPlay?: (v: UpItem) => void;
}) {
  if (loading) return <SideSkeleton />;
  return (
    <>
      <div className="side-list">
        {items.map((v, i) => {
          const head = v.by && v.by !== items[i - 1]?.by ? v.by : null;
          return (
            <SideItem
              key={`${v.name}/${v.identifier}`}
              v={v}
              head={head ? `Picked by ${head}` : null}
              showChannel={v.name.toLowerCase() !== current.toLowerCase()}
              onOpen={v.picked ? onPlay : undefined}
            />
          );
        })}
        {!items.length && endless.done && <div className="faint">Nothing else to watch here yet.</div>}
      </div>
      <Sentinel onVisible={endless.more} active={endless.active} step={endless.step} />
      {(endless.fetching || endless.failed || (endless.done && items.length > 0)) && (
        <div className="row faint mt-8 upnext-foot" style={{ fontSize: 12 }}>
          {endless.fetching ? (
            <>
              <Loader2 className="spin" style={{ width: 14 }} /> Loading more…
            </>
          ) : endless.failed ? (
            <>
              Could not load more videos.
              <Button size="sm" variant="ghost" onClick={endless.retry}>
                Try again
              </Button>
            </>
          ) : (
            'That’s all for now.'
          )}
        </div>
      )}
    </>
  );
}

/**
 * Calls onVisible when the end of a list comes near (the page scrolls inside .page-scroll), and
 * again after each `step` while the end is still near.
 */
function Sentinel({ onVisible, active, step }: { onVisible: () => void; active: boolean; step: string }) {
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onVisible);
  useEffect(() => {
    cb.current = onVisible;
  });
  useEffect(() => {
    const node = el.current;
    if (!node || !active) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && cb.current(), { root: node.closest('.page-scroll'), rootMargin: '900px' });
    io.observe(node);
    return () => io.disconnect();
  }, [active, step]);
  return <div ref={el} className="upnext-sentinel" style={{ height: 1 }} />;
}

/**
 * Share: one press copies the video's link. Its link at this moment is in More (⋯) and the
 * player's right-click menu; a playlist's link is its own Share, in the playlist's panel.
 */
function ShareButton({ name, metadataId }: { name: string; metadataId: string }) {
  return (
    <Button
      size="sm"
      icon={<Share2 />}
      aria-label="Share: copy link"
      data-tip="Copy link"
      onClick={() => copyAndSay(videoLink(name, metadataId), () => toast.success('Link copied', 'Paste it in Q-Chat, a Q-App or a message.'))}
    >
      Share
    </Button>
  );
}

function SaveButton({ video }: { video: VideoDetail }) {
  const { data: later } = useWatchLater();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const saved = Boolean(later?.some((x) => x.name === video.name && x.metadataId === video.metadataId));
  return (
    <>
      <Button
        size="sm"
        icon={<Clock />}
        className={clsx((saved || anchor) && 'on')}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        onClick={(e) => {
          const el = e.currentTarget;
          setAnchor((a) => (a ? null : el));
        }}
        data-tip={anchor ? undefined : saved ? 'Saved · Save to…' : 'Save to…'}
      >
        {saved ? 'Saved' : 'Save'}
      </Button>
      {anchor && <SaveMenuLazy video={{ name: video.name, identifier: video.identifier, metadataId: video.metadataId, title: video.title, created: video.created }} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}

/** Holds the place of WatchScreenExtras while it loads, so the buttons after it stay where they are. */
function ScreenExtrasPlace({ movie }: { movie: boolean }) {
  return (
    <div className="ws-extras waiting" aria-hidden="true">
      {movie && <span className="ws-rating" />}
      <span className="btn btn-sm ws-link">
        <Film /> {movie ? 'Movie page' : 'Series page'}
      </span>
    </div>
  );
}

function DownloadButton({ video, ready }: { video: VideoDetail; ready: boolean }) {
  const [progress, setProgress] = useState<number | null | undefined>(undefined);
  // What the host said it saved: "Downloaded" (not "Saved", which is the Save button's) until you
  // leave this video (the page is the video's) or save again. A decline or a failure leaves "Download".
  // The save goes on in Notifications (lib/saves.ts) when the page is left before it ends.
  const [saved, setSaved] = useState<'video' | 'audio' | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const kind = useSettings((s) => s.download);
  const busy = progress !== undefined;
  const audioOk = !video.videoType || /mp4|m4v|quicktime/i.test(video.videoType);
  const run = async (what: 'video' | 'audio') => {
    setSaved(null);
    setProgress(null);
    const done = await (what === 'video' ? downloadVideo : startSave)(
      { what, ...video.videoRef, title: video.title, size: video.fileSize ?? undefined, mimeType: video.videoType, listing: { name: video.name, metadataId: video.metadataId }, open: watchPath(video.name, video.metadataId) },
      { onProgress: (p) => !gone.current && setProgress(p) },
    );
    if (gone.current) return;
    setProgress(undefined);
    if (done === 'saved') setSaved(what);
  };
  const label = busy ? (progress != null ? `${Math.round(progress * 100)}%` : 'Saving…') : saved ? 'Downloaded' : 'Download';
  const icon = busy ? <Loader2 className="spin" /> : saved ? <Check /> : <Download />;
  const tip = !ready ? 'Available once the video has loaded' : saved ? `${saved === 'audio' ? 'The sound is' : 'The video is'} saved on this device · Press to save it again` : undefined;
  // While it saves the button keeps the focus (it is only marked unavailable, and a press does
  // nothing), so a keyboard user keeps their place, and the end is read out to screen readers (a
  // failure is, in its message). On a phone the label keeps the width of its longest wording
  // (lite.css), so the buttons beside it do not move as it changes.
  const text = (
    <span className="dl-label">
      <span>{label}</span>
    </span>
  );
  const said = (
    <span className="sr-only" role="status">
      {saved ? (saved === 'audio' ? 'Sound downloaded' : 'Video downloaded') : ''}
    </span>
  );
  if (kind !== 'ask' || !audioOk) {
    const what = kind === 'audio' && audioOk ? 'audio' : 'video';
    return (
      <>
        <Button
          size="sm"
          icon={icon}
          className={clsx(saved && 'on')}
          disabled={!ready}
          aria-disabled={busy || undefined}
          data-tip={tip ?? (what === 'audio' ? 'Save the sound as .m4a' : `Save the video file${video.fileSize ? ` (${bytes(video.fileSize)})` : ''}`)}
          onClick={() => {
            if (!busy) void run(what);
          }}
        >
          {text}
        </Button>
        {said}
      </>
    );
  }
  return (
    <>
      <Menu
        trigger={(open) => (
          <Button
            size="sm"
            icon={icon}
            className={clsx(saved && 'on')}
            disabled={!ready}
            aria-disabled={busy || undefined}
            data-tip={tip}
            onClick={() => {
              if (!busy) open();
            }}
          >
            {text}
          </Button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<Film />}
              onClick={() => {
                close();
                void run('video');
              }}
            >
              Video{video.fileSize ? ` · ${bytes(video.fileSize)}` : ''}
            </MenuItem>
            <MenuItem
              icon={<Music />}
              onClick={() => {
                close();
                void run('audio');
              }}
            >
              Audio only · .m4a
            </MenuItem>
          </>
        )}
      </Menu>
      {said}
    </>
  );
}

/**
 * Follow (host) the channel on this node, or stop. The node's follow list is read only once the
 * menu is open, and only when signed in (Hub asks before an app reads it).
 */
function FollowItem({ name, close }: { name: string; close: () => void }) {
  const session = useSession();
  const followed = useFollowed();
  const follow = useFollow();
  if (!session) return null;
  const known = followed.data !== undefined;
  const on = known && followed.data!.some((n) => n.toLowerCase() === name.toLowerCase());
  return (
    <MenuItem
      icon={on ? <Check /> : <HardDrive />}
      onClick={() => {
        close();
        if (known && !follow.isPending) follow.mutate({ name, follow: !on });
      }}
    >
      {!known ? 'Checking what your node hosts…' : on ? 'Stop hosting (unfollow)' : 'Host on my node (follow)'}
    </MenuItem>
  );
}

/** The video's link and the moment playing, for More's "Copy video link at m:ss". */
interface MomentLink {
  name: string;
  metadataId: string;
  time: () => number;
}

/** "Copy video link at m:ss": the link that opens the video at the moment playing, once 1 s or more has played. */
function MomentLinkItem({ link, close }: { link: MomentLink; close: () => void }) {
  const at = link.time();
  if (at < 1) return null;
  return (
    <MenuItem
      icon={<Clock />}
      onClick={() => {
        close();
        copyAndSay(videoLink(link.name, link.metadataId, at), () => toast.success(`Link at ${duration(at)} copied`, 'It opens the video at this moment.'));
      }}
    >
      Copy video link at {duration(at)}
    </MenuItem>
  );
}

function MoreMenu({ video, mine, link }: { video: VideoDetail; mine: boolean; link: MomentLink }) {
  const openStudio = useUi((s) => s.openStudio);
  const hidden = useChannelHidden(video.name);
  const [opening, setOpening] = useState(false);
  const [watchNext, setWatchNext] = useState(false);
  const [genres, setGenres] = useState(false);
  // The editor gets the listing as it is on QDN now (the poster and every key included), not the cached copy.
  const edit = async () => {
    setOpening(true);
    try {
      const raw = await fetchRawVideoDocument(video.rowName, video.metadataId);
      openStudio({ kind: 'edit', video: { ...raw, id: video.metadataId, user: video.rowName, created: video.created, updated: video.updated } });
    } catch (e) {
      toast.fail('Could not open the editor', e);
    } finally {
      setOpening(false);
    }
  };
  return (
    <>
      <Menu trigger={(open) => <Button size="sm" icon={<MoreHorizontal />} loading={opening} onClick={open} aria-label="More" />}>
        {(close) => (
          <>
            <MomentLinkItem link={link} close={close} />
            {video.sourceUrl && (
              <MenuItem
                icon={<ExternalLink />}
                onClick={() => {
                  close();
                  openWebLink(video.sourceUrl!);
                }}
              >
                Copy the original link
              </MenuItem>
            )}
            <MenuItem
              icon={<Copy />}
              onClick={() => {
                close();
                copyAndSay(video.metadataId, () => toast.success('Video id copied'), 'Could not copy the video id');
              }}
            >
              Copy video id
            </MenuItem>
            <MenuItem
              icon={<Captions />}
              onClick={() => {
                close();
                openSubtitles({ name: video.rowName, metadataId: video.metadataId, title: video.title });
              }}
            >
              Subtitles…
            </MenuItem>
            {mine ? (
              <>
                <MenuItem
                  icon={<Pencil />}
                  onClick={() => {
                    close();
                    void edit();
                  }}
                >
                  Edit video
                </MenuItem>
                <MenuItem
                  icon={<Tags />}
                  onClick={() => {
                    close();
                    setGenres(true);
                  }}
                >
                  {isScreenCategory(video.category) ? 'Genres…' : 'Categories…'}
                </MenuItem>
                <MenuItem
                  icon={<ListPlus />}
                  onClick={() => {
                    close();
                    setWatchNext(true);
                  }}
                >
                  Watch next…
                </MenuItem>
                <MenuItem
                  icon={<Trash2 />}
                  danger
                  onClick={async () => {
                    close();
                    if (await deleteVideoFlow({ name: video.name, identifier: video.identifier, title: video.title })) {
                      closePlayer();
                      navigate(channelPath(video.name));
                    }
                  }}
                >
                  Delete from Q-Tube
                </MenuItem>
              </>
            ) : (
              <>
                <FollowItem name={video.name} close={close} />
                {hidden ? (
                  // Opened from a link although its channel is hidden.
                  <MenuItem
                    icon={<Eye />}
                    onClick={() => {
                      close();
                      showChannel(video.name);
                    }}
                  >
                    Show this channel again
                  </MenuItem>
                ) : (
                  <MenuItem
                    icon={<EyeOff />}
                    onClick={() => {
                      close();
                      hideChannel(video.name);
                      closePlayer();
                      navigate('/');
                    }}
                  >
                    Hide this channel
                  </MenuItem>
                )}
              </>
            )}
          </>
        )}
      </Menu>
      {watchNext && (
        <Suspense fallback={null}>
          <WatchNextDialog name={video.rowName} metadataId={video.metadataId} title={video.title} onClose={() => setWatchNext(false)} />
        </Suspense>
      )}
      {genres && (
        <Suspense fallback={null}>
          <GenresDialog name={video.rowName} metadataId={video.metadataId} title={video.title} onClose={() => setGenres(false)} />
        </Suspense>
      )}
    </>
  );
}

const SideItem = memo(function SideItem({ v, showChannel, head, onOpen }: { v: UpItem; showChannel?: boolean; head?: string | null; onOpen?: (v: UpItem) => void }) {
  const [ref, visible] = useVisible<HTMLAnchorElement>('300px');
  const { data: card } = useCard(v.name, v.metadataId, visible);
  return (
    <>
      {head && <div className="side-sep upnext-picked">{head}</div>}
      <Link
        ref={ref}
        to={watchPath(v.name, v.metadataId)}
        className={clsx('side-item', v.picked && 'picked')}
        onClick={(e) => {
          markTransition(e.currentTarget.querySelector('.vthumb'));
          if (onOpen && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
            e.preventDefault();
            onOpen(v);
          }
        }}
      >
        <Thumb name={v.name} metadataId={v.metadataId} visible={visible} hoverable extracts={card?.extracts ?? 0} durationSec={card?.duration} />
        <div style={{ minWidth: 0 }}>
          <div className="t clamp-2">{card?.title || v.title}</div>
          <div className="faint mt-4 like-meta" style={{ fontSize: 12 }}>
            {showChannel && <span className="truncate">{v.name}</span>}
            {v.created ? <span>{timeAgo(v.created)}</span> : null}
            <LikeCount v={v} sep={showChannel || Boolean(v.created)} />
            <CommentCount v={v} sep={showChannel || Boolean(v.created)} />
          </div>
        </div>
      </Link>
    </>
  );
});

function SideSkeleton() {
  return (
    <div className="side-list">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="side-item">
          <Skeleton style={{ aspectRatio: '16/9', height: 'auto' }} r={11} />
          <div className="col gap-8">
            <Skeleton h={12} />
            <Skeleton h={10} w="50%" />
          </div>
        </div>
      ))}
    </div>
  );
}
