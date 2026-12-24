// Data helpers of the title page: loading a title with Subscreen's statuses (removed, not here yet,
// unknown), the Q-Tube listing behind an episode, the episode to resume, and a picture's shape.
// Lazy module (screen mode only).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useHistory, usePlaceState } from '../../lib/queries';
import { useCredits } from '../../lib/screenQueries';
import { CATEGORY_MOVIES, CATEGORY_SERIES, titleKey, type CatalogItem, type TitleRef, type VideoRef } from '../../lib/subscreen';
import { readImageSize } from '../../lib/subscreen/utils/posterPick';
import { creditOwners, loadTitleResult, type TitleLoadResult } from '../../lib/subscreen/utils/qdn';
import { formatEpisodeCode } from '../../lib/subscreen/utils/seriesGroup';
import { isWatchComplete } from '../../lib/subscreen/utils/watchHistory';

const LISTING = /^qtube_vid_.+_metadata$/;

/** The Q-Tube listing of a video ref: a listing id as it is, a `qtube_vid_…` file id with `_metadata`. */
export function listingOfRef(ref: { service?: string; name: string; identifier: string } | null | undefined): { name: string; metadataId: string } | null {
  if (!ref?.name || !ref.identifier) return null;
  if (LISTING.test(ref.identifier)) return { name: ref.name, metadataId: ref.identifier };
  if (/^qtube_vid_/.test(ref.identifier) && (ref.service ?? 'VIDEO') === 'VIDEO') return { name: ref.name, metadataId: `${ref.identifier}_metadata` };
  return null;
}

export const listingOfEpisode = (ep: VideoRef | undefined) => listingOfRef(ep);

/** "S01E02", "Part 2", or the position in the list ("Episode 2"; "Movie 2" in a movie collection). */
export function episodeCode(ep: VideoRef | undefined, index: number, category: number): string {
  const word = category === CATEGORY_SERIES ? 'Episode' : category === CATEGORY_MOVIES ? 'Movie' : 'Video';
  return formatEpisodeCode(ep?.season, ep?.episode, ep?.episodeKind) || `${word} ${index + 1}`;
}

/** The episode's own title as the series lists it (the card's title once read, as a fallback). */
export function episodeName(ep: VideoRef | undefined, fallback?: string): string {
  return ep?.episodeTitle?.trim() || ep?.label?.trim() || fallback?.trim() || '';
}

/** The owners whose removals count (creditOwners), worked out once per title. */
export function useTitleCredits(titleRef: TitleRef | null, item: CatalogItem | null) {
  const owners = useMemo(() => (titleRef && item ? creditOwners(titleRef, item) : []), [titleRef, item]);
  return useCredits(item ? titleRef : null, owners);
}

/** A VIDEO file with no Q-Tube listing (played as it is), or null. */
export function bareVideo(ref: { service?: string; name: string; identifier: string } | null | undefined): { name: string; identifier: string; service: string } | null {
  if (!ref?.name || !ref.identifier || listingOfRef(ref)) return null;
  return (ref.service ?? 'VIDEO') === 'VIDEO' ? { name: ref.name, identifier: ref.identifier, service: 'VIDEO' } : null;
}

export const listingKey = (l: { name: string; metadataId: string }) => `${l.name.toLowerCase()}/${l.metadataId}`;

// Not on this node yet: read again after 2, 4, 8 and 16 s; unknown to the node: after 3 and 6 s.
const RETRY = [2000, 4000, 8000, 16000];
const RETRY_MISSING = [3000, 6000];

/**
 * The title with Subscreen's reasons when it cannot be shown: removed (a tombstone), unavailable (the
 * node knows it but has not got it yet: retried) and missing (the node does not know it: retried briefly).
 */
export function useTitleResult(ref: TitleRef) {
  const qc = useQueryClient();
  const queryKey = ['scr', 'titleResult', titleKey(ref)];
  const q = useQuery<TitleLoadResult>({
    queryKey,
    queryFn: () => loadTitleResult(ref),
    staleTime: 2 * 60_000,
    retry: 1,
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      if (s !== 'unavailable' && s !== 'missing') return false;
      const delays = s === 'missing' ? RETRY_MISSING : RETRY;
      const n = query.state.dataUpdateCount;
      return n >= 1 && n <= delays.length ? delays[n - 1] : false;
    },
  });
  const retrying = titleRetrying(q.data, qc.getQueryState(queryKey)?.dataUpdateCount ?? 0);
  return { ...q, retrying };
}

/** Still retrying a title that is not here yet. */
function titleRetrying(r: TitleLoadResult | undefined, updates: number): boolean {
  if (!r || (r.status !== 'unavailable' && r.status !== 'missing')) return false;
  return updates <= (r.status === 'missing' ? RETRY_MISSING : RETRY).length;
}

/**
 * The episode to open a series on when the link names none: the one you watched last, or the next
 * one when you finished it. null when you watched none of them; undefined while your history is read.
 */
export function useResumeEpisode(item: CatalogItem | null): number | null | undefined {
  const { data: history } = useHistory();
  const waiting = usePlaceState() === 'wait';
  return useMemo(() => {
    const episodes = item?.episodes;
    if (!episodes?.length) return null;
    if (waiting) return undefined;
    if (!history?.length) return null;
    const index = new Map<string, number>();
    episodes.forEach((ep, i) => {
      const l = listingOfEpisode(ep);
      if (l && !index.has(listingKey(l))) index.set(listingKey(l), i);
    });
    let best: { at: number; i: number; done: boolean } | null = null;
    for (const h of history) {
      const i = index.get(`${h.name.toLowerCase()}/${h.metadataId}`);
      if (i == null || (best && best.at >= h.watchedAt)) continue;
      best = { at: h.watchedAt, i, done: Boolean(h.duration && isWatchComplete(h.position, h.duration)) };
    }
    if (!best) return null;
    return best.done && best.i + 1 < episodes.length ? best.i + 1 : best.i;
  }, [item?.episodes, history, waiting]);
}

export type Shape = 'landscape' | 'portrait' | 'square';

const shapes = new Map<string, Shape | null>();
const shapeKey = (src: string) => (src.length < 2000 ? src : `${src.slice(0, 64)}:${src.length}:${src.slice(-32)}`);

function shapeOf(w: number, h: number): Shape | null {
  if (!w || !h) return null;
  return w > h ? 'landscape' : h > w ? 'portrait' : 'square';
}

/** Whether a picture is wider or taller (from a data URL's header, else from loading it once). undefined while unknown. */
export function useImageShape(src: string | null | undefined): Shape | null | undefined {
  const [, bump] = useState(0);
  const key = src ? shapeKey(src) : '';
  const known = src ? shapes.get(key) : null;
  const parsed = useMemo(() => {
    if (!src || known !== undefined) return undefined;
    const size = src.startsWith('data:') ? readImageSize(src) : null;
    return size ? shapeOf(size.width, size.height) : undefined;
  }, [src, known]);
  useEffect(() => {
    if (!src || known !== undefined || parsed !== undefined) return;
    let live = true;
    const img = new Image();
    img.decoding = 'async';
    const done = (s: Shape | null) => {
      shapes.set(key, s);
      if (live) bump((n) => n + 1);
    };
    img.onload = () => done(shapeOf(img.naturalWidth, img.naturalHeight));
    img.onerror = () => done(null);
    img.src = src;
    return () => {
      live = false;
    };
  }, [src, key, known, parsed]);
  if (!src) return null;
  if (known !== undefined) return known;
  if (parsed !== undefined) {
    shapes.set(key, parsed);
    return parsed;
  }
  return undefined;
}
