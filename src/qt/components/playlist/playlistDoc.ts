// A playlist's body and QDN header, as the playlist editor and "Save to playlist" publish them.
// Everything a playlist already has stays: its comments id, year, picture and unknown keys, and on
// every entry Subscreen's fields (season, episode, label, order, duration, …). Only what was
// changed is written. Codes are cleaned (letters and digits only), so a header never says
// `c:undefined;` or carries text glued to a code, the damage the original editor did.
import { genreForWrite } from '../../lib/categories';
import { limiter, search, toBase64 } from '../../lib/core';
import { cleanCode as firstCode, codeFromHeader, cut, descriptionHtml, DOCUMENT_BUDGET, fullText, newPlaylistKeys, oneLine, playlistHeader, usesPublicNode } from '../../lib/publishVideo';
import { filedFrom, filedFromHeader, genresKey, sameFiling, type Filed } from '../../lib/genres';
import { htmlToPlainText, loadMeta } from '../../lib/service';
import type { PlaylistSource } from '../../lib/types';
import { SHRINK_STEPS, shrinkPicture } from '../publish/media';

/** QDN cuts titles to 50 characters (the original editor's cut). */
const QDN_TITLE_MAX = 50;
/** Most characters an entry's own title may have. */
export const ENTRY_TITLE_MAX = 300;
const PLAYLIST_PREFIX = 'qtube_playlist_';

/** The playlist's own fields, as the editor shows them. */
export interface PlaylistFields extends Filed {
  title: string;
  /** Plain text; each line becomes a paragraph of `htmlDescription`. */
  description: string;
  /** A data: image URL, or null for none. */
  image: string | null;
}

/** One video of the list in the editor. */
export interface DraftEntry {
  /** Stable while the list is edited (React keys, codes). */
  key: string;
  name: string;
  /** `qtube_vid_…_metadata`. */
  metadataId: string;
  /** The playlist's own name for it (`label`, `episodeTitle`, `playlistTitle`), '' when it has none. */
  title: string;
  /** The entry as the playlist has it; null for a video added in this editor. */
  original: Record<string, unknown> | null;
  /** A title typed for it in the editor: written as `playlistTitle` (and `label` when the entry has one). */
  rename?: string;
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const metaId = (identifier: string) => (identifier.endsWith('_metadata') ? identifier : `${identifier}_metadata`);
const sameVideo = (e: { name?: unknown; identifier?: unknown }, v: { name: string; metadataId: string }) =>
  typeof e.name === 'string' && typeof e.identifier === 'string' && e.name.trim().toLowerCase() === v.name.toLowerCase() && metaId(e.identifier.trim()) === v.metadataId;

/** The fields of a published playlist (its QDN header fills in a category its body lacks). */
export function fieldsOf(src: PlaylistSource): PlaylistFields {
  const doc = src.doc ?? {};
  const own = filedFrom(doc);
  // The original editor keeps only the first 150 characters in `description`, on one line; the whole
  // text, with its lines, is in `htmlDescription`. A tie goes to the HTML, which has the line breaks.
  const plain = text(doc.description);
  const html = htmlToPlainText(text(doc.htmlDescription));
  return {
    title: text(doc.title) || src.row?.title || '',
    description: html.length >= plain.length ? html : plain,
    image: typeof doc.image === 'string' && /^data:image\//i.test(doc.image) ? doc.image : null,
    ...(own.category == null ? filedFromHeader(src.row?.description) : own),
  };
}

const titleSlot = limiter(4);
let nextKey = 1;
export const entryKey = () => `e${nextKey++}`;

/** The videos of a published playlist, in its order (entries that name no video are left out). */
export function entriesOf(doc: Record<string, unknown> | null): DraftEntry[] {
  const list = Array.isArray(doc?.videos) ? (doc.videos as unknown[]) : [];
  const out: DraftEntry[] = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    const name = text(o.name).trim();
    const identifier = text(o.identifier).trim();
    if (!name || !identifier) continue;
    out.push({ key: entryKey(), name, metadataId: metaId(identifier), title: (text(o.label) || text(o.episodeTitle) || text(o.playlistTitle)).trim(), original: o });
  }
  return out;
}

/** A video added in the editor or from Save to playlist. */
export function newEntry(v: { name: string; metadataId: string }): DraftEntry {
  return { key: entryKey(), name: v.name, metadataId: metaId(v.metadataId), title: '', original: null };
}

/** A video's title as its listing has it; null when that cannot be read (the words of an identifier are cut off). */
export async function videoTitle(name: string, metadataId: string): Promise<string | null> {
  const t = (await loadMeta(name, metadataId).catch(() => null))?.raw?.title;
  return typeof t === 'string' && t.trim() ? t.trim() : null;
}

/** True when entries carry their title (a label) or what it says (season and episode). */
const takesTitle = (existing: Record<string, unknown>[]) => existing.some((e) => typeof e.label === 'string' || e.season !== undefined || e.episode !== undefined);

/** The real titles of the videos added in the editor, which go into the playlist when its entries have labels or episodes. */
export async function newTitles(entries: DraftEntry[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!takesTitle(entries.flatMap((e) => (e.original ? [e.original] : [])))) return out;
  await Promise.all(
    entries
      .filter((e) => !e.original)
      .map((e) =>
        titleSlot(async () => {
          const t = e.rename?.trim() || (await videoTitle(e.name, e.metadataId));
          if (t) out.set(e.key, t);
        }),
      ),
  );
  return out;
}

/**
 * The fields a new entry takes over from the ones already listed, so it fits a Subscreen series
 * or collection: a `label` when they have labels, season and episode from "S1E3" in the title
 * when they are episodes.
 */
function fitIn(existing: Record<string, unknown>[], title: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const t = title.trim();
  if (t && existing.some((e) => typeof e.label === 'string')) out.label = cut(t, ENTRY_TITLE_MAX);
  if (existing.some((e) => e.season !== undefined || e.episode !== undefined)) {
    const m = /\bS(\d{1,3})\s*[.:-]?\s*E(\d{1,4})\b/i.exec(t);
    if (m) {
      out.season = Number(m[1]);
      out.episode = Number(m[2]);
      if (existing.some((e) => typeof e.episodeKind === 'string')) out.episodeKind = 'episode';
    }
  }
  return out;
}

/**
 * The body's `videos`: each entry keeps everything it had, with `identifier`, `service`, `name` and
 * a clean `code`; `order` follows the list when the entries have one.
 */
export function videosOf(entries: DraftEntry[], codes: ReadonlyMap<string, string>, titles?: ReadonlyMap<string, string>): Record<string, unknown>[] {
  const originals = entries.flatMap((e) => (e.original ? [e.original] : []));
  const ordered = originals.some((o) => o.order !== undefined);
  return entries.map((e, i) => {
    const o = e.original;
    const v: Record<string, unknown> = o ? { ...o } : {};
    v.identifier = typeof o?.identifier === 'string' && o.identifier === e.metadataId ? o.identifier : e.metadataId;
    v.service = 'DOCUMENT';
    v.name = e.name;
    v.code = codes.get(e.key) ?? cleanCode(o?.code);
    if (!o) Object.assign(v, fitIn(originals, titles?.get(e.key) ?? ''));
    if (ordered) v.order = i;
    if (e.rename !== undefined) {
      const t = cut(oneLine(e.rename).trim(), ENTRY_TITLE_MAX);
      if (t) {
        v.playlistTitle = t;
        if (typeof v.label === 'string') v.label = t;
      } else delete v.playlistTitle;
    }
    return v;
  });
}

/** A paragraph, heading or list item of a description, with the lines its text takes in the editor. */
interface HtmlBlock {
  html: string;
  tag: string;
  lines: string[];
  /** The list an item is in: `ul` or `ol` and a number. */
  list?: string;
}

/** The blocks of the original editor's HTML that hold text. One with another of its kind inside is left out. */
function blocksOf(html: string): HtmlBlock[] {
  return [...html.matchAll(/<(p|h[1-6]|ul|ol|div)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)]
    .flatMap((m, i): Omit<HtmlBlock, 'lines'>[] => {
      const tag = m[1].toLowerCase();
      if ((m[0].match(new RegExp(`<${tag}\\b`, 'gi')) ?? []).length > 1) return [];
      if (tag !== 'ul' && tag !== 'ol') return [{ html: m[0], tag }];
      return [...m[0].matchAll(/<li\b[^>]*>[\s\S]*?<\/li\s*>/gi)].map((li) => ({ html: li[0], tag: 'li', list: `${tag}${i}` }));
    })
    .map((b) => ({ ...b, lines: htmlToPlainText(b.html).split('\n') }))
    .filter((b) => b.lines[0].trim());
}

/**
 * An edited description as HTML. Lines that were not touched keep the HTML they had (bold, links);
 * a changed line stays the heading or list item it was; the others become paragraphs.
 */
export function editedHtml(before: string, next: string): string {
  const blocks = blocksOf(before);
  const clean = fullText(next);
  const lines = clean ? clean.split('\n') : [];
  const isAt = (b: HtmlBlock, i: number) => b.lines.every((l, k) => (lines[i + k] ?? '').trim() === l.trim());
  let out = '';
  let list = '';
  const put = (html: string, inList = '') => {
    if (inList !== list) {
      if (list) out += `</${list.slice(0, 2)}>`;
      if (inList) out += `<${inList.slice(0, 2)}>`;
      list = inList;
    }
    out += html;
  };
  let from = 0;
  for (let i = 0; i < lines.length; ) {
    const at = lines[i].trim() ? blocks.findIndex((b, j) => j >= from && isAt(b, i)) : -1;
    if (at >= 0) {
      put(blocks[at].html, blocks[at].list);
      i += blocks[at].lines.length;
      from = at + 1;
      continue;
    }
    const b = lines[i].trim() ? blocks[from] : undefined;
    // The block that was here is nowhere below: this line is that block, changed.
    const changed = b && !lines.some((_, k) => k > i && isAt(b, k));
    if (changed) from++;
    const tag = b && (changed || (b.list && b.list === list)) && /^(li|h\d)$/.test(b.tag) ? b.tag : 'p';
    put(descriptionHtml(lines[i]).replace(/^<p>([\s\S]*)<\/p>$/, `<${tag}>$1</${tag}>`) || '<p><br></p>', tag === 'li' ? b?.list : undefined);
    i++;
  }
  put('');
  return out;
}

/** How the body says what the playlist is: '' for no category or subcategory. */
const filing = (f: Filed) => ({ category: f.category ?? '', subcategory: genreForWrite(f.subcategory) ?? '', ...genresKey(f.genres) });

/** The fields as the body writes them. */
function writeFields(body: Record<string, unknown>, f: PlaylistFields, changed: { title: boolean; description: boolean; image: boolean; category: boolean }): void {
  if (changed.title) body.title = oneLine(f.title).trim();
  if (changed.description) {
    body.description = fullText(f.description);
    body.htmlDescription = editedHtml(text(body.htmlDescription), f.description);
  }
  if (changed.image) {
    if (f.image) body.image = f.image;
    else delete body.image;
  }
  if (changed.category) {
    delete body.genres;
    Object.assign(body, filing(f));
  }
}

/**
 * A playlist's body. Editing: the body as published, with only the changed fields written over it
 * (`loaded` = the fields as they were read) and the new `videos`. New: the original editor's keys
 * in its order, with the comments id of `identifier`.
 */
export function buildBody(o: {
  doc: Record<string, unknown> | null;
  loaded: PlaylistFields | null;
  fields: PlaylistFields;
  videos: Record<string, unknown>[];
  /** For a new playlist: `qtube_playlist__cm_<id>`. */
  commentsId?: string;
}): Record<string, unknown> {
  const { doc, loaded, fields: f } = o;
  if (!doc || !loaded) {
    const body: Record<string, unknown> = {
      title: oneLine(f.title).trim(),
      version: 1,
      description: fullText(f.description),
      htmlDescription: descriptionHtml(f.description),
    };
    if (f.image) body.image = f.image;
    body.videos = o.videos;
    if (o.commentsId) body.commentsId = o.commentsId;
    return Object.assign(body, filing(f));
  }
  const body: Record<string, unknown> = { ...doc };
  writeFields(body, f, {
    title: f.title !== loaded.title,
    description: f.description !== loaded.description,
    image: f.image !== loaded.image,
    category: !sameFiling(f, loaded),
  });
  body.videos = o.videos;
  return body;
}

/** The QDN description: `**category:C;subcategory:S;c:<code>;…**` and the description as one line. */
export function headerOf(body: Record<string, unknown>, fallback?: Filed): string {
  const plain = text(body.description) || (typeof body.htmlDescription === 'string' ? htmlToPlainText(body.htmlDescription) : '');
  const noCategory = body.category === undefined || body.category === null || body.category === '';
  return playlistHeader({
    category: noCategory ? fallback?.category : body.category,
    subcategory: noCategory ? fallback?.subcategory : body.subcategory,
    genres: noCategory ? fallback?.genres : body.genres,
    videos: Array.isArray(body.videos) ? (body.videos as { code?: unknown }[]) : [],
    text: plain,
  });
}

// ---------------------------------------------------------------- codes

/** A clean code: the leading letters and digits, where the words a missing value was written as do not count. */
function cleanCode(...candidates: unknown[]): string {
  return firstCode(...candidates.map((c) => (typeof c === 'string' && /^(undefined|null|nan)$/i.test(c.trim()) ? null : c)));
}

const codeSlot = limiter(4);
const codeMem = new Map<string, string>();
/** At most this many videos are looked up for a code per save; the rest are listed with `c:;`. */
const CODE_LOOKUPS = 60;

/** A video's code: from its QDN header (`code:…`), else its listing's `code`, else ''. */
export async function videoCode(name: string, metadataId: string): Promise<string> {
  const key = `${name.toLowerCase()}/${metadataId}`;
  const hit = codeMem.get(key);
  if (hit !== undefined) return hit;
  const rows = await search({ service: 'DOCUMENT', name, exactmatchnames: true, identifier: metadataId, includemetadata: true, limit: 5 }).catch(() => []);
  let code = cleanCode(codeFromHeader(rows.find((r) => r.identifier === metadataId && r.name.toLowerCase() === name.toLowerCase())?.metadata?.description));
  if (!code) code = cleanCode((await loadMeta(name, metadataId).catch(() => null))?.raw?.code);
  codeMem.set(key, code);
  return code;
}

/**
 * A clean code for every entry: the leading letters and digits of its own code, else the video's
 * (looked up for at most 60 entries, the first ones first), else ''.
 */
export async function resolveCodes(entries: DraftEntry[], signal?: AbortSignal): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const todo: DraftEntry[] = [];
  for (const e of entries) {
    const c = cleanCode(e.original?.code);
    if (c) out.set(e.key, c);
    else todo.push(e);
  }
  await Promise.all(
    todo.slice(0, CODE_LOOKUPS).map((e) =>
      codeSlot(async () => {
        if (signal?.aborted) return;
        out.set(e.key, await videoCode(e.name, e.metadataId).catch(() => ''));
      }),
    ),
  );
  if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  for (const e of todo) if (!out.has(e.key)) out.set(e.key, '');
  return out;
}

// ---------------------------------------------------------------- the resource

export interface PlaylistPublish {
  name: string;
  identifier: string;
  /** QDN title (50 characters at most). */
  title: string;
  /** QDN description (the header). */
  description: string;
  data64: string;
  /** The body as sent (a new picture may have been made smaller to fit). */
  body: Record<string, unknown>;
}

interface ToPrepare {
  name: string;
  identifier: string;
  title: string;
  body: Record<string, unknown>;
  fallback?: Filed;
  /** The picture was chosen just now: it is not the one the playlist has. */
  newPicture?: boolean;
}

/** The PLAYLIST resource for a body as it is. */
const asIs = (o: ToPrepare, body = o.body): PlaylistPublish => ({
  name: o.name,
  identifier: o.identifier,
  title: cut(oneLine(o.title).trim(), QDN_TITLE_MAX),
  description: headerOf(body, o.fallback),
  data64: toBase64(JSON.stringify(body)),
  body,
});

/** Smaller pictures, tried in turn while the body is too big for a public node. */
const COVER_STEPS = [...SHRINK_STEPS.flatMap((s) => (s.cover ? [s.cover] : [])), { maxWidth: 480, maxHeight: 480, quality: 0.5 }, { maxWidth: 320, maxHeight: 320, quality: 0.45 }];

/**
 * The PLAYLIST resource for a body. A node of your own takes it however big it is. A public node
 * takes DOCUMENT_BUDGET in one request: a new picture is made smaller to fit, the one the playlist
 * has never is, and a body still too big is refused.
 */
export async function preparePublish(o: ToPrepare): Promise<PlaylistPublish> {
  let out = asIs(o);
  const tooBig = () => out.data64.length > DOCUMENT_BUDGET;
  if (!tooBig() || (await usesPublicNode()) !== true) return out;
  const { image } = o.body;
  if (o.newPicture && typeof image === 'string' && /^data:image\//i.test(image))
    for (const step of COVER_STEPS) {
      out = asIs(o, { ...o.body, image: await shrinkPicture(image, step) });
      if (!tooBig()) return out;
    }
  throw new Error('This playlist is too big for a public node to take. Choose a smaller picture or list fewer videos, or publish it through your own Qortal node.');
}

/** A new playlist's identifier and comments id. */
export function newPlaylistIds(title: string): { identifier: string; commentsId: string } {
  const keys = newPlaylistKeys(title);
  return { identifier: keys.identifier, commentsId: `${PLAYLIST_PREFIX}_cm_${keys.id}` };
}

// ---------------------------------------------------------------- Save to playlist

/** True when the playlist lists the video. */
export function lists(doc: Record<string, unknown> | null, v: { name: string; metadataId: string }): boolean {
  return Array.isArray(doc?.videos) && (doc.videos as Record<string, unknown>[]).some((e) => e && typeof e === 'object' && sameVideo(e, v));
}

/** The entries of a playlist as published, with clean codes (no lookups for them). */
function keptEntries(doc: Record<string, unknown>): Record<string, unknown>[] {
  return (Array.isArray(doc.videos) ? (doc.videos as unknown[]) : [])
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
    .map((e) => ('code' in e ? { ...e, code: cleanCode(e.code) } : { ...e }));
}

/** A published playlist with another body, under the QDN title it has. */
const republished = (src: PlaylistSource, body: Record<string, unknown>, fields: PlaylistFields): ToPrepare => ({
  name: src.row?.name ?? src.name,
  identifier: src.identifier,
  title: src.row?.title || fields.title || 'Playlist',
  body,
  fallback: fields,
});

/**
 * A playlist with one video added at the end or taken out: everything else as published, entry
 * codes cleaned (no lookups for the entries already there), the new entry with the video's code.
 */
export async function withVideo(src: PlaylistSource, v: { name: string; metadataId: string }, add: boolean): Promise<PlaylistPublish> {
  if (!src.doc || src.removed) throw new Error('This playlist was removed.');
  const doc = src.doc;
  const before = keptEntries(doc);
  const videos = add ? before : before.filter((e) => !sameVideo(e, v));
  const ordered = videos.some((e) => e.order !== undefined);
  if (ordered && !add) videos.forEach((e, i) => (e.order = i));
  if (add && !before.some((e) => sameVideo(e, v))) {
    const entry: Record<string, unknown> = { identifier: v.metadataId, service: 'DOCUMENT', name: v.name, code: await videoCode(v.name, v.metadataId).catch(() => '') };
    // The title on the card may be cut off: the playlist gets the video's own, or none.
    if (takesTitle(before)) Object.assign(entry, fitIn(before, (await videoTitle(v.name, v.metadataId)) ?? ''));
    if (ordered) entry.order = videos.length;
    videos.push(entry);
  }
  return preparePublish(republished(src, { ...doc, videos }, fieldsOf(src)));
}

/** A playlist with other genres (or categories), as the editor writes them: everything else as published. */
export async function withGenres(src: PlaylistSource, v: Filed): Promise<PlaylistPublish> {
  if (!src.doc || src.removed) throw new Error('This playlist was removed.');
  const loaded = fieldsOf(src);
  const fields = { ...loaded, ...v };
  return preparePublish(republished(src, buildBody({ doc: src.doc, loaded, fields, videos: keptEntries(src.doc) }), fields));
}

/** The start two titles share, whatever the case of the letters. */
function sharedStart(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return a.slice(0, i);
}

/** How much of a shared start is cut: back to the last separator, so no word is cut in half. 0 when too little is left. */
function startCut(prefix: string): number {
  const m = /^[\s\S]*[\s\-–—:|·,._/]/.exec(prefix);
  return m && m[0].length >= 3 ? m[0].length : 0;
}

/** Strip the start all titles share ("Show name - "), at a word boundary. Null when there is none. */
export function tidyTitles(titles: string[]): string[] | null {
  const list = titles.map((t) => t.trim());
  if (list.length < 2 || list.some((t) => !t)) return null;
  const cutAt = startCut(list.reduce(sharedStart));
  if (!cutAt) return null;
  const out = list.map((t) => t.slice(cutAt).replace(/^[\s\-–—:|·,._/]+/, '').trim());
  return out.some((t) => !t) ? null : out;
}

/**
 * "Tidy titles" for a list: each entry's new title by its key, or null when the titles do not share
 * a start. Titles the playlist does not have are read from the videos, a few at a time, and the
 * reading stops at the first one that shows there is no shared start. Entries whose title cannot be
 * read are left out (`unread`).
 */
export async function tidiedTitles(entries: DraftEntry[], signal: AbortSignal): Promise<{ titles: Map<string, string> | null; unread: number }> {
  const known = new Map<string, string>();
  let start: string | null = null;
  let none = false;
  const take = (key: string, title: string) => {
    known.set(key, title);
    start = start === null ? title : sharedStart(start, title);
    if (!startCut(start)) none = true;
  };
  const todo: DraftEntry[] = [];
  for (const e of entries) {
    const own = e.rename?.trim() || e.title;
    if (own) take(e.key, own);
    else todo.push(e);
  }
  await Promise.all(
    todo.map((e) =>
      titleSlot(async () => {
        if (none || signal.aborted) return;
        const t = await videoTitle(e.name, e.metadataId);
        if (t) take(e.key, t);
      }),
    ),
  );
  if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
  const keys = [...known.keys()];
  const out = none ? null : tidyTitles([...known.values()]);
  return { titles: out && new Map(keys.map((k, i) => [k, out[i]])), unread: none ? 0 : entries.length - known.size };
}
