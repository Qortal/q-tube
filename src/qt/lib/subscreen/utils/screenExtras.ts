// Q-Tube's own additions over the Subscreen port (not a Subscreen file): the rating index, the
// series an episode belongs to and rating publishing. Loaded on demand by ../../subscreen.ts only.
import { SUBSCREEN_RATING_BASE } from '../constants/qdn';
import type { CatalogItem, RatingSummary, TitleRef } from '../types/title';
import {
  collectGroupedSeries,
  fetchResource,
  invalidateRatingSummary,
  loadPublisherSeries,
  loadTitle,
  mapLimited,
  peekGroupedSeries,
  ratingHitCleared,
  rowTime,
  saveLocalRating,
  scoreFromRatingHit,
  searchPaged,
} from './qdn';
import { publishRating as publishRatingDocument, ratingDocument } from './rating';
import { episodeIdentity, findGroupedSeries, isGroupedSeriesRef } from './seriesGroup';

/** The ref Subscreen threads and hashes: a VIDEO ref (`qtube_vid_x_y`) stands for its listing `qtube_vid_x_y_metadata`. */
function listingRef(ref: TitleRef): TitleRef {
  return /^qtube_vid_/.test(ref.identifier) && !/_metadata$/.test(ref.identifier)
    ? { ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` }
    : ref;
}

// ---------------------------------------------------------------- rating index (spec B.6)

const RATING_INDEX_TTL = 120_000;
const RATING_INDEX_PAGES = 5;
/** Rows whose description has no score are read for it, at most this many per index. */
const RATING_INDEX_BODIES = 60;
const RATING_HASH = /^[0-9a-f]{16}$/;
let ratingIndexCache: { at: number; index: Map<string, RatingSummary> } | null = null;
let ratingIndexInflight: Promise<Map<string, RatingSummary>> | null = null;
type RatingRow = Awaited<ReturnType<typeof searchPaged>>['hits'][number];

/**
 * Every rated title's summary from one paged search of all rating rows, keyed by the 16-hex
 * titleHash: `index.get(titleHash(ref))`. The same rules as loadRatingSummary (the newest row per
 * name, the score from the description and the body only when it has none, withdrawn ratings
 * skipped), without a viewer. Cached 2 minutes.
 */
export function loadRatingIndex(): Promise<Map<string, RatingSummary>> {
  if (ratingIndexCache && Date.now() - ratingIndexCache.at < RATING_INDEX_TTL) {
    return Promise.resolve(ratingIndexCache.index);
  }
  if (ratingIndexInflight) return ratingIndexInflight;
  const task = (async () => {
    const { hits } = await searchPaged(
      { service: 'DOCUMENT', identifier: SUBSCREEN_RATING_BASE, prefix: true, includeMetadata: true },
      100,
      RATING_INDEX_PAGES
    );
    const newest = new Map<string, Map<string, RatingRow>>();
    for (const row of hits) {
      const identifier = row.identifier ?? '';
      if (!identifier.startsWith(SUBSCREEN_RATING_BASE) || !row.name) continue;
      const hash = identifier.slice(SUBSCREEN_RATING_BASE.length);
      if (!RATING_HASH.test(hash)) continue;
      const byName = newest.get(hash) ?? new Map<string, RatingRow>();
      const key = row.name.trim().toLowerCase();
      const current = byName.get(key);
      if (!current || rowTime(row) > rowTime(current)) byName.set(key, row);
      newest.set(hash, byName);
    }
    const scores = new Map<string, number[]>();
    const add = (hash: string, score: number) => scores.set(hash, [...(scores.get(hash) ?? []), score]);
    const needBody: Array<{ hash: string; row: RatingRow }> = [];
    for (const [hash, byName] of newest) {
      for (const row of byName.values()) {
        if (ratingHitCleared(row)) continue;
        const score = scoreFromRatingHit(row);
        if (score) add(hash, score);
        else needBody.push({ hash, row });
      }
    }
    const read = await mapLimited(needBody.slice(0, RATING_INDEX_BODIES), 5, async ({ hash, row }) => {
      const outcome = await fetchResource<Parameters<typeof scoreFromRatingHit>[1]>(row);
      if (outcome.status !== 'ok') return null;
      const score = scoreFromRatingHit(row, outcome.data);
      return score ? { hash, score } : null;
    });
    for (const row of read) if (row) add(row.hash, row.score);
    const index = new Map<string, RatingSummary>();
    for (const [hash, list] of scores) {
      index.set(hash, { average: list.reduce((sum, n) => sum + n, 0) / list.length, count: list.length });
    }
    // An empty answer may be a failed search: keep only real results.
    if (hits.length > 0) ratingIndexCache = { at: Date.now(), index };
    return index;
  })().finally(() => {
    ratingIndexInflight = null;
  });
  ratingIndexInflight = task;
  return task;
}

/**
 * Publishes `publisher`'s rating (1-10; 0 withdraws it): one Hub confirmation. Then, as Subscreen
 * does, a local copy bridges the time until the node lists it.
 */
export async function publishRating(publisher: string, ref: TitleRef, score: number): Promise<void> {
  const startedAt = Date.now();
  await publishRatingDocument(publisher, ref, score);
  saveLocalRating(publisher, ratingDocument(ref, score), { savedAt: startedAt });
  invalidateRatingSummary(ref, publisher);
  ratingIndexCache = null;
}

// ---------------------------------------------------------------- the series of an episode

const SERIES_FALLBACK_PLAYLISTS = 8;

/**
 * The series an episode belongs to: the grouped (or published) series known this session first;
 * with `scan`, the full grouping, then the episode publisher's own TV series playlists, for a
 * published series the grouping did not list. null when nothing lists the episode.
 */
export async function seriesForEpisode(ref: TitleRef, o: { scan: boolean }): Promise<CatalogItem | null> {
  const target = listingRef(ref);
  const known = findGroupedSeries(peekGroupedSeries(), target);
  if (known) return known;
  if (!o.scan) return null;
  const grouped = findGroupedSeries(await collectGroupedSeries(), target);
  if (grouped) return grouped;
  if (isGroupedSeriesRef(target) || target.service === 'PLAYLIST') return null;
  const self = episodeIdentity(target);
  const playlists = (await loadPublisherSeries(target.name).catch(() => [])).slice(0, SERIES_FALLBACK_PLAYLISTS);
  const loaded = await mapLimited(playlists, 3, (playlist) => loadTitle(playlist.ref).catch(() => null));
  return (
    loaded.find(
      (item): item is CatalogItem =>
        Boolean(item) && !item!.removed && Boolean(item!.episodes?.some((episode) => episodeIdentity(episode) === self))
    ) ?? null
  );
}
