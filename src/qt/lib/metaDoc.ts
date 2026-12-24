// A video listing (DOCUMENT qtube_vid_…_metadata) as published, for changes that must keep every
// other key: read it whole, change only what is asked, publish it again under the same identifier.
// Also the reader for `watchNext`, the publisher's picks that play after the video (shared with
// Subscreen: both apps keep an identical copy of parseWatchNext).
// service.ts and this file import each other, so neither may use the other while loading.
// queries.ts (which imports service.ts) is loaded only when a listing was published: loading
// service.ts must never pull it in.
import { genreForWrite } from './categories';
import { detailsOf, enc, HttpError, request, search, toBase64, type SearchRow } from './core';
import { GoneError, markGone } from './gone';
import { headerCodes, pickedGenres, qdnDescription, type Filed } from './genres';
import { isGoneDoc, isGoneText } from './goneRules';
import type { PublishResource } from './publishVideo';
import { forgetPictures, loadMeta, publish } from './service';

export interface WatchNextRef { service: 'DOCUMENT'; name: string; identifier: string }
export const WATCH_NEXT_MAX = 2;
// Any characters: 12 of 54,121 live listing ids (2026-12-09) hold spaces or accents, e.g.
// 'qtube_vid_judging-freedom-aaron-maté-tr_782766_metadata'. None is over 64 chars.
const WATCH_NEXT_ID = /^qtube_vid_.+_metadata$/;
export function parseWatchNext(value: unknown, self?: { name: string; identifier: string }): WatchNextRef[] {
  if (!Array.isArray(value)) return [];
  const out: WatchNextRef[] = [];
  const seen = new Set<string>();
  if (self) seen.add(`${self.name.trim().toLowerCase()}/${self.identifier}`);
  for (const v of value) {
    if (!v || typeof v !== 'object') continue;
    const e = v as Record<string, unknown>;
    if (e.service !== undefined && e.service !== 'DOCUMENT') continue; // future refs (e.g. PLAYLIST) are skipped, not errors
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    const identifier = typeof e.identifier === 'string' ? e.identifier.trim() : '';
    if (!name || name.length > 40 || identifier.length > 64 || !WATCH_NEXT_ID.test(identifier)) continue;
    const key = `${name.toLowerCase()}/${identifier}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ service: 'DOCUMENT', name, identifier });
    if (out.length === WATCH_NEXT_MAX) break;
  }
  return out;
}

/** The whole listing as published (videoImage and extracts included); no caches; throws on tombstone/404. */
export async function fetchRawVideoDocument(name: string, metadataId: string): Promise<Record<string, unknown>> {
  const res = await request(`/arbitrary/DOCUMENT/${enc(name)}/${enc(metadataId)}`, 60_000);
  if (!res.ok) throw new HttpError(res.status, res.status === 404 ? 'This video’s listing was not found.' : `The node answered ${res.status}.`);
  const text = (await res.text()).trim();
  if (isGoneText(text)) {
    markGone(name, metadataId);
    throw new GoneError();
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('This video’s listing could not be read.');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('This video’s listing could not be read.');
  if (isGoneDoc(doc)) {
    markGone(name, metadataId);
    throw new GoneError();
  }
  return doc as Record<string, unknown>;
}

/** `{ ...raw, ...patch }`; a patch value `undefined` deletes the key; `watchNext: []` deletes it. */
export function patchVideoDocument(raw: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || (k === 'watchNext' && Array.isArray(v) && v.length === 0)) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** What changes in a listing when it gets other genres (or categories): the old codes too, for the apps that know only those. */
export function genrePatch(v: Filed): Record<string, unknown> {
  const picks = pickedGenres(v);
  return { category: v.category, subcategory: genreForWrite(v.subcategory) ?? '', genres: picks.length ? picks : undefined };
}

/** How QDN lists it now (undefined: it does not), with the title and description it has now: a search may still have those from before an edit, or none. */
export async function listingRow(name: string, metadataId: string): Promise<SearchRow | undefined> {
  const [rows, details] = await Promise.all([
    search({ service: 'DOCUMENT', name, identifier: metadataId, exactmatchnames: true, includemetadata: true, limit: 5 }),
    detailsOf({ service: 'DOCUMENT', name, identifier: metadataId }).catch(() => null),
  ]);
  const row = rows.find((r) => r.identifier === metadataId && r.name.toLowerCase() === name.toLowerCase());
  return row && details ? { ...row, metadata: details } : row;
}

/** One listing to publish again: as it was read (`raw`), and what changes in it. */
export interface ListingChange {
  name: string;
  metadataId: string;
  raw: Record<string, unknown>;
  patch: Record<string, unknown>;
}

/**
 * The resource that replaces a listing (same identifier; QDN title/description reused from its row, with
 * new codes when its genres change; filename video_metadata.json). `rowOf`: how QDN lists it, asked when
 * needed. Refuses data64 > DOCUMENT_BUDGET when IS_USING_PUBLIC_NODE is true.
 */
export async function listingResource(v: ListingChange, rowOf = () => listingRow(v.name, v.metadataId)): Promise<PublishResource & { data64: string }> {
  const { name, metadataId } = v;
  const doc = patchVideoDocument(v.raw, v.patch);
  // The publishing helpers live with the publish window (a chunk of its own).
  const { cut, DOCUMENT_BUDGET, plainDescription, usesPublicNode } = await import('./publishVideo');
  const data64 = toBase64(JSON.stringify(doc));
  if (data64.length > DOCUMENT_BUDGET && (await usesPublicNode()) === true)
    throw new Error('This listing is too big for a public node to take (its poster and preview frames). Publish it through your own Qortal node.');
  const row = await rowOf();
  const s = (x: unknown) => (x === undefined || x === null ? '' : String(x));
  const title = row?.metadata?.title ?? cut(s(doc.title).replace(/[\r\n]+/g, ' '), 50);
  const was = row?.metadata?.description;
  const description =
    was && !('genres' in v.patch) ? was : qdnDescription(`${headerCodes(doc)}code:${s(doc.code)}`, was?.replace(/^\*\*[^*]*\*\*/, '') ?? plainDescription(s(doc.fullDescription)));
  return { action: 'PUBLISH_QDN_RESOURCE', name: row?.name ?? name, service: 'DOCUMENT', identifier: metadataId, data64, title, description, tag1: 'qtube_vid_', filename: 'video_metadata.json' };
}

/** After a listing was published again: what the app has of it is read anew (loadMeta fresh, then qk.video/qk.card). */
export async function listingPublished(name: string, metadataId: string): Promise<void> {
  if (await loadMeta(name, metadataId, { fresh: true }).catch(() => null)) forgetPictures(name, metadataId);
  const { qk, queryClient } = await import('./queries');
  // Routes carry the name as typed: match it in any case.
  const lower = name.toLowerCase();
  const [, , videoId] = qk.video(name, metadataId);
  void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'video' && String(q.queryKey[1]).toLowerCase() === lower && q.queryKey[2] === videoId });
  void queryClient.invalidateQueries({
    predicate: (q) => ['card', 'poster', 'extracts'].includes(String(q.queryKey[0])) && String(q.queryKey[1]).toLowerCase() === lower && q.queryKey[2] === metadataId,
  });
  void queryClient.invalidateQueries({ queryKey: ['scr'] });
}

/** Publishes one listing again, alone. Several in one request: lib/olderGenres. */
export async function republishVideoDocument(v: ListingChange): Promise<void> {
  await publish({ ...(await listingResource(v)) });
  await listingPublished(v.name, v.metadataId);
}
