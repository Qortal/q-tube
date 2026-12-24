// Deep search: titles, descriptions, channels, comments, cast & crew, playlists, Super Like and
// tip messages. The node only matches one substring of a listing's name, identifier, first 50
// title characters and first 150 description characters, newest first, with no ranking. So this
// sends a few cheap searches in parallel, ranks on the device, matches comment text from the
// device's comment cache, and reads the full listings of the top results only (bounded).
// Loaded lazily from the search page (Deep mode); nothing here runs at app start.
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseCategoryHeader, stripCategoryHeader } from './categories';
import { genreKeywords, genresFor, genresOf, inGenre, MOVIES, readCategories, readGenres, SERIES, type Filed } from './genres';
import { idb, isGo, limiter, type SearchRow } from './core';
import * as ix from './deepIndex';
import { isNoise, joinedName, norm, parseQuery, tokens } from './search';
import { history, loadMeta, playlistHeaderCount, prettyTitle, recentVideos, titleHint, videoIdOf, VIDEO_PREFIX, type RecentVideo } from './service';
import { loadRatingIndex, peekGroupedSeries, titleHash, type CatalogItem, type CreditRole, type RatingSummary } from './subscreen';
import type { TextEntry } from './textLog';
import { deriveCommentsId, LEGACY_COMMENTS_UNTIL, videoThread } from './threads';
import { threadKey } from './tqc1.ts';
import type { VideoCard } from './types';
import { hiddenNamesNow, useHiddenKeys } from './hidden';
import { dropHidden, isHiddenName } from './hiddenNames.ts';

// ---------------------------------------------------------------- the surface (spec B.12)

export type DeepType = 'any' | 'video' | 'movie' | 'series';
/** video: <4 min / 4–20 / >20; movie: <90 / 90–150 / >150; series: ≤6 / 7–16 / ≥17 episodes. */
export type DeepLength = 'any' | 'short' | 'medium' | 'long';
export interface DeepFilters {
  type: DeepType;
  category: number | null;
  genre: number | null;
  yearFrom: number | null;
  yearTo: number | null;
  length: DeepLength;
  channel: string | null;
}
export const DEFAULT_DEEP_FILTERS: DeepFilters = { type: 'any', category: null, genre: null, yearFrom: null, yearTo: null, length: 'any', channel: null };

export type DeepReason =
  | { kind: 'title'; words: string[]; phrase: boolean }
  | { kind: 'channel'; name: string }
  | { kind: 'description'; snippet: string; full: boolean }
  | { kind: 'comment'; snippet: string; by: string; identifier: string }
  | { kind: 'cast'; person: string; role: CreditRole; character?: string }
  | { kind: 'playlist'; title: string; name: string; identifier: string }
  | { kind: 'superlike'; snippet: string; by: string }
  | { kind: 'tip'; snippet: string; by: string }
  | { kind: 'episode'; code: string; series: string }
  | { kind: 'genre-year'; genre?: number; year?: number }
  | { kind: 'slug' };
export interface DeepVideoHit {
  card: VideoCard;
  score: number;
  reasons: DeepReason[];
  allWords: boolean;
  meta: Filed & { duration: number | null; year: number | null; category: number | null; enriched: boolean };
  /** Rating from Subscreen ratings (two or more), when known. */
  rating?: RatingSummary;
}
export interface DeepChannelHit {
  name: string;
  latest: number;
  score: number;
}
export interface DeepPlaylistHit {
  name: string;
  identifier: string;
  title: string;
  created: number;
  score: number;
  category: number | null;
  subcategory?: number | null;
  genres?: readonly number[] | null;
  /** How many videos it holds; with `atLeast`, that many or more (its header lists only the first ten). */
  count?: number | null;
  atLeast?: boolean;
  /** A series put together from single episodes: never published as a playlist, so it has only a title page. */
  grouped?: boolean;
}
export interface DeepPersonHit {
  displayName: string;
  ref: { name: string; identifier: string } | null;
  roles: CreditRole[];
  titles: number;
}
export interface DeepSuggest {
  genre?: { category: 1 | 2; id: number; name: string };
  year?: number;
}
export interface DeepResult {
  query: string;
  words: string[];
  videos: DeepVideoHit[];
  channels: DeepChannelHit[];
  playlists: DeepPlaylistHit[];
  people: DeepPersonHit[];
  phase: 'searching' | 'ranked' | 'enriching' | 'done';
  partial: boolean;
  stats: { requests: number; bodies: number; bytes: number; ms: number };
  /** The query named a genre or a year: the filter to offer. */
  suggest?: DeepSuggest;
}
export interface DeepBudget {
  maxWords: number;
  perWordLimit: number;
  enrichTop: number;
  enrichParallel: number;
  enrichTimeoutMs: number;
  enrichMaxBytes: number;
  enrichMaxMs: number;
  commentBodiesPerSession: number;
}

/** GO or a public node: small; a computer on its own node: larger. */
export function deepBudget(): DeepBudget {
  return ix.lightMode()
    ? { maxWords: 4, perWordLimit: 200, enrichTop: 12, enrichParallel: 4, enrichTimeoutMs: 3000, enrichMaxBytes: 1_000_000, enrichMaxMs: 8000, commentBodiesPerSession: 400 }
    : { maxWords: 4, perWordLimit: 500, enrichTop: 24, enrichParallel: 4, enrichTimeoutMs: 3000, enrichMaxBytes: 3_500_000, enrichMaxMs: 10000, commentBodiesPerSession: 2000 };
}
/** Tests: force the GO budgets (true), the desktop ones (false), or detect again (null). */
export const forceDeepBudget = ix.forceLightMode;
export { textIndex, commentCache, peekComments, commentBodiesRead, traffic } from './deepIndex';

// ---------------------------------------------------------------- filters in the address

const TYPES: DeepType[] = ['any', 'video', 'movie', 'series'];
const LENGTHS: DeepLength[] = ['any', 'short', 'medium', 'long'];
const int = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : null);

/** `type, cat, genre, yf, yt, len, ch` from the address. */
export function parseDeepFilters(q: URLSearchParams): DeepFilters {
  const type = TYPES.find((t) => t === q.get('type')) ?? 'any';
  const yf = int(q.get('yf'));
  const yt = int(q.get('yt'));
  return {
    type,
    category: type === 'any' || type === 'video' ? (readCategories(q.get('cat'))[0] ?? null) : null,
    genre: type === 'movie' || type === 'series' ? (readGenres(q.get('genre'), type === 'movie' ? MOVIES : SERIES)[0] ?? null) : null,
    yearFrom: yf && yf >= 1000 && yf <= 9999 ? yf : null,
    yearTo: yt && yt >= 1000 && yt <= 9999 ? yt : null,
    length: LENGTHS.find((l) => l === q.get('len')) ?? 'any',
    channel: q.get('ch')?.trim() || null,
  };
}

/** The address parameters for `f` (null removes one). */
export function deepFilterQuery(f: DeepFilters): Record<string, string | null> {
  return {
    type: f.type === 'any' ? null : f.type,
    cat: f.category != null ? String(f.category) : null,
    genre: f.genre != null ? String(f.genre) : null,
    yf: f.yearFrom != null ? String(f.yearFrom) : null,
    yt: f.yearTo != null ? String(f.yearTo) : null,
    len: f.length === 'any' ? null : f.length,
    ch: f.channel || null,
  };
}

// ---------------------------------------------------------------- words

/** Words that match the header or identifier of every listing (search.ts NOISE, and `category`). */
const deepNoise = (w: string) => isNoise(w) || 'category'.includes(w);
const GENERIC_GENRE_WORDS = new Set(['other', 'true', 'story', 'show', 'game', 'talk']);
const SCI_FI = [133, 233];
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/s$/, '');

interface Words {
  /** Every word (stop words left out), as matched on the device. */
  all: string[];
  /** Up to maxWords words of 3+ characters sent to the node (longest first). */
  node: string[];
  /** The form sent for a word (accents as typed). */
  send: (w: string) => string;
  /** The whole phrase as sent, when there are 2+ words. */
  phrase: string | null;
  /** All words joined, for "phrase in title". */
  joined: string;
  genres: { category: 1 | 2; id: number; name: string }[];
  years: number[];
}

function words(text: string, b: DeepBudget): Words {
  const pq = parseQuery(text);
  const send = (w: string) => pq.node.get(w) ?? w;
  const all = pq.words;
  const node = [...new Set(all.filter((w) => w.length >= 3 && !deepNoise(w)))].sort((a, b2) => b2.length - a.length).slice(0, b.maxWords);
  const genres: Words['genres'] = [];
  for (const cat of [1, 2] as const)
    for (const g of genresFor(cat === 1 ? 'movie' : 'series')) {
      const gt = tokens(g.name);
      // Every word of its name ("science fiction" too), but not "other" or "true story".
      const named = (list: string[]) => list.every((t) => all.some((w) => stem(w) === stem(t)));
      if ((!gt.every((t) => GENERIC_GENRE_WORDS.has(t)) && named(gt)) || (SCI_FI.includes(g.id) && named(['science', 'fiction']))) genres.push({ category: cat, id: g.id, name: g.name });
    }
  const max = new Date().getFullYear() + 1;
  const years = all.filter((w) => /^\d{4}$/.test(w) && Number(w) >= 1888 && Number(w) <= max).map(Number);
  return { all, node, send, phrase: pq.all.length >= 2 ? pq.all.map(send).join(' ') : null, joined: pq.all.join(' '), genres, years };
}

/** Lowercase, no accents, with each folded character's place in the original (for snippets). */
function fold(text: string): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = norm(ch);
    for (let k = 0; k < f.length; k++) at.push(i);
    s += f;
    i += ch.length;
  }
  return { s, at };
}

/** About `max` characters of `text` around the first word found, with ellipses. */
function snippet(text: string, list: string[], max = 90): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const { s, at } = fold(clean);
  let pos = -1;
  for (const w of list) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
    const m = re.exec(s);
    const p = m ? m.index + m[1].length : w.length >= 4 ? s.indexOf(w) : -1;
    if (p >= 0 && (pos < 0 || p < pos)) pos = p;
  }
  if (pos < 0) return clean.length > max ? `${clean.slice(0, max).replace(/\s+\S*$/, '')}…` : clean;
  const o = at[pos] ?? 0;
  let from = Math.max(0, o - 30);
  if (from > 0) from = clean.indexOf(' ', from) + 1 || from;
  let to = Math.min(clean.length, from + max);
  if (to < clean.length) to = clean.lastIndexOf(' ', to) > o ? clean.lastIndexOf(' ', to) : to;
  return `${from > 0 ? '…' : ''}${clean.slice(from, to).trim()}${to < clean.length ? '…' : ''}`;
}

/** [start, end) ranges of `text` where a query word starts a word (case and accents folded), for bold. */
export function matchRanges(text: string, list: string[]): [number, number][] {
  const { s, at } = fold(text);
  const out: [number, number][] = [];
  for (const w of list) {
    if (!w) continue;
    for (let i = s.indexOf(w); i >= 0; i = s.indexOf(w, i + w.length)) {
      if (i > 0 && /[\p{L}\p{N}]/u.test(s[i - 1])) continue;
      const end = i + w.length;
      out.push([at[i], end < at.length ? at[end] : text.length]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** A field's words for matching: tokens plus the joined text. */
interface Field {
  t: string[];
  j: string;
}
const field = (text: string | null | undefined): Field => {
  const t = tokens(String(text || ''));
  return { t, j: t.join(' ') };
};
const fieldMemo = new Map<string, Field>();
function memoField(text: string): Field {
  let f = fieldMemo.get(text);
  if (!f) {
    f = field(text);
    fieldMemo.set(text, f);
    if (fieldMemo.size > 8000) fieldMemo.delete(fieldMemo.keys().next().value as string);
  }
  return f;
}
/** A word starts a word of the field, or (4+ letters) is inside it. */
const has = (f: Field, w: string) => f.t.some((t) => t.startsWith(w)) || (w.length >= 4 && f.j.includes(w));

// ---------------------------------------------------------------- what is collected while searching

interface Cast {
  person: string;
  role: CreditRole;
  character?: string;
}
interface Cand extends Filed {
  key: string;
  name: string;
  metadataId: string;
  created: number;
  updated?: number;
  size: number;
  qdnTitle: string;
  qdnDesc: string;
  category: number | null;
  /** From a search row (title, date and category are known). */
  row: boolean;
  /** Matched by the node in a word search (a/b). */
  nodeHit: boolean;
  cast: Cast[];
  /** The playlists read that hold it; `count`: how many videos. */
  playlists: { title: string; name: string; identifier: string; category: number | null; count: number }[];
  episodes: { code: string; series: string; text: string }[];
  messages: ix.CachedMessage[];
}

interface State {
  cands: Map<string, Cand>;
  /** Word → rows the node gave for it (limit = common). */
  counts: Map<string, number>;
  channelRows: SearchRow[];
  playlistRows: Map<string, SearchRow>;
  /** How many videos the playlists read hold (key as in playlistRows). */
  sizes: Map<string, number>;
  persons: Map<string, PersonAcc>;
  ratings: Map<string, RatingSummary> | null;
  recent: RecentVideo[];
  hist: { name: string; metadataId: string; title: string }[];
  text: Map<string, TextEntry>;
  textLower: Map<string, TextEntry>;
  messages: ix.CachedMessage[];
  /** Series/collections named in credits and tips (key as in playlistRows): what each source adds to the score, counted once. */
  titles: Map<string, { name: string; identifier: string; from: Map<unknown, number> }>;
  partial: boolean;
  enriched: Set<string>;
  bytes: number;
  bodies: number;
  requests: number;
  /** Channels you hid (lower case): their videos, playlists, comments and messages are left out. */
  hidden: ReadonlySet<string>;
}

interface PersonAcc extends DeepPersonHit {
  seen: Set<string>;
}

const ckey = (name: string, metadataId: string) => `${name.toLowerCase()}/${metadataId}`;

function addRow(st: State, r: SearchRow, nodeHit: boolean): Cand | null {
  if (!r?.name || !r.identifier?.startsWith(VIDEO_PREFIX) || !r.identifier.endsWith('_metadata') || !(r.size > 64)) return null;
  const k = ckey(r.name, r.identifier);
  const cur = st.cands.get(k);
  const h = parseCategoryHeader(r.metadata?.description);
  if (cur) {
    if (!cur.row) Object.assign(cur, { name: r.name, created: r.created, updated: r.updated, size: r.size, qdnTitle: r.metadata?.title?.trim() || cur.qdnTitle, qdnDesc: stripCategoryHeader(r.metadata?.description), ...(h.category != null ? { genres: undefined, ...h } : {}), row: true });
    cur.nodeHit ||= nodeHit;
    return cur;
  }
  const c: Cand = {
    key: k,
    name: r.name,
    metadataId: r.identifier,
    created: r.created,
    updated: r.updated,
    size: r.size,
    qdnTitle: r.metadata?.title?.trim() || '',
    qdnDesc: stripCategoryHeader(r.metadata?.description),
    ...h,
    row: true,
    nodeHit,
    cast: [],
    playlists: [],
    episodes: [],
    messages: [],
  };
  st.cands.set(k, c);
  return c;
}

/** A video known only by its name and id (cast, comments, messages, playlist entries). */
function addRef(st: State, name: string, metadataId: string, o: Filed & { created?: number; title?: string } = {}): Cand {
  const id = metadataId.endsWith('_metadata') ? metadataId : `${metadataId}_metadata`;
  const k = ckey(name, id);
  let c = st.cands.get(k);
  if (!c) {
    c = { key: k, name, metadataId: id, created: o.created ?? 0, size: 0, qdnTitle: o.title || '', qdnDesc: '', category: o.category ?? null, subcategory: o.subcategory ?? null, genres: o.genres, row: false, nodeHit: false, cast: [], playlists: [], episodes: [], messages: [] };
    st.cands.set(k, c);
  } else if (!c.row && !c.created && o.created) c.created = o.created;
  return c;
}

/** Listings this device has read whose title or full description has a query word (no network). */
function textCandidates(st: State, w: Words): void {
  const list = w.all.filter((q) => q.length >= 3);
  if (!list.length) return;
  for (const [k, e] of st.text) {
    const i = k.indexOf('/');
    const id = k.slice(i + 1);
    if (i <= 0 || !id.startsWith(VIDEO_PREFIX)) continue;
    const t = memoField(e.t);
    const d = e.d ? memoField(e.d) : null;
    if (!list.some((q) => has(t, q) || (d !== null && has(d, q)))) continue;
    addRef(st, k.slice(0, i), id, { title: e.t, category: e.cat, subcategory: e.sub, genres: e.genres });
  }
}

function setText(st: State, m: Map<string, TextEntry>): void {
  st.text = m;
  st.textLower = new Map();
  for (const [k, e] of m) {
    const i = k.indexOf('/');
    st.textLower.set(`${k.slice(0, i).toLowerCase()}${k.slice(i)}`, e);
  }
}
const textOf = (st: State, c: Cand): TextEntry | undefined => st.text.get(`${c.name}/${c.metadataId}`) ?? st.textLower.get(c.key);

// ---------------------------------------------------------------- the node calls

const ROW_TTL = 5 * 60_000;
const ROW_KEEP = 15_000;
const rowCache = new Map<string, { at: number; rows: SearchRow[] }>();
let rowsKept = 0;
/** The oldest go first; counted in rows, so the one-row lookups do not push out the word searches. */
function keepRows(url: string, rows: SearchRow[]): void {
  rowsKept += rows.length - (rowCache.get(url)?.rows.length ?? 0);
  rowCache.delete(url);
  rowCache.set(url, { at: Date.now(), rows });
  for (const [k, v] of rowCache) {
    if (k === url || (rowsKept <= ROW_KEEP && rowCache.size <= 200)) break;
    rowCache.delete(k);
    rowsKept -= v.rows.length;
  }
}
/** Rows without tags (all the ranking needs), kept 5 minutes so changing a filter asks again only for what changed. */
function trim(rows: SearchRow[]): SearchRow[] {
  return rows.map((r) => ({ name: r.name, service: r.service, identifier: r.identifier, size: r.size, created: r.created, updated: r.updated, metadata: r.metadata ? { title: r.metadata.title, description: r.metadata.description } : undefined }));
}

interface Ctx {
  signal: AbortSignal;
  st: State;
  slot: ReturnType<typeof limiter>;
  timeout: number;
}

/** The rows of one search; [] when the node could not answer (the result is then partial, and `onFail` is told). */
async function rows(ctx: Ctx, params: ix.SearchParams, onFail?: (e: unknown) => void): Promise<SearchRow[]> {
  const url = ix.searchUrl(params);
  const hit = rowCache.get(url);
  if (hit && Date.now() - hit.at < ROW_TTL) return hit.rows;
  try {
    const ask = () => ix.searchRows(params, ctx.signal, ctx.timeout);
    const got = trim(
      await ctx.slot(() =>
        ask().catch(async (e) => {
          // A busy public node refuses a burst: once more after a pause (as core's search does).
          if (!(e instanceof ix.NodeBusy) || e.slow) throw e;
          await sleep(1500);
          return ask();
        }),
      ),
    );
    keepRows(url, got);
    return got;
  } catch (e) {
    if (ix.isAborted(e) || ctx.signal.aborted) throw new ix.Aborted();
    ctx.st.partial = true;
    onFail?.(e);
    return [];
  }
}

/** One GET of a small body as text, counted; null when the node has none, or could not answer (then the result is partial). */
async function body(ctx: Ctx, path: string, timeoutMs: number): Promise<string | null> {
  try {
    return await ctx.slot(() => ix.nodeText(path, ctx.signal, timeoutMs));
  } catch (e) {
    if (ix.isAborted(e) || ctx.signal.aborted) throw new ix.Aborted();
    ctx.st.partial = true;
    return null;
  } finally {
    ctx.st.bodies++;
  }
}

const enc = encodeURIComponent;

/** What the node can filter on: any of these in a listing's QDN description. `passes` checks the rows. */
function serverFilter(f: DeepFilters): string[] | undefined {
  const page = f.type === 'movie' ? MOVIES : f.type === 'series' ? SERIES : null;
  const id = page ? f.genre || page : f.category;
  return id ? genreKeywords(id) : undefined;
}

/**
 * (a) one search per word and the phrase; (b) the two rarest words ANDed when the rarest is common.
 * Throws when the node answered none of (a): that is a node problem, not "no videos".
 */
async function videoSearches(ctx: Ctx, w: Words, f: DeepFilters, b: DeepBudget): Promise<void> {
  const base = { service: 'DOCUMENT', identifier: VIDEO_PREFIX, includemetadata: true, reverse: true, limit: b.perWordLimit, keywords: serverFilter(f) };
  const list = w.node.length ? w.node : w.all.length ? [w.all.reduce((a, x) => (x.length > a.length ? x : a), '')] : [];
  const asTitle = !w.node.length; // only short or noise words: matched in titles only (as quick search)
  let phraseRows = 0;
  let answered = 0;
  let failure: unknown = null;
  /** null: the node could not answer. */
  const ask = async (params: ix.SearchParams) => {
    let ok = true;
    const got = await rows(ctx, params, (e) => {
      ok = false;
      failure = e;
    });
    if (ok) answered++;
    return ok ? got : null;
  };
  await Promise.all([
    ...list.map(async (word) => {
      const got = await ask(asTitle ? { ...base, title: w.send(word) } : { ...base, query: w.send(word) });
      if (!got) return;
      ctx.st.counts.set(word, got.length);
      for (const r of got) addRow(ctx.st, r, true);
    }),
    ...(w.phrase && w.node.length >= 2
      ? [
          ask({ ...base, query: w.phrase }).then((got) => {
            phraseRows = got?.length ?? 0;
            got?.forEach((r) => addRow(ctx.st, r, true));
          }),
        ]
      : []),
  ]);
  if (!answered) throw failure;
  if (w.node.length < 2) return;
  // A word whose search failed counts as common: how rare it is is not known.
  const count = (x: string) => ctx.st.counts.get(x) ?? b.perWordLimit;
  const [r1, r2] = [...w.node].sort((x, y) => count(x) - count(y) || y.length - x.length);
  if (count(r1) < b.perWordLimit) return; // every row with the rarest word is here already
  // GO and public nodes: a full page of the whole phrase already outranks what (b) would add.
  if (ix.lightMode() && phraseRows >= b.perWordLimit) return;
  await Promise.all([
    rows(ctx, { ...base, query: w.send(r1), title: w.send(r2) }),
    rows(ctx, { ...base, query: w.send(r1), description: w.send(r2) }),
  ]).then((two) => two.flat().forEach((r) => addRow(ctx.st, r, true)));
}

/** (d) channels: one row per channel (`mode=LATEST`, names only). */
async function channelSearch(ctx: Ctx, w: Words): Promise<void> {
  const word = w.node[0];
  if (!word) return;
  ctx.st.channelRows = await rows(ctx, { service: 'DOCUMENT', identifier: VIDEO_PREFIX, name: w.send(word), mode: 'LATEST', reverse: true, limit: 100 });
}

/** (e) playlists, kept also when only their QDN description matches. */
async function playlistSearches(ctx: Ctx, w: Words, f: DeepFilters): Promise<void> {
  const cat = f.type === 'movie' ? 1 : f.type === 'series' ? 2 : null;
  const list = w.node.slice(0, ix.lightMode() ? 1 : 2);
  await Promise.all(
    list.map(async (word) => {
      for (const r of await rows(ctx, { service: 'PLAYLIST', identifier: 'qtube_playlist_', query: w.send(word), includemetadata: true, reverse: true, limit: 100, description: cat ? `**category:${cat};` : undefined }))
        if (r.size > 64) ctx.st.playlistRows.set(plKey(r), r);
    }),
  );
}

// ---------------------------------------------------------------- (f) people and cast

/** A person matches when every query word is in the name, or the query holds the whole name. */
function personMatches(displayName: string, w: Words): string[] | null {
  const nt = tokens(displayName);
  if (!nt.length || !w.all.length) return null;
  const inName = w.all.filter((q) => nt.some((t) => t.startsWith(q)));
  if (inName.length === w.all.length) return inName;
  if (nt.length >= 2 && nt.every((t) => w.all.includes(t))) return nt;
  return null;
}

interface CreditBody {
  titleRef: { service: string; name: string; identifier: string };
  people: { displayName: string; role: CreditRole; character?: string; personRef?: { name: string; identifier: string } }[];
}
const ROLES = new Set<string>(['director', 'actor', 'writer', 'producer', 'composer', 'cinematographer', 'editor']);
const creditMemo = new Map<string, CreditBody | null>();
function parseCredits(text: string | null): CreditBody | null {
  try {
    const v = JSON.parse(text || 'null') as { titleRef?: Record<string, unknown>; people?: unknown };
    const t = v?.titleRef;
    if (!t || typeof t.name !== 'string' || typeof t.identifier !== 'string' || !Array.isArray(v.people)) return null;
    const people: CreditBody['people'] = [];
    for (const p of v.people.slice(0, 200) as Record<string, unknown>[]) {
      if (!p || typeof p.displayName !== 'string' || !ROLES.has(String(p.role))) continue;
      const ref = p.personRef as Record<string, unknown> | undefined;
      people.push({
        displayName: p.displayName.trim().slice(0, 80),
        role: p.role as CreditRole,
        character: typeof p.character === 'string' && p.character.trim() ? p.character.trim().slice(0, 80) : undefined,
        personRef: ref && typeof ref.name === 'string' && typeof ref.identifier === 'string' ? { name: ref.name, identifier: ref.identifier } : undefined,
      });
    }
    return { titleRef: { service: String(t.service || 'DOCUMENT'), name: t.name, identifier: t.identifier }, people };
  } catch {
    return null;
  }
}

function addPerson(st: State, displayName: string, ref: DeepPersonHit['ref'], role?: CreditRole, title?: string): void {
  const k = norm(displayName).replace(/\s+/g, ' ').trim();
  const p: PersonAcc = st.persons.get(k) ?? { displayName, ref: null, roles: [], titles: 0, seen: new Set() };
  if (ref && (!p.ref || p.ref.name === 'subscreen') && ref.name) p.ref = ref;
  if (role && !p.roles.includes(role)) p.roles.push(role);
  if (title && !p.seen.has(title)) {
    p.seen.add(title);
    p.titles++;
  }
  st.persons.set(k, p);
}

const GROUPED_PREFIX = 'subscreen_series_';
const PLAYLIST_PREFIX = 'qtube_playlist_';
const plKey = (r: { name: string; identifier: string }) => `${r.name.toLowerCase()}/${r.identifier}`;

/** A series or collection named by `source` (a credits row or a tip): its score counts once, however often the search ranks. */
function addTitle(st: State, ref: { name: string; identifier: string }, source: unknown, score: number): void {
  if (!ref.identifier.startsWith(PLAYLIST_PREFIX) && !ref.identifier.startsWith(GROUPED_PREFIX)) return;
  const k = plKey(ref);
  const t = st.titles.get(k) ?? { name: ref.name, identifier: ref.identifier, from: new Map() };
  t.from.set(source, score);
  st.titles.set(k, t);
}

/** People rows (display name = QDN title, no bodies) and credits rows → ≤ 20 small bodies → cast on videos. */
async function peopleSearch(ctx: Ctx, w: Words, lookups: Lookups): Promise<void> {
  const word = w.node[0];
  if (!word) return;
  const st = ctx.st;
  const personRows = rows(ctx, { service: 'DOCUMENT', identifier: 'subscreen_person_', title: w.send(word), includemetadata: true, reverse: true, limit: 50 }).then((got) => {
    for (const r of got) {
      const name = r.metadata?.title?.trim();
      if (!name || r.identifier.startsWith('subscreen_person_profile_') || !personMatches(name, w)) continue;
      addPerson(st, name, { name: r.name, identifier: r.identifier });
    }
  });
  // Awaited at the end; a failure while the credits are read must not go unhandled.
  personRows.catch(() => undefined);
  const creditBase = { service: 'DOCUMENT', identifier: 'subscreen_credits_', includemetadata: true, reverse: true, limit: 100 };
  let credits = await rows(ctx, { ...creditBase, query: w.phrase ?? w.send(word) });
  if (!credits.length && w.phrase) credits = await rows(ctx, { ...creditBase, query: w.send(word) });
  // The rows whose description names the most query words first.
  const scored = credits
    .map((r) => {
      const d = field(r.metadata?.description);
      return { r, n: w.all.filter((q) => has(d, q)).length };
    })
    .sort((a, b2) => b2.n - a.n || b2.r.created - a.r.created)
    .slice(0, 20);
  await Promise.all(
    scored.map(async ({ r }) => {
      const k = `${r.name}/${r.identifier}/${r.updated ?? r.created}`;
      let doc = creditMemo.get(k);
      if (doc === undefined) {
        const text = await body(ctx, `/arbitrary/DOCUMENT/${enc(r.name)}/${enc(r.identifier)}`, 5000);
        if (text === null) return; // not read: asked again by the next search
        doc = parseCredits(text);
        creditMemo.set(k, doc);
      }
      if (!doc) return;
      const matched = doc.people.filter((p) => personMatches(p.displayName, w));
      if (!matched.length) return;
      const ref = doc.titleRef;
      const refKey = `${ref.service}/${ref.name}/${ref.identifier}`;
      for (const p of matched) addPerson(st, p.displayName, p.personRef ?? null, p.role, refKey);
      if (/^qtube_vid_/.test(ref.identifier)) {
        const c = addRef(st, ref.name, ref.identifier);
        for (const p of matched) if (!c.cast.some((x) => x.person === p.displayName && x.role === p.role)) c.cast.push({ person: p.displayName, role: p.role, character: p.character });
        if (!c.row) lookups.video(c);
      } else if (ref.service === 'PLAYLIST') {
        addTitle(st, ref, k, 4 * matched.length);
        lookups.playlist(ref);
      }
    }),
  );
  await personRows;
}

// ---------------------------------------------------------------- rows for videos known only by id

interface Lookups {
  video(c: Cand): void;
  /** A published series or collection known only by its ref (credits, tips): its row holds the title. */
  playlist(ref: { name: string; identifier: string }): void;
  wait(): Promise<void>;
}
/** Search rows for videos and playlists known only by name and id (one cheap search each, capped). */
function makeLookups(ctx: Ctx, cap: number): Lookups {
  const asked = new Set<string>();
  const askedLists = new Set<string>();
  const pending: Promise<void>[] = [];
  return {
    video(c) {
      if (c.row || asked.has(c.key) || asked.size >= cap) return;
      asked.add(c.key);
      pending.push(
        rows(ctx, { service: 'DOCUMENT', name: c.name, exactmatchnames: true, identifier: c.metadataId, includemetadata: true, reverse: true, limit: 2 })
          .then((got) => {
            const r = got.find((x) => x.identifier === c.metadataId && x.name.toLowerCase() === c.name.toLowerCase());
            if (r) addRow(ctx.st, r, false);
          })
          // A failed or cancelled lookup only leaves the video without its row (the caller checks the signal).
          .catch(() => undefined),
      );
    },
    playlist(ref) {
      const k = plKey(ref);
      if (!ref.identifier.startsWith(PLAYLIST_PREFIX) || ctx.st.playlistRows.has(k) || askedLists.has(k) || askedLists.size >= cap / 2) return;
      askedLists.add(k);
      pending.push(
        rows(ctx, { service: 'PLAYLIST', name: ref.name, exactmatchnames: true, identifier: ref.identifier, includemetadata: true, reverse: true, limit: 2 })
          .then((got) => {
            const r = got.find((x) => plKey(x) === k);
            if (r && r.size > 64) ctx.st.playlistRows.set(k, r);
          })
          .catch(() => undefined),
      );
    },
    async wait() {
      while (pending.length) await Promise.all(pending.splice(0));
    },
  };
}

// ---------------------------------------------------------------- (j) playlist entries

interface Entry {
  name: string;
  identifier: string;
  code?: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  label?: string;
  playlistTitle?: string;
  duration?: number;
}
interface PlaylistDoc {
  title: string;
  category: number | null;
  entries: Entry[];
}
/** The playlists read in this session (key with its date), so another filter does not read them again. */
const playlistMemo = new Map<string, PlaylistDoc | null>();
function parseEntries(text: string): PlaylistDoc | null {
  try {
    const v = JSON.parse(text) as { title?: unknown; category?: unknown; videos?: unknown };
    if (!v || typeof v !== 'object' || !Array.isArray(v.videos)) return null;
    const s = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 200) : undefined);
    const n = (x: unknown) => (x === '' || x == null || !Number.isFinite(Number(x)) ? undefined : Number(x));
    const entries: Entry[] = [];
    for (const e of v.videos.slice(0, 500) as Record<string, unknown>[]) {
      if (!e || typeof e.name !== 'string' || typeof e.identifier !== 'string' || !e.identifier.startsWith(VIDEO_PREFIX)) continue;
      entries.push({ name: e.name, identifier: e.identifier, code: s(e.code), season: n(e.season), episode: n(e.episode), episodeTitle: s(e.episodeTitle), label: s(e.label), playlistTitle: s(e.playlistTitle), duration: n(e.duration) });
    }
    return { title: String(v.title || ''), category: n(v.category) ?? null, entries };
  } catch {
    return null;
  }
}
const episodeCode = (e: Entry) =>
  e.season != null && e.episode != null ? `S${String(e.season).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}` : e.episode != null ? `E${e.episode}` : e.code && !/^[A-Za-z0-9]{5}$/.test(e.code) ? e.code : '';

/**
 * Reads a few matched series/playlists (title match first, ≤ 250 KB each) and adds their entries.
 * With TV Series and a length, more of them: how many episodes a series has is certain only from
 * the playlist itself (most headers do not tell). Those after the first `max` add no new videos.
 */
async function playlistEntries(ctx: Ctx, w: Words, f: DeepFilters, budget: { bytes: number }, max: number): Promise<void> {
  const st = ctx.st;
  const bySize = f.type === 'series' && f.length !== 'any';
  const picks = [...st.playlistRows.values()]
    .map((r) => {
      const t = field(r.metadata?.title);
      const inTitle = w.all.filter((q) => has(t, q));
      return { r, inTitle };
    })
    // Only when the title matched and some words are left for the entries, or for "in playlist".
    .filter((p) => p.r.size <= 250_000 && !st.hidden.has(p.r.name.toLowerCase()) && (p.inTitle.length > 0 || (bySize && parseCategoryHeader(p.r.metadata?.description).category === 2)))
    .sort((a, b2) => b2.inTitle.length - a.inTitle.length || b2.r.created - a.r.created)
    .slice(0, bySize ? max * 3 : max);
  await Promise.all(
    picks.map(async ({ r }, i) => {
      const k = `${r.name}/${r.identifier}/${r.updated ?? r.created}`;
      let doc = playlistMemo.get(k);
      if (doc === undefined) {
        const est = servedBytes(r.size);
        if (budget.bytes < est) return;
        budget.bytes -= est;
        const text = await body(ctx, `/arbitrary/PLAYLIST/${enc(r.name)}/${enc(r.identifier)}`, 5000);
        if (text === null) return;
        doc = parseEntries(text);
        playlistMemo.set(k, doc);
        if (playlistMemo.size > 40) playlistMemo.delete(playlistMemo.keys().next().value as string);
      }
      if (!doc) return;
      st.sizes.set(plKey(r), doc.entries.length);
      const title = r.metadata?.title?.trim() || doc.title || prettyTitle(r.identifier);
      const cat = parseCategoryHeader(r.metadata?.description).category ?? doc.category;
      for (const e of doc.entries.slice(0, 200)) {
        if (i >= max && !st.cands.has(ckey(e.name, `${e.identifier.replace(/_metadata$/, '')}_metadata`))) continue;
        const c = addRef(st, e.name, e.identifier, { created: r.created, category: cat, title: e.label || e.episodeTitle || e.playlistTitle });
        if (!c.playlists.some((p) => p.identifier === r.identifier)) c.playlists.push({ title, name: r.name, identifier: r.identifier, category: cat, count: doc.entries.length });
        const text = [e.episodeTitle, e.label, episodeCode(e)].filter(Boolean).join(' ');
        if (text && !c.episodes.some((x) => x.series === title)) c.episodes.push({ code: episodeCode(e) || e.code || '', series: title, text });
      }
    }),
  );
}

// ---------------------------------------------------------------- ranking

const DAY = 86_400_000;
const HALF_LIFE = 180 * DAY;
const W = { phrase: 6, title: 5, channel: 4, cast: 4, episode: 3, playlist: 2, qdnDesc: 2, fullDesc: 1.5, comment: 1, message: 1, genreYear: 0.5, slug: 1 } as const;
const MAX_VIDEOS = 200;

interface Ranked {
  c: Cand;
  hit: DeepVideoHit;
}

function slugField(metadataId: string): Field {
  return memoField(metadataId.replace(VIDEO_PREFIX, '').replace(/_metadata$/, '').replace(/_[a-z0-9]{5,12}$/i, ''));
}

function rarity(st: State, w: string, limit: number): number {
  const n = st.counts.get(w);
  if (n == null) return 1;
  if (n >= limit) return 1;
  return 1 + Math.min(2, Math.log10(limit / Math.max(1, n)));
}

/** The `year` field, else a year in the title, else (videos only, not movies or series) the year published. */
function yearOf(c: Cand, e: TextEntry | undefined, yearFromTitle: ((t?: string) => number | undefined) | null): number | null {
  if (e?.year) return e.year;
  const y = yearFromTitle?.(e?.t || c.qdnTitle);
  if (y) return y;
  const cat = e?.cat ?? c.category;
  if (cat === 1 || cat === 2) return null;
  return c.created > 0 ? new Date(c.created).getFullYear() : null;
}

function rankVideo(st: State, c: Cand, w: Words, comments: Map<string, ix.CachedComment[]>, limit: number, yearFromTitle: ((t?: string) => number | undefined) | null, now: number): DeepVideoHit | null {
  const e = textOf(st, c);
  const title = memoField(e?.t || c.qdnTitle || prettyTitle(c.metadataId));
  const qdnTitle = c.qdnTitle ? memoField(c.qdnTitle) : null;
  const channel: Field = { t: tokens(c.name), j: joinedName(c.name) };
  const qdnDesc = memoField(c.qdnDesc);
  const fullDesc = e?.d ? memoField(e.d) : null;
  const slug = slugField(c.metadataId);
  const castF = c.cast.map((x) => ({ x, f: memoField(x.person) }));
  const plF = c.playlists.map((p) => ({ p, f: memoField(p.title) }));
  const epF = c.episodes.map((x) => ({ x, f: memoField(x.text) }));
  const msgF = c.messages.map((m) => ({ m, f: memoField(m.text) }));
  const com = comments.get(c.key) ?? [];
  const comF = com.map((m) => ({ m, f: memoField(m.text) }));
  const duration = e?.dur ?? null;
  // From the row, else from its listing, never half and half.
  const filed: Filed = c.category != null ? c : { category: e?.cat, subcategory: e?.sub, genres: e?.genres };
  const category = filed.category ?? null;
  const year = yearOf(c, e, yearFromTitle);

  let score = 0;
  let found = 0;
  const inTitle: string[] = [];
  let inChannel = false;
  let inQdn = false;
  let inFull = false;
  let inSlugOnly = false;
  const castHit = new Set<Cast>();
  const plHit = new Set<(typeof c.playlists)[number]>();
  const epHit = new Set<(typeof c.episodes)[number]>();
  const msgHit = new Set<ix.CachedMessage>();
  const comHit = new Map<ix.CachedComment, number>();
  for (const q of w.all) {
    let best = 0;
    const tHit = has(title, q) || (qdnTitle ? has(qdnTitle, q) : false);
    if (tHit) {
      best = W.title;
      inTitle.push(q);
    }
    if (has(channel, q)) {
      best = Math.max(best, W.channel);
      inChannel = true;
    }
    for (const { x, f } of castF)
      if (has(f, q)) {
        best = Math.max(best, W.cast);
        castHit.add(x);
      }
    for (const { x, f } of epF)
      if (has(f, q)) {
        best = Math.max(best, W.episode);
        epHit.add(x);
      }
    for (const { p, f } of plF)
      if (has(f, q)) {
        best = Math.max(best, W.playlist);
        plHit.add(p);
      }
    if (has(qdnDesc, q)) {
      best = Math.max(best, W.qdnDesc);
      inQdn = true;
    } else if (fullDesc && has(fullDesc, q)) {
      best = Math.max(best, W.fullDesc);
      inFull = true;
    }
    for (const { m, f } of comF)
      if (has(f, q)) {
        best = Math.max(best, W.comment);
        comHit.set(m, (comHit.get(m) ?? 0) + 1);
      }
    for (const { m, f } of msgF)
      if (has(f, q)) {
        best = Math.max(best, W.message);
        msgHit.add(m);
      }
    if (!best && has(slug, q)) {
      best = W.slug;
      inSlugOnly = true;
    }
    if (best) found++;
    score += best * rarity(st, q, limit);
  }
  const genreHit = w.genres.find((g) => g.category === category && inGenre(filed, g.id));
  const yearHit = year != null && w.years.includes(year) ? year : undefined;
  if (genreHit || yearHit) score += W.genreYear;
  if (!score) return null;
  const phrase = w.all.length >= 2 && (title.j.includes(w.joined) || (qdnTitle?.j.includes(w.joined) ?? false));
  if (phrase) score += W.phrase;
  if (comHit.size > 1) score += 0.5 * (Math.min(3, comHit.size) - 1);
  const allWords = found === w.all.length;
  if (allWords) score *= 2;
  if (c.created > 0) score *= 0.8 + 0.2 * Math.pow(2, -Math.max(0, now - c.created) / HALF_LIFE);
  const rating = st.ratings?.get(titleHash('DOCUMENT', c.name, c.metadataId));
  if (rating && rating.count >= 2) score += (rating.average / 10) * 0.5;

  const reasons: DeepReason[] = [];
  if (inTitle.length) reasons.push({ kind: 'title', words: inTitle, phrase });
  if (inChannel) reasons.push({ kind: 'channel', name: c.name });
  if (inQdn && !inTitle.length) reasons.push({ kind: 'description', snippet: snippet(c.qdnDesc, w.all), full: false });
  else if (inFull && e?.d) reasons.push({ kind: 'description', snippet: snippet(e.d, w.all), full: true });
  for (const x of [...castHit].slice(0, 2)) reasons.push({ kind: 'cast', person: x.person, role: x.role, character: x.character });
  for (const x of [...epHit].slice(0, 1)) reasons.push({ kind: 'episode', code: x.code, series: x.series });
  for (const p of [...plHit].slice(0, 1)) reasons.push({ kind: 'playlist', title: p.title, name: p.name, identifier: p.identifier });
  for (const [m] of [...comHit].sort((a, b) => b[1] - a[1] || b[0].created - a[0].created).slice(0, 2)) reasons.push({ kind: 'comment', snippet: snippet(m.text, w.all, 80), by: m.name, identifier: m.identifier });
  const sl = [...msgHit].find((m) => m.kind === 'superlike');
  if (sl) reasons.push({ kind: 'superlike', snippet: snippet(sl.text, w.all, 80), by: sl.by });
  const tip = [...msgHit].find((m) => m.kind === 'tip');
  if (tip) reasons.push({ kind: 'tip', snippet: snippet(tip.text, w.all, 80), by: tip.by });
  if (genreHit || yearHit) reasons.push({ kind: 'genre-year', genre: genreHit?.id, year: yearHit });
  if (inSlugOnly && reasons.length === 0) reasons.push({ kind: 'slug' });

  const card: VideoCard = c.row
    ? { name: c.name, identifier: videoIdOf(c.metadataId), metadataId: c.metadataId, title: c.qdnTitle || prettyTitle(c.metadataId), created: c.created, updated: c.updated, category, size: c.size }
    : { name: c.name, identifier: videoIdOf(c.metadataId), metadataId: c.metadataId, title: e?.t || c.qdnTitle || titleHint(c.name, c.metadataId) || prettyTitle(c.metadataId), created: c.created, category, size: c.size };
  if (e?.t && e.t.length > card.title.length && e.t.startsWith(card.title.slice(0, 20))) card.title = e.t;
  return { card, score, reasons, allWords, meta: { duration, year, category, subcategory: filed.subcategory, genres: filed.genres, enriched: st.enriched.has(c.key) }, rating: rating && rating.count >= 1 ? rating : undefined };
}

/** TV Series: how many episodes "short", "medium" and "long" stand for. */
const episodesOk = (length: DeepLength, n: number) => (length === 'short' ? n <= 6 : length === 'medium' ? n >= 7 && n <= 16 : length === 'long' ? n >= 17 : true);

function lengthOk(f: DeepFilters, { c, hit }: Ranked): boolean {
  if (f.length === 'any') return true;
  if (f.type === 'series') {
    // Counted in episodes of the series, so an episode's own minutes say nothing. Its series is
    // known only when a playlist that holds it was read; an episode of an unknown one stays.
    const sizes = c.playlists.filter((p) => p.category === 2 && p.count > 0).map((p) => p.count);
    return !sizes.length || sizes.some((n) => episodesOk(f.length, n));
  }
  const d = hit.meta.duration;
  if (d == null) return false;
  const min = d / 60;
  const movie = hit.meta.category === 1 || f.type === 'movie';
  const [a, b] = movie ? [90, 150] : [4, 20];
  return f.length === 'short' ? min < a : f.length === 'medium' ? min >= a && min <= b : min > b;
}

/**
 * The filters on the device. `unsure`: also keep what cannot be told yet (no row or listing read:
 * category, year or length unknown), to pick what enrichment reads.
 */
function passes(f: DeepFilters, x: Ranked, hidden: Set<string>, unsure: boolean): boolean {
  const { hit } = x;
  const { category, year } = hit.meta;
  if (hidden.has(hit.card.name.toLowerCase())) return false;
  if (f.channel && hit.card.name.toLowerCase() !== f.channel.toLowerCase()) return false;
  const catOpen = unsure && category == null;
  if (!catOpen) {
    if (f.type === 'movie' && category !== 1) return false;
    if (f.type === 'series' && category !== 2) return false;
    if (f.type === 'video' && (category === 1 || category === 2)) return false;
    if ((f.type === 'any' || f.type === 'video') && f.category != null && !inGenre(hit.meta, f.category)) return false;
  }
  if ((f.type === 'movie' || f.type === 'series') && f.genre != null && !(unsure && !genresOf(hit.meta).length) && !inGenre(hit.meta, f.genre)) return false;
  const yearOpen = unsure && !hit.meta.enriched && (year == null || category == null);
  if (!yearOpen && f.yearFrom != null && (year == null || year < f.yearFrom)) return false;
  if (!yearOpen && f.yearTo != null && (year == null || year > f.yearTo)) return false;
  if (!lengthOk(f, x) && !(unsure && f.type !== 'series' && hit.meta.duration == null)) return false;
  return true;
}

function commentsByVideo(st: State, w: Words, map: Map<string, string>, legacy: Map<string, Cand[]>): Map<string, ix.CachedComment[]> {
  const out = new Map<string, ix.CachedComment[]>();
  for (const cm of ix.peekComments().values()) {
    if (st.hidden.has(cm.name.toLowerCase())) continue;
    const f = memoField(cm.text);
    if (!w.all.some((q) => q.length >= 3 && has(f, q))) continue;
    if (cm.legacy) {
      // B.11 guard: the old key holds only 3 characters of the video id.
      for (const c of legacy.get(cm.hash) ?? [])
        if (c.created > 0 && c.created < LEGACY_COMMENTS_UNTIL && c.created - 60_000 <= cm.created && cm.created < LEGACY_COMMENTS_UNTIL) out.set(c.key, [...(out.get(c.key) ?? []), cm]);
      continue;
    }
    const k = map.get(cm.hash);
    if (k) out.set(k, [...(out.get(k) ?? []), cm]);
  }
  return out;
}

const HASH_CAP = 2000;
/** Thread hash → candidate key, for comments that match a word: hashes only while some are not placed. */
async function threadMap(ctx: Ctx, w: Words): Promise<{ map: Map<string, string>; legacy: Map<string, Cand[]> }> {
  const st = ctx.st;
  const want = new Set<string>();
  const wantLegacy = new Set<string>();
  for (const cm of ix.peekComments().values()) {
    if (st.hidden.has(cm.name.toLowerCase())) continue;
    const f = memoField(cm.text);
    if (!w.all.some((q) => q.length >= 3 && has(f, q))) continue;
    (cm.legacy ? wantLegacy : want).add(cm.hash);
  }
  const map = new Map<string, string>();
  const legacy = new Map<string, Cand[]>();
  if (wantLegacy.size)
    for (const c of st.cands.values()) {
      const k = c.metadataId.slice(-12);
      if (wantLegacy.has(k)) legacy.set(k, [...(legacy.get(k) ?? []), c]);
    }
  if (!want.size) return { map, legacy };
  // Recent videos come with their listing hash.
  for (const r of st.recent)
    for (const h of [r.thread, r.comment])
      if (want.has(h)) {
        const c = addRef(st, r.name, r.metadataId, { created: r.created });
        map.set(h, c.key);
      }
  const pool: { name: string; metadataId: string; created?: number; title?: string }[] = [
    ...[...st.cands.values()].map((c) => ({ name: c.name, metadataId: c.metadataId })),
    ...st.hist,
    ...st.recent,
  ];
  let hashed = 0;
  const seen = new Set<string>();
  for (const v of pool) {
    if (ctx.signal.aborted) throw new ix.Aborted();
    if (hashed >= HASH_CAP || map.size >= want.size) break;
    const k = ckey(v.name, v.metadataId);
    if (seen.has(k)) continue;
    seen.add(k);
    const cm = deriveCommentsId(v.metadataId, 'video');
    const [a, b2] = await Promise.all([ix.hash20(v.metadataId), cm ? ix.hash20(cm) : Promise.resolve('')]);
    hashed += 2;
    for (const h of [threadKey(videoThread(v).subject), a, b2])
      if (h && want.has(h) && !map.has(h)) {
        const c = addRef(st, v.name, v.metadataId, { created: v.created, title: v.title });
        map.set(h, c.key);
      }
  }
  return { map, legacy };
}

function playlistHits(st: State, w: Words, f: DeepFilters, hidden: Set<string>): DeepPlaylistHit[] {
  const out: DeepPlaylistHit[] = [];
  // `atLeast`: the size is not certain, so a length filter leaves it out.
  const fits = (filed: Filed, count: number | null, atLeast = false) => {
    const { category } = filed;
    if (f.type === 'movie' && category !== 1) return false;
    if (f.type === 'series' && category !== 2) return false;
    if (f.type === 'video' && (category === 1 || category === 2)) return false;
    if ((f.type === 'any' || f.type === 'video') && f.category != null && !inGenre(filed, f.category)) return false;
    return f.type !== 'series' || f.length === 'any' || (count != null && !atLeast && episodesOk(f.length, count));
  };
  const boostOf = (key: string) => [...(st.titles.get(key)?.from.values() ?? [])].reduce((a, n) => a + n, 0);
  const channel = f.channel?.toLowerCase();
  for (const [key, r] of st.playlistRows) {
    if (hidden.has(r.name.toLowerCase()) || (channel && r.name.toLowerCase() !== channel)) continue;
    const desc = r.metadata?.description;
    const title = r.metadata?.title?.trim() || prettyTitle(r.identifier.replace(PLAYLIST_PREFIX, ''));
    const t = field(title);
    const d = field(stripCategoryHeader(desc).replace(/(^|;)c:[A-Za-z0-9]{5}(\*\*|;)/g, ' '));
    const n = field(r.name);
    let score = boostOf(key);
    for (const q of w.all) score += has(t, q) ? 5 : has(n, q) ? 4 : has(d, q) ? 1 : 0;
    const filed = parseCategoryHeader(desc);
    const exact = st.sizes.get(key);
    const count = exact ?? playlistHeaderCount(desc);
    const atLeast = exact == null && count === 10;
    if (score > 0 && fits(filed, count, atLeast)) out.push({ name: r.name, identifier: r.identifier, title, created: r.created, score, ...filed, count, atLeast });
  }
  // Auto-grouped series (credits and tips name them by a made-up ref): shown only when this session
  // knows the group, for its title and its publishers.
  const named = [...st.titles.values()].filter((t) => t.identifier.startsWith(GROUPED_PREFIX));
  const groups = named.length ? new Map<string, CatalogItem>(peekGroupedSeries().map((g) => [g.ref.identifier, g])) : null;
  for (const t of named) {
    const g = groups?.get(t.identifier);
    if (!g?.title) continue;
    const publishers = (g.publishers ?? []).map((p) => p.trim().toLowerCase());
    if ((channel && !publishers.includes(channel)) || (publishers.length > 0 && publishers.every((p) => hidden.has(p)))) continue;
    const tf = field(g.title);
    let score = 0;
    // A tip counts only when it was paid to one of the group's publishers.
    for (const [source, n] of t.from) if (typeof source === 'string' || publishers.includes((source as ix.CachedMessage).to?.trim().toLowerCase() ?? '')) score += n;
    if (score <= 0) continue;
    for (const q of w.all) if (has(tf, q)) score += 5;
    const count = g.episodes?.length ?? null;
    if (fits({ category: SERIES }, count)) out.push({ name: g.ref.name, identifier: g.ref.identifier, title: g.title, created: g.created ?? 0, score, category: 2, count, grouped: true });
  }
  return out.sort((a, b) => b.score - a.score || b.created - a.created).slice(0, 12);
}

function channelHits(st: State, w: Words, hidden: Set<string>): DeepChannelHit[] {
  const qj = w.all.join('');
  const by = new Map<string, DeepChannelHit>();
  for (const r of st.channelRows) {
    const k = r.name.toLowerCase();
    if (hidden.has(k)) continue;
    const nj = joinedName(r.name);
    const n = w.all.filter((q) => nj.includes(q)).length;
    if (!n) continue;
    const score = (nj === qj ? 10 : 0) + n * 2 + (n === w.all.length ? 3 : 0);
    const cur = by.get(k);
    if (!cur) by.set(k, { name: r.name, latest: r.created, score });
    else cur.latest = Math.max(cur.latest, r.created);
  }
  return [...by.values()].sort((a, b) => b.score - a.score || b.latest - a.latest).slice(0, 12);
}

// ---------------------------------------------------------------- the search

const SESSION_TTL = 5 * 60_000;
const SESSION_MAX = 10;
/** `done`: finished, and nothing failed or was still being read. */
/** `hidden`: the channels hidden when it was searched (lower case), all left out of it. */
const session = new Map<string, { at: number; r: DeepResult; done: boolean; hidden: ReadonlySet<string> }>();
const sessionKey = (text: string, f: DeepFilters) => `${parseQuery(text).all.join(' ')}\u0000${JSON.stringify(f)}`;

/** Keeps what a search has so far. One without videos is kept only when every source answered ("no videos" is then true). */
function keep(sk: string, r: DeepResult, done: boolean, hidden: ReadonlySet<string>): void {
  const complete = done && !r.partial;
  if (!complete && !r.videos.length) return;
  session.delete(sk);
  session.set(sk, { at: Date.now(), r, done: complete, hidden });
  if (session.size > SESSION_MAX) session.delete(session.keys().next().value as string);
}

/**
 * The answer kept for this text and these filters (5 minutes; no network): phase `done` when it is
 * the whole answer, `enriching` when the search was left early or a source failed (deepSearch then
 * shows it and searches on). None once a channel hidden then shows again (it was left out of it);
 * one hidden since is left out where it is shown (withoutHiddenHits).
 */
export function keptResult(text: string, f: DeepFilters): DeepResult | null {
  const k = session.get(sessionKey(text, f));
  if (!k || Date.now() - k.at >= SESSION_TTL) return null;
  const now = new Set(hiddenNamesNow().map((h) => h.toLowerCase()));
  if ([...k.hidden].some((h) => !now.has(h))) return null;
  return k.done ? k.r : { ...k.r, phase: 'enriching' };
}

/** Why a video was found, said by a channel you hid (its comment or message) or about its playlist. */
const reasonHidden = (x: DeepReason, keys: ReadonlySet<string>) =>
  ((x.kind === 'comment' || x.kind === 'superlike' || x.kind === 'tip') && isHiddenName(keys, x.by)) || (x.kind === 'playlist' && isHiddenName(keys, x.name));

/**
 * The answer without what channels hidden since it was searched made: their videos, channels and
 * playlists, and the reasons they gave; a video found only for those reasons goes too. The same
 * answer when nothing goes.
 */
export function withoutHiddenHits(r: DeepResult, keys: ReadonlySet<string>): DeepResult {
  if (!keys.size) return r;
  let changed = false;
  const videos = r.videos.flatMap((v) => {
    if (isHiddenName(keys, v.card.name)) return (changed = true), [];
    if (!v.reasons.some((x) => reasonHidden(x, keys))) return [v];
    changed = true;
    const reasons = v.reasons.filter((x) => !reasonHidden(x, keys));
    return reasons.length ? [{ ...v, reasons }] : [];
  });
  const channels = dropHidden(r.channels, keys, (c) => c.name);
  const playlists = dropHidden(r.playlists, keys, (p) => p.name);
  return changed || channels !== r.channels || playlists !== r.playlists ? { ...r, videos, channels, playlists } : r;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What the node sends for a resource of `size` bytes (the JSON is about 1.35 times the stored size). */
const servedBytes = (size: number) => Math.round(size * 1.35);

/** Waits for `list` until `deadline` (ms since epoch); what has not settled by then is used later, if at all. */
async function settleBy(list: Promise<unknown>[], deadline: number, signal: AbortSignal): Promise<boolean> {
  let all = false;
  await Promise.race([
    Promise.allSettled(list).then(() => (all = true)),
    sleep(Math.max(0, deadline - Date.now())),
    new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true })),
  ]);
  if (signal.aborted) throw new ix.Aborted();
  return all;
}

/**
 * One deep search. `onUpdate` gets the result after the first ranking (phase `ranked`), while the
 * top results are read (`enriching`) and at the end (`done`); never after `signal` aborts, which
 * also rejects the promise (`ix.Aborted`). It rejects with the node's error when none of the word
 * searches was answered. The last 10 searches are kept 5 minutes: a finished one is the answer, one
 * that was left early or missed a source is shown at once while the search runs again.
 */
export async function deepSearch(text: string, f: DeepFilters, o: { signal: AbortSignal; onUpdate?: (r: DeepResult) => void; fresh?: boolean }): Promise<DeepResult> {
  // Ends with the caller's signal, or when the search itself gives up (its other requests stop too).
  const own = new AbortController();
  const { signal } = own;
  if (o.signal.aborted) throw new ix.Aborted();
  o.signal.addEventListener('abort', () => own.abort(), { once: true });
  const t0 = Date.now();
  const traffic0 = { ...ix.traffic };
  const sk = sessionKey(text, f);
  const kept = o.fresh ? null : keptResult(text, f);
  if (kept) o.onUpdate?.(kept);
  if (kept?.phase === 'done') return kept;
  if (ix.publicNodeKnown() === null) await Promise.race([ix.askPublicNode(), sleep(1500)]);
  if (signal.aborted) throw new ix.Aborted();
  const b = deepBudget();
  const light = ix.lightMode();
  const w = words(text, b);
  const hidden = new Set(hiddenNamesNow().map((h) => h.toLowerCase()));
  const st: State = { cands: new Map(), counts: new Map(), channelRows: [], playlistRows: new Map(), sizes: new Map(), persons: new Map(), ratings: null, recent: [], hist: [], text: new Map(), textLower: new Map(), messages: [], titles: new Map(), partial: false, enriched: new Set(), bytes: 0, bodies: 0, requests: 0, hidden };
  const ctx: Ctx = { signal, st, slot: limiter(isGo() ? 3 : 6), timeout: light ? 8000 : 10_000 };
  const lookups = makeLookups(ctx, light ? 8 : 16);
  let yearFromTitle: ((t?: string) => number | undefined) | null = null;
  let phase: DeepResult['phase'] = 'searching';
  const emit = (r: DeepResult, done = false) => {
    if (signal.aborted) return;
    keep(sk, r, done, hidden);
    o.onUpdate?.(r);
  };
  if (!w.all.length) {
    const empty: DeepResult = { query: text, words: [], videos: [], channels: [], playlists: [], people: [], phase: 'done', partial: false, stats: { requests: 0, bodies: 0, bytes: 0, ms: 0 } };
    emit(empty, true);
    return empty;
  }

  // Everything starts at once; ranking waits for the word searches, the rest joins when it arrives.
  const commentsReady = ix.commentCache({ signal, budget: b.commentBodiesPerSession }).catch(() => undefined);
  const local = [
    import('./subscreen/utils/releaseYear').then((m) => (yearFromTitle = m.yearFromTitle)).catch(() => undefined),
    ix
      .textIndex()
      .then((m) => setText(st, m))
      .catch(() => undefined),
    history()
      .then((h) => (st.hist = h.slice(0, 500).map((x) => ({ name: x.name, metadataId: x.metadataId, title: x.title }))))
      .catch(() => undefined),
    // GO and public nodes: only the copy on this device (no week-long listing just for this).
    (light ? idb.get<RecentVideo[]>('recent-videos-v1').then((l) => l ?? []) : Promise.race([recentVideos(), sleep(4000).then(() => [] as RecentVideo[])]))
      .then((l) => (st.recent = Array.isArray(l) ? l.slice(0, 3000) : []))
      .catch(() => undefined),
  ];
  const guard = (p: Promise<unknown>) =>
    p.catch((e) => {
      if (!ix.isAborted(e)) st.partial = true;
    });
  const main = videoSearches(ctx, w, f, b);
  const others = [
    guard(channelSearch(ctx, w)),
    guard(playlistSearches(ctx, w, f)),
    guard(peopleSearch(ctx, w, lookups)),
    guard(ix.superlikeMessages(signal, light ? 60 : 200).then((l) => (st.messages = [...st.messages, ...l]))),
    guard(ix.tipMessages(signal).then((l) => (st.messages = [...st.messages, ...l]))),
    loadRatingIndex()
      .then((m) => (st.ratings = m))
      .catch(() => undefined),
  ];

  const applyMessages = () => {
    for (const m of st.messages) {
      if (hidden.has(m.by.toLowerCase())) continue;
      const mf = memoField(m.text);
      if (!w.all.some((q) => q.length >= 3 && has(mf, q))) continue;
      if (m.video) {
        const c = addRef(st, m.video.name, m.video.metadataId);
        if (!c.messages.includes(m)) c.messages.push(m);
      } else if (m.title) {
        addTitle(st, m.title, m, W.message);
        lookups.playlist(m.title);
      }
    }
  };

  const rank = async (): Promise<DeepResult> => {
    textCandidates(st, w);
    applyMessages();
    const { map, legacy } = await threadMap(ctx, w);
    const comments = commentsByVideo(st, w, map, legacy);
    const now = Date.now();
    const all: Ranked[] = [];
    for (const c of st.cands.values()) {
      const hit = rankVideo(st, c, w, comments, b.perWordLimit, yearFromTitle, now);
      if (hit) all.push({ c, hit });
    }
    all.sort((x, y) => y.hit.score - x.hit.score || y.hit.card.created - x.hit.card.created);
    lastRanked = all;
    const videos = all.filter((x) => passes(f, x, hidden, false)).slice(0, MAX_VIDEOS).map((x) => x.hit);
    const people = [...st.persons.values()]
      .map(({ displayName, ref, roles, titles }) => ({ displayName, ref, roles, titles }))
      .sort((x, y) => y.titles - x.titles || x.displayName.localeCompare(y.displayName))
      .slice(0, 12);
    const suggest: DeepSuggest = {};
    const g = w.genres.find((x) => (f.type === 'series' ? x.category === 2 : f.type === 'movie' ? x.category === 1 : true));
    if (g && f.genre !== g.id) suggest.genre = g;
    if (w.years[0] && f.yearFrom !== w.years[0]) suggest.year = w.years[0];
    return {
      query: text,
      words: w.all,
      videos,
      channels: f.channel ? [] : channelHits(st, w, hidden),
      playlists: playlistHits(st, w, f, hidden),
      people,
      phase,
      partial: st.partial,
      // Everything this module sent since the search began (deepIndex counts it), plus the listings read through loadMeta.
      stats: { requests: ix.traffic.requests - traffic0.requests + st.requests, bodies: st.bodies + st.enriched.size, bytes: ix.traffic.bytes - traffic0.bytes + st.bytes, ms: Date.now() - t0 },
      suggest: suggest.genre || suggest.year ? suggest : undefined,
    };
  };
  let lastRanked: Ranked[] = [];

  try {
    await main;
  } catch (e) {
    own.abort();
    throw e;
  }
  if (signal.aborted) throw new ix.Aborted();
  // Other sources get a moment more; the slow ones join the later rankings.
  await settleBy([...others, ...local], Date.now() + (light ? 2500 : 1500), signal);
  await settleBy([lookups.wait()], Date.now() + (light ? 2000 : 1500), signal);
  phase = 'ranked';
  let result = await rank();
  // A kept answer on screen holds at least this much already.
  if (!kept) emit(result);
  // Rows (date, category) for the best results known only by id: one small search each, capped.
  for (const x of lastRanked.slice(0, 60)) if (!x.c.row) lookups.video(x.c);

  // Enrichment: the full listings of the top results this device has no text for (bounded).
  phase = 'enriching';
  const tEnrich = Date.now();
  // The whole search ends by `limit`, so a slow first part leaves less time for this one.
  const limit = t0 + (light ? 14_000 : 20_000);
  const enrichEnd = Math.min(tEnrich + b.enrichMaxMs, Math.max(limit, tEnrich + 2000));
  const bytes = { bytes: b.enrichMaxBytes };
  const top = lastRanked
    .filter((x) => passes(f, x, hidden, true) && !textOf(st, x.c))
    .slice(0, b.enrichTop)
    .map((x) => x.c);
  const enrichSlot = limiter(b.enrichParallel);
  const enrich = top.map((c) =>
    enrichSlot(async () => {
      // Started only when the whole listing fits what is left (the reads run 4 at a time).
      const est = servedBytes(c.size || 110_000);
      if (signal.aborted || bytes.bytes < est || Date.now() > enrichEnd) return;
      bytes.bytes -= est;
      st.requests++;
      st.bytes += est;
      const ok = await Promise.race([
        loadMeta(c.name, c.metadataId).then(
          (rec) => Boolean(rec),
          () => false,
        ),
        sleep(b.enrichTimeoutMs).then(() => null),
      ]);
      if (ok === null) st.partial = true;
      if (ok) st.enriched.add(c.key);
    }),
  );
  const entries = guard(playlistEntries(ctx, w, f, bytes, light ? 2 : 4).then(() => settleBy([lookups.wait()], Date.now() + 2500, signal)));
  const settled = await settleBy([...enrich, entries, ...others, ...local], enrichEnd, signal);
  // What enrichment read is in the text log now.
  setText(st, await ix.textIndex());
  if (signal.aborted) throw new ix.Aborted();

  // The comment cache: waited for until the enrichment deadline; a fill (or another source) still
  // running then goes on in the background and the search ranks once more when it is done.
  let fillDone = await settleBy([commentsReady], enrichEnd, signal);
  phase = fillDone ? 'done' : 'enriching';
  result = await rank();
  if (!fillDone) {
    emit(result);
    fillDone = await settleBy([commentsReady], limit, signal);
    phase = 'done';
    result = await rank();
  }
  // What has not answered yet, and comments still being read, may hold more matches.
  if (!settled || !fillDone || !ix.commentFillOk()) result.partial = true;
  emit(result, true);
  if (!settled || !fillDone)
    void Promise.all([commentsReady, entries, ...others, ...local])
      .then(async () => {
        if (signal.aborted) return;
        const later = await rank();
        // Slow, not failed: once everything is through, only real failures keep the warning.
        if (!ix.commentFillOk()) later.partial = true;
        emit(later, true);
      })
      .catch(() => undefined);
  return result;
}

// ---------------------------------------------------------------- the hook

interface HookState {
  key: string;
  result: DeepResult | null;
  running: boolean;
  error: unknown;
}

/** Deep search for the page: a new text or filter (or leaving) cancels the one before. */
export function useDeepSearch(text: string | null, f: DeepFilters): { result: DeepResult | null; running: boolean; error: unknown; cancel(): void; retry(): void } {
  const [nonce, setNonce] = useState(0);
  const fKey = JSON.stringify(f);
  const key = text ? `${text}\u0000${fKey}\u0000${nonce}` : '';
  const [st, setSt] = useState<HookState>({ key: '', result: null, running: false, error: null });
  const ctrl = useRef<AbortController | null>(null);
  const fresh = useRef(false);
  useEffect(() => {
    if (!text) return;
    const c = new AbortController();
    ctrl.current = c;
    const skipKept = fresh.current;
    fresh.current = false;
    const filters = JSON.parse(fKey) as DeepFilters;
    // "Search again" skips the answer kept for this session.
    deepSearch(text, filters, { signal: c.signal, fresh: skipKept, onUpdate: (r) => !c.signal.aborted && setSt({ key, result: r, running: r.phase !== 'done', error: null }) }).then(
      (r) => !c.signal.aborted && setSt({ key, result: r, running: false, error: null }),
      (e) => !c.signal.aborted && setSt((s) => ({ key, result: s.key === key ? s.result : keptResult(text, filters), running: false, error: e })),
    );
    return () => c.abort();
  }, [key, text, fKey]);
  // Back to a search of this session: its rows are there at the first paint (so is their height, for the scroll spot).
  const kept = useMemo(() => (key && text ? keptResult(text, JSON.parse(fKey) as DeepFilters) : null), [key, text, fKey]);
  const view = st.key === key ? st : { key, result: kept, running: Boolean(text) && kept?.phase !== 'done', error: null };
  // A channel hidden since the answer was found: what it made leaves at once.
  const hide = useHiddenKeys();
  const result = useMemo(() => view.result && withoutHiddenHits(view.result, hide), [view.result, hide]);
  return {
    ...view,
    result,
    cancel: () => {
      ctrl.current?.abort();
      setSt({ key, result: view.result, running: false, error: null });
    },
    retry: () => {
      fresh.current = true;
      setNonce((n) => n + 1);
    },
  };
}
