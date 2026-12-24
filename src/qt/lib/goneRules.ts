// What says that a video, a Rev or a title (series, collection) was deleted by its publisher, from
// what the node gives: a search row or a body. Q-Tube, Torq and LinQ delete by publishing one
// byte ("D") over a resource, with no title or description: the node keeps the old ones, so the
// row is still found by its words, and only its size tells. Pure: no node, no storage, no React
// (scripts/test-gone.mjs tests it).
import { isRevId } from './torqKeys.ts';

/**
 * QDN stores IV + AES-PKCS7: a body of 15 bytes or less ("D", "RA==") is listed as 32 bytes, and
 * {"deleted":true} as 48. No live listing comes near this (the smallest of 3,000 is over 5 kB).
 */
export const GONE_ROW_MAX = 64;

/** A video listing (`qtube_vid_…_metadata`), a Torq Rev, or a series or collection (PLAYLIST). */
export type GoneKind = 'video' | 'rev' | 'title';

export interface RowFacts {
  service?: string;
  name: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number | null;
}

const VIDEO_LISTING = /^qtube_vid_.+_metadata$/;
const PLAYLIST = /^qtube_playlist_/;

/** What a resource stands for here (null: something this does not track). */
export function goneKindOf(r: { service?: string; identifier: string }): GoneKind | null {
  if (r.service === 'PLAYLIST') return PLAYLIST.test(r.identifier) ? 'title' : null;
  if (r.service !== undefined && r.service !== 'DOCUMENT') return null;
  if (VIDEO_LISTING.test(r.identifier)) return 'video';
  if (isRevId(r.identifier)) return 'rev';
  return null;
}

/** A video's listing id from either of its ids (`qtube_vid_x` is the file, `qtube_vid_x_metadata` its listing). */
export const listingId = (id: string): string => (/^qtube_vid_/.test(id) && !id.endsWith('_metadata') ? `${id}_metadata` : id);

/** The key a deleted resource is known by: the name in any capitals, the listing's id. */
export const goneKey = (name: string, id: string): string => `${name.trim().toLowerCase()}/${listingId(id)}`;

/** The row is a deletion placeholder. A size the node did not give (0, missing) says nothing. */
export const rowSaysGone = (r: { size: number }): boolean => typeof r.size === 'number' && r.size > 0 && r.size <= GONE_ROW_MAX;

/** The row is a real resource (not a placeholder). */
export const rowSaysLive = (r: { size: number }): boolean => typeof r.size === 'number' && r.size > GONE_ROW_MAX;

/** When the row's resource last changed (the node's time). */
export const rowStamp = (r: { created: number; updated?: number | null }): number => r.updated ?? r.created;

/** A body that is a deletion placeholder: "D", "RA==" (the placeholder's base64, as Hub can hand it), or {"deleted":true}. */
export function isGoneText(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t === 'D' || t === 'RA==') return true;
  // Only a short JSON can be just the mark: a whole listing is never parsed twice.
  if (t.length > 200 || !t.startsWith('{')) return false;
  try {
    return isGoneDoc(JSON.parse(t));
  } catch {
    return false;
  }
}

/** A parsed body that is the mark ({deleted: true}). */
export const isGoneDoc = (doc: unknown): boolean => Boolean(doc) && typeof doc === 'object' && !Array.isArray(doc) && (doc as { deleted?: unknown }).deleted === true;

/**
 * What a row means for what is known of its resource (`at`: when it was known to be deleted, the
 * node's time for a row, this device's for a body or your own deletion):
 * - 'gone': it is deleted (newly, or as of a later change than known);
 * - 'back': it was published again since it was known to be deleted;
 * - null: nothing new. A row older than the deletion (a node still listing the old resource a
 *   while after your own deletion) never brings it back.
 */
export function rowVerdict(row: RowFacts, known: { at: number } | undefined): 'gone' | 'back' | null {
  if (rowSaysGone(row)) return known && known.at >= rowStamp(row) ? null : 'gone';
  if (known && rowSaysLive(row) && rowStamp(row) > known.at) return 'back';
  return null;
}
