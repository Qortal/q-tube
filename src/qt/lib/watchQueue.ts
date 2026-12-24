// What plays after the next video: the publisher's picks ("Watch next") that are still to come
// once Up next moved on to one of them. Armed for exactly one video; the Watch page of that video
// takes it, any other Watch page clears it. Kept in sessionStorage so a reload keeps the queue.
// It also remembers what the chain of picks already played, so videos that pick each other do not
// play back and forth forever.
import { create } from 'zustand';

export interface QueuedVideo {
  name: string;
  metadataId: string;
  /** The channel that picked it ("Picked by …"). */
  by: string;
}

/** What a video opened as a pick takes over from the videos before it. */
export interface WatchQueue {
  /** The picks still to play, in order. */
  items: QueuedVideo[];
  /** The videos (videoKey) this chain of picks already played, newest last: never picked again in it. */
  played: string[];
}

interface WatchQueueState extends WatchQueue {
  /** The video (videoKey) whose page may take the queue. */
  armedFor: string | null;
  /** Arms the queue for `target`: its Watch page plays `rest` next, in order, and never goes back to `played`. */
  arm(target: { name: string; metadataId: string }, rest: QueuedVideo[], played: string[]): void;
  /** The queue, only when it is armed for `key` (it stays for that page, e.g. a reload). */
  take(key: string): WatchQueue | null;
  clear(): void;
}

const STORAGE_KEY = 'qt.watchQueue.v1';
const MAX_ITEMS = 8;
const MAX_PLAYED = 20;
type Saved = Pick<WatchQueueState, 'armedFor' | 'items' | 'played'>;
const EMPTY: Saved = { armedFor: null, items: [], played: [] };

/** The same key as lib/recommend's videoKey (kept here so this module needs nothing else). */
export const queueKey = (v: { name: string; metadataId: string }) => `${v.name.toLowerCase()}/${v.metadataId}`;

function load(): Saved {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const v = raw ? (JSON.parse(raw) as { armedFor?: unknown; items?: unknown; played?: unknown }) : null;
    if (v && typeof v.armedFor === 'string' && Array.isArray(v.items)) {
      const items = v.items
        .filter((x): x is QueuedVideo => Boolean(x) && typeof x.name === 'string' && typeof x.metadataId === 'string' && typeof x.by === 'string')
        .slice(0, MAX_ITEMS);
      const played = Array.isArray(v.played) ? v.played.filter((x): x is string => typeof x === 'string').slice(-MAX_PLAYED) : [];
      return { armedFor: v.armedFor, items, played };
    }
  } catch {
    /* storage unavailable or damaged */
  }
  return EMPTY;
}

function save(s: Saved) {
  try {
    if (s.armedFor) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ armedFor: s.armedFor, items: s.items, played: s.played }));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export const useWatchQueue = create<WatchQueueState>((set, get) => ({
  ...load(),
  arm(target, rest, played) {
    const next = {
      armedFor: queueKey(target),
      items: rest.map(({ name, metadataId, by }) => ({ name, metadataId, by })).slice(0, MAX_ITEMS),
      played: played.slice(-MAX_PLAYED),
    };
    save(next);
    set(next);
  },
  take(key) {
    const s = get();
    return s.armedFor === key ? { items: s.items, played: s.played } : null;
  },
  clear() {
    if (get().armedFor === null && !get().items.length) return;
    save(EMPTY);
    set(EMPTY);
  },
}));
