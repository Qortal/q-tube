// A part of an older title (a listing, or the playlist of a series) as QDN has it now.
import { fieldsOf } from '../../components/playlist/playlistDoc';
import { detailsOf, hasNoData, HttpError } from '../core';
import { exactGenres, filedFrom, filedFromHeader, type Filed } from '../genres';
import { GoneError } from '../gone';
import { rowStamp } from '../goneRules';
import { fetchRawVideoDocument, listingRow } from '../metaDoc';
import { listedAt } from '../publishVideo';
import { playlistSource } from '../service';
import { HUB_MAY_TAKE, keptOf, partKey, type Source } from './kept';
import type { Part } from './titles';

export interface Now {
  source: Source;
  /** Its own genres, and those QDN lists its latest version with (null: the node cannot say). */
  own: Filed;
  listed: Filed | null;
  /** When the version QDN lists was published; 0 when it lists none. */
  at: number;
}

/** Every resource with details has a title or a description: without both the node cannot say. */
const listedAs = (title?: string | null, description?: string | null) =>
  title == null && description == null ? null : filedFromHeader(description);

/** The genres in the document or the playlist itself. */
export const ownOf = (s: Source): Filed =>
  'playlist' in s ? fieldsOf(s.playlist) : filedFrom(s.raw);

export async function readPart(
  name: string,
  { service, identifier }: Part
): Promise<Now> {
  if (service === 'PLAYLIST') {
    const playlist = await playlistSource(name, identifier);
    const { row, removed, remembered } = playlist;
    if (removed) throw new GoneError('This playlist was removed.');
    // As a listing the node has no copy of: a Stop in GO may have deleted it.
    if (remembered) throw new HttpError(404, 'This playlist was not found.');
    if (!row) throw new Error('Your node did not answer. Try again.');
    const listed = listedAs(row.title, row.description);
    const at = row.updated ?? row.created;
    const source = { playlist };
    return { source, own: ownOf(source), listed, at };
  }
  const [raw, row] = await Promise.all([
    fetchRawVideoDocument(name, identifier),
    listingRow(name, identifier),
  ]);
  const listed = listedAs(row?.metadata?.title, row?.metadata?.description);
  const source = { raw, row };
  const own = ownOf(source);
  return {
    source,
    own: own.category == null && listed ? listed : own,
    listed,
    at: row ? rowStamp(row) : 0,
  };
}

/**
 * When a part was published that could not be read (`e`) because a Stop in GO deleted what was sent of
 * it from here. Null when it was not that: one published later, elsewhere, may only not have reached
 * this node yet.
 */
export async function takenAt(
  name: string,
  part: Part,
  e: unknown
): Promise<number | null> {
  const { sent, before } = keptOf(name);
  const key = partKey(part);
  const mark = sent[key];
  if (!hasNoData(e) || !before[key] || !mark) return null;
  const at = await listedAt({ ...part, name });
  if (at === null || at <= mark.at + HUB_MAY_TAKE) return at;
  // Hub may have been at that request for longer. Then QDN lists it with the genres it was sent with.
  const now = await detailsOf({ ...part, name }).catch(() => null);
  const listed = exactGenres(filedFromHeader(now?.description));
  return listed && listed.join() === mark.genres?.join() ? at : null;
}
