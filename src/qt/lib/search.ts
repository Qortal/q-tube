// Search: words, the in-memory slice cache, suggestions while typing, paged results, the channel
// and playlist tabs and "did you mean". Every video search sent to the node goes through
// fetchSlice, so suggestions and results share requests. Slices stay in memory only; the only
// things written to this device are the recent searches and the two search switches.
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { stripCategoryHeader } from './categories';
import { search, type SearchRow } from './core';
import {
  filedFromHeader,
  findGenres,
  genreKeywords,
  genreName,
  inEveryGenre,
  MOVIES,
  SERIES,
  VIDEO_GENRES,
  type Filed,
} from './genres';
import { isGone, useGoneStore, useKeep } from './gone';
import { useFeedNames, useHistory, useSavedLists, useSession } from './queries';
import {
  playlists,
  prettyTitle,
  VIDEO_PREFIX,
  videoIdOf,
  type SavedList,
} from './service';
import type { HistoryEntry, PlaylistCard, VideoCard } from './types';
import { hiddenNamesNow, useHiddenNames } from './hidden';

// ---------------------------------------------------------------- constants

/** No node request for an anchor shorter than this. */
export const MIN_NODE_CHARS = 3;
/** Pause before suggestions ask the node: touch screens, then a mouse. */
export const DEBOUNCE_TOUCH = 300;
export const DEBOUNCE_MOUSE = 220;
/** Rows per node search (about 107 KB at most with metadata). */
export const SLICE_LIMIT = 200;
export const SLICE_TTL = 5 * 60_000;
export const SLICE_MAX = 16;
/** A slice that hit the limit still serves suggestions if it gives at least this many videos. */
export const SUGGEST_REUSE_MIN = 8;
/** A results page tries to show at least this many videos. */
export const PAGE_TARGET = 12;
/** Node requests per results page, at most. */
export const MAX_ROUNDS_PER_PAGE = 2;
/** After this many pages (or a page with nothing new) the page shows "Search older videos". */
export const AUTO_PAGES = 5;
/** The spinner shows only after a request has waited this long. */
export const BUSY_DELAY = 300;
/** Suggestion rows per kind, and in all. */
export const ROWS = {
  query: 1,
  recent: 2,
  recentEmpty: 8,
  channel: 2,
  video: 6,
  category: 1,
  max: 10,
} as const;
/** Recent searches kept on this device. */
export const RECENT_KEEP = 20;

// ---------------------------------------------------------------- words

/** Lowercase without accents. */
export const norm = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
/** The words of a text: letters and digits only, so `%`, `_`, `*`, `:` and quotes never reach the node. */
export const tokens = (s: string): string[] =>
  norm(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** A name or text with everything but letters and digits removed. */
export const joinedName = (s: string): string =>
  norm(s).replace(/[^\p{L}\p{N}]+/gu, '');

const STOP = new Set(
  'the and of a an to in for on with vs at by is'.split(' ')
);

export interface ParsedQuery {
  /** The text trimmed, with runs of spaces collapsed; '' when it has no words. */
  text: string;
  /** Every word, in order. */
  all: string[];
  /** The words without stop words (all of them if only stop words were typed), once each. */
  words: string[];
  /** All words joined by single spaces. */
  phrase: string;
  /** The last word is still being typed (no space after it). */
  partial: boolean;
  /** The form sent to the node for a word: lowercase, accents kept as typed. */
  node: Map<string, string>;
}

export function parseQuery(input: string): ParsedQuery {
  const all = tokens(input);
  const node = new Map<string, string>();
  if (!all.length)
    return { text: '', all, words: [], phrase: '', partial: false, node };
  for (const raw of input
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)) {
    const t = tokens(raw);
    if (t.length === 1 && !node.has(t[0])) node.set(t[0], raw);
  }
  const kept = all.filter((w) => !STOP.has(w));
  return {
    text: input.trim().replace(/\s+/g, ' '),
    all,
    words: [...new Set(kept.length ? kept : all)],
    phrase: all.join(' '),
    partial: !/\s$/.test(input),
    node,
  };
}

const sendForm = (q: ParsedQuery, w: string) => q.node.get(w) ?? w;
/** The words as sent to the node, for cache keys: "café" and "cafe" get different answers. */
const nodeWords = (q: ParsedQuery, list: string[] = q.words) =>
  list.map((w) => sendForm(q, w)).join(' ');
const longest = (list: string[]) =>
  list.reduce((a, b) => (b.length > a.length ? b : a), '');

// ---------------------------------------------------------------- noise words and the anchor

// The node matches `query=` as one substring of name, identifier, title and the raw description.
// Every identifier holds `qtube_vid_…_metadata` and every description starts with
// `**category:N;subcategory:M;…code:xxxxx**`, so parts of those words match every video.
const NOISE = ['subcategory', 'code', 'qtube', 'vid', 'metadata'];
export const isNoise = (w: string): boolean => NOISE.some((n) => n.includes(w));

export type SliceField = 'query' | 'title';

export interface Anchor {
  /** The normalized word it came from. */
  word: string;
  /** What is sent. */
  anchor: string;
  field: SliceField;
}

/**
 * The one word sent to the node. Prefers words that are not noise, then the smallest known
 * count, then the longest word (an earlier complete word on a tie). While typing nothing under
 * MIN_NODE_CHARS goes out; a submitted search of only short words sends the longest as `title`.
 */
export function chooseAnchor(
  q: ParsedQuery,
  submitted: boolean,
  cat: number | null = null
): Anchor | null {
  const cands = q.words
    .filter((w) => w.length >= MIN_NODE_CHARS)
    .map((w): Anchor => {
      const anchor = sendForm(q, w);
      return { word: w, anchor, field: isNoise(anchor) ? 'title' : 'query' };
    });
  if (!cands.length) {
    if (!submitted || !q.words.length) return null;
    const w = longest(q.words);
    return { word: w, anchor: sendForm(q, w), field: 'title' };
  }
  const clean = cands.filter((c) => c.field === 'query');
  const pool = clean.length ? clean : cands;
  let best: Anchor | null = null;
  let bestCount = Infinity;
  for (const c of pool) {
    const n = knownCount(c, cat);
    if (n !== null && n < bestCount) {
      best = c;
      bestCount = n;
    }
  }
  if (best) return best;
  const partialWord = !submitted && q.partial ? q.all.at(-1) : undefined;
  return pool.reduce((a, b) =>
    b.word.length > a.word.length ||
    (b.word.length === a.word.length &&
      a.word === partialWord &&
      b.word !== partialWord)
      ? b
      : a
  );
}

// ---------------------------------------------------------------- the slice cache (memory only)

/** A search row without tags: all the device needs. */
export interface TrimmedRow {
  name: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number;
  metadata: { title?: string; description?: string };
}

export interface SliceSpec {
  anchor: string;
  field: SliceField;
  /** With a `query` anchor: a second word the node must find in the title (server-side AND). */
  extraTitle?: string;
  cat?: number | null;
  before?: number | null;
}

export interface Slice {
  rows: TrimmedRow[];
  /** Rows the node sent, before dropping placeholders. */
  count: number;
  /** The node hit the limit: older matches exist. */
  full: boolean;
  oldest: number | null;
  at: number;
}

interface Entry {
  key: string;
  anchor: string;
  field: SliceField;
  extra: string;
  cat: number | null;
  before: number | null;
  at: number;
  p: Promise<Slice>;
  slice: Slice | null;
}

const slices = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
let snapshot: readonly Slice[] = [];
/** When the first slice in the snapshot expires. */
let snapshotUntil = Infinity;
let expiryTimer = 0;
const notify = () => listeners.forEach((l) => l());
const fresh = (e: Entry) => Date.now() - e.at < SLICE_TTL;

/** For useSyncExternalStore: a new slice (or a busy change) re-renders suggestions. */
export function subscribeSlices(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export const slicesVersion = (): number => version;
/** The settled, fresh slices, a new array after each change. */
export function slicesSnapshot(): readonly Slice[] {
  // After a sleep the expiry timer can be late: expired slices still never show.
  if (Date.now() >= snapshotUntil) rebuild();
  return snapshot;
}

function rebuild() {
  version++;
  let until = Infinity;
  snapshot = [...slices.values()].flatMap((e) => {
    if (!e.slice || !fresh(e)) return [];
    until = Math.min(until, e.at + SLICE_TTL);
    return [e.slice];
  });
  snapshotUntil = until;
}

function changed() {
  rebuild();
  // A slice leaves the suggestions when it expires, not only when the next one arrives.
  clearTimeout(expiryTimer);
  if (snapshotUntil !== Infinity)
    expiryTimer = window.setTimeout(
      () => {
        prune();
        changed();
      },
      snapshotUntil - Date.now() + 50
    );
  notify();
}

function trimRow(r: SearchRow): TrimmedRow {
  return {
    name: r.name,
    identifier: r.identifier,
    size: r.size,
    created: r.created,
    updated: r.updated,
    metadata: {
      title: r.metadata?.title,
      description: r.metadata?.description,
    },
  };
}

function prune() {
  for (const [k, e] of slices) if (e.slice && !fresh(e)) slices.delete(k);
  for (const [k, e] of slices) {
    if (slices.size <= SLICE_MAX) break;
    if (e.slice) slices.delete(k);
  }
}

const sliceKey = (
  field: SliceField,
  anchor: string,
  extra: string,
  cat: number | null,
  before: number | null
) => `${field}:${anchor}|x:${extra}|c:${cat ?? ''}|b:${before ?? ''}`;

/** Pull to refresh: the next search asks the node again instead of reading the kept slices. */
export function dropSlices(): void {
  for (const [k, e] of slices) if (e.slice) slices.delete(k);
  changed();
}

/**
 * One node search for videos (limit SLICE_LIMIT, newest first), cached for SLICE_TTL. The
 * parameters always go in the same order so the URL is identical and core's de-duplication
 * catches repeats still in flight.
 */
export function fetchSlice(spec: SliceSpec): Promise<Slice> {
  const field = spec.field;
  const extra = (field === 'query' && spec.extraTitle) || '';
  const cat = spec.cat ?? null;
  const before = spec.before ?? null;
  const key = sliceKey(field, spec.anchor, extra, cat, before);
  const hit = slices.get(key);
  if (hit && (!hit.slice || fresh(hit))) {
    slices.delete(key);
    slices.set(key, hit);
    return hit.p;
  }
  const p: Promise<Slice> = search({
    service: 'DOCUMENT',
    identifier: VIDEO_PREFIX,
    query: field === 'query' ? spec.anchor : undefined,
    title: field === 'title' ? spec.anchor : extra || undefined,
    // Its own code, or any of the older ones that mean it: the rows are checked (searchPage).
    keywords: cat ? genreKeywords(cat) : undefined,
    includemetadata: true,
    reverse: true,
    limit: SLICE_LIMIT,
    before: before ?? undefined,
  }).then((raw) => {
    const slice: Slice = {
      // Tiny resources are deleted placeholders; only metadata documents describe videos.
      rows: raw
        .filter((r) => r.size > 64 && r.identifier.endsWith('_metadata'))
        .map(trimRow),
      count: raw.length,
      full: raw.length >= SLICE_LIMIT,
      oldest: raw.at(-1)?.created ?? null,
      at: Date.now(),
    };
    const e = slices.get(key);
    if (e && e.p === p) {
      e.slice = slice;
      e.at = slice.at;
      changed();
    }
    return slice;
  });
  slices.set(key, {
    key,
    anchor: spec.anchor,
    field,
    extra,
    cat,
    before,
    at: Date.now(),
    p,
    slice: null,
  });
  p.catch(() => {
    if (slices.get(key)?.p === p) slices.delete(key);
  });
  prune();
  return p;
}

/** Settled, fresh slices without `before` or a second word that hold every match for a word of q. */
function covering(
  q: ParsedQuery,
  field: SliceField,
  cat: number | null
): Entry[] {
  const forms = q.words.map((w) => sendForm(q, w));
  const out: Entry[] = [];
  for (const e of slices.values()) {
    if (!e.slice || !fresh(e) || e.before !== null || e.extra) continue;
    if (e.field !== field || (e.cat !== null && e.cat !== cat)) continue;
    if (forms.some((f) => f.includes(e.anchor))) out.push(e);
  }
  // Used: these move to the young end, so new pages of results evict older slices first.
  for (const e of out) {
    slices.delete(e.key);
    slices.set(e.key, e);
  }
  return out;
}

/** The row count of the smallest complete slice that holds every match for this word. */
function knownCount(c: Anchor, cat: number | null): number | null {
  let n: number | null = null;
  for (const e of slices.values()) {
    if (!e.slice || e.slice.full || !fresh(e) || e.before !== null || e.extra)
      continue;
    if (e.field !== c.field || (e.cat !== null && e.cat !== cat)) continue;
    if (c.anchor.includes(e.anchor) && (n === null || e.slice.count < n))
      n = e.slice.count;
  }
  return n;
}

// ---------------------------------------------------------------- matching and ranking

interface RowIx {
  title: string;
  titleT: string[];
  titleJ: string;
  slugT: string[];
  descT: string[];
  descJ: string;
  nameT: string[];
  nameJ: string;
  hay: string;
  filed: Filed;
}

const ixMemo = new WeakMap<object, RowIx>();

function buildIx(
  name: string,
  identifier: string,
  title: string,
  description: string | undefined
): RowIx {
  const titleT = tokens(title);
  const descT = tokens(stripCategoryHeader(description));
  const nameT = tokens(name);
  const titleJ = titleT.join(' ');
  const descJ = descT.join(' ');
  return {
    title,
    titleT,
    titleJ,
    slugT: tokens(
      identifier
        .replace(VIDEO_PREFIX, '')
        .replace(/_metadata$/, '')
        .replace(/_[a-z0-9]{5,12}$/i, '')
    ),
    descT,
    descJ,
    nameT,
    nameJ: joinedName(name),
    hay: `${titleJ} ${descJ} ${nameT.join(' ')}`,
    filed: filedFromHeader(description),
  };
}

function rowIx(r: TrimmedRow): RowIx {
  let ix = ixMemo.get(r);
  if (!ix) {
    ix = buildIx(
      r.name,
      r.identifier,
      r.metadata.title?.trim() || prettyTitle(r.identifier),
      r.metadata.description
    );
    ixMemo.set(r, ix);
  }
  return ix;
}

function libIx(v: { name: string; metadataId: string; title: string }): RowIx {
  let ix = ixMemo.get(v);
  if (!ix) {
    ix = buildIx(v.name, v.metadataId, v.title, undefined);
    ixMemo.set(v, ix);
  }
  return ix;
}

const startsAny = (list: string[], w: string) =>
  list.some((t) => t.startsWith(w));

/** A submitted search: every word starts a title, slug, description or name word, or (4+ letters) is inside them. */
function passes(ix: RowIx, words: string[]): boolean {
  return words.every(
    (w) =>
      startsAny(ix.titleT, w) ||
      startsAny(ix.slugT, w) ||
      startsAny(ix.descT, w) ||
      startsAny(ix.nameT, w) ||
      (w.length >= 4 && ix.hay.includes(w))
  );
}

/** Suggestions are stricter: every word starts a title word. */
const passesSuggest = (ix: RowIx, words: string[]) =>
  words.every((w) => startsAny(ix.titleT, w));

function score(ix: RowIx, q: ParsedQuery): number {
  let s = 0;
  if (q.all.length >= 2 && ix.titleJ.includes(q.phrase)) s += 8;
  const qJoined = q.all.join('');
  let inTitle = 0;
  for (const w of q.words) {
    if (startsAny(ix.titleT, w)) {
      s += 3;
      inTitle++;
    } else if (ix.titleJ.includes(w)) {
      s += 2;
      inTitle++;
    } else if (startsAny(ix.slugT, w)) s += 1.5;
    let inName = false;
    if (ix.nameJ === w || ix.nameJ === qJoined) {
      s += 6;
      inName = true;
    } else if (ix.nameJ.includes(w)) {
      s += 3;
      inName = true;
    }
    if (
      !inName &&
      !ix.titleJ.includes(w) &&
      !startsAny(ix.slugT, w) &&
      ix.descJ.includes(w)
    )
      s += 0.5;
  }
  if (inTitle === q.words.length) s += 5;
  if (q.all[0] && ix.titleT[0]?.startsWith(q.all[0])) s += 2;
  return s;
}

/** Best match first; the newest wins a tie. */
function rank(rows: TrimmedRow[], q: ParsedQuery): TrimmedRow[] {
  if (rows.length < 2) return rows;
  let min = Infinity;
  let max = -Infinity;
  for (const r of rows) {
    min = Math.min(min, r.created);
    max = Math.max(max, r.created);
  }
  const span = max - min || 1;
  return rows
    .map((r) => ({
      r,
      s: score(rowIx(r), q) + (0.5 * (r.created - min)) / span,
    }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.r);
}

const hiddenSet = (hidden: readonly string[]) =>
  new Set(hidden.map((h) => h.toLowerCase()));

// ---------------------------------------------------------------- recent searches and switches

interface SearchPrefs {
  /** Remember searches on this device. */
  keepSearches: boolean;
  /** Ask the node for suggestions while typing. */
  nodeSuggest: boolean;
  /** Newest first, at most RECENT_KEEP. */
  recent: string[];
}

const PREFS_KEY = 'qt-search-v1';
// The list keeps the key Q-Tube already used, so earlier searches carry over.
const RECENT_KEY = 'qt.recentSearches';

function readLs(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function writeLs(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}

const cleanList = (list: unknown): string[] =>
  Array.isArray(list)
    ? list
        .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        .slice(0, RECENT_KEEP)
    : [];

function loadPrefs(): SearchPrefs {
  let saved: Partial<SearchPrefs> = {};
  let recent: string[] = [];
  try {
    saved = JSON.parse(readLs(PREFS_KEY) || '{}') as Partial<SearchPrefs>;
  } catch {
    /* defaults */
  }
  try {
    recent = cleanList(JSON.parse(readLs(RECENT_KEY) || '[]'));
  } catch {
    /* empty */
  }
  return {
    keepSearches: saved.keepSearches !== false,
    nodeSuggest: saved.nodeSuggest !== false,
    recent,
  };
}

/** The search switches and the recent searches (this device only). */
export const useSearchPrefs = create<SearchPrefs>(() => loadPrefs());

function setPrefs(p: Partial<SearchPrefs>) {
  useSearchPrefs.setState(p);
  const s = useSearchPrefs.getState();
  if ('recent' in p) writeLs(RECENT_KEY, JSON.stringify(s.recent));
  if ('keepSearches' in p || 'nodeSuggest' in p)
    writeLs(
      PREFS_KEY,
      JSON.stringify({
        keepSearches: s.keepSearches,
        nodeSuggest: s.nodeSuggest,
      })
    );
}

export const useKeepSearches = (): boolean =>
  useSearchPrefs((s) => s.keepSearches);
export const useNodeSuggest = (): boolean =>
  useSearchPrefs((s) => s.nodeSuggest);
/** Off: nothing new is saved and the list is hidden; stored entries stay until cleared. */
export const setKeepSearches = (on: boolean): void =>
  setPrefs({ keepSearches: on });
/** Off: typing asks the node nothing; it is asked only when you search. */
export function setNodeSuggest(on: boolean): void {
  setPrefs({ nodeSuggest: on });
  if (!on) cancelSuggest();
}

/** The stored list, newest first (whatever the switch says). */
export const recentSearches = (limit: number = ROWS.recentEmpty): string[] =>
  useSearchPrefs.getState().recent.slice(0, limit);

/** The list to show: empty while "Remember my searches" is off. */
export function useRecentSearches(limit: number = ROWS.recentEmpty): string[] {
  const keep = useSearchPrefs((s) => s.keepSearches);
  const recent = useSearchPrefs((s) => s.recent);
  return useMemo(
    () => (keep ? recent.slice(0, limit) : []),
    [keep, recent, limit]
  );
}

export function rememberSearch(text: string): void {
  const s = useSearchPrefs.getState();
  const t = parseQuery(text).text;
  if (!s.keepSearches || !t) return;
  const lower = t.toLowerCase();
  setPrefs({
    recent: [t, ...s.recent.filter((x) => x.toLowerCase() !== lower)].slice(
      0,
      RECENT_KEEP
    ),
  });
}

export function forgetSearch(text: string | 'all'): void {
  const s = useSearchPrefs.getState();
  setPrefs({
    recent: text === 'all' ? [] : s.recent.filter((x) => x !== text),
  });
}

/** Puts a saved list back (Undo after clearing). */
export const setRecentSearches = (list: string[]): void =>
  setPrefs({ recent: cleanList(list) });

// ---------------------------------------------------------------- the suggestion scheduler

const sched = {
  inflight: false,
  pending: null as string | null,
  timer: 0,
  busyTimer: 0,
  busy: false,
};

const isBusy = () => sched.busy;
const isTouch = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(hover: none), (pointer: coarse)').matches;

function armBusy() {
  if (sched.busy || sched.busyTimer) return;
  sched.busyTimer = window.setTimeout(() => {
    sched.busyTimer = 0;
    sched.busy = true;
    notify();
  }, BUSY_DELAY);
}

function stopBusy() {
  clearTimeout(sched.busyTimer);
  sched.busyTimer = 0;
  if (sched.busy) {
    sched.busy = false;
    notify();
  }
}

/** The request the suggestions need for this text, or null when the cache already answers. */
function suggestPlan(text: string): SliceSpec | null {
  if (!useSearchPrefs.getState().nodeSuggest) return null;
  const q = parseQuery(text);
  const a = chooseAnchor(q, false);
  if (!a) return null;
  const hidden = hiddenSet(hiddenNamesNow());
  for (const e of covering(q, a.field, null)) {
    const s = e.slice as Slice;
    if (!s.full) return null;
    let n = 0;
    for (const r of s.rows)
      if (
        !hidden.has(r.name.toLowerCase()) &&
        passesSuggest(rowIx(r), q.words) &&
        ++n >= SUGGEST_REUSE_MIN
      )
        return null;
  }
  const hit = slices.get(sliceKey(a.field, a.anchor, '', null, null));
  if (hit && (!hit.slice || fresh(hit))) return null;
  return { anchor: a.anchor, field: a.field };
}

/** Runs the node plan for a settled text; at most one suggestion request is in flight. */
function runSuggest(text: string) {
  const spec = suggestPlan(text);
  if (!spec) {
    sched.pending = null;
    stopBusy();
    return;
  }
  armBusy();
  if (sched.inflight) {
    sched.pending = text;
    return;
  }
  sched.inflight = true;
  void fetchSlice(spec)
    .catch(() => undefined)
    .finally(() => {
      sched.inflight = false;
      const next = sched.pending;
      sched.pending = null;
      if (next !== null) runSuggest(next);
      else stopBusy();
    });
}

/** Plans node work for `text` after the typing pause (300 ms on touch, 220 ms with a mouse). */
export function scheduleSuggest(text: string): void {
  clearTimeout(sched.timer);
  sched.timer = window.setTimeout(
    () => runSuggest(text),
    isTouch() ? DEBOUNCE_TOUCH : DEBOUNCE_MOUSE
  );
}

/** Drops planned and waiting suggestion work: call on submit, panel close and route change. */
export function cancelSuggest(): void {
  clearTimeout(sched.timer);
  sched.timer = 0;
  sched.pending = null;
  stopBusy();
}

// ---------------------------------------------------------------- the suggestions hook

export type Hits = [number, number][];
export type SuggestRow =
  | { kind: 'query'; key: `q:${string}`; text: string }
  | { kind: 'recent'; key: `r:${string}`; text: string; hits: Hits }
  | {
      kind: 'channel';
      key: `c:${string}`;
      name: string;
      subscribed: boolean;
      hits: Hits;
    }
  | {
      kind: 'video';
      key: `v:${string}`;
      name: string;
      metadataId: string;
      title: string;
      watched: boolean;
      fill: string;
      hits: Hits;
    }
  | {
      kind: 'category';
      key: `k:${number}`;
      id: number;
      label: string;
    };

/** [start, end) ranges of `text` where a typed word starts a word, for bold. */
export function hitRanges(text: string, words: string[]): Hits {
  const out: Hits = [];
  if (!words.length) return out;
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const tok = norm(m[0]);
    let len = 0;
    for (const w of words)
      if (w.length > len && tok.startsWith(w)) len = w.length;
    if (!len) continue;
    const chars = [...m[0]];
    let i = 0;
    let n = 0;
    let end = m.index;
    // Count normalized letters back to the original text; marks stay with their letter.
    while (i < chars.length && (n < len || !norm(chars[i]).length)) {
      n += norm(chars[i]).length;
      end += chars[i].length;
      i++;
    }
    out.push([m.index, end]);
  }
  return out;
}

/** The title for the fill arrow: a long (cut) listing title goes back to its last whole word. */
function fillOf(title: string): string {
  const t = title.trim();
  const cut =
    t.length >= 48 && t.lastIndexOf(' ') > 0
      ? t.slice(0, t.lastIndexOf(' '))
      : t;
  return `${cut.trimEnd()} `;
}

interface RowSources {
  keep: boolean;
  recent: string[];
  hidden: readonly string[];
  history: HistoryEntry[] | undefined;
  lists: SavedList[] | undefined;
  feedNames: string[];
  myNames: string[] | undefined;
  live: readonly Slice[];
}

/** The category of videos those words name: from the start of its name, a later word of it, or another word for it. */
function categoryCalled(phrase: string): number | undefined {
  const all = [
    ...[MOVIES, SERIES].map((id) => ({ id, name: genreName(id) })),
    ...VIDEO_GENRES,
  ];
  return (
    all.find((c) => tokens(c.name).join(' ').startsWith(phrase)) ??
    // "series" is TV Series.
    all.find((c) => tokens(c.name).some((_, n, words) => words.slice(n).join(' ').startsWith(phrase))) ??
    findGenres(VIDEO_GENRES, phrase)[0]
  )?.id;
}

function buildRows(q: ParsedQuery, src: RowSources): SuggestRow[] {
  if (!q.all.length) {
    if (!src.keep) return [];
    return src.recent
      .slice(0, ROWS.recentEmpty)
      .map((t) => ({ kind: 'recent', key: `r:${t}`, text: t, hits: [] }));
  }
  const hide = hiddenSet(src.hidden);
  const out: SuggestRow[] = [{ kind: 'query', key: 'q:', text: q.text }];

  if (src.keep) {
    let n = 0;
    for (const t of src.recent) {
      if (n >= ROWS.recent) break;
      const tt = tokens(t);
      if (tt.join(' ') === q.phrase) continue;
      if (!q.words.every((w) => startsAny(tt, w))) continue;
      out.push({
        kind: 'recent',
        key: `r:${t}`,
        text: t,
        hits: hitRanges(t, q.all),
      });
      n++;
    }
  }

  // Channels: subscriptions and follows, your names, then names met in history, lists and slices.
  const qj = q.all.join('');
  const chans = new Map<string, { name: string; subscribed: boolean }>();
  const addName = (name: string, subscribed: boolean) => {
    const k = name.toLowerCase();
    if (!chans.has(k) && !hide.has(k)) chans.set(k, { name, subscribed });
  };
  src.feedNames.forEach((n) => addName(n, true));
  src.myNames?.forEach((n) => addName(n, false));
  src.history?.forEach((v) => addName(v.name, false));
  src.lists?.forEach((l) => l.videos.forEach((v) => addName(v.name, false)));
  for (const s of src.live) for (const r of s.rows) addName(r.name, false);
  const chanRows: { name: string; subscribed: boolean; rank: number }[] = [];
  for (const c of chans.values()) {
    const nj = joinedName(c.name);
    const rank =
      nj === qj
        ? 0
        : nj.startsWith(qj)
          ? c.subscribed
            ? 1
            : 2
          : qj.length >= 3 && nj.includes(qj)
            ? 3
            : -1;
    if (rank >= 0) chanRows.push({ ...c, rank });
  }
  chanRows
    .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length)
    .slice(0, ROWS.channel)
    .forEach((c) =>
      out.push({
        kind: 'channel',
        key: `c:${c.name.toLowerCase()}`,
        name: c.name,
        subscribed: c.subscribed,
        hits: hitRanges(c.name, q.all),
      })
    );

  // Videos: history and saved lists first, then everything the session slices hold.
  const cat = q.phrase.length >= 3 ? categoryCalled(q.phrase) : undefined;
  const room = Math.min(ROWS.video, ROWS.max - out.length - (cat ? 1 : 0));
  if (room > 0) {
    const watched = new Set(
      (src.history ?? []).map((v) => `${v.name}/${v.metadataId}`)
    );
    const seen = new Set<string>();
    const found: {
      name: string;
      metadataId: string;
      ix: RowIx;
      lib: boolean;
      at: number;
      group: number;
    }[] = [];
    const consider = (
      name: string,
      metadataId: string,
      ix: RowIx,
      lib: boolean,
      at: number
    ) => {
      const k = `${name}/${metadataId}`;
      if (seen.has(k) || hide.has(name.toLowerCase()) || isGone(name, metadataId)) return;
      seen.add(k);
      if (!passesSuggest(ix, q.words)) return;
      const group = ix.titleJ.startsWith(q.phrase)
        ? 0
        : ix.titleJ.includes(q.phrase)
          ? 1
          : 2;
      found.push({ name, metadataId, ix, lib, at, group });
    };
    src.history?.forEach((v) =>
      consider(v.name, v.metadataId, libIx(v), true, v.watchedAt)
    );
    src.lists?.forEach((l) =>
      l.videos.forEach((v) =>
        consider(v.name, v.metadataId, libIx(v), true, v.addedAt ?? 0)
      )
    );
    for (const s of src.live)
      for (const r of s.rows)
        consider(r.name, r.identifier, rowIx(r), false, r.created);
    found
      .sort(
        (a, b) =>
          a.group - b.group || Number(b.lib) - Number(a.lib) || b.at - a.at
      )
      .slice(0, room)
      .forEach((v) =>
        out.push({
          kind: 'video',
          key: `v:${v.name}/${v.metadataId}`,
          name: v.name,
          metadataId: v.metadataId,
          title: v.ix.title,
          watched: watched.has(`${v.name}/${v.metadataId}`),
          fill: fillOf(v.ix.title),
          hits: hitRanges(v.ix.title, q.all),
        })
      );
  }

  if (cat)
    out.push({
      kind: 'category',
      key: `k:${cat}`,
      id: cat,
      label: genreName(cat),
    });
  return out.slice(0, ROWS.max);
}

/**
 * Suggestion rows for the search field, built at once from memory on every keystroke. While
 * `open`, the node is asked (after the typing pause, one request at a time) only when the cache
 * cannot answer; new slices re-render the rows. `busy`: a needed request has waited BUSY_DELAY.
 */
export function useSuggestions(
  text: string,
  open: boolean
): { rows: SuggestRow[]; busy: boolean } {
  const q = useMemo(() => parseQuery(text), [text]);
  const live = useSyncExternalStore(subscribeSlices, slicesSnapshot);
  const busy = useSyncExternalStore(subscribeSlices, isBusy);
  const keep = useSearchPrefs((s) => s.keepSearches);
  const nodeSuggest = useSearchPrefs((s) => s.nodeSuggest);
  const recent = useSearchPrefs((s) => s.recent);
  const hidden = useHiddenNames();
  const history = useHistory().data;
  const lists = useSavedLists().data;
  const feedNames = useFeedNames().names;
  const myNames = useSession()?.names;
  const goneV = useGoneStore((s) => s.v);
  const hasWords = q.all.length > 0;

  useEffect(() => {
    if (!open || !nodeSuggest || !hasWords) {
      cancelSuggest();
      return;
    }
    scheduleSuggest(text);
    return () => clearTimeout(sched.timer);
  }, [open, nodeSuggest, hasWords, text]);

  const rows = useMemo(
    () =>
      buildRows(q, {
        keep,
        recent,
        hidden,
        history,
        lists,
        feedNames,
        myNames,
        live,
      }),
    // goneV: a video found deleted leaves the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, keep, recent, hidden, history, lists, feedNames, myNames, live, goneV]
  );
  return { rows, busy: open && hasWords && busy };
}

// ---------------------------------------------------------------- results paging

export interface ResultsPage {
  /** Ranked best match first within the page. */
  items: VideoCard[];
  nextBefore: number | null;
  /** Nothing on this page. */
  sparse: boolean;
  /** Page 1 only: a channel that matches the search. */
  channel?: { name: string; latest: number };
  /** The channels hidden when it was read (lower case): it reads on past their videos. */
  hidden?: string[];
}

function toCard(r: TrimmedRow): VideoCard {
  const ix = rowIx(r);
  return {
    name: r.name,
    identifier: videoIdOf(r.identifier),
    metadataId: r.identifier,
    title: ix.title,
    created: r.created,
    updated: r.updated,
    category: null,
    ...ix.filed,
    size: r.size,
  };
}

function channelCard(
  rows: TrimmedRow[],
  q: ParsedQuery
): ResultsPage['channel'] {
  const qj = q.all.join('');
  const by = new Map<string, { name: string; n: number; latest: number }>();
  for (const r of rows) {
    const k = r.name.toLowerCase();
    const c = by.get(k) ?? { name: r.name, n: 0, latest: 0 };
    c.n++;
    c.latest = Math.max(c.latest, r.created);
    by.set(k, c);
  }
  const all = [...by.values()];
  const c =
    all.find((x) => joinedName(x.name) === qj) ??
    all
      .filter(
        (x) => x.n >= 3 && q.words.every((w) => joinedName(x.name).includes(w))
      )
      .sort((a, b) => b.n - a.n)[0];
  return c ? { name: c.name, latest: c.latest } : undefined;
}

/**
 * One page of video results. Page 1 uses cached slices when they hold the answer (0 requests),
 * else one request, plus one with a second word ANDed by the node when the first hit the limit
 * and too few rows passed. Later pages continue with `before`, at most 2 requests each.
 */
export async function searchPage({
  q,
  cats,
  before,
}: {
  q: ParsedQuery;
  /** Only videos that are all of these. The node looks for the first, the rest is seen here. */
  cats: readonly number[];
  before: number | null;
}): Promise<ResultsPage> {
  const cat = cats[0] ?? null;
  const a = chooseAnchor(q, true, cat);
  if (!a) return { items: [], nextBefore: null, sparse: true };
  const hide = hiddenSet(hiddenNamesNow());
  const pass = (rows: TrimmedRow[], cut: number | null) =>
    rows.filter((r) => {
      if (hide.has(r.name.toLowerCase())) return false;
      if (cut !== null && r.created >= cut) return false;
      const ix = rowIx(r);
      return (!cats.length || inEveryGenre(ix.filed, cats)) && passes(ix, q.words);
    });
  const done = (
    rows: TrimmedRow[],
    nextBefore: number | null,
    first: boolean
  ): ResultsPage => {
    const ranked = rank(rows, q);
    return {
      items: ranked.map(toCard),
      nextBefore,
      sparse: ranked.length === 0,
      channel: first ? channelCard(ranked, q) : undefined,
      hidden: [...hide],
    };
  };

  // A complete cached slice holds every match: no request, for any page.
  const cover = covering(q, a.field, cat);
  const complete = cover
    .filter((e) => !e.slice?.full)
    .sort((x, y) => (x.slice as Slice).count - (y.slice as Slice).count)[0];
  if (complete)
    return done(
      pass((complete.slice as Slice).rows, before),
      null,
      before === null
    );

  if (before === null) {
    // A slice that hit the limit is still the newest part of the answer.
    for (const e of cover.sort((x, y) => y.anchor.length - x.anchor.length)) {
      const s = e.slice as Slice;
      const got = pass(s.rows, null);
      if (got.length >= PAGE_TARGET) return done(got, s.oldest, true);
    }
    const r1 = await fetchSlice({ anchor: a.anchor, field: a.field, cat });
    let got = pass(r1.rows, null);
    const w2 = longest(
      q.words.filter((w) => w !== a.word && w.length >= MIN_NODE_CHARS)
    );
    // A `title` anchor means every long word is noise, so there is no second word to send.
    if (r1.full && got.length < PAGE_TARGET && w2 && a.field === 'query') {
      const r2 = await fetchSlice({
        anchor: a.anchor,
        field: 'query',
        extraTitle: sendForm(q, w2),
        cat,
      });
      const keys = new Set(got.map((r) => `${r.name}/${r.identifier}`));
      got = got.concat(
        pass(r2.rows, null).filter(
          (r) => !keys.has(`${r.name}/${r.identifier}`)
        )
      );
    }
    return done(got, r1.full ? r1.oldest : null, true);
  }

  let cursor: number | null = before;
  let got: TrimmedRow[] = [];
  for (let round = 0; round < MAX_ROUNDS_PER_PAGE && cursor !== null; round++) {
    const s = await fetchSlice({
      anchor: a.anchor,
      field: a.field,
      cat,
      before: cursor,
    });
    got = pass(s.rows, null);
    cursor = s.full && s.oldest !== null && s.oldest < cursor ? s.oldest : null;
    if (got.length) break;
  }
  return done(got, cursor, false);
}

/**
 * The videos tab: pages of ranked results. Coming back within 10 minutes costs no requests.
 * `items` are de-duplicated across pages with hidden channels removed; `lastSparse` says the
 * last page added nothing new; `pages` is the number of pages loaded.
 */
export function useVideoSearch(q: string, cats: readonly number[]) {
  const pq = useMemo(() => parseQuery(q), [q]);
  const hidden = useHiddenNames();
  const keepVideo = useKeep();
  const qc = useQueryClient();
  const queryKey = useMemo(() => ['vsearch', nodeWords(pq), pq.phrase, cats], [pq, cats]);
  const r = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => searchPage({ q: pq, cats, before: pageParam }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled: pq.all.length > 0,
    staleTime: 10 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: false,
  });
  // A page leaves out the channels hidden when it was read (it reads on past them). Once one of
  // them shows again, the pages are read afresh; one hidden since is only left out of the view
  // below, so the pages already read stay (Back to them costs no requests).
  const stale = useMemo(() => {
    const now = hiddenSet(hidden);
    return Boolean(r.data?.pages.some((p) => p.hidden?.some((h) => !now.has(h))));
  }, [r.data, hidden]);
  useEffect(() => {
    if (stale) void qc.resetQueries({ queryKey, exact: true });
  }, [stale, qc, queryKey]);
  const view = useMemo(() => {
    const hide = hiddenSet(hidden);
    const pages = r.data?.pages ?? [];
    const seen = new Set<string>();
    const items: VideoCard[] = [];
    let added = 0;
    for (const p of pages) {
      added = 0;
      for (const v of p.items) {
        const k = `${v.name}/${v.metadataId}`;
        if (seen.has(k) || hide.has(v.name.toLowerCase()) || !keepVideo(v.name, v.metadataId)) continue;
        seen.add(k);
        items.push(v);
        added++;
      }
    }
    const ch = pages[0]?.channel;
    return {
      items,
      lastSparse: pages.length > 0 && added === 0,
      channel: ch && !hide.has(ch.name.toLowerCase()) ? ch : null,
    };
  }, [r.data, hidden, keepVideo]);
  return { ...r, ...view, pages: r.data?.pages.length ?? 0 };
}

// ---------------------------------------------------------------- channels tab

export interface ChannelResult {
  name: string;
  latest: number;
}

/** Channels with Q-Tube videos whose name holds every word: 1 request (2 in the fallback). */
export async function channelResults(q: ParsedQuery): Promise<ChannelResult[]> {
  if (!q.words.length) return [];
  const base = {
    service: 'DOCUMENT',
    identifier: VIDEO_PREFIX,
    name: sendForm(q, longest(q.words)),
    exactmatchnames: false,
  };
  let rows = await search({
    ...base,
    mode: 'LATEST',
    reverse: true,
    limit: 100,
  });
  // On a node with its cache off, LATEST is applied before the filters and finds nothing.
  if (!rows.length)
    rows = (
      await search({ ...base, reverse: true, limit: SLICE_LIMIT })
    ).filter((r) => r.size > 64 && r.identifier.endsWith('_metadata'));
  const qj = q.all.join('');
  const by = new Map<string, ChannelResult>();
  for (const r of rows) {
    const nj = joinedName(r.name);
    if (!q.words.every((w) => nj.includes(w))) continue;
    const k = r.name.toLowerCase();
    const c = by.get(k);
    if (!c) by.set(k, { name: r.name, latest: r.created });
    else c.latest = Math.max(c.latest, r.created);
  }
  return [...by.values()].sort(
    (a, b) =>
      Number(joinedName(b.name) === qj) - Number(joinedName(a.name) === qj) ||
      b.latest - a.latest
  );
}

export function useChannelResults(q: string, enabled: boolean) {
  const pq = useMemo(() => parseQuery(q), [q]);
  const hidden = useHiddenNames();
  const r = useQuery({
    queryKey: ['chresults', nodeWords(pq), pq.phrase],
    queryFn: () => channelResults(pq),
    enabled: enabled && pq.words.length > 0,
    staleTime: 10 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: false,
  });
  const data = useMemo(() => {
    const hide = hiddenSet(hidden);
    return r.data?.filter((c) => !hide.has(c.name.toLowerCase()));
  }, [r.data, hidden]);
  return { ...r, data };
}

// ---------------------------------------------------------------- playlists tab

const PLAYLIST_NOISE = ['qtube', 'playlist', 'subcategory'];

/**
 * Playlists whose title, channel name or QDN description holds every word (1 request: the
 * description search below is the same URL as the one playlists() sends, so core shares it).
 */
export async function playlistResults(q: ParsedQuery): Promise<PlaylistCard[]> {
  if (!q.words.length) return [];
  const forms = q.words.map((w) => sendForm(q, w));
  const clean = forms.filter((f) => !PLAYLIST_NOISE.some((n) => n.includes(f)));
  const anchor = longest(clean.length ? clean : forms);
  const [list, rows] = await Promise.all([
    playlists({ query: anchor, limit: 60 }),
    search({
      service: 'PLAYLIST',
      identifier: 'qtube_playlist_',
      query: anchor,
      includemetadata: true,
      reverse: true,
      limit: 60,
      offset: 0,
    }).catch(() => [] as SearchRow[]),
  ]);
  const desc = new Map(
    rows.map((r) => [
      `${r.name}/${r.identifier}`,
      // The header and the entry codes (`c:xxxxx;`) are not words of the playlist.
      tokens(
        stripCategoryHeader(r.metadata?.description).replace(
          /(^|[;*])c:[A-Za-z0-9]{5}(?=[;*]|$)/g,
          ' '
        )
      ).join(' '),
    ])
  );
  return list.filter((p) => {
    const hay = `${tokens(p.title).join(' ')} ${tokens(p.name).join(' ')} ${desc.get(`${p.name}/${p.identifier}`) ?? ''}`;
    return q.words.every((w) => hay.includes(w));
  });
}

export function usePlaylistResults(q: string, enabled: boolean) {
  const pq = useMemo(() => parseQuery(q), [q]);
  const hidden = useHiddenNames();
  const r = useQuery({
    queryKey: ['plresults', nodeWords(pq)],
    queryFn: () => playlistResults(pq),
    enabled: enabled && pq.words.length > 0,
    staleTime: 10 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: false,
  });
  const data = useMemo(() => {
    const hide = hiddenSet(hidden);
    return r.data?.filter((p) => !hide.has(p.name.toLowerCase()));
  }, [r.data, hidden]);
  return { ...r, data };
}

// ---------------------------------------------------------------- "did you mean"

/** Optimal string alignment distance, or max + 1 once it is clearly larger. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      low = Math.min(low, v);
    }
    if (low > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

export interface VocabSources {
  history?: HistoryEntry[];
  lists?: SavedList[];
  names: string[];
  recent: string[];
}

/**
 * Word counts from the videos and channel names on the device, hidden channels left out, and
 * with `withRecent` the recent searches too.
 */
function vocabulary(
  src: VocabSources,
  withRecent: boolean
): Map<string, number> {
  const v = new Map<string, number>();
  const hide = hiddenSet(hiddenNamesNow());
  const count = (list: string[]) => {
    for (const t of list) if (t.length >= 3) v.set(t, (v.get(t) ?? 0) + 1);
  };
  const add = (name: string, list: string[]) => {
    if (!hide.has(name.toLowerCase())) count(list);
  };
  for (const s of slicesSnapshot())
    for (const r of s.rows) add(r.name, rowIx(r).titleT);
  src.history?.forEach((h) => add(h.name, libIx(h).titleT));
  src.lists?.forEach((l) =>
    l.videos.forEach((x) => add(x.name, libIx(x).titleT))
  );
  src.names.forEach((n) => add(n, tokens(n)));
  if (withRecent) src.recent.forEach((r) => count(tokens(r)));
  return v;
}

function bestCandidate(w: string, vocab: Map<string, number>): string | null {
  const max = w.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestN = 0;
  let bestD = Infinity;
  for (const [t, n] of vocab) {
    if (t === w || t[0] !== w[0] || Math.abs(t.length - w.length) > 2) continue;
    const d = editDistance(w, t, max);
    if (d > max) continue;
    if (n > bestN || (n === bestN && d < bestD)) {
      best = t;
      bestN = n;
      bestD = d;
    }
  }
  return best;
}

/**
 * A spelling to offer when a search finds nothing. Words of 4+ letters that start no known word
 * are matched (same first letter, edit distance 1, or 2 for 8+ letters) against words from the
 * session's slices, history, saved lists, channel names and recent searches. Only titles and
 * names make a word known: the search box saves the search, typo included, before the page
 * opens. Only when nothing local fits, one request for the first 3 letters of the longest such
 * word.
 */
export async function didYouMean(
  q: ParsedQuery,
  src: VocabSources
): Promise<string | null> {
  const seen = vocabulary(src, false);
  let vocab = vocabulary(src, true);
  const known = (w: string) => {
    for (const t of seen.keys()) if (t.startsWith(w)) return true;
    return false;
  };
  const failing = q.words.filter(
    (w) => w.length >= 4 && /^\p{L}+$/u.test(w) && !known(w)
  );
  if (!failing.length) return null;
  const pick = () =>
    new Map(failing.map((w) => [w, bestCandidate(w, vocab)] as const));
  let fixes = pick();
  const missing = failing.filter((w) => !fixes.get(w));
  if (missing.length) {
    const w = sendForm(q, longest(missing)).slice(0, MIN_NODE_CHARS);
    try {
      await fetchSlice({ anchor: w, field: isNoise(w) ? 'title' : 'query' });
      vocab = vocabulary(src, true);
      fixes = pick();
    } catch {
      /* keep what was found on the device */
    }
  }
  if (![...fixes.values()].some(Boolean)) return null;
  return q.all.map((w) => fixes.get(w) || w).join(' ');
}

/** "Did you mean …?" for a search that found nothing; memoized per query in memory. */
export function useDidYouMean(q: string, enabled: boolean): string | null {
  const pq = useMemo(() => parseQuery(q), [q]);
  const history = useHistory().data;
  const lists = useSavedLists().data;
  const names = useFeedNames().names;
  const recent = useSearchPrefs((s) => s.recent);
  const r = useQuery({
    queryKey: ['didyoumean', nodeWords(pq, pq.all)],
    queryFn: () => didYouMean(pq, { history, lists, names, recent }),
    enabled: enabled && pq.words.length > 0,
    staleTime: Infinity,
    gcTime: 15 * 60_000,
  });
  return enabled ? (r.data ?? null) : null;
}
