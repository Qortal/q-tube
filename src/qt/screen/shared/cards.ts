// Data helpers behind the poster cards: hydration (at most 4 at a time), rating lookups in the
// rating index, and the paths and refs the cards use. Lazy module (screen mode only).
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useHistory } from '../../lib/queries';
import { CATEGORY_MOVIES, hydrateCatalogItem, isScreenCategory, titleHash, titleKey, type CatalogItem, type RatingSummary, type TitleRef } from '../../lib/subscreen';
import { isShortVideo } from '../../lib/subscreen/utils/media';
import { isListableTitle } from '../../lib/subscreen/utils/playable';
import { pickVerticalPoster, type PosterChoice } from '../../lib/subscreen/utils/posterPick';
import { fetchResource } from '../../lib/subscreen/utils/qdn';

/** Cards read their listings at most this many at a time. */
export const HYDRATE_PARALLEL = 4;

let running = 0;
const waiting: Array<() => void> = [];

function next() {
  while (running < HYDRATE_PARALLEL && waiting.length) waiting.shift()!();
}

/** Runs `run` when one of the HYDRATE_PARALLEL slots is free; a task cancelled while it waits never starts. */
export function queued<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('Cancelled'));
        return;
      }
      running++;
      run()
        .then(resolve, reject)
        .finally(() => {
          running--;
          next();
        });
    };
    waiting.push(start);
    next();
  });
}

// ---------------------------------------------------------------- titles that are none
// A search row does not say how long a video is, or that its listing has no video: that comes with
// the listing, once a card reads it. Clips under 10 minutes, listings without a video, removed
// titles and titles that moved to another category are then left out, as in Subscreen: by their
// card at once, and by every list and count (useFitFilter) a moment later.

const unfit = new Set<string>();
/** A new set per change, for useSyncExternalStore. */
let unfitShown: ReadonlySet<string> = new Set();
const unfitSubs = new Set<() => void>();
let unfitTimer: number | undefined;

function noteUnfit(key: string, is: boolean) {
  if (unfit.has(key) === is) return;
  if (is) unfit.add(key);
  else unfit.delete(key);
  // Cards are read four at a time: their findings change the lists together.
  unfitTimer ??= window.setTimeout(() => {
    unfitTimer = undefined;
    unfitShown = new Set(unfit);
    unfitSubs.forEach((f) => f());
  }, 250);
}

/** Leaves out the titles whose listing turned out not to be a title of its list. */
export function useFitFilter(): (items: CatalogItem[]) => CatalogItem[] {
  const keys = useSyncExternalStore(
    (f) => {
      unfitSubs.add(f);
      return () => unfitSubs.delete(f);
    },
    () => unfitShown,
  );
  return useCallback((items: CatalogItem[]) => (keys.size && items.some((item) => keys.has(titleKey(item.ref))) ? items.filter((item) => !keys.has(titleKey(item.ref))) : items), [keys]);
}

/** Whether `full` (the read listing of `item`) cannot be shown as a title. */
async function isUnfit(item: CatalogItem, full: CatalogItem): Promise<boolean> {
  if (full.removed) return true;
  // Episodes can be short; a movie cannot.
  if ((full.episodes?.length ?? 0) < 2 && isShortVideo(full.duration)) return true;
  // Moved out of Movies and TV Series, or from Movies to TV Series. (A series may well hold parts
  // published as movies.)
  if (full.category && (!isScreenCategory(full.category) || (item.category === CATEGORY_MOVIES && full.category !== CATEGORY_MOVIES))) return true;
  if (isListableTitle(full) || full.episodes?.length) return false;
  // No video: only a listing that was read can say so (a read one is cached). One that is not on
  // this node yet keeps its card.
  return (await fetchResource(item.ref)).status === 'ok';
}

/**
 * The card's item with its listing read (poster, runtime, episodes, quality), once `enabled` (the
 * card came near the screen). Until then, and if the read fails, the item as given. `settled`: the
 * read finished (or failed), so what is missing now is really missing. `unfit`: not a title to show.
 */
export function useHydratedItem(item: CatalogItem, enabled: boolean): { item: CatalogItem; settled: boolean; unfit: boolean } {
  const { data, isFetched } = useQuery({
    queryKey: ['scr', 'card', titleKey(item.ref), item.episodes?.length ?? 0],
    queryFn: ({ signal }) =>
      queued(async () => {
        const full = await hydrateCatalogItem(item);
        const bad = await isUnfit(item, full);
        noteUnfit(titleKey(item.ref), bad);
        return { full, bad };
      }, signal),
    enabled,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: false,
  });
  return { item: data?.full ?? item, settled: isFetched, unfit: data?.bad ?? false };
}

/** How far you got in each Q-Tube video you watched (0-1), keyed `lower-cased name/metadataId`. */
export function useProgressMap(): Map<string, number> {
  const { data } = useHistory();
  return useMemo(() => {
    const out = new Map<string, number>();
    for (const h of data ?? []) {
      if (!h.duration || h.duration <= 0 || !h.position) continue;
      out.set(`${h.name.toLowerCase()}/${h.metadataId}`, Math.min(1, h.position / h.duration));
    }
    return out;
  }, [data]);
}

/** A card's progress from useProgressMap (Q-Tube listings only; a series has none). */
export function progressFor(progress: Map<string, number>, ref: TitleRef): number | null {
  const listing = qtubeListing(ref);
  return listing ? (progress.get(`${listing.name.toLowerCase()}/${listing.metadataId}`) ?? null) : null;
}

/** The VIDEO ref of a Q-Tube video stands for its listing (`…_metadata`), as in the rating index. */
function listingOf(ref: TitleRef): TitleRef | null {
  if (ref.service !== 'VIDEO' || !/^qtube_vid_/.test(ref.identifier) || /_metadata$/.test(ref.identifier)) return null;
  return { ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` };
}

/** A title's summary in the rating index (keyed by titleHash, B.6). */
export function ratingFor(ratings: Map<string, RatingSummary> | undefined, ref: TitleRef): RatingSummary | undefined {
  if (!ratings?.size) return undefined;
  const hit = ratings.get(titleHash(ref.service, ref.name, ref.identifier));
  if (hit) return hit;
  const listing = listingOf(ref);
  return listing ? ratings.get(titleHash(listing.service, listing.name, listing.identifier)) : undefined;
}

/** The listing of a title Q-Tube can read itself (poster, preview frames), or null (a playlist). */
export function qtubeListing(ref: TitleRef): { name: string; metadataId: string } | null {
  if (ref.service === 'DOCUMENT') return { name: ref.name, metadataId: ref.identifier };
  const listing = listingOf(ref);
  return listing ? { name: listing.name, metadataId: listing.identifier } : null;
}

/** The most portrait poster among the title and its other publishers' versions. */
export function posterOf(item: CatalogItem): string | undefined {
  const choices: PosterChoice[] = [{ poster: item.poster, posterRef: item.posterRef }];
  for (const v of item.versions ?? []) if (v.item?.poster) choices.push({ poster: v.item.poster, posterRef: v.item.posterRef });
  return pickVerticalPoster(choices).poster;
}

/** React key of a card. */
export const cardKey = (item: CatalogItem) => titleKey(item.ref);
