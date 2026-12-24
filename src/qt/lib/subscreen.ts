// Movies and TV Series data, shared with Subscreen: a small static facade over the port of
// Subscreen's data code in ./subscreen/ (see ./subscreen/PORT-NOTES.md). The port is big, so it
// is only ever imported on demand from here; what is static here is types, the title hash and a
// few path helpers.
import type { CatalogItem, MergedPerson, PersonRef, RatingSummary, TitleRef } from './subscreen/types/title';
import type { TitleTip } from './subscreen/utils/tips';
import { titleHash } from './subscreen/utils/hash';
import { isGone, learnFromRows, markGone, onGone } from './gone';
import { goneKindOf } from './goneRules';
import type { SearchRow } from './core';

export type { TitleRef, VideoRef, CatalogItem, RatingSummary, MergedPerson, PersonRef, CreditEntry, CreditRole, TrailerDocument } from './subscreen/types/title';
export type { TitleTip } from './subscreen/utils/tips';
export type { CatalogPage, CreditIndex, MovieCollection, TitleEditSource } from './subscreen/utils/qdn';
export { fnv1a64Hex, titleHash } from './subscreen/utils/hash';

export const CATEGORY_MOVIES = 1,
  CATEGORY_SERIES = 2;
export const isScreenCategory = (c: number | null | undefined): c is 1 | 2 => c === 1 || c === 2;

// ---------------------------------------------------------------- refs and paths (static)

const enc = encodeURIComponent;

/** A video listing as a title (B.2). A VIDEO id (`qtube_vid_…` without `_metadata`) becomes its listing id. */
export function videoTitleRef(name: string, metadataId: string): TitleRef {
  const identifier = /^qtube_vid_/.test(metadataId) && !/_metadata$/.test(metadataId) ? `${metadataId}_metadata` : metadataId;
  return { service: 'DOCUMENT', name, identifier };
}

/** A published series or collection (PLAYLIST) as a title. */
export function playlistTitleRef(name: string, identifier: string): TitleRef {
  return { service: 'PLAYLIST', name, identifier };
}

export function titleKey(ref: TitleRef): string {
  return `${ref.service}/${ref.name}/${ref.identifier}`;
}

/** The ref Subscreen threads and hashes: a VIDEO ref (`qtube_vid_x_y`) stands for its listing `qtube_vid_x_y_metadata`. */
function listingRef(ref: TitleRef): TitleRef {
  return /^qtube_vid_/.test(ref.identifier) && !/_metadata$/.test(ref.identifier) ? { ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` } : ref;
}

/** `/title/<service>/<name>/<identifier>[?episode=N&play=1]`; `episode` is the 0-based index in the series. */
export function screenTitlePath(ref: TitleRef, o: { episode?: number; play?: boolean } = {}): string {
  const q = new URLSearchParams();
  if (o.episode != null && Number.isInteger(o.episode) && o.episode >= 0) q.set('episode', String(o.episode));
  if (o.play) q.set('play', '1');
  const query = q.toString();
  return `/title/${ref.service}/${enc(ref.name)}/${enc(ref.identifier)}${query ? `?${query}` : ''}`;
}

/**
 * `/person/<name>/<identifier>` for a published person, else `/people/<displayName>`. A person put
 * together from credits alone carries a made-up ref under the name `subscreen`: that one goes by name.
 */
export function screenPersonPath(p: { displayName: string; ref?: { name: string; identifier: string } | null }): string {
  const ref = p.ref;
  if (ref?.name && ref.identifier && ref.name !== 'subscreen') return `/person/${enc(ref.name)}/${enc(ref.identifier)}`;
  return `/people/${enc(p.displayName.trim())}`;
}

// ---------------------------------------------------------------- the lazy port

type QdnModule = typeof import('./subscreen/utils/qdn');
type ExtrasModule = typeof import('./subscreen/utils/screenExtras');
type TipsModule = typeof import('./subscreen/utils/tips');

/** One shared import() per module; a failed load (a chunk that did not arrive) is tried again next time. */
function lazy<T>(load: () => Promise<T>, keep?: (m: T) => void): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () =>
    (p ??= load().then(
      (m) => {
        keep?.(m);
        return m;
      },
      (e) => {
        p = null;
        throw e;
      },
    ));
}

/** The loaded qdn module, kept after the first import so the peek functions can be synchronous. */
let qdnLoaded: QdnModule | null = null;
const qdn = lazy(
  () => import('./subscreen/utils/qdn'),
  (m) => {
    qdnLoaded = m;
    // One record of deleted videos and titles for the whole app: the port reads it and adds to it.
    m.setGoneHooks({
      isGone,
      deleted(service, name, identifier) {
        const kind = goneKindOf({ service, identifier });
        if (kind) markGone(name, identifier, Date.now(), kind);
      },
      rows: (hits) => learnFromRows(hits as unknown as SearchRow[]),
    });
  },
);
// Videos and titles found deleted leave the port's kept lists too (the lists filter them at once).
onGone((marks) => {
  if (marks.some((m) => m.kind === 'video' || m.kind === 'title')) qdnLoaded?.dropDeletedTitles();
});
// Both import the qdn module themselves; loading it through qdn() as well keeps qdnLoaded set
// whichever call comes first.
const extras = lazy<ExtrasModule>(() => Promise.all([import('./subscreen/utils/screenExtras'), qdn()]).then(([m]) => m));
const tips = lazy<TipsModule>(() => Promise.all([import('./subscreen/utils/tips'), qdn()]).then(([m]) => m));

/** Imports the port once, when the browser is idle (screen mode is likely next). */
export function warmScreenPort(): Promise<void> {
  if (qdnLoaded) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const go = () => {
      Promise.all([qdn(), extras()]).then(
        () => resolve(),
        () => resolve(),
      );
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') window.requestIdleCallback(go, { timeout: 3000 });
    else setTimeout(go, 200);
  });
}

// ---------------------------------------------------------------- titles and catalogue

export async function loadTitle(ref: TitleRef): Promise<CatalogItem | null> {
  return (await qdn()).loadTitle(ref);
}

export async function loadTitleForEdit(ref: TitleRef): ReturnType<QdnModule['loadTitleForEdit']> {
  return (await qdn()).loadTitleForEdit(ref);
}

export async function searchCatalogPage(o: Parameters<QdnModule['searchCatalogPage']>[0]): ReturnType<QdnModule['searchCatalogPage']> {
  return (await qdn()).searchCatalogPage(o);
}

export async function collectGroupedSeries(): Promise<CatalogItem[]> {
  return (await qdn()).collectGroupedSeries();
}

/** Synchronous, like Subscreen's: [] until the port has loaded once (no network ever). */
export function peekGroupedSeries(): CatalogItem[] {
  return qdnLoaded ? qdnLoaded.peekGroupedSeries() : [];
}

export async function loadMovieListing(): Promise<CatalogItem[]> {
  return (await qdn()).loadMovieListing();
}

export async function loadMoviesByYear(matches: (year: number | undefined) => boolean): Promise<CatalogItem[]> {
  return (await qdn()).loadMoviesByYear(matches);
}

/**
 * The series an episode belongs to: the grouped (or published) series known this session first;
 * with `scan`, the full grouping, then the episode publisher's own TV series playlists. null when
 * nothing lists the episode. VIDEO refs count as their listing.
 */
export async function seriesForEpisode(ref: TitleRef, o: { scan: boolean }): Promise<CatalogItem | null> {
  return (await extras()).seriesForEpisode(ref, o);
}

export async function hydrateCatalogItem(item: CatalogItem): Promise<CatalogItem> {
  return (await qdn()).hydrateCatalogItem(item);
}

export async function loadMovieCollections(item: CatalogItem): ReturnType<QdnModule['loadMovieCollections']> {
  return (await qdn()).loadMovieCollections(item);
}

/** The publisher's TV series playlists (ref and title), newest first. */
export async function loadPublisherSeries(name: string): ReturnType<QdnModule['loadPublisherSeries']> {
  return (await qdn()).loadPublisherSeries(name);
}

/** The publisher's movie collections (ref and title), newest first. */
export async function loadPublisherCollections(name: string): ReturnType<QdnModule['loadPublisherCollections']> {
  return (await qdn()).loadPublisherCollections(name);
}

export async function searchTitlesAndPeople(q: string): Promise<{ titles: CatalogItem[]; people: MergedPerson[]; publishers: string[] }> {
  return (await qdn()).searchTitlesAndPeople(q);
}

// ---------------------------------------------------------------- ratings (B.6)

export async function loadRatingSummary(ref: TitleRef, viewer?: string | null): Promise<RatingSummary> {
  return (await qdn()).loadRatingSummary(ref, viewer);
}

/**
 * Every rated title's summary from one paged search of all rating rows, keyed by the 16-hex
 * titleHash: `index.get(titleHash(ref))`. Same rules as loadRatingSummary, without a viewer.
 * Cached 2 minutes. Raters the node blocks are always left out here; loadRatingSummary counts
 * them when they are a title's only raters (subscreen/PORT-NOTES.md, "Known differences").
 */
export async function loadRatingIndex(): Promise<Map<string, RatingSummary>> {
  return (await extras()).loadRatingIndex();
}

/** `${service}:${name}:${identifier}`: Subscreen's titleWatchKey, which applyCatalogBrowse keys ratings by. */
const watchKey = (ref: TitleRef) => `${ref.service}:${ref.name}:${ref.identifier}`;

/** For applyCatalogBrowse: each item's summary from the index, keyed by titleWatchKey(item.ref). */
export function ratingsByWatchKey(items: CatalogItem[], index: Map<string, RatingSummary>): Record<string, RatingSummary> {
  const out: Record<string, RatingSummary> = {};
  for (const item of items) {
    const ref = item.ref;
    let summary = index.get(titleHash(ref.service, ref.name, ref.identifier));
    if (!summary && ref.service === 'VIDEO') {
      const listing = listingRef(ref);
      summary = index.get(titleHash(listing.service, listing.name, listing.identifier));
    }
    if (summary) out[watchKey(ref)] = summary;
  }
  return out;
}

/**
 * Publishes `publisher`'s rating of a title (1-10; 0 withdraws it): one Hub confirmation. Then a
 * local copy bridges the time until the node lists it, as in Subscreen.
 */
export async function publishRating(publisher: string, ref: TitleRef, score: number): Promise<void> {
  await (await extras()).publishRating(publisher, ref, score);
}

// ---------------------------------------------------------------- credits, trailers, tips (B.7-B.9)

export async function loadMergedCredits(ref: TitleRef, owners: string[]): ReturnType<QdnModule['loadMergedCredits']> {
  return (await qdn()).loadMergedCredits(ref, owners);
}

/** Synchronous, like Subscreen's: before the port has loaded, the ref's own name (none for a grouped series). */
export function creditOwners(ref: TitleRef, item?: CatalogItem | null): string[] {
  if (qdnLoaded) return qdnLoaded.creditOwners(ref, item);
  void qdn().catch(() => undefined);
  return ref.identifier.startsWith('subscreen_series_') ? [] : [ref.name.trim()].filter(Boolean);
}

export async function loadTrailer(ref: TitleRef): ReturnType<QdnModule['loadTrailer']> {
  return (await qdn()).loadTrailer(ref);
}

export async function loadTitleTips(ref: TitleRef, publishers: string[]): Promise<TitleTip[]> {
  return (await tips()).loadTitleTips(ref, publishers);
}

// ---------------------------------------------------------------- people (B.7)

/** People whose person documents match `q`. Without `q`: the bounded scan of all people (not for GO). */
export async function searchPeople(q?: string): Promise<MergedPerson[]> {
  return (await qdn()).searchPeople(q);
}

export async function loadPerson(ref: PersonRef): Promise<MergedPerson | null> {
  return (await qdn()).loadPerson(ref);
}

/** `scanAll: false` skips the no-argument people scan and the credit index (GO). */
export async function loadPersonByName(displayName: string, o?: { scanAll?: boolean }): Promise<MergedPerson | null> {
  return (await qdn()).loadPersonByName(displayName, o);
}

/** The bio a person published under their own Qortal name (only that name counts). */
export async function loadPersonProfile(displayName: string): ReturnType<QdnModule['loadPersonProfile']> {
  return (await qdn()).loadPersonProfile(displayName);
}

/** `maxTitles` caps the titles read; `scanAll: false` skips the full credits scan (GO). */
export async function loadFilmography(p: PersonRef | MergedPerson, o?: { maxTitles?: number; scanAll?: boolean }): Promise<CatalogItem[]> {
  return (await qdn()).loadFilmography(p, o);
}

export async function loadCreditIndex(listedOnly?: boolean): ReturnType<QdnModule['loadCreditIndex']> {
  return (await qdn()).loadCreditIndex(listedOnly);
}
