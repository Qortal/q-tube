// A channel's titles from before genres stood alone (lib/genres.ts), for the page that gives them new
// ones (pages/OlderGenres.tsx): movies and videos one by one, a TV series as one title. Q-Tube takes a
// series' genres from its playlist, so that is what is published again for it. A series without a
// playlist goes episode by episode.
import { stripCategoryHeader } from '../categories';
import {
  atMost,
  detailsOf,
  hasNoData,
  limiter,
  search,
  type SearchRow,
} from '../core';
import {
  cleanGenres,
  exactGenres,
  filedFromHeader,
  genresOf,
  genreTags,
  kindOf,
  oldChoice,
  pickedGenres,
  SERIES,
  type Filed,
  type GenreKind,
} from '../genres';
import { rowSaysGone, rowStamp } from '../goneRules';
import {
  PLAYLIST_PREFIX,
  playlistVideos,
  prettyTitle,
  VIDEO_PREFIX,
} from '../service';

/** How the TV Series page puts series together. */
const seriesGroup = () => import('../subscreen/utils/seriesGroup');

/** One thing to publish again: a listing, or the playlist of a series. */
export interface Part {
  service: 'DOCUMENT' | 'PLAYLIST';
  identifier: string;
}

export interface OlderTitle {
  /** Its listing's identifier; for a series the id all its parts share. */
  id: string;
  kind: GenreKind;
  title: string;
  /** What its publisher wrote about it, as far as QDN lists it. */
  text: string;
  was: Was;
  /** The old genre it is shown with; '' when it has none. */
  old: string;
  /** The two that one stands for, when it was two ideas in one. */
  halves: readonly number[];
  /** The genre it has if that is one idea still: what it starts with. */
  has: readonly number[];
  created: number;
  /** What has to be published again to give it other genres. */
  parts: Part[];
  /** Where its picture is: this playlist, or else its first part's listing. */
  playlist?: { identifier: string; created: number; updated?: number };
}

/**
 * What a title from before has: two ideas in one genre, none that still is one, or one idea already.
 * Null for a title whose owner picked its genres.
 */
export type Was = 'double' | 'none' | 'clear';
/** The two ideas in an old genre. A code of another kind, left on a title by mistake, has none for it. */
function halvesOf(v: Filed): number[] {
  const now = cleanGenres(oldChoice(v)?.now ?? [], kindOf(v.category));
  return now.length > 1 ? now : [];
}
export const wasOf = (v: Filed): Was | null =>
  exactGenres(v)
    ? null
    : halvesOf(v).length
      ? 'double'
      : genresOf(v).length
        ? 'clear'
        : 'none';
/** Something has to be picked for it, or it stays under both halves of its old genre, or under none. */
export const needsPick = (t: OlderTitle): boolean => t.was !== 'clear';

const filedOf = (r: SearchRow): Filed =>
  filedFromHeader(r.metadata?.description);
/** What the page says about a title from its row; null when it has exact genres. */
function aboutOf(r: SearchRow) {
  const filed = filedOf(r);
  const was = wasOf(filed);
  return (
    was && {
      kind: kindOf(filed.category),
      text: stripCategoryHeader(r.metadata?.description),
      was,
      old: genreTags(filed)[0]?.name ?? '',
      halves: halvesOf(filed),
      has: pickedGenres(filed),
    }
  );
}
const titleOf = (r: SearchRow) =>
  r.metadata?.title?.trim() || prettyTitle(r.identifier);
const newestFirst = <T extends { created: number }>(list: T[]): T[] =>
  [...list].sort((a, b) => b.created - a.created);

// ---------------------------------------------------------------- what a search leaves out

/** One version of a listing or playlist. */
const rowKey = (r: SearchRow): string =>
  `${r.service}/${r.name}/${r.identifier}/${rowStamp(r)}`;
/** By rowKey: what was read of it, when it was asked for in vain, and what is being asked for now. */
const details = new Map<string, SearchRow['metadata']>();
const missed = new Map<string, number>();
const asking = new Map<string, Promise<void>>();
const slot = limiter(4, true);
/** What the node has nothing of it is asked for again only after this. */
const AGAIN = 10 * 60_000;
/** After so many in a row without an answer it is not asked for the others. */
const GIVE_UP = 8;
/** The page waits no longer for them. The others follow (`onMore`). */
const WAIT = 10_000;

/**
 * Rows with the title and description a search left out of many of them, which say what a title is and
 * whether it has exact genres. One that has none still is not to be judged. `onMore`: more of them
 * were read since.
 */
async function complete(
  rows: readonly SearchRow[],
  onMore?: () => void
): Promise<SearchRow[]> {
  let silent = 0;
  let isLate = false;
  let more = false;
  const ask = async (r: SearchRow, key: string) => {
    if (silent >= GIVE_UP) return;
    try {
      const read = await detailsOf(r, 'background');
      silent = 0;
      if (read) details.set(key, read);
      else missed.set(key, Date.now());
      more ||= isLate && read !== null;
    } catch (e) {
      silent++;
      // Without a connection nothing is known about this one.
      if (!(e instanceof TypeError)) missed.set(key, Date.now());
    }
  };
  const due = rows.flatMap((r) => {
    const key = rowKey(r);
    if (r.metadata || details.has(key)) return [];
    if (Date.now() - (missed.get(key) ?? 0) < AGAIN) return [];
    const read =
      asking.get(key) ??
      slot(() => ask(r, key)).finally(() => asking.delete(key));
    asking.set(key, read);
    return [read];
  });
  if (due.length) {
    const all = Promise.all(due).then(() => more && onMore?.());
    await atMost(WAIT, all);
    isLate = true;
  }
  return rows.map((r) =>
    r.metadata ? r : { ...r, metadata: details.get(rowKey(r)) }
  );
}

// ---------------------------------------------------------------- a channel's rows

const PAGE = 500;

/** Every listing or playlist of a channel, deleted ones left out. */
async function rowsOf(
  service: Part['service'],
  prefix: string,
  name: string,
  onMore?: () => void
): Promise<SearchRow[]> {
  const out = new Map<string, SearchRow>();
  for (let offset = 0; ; offset += PAGE) {
    const rows = await search({
      service,
      identifier: prefix,
      name,
      exactmatchnames: true,
      includemetadata: true,
      reverse: true,
      limit: PAGE,
      offset,
    });
    for (const r of rows)
      if (
        r.name.toLowerCase() === name.toLowerCase() &&
        (service === 'PLAYLIST' || r.identifier.endsWith('_metadata')) &&
        !rowSaysGone(r)
      )
        out.set(r.identifier, r);
    if (rows.length < PAGE) return complete([...out.values()], onMore);
  }
}

export interface Listings {
  movie: OlderTitle[];
  video: OlderTitle[];
  /** Every episode, for showsOf. */
  episodes: SearchRow[];
  /** How many more the node has no title and description of: what those are is not known. */
  unknown: number;
}

/** The older ones among a channel's listings, movies and videos apart. */
export function titlesOf(rows: readonly SearchRow[]): Listings {
  const out: Listings = { movie: [], video: [], episodes: [], unknown: 0 };
  for (const r of rows) {
    if (!r.metadata) {
      out.unknown++;
      continue;
    }
    const kind = kindOf(filedOf(r).category);
    const about = aboutOf(r);
    if (kind === 'series') out.episodes.push(r);
    else if (about)
      out[kind].push({
        id: r.identifier,
        title: titleOf(r),
        ...about,
        created: r.created,
        parts: [{ service: 'DOCUMENT', identifier: r.identifier }],
      });
  }
  return {
    ...out,
    movie: newestFirst(out.movie),
    video: newestFirst(out.video),
  };
}

/**
 * The older ones among a channel's series: `playlists` are its playlists of the TV Series category,
 * `listed` the videos those list (episodeIdentity). A series is what the TV Series page puts together
 * under one name; of its playlists only those without exact genres are published again.
 */
export async function showsOf(
  episodes: readonly SearchRow[],
  playlists: readonly SearchRow[],
  listed: ReadonlySet<string>
): Promise<OlderTitle[]> {
  const { episodeIdentity, groupedIdOf, parseShowTitle } = await seriesGroup();
  const shows = new Map<
    string,
    { playlists: SearchRow[]; episodes: SearchRow[] }
  >();
  const add = (r: SearchRow, kind: 'playlist' | 'video') => {
    const ref = {
      service: kind === 'playlist' ? 'PLAYLIST' : 'DOCUMENT',
      name: r.name,
      identifier: r.identifier,
    } as const;
    const title = r.metadata?.title ?? '';
    const id =
      groupedIdOf({ kind, title, ref, category: SERIES }) ?? r.identifier;
    const show = shows.get(id) ?? { playlists: [], episodes: [] };
    show[kind === 'playlist' ? 'playlists' : 'episodes'].push(r);
    shows.set(id, show);
  };
  for (const r of newestFirst([...playlists])) add(r, 'playlist');
  for (const r of newestFirst([...episodes]))
    if (!listed.has(episodeIdentity(r))) add(r, 'video');

  const out: OlderTitle[] = [];
  for (const [id, show] of shows) {
    const whole = show.playlists.length > 0;
    const older = (whole ? show.playlists : show.episodes).filter(aboutOf);
    // The first that says a genre, as the TV Series page takes it.
    const main = older.find((r) => aboutOf(r)?.was !== 'none') ?? older[0];
    const about = main && aboutOf(main);
    if (!about) continue;
    out.push({
      id,
      title: whole
        ? titleOf(main)
        : parseShowTitle(titleOf(main), main.identifier).seriesTitle ||
          titleOf(main),
      ...about,
      created: older[0].created,
      parts: older.map((r) => ({
        service: whole ? 'PLAYLIST' : 'DOCUMENT',
        identifier: r.identifier,
      })),
      ...(whole && {
        playlist: {
          identifier: main.identifier,
          created: main.created,
          updated: main.updated,
        },
      }),
    });
  }
  return newestFirst(out);
}

/** `onMore`: the node gave more of what a search left out, so there is more to read now. */
export const readListings = async (
  name: string,
  onMore?: () => void
): Promise<Listings> =>
  titlesOf(await rowsOf('DOCUMENT', VIDEO_PREFIX, name, onMore));

/** Playlists the node has neither details nor data of, by rowKey. */
const dead = new Set<string>();

/**
 * `unread`: how many of its playlists could not be read, so its episodes without one are not known.
 * `unknown`: how many the node has no title and description of.
 */
export async function readShows(
  name: string,
  episodes: readonly SearchRow[],
  onMore?: () => void
): Promise<{ shows: OlderTitle[]; unread: number; unknown: number }> {
  const all = await rowsOf('PLAYLIST', PLAYLIST_PREFIX, name, onMore);
  const known = all.filter((r) => filedOf(r).category === SERIES);
  const others = all.filter((r) => !r.metadata);
  const unknown = others.length;
  if (!known.length && !episodes.length)
    return { shows: [], unread: 0, unknown };
  const { episodeIdentity } = await seriesGroup();
  // One that is not known may be a series: what it lists has a playlist all the same.
  const playlists = [...known, ...others.filter((r) => !dead.has(rowKey(r)))];
  // Read only to tell which episodes are in none.
  const lists = await Promise.all(
    (episodes.length ? playlists : []).map((r) =>
      playlistVideos(r.name, r.identifier, rowStamp(r)).catch((e) => {
        if (r.metadata || !hasNoData(e)) return null;
        // Nothing is left of it, so on the TV Series page those stand alone too.
        dead.add(rowKey(r));
        return [];
      })
    )
  );
  const listed = new Set(
    lists
      .flatMap((list) => list ?? [])
      .map((v) => episodeIdentity({ name: v.name, identifier: v.metadataId }))
  );
  const unread = lists.filter((list) => !list).length;
  const shows = await showsOf(unread ? [] : episodes, known, listed);
  return { shows, unread, unknown };
}
