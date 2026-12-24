// Home's rows and their full pages (pages/Sections.tsx): the addresses, the main feed's mode and
// title, and the Continue watching list, shared by Home and the pages.
import { genreNames, MOVIES, readCategories, SERIES, writeIds } from './genres';
import type { HistoryEntry } from './types';
import { isDismissed, isWatchComplete, watchKey, type Dismissed } from './watched.ts';

/**
 * The main feed on Home: For you, Subs (the newest videos of the channels you subscribe to),
 * Newest, or Mixed (the newest video of each channel).
 */
export type FeedMode = 'foryou' | 'subs' | 'new' | 'mix';

const MODES: readonly FeedMode[] = ['foryou', 'subs', 'new', 'mix'];

export const isFeedMode = (m: unknown): m is FeedMode =>
  MODES.includes(m as FeedMode);

/** The mode picked last on Home (For you at first). */
export function savedMode(): FeedMode {
  try {
    const m = localStorage.getItem('qt.feedmode');
    if (isFeedMode(m)) return m;
  } catch {
    /* storage unavailable */
  }
  return 'foryou';
}

export function saveMode(m: FeedMode): void {
  try {
    localStorage.setItem('qt.feedmode', m);
  } catch {
    /* storage unavailable */
  }
}

/**
 * The main feed's heading: "For you", "From your subscriptions", "Latest on Q-Tube", or the
 * category's name in every mode (the heart beside it and the Subs tab say when it is your
 * subscriptions; "Music from your subscriptions" would be cut on a phone).
 */
export function feedTitle(mode: FeedMode, cats: readonly number[]): string {
  if (cats.length) return genreNames(cats);
  if (mode === 'subs') return 'From your subscriptions';
  return mode === 'foryou' ? 'For you' : 'Latest on Q-Tube';
}

/**
 * The main feed's own page. Mode and category are in the path, not the query: Qortal Hub keeps
 * only the path, so its reload, Copy link and back would lose them. Subs opens the Subscriptions
 * page, which has the same list with your channels and the categories above it.
 */
export const feedPath = (mode: FeedMode, cats: readonly number[]): string => {
  const ids = writeIds(cats);
  return mode === 'subs'
    ? `/subscriptions${ids ? `?cat=${ids}` : ''}`
    : `/feed/${mode}${ids ? `/${ids}` : ''}`;
};

/**
 * The categories in an address, for a feed of the videos that are all of them; none for Movies and
 * TV Series (they have their own catalogue).
 */
export const feedCategories = (raw: string | null | undefined): number[] =>
  readCategories(raw).filter((id) => id !== MOVIES && id !== SERIES);

/** The pages Home's row titles open: Home stays lit in the menus there. */
export const isHomeSection = (p: string): boolean =>
  /^\/(revs|trending|continue|superlikes|feed)(\/|$)/.test(p);

/**
 * Videos you started and did not finish, in History's order, with how far you got; not those you
 * took off Continue watching since you last watched them (`dismissed`).
 */
export function continueItems(
  history: HistoryEntry[] | undefined,
  dismissed: Dismissed = {}
) {
  return (history ?? [])
    .filter(
      (h) =>
        h.position > 10 &&
        // Finished by the rule the bar on every card and Movies and TV's row go by.
        !isWatchComplete(h.position, h.duration ?? 0) &&
        !isDismissed(dismissed, watchKey(h.name, h.metadataId), h.watchedAt)
    )
    .map((h) => ({
      ...h,
      created: null,
      progress: h.duration ? h.position / h.duration : undefined,
    }));
}
