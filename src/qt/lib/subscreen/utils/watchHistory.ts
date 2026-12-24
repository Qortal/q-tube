// Ported from Subscreen src/utils/watchHistory.ts @ ee4455e; keep in step with it.
import type { Service } from 'qapp-core';
import { CATEGORY_MOVIES, CATEGORY_SERIES } from '../constants/qdn';
import type { CatalogItem, TitleRef } from '../types/title';
import { titlePath } from './qortalLinks';
import { formatEpisodeCode } from './seriesGroup';

export const WATCH_HISTORY_EVENT = 'subscreen-watch-history';

const STORAGE_PREFIX = 'subscreen.watchHistory.v1';
const MAX_ENTRIES = 80;
const QUOTA_RETRY_ENTRIES = 30;
const COMPLETE_RATIO = 0.92;
const COMPLETE_REMAINING = 12;
const POSTER_MAX_CHARS = 280;

export interface WatchEntry {
  service: string;
  name: string;
  identifier: string;
  title: string;
  /** A short URL only; base64 posters are never stored (see compactPoster). */
  poster?: string;
  episodeIndex: number;
  episodeTitle?: string;
  episodeCode?: string;
  episodeCount: number;
  seconds: number;
  duration: number;
  completed: boolean;
  updatedAt: number;
  /** Stored hint for the episode after episodeIndex (shown once this one is finished). */
  nextEpisodeTitle?: string;
  nextEpisodeCode?: string;
  /**
   * Set only on entries returned by resumeEntry / useWatchHistory / useWatchEntry: the
   * episode Play should start. When the stored episode was finished and another follows,
   * the entry is already advanced (episodeIndex === nextEpisodeIndex, seconds 0,
   * completed false) and finishedEpisodeIndex names the one just watched.
   */
  nextEpisodeIndex?: number;
  finishedEpisodeIndex?: number;
}

export interface WatchSnapshot {
  service: string;
  name: string;
  identifier: string;
  title: string;
  poster?: string;
  episodeIndex: number;
  episodeTitle?: string;
  episodeCode?: string;
  episodeCount: number;
  seconds?: number;
  duration?: number;
  completed?: boolean;
  nextEpisodeTitle?: string;
  nextEpisodeCode?: string;
}

function viewerBucket(viewer?: string | null) {
  const raw = (viewer || '').trim().toLowerCase();
  const safe = raw.replace(/[^a-z0-9._-]+/g, '_').slice(0, 40);
  return safe || 'local';
}

function storageKey(viewer?: string | null) {
  return `${STORAGE_PREFIX}.${viewerBucket(viewer)}`;
}

export function titleWatchKey(ref: Pick<WatchEntry, 'service' | 'name' | 'identifier'>) {
  return `${ref.service}:${ref.name}:${ref.identifier}`;
}

/** Posters from Q-Tube documents are base64 data URLs: keep them out of storage. */
export function compactPoster(poster?: string) {
  if (!poster || poster.startsWith('data:') || poster.length > POSTER_MAX_CHARS) return undefined;
  return poster;
}

export function isWatchComplete(seconds: number, duration: number) {
  if (!duration || duration <= 0) return false;
  return seconds >= duration * COMPLETE_RATIO || duration - seconds <= COMPLETE_REMAINING;
}

export function watchProgressRatio(entry: WatchEntry) {
  if (entry.nextEpisodeIndex !== undefined && entry.finishedEpisodeIndex !== undefined) return 0;
  if (!entry.duration || entry.duration <= 0) return entry.seconds > 0 ? 0.08 : 0;
  return Math.min(1, Math.max(0, entry.seconds / entry.duration));
}

function isValidEntry(value: unknown): value is WatchEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as WatchEntry;
  return (
    typeof entry.service === 'string' &&
    typeof entry.name === 'string' &&
    typeof entry.identifier === 'string' &&
    typeof entry.title === 'string' &&
    typeof entry.episodeIndex === 'number' &&
    typeof entry.updatedAt === 'number'
  );
}

function optionalText(value: unknown, max = 160) {
  return typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined;
}

function cleanEntry(entry: WatchEntry): WatchEntry {
  return {
    service: entry.service,
    name: entry.name,
    identifier: entry.identifier,
    title: entry.title,
    poster: compactPoster(entry.poster),
    episodeIndex: Math.max(0, Math.floor(entry.episodeIndex) || 0),
    episodeTitle: optionalText(entry.episodeTitle),
    episodeCode: optionalText(entry.episodeCode, 40),
    episodeCount: Number(entry.episodeCount) || 0,
    seconds: Number(entry.seconds) || 0,
    duration: Number(entry.duration) || 0,
    completed: Boolean(entry.completed),
    updatedAt: entry.updatedAt,
    nextEpisodeTitle: optionalText(entry.nextEpisodeTitle),
    nextEpisodeCode: optionalText(entry.nextEpisodeCode, 40),
  };
}

// Writes that failed (quota, private mode) live here so the app keeps working this session.
const memoryFallback = new Map<string, WatchEntry[]>();
let parsed: { key: string; raw: string; entries: WatchEntry[] } | null = null;
const EMPTY: WatchEntry[] = [];

function readAll(viewer?: string | null): WatchEntry[] {
  const key = storageKey(viewer);
  const fallback = memoryFallback.get(key);
  if (fallback) return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return EMPTY;
    if (parsed && parsed.key === key && parsed.raw === raw) return parsed.entries;
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return EMPTY;
    const entries = value
      .filter(isValidEntry)
      .map(cleanEntry)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    parsed = { key, raw, entries };
    if (raw.includes('"data:')) {
      // One-time migration: drop the base64 posters older builds stored (no event needed).
      try {
        const compact = JSON.stringify(entries.slice(0, MAX_ENTRIES));
        localStorage.setItem(key, compact);
        parsed = { key, raw: compact, entries };
      } catch {
        // keep the cleaned copy in memory; the next write retries
      }
    }
    return entries;
  } catch {
    return EMPTY;
  }
}

function isQuotaError(error: unknown) {
  return (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' ||
      error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      error.code === 22)
  );
}

/** Never throws: playback must not depend on storage. */
function writeAll(entries: WatchEntry[], viewer?: string | null) {
  const key = storageKey(viewer);
  const next = entries.map(cleanEntry).slice(0, MAX_ENTRIES);
  try {
    localStorage.setItem(key, JSON.stringify(next));
    memoryFallback.delete(key);
  } catch (error) {
    let saved = false;
    if (isQuotaError(error)) {
      try {
        localStorage.setItem(key, JSON.stringify(next.slice(0, QUOTA_RETRY_ENTRIES)));
        saved = true;
        memoryFallback.delete(key);
      } catch {
        // fall through to the in-memory copy
      }
    }
    if (!saved) {
      console.warn('Subscreen: watch history is kept in memory only', error);
      memoryFallback.set(key, next);
    }
  }
  window.dispatchEvent(new Event(WATCH_HISTORY_EVENT));
}

/**
 * Raw stored entries, newest first. The array is shared between callers until the next
 * write: do not mutate it. Use resumeEntry() for what Play should start.
 */
export function listWatchHistory(viewer?: string | null) {
  return readAll(viewer);
}

export function getWatchEntry(
  ref: TitleRef | Pick<WatchEntry, 'service' | 'name' | 'identifier'> | null,
  viewer?: string | null
) {
  if (!ref) return null;
  const key = titleWatchKey(ref);
  return readAll(viewer).find((entry) => titleWatchKey(entry) === key) || null;
}

/**
 * What Play / Continue watching should start for this entry. A series episode watched to
 * the credits advances to the next episode at 0 s instead of dropping out of Continue
 * watching; the returned entry then has nextEpisodeIndex and finishedEpisodeIndex set.
 */
export function resumeEntry(entry: WatchEntry): WatchEntry {
  if (
    entry.completed &&
    entry.episodeCount > 0 &&
    entry.episodeIndex + 1 < entry.episodeCount
  ) {
    const next = entry.episodeIndex + 1;
    return {
      ...entry,
      episodeIndex: next,
      episodeTitle: entry.nextEpisodeTitle,
      episodeCode: entry.nextEpisodeCode,
      nextEpisodeTitle: undefined,
      nextEpisodeCode: undefined,
      seconds: 0,
      completed: false,
      nextEpisodeIndex: next,
      finishedEpisodeIndex: entry.episodeIndex,
    };
  }
  if (entry.episodeCount > 0 && !entry.completed) {
    return { ...entry, nextEpisodeIndex: entry.episodeIndex };
  }
  return entry;
}

/** True when the entry is an advanced "up next" episode rather than a partly watched one. */
export function isUpNext(entry: WatchEntry) {
  return entry.finishedEpisodeIndex !== undefined;
}

export function rememberWatch(snapshot: WatchSnapshot, viewer?: string | null) {
  const existing = getWatchEntry(snapshot, viewer);
  const sameEpisode = existing?.episodeIndex === snapshot.episodeIndex;
  const seconds =
    snapshot.seconds ?? (sameEpisode ? existing?.seconds ?? 0 : 0);
  const duration = snapshot.duration || existing?.duration || 0;
  const completed = snapshot.completed ?? isWatchComplete(seconds, duration);
  const next: WatchEntry = {
    service: snapshot.service,
    name: snapshot.name,
    identifier: snapshot.identifier,
    title: snapshot.title,
    poster: compactPoster(snapshot.poster) || compactPoster(existing?.poster),
    episodeIndex: snapshot.episodeIndex,
    episodeTitle: snapshot.episodeTitle || (sameEpisode ? existing?.episodeTitle : undefined),
    episodeCode: snapshot.episodeCode || (sameEpisode ? existing?.episodeCode : undefined),
    episodeCount: snapshot.episodeCount,
    seconds,
    duration,
    completed,
    updatedAt: Date.now(),
    nextEpisodeTitle:
      snapshot.nextEpisodeTitle || (sameEpisode ? existing?.nextEpisodeTitle : undefined),
    nextEpisodeCode:
      snapshot.nextEpisodeCode || (sameEpisode ? existing?.nextEpisodeCode : undefined),
  };
  const rest = readAll(viewer).filter((entry) => titleWatchKey(entry) !== titleWatchKey(next));
  writeAll([next, ...rest], viewer);
  return next;
}

type EpisodeHint = NonNullable<CatalogItem['episodes']>[number] | undefined;

function episodeHints(episode: EpisodeHint) {
  return {
    title: episode?.episodeTitle || episode?.label || undefined,
    code: formatEpisodeCode(episode?.season, episode?.episode, episode?.episodeKind) || undefined,
  };
}

/** Stored hints for the episode after `index`, for rememberWatch snapshots. */
export function nextEpisodeHints(
  item: Pick<CatalogItem, 'episodes'> | null | undefined,
  index: number
): Pick<WatchSnapshot, 'nextEpisodeTitle' | 'nextEpisodeCode'> {
  const hints = episodeHints(item?.episodes?.[index + 1]);
  return { nextEpisodeTitle: hints.title, nextEpisodeCode: hints.code };
}

/** Records a Play tap. Never throws. */
export function rememberPlay(
  item: Pick<CatalogItem, 'ref' | 'title' | 'poster' | 'duration' | 'episodes'>,
  viewer?: string | null,
  extras?: {
    episodeIndex?: number;
    episodeTitle?: string;
    episodeCode?: string;
  }
) {
  const existing = getWatchEntry(item.ref, viewer);
  const episodeIndex = extras?.episodeIndex ?? existing?.episodeIndex ?? 0;
  const episode = item.episodes?.[episodeIndex];
  const sameEpisode = existing?.episodeIndex === episodeIndex;
  const hints = episodeHints(episode);
  return rememberWatch(
    {
      service: item.ref.service,
      name: item.ref.name,
      identifier: item.ref.identifier,
      title: item.title,
      poster: item.poster,
      episodeIndex,
      episodeTitle:
        extras?.episodeTitle ||
        hints.title ||
        (sameEpisode ? existing?.episodeTitle : undefined),
      episodeCode:
        extras?.episodeCode ||
        hints.code ||
        (sameEpisode ? existing?.episodeCode : undefined),
      episodeCount: item.episodes?.length || existing?.episodeCount || 0,
      seconds: sameEpisode ? existing?.seconds : 0,
      duration: item.duration || (sameEpisode ? existing?.duration : 0) || 0,
      completed: sameEpisode ? existing?.completed : false,
      ...nextEpisodeHints(item, episodeIndex),
    },
    viewer
  );
}

export function dismissWatch(
  ref: TitleRef | Pick<WatchEntry, 'service' | 'name' | 'identifier'>,
  viewer?: string | null
) {
  const key = titleWatchKey(ref);
  writeAll(
    readAll(viewer).filter((entry) => titleWatchKey(entry) !== key),
    viewer
  );
}

export function clearWatchHistory(viewer?: string | null) {
  writeAll([], viewer);
}

/** Puts entries back after an undo; a newer stored entry for the same title wins. */
export function restoreWatchEntries(entries: WatchEntry[], viewer?: string | null) {
  const byKey = new Map<string, WatchEntry>();
  for (const entry of [...readAll(viewer), ...entries]) {
    if (!isValidEntry(entry)) continue;
    const key = titleWatchKey(entry);
    const current = byKey.get(key);
    if (!current || entry.updatedAt > current.updatedAt) byKey.set(key, entry);
  }
  writeAll(
    [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    viewer
  );
}

export function watchEntryAsCatalog(entry: WatchEntry): CatalogItem {
  const series = entry.episodeCount > 0;
  return {
    ref: {
      service: entry.service as Service,
      name: entry.name,
      identifier: entry.identifier,
    },
    kind: series ? 'playlist' : 'video',
    title: entry.title,
    description: '',
    poster: entry.poster,
    category: series ? CATEGORY_SERIES : CATEGORY_MOVIES,
    duration: entry.duration || undefined,
  };
}

export function historyStatus(entry: WatchEntry) {
  if (isUpNext(entry)) return 'Up next';
  if (entry.completed) return 'Watched';
  if (entry.seconds > 0) return 'In progress';
  return 'Played';
}

export function formatWatchedAt(timestamp: number) {
  const delta = Date.now() - timestamp;
  if (delta < 45_000) return 'Just now';
  if (delta < 3_600_000) {
    const minutes = Math.max(1, Math.round(delta / 60_000));
    return `${minutes}m ago`;
  }
  if (delta < 86_400_000) {
    const hours = Math.max(1, Math.round(delta / 3_600_000));
    return `${hours}h ago`;
  }
  if (delta < 7 * 86_400_000) {
    const days = Math.max(1, Math.round(delta / 86_400_000));
    return `${days}d ago`;
  }
  return new Date(timestamp).toLocaleDateString();
}

/**
 * Link that resumes the entry; pass a resumeEntry() result to open the next episode.
 * `play` adds ?play=1 so the title page starts playback once the title is ready.
 */
export function watchHref(
  entry: Pick<WatchEntry, 'service' | 'name' | 'identifier' | 'episodeIndex' | 'episodeCount'>,
  { play = false }: { play?: boolean } = {}
) {
  const params = new URLSearchParams();
  if (entry.episodeCount > 0) params.set('episode', String(entry.episodeIndex));
  if (play) params.set('play', '1');
  const query = params.toString();
  return query ? `${titlePath(entry)}?${query}` : titlePath(entry);
}

export function continueLabel(entry: WatchEntry) {
  const code = entry.episodeCode;
  const episodeTitle = entry.episodeTitle;
  if (code && episodeTitle && episodeTitle !== entry.title) {
    return `${code} · ${episodeTitle}`;
  }
  if (code) return code;
  if (episodeTitle && episodeTitle !== entry.title) return episodeTitle;
  if (entry.episodeCount > 1) return `Episode ${entry.episodeIndex + 1}`;
  return '';
}
