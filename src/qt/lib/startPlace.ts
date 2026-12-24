// Where a video starts: at the place it was left, read from the watch history this device keeps for
// each account. Plain values only, so it is tested on its own (scripts/test-start-place.mjs).
import { watchedShare, watchIndex, watchKey, type WatchedEntry } from './watched.ts';

/**
 * Whether the place saved last time can be looked up. 'wait': the account at start, or its history,
 * is still being read. 'late': that takes longer than a video should wait for it.
 */
export type PlaceState = 'read' | 'wait' | 'late';

export const placeState = (accountKnown: boolean, historyRead: boolean, waited: boolean): PlaceState => (accountKnown && historyRead ? 'read' : waited ? 'late' : 'wait');

/** Left this close to its end, a video has been watched to the end. */
const END_SECONDS = 15;

/**
 * Where to start a video left at `h`: 0 when it was watched to its end. `goesOn`: it starts by
 * itself (Autoplay, Next, a playlist or series going on), and then one that counts as finished on
 * its card starts over too, not in its credits. Opened by hand it goes on: 92 % of a long film is
 * a quarter of an hour before its end.
 */
export function startPlace(h: { position: number; duration: number | null } | null | undefined, goesOn = false): number {
  if (!h || !(h.position > 0)) return 0;
  if (h.duration && h.position >= h.duration - END_SECONDS) return 0;
  return goesOn && watchedShare(h.position, h.duration) === 1 ? 0 : h.position;
}

/** This video's entry in the history, if any. */
export const placeIn = (history: readonly WatchedEntry[] | undefined, name: string, metadataId: string): WatchedEntry | undefined =>
  history?.length && metadataId ? watchIndex(history).get(watchKey(name, metadataId)) : undefined;

// The video that Next, Up next or a playlist is opening now (its videoKey).
let next = '';
/** Next or Up next opens this video; '' once its page has it, or for one opened by hand. */
export const goOnTo = (key: string): void => {
  next = key;
};
/** This video was opened by Next or Up next, not by hand. */
export const wentOnTo = (key: string): boolean => next !== '' && next === key;
