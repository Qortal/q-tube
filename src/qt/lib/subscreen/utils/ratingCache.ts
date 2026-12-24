// Ported from Subscreen src/utils/ratingCache.ts @ ee4455e; keep in step with it.
import type { RatingSummary, TitleRef } from '../types/title';
import {
  invalidateRatingSummary,
  loadRatingSummaries,
  loadRatingSummary,
  peekRatingSummary,
} from './qdn';
import { titleWatchKey } from './watchHistory';

// Shared, deduped rating summaries for every view (title page, poster cards, catalog
// sorting), keyed by title + viewer. Built on qdn.ts's loaders, which cache the raw
// scores; this layer adds stable objects, live updates after the viewer rates, idle
// batching for poster cards, and the in-progress state of the viewer's own rating.

const FRESH_MS = 120_000;
const MAX_ENTRIES = 600;
const BATCH_SIZE = 10;

type Entry = { summary: RatingSummary; at: number };

const entries = new Map<string, Entry>();
const inflight = new Map<string, Promise<RatingSummary>>();
const versions = new Map<string, number>();
const titleListeners = new Map<string, Set<() => void>>();
const anyListeners = new Set<() => void>();
let anyScheduled = false;

function viewerKey(viewer?: string | null) {
  return viewer?.trim().toLowerCase() ?? '';
}

function entryKey(titleKey: string, viewer?: string | null) {
  return `${titleKey}|${viewerKey(viewer)}`;
}

function notify(titleKey: string) {
  for (const listener of titleListeners.get(titleKey) ?? []) listener();
  if (anyListeners.size === 0 || anyScheduled) return;
  anyScheduled = true;
  queueMicrotask(() => {
    anyScheduled = false;
    for (const listener of anyListeners) listener();
  });
}

function store(key: string, summary: RatingSummary, at = Date.now()) {
  entries.delete(key);
  entries.set(key, { summary, at });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next();
    if (oldest.done) break;
    entries.delete(oldest.value);
  }
}

function versionOf(titleKey: string) {
  return versions.get(titleKey) ?? 0;
}

function bump(titleKey: string) {
  versions.set(titleKey, versionOf(titleKey) + 1);
}

/** Stable key for one title (same as watch history). */
export function ratingTitleKey(ref: TitleRef) {
  return titleWatchKey(ref);
}

/**
 * The cached summary, possibly stale (no network). Falls back to qdn.ts's own cache.
 * Returns the same object until the summary changes, so it is safe as a store snapshot.
 */
export function peekRating(ref: TitleRef, viewer?: string | null): RatingSummary | undefined {
  const key = entryKey(titleWatchKey(ref), viewer);
  const hit = entries.get(key);
  if (hit) return hit.summary;
  const peeked = peekRatingSummary(ref, viewer);
  if (!peeked) return undefined;
  store(key, peeked);
  return peeked;
}

/** When the cached summary was stored (0 when missing or invalidated). */
export function ratingStamp(ref: TitleRef, viewer?: string | null) {
  return entries.get(entryKey(titleWatchKey(ref), viewer))?.at ?? 0;
}

export function isRatingFresh(ref: TitleRef, viewer?: string | null) {
  const at = ratingStamp(ref, viewer);
  return at > 0 && Date.now() - at < FRESH_MS;
}

// Idle-batched loads for poster cards: one loadRatingSummaries call per batch.

type Queued = {
  ref: TitleRef;
  viewer: string | null | undefined;
  resolve: (summary: RatingSummary) => void;
  reject: (error: unknown) => void;
};

const queued = new Map<string, Queued>();
let flushing = false;
let flushScheduled = false;

function run(
  ref: TitleRef,
  viewer: string | null | undefined,
  load: () => Promise<RatingSummary>
): Promise<RatingSummary> {
  const titleKey = titleWatchKey(ref);
  const key = entryKey(titleKey, viewer);
  const version = versionOf(titleKey);
  const task = load()
    .then((summary) => {
      // A rating the viewer made meanwhile wins over an answer that started before it.
      if (versionOf(titleKey) !== version) return entries.get(key)?.summary ?? summary;
      store(key, summary);
      notify(titleKey);
      return summary;
    })
    .finally(() => {
      if (inflight.get(key) === task) inflight.delete(key);
    });
  inflight.set(key, task);
  return task;
}

/** Loads now (title page). Fresh cache and identical in-flight loads are reused. */
export function loadRating(
  ref: TitleRef,
  viewer?: string | null,
  options?: { force?: boolean }
): Promise<RatingSummary> {
  const key = entryKey(titleWatchKey(ref), viewer);
  if (!options?.force) {
    const hit = entries.get(key);
    if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.summary);
    const running = inflight.get(key);
    if (running && !queued.has(key)) return running;
  }
  const waiting = queued.get(key);
  if (waiting) {
    // Promote a queued poster-card request instead of loading twice.
    queued.delete(key);
    const task = run(ref, viewer, () => loadRatingSummary(ref, viewer));
    task.then(waiting.resolve, waiting.reject);
    return task;
  }
  return run(ref, viewer, () => loadRatingSummary(ref, viewer));
}

function scheduleFlush() {
  if (flushScheduled || flushing) return;
  flushScheduled = true;
  const start = () => {
    flushScheduled = false;
    void flush();
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(start, { timeout: 600 });
  } else {
    window.setTimeout(start, 150);
  }
}

async function flush() {
  flushing = true;
  try {
    while (queued.size > 0) {
      const first = queued.values().next().value as Queued;
      const viewer = viewerKey(first.viewer);
      const batch: Array<[string, Queued]> = [];
      for (const pair of queued) {
        if (viewerKey(pair[1].viewer) === viewer) batch.push(pair);
        if (batch.length >= BATCH_SIZE) break;
      }
      for (const [key] of batch) queued.delete(key);
      const versionsAtStart = batch.map(([, row]) => versionOf(titleWatchKey(row.ref)));
      let results: RatingSummary[];
      try {
        results = await loadRatingSummaries(
          batch.map(([, row]) => row.ref),
          first.viewer
        );
      } catch (error) {
        for (const [, row] of batch) row.reject(error);
        continue;
      }
      batch.forEach(([key, row], index) => {
        const titleKey = titleWatchKey(row.ref);
        const summary = results[index];
        if (summary && versionOf(titleKey) === versionsAtStart[index]) {
          store(key, summary);
          notify(titleKey);
          row.resolve(summary);
        } else {
          row.resolve(entries.get(key)?.summary ?? summary ?? { average: 0, count: 0 });
        }
      });
    }
  } finally {
    flushing = false;
  }
}

/**
 * Loads soon, batched with other cards when the browser is idle. Fresh cache and
 * in-flight loads are reused, so many cards for one title cost one load.
 */
export function requestRating(ref: TitleRef, viewer?: string | null): Promise<RatingSummary> {
  const key = entryKey(titleWatchKey(ref), viewer);
  const hit = entries.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.summary);
  const running = inflight.get(key);
  if (running) return running;
  let resolve: (summary: RatingSummary) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const task = new Promise<RatingSummary>((res, rej) => {
    resolve = res;
    reject = rej;
  }).finally(() => {
    if (inflight.get(key) === task) inflight.delete(key);
  });
  inflight.set(key, task);
  queued.set(key, { ref, viewer, resolve, reject });
  scheduleFlush();
  return task;
}

/** Loads every stale summary in `refs` (catalog sorting), in batches, skipping ones in flight. */
export async function loadRatings(refs: TitleRef[], viewer?: string | null) {
  const missing = refs.filter((ref) => {
    const key = entryKey(titleWatchKey(ref), viewer);
    return !isRatingFresh(ref, viewer) && (!inflight.has(key) || queued.has(key));
  });
  for (let index = 0; index < missing.length; index += BATCH_SIZE) {
    await Promise.all(
      missing.slice(index, index + BATCH_SIZE).map((ref) => loadRating(ref, viewer).catch(() => null))
    );
  }
}

/** Sets the summary everyone sees for this title (optimistic update or rollback). */
export function setRating(ref: TitleRef, viewer: string | null | undefined, summary: RatingSummary) {
  const titleKey = titleWatchKey(ref);
  bump(titleKey);
  const key = entryKey(titleKey, viewer);
  // Other viewers' copies hold the old average.
  for (const other of [...entries.keys()]) {
    if (other !== key && other.startsWith(`${titleKey}|`)) entries.delete(other);
  }
  store(key, summary);
  notify(titleKey);
}

/**
 * Marks this title's summaries stale (they stay visible while they reload) and drops
 * qdn.ts's caches, e.g. after a publish seen elsewhere.
 */
export function invalidateRating(ref: TitleRef, publisher?: string | null) {
  const titleKey = titleWatchKey(ref);
  invalidateRatingSummary(ref, publisher);
  bump(titleKey);
  for (const [key, entry] of entries) {
    if (key.startsWith(`${titleKey}|`)) entries.set(key, { ...entry, at: 0 });
  }
  notify(titleKey);
}

export function subscribeRating(titleKey: string, listener: () => void) {
  let set = titleListeners.get(titleKey);
  if (!set) {
    set = new Set();
    titleListeners.set(titleKey, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) titleListeners.delete(titleKey);
  };
}

/** Called (once per microtask) whenever any summary or rating activity changes. */
export function subscribeAllRatings(listener: () => void) {
  anyListeners.add(listener);
  return () => {
    anyListeners.delete(listener);
  };
}

// The viewer's own rating while it is being saved, shared by every mounted control.

export type RatingPhase = 'signing-in' | 'publishing' | 'confirming' | 'saved' | 'unknown';

export interface RatingActivity {
  phase: RatingPhase;
  /** The score being saved (0 = clearing). */
  score: number;
  viewer?: string;
}

const activities = new Map<string, RatingActivity>();

export function getRatingActivity(titleKey: string): RatingActivity | undefined {
  return activities.get(titleKey);
}

export function setRatingActivity(titleKey: string, activity: RatingActivity | null) {
  if (activity) activities.set(titleKey, activity);
  else activities.delete(titleKey);
  notify(titleKey);
}

export function isRatingBusy(activity?: RatingActivity | null) {
  return (
    activity?.phase === 'signing-in' ||
    activity?.phase === 'publishing' ||
    activity?.phase === 'confirming'
  );
}
