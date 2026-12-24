import { QueryClient, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as cm from './comments';
import { isGoneError, onGone, useCheckWhenShown, useKeep } from './gone';
import * as svc from './service';
import { buildTaste, ensureKeys, keysKnown, rankTrending, videoKey, type RecoContext } from './recommend';
import { onSubscriptionsChanged, startSync } from './sync';
import { confirmDialog, toast, useSettings } from './store';
import type { ChannelInfo, CommentThread, FeedQuery, HistoryEntry, LibraryVideo, LikeSummary, LikeType, PlaylistCard, QComment, SuperLike, VideoRefInput } from './types';
import { useHiddenKeys, useHiddenNames } from './hidden';
import { dropHidden, isHiddenName } from './hiddenNames.ts';
import { onePerChannel } from './onePerChannel.ts';
import { keptPlaces } from './playlistOrder.ts';
import { keepStable } from './stableList.ts';
import { placeState, type PlaceState } from './startPlace.ts';
import { watchedOf } from './watched.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 60_000, gcTime: 15 * 60_000 },
  },
});

export const qk = {
  feed: (q: Omit<FeedQuery, 'before'>) => ['feed', q] as const,
  card: (name: string, metadataId: string) => ['card', name, metadataId] as const,
  poster: (name: string, metadataId: string) => ['poster', name, metadataId] as const,
  video: (name: string, id: string) => ['video', name, id.replace(/_metadata$/, '')] as const,
  channel: (name: string) => ['channel', name.toLowerCase()] as const,
  followed: ['followed'] as const,
  subs: ['subs'] as const,
  likes: (name: string, metadataId: string) => ['likes', name, metadataId] as const,
  comments: (subject: string) => ['comments', subject] as const,
  superlikes: (name: string, metadataId: string) => ['superlikes', name, metadataId] as const,
  history: ['history'] as const,
  lists: ['lists'] as const,
  playlist: (name: string, id: string) => ['playlist', name, id] as const,
};

// ---------------------------------------------------------------- account

/** Told on sign-in and when the active name changes. */
const onSessionOrName = (cb: () => void) => {
  const a = svc.onSessionChange(cb);
  const b = svc.onActiveNameChange(cb);
  return () => {
    a();
    b();
  };
};

export function useSession() {
  return useSyncExternalStore(onSessionOrName, svc.currentSession);
}

/** False while the account at start is still being read (svc.accountKnown). */
export function useAccountKnown(): boolean {
  return useSyncExternalStore(svc.onAccountKnown, svc.accountKnown);
}

/** The name new comments, likes, Revs and publishes use. */
export function useActiveName(): string | null {
  const s = useSession();
  return s ? s.activeName || s.primaryName || s.names[0] || null : null;
}

/** Your names in the order a name switch lists them: the ones used last (at most five). */
export function useRecentNames(): string[] {
  const s = useSession();
  return useMemo(() => (s ? svc.recentNames() : []), [s]);
}

/** Switch the active name (remembered per account). Throws for a name the account does not own. */
export function useSetActiveName(): (name: string) => void {
  return svc.setActiveName;
}

/** Per-account data reloads when the account changes. */
export function useSessionReset() {
  const qc = useQueryClient();
  useEffect(
    () =>
      svc.onSessionChange(() => {
        for (const key of [qk.history, qk.lists, qk.subs, qk.followed]) void qc.invalidateQueries({ queryKey: key });
        void qc.invalidateQueries({ queryKey: ['likes'] });
        void qc.invalidateQueries({ queryKey: ['channel'] });
      }),
    [qc],
  );
  // Likes, comments and Super Likes say which are yours: they follow the active name.
  useEffect(
    () =>
      svc.onActiveNameChange(() => {
        for (const key of [['likes'], ['comments'], ['superlikes']]) void qc.invalidateQueries({ queryKey: key });
      }),
    [qc],
  );
  // Subscriptions changed on another device: show them here too.
  useEffect(() => {
    startSync();
    return onSubscriptionsChanged(() => {
      void qc.invalidateQueries({ queryKey: qk.subs });
      void qc.invalidateQueries({ queryKey: ['channel'] });
    });
  }, [qc]);
}

// ---------------------------------------------------------------- feeds and cards

export function useFeed(q: Omit<FeedQuery, 'before'>, enabled = true) {
  const hidden = useHiddenNames();
  const keep = useKeep();
  const r = useInfiniteQuery({
    queryKey: qk.feed(q),
    queryFn: ({ pageParam }) => svc.feed({ ...q, before: pageParam ?? undefined, limit: q.limit ?? 24 }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled,
    staleTime: 90_000,
  });
  // The same array until the pages, the hidden list or what is known deleted change, so lists built from it can be memoized.
  const { items, dry } = useMemo(() => {
    const lower = hidden.map((h) => h.toLowerCase());
    const pages = (r.data?.pages ?? []).map((p) => p.items.filter((v) => !lower.includes(v.name.toLowerCase()) && keep(v.name, v.metadataId)));
    return q.mix ? onePerChannel(pages) : { items: pages.flat(), dry: false };
  }, [r.data, hidden, keep, q.mix]);
  return { ...r, items, hasNextPage: r.hasNextPage && !dry };
}

/**
 * A listing the node has not fetched yet: asked for again after about 5, 10, 20, 40 and 60 s, and on
 * the next page. One its publisher deleted is not asked for again. The same for comments that did not load.
 */
const untilListed = ({ state: s }: { state: { data: unknown; error: unknown; errorUpdateCount: number } }) =>
  s.data === undefined && !isGoneError(s.error) && s.errorUpdateCount > 0 && s.errorUpdateCount <= 5 ? Math.min(60_000, 2500 * 2 ** s.errorUpdateCount) : false;
const notGone = (n: number, e: unknown) => !isGoneError(e) && n < 1;

/**
 * A card's details. `check`: the card is of a list made on this device (history, saved lists, a
 * playlist, Trending's week, Super Likes, notes), which no search answer brought: it also asks,
 * once an hour, whether its publisher deleted it.
 */
export function useCard(name: string, metadataId: string, enabled: boolean, check = false) {
  useCheckWhenShown(name, metadataId, enabled && check);
  return useQuery({ queryKey: qk.card(name, metadataId), queryFn: () => svc.card(name, metadataId), enabled, refetchInterval: untilListed, retry: notGone, staleTime: Infinity, gcTime: 30 * 60_000 });
}

export function usePoster(name: string, metadataId: string, enabled: boolean) {
  return useQuery({ queryKey: qk.poster(name, metadataId), queryFn: () => svc.poster(name, metadataId), enabled, refetchInterval: untilListed, retry: notGone, staleTime: Infinity, gcTime: 30 * 60_000 });
}

export function useExtracts(name: string, metadataId: string, enabled: boolean) {
  return useQuery({ queryKey: ['extracts', name, metadataId], queryFn: () => svc.extracts(name, metadataId), enabled, staleTime: Infinity });
}

export function prefetchVideo(name: string, identifier: string): void {
  void queryClient.prefetchQuery({ queryKey: qk.video(name, identifier), queryFn: () => svc.video(name, identifier), staleTime: 5 * 60_000 });
}

/** While a video plays, have the node fetch the next one so it starts at once. */
export function warmNext(name: string, identifier: string): void {
  void queryClient
    .fetchQuery({ queryKey: qk.video(name, identifier), queryFn: () => svc.video(name, identifier), staleTime: 5 * 60_000 })
    .then((v) => svc.warmVideo(v.videoRef))
    .catch(() => undefined);
}

export function useVideo(name: string, identifier: string, enabled = true) {
  return useQuery({ queryKey: qk.video(name, identifier), queryFn: () => svc.video(name, identifier), staleTime: 5 * 60_000, retry: (n, e) => !isGoneError(e) && n < 2, enabled });
}

// Found deleted anywhere: its cached details, poster and frames go (the lists have let it go
// already), and playlist cards count their videos again.
onGone((marks) => {
  const videos = new Set(marks.filter((m) => m.kind === 'video').map((m) => `${m.name.toLowerCase()}/${m.id}`));
  if (!videos.size) return;
  queryClient.removeQueries({ predicate: (q) => {
    const [kind, name, id] = q.queryKey as unknown[];
    if (typeof name !== 'string' || typeof id !== 'string') return false;
    const k = name.toLowerCase();
    if (kind === 'card' || kind === 'poster' || kind === 'extracts') return videos.has(`${k}/${id}`);
    return kind === 'video' && videos.has(`${k}/${id.endsWith('_metadata') ? id : `${id}_metadata`}`) && q.state.status !== 'pending';
  } });
  void queryClient.invalidateQueries({ queryKey: ['plsum'] });
});

export function usePlaylists(q: { query?: string; names?: string[] }, enabled = true) {
  return useQuery({ queryKey: ['playlists', q], queryFn: () => svc.playlists({ ...q, limit: 30 }), enabled, staleTime: 2 * 60_000 });
}

/** A playlist card's picture, exact count and kind (read once the card is near the screen). */
export function usePlaylistSummary(card: Pick<PlaylistCard, 'name' | 'identifier' | 'created' | 'updated'> | null, visible: boolean) {
  const stamp = card ? (card.updated ?? card.created) : 0;
  return useQuery({
    queryKey: ['plsum', card?.name ?? '', card?.identifier ?? '', stamp],
    queryFn: () => svc.playlistSummary(card!.name, card!.identifier, stamp),
    enabled: Boolean(card) && visible,
    // No picture although there is a first video: its listing may only be late.
    staleTime: (q) => (q.state.data && !q.state.data.image && q.state.data.first ? 60_000 : Infinity),
    gcTime: 30 * 60_000,
    retry: 1,
  });
}

export function usePlaylist(name: string, id: string) {
  return useQuery({ queryKey: qk.playlist(name, id), queryFn: () => svc.playlist(name, id), staleTime: 5 * 60_000 });
}

/**
 * A playlist as it plays (`pl`): someone else's without the videos of channels you hid, your own
 * whole. `listed` is every video it lists; `at` the listed place of each video of `pl` (null when
 * none is left out): links use those places (lib/playlistOrder.ts).
 */
export function useShownPlaylist(name: string, id: string) {
  const q = usePlaylist(name, id);
  const hide = useHiddenKeys();
  const session = useSession();
  const listed = q.data;
  const { pl, at } = useMemo(() => {
    if (!listed || session?.names.some((n) => n.toLowerCase() === listed.name.toLowerCase())) return { pl: listed, at: null };
    const at = keptPlaces(listed.videos, (v) => !isHiddenName(hide, v.name));
    return at ? { pl: { ...listed, videos: at.map((i) => listed.videos[i]) }, at } : { pl: listed, at };
  }, [listed, hide, session]);
  return { ...q, listed, pl, at };
}

// ---------------------------------------------------------------- playlists you make and save

const CHANNEL_PLAYLISTS_PAGE = 30;

/** A channel's playlists, newest first, 30 at a time ("Load more"). */
export function useChannelPlaylists(name: string, enabled = true) {
  const r = useInfiniteQuery({
    queryKey: ['playlists', 'channel', name.toLowerCase()],
    queryFn: ({ pageParam }) => svc.playlistPage({ names: [name], limit: CHANNEL_PLAYLISTS_PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: enabled && Boolean(name),
    staleTime: 2 * 60_000,
  });
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (r.data?.pages.flatMap((p) => p.items) ?? []).filter((p) => {
      const k = `${p.name.toLowerCase()}/${p.identifier}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [r.data]);
  return { ...r, items };
}

/** The playlists of all your names (Save to playlist), the one changed last first. */
export function useMyPlaylists(enabled: boolean) {
  const s = useSession();
  const names = s?.names ?? [];
  return useQuery({
    queryKey: ['playlists', 'mine', s?.address ?? '', names.join('|')],
    queryFn: async () => (await svc.playlists({ names, limit: 200 })).sort((a, b) => (b.updated ?? b.created) - (a.updated ?? a.created)),
    enabled: enabled && names.length > 0,
    staleTime: 60_000,
  });
}

/** Playlists saved in your lists (this device). */
export function useSavedPlaylists() {
  const s = useSession();
  return useQuery({ queryKey: [...qk.lists, 'playlists', s?.address ?? 'anonymous'], queryFn: () => svc.savedPlaylists(), staleTime: Infinity });
}

export function useToggleSavedPlaylist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ listId = svc.WATCH_LATER, playlist, on }: { listId?: string; playlist: { name: string; identifier: string; title: string; created?: number | null }; on?: boolean }) => svc.toggleSavedPlaylist(listId, playlist, on),
    onSuccess: (added) => {
      void qc.invalidateQueries({ queryKey: qk.lists });
      toast.info(added ? 'Playlist saved' : 'Playlist removed from Saved', added ? 'Find it under Saved.' : undefined);
    },
    onError: (err) => toast.fail('Could not update the list', err),
  });
}

/** A playlist was published or deleted: lists, its page and its card read it again. */
export function playlistChanged(name: string, identifier: string): void {
  const lower = name.toLowerCase();
  void queryClient.invalidateQueries({ queryKey: ['playlists'] });
  void queryClient.invalidateQueries({ predicate: (q) => (q.queryKey[0] === 'playlist' || q.queryKey[0] === 'plsum' || q.queryKey[0] === 'playlist-now') && String(q.queryKey[1]).toLowerCase() === lower && q.queryKey[2] === identifier });
}

/** Delete one of your playlists after asking. Resolves true once it is done. */
export async function deletePlaylistFlow(p: { name: string; identifier: string; title?: string }): Promise<boolean> {
  const r = await confirmDialog({
    title: 'Delete this playlist?',
    body: `“${p.title || p.identifier}” on ${p.name} is replaced by an empty placeholder, which is how Q-Tube deletes. Videos stay on Q-Tube: only the list goes. This costs one small publish fee.`,
    confirmLabel: 'Delete playlist',
    tone: 'danger',
  });
  if (!r.ok) return false;
  try {
    await svc.inPlaylistOrder(p.name, p.identifier, () => svc.deletePlaylist(p.name, p.identifier));
    toast.success('Playlist deleted', 'It can take a few minutes to disappear everywhere.');
    playlistChanged(p.name, p.identifier);
    return true;
  } catch (e) {
    toast.fail('Could not delete the playlist', e);
    return false;
  }
}

export function useRecentSuperlikes(enabled: boolean) {
  return useQuery({ queryKey: ['recent-superlikes'], queryFn: () => svc.recentSuperlikeRows(24), enabled, staleTime: 5 * 60_000 });
}

/** Super Like listings, newest first, a page of `size` at a time (the Super Likes page). */
export function useSuperlikePages(size: number) {
  const r = useInfiniteQuery({
    queryKey: ['recent-superlikes', 'pages', size],
    queryFn: ({ pageParam }) => svc.superlikeRows(size, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) => (last.more ? offset + last.read : undefined),
    staleTime: 5 * 60_000,
  });
  // One listed again on the next page (a newer one came in meanwhile) shows once.
  const rows = useMemo(() => {
    if (!r.data) return undefined;
    const seen = new Set<string>();
    return r.data.pages.flatMap((p) => p.rows).filter((row) => {
      const k = `${row.name}/${row.identifier}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [r.data]);
  return { ...r, rows };
}

export interface SuperlikeGroup {
  key: string;
  video: { name: string; metadataId: string };
  /** QORT sent for this video, all Super Likes together. */
  total: number;
  /** Newest first. */
  likes: SuperLike[];
}

/**
 * Recent Super Likes, each checked against its payment, grouped by the video they were for
 * (newest first), without those sent by or to channels you hid. `pending` stays true while some
 * are still being checked.
 */
export function useSuperlikeGroups(rows: { name: string; identifier: string }[] | undefined) {
  const keep = useKeep();
  const hide = useHiddenKeys();
  return useQueries({
    queries: (rows ?? []).map((row) => ({
      queryKey: ['superlike', row.name, row.identifier],
      queryFn: () => svc.resolveSuperlike(row as Parameters<typeof svc.resolveSuperlike>[0]),
      staleTime: Infinity,
      gcTime: 30 * 60_000,
    })),
    combine: (results) => {
      const groups = new Map<string, SuperlikeGroup>();
      for (const r of results) {
        const s = r.data;
        // A video its publisher deleted: its Super Likes are not shown.
        if (!s?.video || !keep(s.video.name, s.video.metadataId)) continue;
        if (isHiddenName(hide, s.video.name) || isHiddenName(hide, s.name)) continue;
        const key = `${s.video.name.toLowerCase()}/${s.video.metadataId}`;
        const g = groups.get(key) ?? { key, video: s.video, total: 0, likes: [] };
        g.total += s.amount;
        g.likes.push(s);
        groups.set(key, g);
      }
      const list = [...groups.values()];
      for (const g of list) g.likes.sort((a, b) => b.created - a.created);
      list.sort((a, b) => b.likes[0].created - a.likes[0].created);
      return { groups: list, pending: results.some((r) => r.isPending) };
    },
  });
}

// ---------------------------------------------------------------- recommendations

/** Likes and comments on recent videos, from two searches that are the same for everyone. */
export function useEngagement(enabled = true) {
  return useQuery({ queryKey: ['engagement'], queryFn: () => svc.engagement(), enabled, staleTime: 20 * 60_000, gcTime: 60 * 60_000, retry: 1, retryDelay: 3000 });
}

/** Everything published on Q-Tube in the last week (kept on this device, topped up). */
export function useRecentVideos(enabled = true) {
  return useQuery({ queryKey: ['recent-videos'], queryFn: () => svc.recentVideos(), enabled, staleTime: 5 * 60_000, gcTime: 60 * 60_000, retry: 1, retryDelay: 3000 });
}

/** What the recommendations need: your taste (from this device) and the public signals. */
export function useRecoContext(): { ready: boolean; ctx: RecoContext } {
  const personal = useSettings((s) => s.personalRecs && s.keepHistory);
  const history = useHistory();
  const { names } = useFeedNames();
  const engagement = useEngagement();
  const recent = useRecentSuperlikes(true);
  const { groups } = useSuperlikeGroups(recent.data);
  // The clock moves in ten-minute steps so the order does not shift while you look at it.
  const [now] = useState(() => Math.floor(Date.now() / 600_000) * 600_000);
  const taste = useMemo(() => buildTaste(history.data ?? [], names, personal, now), [history.data, names, personal, now]);
  const ctx = useMemo<RecoContext>(() => {
    const superQort = new Map<string, number>();
    const superNames = new Map<string, string>();
    const superHeat = new Map<string, number>();
    for (const g of groups) {
      const k = videoKey(g.video);
      superQort.set(k, g.total);
      superNames.set(k, g.video.name);
      // Like a reaction, a Super Like counts less with age (half after two days, gone after a week); more QORT counts a little more.
      let heat = 0;
      for (const l of g.likes) {
        const days = (now - l.created) / 86_400_000;
        if (days < 7) heat += 0.5 ** (Math.max(days, 0) / 2) * (0.6 + 0.3 * Math.log1p(l.amount));
      }
      if (heat > 0) superHeat.set(k, heat);
    }
    return { taste, engagement: engagement.data ?? null, superQort, superNames, superHeat, now };
  }, [taste, engagement.data, groups, now]);
  return { ready: !history.isPending && !engagement.isPending, ctx };
}

/** True once the engagement keys of these videos are known (worked out on the side). */
export function useEngagementKeys(items: { name: string; metadataId: string; created?: number | null }[]): boolean {
  const [, bump] = useState(0);
  const ready = keysKnown(items);
  useEffect(() => {
    if (ready) return;
    let live = true;
    void ensureKeys(items).then(() => live && bump((n) => n + 1));
    return () => {
      live = false;
    };
  }, [items, ready]);
  return ready;
}

/** False until `ms` after the component first showed: lets the main list load first. */
function useAfter(ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setDone(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return done;
}

/**
 * Trending on Q-Tube this week, as cards: the `limit` hottest, at most 2 per channel. `soon`: no
 * feed to wait for (the Trending page). `error`: the week's search failed and nothing was kept
 * from it, so the list is unknown, not empty.
 */
export function useTrending(enabled = true, limit = 12, soon = false) {
  const hidden = useHiddenNames();
  const keep = useKeep();
  // The week's list is the biggest search (a few hundred KB the first time): on Home it waits for the feed.
  const later = useAfter(1500);
  const recent = useRecentVideos(enabled && (soon || later));
  const { ready, ctx } = useRecoContext();
  // Ranked again whenever your history changes (every few seconds while a video plays): the cards
  // that stay the same keep their objects, so they are not drawn again.
  const last = useRef<{ name: string; identifier: string; metadataId: string; title: string; created: number | null }[] | undefined>(undefined);
  const items = useMemo(() => {
    if (!recent.data || !ready) return [];
    const next = rankTrending(
      recent.data.filter((v) => keep(v.name, v.metadataId)),
      ctx,
      hidden,
      limit,
    ).map((t) => ({
      name: t.name,
      identifier: svc.videoIdOf(t.metadataId),
      metadataId: t.metadataId,
      title: svc.titleHint(t.name, t.metadataId) ?? svc.prettyTitle(t.metadataId),
      created: t.created,
    }));
    // Only the objects' identity is carried over, so a render React drops costs nothing but that.
    // eslint-disable-next-line react-hooks/refs
    return (last.current = keepStable(last.current, next, (v) => `${v.name}/${v.metadataId}`));
  }, [recent.data, ready, ctx, hidden, limit, keep]);
  return { items, loading: enabled && !recent.isError && (recent.isPending || !ready), error: recent.isError && !recent.data ? recent.error : null, fetching: recent.isFetching };
}

/** The node's progress with a file; polls until it is ready. */
export function useResourceStatus(ref: { service: string; name: string; identifier: string } | null) {
  const q = useQuery({
    queryKey: ['status', ref?.service, ref?.name, ref?.identifier],
    queryFn: async () => {
      const r = ref!;
      const key = ['status', r.service, r.name, r.identifier];
      const s = await svc.status(r.service, r.name, r.identifier, false);
      if (s.status === 'READY' || s.status === 'NOT_PUBLISHED') return s;
      svc.startDownload(r.service, r.name, r.identifier);
      // The build runs on the side; when it reports READY the player starts without waiting for the next poll.
      void svc
        .buildStatus(r.service, r.name, r.identifier)
        .then((b) => {
          if (b.status === 'READY') queryClient.setQueryData(key, b);
        })
        .catch(() => undefined);
      return s;
    },
    enabled: Boolean(ref),
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      if (s === 'READY' || s === 'NOT_PUBLISHED') return false;
      return query.state.dataUpdateCount > 20 ? 3000 : 1500;
    },
    // Keeps waiting for the file while the app is in the background (the next video in a queue).
    refetchIntervalInBackground: true,
    staleTime: 0,
    gcTime: 60_000,
  });
  return q;
}

// ---------------------------------------------------------------- channels, follows, subscriptions

export function useChannel(name: string) {
  return useQuery({ queryKey: qk.channel(name), queryFn: () => svc.channel(name), staleTime: 5 * 60_000, enabled: Boolean(name) });
}

export function useChannelDescription(name: string) {
  return useQuery({ queryKey: ['chdesc', name.toLowerCase()], queryFn: () => svc.channelDescription(name), staleTime: 10 * 60_000 });
}

/** Save (or, with empty text, remove) your channel's description. Resolves false when nothing changed. */
export function useSaveChannelDescription(name: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => svc.saveChannelDescription(name, text),
    onSuccess: (_published, text) => {
      const description = text.trim() || null;
      qc.setQueryData<ChannelInfo>(qk.channel(name), (c) => (c ? { ...c, description } : c));
      qc.setQueryData(['chdesc', name.toLowerCase()], description);
    },
  });
}

export function useFollowed() {
  const s = useSession();
  return useQuery({ queryKey: qk.followed, queryFn: () => svc.followedNames().catch(() => [] as string[]), staleTime: 5 * 60_000, enabled: Boolean(s) });
}

export function useSubscriptions() {
  const s = useSession();
  return useQuery({ queryKey: [...qk.subs, s?.address ?? 'anonymous'], queryFn: () => svc.subscriptions(), staleTime: Infinity });
}

/**
 * Channels on your Subscriptions page and in the side bar: subscribed + followed, not the ones you
 * hid (`hidden`: how many of them are left out). `loading` until the account at start, your
 * subscriptions and the channels your node follows are all read, so "no subscriptions" is never
 * said too early, and a list made from them is asked for once, with every channel in it.
 */
export function useFeedNames() {
  const known = useAccountKnown();
  const subs = useSubscriptions();
  const followed = useFollowed();
  const hide = useHiddenKeys();
  const { names, hidden } = useMemo(() => {
    const all = [...new Map([...(subs.data ?? []), ...(followed.data ?? [])].map((n) => [n.toLowerCase(), n])).values()];
    const names = dropHidden(all, hide, (n) => n);
    return { names, hidden: all.length - names.length };
  }, [subs.data, followed.data, hide]);
  return { names, hidden, loading: !known || subs.isLoading || followed.isLoading };
}

export function useSubscribe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, on }: { name: string; on: boolean }) => svc.setSubscribed(name, on),
    onMutate: (v) => {
      // The button flips at once; the channel reloads after.
      qc.setQueryData<ChannelInfo>(qk.channel(v.name), (c) => (c ? { ...c, subscribed: v.on } : c));
    },
    onSuccess: (_list, v) => {
      void qc.invalidateQueries({ queryKey: qk.subs });
      void qc.invalidateQueries({ queryKey: qk.channel(v.name) });
      toast.success(v.on ? `Subscribed to ${v.name}` : `Unsubscribed from ${v.name}`, v.on ? `Their new videos show under ${matchMedia('(max-width: 760px)').matches ? 'Subs' : 'Subscriptions'}.` : undefined);
    },
    onError: (err, v) => {
      void qc.invalidateQueries({ queryKey: qk.channel(v.name) });
      toast.fail('Could not update your subscriptions', err);
    },
  });
}

export function useFollow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ name, follow }: { name: string; follow: boolean }) => {
      if (follow) {
        const r = await confirmDialog({
          title: `Host ${name}’s content on your node?`,
          body: 'Following a name makes your Qortal node keep a copy of everything it publishes, which helps others watch it and makes its videos load instantly for you. It uses disk space. To only see new videos, Subscribe instead.',
          confirmLabel: 'Follow and host',
        });
        if (!r.ok) return false;
      }
      await svc.setFollow(name, follow);
      return true;
    },
    onSuccess: (done, v) => {
      if (!done) return;
      void qc.invalidateQueries({ queryKey: qk.followed });
      void qc.invalidateQueries({ queryKey: qk.channel(v.name) });
      toast.success(v.follow ? `Following ${v.name}` : `Stopped following ${v.name}`);
    },
    onError: (err) => toast.fail('Could not update follows', err),
  });
}

// ---------------------------------------------------------------- likes

export function useLikes(v: VideoRefInput | null) {
  return useQuery({ queryKey: qk.likes(v?.name ?? '', v?.metadataId ?? ''), queryFn: () => svc.likes(v!), enabled: Boolean(v), staleTime: 2 * 60_000 });
}

/** The likes after your own reaction: the number and the names change together. */
function reacted(d: LikeSummary, name: string, type: LikeType): LikeSummary {
  const likers = d.likers.filter((l) => l.name.toLowerCase() !== name.toLowerCase());
  if (type === 'LIKE') likers.unshift({ name, at: Date.now() });
  return { ...d, mine: type, likers, likes: likers.length, dislikes: Math.max(0, d.dislikes - (d.mine === 'DISLIKE' ? 1 : 0) + (type === 'DISLIKE' ? 1 : 0)) };
}

export function useLike(v: VideoRefInput | null) {
  const qc = useQueryClient();
  const name = useActiveName();
  const key = qk.likes(v?.name ?? '', v?.metadataId ?? '');
  return useMutation({
    mutationFn: (type: LikeType) => svc.like(v!, type),
    // The key goes along: on a series' page another episode can be open by the time Hub answers.
    onMutate: async (type) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<LikeSummary>(key);
      if (prev && name) qc.setQueryData<LikeSummary>(key, reacted(prev, name, type));
      return { prev, key };
    },
    onSuccess: (_d, _t, ctx) => void qc.invalidateQueries({ queryKey: ctx.key }),
    onError: (err, _t, ctx) => {
      if (ctx) qc.setQueryData(ctx.key, ctx.prev);
      toast.fail('Could not save your like', err);
    },
  });
}

// ---------------------------------------------------------------- comments

const commentsKey = (t: CommentThread | null) => [...qk.comments(t?.subject ?? ''), t?.commentsId ?? '', t?.created ?? '', (t?.also ?? []).map((x) => x.subject).join('\n\n')] as const;

export function useComments(t: CommentThread | null) {
  return useQuery({ queryKey: commentsKey(t), queryFn: () => cm.comments(t!), enabled: Boolean(t), staleTime: 60_000, refetchInterval: untilListed });
}

/** The whole text of a comment whose listing has only its start, or nothing. */
export function useCommentText(c: QComment) {
  return useQuery({ queryKey: ['comment-text', c.service, c.name, c.identifier, c.updated ?? c.created], queryFn: () => cm.commentText(c), enabled: c.more, staleTime: Infinity, retry: 2 });
}

/** Shows a comment as it is now, sent or taken back from here, in every list that has it. */
function showSent(identifier: string): void {
  for (const { queryKey, state } of queryClient.getQueryCache().findAll({ queryKey: ['comments'] })) {
    const data = cm.threadNow(queryKey[1] as string, identifier);
    // No newer for it: the list is read from the node again when it would have been.
    if (data) queryClient.setQueryData(queryKey, data, { updatedAt: state.dataUpdatedAt });
  }
}

/**
 * Post, answer or change a comment. It shows at once, and says there itself when it was not
 * published. Gives back its identifier, or null when it cannot be sent at all.
 */
export function sendComment(t: CommentThread, v: cm.CommentDraft): string | null {
  const fail = (err: unknown) => toast.fail(v.edit ? 'Could not change the comment' : 'Could not post the comment', err);
  try {
    const { identifier, done } = cm.postComment(t, v);
    showSent(identifier);
    void done
      .then(() => toast.success(v.edit ? 'Comment updated' : v.replyTo ? 'Reply posted' : 'Comment posted', 'Others see it within a minute or so.'), fail)
      .finally(() => showSent(identifier));
    return identifier;
  } catch (err) {
    fail(err);
    return null;
  }
}

/** Take back a comment (or a change of one) that was not published. */
export function discardComment(c: QComment): void {
  cm.discardUnsent(c);
  showSent(c.identifier);
}

/** Delete one of your comments after asking. */
export async function deleteCommentFlow(t: CommentThread, c: QComment): Promise<void> {
  const { ok } = await confirmDialog({
    title: 'Delete this comment?',
    body: 'It disappears here and in every app that shows this conversation. Copies can stay on some Qortal nodes for a while. This costs one small publish fee.',
    confirmLabel: 'Delete comment',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    const done = cm.deleteComment(t, c);
    showSent(c.identifier);
    await done;
  } catch (e) {
    toast.fail('Could not delete the comment', e);
  }
  showSent(c.identifier);
}

// ---------------------------------------------------------------- Super Likes

/** Super Like lists that are only the newest hundred: the older ones are still being checked. */
const someSuperlikes = new WeakSet<SuperLike[]>();
/** Whether a video's Super Likes are still being read, past the newest hundred it shows already. */
export const superlikesComing = (q: { data?: SuperLike[]; isFetching: boolean }): boolean => q.isFetching && Boolean(q.data && someSuperlikes.has(q.data));

/** `load` false: only what something else on the page has loaded. */
export function useSuperlikes(v: VideoRefInput | null, load = true) {
  const key = qk.superlikes(v?.name ?? '', v?.metadataId ?? '');
  return useQuery({
    queryKey: key,
    // A video with hundreds shows its newest hundred once they are checked, not after all of them;
    // one that shows them all already (read again) keeps showing them until the new list is here.
    queryFn: () =>
      svc.superlikes(v!, (newest) => {
        if (queryClient.getQueryData(key) !== undefined) return;
        someSuperlikes.add(newest);
        queryClient.setQueryData(key, newest);
      }),
    enabled: load && Boolean(v),
    staleTime: 2 * 60_000,
  });
}

export function useSendSuperlike(v: VideoRefInput | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (x: { amount: number; comment: string; paid?: string | null; as?: string | null }) => svc.sendSuperlike({ ...v!, ...x }),
    onSuccess: (s) => {
      qc.setQueryData<SuperLike[]>(qk.superlikes(v!.name, v!.metadataId), (old) => [s, ...(old || [])]);
      void qc.invalidateQueries({ queryKey: ['balance'] });
    },
  });
}

export function useBalance(enabled: boolean) {
  const s = useSession();
  return useQuery({ queryKey: ['balance', s?.address], queryFn: () => svc.balance(), enabled: enabled && Boolean(s), staleTime: 60_000 });
}

/** While publishing waits for enough QORT, the balance is read again every half a minute. */
export function useBalanceWatch(on: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => void qc.invalidateQueries({ queryKey: ['balance'] }), 30_000);
    return () => window.clearInterval(t);
  }, [on, qc]);
}

// ---------------------------------------------------------------- library

const historyKey = () => [...qk.history, svc.currentSession()?.address ?? 'anonymous'];

/** Your watch history, without the videos their publishers deleted. */
export function useHistory() {
  const s = useSession();
  const keep = useKeep();
  const select = useCallback((list: HistoryEntry[]) => (list.every((h) => keep(h.name, h.metadataId)) ? list : list.filter((h) => keep(h.name, h.metadataId))), [keep]);
  return useQuery({ queryKey: [...qk.history, s?.address ?? 'anonymous'], queryFn: () => svc.history(), staleTime: 30_000, select });
}

/** The longest a video waits for the place it was left at: the host may be asking the viewer first, or never answer. */
const PLACE_WAIT_MS = 3000;
/** One wait is enough: the next video opened before the host answers starts at once. */
let placeWaited = false;

/** Whether the place a video was left at can be looked up yet: it is in the history of the account at start. */
export function usePlaceState(): PlaceState {
  const known = useAccountKnown();
  const { isFetched } = useHistory();
  const [waited, setWaited] = useState(placeWaited);
  const read = known && isFetched;
  useEffect(() => {
    if (read || waited) return;
    const t = window.setTimeout(() => {
      placeWaited = true;
      setWaited(true);
    }, PLACE_WAIT_MS);
    return () => clearTimeout(t);
    // Once the account is known, its history has the same time again: that is read from this device.
  }, [read, waited, known]);
  return placeState(known, isFetched, waited);
}

/**
 * How far you got in this video (lib/watched.ts): 0.01 to 1, or null. Off (null) with `on` false
 * and with Keep a watch history off. Every card reads the same history list, looks itself up in
 * one Map made per list, and draws again only when its own share changes: while a video plays its
 * history is written every 5 s, and only its card follows. A card that comes onto the page does
 * not read the history again; what plays keeps it up to date.
 */
export function useWatched(name: string, metadataId: string, on = true): number | null {
  const s = useSession();
  const keep = useSettings((x) => x.keepHistory);
  const live = on && keep;
  const select = useCallback((list: HistoryEntry[]) => watchedOf(list, name, metadataId), [name, metadataId]);
  const { data } = useQuery({ queryKey: [...qk.history, s?.address ?? 'anonymous'], queryFn: () => svc.history(), staleTime: 30_000, select, enabled: live, refetchOnMount: false });
  return live ? (data ?? null) : null;
}

/** Watch later and your saved lists, without the videos their publishers deleted (they stay in the list kept on this device). */
export function useSavedLists() {
  const s = useSession();
  const keep = useKeep();
  const select = useCallback(
    (lists: svc.SavedList[]) => (lists.every((l) => l.videos.every((v) => keep(v.name, v.metadataId))) ? lists : lists.map((l) => ({ ...l, videos: l.videos.filter((v) => keep(v.name, v.metadataId)) }))),
    [keep],
  );
  return useQuery({ queryKey: [...qk.lists, s?.address ?? 'anonymous'], queryFn: () => svc.savedLists(), staleTime: Infinity, select });
}

export function useWatchLater() {
  const lists = useSavedLists();
  return { ...lists, data: lists.data?.find((l) => l.id === svc.WATCH_LATER)?.videos };
}

export function useToggleSaved() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ listId = svc.WATCH_LATER, video, on }: { listId?: string; video: LibraryVideo & { created?: number | null }; on?: boolean }) => svc.toggleSaved(listId, video, on),
    onSuccess: (added, v) => {
      void qc.invalidateQueries({ queryKey: qk.lists });
      if ((v.listId ?? svc.WATCH_LATER) === svc.WATCH_LATER) toast.info(added ? 'Saved to Watch later' : 'Removed from Watch later');
    },
    onError: (err) => toast.fail('Could not update the list', err),
  });
}

let lastSent = 0;
/** Remember where you are in a video (at most every 5 s, and always when asked). */
export function saveProgress(v: LibraryVideo & { position: number; duration: number | null; created?: number | null; category?: number | null }, force = false): void {
  if (!useSettings.getState().keepHistory) return;
  const now = Date.now();
  if (!force && now - lastSent < 5000) return;
  lastSent = now;
  const key = historyKey();
  void svc
    .saveProgress(v)
    .then((entry) => {
      // Only the list it was saved in, and not before that was read: a list of one would pass for the whole history.
      queryClient.setQueryData<HistoryEntry[]>(key, (old) => old && [entry, ...old.filter((h) => !(h.name === entry.name && h.metadataId === entry.metadataId))]);
    })
    .catch(() => undefined);
}

/** Delete one of your videos after asking. Resolves true once it is done. */
export async function deleteVideoFlow(v: { name: string; identifier: string; title?: string }): Promise<boolean> {
  const r = await confirmDialog({
    title: 'Delete this video from Q-Tube?',
    body: `“${v.title || v.identifier}” on ${v.name} is replaced by an empty placeholder, which is how Q-Tube deletes videos. Copies of the old file can stay on some Qortal nodes for a while. This costs two small publish fees.`,
    confirmLabel: 'Delete video',
    tone: 'danger',
  });
  if (!r.ok) return false;
  try {
    await svc.deleteVideo(v);
    toast.success('Deleted from Q-Tube', 'It is gone from this device now; other devices can take a few minutes.');
    void queryClient.invalidateQueries({ queryKey: ['feed'] });
    return true;
  } catch (e) {
    toast.fail('Could not delete the video', e);
    return false;
  }
}
