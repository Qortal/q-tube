// How far you got in a video, from the watch history this device keeps: the thin bar on its card
// wherever it is listed, and the videos taken off Continue watching. Pure (no page, no storage),
// so it can be tested on its own: lib/queries.ts (useWatched) and lib/continueDismissed.ts use it.

/**
 * A video counts as finished from 92 % on, or in its last 12 s: the rule of isWatchComplete in
 * lib/subscreen/utils/watchHistory.ts (kept in step with Subscreen, so it is not changed there).
 */
const COMPLETE_RATIO = 0.92;
const COMPLETE_REMAINING = 12;

export function isWatchComplete(seconds: number, duration: number): boolean {
  if (!duration || duration <= 0) return false;
  return seconds >= duration * COMPLETE_RATIO || duration - seconds <= COMPLETE_REMAINING;
}

/** Less than this leaves no mark: a peek. */
const PEEK_SECONDS = 10;
const PEEK_SHARE = 0.02;

/**
 * The share of a video watched, for the bar on its card, rounded to 1 %: 1 once it counts as
 * finished, null for a peek (under 10 s or under 2 %) or a video of unknown length.
 */
export function watchedShare(position: number, duration: number | null | undefined): number | null {
  if (!duration || duration <= 0 || !Number.isFinite(position) || position <= 0) return null;
  const share = Math.min(1, position / duration);
  // (A very short video is not finished by being opened: its last 12 s are most of it.)
  if (share >= 0.5 && isWatchComplete(position, duration)) return 1;
  if (position < PEEK_SECONDS || share < PEEK_SHARE) return null;
  return Math.round(share * 100) / 100;
}

export interface WatchedEntry {
  name: string;
  metadataId: string;
  position: number;
  duration: number | null;
  watchedAt: number;
}

/** One video, whatever the capitals of its channel's name and with or without `_metadata`. */
export const watchKey = (name: string, id: string): string => `${name.trim().toLowerCase()}/${id.replace(/_metadata$/i, '')}`;

const indexes = new WeakMap<readonly WatchedEntry[], Map<string, WatchedEntry>>();

/** The history by watchKey, built once per history list (the newest entry of a video wins). */
export function watchIndex(list: readonly WatchedEntry[]): ReadonlyMap<string, WatchedEntry> {
  let index = indexes.get(list);
  if (!index) {
    index = new Map();
    for (const h of list) {
      const key = watchKey(h.name, h.metadataId);
      const was = index.get(key);
      if (!was || h.watchedAt > was.watchedAt) index.set(key, h);
    }
    indexes.set(list, index);
  }
  return index;
}

/** How far you got in this video (watchedShare), or null: not watched, or only a peek. */
export function watchedOf(list: readonly WatchedEntry[] | undefined, name: string, metadataId: string): number | null {
  const h = list?.length ? watchIndex(list).get(watchKey(name, metadataId)) : undefined;
  return h ? watchedShare(h.position, h.duration) : null;
}

// ---------------------------------------------------------------- taken off Continue watching

/** Videos (and series) taken off Continue watching: watchKey → when. */
export type Dismissed = Readonly<Record<string, number>>;

/** The most kept; the oldest go first. */
export const DISMISSED_MAX = 400;

/** Taken off Continue watching, and not watched since. */
export const isDismissed = (d: Dismissed, key: string, watchedAt: number): boolean => {
  const at = d[key];
  return at != null && watchedAt <= at;
};

/** `d` with these taken off at `at` (the newest last; at most `max`). */
export function withDismissed(d: Dismissed, keys: readonly string[], at: number, max = DISMISSED_MAX): Record<string, number> {
  const out: Record<string, number> = { ...d };
  for (const k of keys) {
    delete out[k];
    out[k] = at;
  }
  const all = Object.keys(out);
  for (const k of all.slice(0, Math.max(0, all.length - max))) delete out[k];
  return out;
}

/** `d` with these keys as they were in `before` (Undo). */
export function restoredDismissed(d: Dismissed, before: Dismissed, keys: readonly string[]): Record<string, number> {
  const out: Record<string, number> = { ...d };
  for (const k of keys) {
    if (before[k] == null) delete out[k];
    else out[k] = before[k];
  }
  return out;
}

/** A stored list as it was read back: only keys with a time. */
export function cleanDismissed(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  return out;
}
