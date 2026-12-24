// Ported from Subscreen src/utils/qdn.ts @ ee4455e; keep in step with it.
import { dropList, keepList, keptList } from './keptLists';
import type { QortalGetMetadata, QortalMetadata, Service } from 'qapp-core';
import { answerSearch, isGo, type SearchRow } from '../../core';
import { useMissingDetails } from '../../missingDetails';
import { nodeFetch } from '../../nodeFetch.ts';
import {
  CATEGORY_MOVIES,
  CATEGORY_SERIES,
  QTUBE_PLAYLIST_BASE,
  QTUBE_VIDEO_BASE,
  SUBSCREEN_BOOKMARKS_ID,
  SUBSCREEN_CREDITS_BASE,
  SUBSCREEN_PERSON_BASE,
  SUBSCREEN_PERSON_PROFILE_BASE,
  SUBSCREEN_RATING_BASE,
  SUBSCREEN_SERIES_BASE,
} from '../constants/qdn';
import {
  collectSeriesSources,
  episodeIdentity,
  findGroupedSeries,
  splitSeriesVersions,
  groupedEpisodeIdentities,
  absorbSubsetSeries,
  groupOrphanEpisodes,
  groupSeriesItems,
  isGroupedSeriesRef,
  isOrphanEpisode,
  looksLikeNumberedEpisode,
  mergeEpisodeLists,
  mergeSameSeries,
  seedPlaylistEpisodes,
  seriesKey,
} from './seriesGroup';
import type {
  CatalogItem,
  CreditEntry,
  CreditRole,
  CreditsDocument,
  MergedPerson,
  PersonDocument,
  PersonProfileDocument,
  PersonRef,
  PlaylistMetadataDocument,
  RatingDocument,
  RatingSummary,
  TitleRef,
  TrailerDocument,
  VideoMetadataDocument,
  VideoRef,
} from '../types/title';
import {
  ensureDemoSeed,
  getDemoPerson,
  getDemoPersonProfile,
  getDemoTitle,
  listDemoCredits,
  listDemoPeople,
  getDemoTrailer,
  listDemoRatings,
  listDemoTitles,
  removeDemoRating,
  upsertDemoCredits,
  upsertDemoPerson,
  upsertDemoPersonProfile,
  upsertDemoRating,
  upsertDemoTitle,
  upsertDemoTrailer,
} from './demoStore';
import { personSlug, titleHash } from './hash';
import {
  mergePeopleByName,
  personNameKey,
  personProfileIdentifier,
  samePersonName,
} from './personName';
import { filedFromHeader, genreKeywords, inGenre, NO_GENRE } from '../../genres';
import { isSubscreenCategory } from '../constants/categories';
import {
  isShortVideo,
  listingQuality,
  normalizeDuration,
  normalizeFileSize,
  normalizeQuality,
  resolveCatalogQuality,
} from './media';
import {
  isCatalogCandidate,
  isListableTitle,
  isPlayableVideoRef,
  resolvePlayableVideo,
} from './playable';
import { searchQortalNames } from './names';
import { pickVerticalPoster, pickVerticalPosterAsync } from './posterPick';
import { publisherNames, samePublisher } from './publishers';
import { normalizeExtracts } from './videoExtracts';
import { isSameMovie, movieCopyKey } from './movieCopies';
import { yearFromTitle } from './releaseYear';
import type { BundleCandidate, BundleEpisodeDetails, BundleSources } from './seriesBundle';
import { sameTitleRef, trailerVideoId } from './trailer';
import { createLimiter, lruSet, mapLimited } from './async';
import { normalizeSearch, rankTitles } from './searchRank';
import {
  isPlainObject,
  isTombstone,
  parsePersonDocument,
  parsePlaylistDocument,
  parseVideoDocument,
  PERSON_BIO_MAX,
} from './qdnParse';
import {
  creditsIdentifier,
  mergeCredits,
  parseCreditsDocument,
  sameCredit,
  type CreditRecord,
} from './credits';
import {
  markCatalogSessionStale,
  patchCatalogSession,
} from './catalogCache';

export { isTombstone, PERSON_BIO_MAX };
export { mapLimited } from './async';

export function isQortalAvailable() {
  return typeof qortalRequest === 'function';
}

export type QdnSearchHit = QortalMetadata & { description?: string };
type SearchHit = QdnSearchHit;

function asResourceList(value: unknown): SearchHit[] {
  if (Array.isArray(value)) return value as SearchHit[];
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['resources', 'results', 'entries', 'hits', 'data']) {
      if (Array.isArray(record[key])) return record[key] as SearchHit[];
    }
  }
  return [];
}

export type ResourceSearch = {
  service: Service;
  identifier?: string;
  description?: string;
  /** Any of these somewhere in the description. A node that does not know this gives every row. */
  keywords?: string[];
  query?: string;
  name?: string;
  limit?: number;
  offset?: number;
  prefix?: boolean;
  includeMetadata?: boolean;
};

function shouldPrefixSearch(params: ResourceSearch) {
  if (params.prefix === false) return false;
  // prefix=true also applies to description. Q-Tube Series uses
  // description=category:2; against **category:2;... so prefix zeros hits.
  if (params.description) return false;
  return params.prefix === true;
}

function descriptionSearchVariants(description?: string) {
  if (!description) return [undefined];
  const loose = description.match(/^category:(\d+)$/);
  if (loose) {
    const n = loose[1];
    return [`category:${n};`, `**category:${n};`, `category:${n}`];
  }
  const variants = [description];
  if (/^category:\d+/.test(description) && !description.startsWith('**')) {
    const base = description.replace(/;$/, '');
    variants.push(`**${base};`);
  }
  if (description.startsWith('**')) variants.push(description.slice(2));
  return [...new Set(variants)];
}

type SearchStyle = 'qtube' | 'minimal';
type HttpSearchResult = { reachable: boolean; hits: SearchHit[] };

function applySearchFields(
  target: URLSearchParams | Record<string, unknown>,
  params: ResourceSearch,
  style: SearchStyle
) {
  const exact = params.prefix === false;
  const prefixed = shouldPrefixSearch(params);
  const includeMetadata = params.includeMetadata === true;
  if (target instanceof URLSearchParams) {
    target.set('mode', 'ALL');
    target.set('service', params.service);
    target.set('limit', String(params.limit ?? 20));
    target.set('offset', String(params.offset ?? 0));
    target.set('reverse', 'true');
    if (style === 'qtube') {
      target.set('includemetadata', includeMetadata ? 'true' : 'false');
      target.set('excludeblocked', 'true');
      target.set('exactmatchnames', 'true');
    } else if (includeMetadata) {
      target.set('includemetadata', 'true');
    }
    if (exact) target.set('prefix', 'false');
    else if (prefixed) target.set('prefix', 'true');
    if (params.identifier) target.set('identifier', params.identifier);
    if (params.description) target.set('description', params.description);
    for (const word of params.keywords ?? []) target.append('keywords', word);
    if (params.query) target.set('query', params.query);
    if (params.name) target.set('name', params.name);
    return;
  }
  target.action = 'SEARCH_QDN_RESOURCES';
  target.service = params.service;
  target.limit = params.limit ?? 20;
  target.offset = params.offset ?? 0;
  target.mode = 'ALL';
  target.reverse = true;
  if (exact) target.prefix = false;
  else if (prefixed) target.prefix = true;
  if (style === 'qtube') {
    target.includeMetadata = includeMetadata;
    target.excludeBlocked = true;
    target.exactMatchNames = true;
  } else if (includeMetadata) {
    target.includeMetadata = true;
  }
  if (params.identifier) target.identifier = params.identifier;
  if (params.description) target.description = params.description;
  if (params.keywords?.length) target.keywords = params.keywords;
  if (params.query) target.query = params.query;
  if (params.name) target.name = params.name;
}

const SEARCH_TTL = 90_000;
const SEARCH_CACHE_MAX = 400;
const searchCache = new Map<string, { at: number; result: HttpSearchResult }>();
const searchInflight = new Map<string, Promise<HttpSearchResult>>();
const searchLimit = createLimiter(isGo() ? 2 : 3);

/** Q-Tube: through the app's own answer to a search (lib/core.ts), as every other list. */
async function searchResourcesHttp(
  params: ResourceSearch,
  style: SearchStyle
): Promise<HttpSearchResult> {
  const search = new URLSearchParams();
  applySearchFields(search, params, style);
  try {
    const hits = await answerSearch(`/arbitrary/resources/search?${search.toString()}`, askNode);
    return { reachable: true, hits: hits as unknown as SearchHit[] };
  } catch {
    return { reachable: false, hits: [] };
  }
}

async function askNode(url: string): Promise<SearchRow[]> {
  const { reachable, hits } = await searchNode(url);
  if (!reachable) throw new Error('The node did not answer.');
  return hits as unknown as SearchRow[];
}

async function searchNode(url: string): Promise<HttpSearchResult> {
  const cached = searchCache.get(url);
  if (cached && Date.now() - cached.at < SEARCH_TTL) {
    return { reachable: true, hits: [...cached.result.hits] };
  }
  const inflight = searchInflight.get(url);
  if (inflight) return inflight.then((result) => ({ ...result, hits: [...result.hits] }));

  const task = searchLimit(async (): Promise<HttpSearchResult> => {
    try {
      const response = await nodeFetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) return { reachable: false, hits: [] };
      const hits = asResourceList(await response.json());
      goneHooks?.rows(hits);
      return { reachable: true, hits };
    } catch {
      return { reachable: false, hits: [] };
    }
  })
    .then((result) => {
      // Empty answers from a reachable node are valid; failures are never cached.
      if (result.reachable) lruSet(searchCache, url, { at: Date.now(), result }, SEARCH_CACHE_MAX);
      return result;
    })
    .finally(() => {
      searchInflight.delete(url);
    });
  searchInflight.set(url, task);
  return task.then((result) => ({ ...result, hits: [...result.hits] }));
}

/**
 * Drops cached searches whose URL contains `match` (an identifier or prefix such as
 * `subscreen_rating_<hash>`), or every cached search when `match` is omitted.
 * Call after the user's own publishes.
 */
export function invalidateQdnSearches(match?: string) {
  if (!match) {
    searchCache.clear();
    return;
  }
  const encoded = encodeURIComponent(match);
  for (const key of [...searchCache.keys()]) {
    if (key.includes(match) || key.includes(encoded)) searchCache.delete(key);
  }
}

async function searchResourcesRequest(params: ResourceSearch, style: SearchStyle) {
  if (!isQortalAvailable()) return [];
  try {
    const payload: Record<string, unknown> = {};
    applySearchFields(payload, params, style);
    return asResourceList(
      await qortalRequest(payload as { action: 'SEARCH_QDN_RESOURCES' })
    );
  } catch {
    return [];
  }
}

async function searchResourcesOnce(params: ResourceSearch): Promise<SearchHit[]> {
  const qtube = await searchResourcesHttp(params, 'qtube');
  if (qtube.hits.length > 0) return qtube.hits;
  // Without a name or metadata the two styles differ only by excludeblocked.
  const minimal =
    params.name || params.includeMetadata
      ? await searchResourcesHttp(params, 'minimal')
      : { reachable: false, hits: [] as SearchHit[] };
  if (minimal.hits.length > 0) return minimal.hits;
  // The node answered: an empty list is the answer. Hub is only a fallback for no HTTP.
  if (qtube.reachable || minimal.reachable) return [];
  const fromRequest = await searchResourcesRequest(params, 'qtube');
  if (fromRequest.length > 0) return fromRequest;
  return searchResourcesRequest(params, 'minimal');
}

/** Like searchResourcesOnce, but says whether any node or Hub request actually answered. */
async function searchResourcesChecked(
  params: ResourceSearch
): Promise<{ reachable: boolean; hits: SearchHit[] }> {
  const qtube = await searchResourcesHttp(params, 'qtube');
  if (qtube.hits.length > 0) return qtube;
  const minimal = await searchResourcesHttp(params, 'minimal');
  if (minimal.hits.length > 0 || qtube.reachable || minimal.reachable) {
    return { reachable: true, hits: minimal.hits };
  }
  if (!isQortalAvailable()) return { reachable: false, hits: [] };
  for (const style of ['qtube', 'minimal'] as const) {
    try {
      const payload: Record<string, unknown> = {};
      applySearchFields(payload, params, style);
      const rows = asResourceList(
        await qortalRequest(payload as { action: 'SEARCH_QDN_RESOURCES' })
      );
      if (rows.length > 0) return { reachable: true, hits: rows };
      if (style === 'minimal') return { reachable: true, hits: [] };
    } catch {
      // try the next style
    }
  }
  return { reachable: false, hits: [] };
}

export async function searchResources(params: ResourceSearch): Promise<SearchHit[]> {
  for (const description of descriptionSearchVariants(params.description)) {
    const found = await searchResourcesOnce({ ...params, description });
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Bounded paging (guide 6.8): up to `maxPages` pages of `pageSize`, three in parallel,
 * deduped. `partial` is true when the last page was still full.
 */
export async function searchPaged(
  params: ResourceSearch,
  pageSize = 100,
  maxPages = 5
): Promise<{ hits: SearchHit[]; partial: boolean }> {
  const all: SearchHit[] = [];
  const seen = new Set<string>();
  let page = 0;
  let partial = false;
  while (page < maxPages) {
    const batch = Math.min(3, maxPages - page);
    const pages = await Promise.all(
      Array.from({ length: batch }, (_, index) =>
        searchResources({ ...params, limit: pageSize, offset: (page + index) * pageSize })
      )
    );
    let short = false;
    for (const hits of pages) {
      if (hits.length < pageSize) short = true;
      for (const hit of hits) {
        const key = searchHitKey(hit);
        if (seen.has(key)) continue;
        seen.add(key);
        all.push(hit);
      }
    }
    page += batch;
    if (short) break;
    if (page >= maxPages) partial = true;
  }
  return { hits: all, partial };
}

/** Exact (service, name, identifier) lookup: search contains-matches, so compare in code. */
export async function findExactResource(
  service: Service,
  name: string,
  identifier: string,
  options?: { includeMetadata?: boolean }
): Promise<SearchHit | null> {
  const rows = await searchResources({
    service,
    name,
    identifier,
    prefix: true,
    limit: 20,
    includeMetadata: options?.includeMetadata,
  });
  const wantedName = name.trim().toLowerCase();
  return (
    rows.find(
      (row) =>
        (row.identifier ?? 'default') === identifier &&
        (row.name || '').trim().toLowerCase() === wantedName
    ) ?? null
  );
}

function hitCategory(hit: SearchHit) {
  const fromMeta = Number(hit.metadata?.category);
  if (fromMeta > 0) return fromMeta;
  return parseCategory(resourceDescription(hit)).category;
}

function hitMatchesCategory(hit: SearchHit, category: number) {
  const found = hitCategory(hit);
  return !found || found === category;
}

function listedMatchesCategory(item: CatalogItem, category: number) {
  return !item.category || item.category === category;
}

/**
 * A search row that can only hold a tombstone body: QDN stores IV + AES-PKCS7, so any
 * raw body of 15 bytes or less ("D", "RA==") reports size 32. A {deleted:true} JSON is
 * 16 bytes and reports 48, so only a body read (isTombstone) catches it.
 */
const TOMBSTONE_MAX_SIZE = 32;
export function isTombstoneHit(hit: Pick<SearchHit, 'size' | 'service'>) {
  if (hit.service === 'VIDEO') return false;
  const size = Number(hit.size) || 0;
  return size > 0 && size <= TOMBSTONE_MAX_SIZE;
}

function hasUsableVideoMetadata(hit: SearchHit) {
  const size = Number(hit.size) || 0;
  return size === 0 || size >= 256;
}

type CategorySearch = {
  service: Service;
  identifier: string;
  category: number;
  /** One genre (lib/genres.ts), or NO_GENRE for titles without one. */
  genre?: number;
  query?: string;
  limit?: number;
  offset?: number;
  includeMetadata?: boolean;
};

const OPEN_CATEGORY_SEARCH = '';
// Which description variant answered page 0, so later pages page the same result set.
const categoryVariantMemo = new Map<string, string>();

function categoryVariantKey(params: CategorySearch) {
  return [
    params.service,
    params.identifier,
    params.category,
    params.genre ?? '',
    params.query ?? '',
    params.includeMetadata ? 1 : 0,
    params.limit ?? 20,
  ].join('|');
}

async function searchCategoryHitsPage(
  params: CategorySearch
): Promise<{ hits: SearchHit[]; raw: number }> {
  const includeMetadata = params.includeMetadata === true;
  const { genre } = params;
  if (genre) {
    // Its own code or any of the old ones that mean it, in one search. An old one can stand for
    // two genres, so each row is checked.
    const rows = await searchResourcesOnce({
      service: params.service,
      identifier: params.identifier,
      keywords: genreKeywords(genre),
      query: params.query,
      limit: params.limit,
      offset: params.offset,
      includeMetadata: true,
    });
    const hits = rows.filter(
      (hit) =>
        !isTombstoneHit(hit) &&
        hitMatchesCategory(hit, params.category) &&
        inGenre(parseCategory(resourceDescription(hit)), genre)
    );
    return { hits, raw: rows.length };
  }
  const start = `category:${params.category};${genre === NO_GENRE ? 'subcategory:;' : ''}`;
  const variants = [start, `**${start}`];
  variants.push(`category:${params.category}`, OPEN_CATEGORY_SEARCH);

  const run = async (description: string) => {
    const open = description === OPEN_CATEGORY_SEARCH;
    const rows = await searchResourcesOnce({
      service: params.service,
      identifier: params.identifier,
      description: open ? undefined : description,
      query: params.query,
      limit: params.limit,
      offset: params.offset,
      includeMetadata: open ? true : includeMetadata,
    });
    const hits = rows
      .filter((hit) => !isTombstoneHit(hit))
      .filter((hit) =>
        open ? hitCategory(hit) === params.category : hitMatchesCategory(hit, params.category)
      );
    return { hits, raw: rows.length };
  };

  const key = categoryVariantKey(params);
  const remembered = (params.offset || 0) > 0 ? categoryVariantMemo.get(key) : undefined;
  if (remembered !== undefined) return run(remembered);
  for (const description of variants) {
    const result = await run(description);
    if (result.hits.length > 0) {
      lruSet(categoryVariantMemo, key, description, 100);
      return result;
    }
  }
  return { hits: [], raw: 0 };
}

async function searchCategoryHits(params: CategorySearch): Promise<SearchHit[]> {
  return (await searchCategoryHitsPage(params)).hits;
}

function searchHitKey(hit: SearchHit) {
  return `${hit.service}:${hit.name}:${hit.identifier}`;
}

/**
 * Q-Tube: lists that have to be whole (every episode, every movie, all of one publisher) are read
 * to their end. A node answers 500 rows about as fast as 100, so they take fewer searches. The
 * number of pages only stops a list without an end.
 */
export const WHOLE_LIST_PAGE = 500;
const WHOLE_LIST_MAX_PAGES = 40;

/** Every row of a category. The first page goes alone: most lists end there. */
async function searchCategoryPages(
  params: Omit<CategorySearch, 'limit' | 'offset'>,
  pageSize = WHOLE_LIST_PAGE,
  maxPages = WHOLE_LIST_MAX_PAGES
): Promise<SearchHit[]> {
  const all: SearchHit[] = [];
  const seen = new Set<string>();
  let page = 0;
  while (page < maxPages) {
    const batch = page === 0 ? 1 : Math.min(3, maxPages - page);
    const pages = await Promise.all(
      Array.from({ length: batch }, (_, index) =>
        searchCategoryHitsPage({
          ...params,
          limit: pageSize,
          offset: (page + index) * pageSize,
        })
      )
    );
    let short = false;
    for (const { hits, raw } of pages) {
      if (raw < pageSize) short = true;
      for (const hit of hits) {
        const key = searchHitKey(hit);
        if (seen.has(key)) continue;
        seen.add(key);
        all.push(hit);
      }
    }
    page += batch;
    if (short) break;
  }
  return all;
}

// ---------------------------------------------------------------------------
// Resource bodies

/**
 * - ok: parsed JSON object
 * - deleted: tombstone ("D", data64 "RA==", {deleted:true} / {cleared:true})
 * - missing: the node does not know the resource (404 / error 1401)
 * - unavailable: known but not fetched from peers yet, timeout or node error (retry later)
 * - invalid: a body that is not a JSON object
 */
export type FetchStatus = 'ok' | 'missing' | 'unavailable' | 'invalid' | 'deleted';
export type FetchOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: Exclude<FetchStatus, 'ok'> };

const BODY_TTL = 180_000;
const BODY_CACHE_MAX = isGo() ? 60 : 150;
const BODY_CACHE_CHARS = isGo() ? 4_000_000 : 24_000_000;
const BODY_ENTRY_MAX_CHARS = 2_000_000;
const bodyCache = new Map<string, { at: number; outcome: FetchOutcome<unknown>; chars: number }>();
let bodyCacheChars = 0;
const bodyInflight = new Map<string, Promise<FetchOutcome<unknown>>>();
const deletedRefs = new Set<string>();

/**
 * Q-Tube: the app's own record of what publishers deleted (lib/gone.ts), set by the facade when the
 * port loads, so the port and the rest of the app agree on it.
 */
export interface GoneHooks {
  isGone(name: string, identifier: string): boolean;
  deleted(service: string, name: string, identifier: string): void;
  rows(hits: readonly SearchHit[]): void;
}
let goneHooks: GoneHooks | null = null;
export function setGoneHooks(hooks: GoneHooks | null) {
  goneHooks = hooks;
}

/** Q-Tube: titles found deleted leave the lists kept here (a list Back shows again, the TV Series groups). */
export function dropDeletedTitles() {
  const deleted = (item: CatalogItem) => isDeletedResource(item.ref);
  patchCatalogSession((item) => (deleted(item) ? null : item));
  if (groupedSeriesCache?.items.some(deleted)) {
    const items = groupedSeriesCache.items.filter((item) => !deleted(item));
    groupedSeriesCache = { ...groupedSeriesCache, items };
    storeSeriesGroups(groupedSeriesCache.at, items);
  }
}

const bodyLimit = createLimiter(isGo() ? 3 : 5);

function resourceKey(ref: QortalGetMetadata) {
  return `${ref.service}:${ref.name}:${ref.identifier}`;
}

function resourcePath(ref: QortalGetMetadata) {
  return `/arbitrary/${ref.service}/${encodeURIComponent(ref.name)}/${encodeURIComponent(ref.identifier)}`;
}

type BodyResult = { outcome: FetchOutcome<unknown>; chars: number };

function outcomeFromText(text: string): BodyResult {
  const chars = text.length;
  const trimmed = text.trim();
  if (!trimmed) return { outcome: { status: 'invalid' }, chars };
  if (isTombstone(trimmed)) return { outcome: { status: 'deleted' }, chars };
  try {
    const data: unknown = JSON.parse(trimmed);
    if (isTombstone(data)) return { outcome: { status: 'deleted' }, chars };
    if (isPlainObject(data) && !data.error) return { outcome: { status: 'ok', data }, chars };
  } catch {
    // Not JSON.
  }
  return { outcome: { status: 'invalid' }, chars };
}

async function fetchBodyHttp(
  ref: QortalGetMetadata,
  fresh: boolean
): Promise<BodyResult | 'fallback'> {
  try {
    const response = await nodeFetch(resourcePath(ref), {
      signal: AbortSignal.timeout(30000),
      ...(fresh ? { cache: 'no-store' as const } : {}),
    });
    if (response.ok) return outcomeFromText(await response.text());
    if (response.status === 401 || response.status === 403) return 'fallback';
    let code: unknown;
    try {
      code = ((await response.json()) as { error?: unknown } | null)?.error;
    } catch {
      code = undefined;
    }
    if (response.status === 404 || code === 1401) return { outcome: { status: 'missing' }, chars: 0 };
    // 400 + error 125 "Data unavailable", 5xx: known but not here yet.
    return { outcome: { status: 'unavailable' }, chars: 0 };
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      return { outcome: { status: 'unavailable' }, chars: 0 };
    }
    // HTTP itself is not usable here (e.g. gateway rules): ask Hub instead.
    return 'fallback';
  }
}

async function fetchBodyRequest(ref: QortalGetMetadata): Promise<BodyResult> {
  if (!isQortalAvailable()) return { outcome: { status: 'unavailable' }, chars: 0 };
  try {
    const result: unknown = await qortalRequest({
      action: 'FETCH_QDN_RESOURCE',
      name: ref.name,
      service: ref.service,
      identifier: ref.identifier,
    });
    if (typeof result === 'string') return outcomeFromText(result);
    if (isTombstone(result)) return { outcome: { status: 'deleted' }, chars: 0 };
    if (isPlainObject(result) && !result.error) {
      return { outcome: { status: 'ok', data: result }, chars: 50_000 };
    }
    return { outcome: { status: 'invalid' }, chars: 0 };
  } catch {
    return { outcome: { status: 'unavailable' }, chars: 0 };
  }
}

function dropBody(key: string) {
  const entry = bodyCache.get(key);
  if (!entry) return;
  bodyCacheChars -= entry.chars;
  bodyCache.delete(key);
}

function rememberBody(key: string, result: BodyResult) {
  const { outcome } = result;
  if (outcome.status === 'deleted') deletedRefs.add(key);
  else if (outcome.status === 'ok') deletedRefs.delete(key);
  // Never cache failures (guide rule 13).
  if (outcome.status !== 'ok' && outcome.status !== 'deleted') return;
  if (result.chars > BODY_ENTRY_MAX_CHARS) return;
  dropBody(key);
  bodyCache.set(key, { at: Date.now(), outcome, chars: result.chars });
  bodyCacheChars += result.chars;
  while (bodyCache.size > BODY_CACHE_MAX || bodyCacheChars > BODY_CACHE_CHARS) {
    const oldest = bodyCache.keys().next();
    if (oldest.done) break;
    dropBody(oldest.value);
  }
}

/**
 * Fetches a resource body and says why when there is none. Merges identical in-flight
 * requests, caches ok/deleted answers for 3 minutes and runs at most 5 network reads at
 * once. `fresh` bypasses every cache (HTTP cache: 'no-store') for read-modify-write.
 * Treat the returned data as read-only: it is shared with other callers.
 */
export async function fetchResource<T = unknown>(
  ref: QortalGetMetadata,
  options?: { fresh?: boolean }
): Promise<FetchOutcome<T>> {
  // A JSON reader must never pull a whole video file.
  if (ref.service === 'VIDEO') return { status: 'invalid' };
  const key = resourceKey(ref);
  // The user's own bookmarks document is read-modify-write: never serve it from cache.
  const fresh = options?.fresh === true || ref.identifier === SUBSCREEN_BOOKMARKS_ID;
  if (!fresh) {
    const cached = bodyCache.get(key);
    if (cached && Date.now() - cached.at < BODY_TTL) return cached.outcome as FetchOutcome<T>;
    const inflight = bodyInflight.get(key);
    if (inflight) return inflight as Promise<FetchOutcome<T>>;
  }
  const read = async () => {
    const http = await fetchBodyHttp(ref, fresh);
    return http === 'fallback' ? fetchBodyRequest(ref) : http;
  };
  const task = (fresh ? read() : bodyLimit(read))
    .then((result) => {
      rememberBody(key, result);
      if (result.outcome.status === 'deleted') goneHooks?.deleted(ref.service, ref.name, ref.identifier);
      return result.outcome;
    })
    .finally(() => {
      if (!fresh) bodyInflight.delete(key);
    });
  if (!fresh) bodyInflight.set(key, task);
  return task as Promise<FetchOutcome<T>>;
}

/** The JSON object body, or null (missing, not here yet, deleted or not JSON). */
export async function fetchResourceJson<T>(
  ref: QortalGetMetadata,
  options?: { fresh?: boolean }
): Promise<T | null> {
  const outcome = await fetchResource<T>(ref, options);
  return outcome.status === 'ok' ? outcome.data : null;
}

/** Forget the cached body (and tombstone mark) of one resource, e.g. after republishing it. */
export function invalidateResource(ref: QortalGetMetadata) {
  const key = resourceKey(ref);
  dropBody(key);
  deletedRefs.delete(key);
}

/** True when this session has seen a tombstone for this exact (service, name, identifier). */
export function isDeletedResource(ref: QortalGetMetadata) {
  return deletedRefs.has(resourceKey(ref)) || goneHooks?.isGone(ref.name, ref.identifier) === true;
}

/** Records a tombstone the user just published so every reader hides it at once. */
export function markResourceDeleted(ref: QortalGetMetadata) {
  const key = resourceKey(ref);
  dropBody(key);
  deletedRefs.add(key);
  goneHooks?.deleted(ref.service, ref.name, ref.identifier);
}

function resourceDescription(meta: SearchHit) {
  return meta.metadata?.description || meta.description || '';
}

export function deriveCommentsId(
  identifier: string,
  kind: CatalogItem['kind']
) {
  const cleaned = identifier.replace(/_metadata$/i, '');
  const id = cleaned.split('_').pop();
  if (!id) return undefined;
  const base = kind === 'playlist' ? QTUBE_PLAYLIST_BASE : QTUBE_VIDEO_BASE;
  return `${base}_cm_${id}`;
}

function parseCategory(description?: string): {
  category: number;
  subcategory?: number;
  genres?: number[];
} {
  if (!description) return { category: 0 };
  const categoryMatch = description.match(/(?:^|[^\w])category:(\d+)(?!\d)/);
  const subcategoryMatch = description.match(/subcategory:(\d+)(?!\d)/);
  return {
    category: categoryMatch ? Number(categoryMatch[1]) : 0,
    subcategory: subcategoryMatch ? Number(subcategoryMatch[1]) : undefined,
    genres: filedFromHeader(description).genres,
  };
}

/** A document's category and genres; what it does not say comes from its QDN description. */
function filingOf(
  data: { category: number; subcategory?: number; genres?: number[] },
  meta: SearchHit
) {
  const row = parseCategory(resourceDescription(meta));
  return {
    category: Number(data.category) || row.category,
    subcategory: data.subcategory !== undefined ? Number(data.subcategory) : row.subcategory,
    genres: data.genres ?? (data.subcategory === undefined ? row.genres : undefined),
  };
}

function titleFromIdentifier(identifier: string) {
  const slug = identifier
    .replace(/_metadata$/i, '')
    .replace(/^qtube_(?:vid|playlist)_/i, '')
    .replace(/_[a-zA-Z0-9]{4,10}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!slug) return 'Untitled';
  return slug.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function fromVideoDocument(
  meta: QortalMetadata,
  data: VideoMetadataDocument
): CatalogItem {
  const item: CatalogItem = {
    ref: {
      name: meta.name,
      identifier: meta.identifier,
      service: meta.service,
    },
    kind: 'video',
    title: data.title || meta.metadata?.title || 'Untitled',
    description: data.fullDescription || meta.metadata?.description || '',
    htmlDescription: data.htmlDescription,
    poster: data.videoImage,
    extracts: normalizeExtracts(data.extracts),
    ...filingOf(data, meta),
    year: data.year,
    created: meta.created,
    duration: normalizeDuration(data.duration),
    videoReference: data.videoReference,
    filename: data.filename,
    fileSize: normalizeFileSize(data.fileSize),
    listedQuality: listingQuality(data),
    videoCodec: data.videoCodec,
    commentsId: data.commentsId || deriveCommentsId(meta.identifier, 'video'),
    commentsName: meta.name,
  };
  // A pick of the video itself never plays (the listing's id, also for a VIDEO ref).
  const self = meta.service === 'VIDEO' ? `${meta.identifier}_metadata` : meta.identifier;
  const watchNext = data.watchNext?.filter(
    (p) => !(p.name.toLowerCase() === meta.name.toLowerCase() && p.identifier === self)
  );
  if (watchNext?.length) item.watchNext = watchNext;
  item.quality = resolveCatalogQuality(item);
  return item;
}

function fromPlaylistDocument(
  meta: QortalMetadata,
  data: PlaylistMetadataDocument
): CatalogItem {
  const item: CatalogItem = {
    ref: {
      name: meta.name,
      identifier: meta.identifier,
      service: meta.service,
    },
    kind: 'playlist',
    title: data.title || meta.metadata?.title || 'Untitled',
    description: data.description || meta.metadata?.description || '',
    htmlDescription: data.htmlDescription,
    poster: data.image,
    ...filingOf(data, meta),
    year: data.year,
    created: meta.created,
    duration: normalizeDuration(
      data.videos?.find((video) => normalizeDuration(video.duration))?.duration
    ),
    episodes: data.videos || [],
    commentsId: data.commentsId || deriveCommentsId(meta.identifier, 'playlist'),
    commentsName: meta.name,
  };
  item.quality = resolveCatalogQuality(item);
  return item;
}


/** Fetches and parses a title document. `item` is null only for a tombstone. */
export async function hydrateResourceResult(
  meta: QortalMetadata
): Promise<{ item: CatalogItem | null; status: FetchStatus }> {
  const kind: CatalogItem['kind'] = meta.service === 'PLAYLIST' ? 'playlist' : 'video';
  if (isDeletedResource(meta)) return { item: null, status: 'deleted' };
  // A VIDEO ref (from some playlists) keeps its metadata in the Q-Tube _metadata document.
  const source =
    meta.service === 'VIDEO'
      ? { service: 'DOCUMENT' as const, name: meta.name, identifier: `${meta.identifier}_metadata` }
      : meta;
  const outcome = await fetchResource<unknown>(source);
  if (outcome.status === 'deleted') return { item: null, status: 'deleted' };
  if (outcome.status !== 'ok') return { item: fallbackItem(meta, kind), status: outcome.status };
  if (kind === 'playlist') {
    const data = parsePlaylistDocument(outcome.data);
    if (!data?.title) return { item: fallbackItem(meta, kind), status: 'invalid' };
    return { item: withTitleOverride(fromPlaylistDocument(meta, data)), status: 'ok' };
  }
  const data = parseVideoDocument(outcome.data);
  if (!data?.title) return { item: fallbackItem(meta, kind), status: 'invalid' };
  noteDocumentCategory(meta, Number(data.category));
  return { item: withTitleOverride(fromVideoDocument(meta, data)), status: 'ok' };
}

/** Parsed title, a search-row fallback when the body is not readable, or null when deleted. */
export async function hydrateResource(meta: QortalMetadata): Promise<CatalogItem | null> {
  return (await hydrateResourceResult(meta)).item;
}

function fallbackItem(
  meta: SearchHit,
  kind: CatalogItem['kind'],
  assumedCategory?: number
): CatalogItem {
  const description = resourceDescription(meta);
  const parsed = parseCategory(description);
  const fromMeta = meta.metadata?.title?.trim();
  noteListingCategory(meta);
  return withTitleOverride({
    ref: {
      name: meta.name,
      identifier: meta.identifier,
      service: meta.service,
    },
    kind,
    title: fromMeta || titleFromIdentifier(meta.identifier),
    description: stripCategoryPrefix(description),
    quality: resolveCatalogQuality({
      title: fromMeta || titleFromIdentifier(meta.identifier),
      ref: { identifier: meta.identifier },
    }),
    category: Number(meta.metadata?.category) || parsed.category || assumedCategory || 0,
    subcategory: parsed.subcategory,
    genres: parsed.genres,
    created: meta.created,
    commentsId: deriveCommentsId(meta.identifier, kind),
    commentsName: meta.name,
  });
}

// ---------------------------------------------------------------------------
// Local edits: show a just-republished title at once (guide 7.10)

const TITLE_OVERRIDE_TTL = 10 * 60_000;
const titleOverrides = new Map<string, { at: number; patch: Partial<CatalogItem> }>();

function withTitleOverride(item: CatalogItem): CatalogItem {
  const key = catalogKey(item);
  const entry = titleOverrides.get(key);
  if (!entry) return item;
  if (Date.now() - entry.at > TITLE_OVERRIDE_TTL) {
    titleOverrides.delete(key);
    return item;
  }
  return { ...item, ...entry.patch, ref: item.ref };
}

// ---------------------------------------------------------------------------
// Titles moved out of Subscreen (to another Q-Tube category) by their owner from here.
// Remembered on this device so they leave every list at once and the old title link
// says where they went, while search rows and playlists on QDN catch up.

const MOVED_KEY = 'qt.subscreen.moved.v1';
const MOVED_TTL = 30 * 24 * 60 * 60_000;
const MOVED_MAX = 100;
// A document read back in Movies/Series this long after the move was moved back (in Q-Tube).
const MOVED_BACK_AFTER_MS = 60 * 60_000;
// A Movies/Series search row updated this long after the move was moved back too (clock skew).
const MOVED_ROW_SKEW_MS = 2 * 60_000;
const movedTitles = new Map<string, { category: number; at: number }>();
let movedRead = false;

function movedKey(ref: { service?: string; name: string; identifier: string }) {
  return `${ref.service || 'DOCUMENT'}:${ref.name.trim().toLowerCase()}:${ref.identifier}`;
}

function readMovedTitles() {
  if (movedRead) return;
  movedRead = true;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MOVED_KEY) || '[]');
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const row of parsed) {
      if (!isPlainObject(row) || typeof row.k !== 'string') continue;
      const category = Number(row.c);
      const at = Number(row.at);
      if (!(category > 0) || !(at > 0) || now - at > MOVED_TTL) continue;
      movedTitles.set(row.k, { category, at });
    }
  } catch {
    // Storage blocked or unreadable: this session only.
  }
}

function storeMovedTitles() {
  try {
    const rows = [...movedTitles.entries()]
      .slice(-MOVED_MAX)
      .map(([k, entry]) => ({ k, c: entry.category, at: entry.at }));
    localStorage.setItem(MOVED_KEY, JSON.stringify(rows));
  } catch {
    // Ignore quota/blocked storage.
  }
}

function movedEntry(ref: { service?: string; name: string; identifier: string }) {
  readMovedTitles();
  if (!movedTitles.size || !ref.name || !ref.identifier) return undefined;
  const key = movedKey(ref);
  const entry = movedTitles.get(key);
  if (entry && Date.now() - entry.at > MOVED_TTL) {
    movedTitles.delete(key);
    return undefined;
  }
  return entry;
}

/**
 * The Q-Tube category this title was moved to from here (outside Subscreen), or
 * undefined. Matches the VIDEO and DOCUMENT _metadata twins alike.
 */
export function movedTitleCategory(ref: { service?: string; name: string; identifier: string }) {
  return movedEntry(ref)?.category;
}

function markTitlesMoved(refs: TitleRef[], category: number) {
  readMovedTitles();
  const at = Date.now();
  for (const row of refs) {
    const key = movedKey(row);
    movedTitles.delete(key);
    movedTitles.set(key, { category, at });
  }
  while (movedTitles.size > MOVED_MAX) {
    const oldest = movedTitles.keys().next();
    if (oldest.done) break;
    movedTitles.delete(oldest.value);
  }
  storeMovedTitles();
}

function forgetMoved(ref: TitleRef) {
  for (const row of twinRefs(ref)) movedTitles.delete(movedKey(row));
  storeMovedTitles();
}

/** A freshly parsed document back in Movies/Series well after the move: it was moved back. */
function noteDocumentCategory(ref: TitleRef, category: number) {
  const entry = movedEntry(ref);
  if (!entry || !isSubscreenCategory(category) || Date.now() - entry.at < MOVED_BACK_AFTER_MS) {
    return;
  }
  forgetMoved(ref);
}

/**
 * A search row in Movies/Series updated after the move: moved back (in Q-Tube). Checked
 * when the row is built, before the lists drop moved refs; a row the index has not
 * caught up on still has the time of the version before the move.
 */
function noteListingCategory(row: SearchHit) {
  const entry = movedEntry(row);
  if (!entry || !isSubscreenCategory(hitCategory(row))) return;
  if (rowTime(row) <= entry.at + MOVED_ROW_SKEW_MS) return;
  forgetMoved({ service: row.service, name: row.name, identifier: row.identifier });
}

function withoutMovedEpisodes(item: CatalogItem): CatalogItem {
  if (!item.episodes?.length || !movedTitles.size) return item;
  const episodes = item.episodes.filter((episode) => !movedEntry(episode));
  return episodes.length === item.episodes.length ? item : { ...item, episodes };
}

/** Null for a moved title (or a series left without episodes); else without moved episodes. */
function dropMoved(item: CatalogItem): CatalogItem | null {
  readMovedTitles();
  if (!movedTitles.size) return item;
  if (movedEntry(item.ref)) return null;
  const next = withoutMovedEpisodes(item);
  if (item.episodes?.length && !next.episodes?.length) return null;
  return next;
}

const HYDRATE_TTL = 180_000;
const HYDRATE_CACHE_MAX = 200;
const hydrateCache = new Map<string, { at: number; item: CatalogItem; complete: boolean }>();
const hydrateInflight = new Map<string, Promise<CatalogItem>>();

function writeHydrateCache(key: string, item: CatalogItem, complete: boolean) {
  lruSet(hydrateCache, key, { at: Date.now(), item, complete }, HYDRATE_CACHE_MAX);
}

function stripCategoryPrefix(description: string) {
  return description.replace(/^\*\*category:[^*]+\*\*/, '').trim();
}

function hasFullDescription(item: Pick<CatalogItem, 'description' | 'htmlDescription'>) {
  if (item.htmlDescription) return true;
  return Boolean(item.description && item.description.length > 160);
}

function longerText(left?: string, right?: string) {
  const a = left?.trim() || '';
  const b = right?.trim() || '';
  return a.length >= b.length ? a : b;
}

function catalogKey(item: Pick<CatalogItem, 'ref'>) {
  return `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;
}


export function keepFeatureTitles(items: CatalogItem[]) {
  return items.filter(
    (item) => !isShortVideo(item.duration) && isCatalogCandidate(item) && !movedEntry(item.ref)
  );
}

function dedupeCatalog(items: CatalogItem[]) {
  const seen = new Set<string>();
  const kept: CatalogItem[] = [];
  for (const row of items) {
    const key = catalogKey(row);
    if (seen.has(key) || isDeletedResource(row.ref) || row.removed) continue;
    const item = dropMoved(row);
    if (!item) continue;
    seen.add(key);
    kept.push(item);
  }
  return kept;
}


function matchesQuery(item: CatalogItem, query?: string) {
  if (!query) return true;
  const publishers = publisherNames(item).join(' ');
  const raw = `${item.title} ${item.description} ${publishers}`;
  // Normalised both sides so "spider man" finds "Spider-Man"; punctuation-only queries
  // fall back to a plain lowercase match.
  const normalized = normalizeSearch(query);
  if (!normalized) return raw.toLowerCase().includes(query.toLowerCase());
  return normalizeSearch(raw).includes(normalized);
}

function rankPublisherName(name: string, query: string) {
  const n = name.toLowerCase();
  const q = query.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;
  return 3;
}

function uniquePublisherNames(names: string[]) {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }
  return unique;
}

export function publishersMatchingQuery(
  query: string,
  names: string[],
  titles: CatalogItem[] = []
) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const fromTitles = titles.flatMap((item) => publisherNames(item));
  return uniquePublisherNames([...names, ...fromTitles])
    .filter((name) => name.toLowerCase().includes(q))
    .sort((left, right) => rankPublisherName(left, q) - rankPublisherName(right, q) || left.length - right.length);
}

const PUBLISHER_QUERY_CACHE_MAX = 30;
const publisherQueryCache = new Map<
  string,
  { at: number; names: string[]; movies: CatalogItem[]; series: CatalogItem[] }
>();
const publisherQueryInflight = new Map<
  string,
  Promise<{ names: string[]; movies: CatalogItem[]; series: CatalogItem[] }>
>();

async function resolvePublisherQueryNames(query: string, limit = 12) {
  const trimmed = query.trim();
  if (trimmed.length < 2) return { registered: [] as string[], fetch: [] as string[] };
  const found = await searchQortalNames(trimmed, 12);
  const q = trimmed.toLowerCase();
  const registered = uniquePublisherNames(
    found.filter((name) => name.toLowerCase().includes(q))
  )
    .sort((left, right) => rankPublisherName(left, q) - rankPublisherName(right, q) || left.length - right.length)
    .slice(0, limit);
  return {
    registered,
    fetch: registered.length > 0 ? registered : [trimmed],
  };
}

async function catalogsFromPublisherQuery(query: string) {
  const key = query.trim().toLowerCase();
  if (!key) return { names: [], movies: [], series: [] };
  const cached = publisherQueryCache.get(key);
  if (cached && Date.now() - cached.at < 60000) {
    return cached;
  }
  if (cached) publisherQueryCache.delete(key);
  const inflight = publisherQueryInflight.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const names = await resolvePublisherQueryNames(query);
    if (query.trim().length < 3) {
      return { names: names.registered, movies: [], series: [] };
    }
    const catalogs = await mapLimited(names.fetch.slice(0, 3), 2, (name) =>
      searchPublisherCatalog(name)
    );
    return {
      names: names.registered,
      movies: dedupeCatalog(catalogs.flatMap((row) => row.movies)),
      series: dedupeCatalog(catalogs.flatMap((row) => row.series)),
    };
  })()
    .then((result) => {
      lruSet(publisherQueryCache, key, { ...result, at: Date.now() }, PUBLISHER_QUERY_CACHE_MAX);
      return result;
    })
    .finally(() => {
      publisherQueryInflight.delete(key);
    });

  publisherQueryInflight.set(key, task);
  return task;
}

function asMovieItem(item: CatalogItem, created?: number): CatalogItem {
  return {
    ...item,
    kind: 'video',
    category: CATEGORY_MOVIES,
    created: item.created || created,
  };
}

function itemFromPlaylistVideo(
  video: VideoRef,
  created?: number,
  filed?: Pick<CatalogItem, 'subcategory' | 'genres'>
): CatalogItem {
  return {
    ref: {
      name: video.name,
      identifier: video.identifier,
      service: (video.service as Service) || 'DOCUMENT',
    },
    kind: 'video',
    title: titleFromIdentifier(video.identifier),
    description: '',
    category: CATEGORY_MOVIES,
    subcategory: filed?.subcategory,
    genres: filed?.genres,
    created,
    duration: normalizeDuration(video.duration),
    listedQuality: normalizeQuality(video.quality),
    quality: resolveCatalogQuality({
      title: titleFromIdentifier(video.identifier),
      duration: video.duration,
      videoReference: video.service === 'VIDEO' ? video : undefined,
      episodes: [video],
    }),
    videoReference: video.service === 'VIDEO' ? video : undefined,
    commentsId: deriveCommentsId(video.identifier, 'video'),
    commentsName: video.name,
  };
}

let moviePlaylistVideosCache: { at: number; items: CatalogItem[] } | null = null;

async function videosFromMoviePlaylists(
  playlists: SearchHit[],
  persist = true,
  requireKnownCategory = false
): Promise<CatalogItem[]> {
  if (
    persist &&
    moviePlaylistVideosCache &&
    Date.now() - moviePlaylistVideosCache.at < 120000
  ) {
    return moviePlaylistVideosCache.items;
  }
  const moviePlaylists = playlists
    .filter((item) => !isTombstoneHit(item) && !isDeletedResource(item))
    .filter((item) => {
      const category = parseCategory(resourceDescription(item)).category;
      if (category === CATEGORY_MOVIES) return true;
      return !requireKnownCategory && !category;
    })
    .slice(0, 8);
  const docs = await mapLimited(moviePlaylists, 3, async (meta) => ({
    meta,
    data: parsePlaylistDocument(await fetchResourceJson<unknown>(meta)),
  }));

  const refs: {
    video: VideoRef;
    created?: number;
    filed: Pick<CatalogItem, 'subcategory' | 'genres'>;
  }[] = [];
  const seen = new Set<string>();
  for (const { meta, data } of docs) {
    const filed = data ? filingOf(data, meta) : parseCategory(resourceDescription(meta));
    for (const video of data?.videos || []) {
      if (!video?.name || !video?.identifier) continue;
      const key = `${video.service || 'DOCUMENT'}:${video.name}:${video.identifier}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ video, created: meta.created, filed });
    }
  }

  const items = refs.map(({ video, created, filed }) =>
    itemFromPlaylistVideo(video, created, filed)
  );
  if (persist && items.length > 0) {
    moviePlaylistVideosCache = { at: Date.now(), items };
  }
  return items;
}

function catalogFromDemo(options: {
  category: number;
  query?: string;
  genre?: number;
  limit: number;
  offset: number;
}): CatalogItem[] {
  ensureDemoSeed();
  const all = listDemoTitles();
  let items: CatalogItem[] = [];

  if (options.category === CATEGORY_MOVIES) {
    const standalone = all.filter(
      (item) =>
        item.kind === 'video' &&
        item.category === CATEGORY_MOVIES &&
        !item.ref.identifier.includes('-s01e')
    );
    const fromPlaylists = all
      .filter((item) => item.kind === 'playlist' && item.category === CATEGORY_MOVIES)
      .flatMap((playlist) =>
        (playlist.episodes || [])
          .map((ref) =>
            getDemoTitle({
              name: ref.name,
              identifier: ref.identifier,
              service: (ref.service as Service) || 'DOCUMENT',
            })
          )
          .filter((item): item is CatalogItem => Boolean(item))
          .map((item) => asMovieItem(item, playlist.created))
      );
    const grouped = groupSeriesItems(
      all.filter(
        (item) =>
          item.category === CATEGORY_SERIES ||
          (item.category === CATEGORY_MOVIES &&
            looksLikeNumberedEpisode(item.title, item.ref.identifier))
      )
    );
    const hidden = groupedEpisodeIdentities(grouped);
    items = dedupeCatalog([...standalone, ...fromPlaylists]).filter(
      (item) => !hidden.has(episodeIdentity(item.ref))
    );
  } else if (options.category === CATEGORY_SERIES) {
    items = groupSeriesItems(
      all.filter(
        (item) =>
          item.category === CATEGORY_SERIES ||
          (item.category === CATEGORY_MOVIES &&
            looksLikeNumberedEpisode(item.title, item.ref.identifier))
      )
    );
  } else {
    items = all.filter((item) => item.category === options.category);
  }

  return items
    .filter((item) => matchesQuery(item, options.query))
    .filter((item) => !options.genre || inGenre(item, options.genre))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .filter((item) => !isShortVideo(item.duration) && isListableTitle(item))
    .slice(options.offset, options.offset + options.limit);
}


export interface CatalogPage {
  items: CatalogItem[];
  /** More raw rows may exist after this page (offset + limit). */
  hasMore: boolean;
}

/**
 * One page of the Movies/Series/other-category catalog. `offset` is a raw QDN row
 * offset (page * limit). Movies stored in movie playlists are merged on page 0 only.
 * Series need every row for grouping, so they come back in one page (hasMore false).
 */
export async function searchCatalogPage(options: {
  category: number;
  query?: string;
  /** One genre (lib/genres.ts). */
  genre?: number;
  limit?: number;
  offset?: number;
}): Promise<CatalogPage> {
  const { category, query, genre, limit = 20, offset = 0 } = options;
  const demoPage = (): CatalogPage => {
    const items = catalogFromDemo({ category, query, genre, limit: limit + 1, offset });
    return { items: items.slice(0, limit), hasMore: items.length > limit };
  };
  if (category === CATEGORY_SERIES) {
    if (offset > 0) return { items: [], hasMore: false };
    let grouped = await collectGroupedSeries();
    if (query) {
      const fromPublishers = await catalogsFromPublisherQuery(query);
      grouped = dedupeCatalog([
        ...grouped,
        ...(await searchSeriesByQuery(query, genre)),
        ...fromPublishers.series,
      ]);
    }
    const filtered = grouped
      .filter((item) => matchesSeriesQuery(item, query))
      .filter((item) => !genre || inGenre(item, genre));
    const page = query ? filtered.slice(0, limit) : filtered;
    if (page.length > 0) return { items: page, hasMore: false };
    if (isQortalAvailable()) return { items: [], hasMore: false };
    return demoPage();
  }
  const searchVideos = (one?: number) =>
    searchCategoryHitsPage({
      service: 'DOCUMENT',
      identifier: QTUBE_VIDEO_BASE,
      category,
      genre: one,
      query,
      limit,
      offset,
      // Genre filters and counts read each row's genres from its metadata.
      includeMetadata: true,
    });
  let videos = await searchVideos(genre);
  if (genre && videos.raw === 0 && offset === 0) {
    videos = await searchVideos();
  }
  // The server already applied the offset: never slice again here.
  const hasMore = videos.raw >= limit;

  const listedVideos = videos.hits
    .filter(hasUsableVideoMetadata)
    .map((item) => fallbackItem(item, 'video', category))
    .filter((item) => listedMatchesCategory(item, category))
    .filter((item) => !looksLikeNumberedEpisode(item.title, item.ref.identifier));

  if (category === CATEGORY_MOVIES) {
    let visible = listedVideos
      .filter((item) => matchesQuery(item, query))
      .filter((item) => genre == null || inGenre(item, genre));
    if (query && offset === 0) {
      const fromPublishers = await catalogsFromPublisherQuery(query);
      visible = dedupeCatalog([...visible, ...fromPublishers.movies]).filter((item) =>
        matchesQuery(item, query)
      );
    }
    if (!query && offset === 0 && visible.length < limit) {
      const playlists = await searchCategoryHits({
        service: 'PLAYLIST',
        identifier: QTUBE_PLAYLIST_BASE,
        category,
        genre,
        limit: 8,
        includeMetadata: genre != null,
      });
      const fromPlaylists = await videosFromMoviePlaylists(playlists, genre == null);
      visible = dedupeCatalog([...visible, ...fromPlaylists])
        .filter((item) => listedMatchesCategory(item, CATEGORY_MOVIES))
        .filter((item) => !looksLikeNumberedEpisode(item.title, item.ref.identifier));
    }
    visible = dedupeCatalog(visible).sort((a, b) => (b.created || 0) - (a.created || 0));
    if (visible.length > 0 || hasMore) return { items: visible, hasMore };
    if (isQortalAvailable() || offset > 0) return { items: [], hasMore: false };
    return demoPage();
  }

  const listed = dedupeCatalog(listedVideos)
    .filter((item) => matchesQuery(item, query))
    .filter((item) => !genre || inGenre(item, genre))
    .sort((a, b) => (b.created || 0) - (a.created || 0));
  if (listed.length > 0 || hasMore) return { items: listed, hasMore };
  if (isQortalAvailable() || offset > 0) return { items: [], hasMore: false };
  return demoPage();
}

export async function searchCatalog(options: {
  category: number;
  query?: string;
  /** One genre (lib/genres.ts). */
  genre?: number;
  limit?: number;
  offset?: number;
}): Promise<CatalogItem[]> {
  return (await searchCatalogPage(options)).items;
}

/**
 * Every movie on QDN from one listing of the whole category (no document reads), for counts
 * across pages not loaded yet. Short videos can only be told from their documents, so they're in.
 */
export async function loadMovieListing() {
  return listAllMovies();
}

/** Movies whose title gives a release year that passes the test, anywhere in the list. */
export async function loadMoviesByYear(matches: (year: number | undefined) => boolean) {
  return (await listAllMovies()).filter((item) => matches(yearFromTitle(item.title)));
}

async function listAllMovies() {
  const { hits } = await searchPaged(
    {
      service: 'DOCUMENT',
      identifier: QTUBE_VIDEO_BASE,
      description: `category:${CATEGORY_MOVIES};`,
      includeMetadata: true,
    },
    WHOLE_LIST_PAGE,
    WHOLE_LIST_MAX_PAGES
  );
  return dedupeCatalog(
    hits
      .filter((hit) => !isTombstoneHit(hit) && hasUsableVideoMetadata(hit))
      .map((hit) => fallbackItem(hit, 'video', CATEGORY_MOVIES))
      .filter(
        (item) =>
          listedMatchesCategory(item, CATEGORY_MOVIES) &&
          !looksLikeNumberedEpisode(item.title, item.ref.identifier)
      )
  );
}

/** The publisher's Movies and Series videos (oldest first) and their collections. */
export async function loadBundleSources(name: string): Promise<BundleSources> {
  const [videos, playlists] = await Promise.all([
    searchPublisherResources('DOCUMENT', QTUBE_VIDEO_BASE, name),
    searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, name),
  ]);
  const docs = await mapLimited(playlists, 4, async (meta) => ({
    meta,
    doc: parsePlaylistDocument(await fetchResourceJson<unknown>(meta).catch(() => null)),
  }));
  const inPlaylist = new Set(
    docs.flatMap(({ doc }) => (doc?.videos || []).map((video) => episodeIdentity(video)))
  );
  const everything: BundleCandidate[] = videos
    .filter((hit) => hasUsableVideoMetadata(hit) && !isTombstoneHit(hit))
    .map((hit) => fallbackItem(hit, 'video'))
    .sort((a, b) => (a.created || 0) - (b.created || 0))
    .map((item) => ({
      ref: item.ref,
      title: item.title,
      description: item.description,
      category: item.category,
      created: item.created,
    }));
  const all = everything.filter((row) => isSubscreenCategory(row.category));
  const byIdentity = new Map(all.map((row) => [episodeIdentity(row.ref), row]));
  const collections = docs.flatMap(({ meta, doc }) =>
    doc && (doc.category || hitCategory(meta)) === CATEGORY_MOVIES && !isDeletedResource(meta)
      ? [
          {
            ref: { name: meta.name, identifier: meta.identifier, service: 'PLAYLIST' as Service },
            title: doc.title || meta.metadata?.title || '',
            subcategory: doc.subcategory,
            genres: doc.genres,
            movies: (doc.videos || []).map(
              (video) =>
                byIdentity.get(episodeIdentity(video)) ?? {
                  ref: {
                    name: video.name,
                    identifier: video.identifier,
                    service: (video.service || 'DOCUMENT') as Service,
                  },
                  title: video.label || video.episodeTitle || video.identifier,
                  description: '',
                  category: CATEGORY_MOVIES,
                }
            ),
          },
        ]
      : []
  );
  return {
    loose: all.filter((row) => !inPlaylist.has(episodeIdentity(row.ref))),
    movies: all.filter((row) => row.category === CATEGORY_MOVIES),
    elsewhere: everything.filter((row) => !isSubscreenCategory(row.category)),
    collections,
  };
}

/** Reads each chosen video's document for its playlist row. A failed read rejects: no gaps. */
export async function loadBundleEpisodeDetails(refs: TitleRef[]): Promise<BundleEpisodeDetails[]> {
  return mapLimited(refs, 4, async (ref) => {
    const doc = parseVideoDocument(await fetchResourceJson<unknown>(ref));
    if (!doc) throw new Error(`Could not read “${ref.identifier}”. Try again in a moment.`);
    return {
      code: doc.code,
      duration: normalizeDuration(doc.duration),
      // Only a measured quality: the playlist row's quality is trusted over the file's size.
      quality: listingQuality(doc),
      image: doc.videoImage,
    };
  });
}

/** A series playlist was published: lists read QDN again instead of their copies. */
/** A Movies playlist: a publisher's collection, such as a franchise or a comedian's specials. */
export interface MovieCollection {
  ref: TitleRef;
  title: string;
  /** The collection's other movies, in the publisher's order. */
  items: CatalogItem[];
}

const COLLECTION_TTL = 120_000;
const MAX_COLLECTION_PLAYLISTS = 20;
const MAX_COLLECTION_MOVIES = 40;
const collectionCache = new Map<string, { at: number; task: Promise<MovieCollection[]> }>();

/** The collections of this movie's publisher that hold it (Q-Tube movie playlists too). */
export function loadMovieCollections(item: CatalogItem): Promise<MovieCollection[]> {
  if (item.kind !== 'video' || item.episodes?.length || item.category === CATEGORY_SERIES) {
    return Promise.resolve([]);
  }
  const key = episodeIdentity(item.ref);
  const hit = collectionCache.get(key);
  if (hit && Date.now() - hit.at < COLLECTION_TTL) return hit.task;
  const task = loadMovieCollectionsNow(item).catch(() => {
    collectionCache.delete(key);
    return [];
  });
  lruSet(collectionCache, key, { at: Date.now(), task }, 50);
  return task;
}

async function loadMovieCollectionsNow(item: CatalogItem): Promise<MovieCollection[]> {
  const playlists = (
    await searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, item.ref.name)
  )
    .filter((hit) => hitCategory(hit) === CATEGORY_MOVIES && !isDeletedResource(hit))
    .slice(0, MAX_COLLECTION_PLAYLISTS);
  const docs = await mapLimited(playlists, 3, async (meta) => ({
    meta,
    doc: parsePlaylistDocument(await fetchResourceJson<unknown>(meta).catch(() => null)),
  }));
  const self = episodeIdentity(item.ref);
  const holding = docs.filter(({ doc }) =>
    doc?.videos?.some((video) => episodeIdentity(video) === self)
  );
  return mapLimited(holding, 2, async ({ meta, doc }) => {
    const others = (doc?.videos || [])
      .filter((video) => episodeIdentity(video) !== self)
      .slice(0, MAX_COLLECTION_MOVIES);
    const read = await mapLimited(others, 4, (video) =>
      hydrateCatalogItem(itemFromPlaylistVideo(video, meta.created)).catch(() => null)
    );
    return {
      ref: { name: meta.name, identifier: meta.identifier, service: 'PLAYLIST' as Service },
      title: doc?.title || meta.metadata?.title || '',
      items: read.filter(
        (movie): movie is CatalogItem => Boolean(movie) && isListableTitle(movie as CatalogItem)
      ),
    };
  });
}

/** The publisher's collections (Movies playlists) by name, newest first: one search. */
async function loadPublisherPlaylists(
  name: string,
  category: number
): Promise<Array<{ ref: TitleRef; title: string }>> {
  const playlists = await searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, name);
  return playlists
    .filter((hit) => hitCategory(hit) === category && !isDeletedResource(hit))
    .map((hit) => ({
      ref: { name: hit.name, identifier: hit.identifier, service: 'PLAYLIST' as Service },
      title: hit.metadata?.title?.trim() || '',
    }))
    .filter((row) => row.title);
}

export function loadPublisherCollections(name: string) {
  return loadPublisherPlaylists(name, CATEGORY_MOVIES);
}

/** The publisher's series (TV series playlists): episodes can be added to one. */
export function loadPublisherSeries(name: string) {
  return loadPublisherPlaylists(name, CATEGORY_SERIES);
}

/** After publishing a collection: its movies' pages, and its own page, show it on the next read. */
export function markCollectionPublished(ref?: TitleRef) {
  if (ref) invalidateResource(ref);
  invalidateQdnSearches(QTUBE_PLAYLIST_BASE);
  collectionCache.clear();
  moviePlaylistVideosCache = null;
}

export function markSeriesPublished(ref: TitleRef) {
  invalidateQdnSearches(QTUBE_PLAYLIST_BASE);
  invalidateTitleCaches(ref);
  if (!groupedSeriesCache) void dropList(SERIES_GROUPS_KEY);
}

export interface MovieVersion {
  ref: TitleRef;
  publisher: string;
  quality?: number;
  fileSize?: number;
}

/**
 * Other publishers' copies of a movie. The same title isn't enough (two films can share
 * one), so a different year or runtime rules a copy out, and without either to compare
 * it doesn't count.
 */
export async function loadMovieVersions(item: CatalogItem): Promise<MovieVersion[]> {
  const key = movieCopyKey(item);
  if (!key) return [];
  const candidates = (await listAllMovies())
    .filter(
      (row) =>
        !sameTitleRef(row.ref, item.ref) &&
        !samePublisher(row.ref.name, item.ref.name) &&
        movieCopyKey(row) === key
    )
    .slice(0, 8);
  const copies = await mapLimited(candidates, 4, (row) => hydrateCatalogItem(row).catch(() => null));
  return copies.flatMap((copy): MovieVersion[] => {
    if (!copy || !isListableTitle(copy) || isShortVideo(copy.duration) || !isSameMovie(item, copy)) {
      return [];
    }
    return [
      {
        ref: copy.ref,
        publisher: copy.ref.name,
        quality: resolveCatalogQuality(copy, {
          duration: copy.duration,
          fileSize: copy.fileSize,
        }),
        fileSize: copy.fileSize,
      },
    ];
  });
}

// A few copies are enough to show before publishing another.
const PUBLISHED_MATCH_LIMIT = 8;

/**
 * Titles on QDN under the name about to be published, by anyone: movies with the same name
 * (read for their runtime and quality) or series with the same show name.
 */
export async function loadPublishedMatches(
  kind: 'movie' | 'series',
  title: string
): Promise<CatalogItem[]> {
  if (kind === 'series') {
    const key = seriesKey(title);
    if (key.length < 2) return [];
    return (await collectGroupedSeries())
      .filter((item) => isListableTitle(item) && seriesKey(item.title) === key)
      .slice(0, PUBLISHED_MATCH_LIMIT);
  }
  const key = movieCopyKey({ title });
  if (!key) return [];
  const candidates = (await listAllMovies())
    .filter((row) => movieCopyKey(row) === key)
    .slice(0, PUBLISHED_MATCH_LIMIT);
  const read = await mapLimited(candidates, 4, (row) => hydrateCatalogItem(row).catch(() => null));
  return read.filter(
    (item): item is CatalogItem =>
      Boolean(item) && isListableTitle(item as CatalogItem) && !isShortVideo(item?.duration)
  );
}

// Every publish of a publisher, not just the newest page: some have hundreds.
async function searchPublisherResources(
  service: Service,
  identifier: string,
  name: string
) {
  const { hits } = await searchPaged(
    { service, identifier, name, includeMetadata: true },
    WHOLE_LIST_PAGE,
    WHOLE_LIST_MAX_PAGES
  );
  if (hits.length > 0) {
    return hits.filter((hit) => samePublisher(hit.name, name) && !isTombstoneHit(hit));
  }
  // All they published of this service, whatever app it is for: not to its end.
  const { hits: byName } = await searchPaged(
    { service, name, includeMetadata: true },
    WHOLE_LIST_PAGE,
    4
  );
  return byName.filter(
    (hit) =>
      samePublisher(hit.name, name) &&
      (hit.identifier || '').startsWith(identifier) &&
      !isTombstoneHit(hit)
  );
}

function ownedByPublisher(item: CatalogItem, name: string) {
  return publisherNames(item).some((publisher) => samePublisher(publisher, name));
}

export async function searchPublisherCatalog(name: string): Promise<{
  movies: CatalogItem[];
  series: CatalogItem[];
}> {
  const publisher = name.trim();
  if (!publisher) return { movies: [], series: [] };

  const [videos, playlists] = await Promise.all([
    searchPublisherResources('DOCUMENT', QTUBE_VIDEO_BASE, publisher),
    searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, publisher),
  ]);

  const videoItems = videos
    .filter(hasUsableVideoMetadata)
    .map((item) => fallbackItem(item, 'video'));
  const playlistItems = playlists.map((item) => fallbackItem(item, 'playlist'));
  const fromPlaylists = await videosFromMoviePlaylists(
    playlists.filter((item) => hitCategory(item) === CATEGORY_MOVIES),
    false,
    true
  );
  // As the main catalog: a numbered episode in another Q-Tube category (moved out) is no episode.
  const seriesVideoItems = videoItems.filter(
    (item) =>
      item.category === CATEGORY_SERIES ||
      (listedMatchesCategory(item, CATEGORY_MOVIES) &&
        looksLikeNumberedEpisode(item.title, item.ref.identifier))
  );
  const seriesPlaylistItems = playlistItems.filter(
    (item) => item.category === CATEGORY_SERIES
  );
  const series = (
    await catalogSeriesItemsAsync(seriesVideoItems, seriesPlaylistItems)
  ).sort((left, right) => (right.created || 0) - (left.created || 0));
  const hidden = groupedEpisodeIdentities(series);
  const movies = dedupeCatalog([
    ...videoItems.filter(
      (item) =>
        listedMatchesCategory(item, CATEGORY_MOVIES) &&
        !looksLikeNumberedEpisode(item.title, item.ref.identifier)
    ),
    ...fromPlaylists.filter((item) => ownedByPublisher(item, publisher)),
  ])
    .filter((item) => !hidden.has(episodeIdentity(item.ref)))
    .sort((left, right) => (right.created || 0) - (left.created || 0));

  if (movies.length === 0 && series.length === 0 && !isQortalAvailable()) {
    return {
      movies: catalogFromDemo({
        category: CATEGORY_MOVIES,
        limit: 80,
        offset: 0,
      }).filter((item) => ownedByPublisher(item, publisher)),
      series: catalogFromDemo({
        category: CATEGORY_SERIES,
        limit: 80,
        offset: 0,
      }).filter((item) => ownedByPublisher(item, publisher)),
    };
  }

  return { movies, series };
}

export async function loadPlaylistMembers(item: CatalogItem): Promise<CatalogItem[]> {
  if (!item.episodes?.length) return [];
  const loaded = await mapLimited(item.episodes, 4, (ref) => loadEpisode(ref));
  return loaded.filter((row): row is CatalogItem => Boolean(row));
}

function matchesSeriesQuery(item: CatalogItem, query?: string) {
  if (!query) return true;
  const episodeText = (item.episodes || [])
    .map((episode) => `${episode.label || ''} ${episode.episodeTitle || ''} ${episode.identifier}`)
    .join(' ');
  return matchesQuery(
    { ...item, description: `${item.description} ${episodeText}` },
    query
  );
}

/** `kept`: from the last visit, not scanned yet in this one (its episodes may be old). */
let groupedSeriesCache: { at: number; items: CatalogItem[]; kept?: boolean } | null = null;

function catalogSeriesItems(allVideoItems: CatalogItem[], playlistItems: CatalogItem[]) {
  // A video moved out of Subscreen never seeds or joins a series here.
  const videoItems = allVideoItems.filter((item) => !movedEntry(item.ref));
  const seeded = seedPlaylistEpisodes(videoItems, playlistItems);
  const grouped = groupSeriesItems([...videoItems, ...seeded]);
  const consumed = groupedEpisodeIdentities(grouped);
  const inPlaylist = new Set(
    seeded.flatMap((item) => (item.episodes || []).map((episode) => episodeIdentity(episode)))
  );
  const standalone = videoItems.filter(
    (item) =>
      !consumed.has(episodeIdentity(item.ref)) && !inPlaylist.has(episodeIdentity(item.ref))
  );
  const leftovers = groupOrphanEpisodes(standalone);
  return absorbSubsetSeries(
    mergeSameSeries(dedupeCatalog([...seeded, ...grouped, ...leftovers]))
  ).map((item) => splitSeriesVersions(item, seeded));
}

const PLAYLIST_HYDRATE_TTL = 5 * 60_000;
const playlistHydrateCache = new Map<string, { at: number; item: CatalogItem }>();

async function hydratePlaylistCatalogItems(playlists: CatalogItem[]) {
  return mapLimited(playlists, 4, async (item) => {
    if (item.episodes?.length && item.title && item.title !== 'Untitled') {
      return item;
    }
    const key = catalogKey(item);
    const cached = playlistHydrateCache.get(key);
    if (cached && Date.now() - cached.at < PLAYLIST_HYDRATE_TTL) return cached.item;
    const outcome = await fetchResource<unknown>(item.ref);
    if (outcome.status === 'deleted') return { ...item, removed: true };
    const data = outcome.status === 'ok' ? parsePlaylistDocument(outcome.data) : null;
    if (!data || (!data.title && !data.videos?.length)) return item;
    const hydrated = fromPlaylistDocument(
      {
        ...item.ref,
        size: 0,
        created: item.created || 0,
      } as SearchHit,
      data
    );
    lruSet(playlistHydrateCache, key, { at: Date.now(), item: hydrated }, 200);
    return hydrated;
  });
}

async function attachSeriesPlaylists(
  videoItems: CatalogItem[],
  playlistItems: CatalogItem[]
) {
  const orphans = videoItems.filter((item) => isOrphanEpisode(item));
  const orphanCounts = new Map<string, number>();
  for (const item of orphans) {
    const name = item.ref.name.trim();
    if (!name) continue;
    orphanCounts.set(name, (orphanCounts.get(name) || 0) + 1);
  }
  const orphanPublishers = [...orphanCounts.entries()]
    .filter(([, count]) => count >= 2)
    .map(([name]) => name);

  const missing = orphanPublishers.filter(
    (name) => !playlistItems.some((item) => samePublisher(item.ref.name, name))
  );
  const extraHits = (
    await mapLimited(missing, 2, (name) =>
      searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, name)
    )
  ).flat();
  const extraPlaylists = extraHits
    .map((hit) => fallbackItem(hit, 'playlist'))
    .filter(
      (item) =>
        listedMatchesCategory(item, CATEGORY_SERIES) ||
        !item.category
    );
  const combined = dedupeCatalog([...playlistItems, ...extraPlaylists]);
  const hydrateAll = combined.length <= 24;
  const targets = combined.filter(
    (item) =>
      !item.episodes?.length &&
      (hydrateAll ||
        orphanPublishers.some((name) => samePublisher(item.ref.name, name)))
  );
  if (targets.length === 0) return combined;
  const hydrated = await hydratePlaylistCatalogItems(targets);
  const byKey = new Map(hydrated.map((item) => [catalogKey(item), item]));
  return combined
    .map((item) => byKey.get(catalogKey(item)) || item)
    .filter((item) => !item.removed)
    .filter(
      (item) =>
        listedMatchesCategory(item, CATEGORY_SERIES) ||
        Boolean(item.episodes?.length)
    );
}

async function catalogSeriesItemsAsync(
  videoItems: CatalogItem[],
  playlistItems: CatalogItem[]
) {
  const playlists = await attachSeriesPlaylists(videoItems, playlistItems);
  // Every playlist's episode list is read first: a video in a playlist belongs to that show,
  // whatever its own title suggests.
  const targets = playlists.filter((item) => !item.episodes?.length);
  if (targets.length === 0) return catalogSeriesItems(videoItems, playlists);

  const hydrated = await hydratePlaylistCatalogItems(targets);
  const byKey = new Map(hydrated.map((item) => [catalogKey(item), item]));
  const updated = playlists.map((item) => byKey.get(catalogKey(item)) || item);
  return catalogSeriesItems(videoItems, updated);
}

async function seriesItemsFromHits(
  videos: SearchHit[],
  playlists: SearchHit[],
  extraVideos: CatalogItem[] = []
) {
  const videoItems = videos
    .filter(hasUsableVideoMetadata)
    .map((item) => fallbackItem(item, 'video', CATEGORY_SERIES))
    .filter((item) => listedMatchesCategory(item, CATEGORY_SERIES))
    .concat(extraVideos);
  const playlistItems = playlists
    .map((item) => fallbackItem(item, 'playlist', CATEGORY_SERIES))
    .filter((item) => listedMatchesCategory(item, CATEGORY_SERIES));
  return catalogSeriesItemsAsync(videoItems, playlistItems);
}

async function searchSeriesByQuery(query: string, genre?: number) {
  const [videos, playlists] = await Promise.all([
    searchCategoryHits({
      service: 'DOCUMENT',
      identifier: QTUBE_VIDEO_BASE,
      category: CATEGORY_SERIES,
      genre,
      query,
      limit: 40,
      includeMetadata: true,
    }),
    searchCategoryHits({
      service: 'PLAYLIST',
      identifier: QTUBE_PLAYLIST_BASE,
      category: CATEGORY_SERIES,
      genre,
      query,
      limit: 40,
      includeMetadata: true,
    }),
  ]);
  return seriesItemsFromHits(videos, playlists);
}


async function groupSeriesFromQdn(): Promise<CatalogItem[]> {
  const [videos, playlists, movieRows] = await Promise.all([
    searchCategoryPages({
      service: 'DOCUMENT',
      identifier: QTUBE_VIDEO_BASE,
      category: CATEGORY_SERIES,
      includeMetadata: true,
    }),
    searchCategoryPages({
      service: 'PLAYLIST',
      identifier: QTUBE_PLAYLIST_BASE,
      category: CATEGORY_SERIES,
      includeMetadata: true,
    }),
    searchCategoryPages({
      service: 'DOCUMENT',
      identifier: QTUBE_VIDEO_BASE,
      category: CATEGORY_MOVIES,
      includeMetadata: true,
    }),
  ]);
  // Parts published as Movies leave the Movies list, so they are listed here. Their genre
  // is a movie genre, which no series filter has.
  const movieEpisodes = movieRows
    .filter(hasUsableVideoMetadata)
    .map((hit) => fallbackItem(hit, 'video', CATEGORY_MOVIES))
    .filter(
      (item) =>
        listedMatchesCategory(item, CATEGORY_MOVIES) &&
        looksLikeNumberedEpisode(item.title, item.ref.identifier)
    )
    .map((item) => ({ ...item, subcategory: undefined, genres: undefined }));

  return seriesItemsFromHits(videos, playlists, movieEpisodes);
}

const SERIES_GROUPS_TTL = 120_000;
const SERIES_GROUPS_KEY = 'series';
let groupedSeriesInflight: Promise<CatalogItem[]> | null = null;
// Q-Tube: more of the titles that the node's search leaves out are known (lib/missingDetails.ts):
// the next groups are made anew, also while some are being made without them.
useMissingDetails.subscribe(() => {
  if (groupedSeriesCache) groupedSeriesCache = { ...groupedSeriesCache, at: 0 };
  groupedSeriesInflight = null;
});
let storedGroupsRead: Promise<void> | null = null;

function storeSeriesGroups(at: number, items: CatalogItem[]) {
  const slim = items.map((item) => {
    const { extracts: _extracts, ...rest } = item;
    return rest;
  });
  void keepList(SERIES_GROUPS_KEY, { at, items: slim });
}

/** Pull to refresh: the next list comes from the node, not from the searches and groups kept here. */
export function forgetCatalogSearches() {
  invalidateQdnSearches();
  if (groupedSeriesCache) groupedSeriesCache = { ...groupedSeriesCache, at: 0 };
}

/** Grouped TV series, stale-while-revalidate: concurrent callers share one scan. */
export async function collectGroupedSeries(): Promise<CatalogItem[]> {
  await loadStoredSeriesGroups();
  if (groupedSeriesCache && Date.now() - groupedSeriesCache.at < SERIES_GROUPS_TTL) {
    return groupedSeriesCache.items;
  }
  if (groupedSeriesInflight) return groupedSeriesInflight;
  const { v } = useMissingDetails.getState();
  const task = (async () => {
    const grouped = (await groupSeriesFromQdn()).filter(
      (item) => !isDeletedResource(item.ref)
    );
    // Q-Tube: made without titles that are known by now: not kept.
    if (grouped.length > 0 && useMissingDetails.getState().v !== v) return grouped;
    if (grouped.length > 0) {
      const at = Date.now();
      groupedSeriesCache = { at, items: grouped };
      storeSeriesGroups(at, grouped);
      return grouped;
    }
    // Nothing came back (node busy?): keep showing what we had.
    return groupedSeriesCache?.items.length ? groupedSeriesCache.items : grouped;
  })().finally(() => {
    if (groupedSeriesInflight === task) groupedSeriesInflight = null;
  });
  groupedSeriesInflight = task;
  return task;
}

/** Reads the groups of the last visit into memory, once. */
export function loadStoredSeriesGroups(): Promise<void> {
  storedGroupsRead ??= (async () => {
    const stored = await keptList<{ at: number; items: CatalogItem[] }>(SERIES_GROUPS_KEY);
    if (groupedSeriesCache || !Array.isArray(stored?.items)) return;
    const items = stored.items
      .filter((item) => isPlainObject(item) && isPlainObject(item.ref) && !isDeletedResource(item.ref))
      .map((item) => ({ ...item, quality: resolveCatalogQuality(item) }));
    const at = Number(stored.at) || 0;
    if (items.length > 0) groupedSeriesCache = { at, items, kept: Date.now() - at >= SERIES_GROUPS_TTL };
  })();
  return storedGroupsRead;
}

/** Grouped series already known this visit, no network. */
export function peekGroupedSeries(): CatalogItem[] {
  return groupedSeriesCache && !groupedSeriesCache.kept ? groupedSeriesCache.items : [];
}

/** The same, or else the last visit's (once loadStoredSeriesGroups ran): a list to show while a scan runs. */
export function shownGroupedSeries(): CatalogItem[] {
  return groupedSeriesCache?.items ?? [];
}

export type TitleLoadStatus = 'ok' | 'removed' | 'missing' | 'unavailable';

export interface TitleLoadResult {
  /** Set when status is 'ok'. */
  item: CatalogItem | null;
  status: TitleLoadStatus;
  /** Search-row data (title, publisher) to show while the body is not here yet. */
  placeholder?: CatalogItem;
}

/**
 * Loads a title for the title page and says why when it cannot:
 * - removed: the publisher replaced it with a tombstone
 * - unavailable: QDN knows it but the body is not on this node yet (retry with backoff)
 * - missing: this node does not know it (may still be propagating; retry briefly)
 */
export async function loadTitleResult(ref: TitleRef): Promise<TitleLoadResult> {
  if (isDeletedResource(ref)) return { item: null, status: 'removed' };
  if (isGroupedSeriesRef(ref)) {
    const stored = findGroupedSeries(peekGroupedSeries(), ref);
    const all = stored ? [] : await collectGroupedSeries();
    const grouped = stored || findGroupedSeries(all, ref);
    if (grouped) return { item: await hydrateCatalogItem(grouped), status: 'ok' };
    ensureDemoSeed();
    const demo = findGroupedSeries(
      groupSeriesItems(
        listDemoTitles().filter((item) => item.category === CATEGORY_SERIES)
      ),
      ref
    );
    if (demo) return { item: await finalizeCatalogItem(demo), status: 'ok' };
    return { item: null, status: all.length > 0 ? 'missing' : 'unavailable' };
  }

  const remote = await hydrateResourceResult({
    ...ref,
    size: 0,
    created: 0,
  });
  if (remote.status === 'deleted') return { item: null, status: 'removed' };
  if (remote.status === 'ok' && remote.item && remote.item.title !== 'Untitled') {
    const fromGroup = findGroupedSeries(peekGroupedSeries(), ref);
    return { item: await finalizeCatalogItem(fromGroup || remote.item), status: 'ok' };
  }

  const hit = await findExactResource(ref.service, ref.name, ref.identifier, {
    includeMetadata: true,
  });
  if (hit && isTombstoneHit(hit)) {
    markResourceDeleted(ref);
    return { item: null, status: 'removed' };
  }
  const kind: CatalogItem['kind'] = ref.service === 'PLAYLIST' ? 'playlist' : 'video';
  if (remote.status === 'ok' && remote.item) {
    // A readable body without a title: use the search row's title when there is one.
    const item = hit ? fallbackItem(hit, kind) : remote.item;
    return { item: await finalizeCatalogItem(item), status: 'ok' };
  }
  const demo = getDemoTitle(ref);
  if (demo?.removed) return { item: null, status: 'removed' };
  if (demo) return { item: await finalizeCatalogItem(withTitleOverride(demo)), status: 'ok' };
  const placeholder = hit ? fallbackItem(hit, kind) : undefined;
  if (remote.status === 'unavailable' || (remote.status === 'missing' && hit)) {
    return { item: null, status: 'unavailable', placeholder };
  }
  return { item: null, status: 'missing', placeholder };
}

export async function loadTitle(ref: TitleRef): Promise<CatalogItem | null> {
  return (await loadTitleResult(ref)).item;
}

export async function loadVideoFileSize(video: VideoRef): Promise<number | undefined> {
  if (!isPlayableVideoRef(video)) return undefined;
  const hit = await findExactResource('VIDEO', video.name, video.identifier);
  const size = normalizeFileSize(hit?.size);
  if (size && size >= 2 * 1024 * 1024) return size;
  const service = (video.service || 'VIDEO') as Service;
  if (service === 'VIDEO') return size;
  return undefined;
}

function videoForFileSize(item: CatalogItem): VideoRef | undefined {
  const playable = resolvePlayableVideo(item);
  if (playable) return playable;
  const episode = item.episodes?.find(
    (row) => (row.service || 'VIDEO') === 'VIDEO' && isPlayableVideoRef(row)
  );
  return episode;
}

async function finalizeCatalogItem(item: CatalogItem): Promise<CatalogItem> {
  let next = withoutMovedEpisodes(withTitleOverride(item));
  if (!normalizeFileSize(next.fileSize)) {
    const video = videoForFileSize(next);
    if (video) {
      const fileSize = await loadVideoFileSize(video);
      if (fileSize) next = { ...next, fileSize };
    }
  }
  const quality = resolveCatalogQuality(next);
  if (quality && quality !== next.quality) return { ...next, quality };
  return next;
}

type HydrateTrack = { complete: boolean };

async function loadEpisodeTracked(
  ref: VideoRef,
  track?: HydrateTrack
): Promise<CatalogItem | null> {
  const titleRef = {
    name: ref.name,
    identifier: ref.identifier,
    service: (ref.service as Service) || 'DOCUMENT',
  };
  const remote = await hydrateResourceResult({
    ...titleRef,
    size: 0,
    created: 0,
  });
  if (remote.status === 'deleted') return null;
  if (remote.status !== 'ok' && track) track.complete = false;
  if (remote.item && remote.item.title !== 'Untitled') return finalizeCatalogItem(remote.item);
  const demo = getDemoTitle(titleRef) ?? remote.item;
  return demo ? finalizeCatalogItem(demo) : demo;
}

export async function loadEpisode(ref: VideoRef): Promise<CatalogItem | null> {
  return loadEpisodeTracked(ref);
}

/** Saves a local copy of a title. Never throws (storage may be full). */
export function saveLocalTitle(item: CatalogItem) {
  upsertDemoTitle(item);
}

export async function loadPoster(item: CatalogItem): Promise<string | undefined> {
  return (await hydrateCatalogItem(item)).poster;
}

async function withEpisodeRuntime(item: CatalogItem, track: HydrateTrack): Promise<CatalogItem> {
  const hasDuration = Boolean(normalizeDuration(item.duration));
  const hasSize = Boolean(normalizeFileSize(item.fileSize));
  if ((hasDuration && hasSize) || !item.episodes?.[0]) {
    return finalizeCatalogItem(item);
  }
  const episode = await loadEpisodeTracked(item.episodes[0], track);
  const duration = normalizeDuration(item.duration) || normalizeDuration(episode?.duration);
  const fileSize = normalizeFileSize(item.fileSize) || normalizeFileSize(episode?.fileSize);
  const listedQuality = item.listedQuality || episode?.listedQuality;
  const videoCodec = item.videoCodec || episode?.videoCodec;
  return finalizeCatalogItem({
    ...item,
    ...(duration ? { duration } : {}),
    ...(fileSize ? { fileSize } : {}),
    ...(listedQuality ? { listedQuality } : {}),
    ...(videoCodec ? { videoCodec } : {}),
  });
}

async function hydrateSeasonSources(item: CatalogItem, track: HydrateTrack): Promise<CatalogItem> {
  const sources = collectSeriesSources([item]).filter((ref) => !isDeletedResource(ref));
  if (sources.length === 0) return item;
  if (
    sources.length === 1 &&
    item.ref.service === sources[0].service &&
    item.ref.name === sources[0].name &&
    item.ref.identifier === sources[0].identifier &&
    item.episodes?.length
  ) {
    return item;
  }

  const results = await mapLimited(sources, 4, (ref) =>
    hydrateResourceResult({
      ...ref,
      size: 0,
      created: item.created || 0,
    })
  );
  if (results.some((row) => row.status !== 'ok' && row.status !== 'deleted')) {
    track.complete = false;
  }
  // A season whose body did not arrive only has an identifier-derived title: skip it.
  const loaded = results
    .filter((row) => row.status === 'ok')
    .map((row) => row.item)
    .filter((row): row is CatalogItem => Boolean(row));
  if (!loaded.length) return item;

  const seasons = mergeSameSeries([item, ...loaded]);
  const merged = seasons[0] || item;
  const chosenPoster = await pickVerticalPosterAsync([item, merged, ...loaded]);
  return {
    ...merged,
    ref: item.ref,
    title: item.title || merged.title,
    sources,
    episodes: mergeEpisodeLists(item.episodes, merged.episodes, ...loaded.map((row) => row.episodes)),
    poster: chosenPoster.poster,
    posterRef: chosenPoster.posterRef || merged.posterRef || item.posterRef,
    description: longerText(merged.description, item.description),
    htmlDescription: merged.htmlDescription || item.htmlDescription,
  };
}

/** Merges a cached hydrated item over a (possibly newer) listing row. */
function mergeListingInto(cached: CatalogItem, listing: CatalogItem): CatalogItem {
  const chosenPoster = pickVerticalPoster([listing, cached]);
  return {
    ...listing,
    ...cached,
    ref: listing.ref,
    description: longerText(cached.description, listing.description),
    htmlDescription: cached.htmlDescription || listing.htmlDescription,
    category: cached.category || listing.category,
    created: listing.created || cached.created,
    duration: listing.duration || cached.duration,
    fileSize: listing.fileSize || cached.fileSize,
    quality: listing.quality || cached.quality,
    poster: chosenPoster.poster,
    posterRef: chosenPoster.posterRef || listing.posterRef || cached.posterRef,
    episodes: mergeEpisodeLists(listing.episodes, cached.episodes),
    sources: listing.sources || cached.sources,
  };
}

/**
 * Fills a listing row with its document (poster, description, runtime, size). Cached for
 * 3 minutes when every underlying read succeeded; concurrent calls share one load. A
 * title whose document is a tombstone, or that its owner moved out of Subscreen from
 * here, comes back with `removed: true`: hide it.
 */
export async function hydrateCatalogItem(item: CatalogItem): Promise<CatalogItem> {
  const key = catalogKey(item);
  if (isDeletedResource(item.ref)) return { ...item, removed: true };
  const moved = movedEntry(item.ref);
  if (moved) {
    // Hidden; after the first hour its document is read again (a fallback row or a cached
    // listing would not), so a move back in Q-Tube shows it again (noteDocumentCategory).
    if (Date.now() - moved.at < MOVED_BACK_AFTER_MS) return { ...item, removed: true };
    if (item.ref.service === 'VIDEO' || item.ref.service === 'DOCUMENT') {
      await hydrateResourceResult({ ...item.ref, size: 0, created: item.created || 0 });
    }
    if (movedEntry(item.ref)) return { ...item, removed: true };
  }
  const hit = hydrateCache.get(key);
  if (
    hit &&
    hit.complete &&
    Date.now() - hit.at < HYDRATE_TTL &&
    (hit.item.episodes?.length || 0) >= (item.episodes?.length || 0)
  ) {
    return withTitleOverride(mergeListingInto(hit.item, item));
  }
  const flightKey = `${key}#${item.episodes?.length || 0}`;
  const inflight = hydrateInflight.get(flightKey);
  if (inflight) return inflight;
  const task = hydrateCatalogItemNow(item, key).finally(() => {
    hydrateInflight.delete(flightKey);
  });
  hydrateInflight.set(flightKey, task);
  return task;
}

async function hydrateCatalogItemNow(item: CatalogItem, key: string): Promise<CatalogItem> {
  const track: HydrateTrack = { complete: true };
  const fromSources = await hydrateSeasonSources(item, track);
  const done = (resolved: CatalogItem) => {
    writeHydrateCache(key, resolved, track.complete);
    return resolved;
  };
  const hasRuntime = Boolean(normalizeDuration(fromSources.duration));
  if (
    fromSources.poster &&
    fromSources.title &&
    fromSources.title !== 'Untitled' &&
    hasFullDescription(fromSources) &&
    hasRuntime &&
    isListableTitle(fromSources) &&
    normalizeFileSize(fromSources.fileSize)
  ) {
    return done(await finalizeCatalogItem(fromSources));
  }
  const target = fromSources.posterRef || fromSources.ref;
  if (isGroupedSeriesRef(target) && !fromSources.posterRef) {
    return done(await withEpisodeRuntime(fromSources, track));
  }
  const result = await hydrateResourceResult({
    ...target,
    size: 0,
    created: fromSources.created || 0,
  });
  if (result.status === 'deleted' && sameTitleRef(target, item.ref)) {
    return done({ ...fromSources, removed: true });
  }
  if (result.status !== 'ok' && result.status !== 'deleted') track.complete = false;
  // Only a parsed document improves the row; a fallback would replace its metadata title.
  const hydrated = result.status === 'ok' ? result.item : null;
  if (!hydrated) {
    return done(await withEpisodeRuntime(fromSources, track));
  }
  const resolved =
    isGroupedSeriesRef(fromSources.ref) || fromSources.episodes?.length
      ? await withEpisodeRuntime(
          {
            ...fromSources,
            poster: pickVerticalPoster([fromSources, hydrated]).poster,
            description: longerText(hydrated.description, fromSources.description),
            htmlDescription: hydrated.htmlDescription || fromSources.htmlDescription,
            duration: fromSources.duration || hydrated.duration,
            fileSize: fromSources.fileSize || hydrated.fileSize,
            quality: fromSources.quality || hydrated.quality,
            listedQuality: fromSources.listedQuality || hydrated.listedQuality,
            videoCodec: fromSources.videoCodec || hydrated.videoCodec,
            episodes: mergeEpisodeLists(fromSources.episodes, hydrated.episodes),
          },
          track
        )
      : await finalizeCatalogItem({
          ...fromSources,
          ...hydrated,
          duration: fromSources.duration || hydrated.duration,
          fileSize: fromSources.fileSize || hydrated.fileSize,
          quality: fromSources.quality || hydrated.quality,
          category: hydrated.category || fromSources.category,
          created: fromSources.created || hydrated.created,
          episodes: mergeEpisodeLists(fromSources.episodes, hydrated.episodes),
          sources: fromSources.sources,
        });
  return done(resolved);
}

// ---------------------------------------------------------------------------
// Editing titles

export type TitleSearchMetadata = QdnSearchHit;

export type TitleEditSource =
  | {
      kind: 'video';
      /** DOCUMENT qtube_vid_<slug>_<id>_metadata: the Q-Tube video metadata document. */
      ref: TitleRef;
      raw: VideoMetadataDocument & Record<string, unknown>;
      /** The search row with metadata (title, description, tags) of that document. */
      meta?: TitleSearchMetadata;
    }
  | {
      kind: 'playlist';
      /** PLAYLIST qtube_playlist_<slug>_<id>: the Q-Tube playlist (series) document. */
      ref: TitleRef;
      raw: PlaylistMetadataDocument & Record<string, unknown>;
      meta?: TitleSearchMetadata;
    };

/** The document that holds a title's editable metadata, or null (virtual grouped series). */
export function editableDocumentRef(ref: TitleRef): TitleRef | null {
  if (isGroupedSeriesRef(ref)) return null;
  if (ref.service === 'PLAYLIST') return ref;
  if (ref.service === 'VIDEO') {
    return { service: 'DOCUMENT', name: ref.name, identifier: `${ref.identifier}_metadata` };
  }
  if (ref.service === 'DOCUMENT') return ref;
  return null;
}

/**
 * Freshly reads (no caches) the raw metadata document of a title for read-modify-write,
 * plus its search row (with metadata) so a republish can keep the QDN tags. Returns
 * null when the latest version cannot be read or is not a Q-Tube title document; then
 * refuse to edit and never publish defaults (guide 7.14).
 */
export async function loadTitleForEdit(ref: TitleRef): Promise<TitleEditSource | null> {
  const docRef = editableDocumentRef(ref);
  if (!docRef) return null;
  invalidateQdnSearches(docRef.identifier);
  const [outcome, meta] = await Promise.all([
    fetchResource<unknown>(docRef, { fresh: true }),
    findExactResource(docRef.service, docRef.name, docRef.identifier, { includeMetadata: true }),
  ]);
  if (outcome.status !== 'ok' || !isPlainObject(outcome.data)) return null;
  const raw = structuredClone(outcome.data) as Record<string, unknown>;
  if (typeof raw.title !== 'string') return null;
  if (docRef.service === 'PLAYLIST') {
    if (!Array.isArray(raw.videos)) return null;
    return {
      kind: 'playlist',
      ref: docRef,
      raw: raw as PlaylistMetadataDocument & Record<string, unknown>,
      meta: meta ?? undefined,
    };
  }
  return {
    kind: 'video',
    ref: docRef,
    raw: raw as VideoMetadataDocument & Record<string, unknown>,
    meta: meta ?? undefined,
  };
}

function twinRefs(ref: TitleRef): TitleRef[] {
  const refs = [ref];
  if (ref.service === 'DOCUMENT' && ref.identifier.endsWith('_metadata')) {
    refs.push({ ...ref, service: 'VIDEO', identifier: ref.identifier.replace(/_metadata$/, '') });
  } else if (ref.service === 'VIDEO') {
    refs.push({ ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` });
  }
  return refs;
}

function itemTouchesRef(item: CatalogItem, identities: Set<string>) {
  if (identities.has(episodeIdentity(item.ref))) return true;
  if (item.posterRef && identities.has(episodeIdentity(item.posterRef))) return true;
  if ((item.sources || []).some((source) => identities.has(episodeIdentity(source)))) return true;
  return (item.episodes || []).some((episode) => identities.has(episodeIdentity(episode)));
}

/**
 * Clears every cache that could serve stale data for this title after it was
 * republished or deleted: resource bodies, hydrated items (including grouped series
 * that contain it), playlist caches, the movie-playlist and grouped-series lists (kept
 * on screen but revalidated), publisher queries and every cached search. Catalog lists
 * in useCatalog are marked stale so they refresh on next mount.
 */
export function invalidateTitleCaches(ref: TitleRef): void {
  const refs = twinRefs(ref);
  const identities = new Set(refs.map((row) => episodeIdentity(row)));
  for (const row of refs) {
    invalidateResource(row);
    playlistHydrateCache.delete(resourceKey(row));
  }
  for (const [key, entry] of [...hydrateCache.entries()]) {
    if (itemTouchesRef(entry.item, identities)) hydrateCache.delete(key);
  }
  for (const [key, entry] of [...playlistHydrateCache.entries()]) {
    if (itemTouchesRef(entry.item, identities)) playlistHydrateCache.delete(key);
  }
  moviePlaylistVideosCache = null;
  if (groupedSeriesCache) {
    groupedSeriesCache = { ...groupedSeriesCache, at: 0 };
    storeSeriesGroups(0, groupedSeriesCache.items);
  }
  publisherQueryCache.clear();
  invalidateQdnSearches();
  markCatalogSessionStale();
}

/** Fields an edit can change on a CatalogItem. */
export type CatalogItemPatch = Partial<
  Pick<
    CatalogItem,
    | 'year'
    | 'title'
    | 'description'
    | 'htmlDescription'
    | 'poster'
    | 'category'
    | 'subcategory'
    | 'genres'
    | 'episodes'
    | 'removed'
    | 'movedTo'
    // A replaced video file:
    | 'extracts'
    | 'duration'
    | 'quality'
    | 'listedQuality'
    | 'videoCodec'
    | 'fileSize'
    | 'filename'
  >
>;

/**
 * Shows a just-edited title with its new values everywhere at once, for 10 minutes
 * (until the network copy catches up): stores an override applied to every item built
 * for that ref, patches cached catalog lists, grouped series and the local title copy,
 * then invalidateTitleCaches(ref). Pass `{ removed: true }` after publishing a tombstone:
 * the ref is then treated as deleted and dropped from lists. Pass `movedTo` (with the
 * new category) after moving a video to a Q-Tube category outside Subscreen: it is
 * remembered on this device as moved (not deleted), dropped from lists and from the
 * episode lists of every series.
 */
export function applyLocalTitleUpdate(ref: TitleRef, patch: CatalogItemPatch): void {
  const refs = twinRefs(ref);
  const at = Date.now();
  for (const row of refs) {
    titleOverrides.set(resourceKey(row), { at, patch: { ...patch } });
  }
  invalidateTitleCaches(ref);
  if (patch.removed) {
    for (const row of refs) deletedRefs.add(resourceKey(row));
  }
  const movedTo = patch.movedTo;
  if (movedTo) markTitlesMoved(refs, movedTo);
  const keys = new Set(refs.map((row) => resourceKey(row)));
  const { episodes: _episodes, movedTo: _movedTo, ...shared } = patch;
  const update = (item: CatalogItem): CatalogItem | null => {
    if (keys.has(catalogKey(item))) {
      if (patch.removed || movedTo) return null;
      return { ...item, ...patch, ref: item.ref };
    }
    // A grouped series built from this one playlist shows the playlist's own text.
    const only = item.sources?.length === 1 ? item.sources[0] : null;
    if (isGroupedSeriesRef(item.ref) && only && keys.has(resourceKey(only))) {
      if (patch.removed) return null;
      return { ...item, ...shared, ref: item.ref };
    }
    return movedTo ? dropMoved(item) : item;
  };
  patchCatalogSession(update);
  if (groupedSeriesCache) {
    const items = groupedSeriesCache.items
      .map((item) => update(item))
      .filter((item): item is CatalogItem => Boolean(item));
    groupedSeriesCache = { ...groupedSeriesCache, at: 0, items };
    storeSeriesGroups(0, items);
  }
  for (const row of refs) {
    const local = getDemoTitle(row);
    if (local && !patch.removed) upsertDemoTitle({ ...local, ...patch, ref: local.ref });
  }
}

// ---------------------------------------------------------------------------
// Ratings

export function rowTime(row: SearchHit) {
  return Number(row.updated ?? row.created) || 0;
}

export function ratingIdentifier(ref: TitleRef) {
  return `${SUBSCREEN_RATING_BASE}${titleHash(ref.service, ref.name, ref.identifier)}`;
}

/** The trailing ` score:N[ cleared]` part Subscreen writes, so the title in front never matches. */
function ratingTail(row: SearchHit) {
  const description = resourceDescription(row);
  const at = description.lastIndexOf(' score:');
  return at >= 0 ? description.slice(at + 1) : description;
}

export function scoreFromRatingHit(row: SearchHit, data?: RatingDocument | null) {
  const fromJson = Number(data?.score);
  if (fromJson >= 1 && fromJson <= 10) return fromJson;
  const match = ratingTail(row).match(/^score:(\d+(?:\.\d+)?)/i);
  if (!match) return undefined;
  const fromMeta = Number(match[1]);
  return fromMeta >= 1 && fromMeta <= 10 ? fromMeta : undefined;
}

/** A withdrawn rating: tombstone body, `cleared`, or score 0 (outside 1-10, so old clients skip it too). */
export function ratingHitCleared(row: SearchHit) {
  if (isTombstoneHit(row)) return true;
  return /^score:0(?![\d.])|\bcleared\s*$/i.test(ratingTail(row));
}

function scoreFromRatingBody(data: unknown): number | 'cleared' | undefined {
  if (isTombstone(data)) return 'cleared';
  if (!isPlainObject(data)) return undefined;
  const score = Number(data.score);
  if (data.score !== undefined && score === 0) return 'cleared';
  return score >= 1 && score <= 10 ? score : undefined;
}

export interface RatingScore {
  publisher: string;
  score: number;
  updated: number;
}

const RATING_TTL = 120_000;
const RATING_CACHE_MAX = 500;
const LOCAL_RATING_MAX_AGE = 30 * 60_000;
const ratingCache = new Map<string, { at: number; scores: RatingScore[] }>();
const ratingInflight = new Map<string, Promise<RatingScore[]>>();

async function fetchRatingRows(identifier: string) {
  const rows: SearchHit[] = [];
  for (let page = 0; page < 5; page += 1) {
    const hits = await searchResources({
      service: 'DOCUMENT',
      identifier,
      prefix: true,
      limit: 100,
      offset: page * 100,
      includeMetadata: true,
    });
    rows.push(...hits);
    if (hits.length < 100) break;
  }
  return rows;
}

/**
 * Every rater's current score for a title (remote only, one per name, newest wins,
 * withdrawn ratings skipped). Scores come from the search metadata (`score:N`); only
 * rows without it are fetched, 5 at a time. Cached 2 minutes, concurrent calls merged.
 */
export async function loadRemoteRatingScores(ref: TitleRef): Promise<RatingScore[]> {
  const identifier = ratingIdentifier(ref);
  const cached = ratingCache.get(identifier);
  if (cached && Date.now() - cached.at < RATING_TTL) return cached.scores;
  const inflight = ratingInflight.get(identifier);
  if (inflight) return inflight;

  const task = (async () => {
    const rows = await fetchRatingRows(identifier);
    const newest = new Map<string, SearchHit>();
    for (const row of rows) {
      if ((row.identifier ?? '') !== identifier || !row.name) continue;
      const key = row.name.trim().toLowerCase();
      const current = newest.get(key);
      if (!current || rowTime(row) > rowTime(current)) newest.set(key, row);
    }
    const scores: RatingScore[] = [];
    const needJson: SearchHit[] = [];
    for (const row of newest.values()) {
      if (ratingHitCleared(row)) continue;
      const score = scoreFromRatingHit(row);
      if (score) scores.push({ publisher: row.name, score, updated: rowTime(row) });
      else needJson.push(row);
    }
    const fetched = await mapLimited(needJson, 5, async (row) => {
      const outcome = await fetchResource<unknown>(row);
      if (outcome.status !== 'ok') return null;
      const score = scoreFromRatingBody(outcome.data);
      return typeof score === 'number'
        ? { publisher: row.name, score, updated: rowTime(row) }
        : null;
    });
    for (const row of fetched) if (row) scores.push(row);
    // An empty answer may be a failed search: cache only real results.
    if (rows.length > 0) {
      lruSet(ratingCache, identifier, { at: Date.now(), scores }, RATING_CACHE_MAX);
    }
    return scores;
  })().finally(() => {
    ratingInflight.delete(identifier);
  });
  ratingInflight.set(identifier, task);
  return task;
}

function summarize(scores: Array<{ publisher: string; score: number }>, user?: string): RatingSummary {
  const count = scores.length;
  const average = count ? scores.reduce((sum, row) => sum + row.score, 0) / count : 0;
  const userKey = user?.trim().toLowerCase();
  const userScore = userKey
    ? scores.find((row) => row.publisher.trim().toLowerCase() === userKey)?.score
    : undefined;
  return { average, count, userScore };
}

function withUserScore(
  scores: Array<{ publisher: string; score: number }>,
  user: string,
  score: number
) {
  const key = user.trim().toLowerCase();
  const others = scores.filter((row) => row.publisher.trim().toLowerCase() !== key);
  return score > 0 ? [...others, { publisher: user, score }] : others;
}

function localRatingFor(identifier: string, user: string) {
  const key = user.trim().toLowerCase();
  return listDemoRatings().find(
    (row) => row.identifier === identifier && row.publisher.trim().toLowerCase() === key
  );
}

/**
 * Average, count and the viewer's score. On Qortal the local copy of the viewer's own
 * rating only bridges a pending publish: it is dropped once the published document
 * matches, after 30 minutes, or when it predates this format. Demo-mode ratings never
 * count on Qortal.
 */
export async function loadRatingSummary(
  ref: TitleRef,
  currentUser?: string | null
): Promise<RatingSummary> {
  const identifier = ratingIdentifier(ref);
  let scores: Array<{ publisher: string; score: number }> = [
    ...(await loadRemoteRatingScores(ref)),
  ];
  const user = currentUser?.trim() || '';
  const onQortal = isQortalAvailable();

  if (!onQortal) {
    if (scores.length === 0) {
      for (const row of listDemoRatings()) {
        if (row.identifier === identifier) {
          scores = withUserScore(scores, row.publisher, Number(row.document.score) || 0);
        }
      }
    }
    const local = user ? localRatingFor(identifier, user) : undefined;
    if (local) scores = withUserScore(scores, user, Number(local.document.score) || 0);
    return summarize(scores, user);
  }

  const local = user ? localRatingFor(identifier, user) : undefined;
  if (local) {
    if (!local.savedAt) {
      removeDemoRating(local.publisher, identifier);
    } else {
      const localScore = Number(local.document.score) || 0;
      const outcome = await fetchResource<unknown>(
        { service: 'DOCUMENT', name: user, identifier },
        { fresh: true }
      );
      const body =
        outcome.status === 'ok'
          ? scoreFromRatingBody(outcome.data)
          : outcome.status === 'deleted'
            ? 'cleared'
            : undefined;
      const remoteScore = body === 'cleared' ? 0 : body;
      if (remoteScore !== undefined) scores = withUserScore(scores, user, remoteScore);
      const expired = Date.now() - local.savedAt > LOCAL_RATING_MAX_AGE;
      if (remoteScore === localScore || expired) {
        removeDemoRating(local.publisher, identifier);
      } else {
        scores = withUserScore(scores, user, localScore);
      }
    }
  }
  return summarize(scores, user);
}

/** Summaries for many titles (aligned with `refs`), 5 titles at a time, sharing the cache. */
export async function loadRatingSummaries(
  refs: TitleRef[],
  currentUser?: string | null
): Promise<RatingSummary[]> {
  return mapLimited(refs, 5, (ref) =>
    loadRatingSummary(ref, currentUser).catch(() => ({ average: 0, count: 0 }))
  );
}

/** Cached summary without network (null when not loaded in the last 2 minutes). */
export function peekRatingSummary(
  ref: TitleRef,
  currentUser?: string | null
): RatingSummary | null {
  const identifier = ratingIdentifier(ref);
  const cached = ratingCache.get(identifier);
  if (!cached || Date.now() - cached.at > RATING_TTL) return null;
  const user = currentUser?.trim() || '';
  let scores: Array<{ publisher: string; score: number }> = cached.scores;
  const local = user ? localRatingFor(identifier, user) : undefined;
  if (local?.savedAt && Date.now() - local.savedAt <= LOCAL_RATING_MAX_AGE) {
    scores = withUserScore(scores, user, Number(local.document.score) || 0);
  }
  return summarize(scores, user);
}

/** Call after publishing a rating, before reloading the summary. */
export function invalidateRatingSummary(ref: TitleRef, publisher?: string | null) {
  const identifier = ratingIdentifier(ref);
  ratingCache.delete(identifier);
  invalidateQdnSearches(identifier);
  if (publisher) invalidateResource({ service: 'DOCUMENT', name: publisher, identifier });
}

/** Local copy of the user's rating while the publish is pending (savedAt defaults to now). */
export function saveLocalRating(
  publisher: string,
  document: RatingDocument,
  options?: { savedAt?: number }
) {
  upsertDemoRating(publisher, document, options);
}

/** Drop the pending local copy, e.g. when the user declined the publish. */
export function clearLocalRating(publisher: string, ref: TitleRef) {
  removeDemoRating(publisher, ratingIdentifier(ref));
}

// ---------------------------------------------------------------------------
// Credits (open wiki: every user publishes DOCUMENT subscreen_credits_<titleHash>)

export type CreditDocumentRecord = CreditRecord & { identifier: string };

async function creditRecordsFromRows(
  rows: SearchHit[],
  expectedIdentifier?: string
): Promise<CreditDocumentRecord[]> {
  const valid = rows.filter(
    (row) =>
      Boolean(row.name) &&
      typeof row.identifier === 'string' &&
      row.identifier.startsWith(SUBSCREEN_CREDITS_BASE) &&
      (!expectedIdentifier || row.identifier === expectedIdentifier) &&
      !isTombstoneHit(row)
  );
  const docs = await mapLimited(valid, 5, async (row): Promise<CreditDocumentRecord | null> => {
    const document = parseCreditsDocument(await fetchResourceJson<unknown>(row), {
      expectedIdentifier: row.identifier,
      publisher: row.name,
    });
    return document
      ? { publisher: row.name, updated: rowTime(row), identifier: row.identifier, document }
      : null;
  });
  return docs.filter((row): row is CreditDocumentRecord => Boolean(row));
}

function demoCreditRecords(identifier?: string): CreditDocumentRecord[] {
  return listDemoCredits()
    .filter((row) => !identifier || row.identifier === identifier)
    .map((row) => {
      const document = parseCreditsDocument(row.document, {
        expectedIdentifier: row.identifier,
        publisher: row.publisher,
      });
      return document
        ? { publisher: row.publisher, identifier: row.identifier, document }
        : null;
    })
    .filter((row): row is CreditDocumentRecord => Boolean(row));
}

/** Every publisher's validated credits document for one title (no merge). */
export async function loadCreditDocuments(ref: TitleRef): Promise<CreditDocumentRecord[]> {
  const identifier = creditsIdentifier(ref);
  const rows = await searchResources({
    service: 'DOCUMENT',
    identifier,
    prefix: true,
    limit: 50,
  });
  if (rows.length > 0 || isQortalAvailable()) return creditRecordsFromRows(rows, identifier);
  return demoCreditRecords(identifier);
}

/** Who may hide credits for everyone on this title (its publisher; none for grouped series). */
export function creditOwners(ref: TitleRef, item?: CatalogItem | null): string[] {
  const names = item ? publisherNames(item) : [];
  if (!isGroupedSeriesRef(ref)) names.push(ref.name);
  return [...new Set(names.map((name) => name.trim()).filter(Boolean))];
}

/** Merged, removal-aware credits for a title (see mergeCredits in utils/credits). */
export async function loadMergedCredits(
  ref: TitleRef,
  owners: string[] = creditOwners(ref)
): Promise<CreditEntry[]> {
  return mergeCredits(await loadCreditDocuments(ref), owners);
}

export type OwnCreditsResult =
  | { ok: true; document: CreditsDocument | null }
  | { ok: false };

/**
 * Fresh read of `name`'s own credits document for read-modify-write. `document` is
 * null when there is none yet (or it is deleted/unreadable JSON). `ok: false` means it
 * exists but could not be read now: do not publish (it would drop its entries).
 */
export async function loadOwnCredits(ref: TitleRef, name: string): Promise<OwnCreditsResult> {
  const identifier = creditsIdentifier(ref);
  if (!isQortalAvailable()) {
    const local = listDemoCredits().find(
      (row) => row.identifier === identifier && samePublisher(row.publisher, name)
    );
    return {
      ok: true,
      document: local
        ? parseCreditsDocument(local.document, { expectedIdentifier: identifier, publisher: name })
        : null,
    };
  }
  const outcome = await fetchResource<unknown>(
    { service: 'DOCUMENT', name, identifier },
    { fresh: true }
  );
  if (outcome.status === 'ok') {
    return {
      ok: true,
      document: parseCreditsDocument(outcome.data, { expectedIdentifier: identifier, publisher: name }),
    };
  }
  if (outcome.status === 'unavailable') {
    invalidateQdnSearches(identifier);
    // A failed search must not read as "no document": publishing would drop every entry.
    const { reachable, hits } = await searchResourcesChecked({
      service: 'DOCUMENT',
      name,
      identifier,
      prefix: true,
      limit: 20,
    });
    const wanted = name.trim().toLowerCase();
    const hit = hits.find(
      (row) =>
        (row.identifier ?? 'default') === identifier &&
        (row.name || '').trim().toLowerCase() === wanted
    );
    return !reachable || hit ? { ok: false } : { ok: true, document: null };
  }
  return { ok: true, document: null };
}

/** Call after publishing a credits document so every credits read is fresh. */
export function invalidateCredits(ref: TitleRef, publisher?: string | null) {
  const identifier = creditsIdentifier(ref);
  invalidateQdnSearches(SUBSCREEN_CREDITS_BASE);
  if (publisher) invalidateResource({ service: 'DOCUMENT', name: publisher, identifier });
}

export function saveLocalCredits(publisher: string, document: CreditsDocument) {
  upsertDemoCredits(publisher, document);
}

/**
 * A title's trailer is its newest VIDEO at the title's trailer identifier. Its old
 * document is not read: a batch publish could leave one pointing at a file that never
 * landed, and every file it could point at is found here too.
 */
export async function loadTrailer(ref: TitleRef): Promise<TrailerDocument | null> {
  const identifier = trailerVideoId(ref);
  const remote = await searchResources({
    service: 'VIDEO',
    identifier,
    prefix: false,
    includeMetadata: true,
    limit: 20,
  });
  const newest = remote
    .filter((row) => row.identifier === identifier && !isTombstoneHit(row))
    .sort((a, b) => rowTime(b) - rowTime(a))[0];
  if (newest) {
    const meta = newest.metadata as { title?: string; files?: unknown } | undefined;
    const files = Array.isArray(meta?.files) ? (meta.files as unknown[]) : [];
    return {
      titleRef: ref,
      video: { name: newest.name, identifier, service: 'VIDEO' },
      filename: typeof files[0] === 'string' ? files[0] : undefined,
      title: meta?.title,
    };
  }
  // Only the browser preview keeps trailers locally: in Hub, QDN is the answer.
  return isQortalAvailable() ? null : getDemoTrailer(ref);
}

export function saveLocalTrailer(publisher: string, document: TrailerDocument) {
  upsertDemoTrailer(publisher, document);
}

function createdAt(row: SearchHit) {
  return typeof row.created === 'number' && row.created > 0 ? row.created : undefined;
}

export interface CreditIndex {
  roles: Map<string, CreditRole[]>;
  movies: Map<string, number>;
  series: Map<string, number>;
  /** True when more credits documents exist than were read (bounded paging). */
  partial?: boolean;
}

function creditPersonKeys(entry: CreditEntry) {
  return [
    `${entry.personRef.name}:${entry.personRef.identifier}`,
    entry.personRef.identifier,
    `name:${personNameKey(entry.displayName)}`,
  ].filter((key) => key && !key.endsWith(':'));
}

function creditTitleKind(ref: TitleRef): 'movie' | 'series' {
  const identifier = ref.identifier || '';
  if (
    ref.service === 'PLAYLIST' ||
    identifier.startsWith(QTUBE_PLAYLIST_BASE) ||
    identifier.startsWith(SUBSCREEN_SERIES_BASE)
  ) {
    return 'series';
  }
  return 'movie';
}

function creditTitleKey(ref: TitleRef) {
  return `${ref.service}:${ref.name}:${ref.identifier}`;
}

function addCreditIndex(
  roles: Map<string, Set<CreditRole>>,
  movies: Map<string, Set<string>>,
  series: Map<string, Set<string>>,
  titleRef: TitleRef,
  entry: CreditEntry
) {
  const kind = creditTitleKind(titleRef);
  const title = creditTitleKey(titleRef);
  for (const key of creditPersonKeys(entry)) {
    const roleSet = roles.get(key) ?? new Set<CreditRole>();
    roleSet.add(entry.role);
    roles.set(key, roleSet);
    const bucket = kind === 'series' ? series : movies;
    const titles = bucket.get(key) ?? new Set<string>();
    titles.add(title);
    bucket.set(key, titles);
  }
}

function maxCount(keys: string[], counts: Map<string, number>) {
  return Math.max(0, ...keys.map((key) => counts.get(key) || 0));
}

/**
 * True when a removal in `list` by someone other than the title's base owner could hide
 * an entry it did not add: only the full owner set (grouped-series, poster and comments
 * publishers; see creditOwners with the item) can tell whether it applies.
 */
function needsItemOwners(list: CreditDocumentRecord[], baseOwners: string[]) {
  const entries = list.flatMap((record) => record.document.people);
  return list.some((record) =>
    (record.document.removed || []).some(
      (removal) =>
        !baseOwners.some((owner) => samePublisher(owner, removal.by)) &&
        entries.some(
          (entry) =>
            sameCredit(removal as CreditEntry, entry) && !samePublisher(removal.by, entry.addedBy)
        )
    )
  );
}

/** Groups credits documents by title and merges each title's (removal-aware). */
async function mergeCreditRecordsByTitle(records: CreditDocumentRecord[]) {
  const byTitle = new Map<string, CreditDocumentRecord[]>();
  for (const record of records) {
    const list = byTitle.get(record.identifier) ?? [];
    list.push(record);
    byTitle.set(record.identifier, list);
  }
  return mapLimited([...byTitle.values()], 4, async (list) => {
    const titleRef = list[0].document.titleRef;
    let owners = creditOwners(titleRef);
    if (needsItemOwners(list, owners)) {
      // Same owner set as the title page (TitleCredits / useTitle).
      const item = await loadTitle(titleRef).catch(() => null);
      if (item) owners = creditOwners(titleRef, item);
    }
    return { titleRef, people: mergeCredits(list, owners) };
  });
}

const CREDIT_INDEX_PAGES = 3;

async function loadAllCreditRecords(): Promise<{ records: CreditDocumentRecord[]; partial: boolean }> {
  const { hits, partial } = await searchPaged(
    { service: 'DOCUMENT', identifier: SUBSCREEN_CREDITS_BASE, prefix: true },
    100,
    CREDIT_INDEX_PAGES
  );
  if (hits.length > 0 || isQortalAvailable()) {
    return { records: await creditRecordsFromRows(hits), partial };
  }
  return { records: demoCreditRecords(), partial: false };
}

/**
 * The videos and playlists listed in Movies and Series right now, by name and identifier,
 * or null when the listing is too long or empty to say a title isn't there.
 */
async function loadLiveTitleKeys() {
  const pages = await Promise.all(
    [CATEGORY_MOVIES, CATEGORY_SERIES].flatMap((category) =>
      (['DOCUMENT', 'PLAYLIST'] as const).map((service) =>
        searchPaged(
          {
            service,
            identifier: service === 'DOCUMENT' ? QTUBE_VIDEO_BASE : QTUBE_PLAYLIST_BASE,
            description: `category:${category};`,
          },
          WHOLE_LIST_PAGE,
          WHOLE_LIST_MAX_PAGES
        )
      )
    )
  );
  const hits = pages.flatMap((page) => page.hits);
  if (hits.length === 0 || pages.some((page) => page.partial)) return null;
  return new Set(
    hits.filter((hit) => !isTombstoneHit(hit)).map((hit) => liveTitleKey(hit.name, hit.identifier))
  );
}

function liveTitleKey(name: string, identifier: string) {
  return `${name.trim().toLowerCase()}:${identifier}`;
}

/** `listedOnly`: credits on titles that are gone or left Subscreen don't count. */
export async function loadCreditIndex(listedOnly = false): Promise<CreditIndex> {
  const [{ records, partial }, live] = await Promise.all([
    loadAllCreditRecords(),
    listedOnly ? loadLiveTitleKeys().catch(() => null) : Promise.resolve(null),
  ]);
  const roles = new Map<string, Set<CreditRole>>();
  const movies = new Map<string, Set<string>>();
  const series = new Map<string, Set<string>>();
  for (const { titleRef, people } of await mergeCreditRecordsByTitle(records)) {
    if (isDeletedResource(titleRef)) continue;
    if (
      live &&
      !isGroupedSeriesRef(titleRef) &&
      !live.has(liveTitleKey(titleRef.name, titleRef.identifier))
    ) {
      continue;
    }
    people.forEach((entry) => addCreditIndex(roles, movies, series, titleRef, entry));
  }
  return {
    roles: new Map([...roles.entries()].map(([key, set]) => [key, [...set]])),
    movies: new Map([...movies.entries()].map(([key, set]) => [key, set.size])),
    series: new Map([...series.entries()].map(([key, set]) => [key, set.size])),
    partial,
  };
}

export async function loadCreditRoles(): Promise<Map<string, CreditRole[]>> {
  return (await loadCreditIndex()).roles;
}

export function attachPersonRoles(
  people: MergedPerson[],
  roles: Map<string, CreditRole[]>
): MergedPerson[] {
  return attachPersonCredits(people, {
    roles,
    movies: new Map(),
    series: new Map(),
  });
}

export function attachPersonCredits(
  people: MergedPerson[],
  index: CreditIndex
): MergedPerson[] {
  return people.map((person) => {
    const keys = [
      `${person.ref.name}:${person.ref.identifier}`,
      person.ref.identifier,
      `name:${personNameKey(person.displayName)}`,
    ];
    const merged = [...new Set(keys.flatMap((key) => index.roles.get(key) || []))];
    const movieCount = maxCount(keys, index.movies);
    const seriesCount = maxCount(keys, index.series);
    return {
      ...person,
      roles: merged,
      movieCount,
      seriesCount,
      titleCount: movieCount + seriesCount,
    };
  });
}

/** People directory/search. Without a query: bounded paging (300 newest) with `partial`. */
export async function searchPeopleResult(
  query?: string,
  limit = 80
): Promise<{ people: MergedPerson[]; partial: boolean }> {
  const { hits: remote, partial } = query
    ? {
        hits: await searchResources({
          service: 'DOCUMENT',
          identifier: SUBSCREEN_PERSON_BASE,
          query,
          limit,
        }),
        partial: false,
      }
    : await searchPaged(
        { service: 'DOCUMENT', identifier: SUBSCREEN_PERSON_BASE, prefix: true },
        100,
        3
      );
  const rows = remote.filter(
    (row) =>
      Boolean(row.name) &&
      typeof row.identifier === 'string' &&
      row.identifier.startsWith(SUBSCREEN_PERSON_BASE) &&
      !row.identifier.startsWith(SUBSCREEN_PERSON_PROFILE_BASE) &&
      !isTombstoneHit(row)
  );

  const people: MergedPerson[] = [];
  if (rows.length > 0 || isQortalAvailable()) {
    const loaded = await mapLimited(rows, 5, async (row): Promise<MergedPerson | null> => {
      const data = parsePersonDocument(await fetchResourceJson<unknown>(row));
      if (!data) return null;
      return {
        ref: { name: row.name, identifier: row.identifier, service: 'DOCUMENT' },
        displayName: data.displayName,
        bio: data.bio,
        photo: data.photo,
        created: createdAt(row),
      };
    });
    people.push(...loaded.filter((person): person is MergedPerson => person !== null));
  } else {
    for (const row of listDemoPeople()) {
      if (
        query &&
        !`${row.document.displayName} ${row.document.bio || ''}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ) {
        continue;
      }
      people.push({
        ref: {
          name: row.publisher,
          identifier: row.identifier,
          service: 'DOCUMENT',
        },
        displayName: row.document.displayName,
        bio: row.document.bio,
        photo: row.document.photo,
      });
    }
  }

  const seen = new Set<string>();
  return {
    people: mergePeopleByName(
      people.filter((person) => {
        const key = `${person.ref.name}:${person.ref.identifier}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
    ),
    partial,
  };
}

export async function searchPeople(query?: string, limit = 80): Promise<MergedPerson[]> {
  return (await searchPeopleResult(query, limit)).people;
}

export async function loadPersonByName(
  displayName: string,
  o: { scanAll?: boolean } = {}
): Promise<MergedPerson | null> {
  const key = personNameKey(displayName);
  if (!key) return null;
  const queried = await searchPeople(displayName);
  const matches = queried.filter((person) => personNameKey(person.displayName) === key);
  if (matches.length > 0) return matches[0];
  if (o.scanAll === false) return null;
  const all = await searchPeople();
  const found = all.find((person) => personNameKey(person.displayName) === key);
  if (found) return found;
  const roles = (await loadCreditRoles()).get(`name:${key}`);
  if (!roles?.length) return null;
  return {
    ref: {
      name: 'subscreen',
      identifier: `${SUBSCREEN_PERSON_BASE}${personSlug(displayName) || 'person'}`,
      service: 'DOCUMENT',
    },
    displayName: key.replace(/\b\w/g, (letter) => letter.toUpperCase()),
    roles,
  };
}

export async function loadPerson(ref: PersonRef): Promise<MergedPerson | null> {
  const data = parsePersonDocument(await fetchResourceJson<unknown>(ref));
  if (data) {
    return {
      ref,
      displayName: data.displayName,
      bio: data.bio,
      photo: data.photo,
    };
  }
  return getDemoPerson(ref) ?? null;
}

export function saveLocalPerson(
  publisher: string,
  identifier: string,
  document: PersonDocument
) {
  upsertDemoPerson(publisher, identifier, document);
}

export function parsePersonProfile(value: unknown): PersonProfileDocument | null {
  if (!isPlainObject(value) || isTombstone(value)) return null;
  const displayName =
    typeof value.displayName === 'string' ? value.displayName.trim() : '';
  const bio = typeof value.bio === 'string' ? value.bio.trim() : '';
  if (!displayName) return null;
  return { displayName, bio: bio.slice(0, PERSON_BIO_MAX) };
}

export async function loadPersonProfile(
  displayName: string,
  ownerName?: string | null
): Promise<(PersonProfileDocument & { publisher: string }) | null> {
  const identifier = personProfileIdentifier(displayName);
  const owner = ownerName?.trim();
  if (owner) {
    const direct = parsePersonProfile(
      await fetchResourceJson<unknown>({
        name: owner,
        service: 'DOCUMENT',
        identifier,
      })
    );
    if (direct) return { ...direct, publisher: owner };
  }

  const hits = await searchResources({
    service: 'DOCUMENT',
    identifier,
    limit: 20,
    prefix: false,
  });
  const ownerKey = owner ? personNameKey(owner) : personNameKey(displayName);
  for (const row of hits) {
    if (row.identifier !== identifier || personNameKey(row.name) !== ownerKey) continue;
    const parsed = parsePersonProfile(await fetchResourceJson<unknown>(row));
    if (parsed) return { ...parsed, publisher: row.name };
  }

  return getDemoPersonProfile(displayName, owner);
}

export function saveLocalPersonProfile(
  publisher: string,
  document: PersonProfileDocument
) {
  upsertDemoPersonProfile(publisher, document);
}

export async function loadFilmography(
  person: PersonRef | MergedPerson,
  o: { maxTitles?: number; scanAll?: boolean } = {}
) {
  const displayName = 'displayName' in person ? person.displayName : '';
  const identifier =
    'ref' in person ? person.ref.identifier : person.identifier;
  const nameKey = personNameKey(displayName);
  const queries = [...new Set([displayName, nameKey, identifier].filter(Boolean))];

  const matchesCredit = (entry: CreditEntry) =>
    (nameKey && samePersonName(entry.displayName, displayName)) ||
    entry.personRef.identifier === identifier;

  const remote: SearchHit[] = [];
  const seenRows = new Set<string>();
  for (const query of queries) {
    const found = await searchResources({
      service: 'DOCUMENT',
      identifier: SUBSCREEN_CREDITS_BASE,
      query,
      limit: 80,
    });
    for (const row of found) {
      const rowKey = `${row.name}:${row.identifier}`;
      if (seenRows.has(rowKey)) continue;
      seenRows.add(rowKey);
      remote.push(row);
    }
  }

  let records = remote.length > 0 || isQortalAvailable()
    ? await creditRecordsFromRows(remote)
    : demoCreditRecords();
  let candidates = records.filter((record) => record.document.people.some(matchesCredit));
  if (candidates.length === 0 && isQortalAvailable() && o.scanAll !== false) {
    // Older documents cut their description at 240 bytes: scan the index instead.
    records = (await loadAllCreditRecords()).records;
    candidates = records.filter((record) => record.document.people.some(matchesCredit));
  }

  const titleRefs = new Map<string, TitleRef>();
  for (const record of candidates) {
    titleRefs.set(record.identifier, record.document.titleRef);
  }
  // Re-check against every publisher's document so removed credits do not count, with
  // the title's full owner set (as on the title page: grouped series, poster/comments).
  const titles = await mapLimited([...titleRefs.values()].slice(0, o.maxTitles), 4, async (ref) => {
    const item = await loadTitle(ref);
    if (!item || item.removed) return null;
    const owners = creditOwners(ref, item);
    const merged = isQortalAvailable()
      ? await loadMergedCredits(ref, owners)
      : mergeCredits(demoCreditRecords(creditsIdentifier(ref)), owners);
    return merged.some(matchesCredit) ? item : null;
  });
  return titles
    .filter((item): item is CatalogItem => Boolean(item))
    .filter((item) => !isShortVideo(item.duration) && isListableTitle(item))
    // Credits outlive a move to another Q-Tube category: only Movies/Series titles here.
    .filter(
      (item) =>
        !movedTitleCategory(item.ref) && (!item.category || isSubscreenCategory(item.category))
    );
}

/** Whether this publisher has a movie or series on Subscreen (many names have neither). */
async function publishesTitles(name: string) {
  const [videos, playlists] = await Promise.all([
    searchPublisherResources('DOCUMENT', QTUBE_VIDEO_BASE, name),
    searchPublisherResources('PLAYLIST', QTUBE_PLAYLIST_BASE, name),
  ]);
  return [...videos, ...playlists].some((hit) => isSubscreenCategory(hitCategory(hit)));
}

/** Names matching the query: publishers with titles to show first, then the other names. */
async function rankedPublishers(query: string, names: string[], titles: CatalogItem[]) {
  const matching = publishersMatchingQuery(query, names, titles);
  const checked = await mapLimited(matching, 4, async (name) => ({
    name,
    active: await publishesTitles(name).catch(() => false),
  }));
  return {
    active: checked.filter((row) => row.active).map((row) => row.name),
    others: checked.filter((row) => !row.active).map((row) => row.name),
  };
}

export async function searchTitleSuggestions(query: string, limit = 6) {
  const trimmed = query.trim();
  if (trimmed.length < 2) return { titles: [], publishers: [] };
  const [movies, series, publisherHits] = await Promise.all([
    searchCatalog({ category: CATEGORY_MOVIES, query: trimmed, limit }),
    searchCatalog({ category: CATEGORY_SERIES, query: trimmed, limit }),
    catalogsFromPublisherQuery(trimmed),
  ]);
  const seen = new Set<string>();
  const deduped = keepFeatureTitles([...movies, ...series]).filter((item) => {
    const key = `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Rank before the cut so an exact title isn't pushed out by newer partial matches.
  const titles = rankTitles(deduped, trimmed).slice(0, limit);
  const playable = (
    await mapLimited(titles, 4, (item) => hydrateCatalogItem(item))
  ).filter((item) => isListableTitle(item));
  return {
    titles: playable.slice(0, limit),
    publishers: (await rankedPublishers(trimmed, publisherHits.names, playable)).active.slice(0, 3),
  };
}

/** "Iron Sky 2 - The Coming Race (2019)": the text before a trailing year, and the year. */
function splitTrailingYear(query: string) {
  const match = /^(.+?)[\s([-]*((?:19|20)\d{2})\)?$/.exec(query.trim());
  const text = match?.[1].replace(/[\s:–—-]+$/, '').trim();
  return match && text && text.length >= 2 ? { text, year: Number(match[2]) } : null;
}

/**
 * Titles for the text before a typed year, from that year (or with none): a title rarely
 * has the year written the way it's typed. Empty without a trailing year.
 */
async function titlesBeforeYear(query: string) {
  const split = splitTrailingYear(query);
  if (!split) return [];
  const [movies, series] = await Promise.all([
    searchCatalog({ category: CATEGORY_MOVIES, query: split.text, limit: 20 }),
    searchCatalog({ category: CATEGORY_SERIES, query: split.text, limit: 20 }),
  ]);
  return [...movies, ...series].filter((item) => {
    const year = item.year || yearFromTitle(item.title);
    return !year || year === split.year;
  });
}

export async function searchTitlesAndPeople(query: string) {
  const [movies, series, people, publisherHits, beforeYear] = await Promise.all([
    searchCatalog({ category: CATEGORY_MOVIES, query, limit: 20 }),
    searchCatalog({ category: CATEGORY_SERIES, query, limit: 20 }),
    searchPeople(query),
    catalogsFromPublisherQuery(query),
    titlesBeforeYear(query),
  ]);
  const seen = new Set<string>();
  const titles = rankTitles(
    keepFeatureTitles([...movies, ...series, ...beforeYear]).filter((item) => {
      const key = `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    query.trim()
  );
  const playable = (
    await mapLimited(titles, 4, (item) => hydrateCatalogItem(item))
  ).filter((item) => isListableTitle(item));
  const publishers = await rankedPublishers(query, publisherHits.names, playable);
  return {
    titles: playable,
    people,
    publishers: [...publishers.active, ...publishers.others].slice(0, 8),
  };
}
