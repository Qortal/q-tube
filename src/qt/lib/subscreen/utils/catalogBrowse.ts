// Ported from Subscreen src/utils/catalogBrowse.ts @ ee4455e; keep in step with it.
import {
  countGenres,
  genresFor,
  inEveryGenre,
  kindOf,
  NO_GENRE,
  readGenres,
  writeIds,
} from '../../genres';
import { CATEGORY_MOVIES, CATEGORY_SERIES } from '../constants/qdn';
import type { CatalogItem, RatingSummary } from '../types/title';
import {
  QUALITY_STEPS,
  bestQuality,
  isShortVideo,
  normalizeQuality,
  parseQualityFromText,
  resolveCatalogQuality,
} from './media';
import { isCatalogCandidate } from './playable';
import { publisherNames } from './publishers';
import { titleYear, validYear } from './releaseYear';
import { textMatcher } from './searchRank';
import { titleWatchKey, type WatchEntry } from './watchHistory';

export type CatalogKind = 'movies' | 'series';

export type CatalogSort =
  | 'newest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'rating-desc'
  | 'rating-asc'
  | 'quality-desc'
  | 'duration-desc'
  | 'duration-asc'
  | 'episodes-desc'
  | 'episodes-asc'
  | 'year-desc'
  | 'year-asc';

export type LengthFilter = 'any' | 'short' | 'medium' | 'long';
export type ProgressFilter = 'any' | 'continue' | 'unseen' | 'watched';

export interface CatalogBrowse {
  sort: CatalogSort;
  q: string;
  /** The genres a title must all have (lib/genres.ts); none shows every title. */
  genres: number[];
  /** Release year; '' shows every title. */
  year: number | '';
  /** This release year and newer; never set together with `year`. */
  yearFrom: number | '';
  minRating: number | '';
  /** Lowest video height shown (720 = 720p and up); '' shows every title. */
  minQuality: number | '';
  length: LengthFilter;
  progress: ProgressFilter;
  publisher: string;
}

export const DEFAULT_BROWSE: CatalogBrowse = {
  sort: 'newest',
  q: '',
  genres: [],
  year: '',
  yearFrom: '',
  minRating: '',
  minQuality: '',
  length: 'any',
  progress: 'any',
  publisher: '',
};

const ALL_SORTS: CatalogSort[] = [
  'year-desc',
  'year-asc',
  'newest',
  'oldest',
  'name-asc',
  'name-desc',
  'rating-desc',
  'rating-asc',
  'quality-desc',
  'duration-desc',
  'duration-asc',
  'episodes-desc',
  'episodes-asc',
];

export const LENGTHS: LengthFilter[] = ['any', 'short', 'medium', 'long'];
export const PROGRESS: ProgressFilter[] = ['any', 'continue', 'unseen', 'watched'];
export const MIN_RATINGS = [6, 7, 8, 9];

/** Quality floors offered by the filter: the common publish heights, 4K the top one. */
export const MIN_QUALITIES = ([480, 720, 1080, 2160] as const).filter((value) =>
  (QUALITY_STEPS as readonly number[]).includes(value)
);

/** Menu label: "720p+", or "4K (2160p)" for the top floor. */
export function qualityFilterOption(value: number) {
  return value === 2160 ? '4K (2160p)' : `${value}p+`;
}

/** Short active-filter label: "720p+", "4K+". */
export function qualityFilterLabel(value: number) {
  return value === 2160 ? '4K+' : `${value}p+`;
}

/** A catalog row that may carry the quality useHydratedCatalog settled on. */
export type BrowseItem = CatalogItem & { resolvedQuality?: number };

/** An episode's own quality: a label in its name first, then its stored quality. */
function episodeQuality(episode: NonNullable<CatalogItem['episodes']>[number]) {
  return (
    bestQuality(
      parseQualityFromText(episode.episodeTitle),
      parseQualityFromText(episode.label),
      parseQualityFromText(episode.identifier)
    ) || normalizeQuality(episode.quality)
  );
}

/**
 * The quality the filter and sort use. A movie (or one-episode series) gets what its
 * card shows. A series gets its lowest known episode quality, so "720p+" means every
 * episode with a known quality is 720p or better. Episodes with no quality of their own
 * fall back to the series-wide value (labels, stored quality, first-episode estimate).
 */
export function resolveBrowseQuality(item: CatalogItem) {
  const runtime = { duration: item.duration, fileSize: item.fileSize };
  const episodes = item.episodes || [];
  if (episodes.length <= 1) return resolveCatalogQuality(item, runtime);
  const own = episodes.map(episodeQuality);
  const candidates = own.filter((value): value is number => !!value);
  if (own.some((value) => !value)) {
    const fallback = resolveCatalogQuality({ ...item, episodes: [] }, runtime);
    if (fallback) candidates.push(fallback);
  }
  return candidates.length ? Math.min(...candidates) : undefined;
}

/** Quality of a (hydrated) catalog row; undefined when unknown. */
export function catalogQuality(item: BrowseItem) {
  return item.resolvedQuality || resolveBrowseQuality(item);
}

export function sortsForKind(kind: CatalogKind) {
  const shared: { value: CatalogSort; label: string }[] = [
    { value: 'newest', label: 'Newest' },
    { value: 'oldest', label: 'Oldest' },
    { value: 'name-asc', label: 'Name A–Z' },
    { value: 'name-desc', label: 'Name Z–A' },
    { value: 'rating-desc', label: 'Highest rated' },
    { value: 'rating-asc', label: 'Lowest rated' },
    { value: 'quality-desc', label: 'Highest quality' },
    { value: 'year-desc', label: 'Release year: newest' },
    { value: 'year-asc', label: 'Release year: oldest' },
  ];
  if (kind === 'movies') {
    return [
      ...shared,
      { value: 'duration-desc', label: 'Longest' },
      { value: 'duration-asc', label: 'Shortest' },
    ];
  }
  return [
    ...shared,
    { value: 'episodes-desc', label: 'Most episodes' },
    { value: 'episodes-asc', label: 'Fewest episodes' },
    { value: 'duration-desc', label: 'Longest' },
    { value: 'duration-asc', label: 'Shortest' },
  ];
}

export function parseCatalogBrowse(params: URLSearchParams, kind: CatalogKind): CatalogBrowse {
  const allowed = new Set(sortsForKind(kind).map((row) => row.value));
  const sortRaw = params.get('sort') as CatalogSort | null;
  const sort =
    sortRaw && ALL_SORTS.includes(sortRaw) && allowed.has(sortRaw) ? sortRaw : DEFAULT_BROWSE.sort;
  const ratingRaw = params.get('rating') || '';
  const qualityRaw = params.get('quality') || '';
  const lengthRaw = (params.get('length') || 'any') as LengthFilter;
  const progressRaw = (params.get('progress') || 'any') as ProgressFilter;
  return {
    sort,
    // Raw text: the toolbar field is controlled by it, so trimming would eat typed spaces.
    q: params.get('q') || '',
    genres: readGenres(
      params.get('genre'),
      kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES
    ),
    year: validYear(params.get('year')) ?? '',
    yearFrom: params.get('year') ? '' : (validYear(params.get('yearFrom')) ?? ''),
    minRating:
      MIN_RATINGS.includes(Number(ratingRaw)) ? Number(ratingRaw) : '',
    minQuality: (MIN_QUALITIES as readonly number[]).includes(Number(qualityRaw))
      ? Number(qualityRaw)
      : '',
    length: LENGTHS.includes(lengthRaw) ? lengthRaw : 'any',
    progress: PROGRESS.includes(progressRaw) ? progressRaw : 'any',
    publisher: (params.get('publisher') || '').trim(),
  };
}

export function writeCatalogBrowse(params: URLSearchParams, browse: CatalogBrowse) {
  setOrDelete(params, 'sort', browse.sort, DEFAULT_BROWSE.sort);
  setOrDelete(params, 'q', browse.q, '');
  setOrDelete(params, 'genre', writeIds(browse.genres) ?? '', '');
  setOrDelete(params, 'year', browse.year === '' ? '' : String(browse.year), '');
  setOrDelete(params, 'yearFrom', browse.yearFrom === '' ? '' : String(browse.yearFrom), '');
  setOrDelete(params, 'rating', browse.minRating === '' ? '' : String(browse.minRating), '');
  setOrDelete(params, 'quality', browse.minQuality === '' ? '' : String(browse.minQuality), '');
  setOrDelete(params, 'length', browse.length, 'any');
  setOrDelete(params, 'progress', browse.progress, 'any');
  setOrDelete(params, 'publisher', browse.publisher, '');
}

function setOrDelete(params: URLSearchParams, key: string, value: string, fallback: string) {
  if (!value || value === fallback) params.delete(key);
  else params.set(key, value);
}

export function browseIsFiltered(browse: CatalogBrowse) {
  return Boolean(
    browse.q.trim() ||
      browse.genres.length > 0 ||
      browse.year !== '' ||
      browse.yearFrom !== '' ||
      browse.minRating ||
      browse.minQuality ||
      browse.length !== 'any' ||
      browse.progress !== 'any' ||
      browse.publisher
  );
}

/** Quality filter and sort: rows need their size and runtime to show a quality. */
export function browseNeedsQuality(browse: CatalogBrowse) {
  return browse.minQuality !== '' || browse.sort === 'quality-desc';
}

/**
 * Length/quality filters and runtime/episode/quality sorts need hydrated items (search
 * rows carry no duration or file size).
 */
export function browseNeedsHydration(browse: CatalogBrowse, kind: CatalogKind) {
  return (
    browse.length !== 'any' ||
    browseNeedsQuality(browse) ||
    browse.sort.startsWith('duration') ||
    browse.sort.startsWith('year') ||
    (kind === 'series' && browse.sort.startsWith('episodes'))
  );
}

export function browseNeedsRatings(browse: CatalogBrowse) {
  return browse.sort === 'rating-desc' || browse.sort === 'rating-asc' || browse.minRating !== '';
}

/**
 * Each genre's count from the loaded rows, or from `totals` (for the whole catalog) where
 * that says more: part of the list isn't loaded yet. `exact` holds the genres whose
 * runtimes were read and whose rows were all loaded: only those are final.
 */
export function presentGenres(
  items: CatalogItem[],
  category: number,
  totals?: ReadonlyMap<number, number>,
  exact?: ReadonlyMap<number, number>
) {
  const counts = countGenres(items);
  return [...genresFor(kindOf(category)), { id: NO_GENRE, name: 'No genre' }].map((genre) => ({
    id: genre.id,
    name: genre.name,
    exact: Boolean(exact?.has(genre.id)),
    count:
      exact?.get(genre.id) ??
      Math.max(counts.get(genre.id) || 0, totals?.get(genre.id) || 0),
  }));
}

/** Whether a release year passes the year filter. An unknown year passes only "any year". */
export function matchesYearFilter(
  year: number | undefined,
  filter: Pick<CatalogBrowse, 'year' | 'yearFrom'>
) {
  if (filter.year !== '') return year === filter.year;
  if (filter.yearFrom !== '') return Boolean(year && year >= filter.yearFrom);
  return true;
}

/** The year filter as shown and typed: "2020", "2020+" or "". */
export function yearFilterText(filter: Pick<CatalogBrowse, 'year' | 'yearFrom'>) {
  if (filter.year !== '') return String(filter.year);
  return filter.yearFrom === '' ? '' : `${filter.yearFrom}+`;
}

/** Reads "2020" or "2020+"; null while it isn't a whole, valid year. */
export function parseYearFilter(text: string): Pick<CatalogBrowse, 'year' | 'yearFrom'> | null {
  if (!text) return { year: '', yearFrom: '' };
  const match = /^(\d{4})(\+?)$/.exec(text);
  const year = validYear(match?.[1]);
  if (!year) return null;
  return match?.[2] ? { year: '', yearFrom: year } : { year, yearFrom: '' };
}

/** "And newer" choices: the start of each decade the catalog reaches, newest first. */
export function yearFromChoices(years: readonly number[]) {
  return [...new Set(years.map((year) => Math.floor(year / 10) * 10))].sort((a, b) => b - a);
}

/** Release years to offer as a filter, newest first. */
export function presentYears(items: CatalogItem[], known: readonly number[] = []) {
  const years = new Set(known);
  for (const item of items) {
    const year = titleYear(item);
    if (year) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

/** The list a title page's genre or year links to, with that filter on. */
export function catalogFilterPath(
  kind: CatalogKind,
  filter: { genre?: number; year?: number }
) {
  const params = new URLSearchParams();
  if (filter.genre != null) params.set('genre', String(filter.genre));
  if (filter.year != null) params.set('year', String(filter.year));
  return `/${kind}?${params}`;
}

export function presentPublishers(items: CatalogItem[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const name of publisherNames(item)) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

function episodeCount(item: CatalogItem) {
  return item.episodes?.length || 0;
}

function durationSeconds(item: CatalogItem) {
  return item.duration && item.duration > 0 ? item.duration : 0;
}

function matchesLength(item: CatalogItem, kind: CatalogKind, length: LengthFilter) {
  if (length === 'any') return true;
  if (kind === 'series') {
    const episodes = episodeCount(item);
    if (!episodes) return false;
    if (length === 'short') return episodes <= 6;
    if (length === 'medium') return episodes >= 7 && episodes <= 16;
    return episodes >= 17;
  }
  const minutes = durationSeconds(item) / 60;
  if (!minutes) return false;
  if (length === 'short') return minutes < 90;
  if (length === 'medium') return minutes >= 90 && minutes <= 150;
  return minutes > 150;
}

/** Rows a catalog grid can ever show, before any user filter. */
export function isBrowsable(item: CatalogItem, kind: CatalogKind) {
  const requiredCategory = kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES;
  return (
    !item.removed &&
    (!item.category || item.category === requiredCategory) &&
    !isShortVideo(item.duration) &&
    isCatalogCandidate(item)
  );
}

/** What the text search of a catalog looks in. */
export function browseText(item: CatalogItem) {
  return `${item.title} ${item.description} ${publisherNames(item).join(' ')}`;
}

export function applyCatalogBrowse(
  items: CatalogItem[],
  browse: CatalogBrowse,
  kind: CatalogKind,
  extras: {
    ratings: Record<string, RatingSummary>;
    history: WatchEntry[];
  }
) {
  const query = browse.q.trim();
  const matchesText = textMatcher(query);
  const unfinished = new Set(
    extras.history.filter((entry) => !entry.completed).map((entry) => titleWatchKey(entry))
  );
  const seen = new Set(extras.history.map((entry) => titleWatchKey(entry)));
  // Resolved once per row: the floor and the sort both read it.
  const qualities = new Map<CatalogItem, number>();
  const qualityOf = (item: CatalogItem) => {
    let value = qualities.get(item);
    if (value === undefined) {
      value = catalogQuality(item) || 0;
      qualities.set(item, value);
    }
    return value;
  };
  const finished = new Set(
    extras.history.filter((entry) => entry.completed).map((entry) => titleWatchKey(entry))
  );

  const filtered = items.filter((item) => {
    if (!isBrowsable(item, kind)) return false;
    if (query && !matchesText(browseText(item))) return false;
    if (!inEveryGenre(item, browse.genres)) return false;
    if (!matchesYearFilter(titleYear(item), browse)) return false;
    if (browse.publisher && !publisherNames(item).includes(browse.publisher)) return false;
    if (!matchesLength(item, kind, browse.length)) return false;
    // Unknown quality never passes a floor: the card would show no quality either.
    if (browse.minQuality && qualityOf(item) < browse.minQuality) return false;
    const key = titleWatchKey(item.ref);
    if (browse.progress === 'continue' && !unfinished.has(key)) return false;
    if (browse.progress === 'unseen' && seen.has(key)) return false;
    if (browse.progress === 'watched' && !finished.has(key)) return false;
    if (browse.minRating) {
      const summary = extras.ratings[key];
      if (!summary || summary.average < browse.minRating) return false;
    }
    return true;
  });

  const compare = (a: CatalogItem, b: CatalogItem) => {
    const keyA = titleWatchKey(a.ref);
    const keyB = titleWatchKey(b.ref);
    const ratingA = extras.ratings[keyA];
    const ratingB = extras.ratings[keyB];
    switch (browse.sort) {
      case 'oldest':
        return (a.created || 0) - (b.created || 0) || a.title.localeCompare(b.title);
      case 'name-asc':
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      case 'name-desc':
        return b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
      case 'rating-desc': {
        const avg = (ratingB?.average || 0) - (ratingA?.average || 0);
        if (avg) return avg;
        return (ratingB?.count || 0) - (ratingA?.count || 0) || a.title.localeCompare(b.title);
      }
      case 'rating-asc': {
        const avg = (ratingA?.average || 0) - (ratingB?.average || 0);
        if (avg) return avg;
        return (ratingA?.count || 0) - (ratingB?.count || 0) || a.title.localeCompare(b.title);
      }
      case 'quality-desc':
        return (
          qualityOf(b) - qualityOf(a) ||
          (b.created || 0) - (a.created || 0) ||
          a.title.localeCompare(b.title)
        );
      // Titles with no known year come last either way.
      case 'year-desc':
        return (titleYear(b) || 0) - (titleYear(a) || 0) || a.title.localeCompare(b.title);
      case 'year-asc':
        return (
          (titleYear(a) || Infinity) - (titleYear(b) || Infinity) || a.title.localeCompare(b.title)
        );
      case 'duration-desc':
        return durationSeconds(b) - durationSeconds(a) || a.title.localeCompare(b.title);
      case 'duration-asc':
        return durationSeconds(a) - durationSeconds(b) || a.title.localeCompare(b.title);
      case 'episodes-desc':
        return episodeCount(b) - episodeCount(a) || a.title.localeCompare(b.title);
      case 'episodes-asc':
        return episodeCount(a) - episodeCount(b) || a.title.localeCompare(b.title);
      case 'newest':
      default:
        return (b.created || 0) - (a.created || 0) || a.title.localeCompare(b.title);
    }
  };

  return [...filtered].sort(compare);
}
