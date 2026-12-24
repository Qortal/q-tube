// The channel row on the Subscriptions page (pages/Feed.tsx SubsChannels), newest publisher first.
//
// When each channel last published takes a few node searches for all of them (lib/subsOrder.ts), in
// the background lane, so the feed under the row never waits for them. A copy is kept on this
// device: an order from the last half hour shows at once, and what the node says meanwhile is for
// the next visit. Only with no copy at all (the first time on a device) does the row wait for the
// searches, and then they go with the page's: two of them, beside the feed's first. The order is
// settled once per visit, so nothing moves while the page is open: channels that join later go
// after the ones shown. Back (or Forward) to the page shows it as it was left: the same order,
// filter, "All" and sideways scroll.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { idb, search, type Lane } from './core';
import { queryClient, useFollowed, useSession } from './queries';
import { REV_PREFIX, rowToRev } from './rev';
import { cameBack } from './router';
import { VIDEO_PREFIX } from './service';
import { byLastPublished, keepOrder, lastPublished, type LastPublished, type PublishKind, type SearchFn } from './subsOrder.ts';
import { usePullRefresh } from './touchGestures';

/**
 * What counts as published: videos (movies and episodes are videos too), the listings the
 * Subscriptions feed shows; and video Revs, the ones Q-Tube plays (the rings on these channels).
 */
const KINDS: PublishKind[] = [
  { params: { service: 'DOCUMENT', identifier: VIDEO_PREFIX }, counts: (r) => r.size > 64 && r.identifier.endsWith('_metadata') },
  { params: { service: 'DOCUMENT', identifier: REV_PREFIX, prefix: true, description: 'rv1;v;', includemetadata: true }, counts: (r) => rowToRev(r) !== null },
];

/** Read again on a visit when older than this (the row shows what it had meanwhile). */
export const LAST_FRESH = 2 * 60_000;
/** An order known from this long ago shows at once. */
export const KNOWN_FRESH = 30 * 60_000;
/** With only an older order known, the longest the row waits for the node before it goes by that. */
export const ORDER_WAIT = 4000;
/** With nothing known, the longest it waits before it goes by name, which then stays for the visit. */
export const FIRST_WAIT = 12_000;

const NONE: LastPublished = new Map();
const keptKey = (account: string) => `subs-last:v1:${account}`;
const lower = (s: string) => s.toLowerCase();

/** When each channel last published, as kept on this device: when it was read, for which channels. */
interface Kept {
  at: number;
  names: ReadonlySet<string>;
  last: LastPublished;
}

/** When each of `names` last published, by lower-case name; kept on this device too. */
export function useLastPublished(names: readonly string[], account: string, enabled: boolean, lane: Lane = 'background') {
  const key = useMemo(() => names.map(lower).sort().join('\n'), [names]);
  return useQuery({
    queryKey: ['subs-last', account, key],
    queryFn: async (): Promise<LastPublished> => {
      const inLane: SearchFn = (params) => search(params, { lane });
      const last = await lastPublished(names, KINDS, inLane);
      const at = Date.now();
      void idb.set(keptKey(account), { at, names: names.map(lower), last: [...last] });
      queryClient.setQueryData<Kept>(['subs-last-kept', account], { at, names: new Set(names.map(lower)), last });
      return last;
    },
    enabled: enabled && names.length > 0,
    staleTime: LAST_FRESH,
    gcTime: 30 * 60_000,
    retry: 1,
    retryDelay: 1500,
  });
}

/** The copy kept on this device from the last answer, or null. */
function useKeptLastPublished(account: string) {
  return useQuery({
    queryKey: ['subs-last-kept', account],
    queryFn: async (): Promise<Kept | null> => {
      const kept = await idb.get<{ at: number; names?: string[]; last: [string, number][] }>(keptKey(account));
      // An answer that came in while this was read is newer than the copy.
      const now = queryClient.getQueryData<Kept | null>(['subs-last-kept', account]);
      if (now) return now;
      if (!kept || !Number.isFinite(kept.at) || !Array.isArray(kept.last)) return null;
      const last = new Map(kept.last.filter(([k, t]) => typeof k === 'string' && Number.isFinite(t)));
      return { at: kept.at, names: new Set(Array.isArray(kept.names) ? kept.names : last.keys()), last };
    },
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
}

/** How the row was left, for Back. */
interface Spot {
  account: string;
  order: readonly string[];
  filter: string;
  all: boolean;
  left: number;
}
let spot: Spot | null = null;

/**
 * The row's order (null until it is settled), with its filter and "All" view. `strip` goes on the
 * sideways row, whose scroll is kept for Back: `remember` when it scrolls.
 */
export function useSubsRow(names: readonly string[]) {
  const strip = useRef<HTMLDivElement>(null);
  const account = useSession()?.address ?? '';
  const [back] = useState(() => (cameBack() && spot?.account === account ? spot : null));
  const [since] = useState(Date.now);
  const [filter, setFilter] = useState(back?.filter ?? '');
  const [all, setAll] = useState(back?.all ?? false);
  // The followed channels come in after the subscriptions: they are waited for, to be ordered too.
  const followed = useFollowed();
  const listed = followed.status !== 'pending' || followed.fetchStatus === 'idle';
  const kept = useKeptLastPublished(account);
  // Read once the copy kept is known: with none, the row waits for this, so it goes with the page.
  const last = useLastPublished(names, account, !back && listed && !kept.isPending, kept.data ? 'background' : 'page');
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (back) return;
    const ts = [ORDER_WAIT, FIRST_WAIT].map((ms) => window.setTimeout(() => setWaited(ms), ms));
    return () => ts.forEach(clearTimeout);
  }, [back]);
  // What is known: the answer for these very channels, or else the copy kept.
  const known = useMemo(() => {
    if (last.data) return { at: last.dataUpdatedAt, last: last.data, covers: true };
    if (!kept.data) return null;
    const have = kept.data.names;
    return { at: kept.data.at, last: kept.data.last, covers: names.every((n) => have.has(lower(n))) };
  }, [last.data, last.dataUpdatedAt, kept.data, names]);
  const [settled, setSettled] = useState<readonly string[] | null>(back?.order ?? null);
  // React's "adjust state while rendering". Settled once: at once with a recent order for all of
  // these channels; else with the node's answer, or when it fails or takes too long, with the
  // older order (after ORDER_WAIT) or by name (after FIRST_WAIT).
  if (!settled) {
    const ready = (listed || waited >= ORDER_WAIT) && !kept.isPending;
    const recent = known && known.covers && known.at >= since - KNOWN_FRESH;
    const failed = last.errorUpdatedAt >= since;
    if (ready && (recent || failed || (known && waited >= ORDER_WAIT) || waited >= FIRST_WAIT)) setSettled(byLastPublished(names, known?.last ?? NONE));
  } else {
    // Channels that join later (the followed list late, a subscription synced in) go after the
    // ones shown, once: what the node says later moves nothing until the next visit.
    const next = keepOrder(settled, names, known?.last ?? NONE);
    if (next !== settled) setSettled(next);
  }
  const order = settled;
  useEffect(() => {
    // A new visit left before its order was settled: Back to it starts afresh too.
    if (!order) spot = null;
    else spot = { account, order, filter, all, left: strip.current?.scrollLeft ?? 0 };
  }, [account, order, filter, all]);
  // Back: the row scrolled sideways as it was, before it is drawn.
  useLayoutEffect(() => {
    if (back && strip.current) strip.current.scrollLeft = back.left;
  }, [back]);
  const remember = () => {
    if (spot && strip.current) spot.left = strip.current.scrollLeft;
  };
  // A pull to refresh orders the row again once the node has answered, the newest at the start.
  usePullRefresh(async () => {
    const r = await last.refetch({ throwOnError: true });
    if (!r.data) return;
    setSettled(byLastPublished(names, r.data));
    strip.current?.scrollTo({ left: 0 });
  });
  return { order, filter, setFilter, all, setAll, strip, remember };
}
