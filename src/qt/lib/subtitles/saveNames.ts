// Subtitles saved with a video: the file names by which video players find them ("Movie.en.srt"
// beside "Movie.mp4"), and which tracks are ticked when the window opens. No DOM and no node
// access, so the unit tests run it as it is.
import type { Track } from './describe';
import type { SubKind } from './find';
import { baseOf } from './languages.ts';

/** The words players know a kind by (Plex, Jellyfin, Kodi). */
const KIND_MARK: Record<SubKind, string> = { subtitles: '', sdh: 'sdh', forced: 'forced', commentary: 'commentary' };

/** What Linux and Android take, less the ending (".srt"). */
const MAX_BYTES = 255 - 4;
const utf8 = (s: string) => new TextEncoder().encode(s).length;

/**
 * The names of these tracks' files without their endings: "<stem>.<language>[.<kind>]", and a
 * number when an earlier one has that name. `stem`: the video's own name without its ending. When
 * it is very long, the kind goes first, then the country.
 */
export function subtitleStems(stem: string, tracks: Pick<Track, 'tag' | 'kind'>[]): string[] {
  const taken = new Set<string>();
  return tracks.map((t) => {
    const marks = [[t.tag, KIND_MARK[t.kind]], [t.tag], [baseOf(t.tag)], []];
    for (let n = 1; ; n++) {
      const names = marks.map((m) => [stem, ...m, n > 1 ? String(n) : ''].filter(Boolean).join('.'));
      const name = names.find((x) => utf8(x) <= MAX_BYTES) ?? names[names.length - 1];
      if (taken.has(name.toLowerCase())) continue;
      taken.add(name.toLowerCase());
      return name;
    }
  });
}

export interface SavedPick {
  tag: string;
  kind: SubKind;
}

/** All that is said: normal ones, or those for deaf and hard of hearing. */
const isFull = (k: SubKind) => k === 'subtitles' || k === 'sdh';

/**
 * For each of `last` the first of `tracks` in that language and kind; else in another variant of
 * the language; else the normal ones for those for deaf and hard of hearing, or the other way round.
 */
export function likeLastTime(tracks: Track[], last: SavedPick[]): Track[] {
  const out: Track[] = [];
  for (const p of last) {
    const left = tracks.filter((t) => t.tag && baseOf(t.tag) === baseOf(p.tag) && !out.includes(t));
    const hit = left.find((t) => t.kind === p.kind && t.tag === p.tag) ?? left.find((t) => t.kind === p.kind) ?? left.find((t) => isFull(t.kind) && isFull(p.kind));
    if (hit) out.push(hit);
  }
  return out;
}

/** At most this many are remembered. */
const MAX_PICKS = 20;

/**
 * What to tick the next time: the ones saved now, and of the last time's those this video has not
 * got (an episode without English does not end English for the next one). Null: nothing was
 * decided, nothing saved and nothing had been ticked (`proposed`).
 */
export function nextPicks(tracks: Track[], picked: Track[], proposed: Track[], last: SavedPick[] | null): SavedPick[] | null {
  if (!last && !picked.length && !proposed.length) return null;
  const now = picked.flatMap((t) => (t.tag ? [{ tag: t.tag, kind: t.kind }] : []));
  const missing = (last ?? []).filter((p) => !likeLastTime(tracks, [p]).length);
  return [...now, ...missing].slice(0, MAX_PICKS);
}
