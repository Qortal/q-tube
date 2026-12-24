// Deep search's local indexes, loaded only with deep search (never at app start):
// - the words of every listing this device has read (textLog.ts records them from app start);
// - a cache of Q-Tube comment texts. Comments are published with no title or description, so the
//   node cannot search them: their words are matched only from the bodies cached here;
// - Super Like messages this device already read, and Subscreen tip messages.
// Every node request here is a GET with `service=` and `mode=ALL`, and can be cancelled.
import { answerSearch, enc, idb, isGo, observeRows, qr, qtubeHash, type SearchRow } from './core';
import { isGone } from './gone';
import { nodeFetch } from './nodeFetch.ts';
import { titleHash } from './subscreen';
import { textRing, TEXT_MAX, TEXT_SHARDS, type TextEntry } from './textLog';
import { COMMENT_BASE, LEGACY_COMMENT_BASE, LEGACY_COMMENTS_UNTIL } from './threads';
import { isDeletedRow, parseBody, parseCommentIdentifier, rowText as listedText, TQC1_PREFIX, TQC1_SERVICE } from './tqc1.ts';

// ---------------------------------------------------------------- node access (cancellable)

/** Bytes and requests of this page session, for the result's stats and the budget checks. */
export const traffic = { requests: 0, bytes: 0 };

function linked(signal: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; done: () => void; timedOut: () => boolean } {
  const ctrl = new AbortController();
  let late = false;
  const t = setTimeout(() => {
    late = true;
    ctrl.abort();
  }, timeoutMs);
  const stop = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', stop, { once: true });
  return {
    signal: ctrl.signal,
    done: () => {
      clearTimeout(t);
      signal?.removeEventListener('abort', stop);
    },
    timedOut: () => late,
  };
}

export class Aborted extends Error {
  constructor() {
    super('Cancelled');
  }
}
export const isAborted = (e: unknown) => e instanceof Aborted || (e instanceof DOMException && e.name === 'AbortError');

/** The node refused, failed or was too slow: that says nothing about what was asked for, so it is asked again later. */
export class NodeBusy extends Error {
  /** It timed out (one slow resource), instead of refusing or not being there at all. */
  slow: boolean;
  constructor(message: string, slow: boolean, cause?: unknown) {
    super(message, { cause });
    this.slow = slow;
  }
}
const busyStatus = (status: number) => status >= 500 || status === 408 || status === 425 || status === 429;

/**
 * A GET as text. null: the node answered that it has no such thing (404 and other 4xx). Throws
 * Aborted on cancel and NodeBusy when it gave no real answer (5xx, rate limit, timeout, no network).
 */
export async function nodeText(path: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<string | null> {
  if (signal?.aborted) throw new Aborted();
  const l = linked(signal, timeoutMs);
  traffic.requests++;
  try {
    const res = await nodeFetch(path, { signal: l.signal });
    const text = await res.text();
    traffic.bytes += text.length;
    if (busyStatus(res.status)) throw new NodeBusy(`The node answered ${res.status}.`, false);
    return res.ok ? text : null;
  } catch (e) {
    if (signal?.aborted) throw new Aborted();
    if (e instanceof NodeBusy) throw e;
    if (l.timedOut()) throw new NodeBusy('The node did not answer in time.', true, e);
    throw new NodeBusy('The node could not be reached.', false, e);
  } finally {
    l.done();
  }
}

export type SearchParams = Record<string, string | number | boolean | string[] | undefined | null>;

/** The search URL: `mode=ALL` and `excludeblocked=true` unless the params say otherwise. */
export function searchUrl(params: SearchParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ mode: 'ALL', excludeblocked: true, ...params }))
    if (Array.isArray(v)) v.forEach((one) => q.append(k, one));
    else if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  return `/arbitrary/resources/search?${q.toString()}`;
}

export function searchRows(params: SearchParams, signal: AbortSignal | undefined, timeoutMs = 15_000): Promise<SearchRow[]> {
  return answerSearch(searchUrl(params), async (url) => {
    const text = await nodeText(url, signal, timeoutMs);
    if (text == null) throw new Error('The node could not search.');
    const rows = JSON.parse(text) as unknown;
    if (!Array.isArray(rows)) return [];
    observeRows(rows as SearchRow[]);
    return rows as SearchRow[];
  });
}

const idle = () =>
  new Promise<void>((r) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => r(), { timeout: 400 });
    else setTimeout(r, 50);
  });

// ---------------------------------------------------------------- GO or a public node: the small budgets

let publicNode: boolean | null = null;
let publicAsk: Promise<boolean | null> | null = null;
/** Whether Hub or GO reads through a public node (asked once per page; null until known or when it cannot tell). */
export function publicNodeKnown(): boolean | null {
  return publicNode;
}
export function askPublicNode(): Promise<boolean | null> {
  publicAsk ??= Promise.race([
    qr<unknown>({ action: 'IS_USING_PUBLIC_NODE' }).then(
      (r) => (typeof r === 'boolean' ? r : null),
      () => null,
    ),
    new Promise<null>((r) => setTimeout(() => r(null), 3000)),
  ]).then((v) => (publicNode = v));
  return publicAsk;
}
/** Small budgets: GO, or a public node (rate limits unknown, every byte goes over the network). */
let forcedLight: boolean | null = null;
export const lightMode = () => forcedLight ?? (isGo() || publicNode === true);
/** Tests: force the GO budgets (true), the desktop ones (false) or back to detection (null). */
export function forceLightMode(v: boolean | null): void {
  forcedLight = v;
}

// ---------------------------------------------------------------- the text index

let shardLoad: Promise<Map<string, TextEntry>> | null = null;
function loadShards(): Promise<Map<string, TextEntry>> {
  shardLoad ??= (async () => {
    const out = new Map<string, TextEntry>();
    const shards = await Promise.all(Array.from({ length: TEXT_SHARDS }, (_, i) => idb.get<Record<string, TextEntry>>(`ds:t:${i}`)));
    for (const s of shards) {
      if (!s || typeof s !== 'object') continue;
      for (const [k, e] of Object.entries(s)) {
        if (!e || typeof e.t !== 'string') continue;
        const cur = out.get(k);
        if (!cur || cur.u < e.u) out.set(k, e);
      }
    }
    return out;
  })();
  return shardLoad;
}

/**
 * The words of the listings this device has read: the 50 shards on disk (read once per page) plus
 * what is in memory now. Key `${name}/${metadataId}`; at most TEXT_MAX entries (the oldest dropped).
 */
export async function textIndex(): Promise<Map<string, TextEntry>> {
  const all = new Map(await loadShards());
  for (const [k, e] of textRing()) {
    const cur = all.get(k);
    if (!cur || cur.u <= e.u) all.set(k, e);
  }
  // Listings found deleted by their publishers are not found by their old words.
  for (const k of all.keys()) {
    const i = k.indexOf('/qtube_vid_');
    if (i > 0 && isGone(k.slice(0, i), k.slice(i + 1))) all.delete(k);
  }
  if (all.size <= TEXT_MAX) return all;
  return new Map([...all].sort((a, b) => b[1].u - a[1].u).slice(0, TEXT_MAX));
}

// ---------------------------------------------------------------- hashes (memoized)

const hashMemo = new Map<string, Promise<string>>();
/** qtubeHash(text, 20), kept for the page (deep search hashes candidate ids on every search). */
export function hash20(text: string): Promise<string> {
  let p = hashMemo.get(text);
  if (!p) {
    p = qtubeHash(text, 20);
    hashMemo.set(text, p);
    if (hashMemo.size > 12_000) hashMemo.delete(hashMemo.keys().next().value as string);
  }
  return p;
}

// ---------------------------------------------------------------- the comment cache

export interface CachedComment {
  /** The thread key (tqc1.ts); of an older comment the 20 hash characters after the base, or the 12 id characters (`legacy`). */
  hash: string;
  kind: 'base' | 'reply';
  text: string;
  name: string;
  created: number;
  identifier: string;
  /** Under the old `qcomment_v1_qtube_` key (B.11: matched only for videos created before LEGACY_COMMENTS_UNTIL). */
  legacy?: boolean;
}

interface Listed {
  n: string;
  i: string;
  c: number;
  /** updated ?? created: a body is read again when this changes. */
  u: number;
  /** Reads that gave no text (missing, or too slow), and when to ask again: each time later. */
  x?: number;
  w?: number;
}
interface Stored extends CachedComment {
  u: number;
}
interface CommentStore {
  v: 1;
  bodies: Record<string, Stored>;
  /** Listed rows whose body is not read yet. */
  todo: Listed[];
  /** Newest `created` listed (GO: the next listing asks only for newer rows). */
  newest: number;
  /** The same for the shared comments. */
  newestShared?: number;
  listedAt: number;
  legacyDone: boolean;
}

const STORE_KEY = 'ds:comments-v1';
/** A full listing (desktop) is asked again after this long. */
const LIST_TTL = 2 * 60_000;
/** GO and public nodes: the first listing is capped, newest first. */
const LIGHT_FIRST = 500;
const LIGHT_LEGACY = 300;
const BODY_PARALLEL = 8;
const BODY_TIMEOUT = 6000;
/** A body the node does not have now (404), or was slow with twice: asked again after this, doubled each time, at most a day. */
const RETRY_FIRST = 2 * 60_000;
const RETRY_MAX = 24 * 3600_000;
const TEXT_KEEP = 400;

/** What a comment identifier says: its thread key and kind, or null when it is not a comment. */
export function parseCommentId(identifier: string): Pick<CachedComment, 'hash' | 'kind' | 'legacy'> | null {
  const shared = parseCommentIdentifier(identifier);
  if (shared) return { hash: shared.S, kind: shared.P === '0' ? 'base' : 'reply' };
  if (identifier.startsWith(COMMENT_BASE)) {
    const m = /^(.{20})_(base|reply)_/.exec(identifier.slice(COMMENT_BASE.length));
    return m ? { hash: m[1], kind: m[2] as 'base' | 'reply' } : null;
  }
  if (identifier.startsWith(LEGACY_COMMENT_BASE)) {
    const m = /^(.{12})_(base|reply)_/.exec(identifier.slice(LEGACY_COMMENT_BASE.length));
    return m ? { hash: m[1], kind: m[2] as 'base' | 'reply', legacy: true } : null;
  }
  return null;
}

let store: CommentStore | null = null;
let storeLoad: Promise<CommentStore> | null = null;
const live = new Map<string, CachedComment>();
/** Comment bodies asked for in this page session (the session budget counts these). */
let bodiesRead = 0;
export const commentBodiesRead = () => bodiesRead;

function loadStore(): Promise<CommentStore> {
  storeLoad ??= idb.get<CommentStore>(STORE_KEY).then((s) => {
    store = s && s.v === 1 && s.bodies && Array.isArray(s.todo) ? s : { v: 1, bodies: {}, todo: [], newest: 0, listedAt: 0, legacyDone: false };
    for (const [k, b] of Object.entries(store.bodies)) if (b.text) live.set(k, b);
    return store;
  });
  return storeLoad;
}

let saveTimer = 0;
function saveSoon(now = false): void {
  clearTimeout(saveTimer);
  const run = () => store && void idb.set(STORE_KEY, store);
  if (now) run();
  else saveTimer = window.setTimeout(run, 2500);
}

/** The comments whose text is cached now (key `name/identifier`). Synchronous: no network. */
export function peekComments(): ReadonlyMap<string, CachedComment> {
  return live;
}

const bodyKey = (t: Listed) => `${t.n}/${t.i}`;

function addListed(s: CommentStore, rows: SearchRow[], legacy: boolean): void {
  const todo = new Map(s.todo.map((t) => [bodyKey(t), t]));
  for (const r of rows) {
    if (!r?.name || !r.identifier || !parseCommentId(r.identifier)) continue;
    if (legacy && !(r.created < LEGACY_COMMENTS_UNTIL)) continue;
    const key = `${r.name}/${r.identifier}`;
    const u = r.updated ?? r.created;
    if (!legacy) s.newest = Math.max(s.newest, r.created);
    if (s.bodies[key]?.u === u || todo.get(key)?.u === u) continue;
    todo.set(key, { n: r.name, i: r.identifier, c: r.created, u });
  }
  s.todo = [...todo.values()];
}

/** The shared comments: the listing has the text of most, the others are read. */
function addShared(s: CommentStore, rows: SearchRow[]): void {
  const read: SearchRow[] = [];
  for (const r of rows) {
    const id = parseCommentId(r.identifier);
    if (!id) continue;
    s.newestShared = Math.max(s.newestShared ?? 0, r.created);
    const { text, more } = isDeletedRow(r) ? { text: '', more: false } : listedText(r);
    if (more) read.push(r);
    else keepBody({ n: r.name, i: r.identifier, c: r.created, u: r.updated ?? r.created }, text ?? '');
  }
  const newest = s.newest;
  addListed(s, read, false);
  s.newest = newest;
}

async function refreshListing(s: CommentStore, signal: AbortSignal): Promise<boolean> {
  const light = lightMode();
  let ok = true;
  const base = { service: 'BLOG_COMMENT', identifier: COMMENT_BASE, prefix: true };
  const shared = { service: TQC1_SERVICE, identifier: TQC1_PREFIX, prefix: true, includemetadata: true };
  try {
    if (light || Date.now() - s.listedAt > LIST_TTL) addShared(s, await searchRows(light ? { ...shared, limit: LIGHT_FIRST, reverse: true, after: s.newestShared } : { ...shared, limit: 0 }, signal, 20_000));
    if (!light) {
      if (Date.now() - s.listedAt > LIST_TTL) {
        addListed(s, await searchRows({ ...base, limit: 0 }, signal, 20_000), false);
        s.listedAt = Date.now();
      }
    } else {
      const rows = await searchRows({ ...base, limit: LIGHT_FIRST, reverse: true, after: s.newest || undefined }, signal, 20_000);
      addListed(s, rows, false);
      s.listedAt = Date.now();
    }
  } catch (e) {
    if (isAborted(e)) throw e;
    ok = false;
  }
  if (!s.legacyDone) {
    try {
      // The old key is frozen (its last row is from 2025-06-17): listed once per device.
      const legacy = { service: 'BLOG_COMMENT', identifier: LEGACY_COMMENT_BASE, prefix: true, before: LEGACY_COMMENTS_UNTIL };
      addListed(s, await searchRows(light ? { ...legacy, limit: LIGHT_LEGACY, reverse: true } : { ...legacy, limit: 0 }, signal, 20_000), true);
      s.legacyDone = true;
    } catch (e) {
      if (isAborted(e)) throw e;
      ok = false;
    }
  }
  saveSoon();
  return ok;
}

/**
 * Reads one body. Only a real answer is kept (an empty one too: the comment was deleted). Anything
 * else leaves the row in `todo`: `missing` (the node does not have the text now), `slow`, or
 * `refused` (the node is overloaded, limits the rate or is gone).
 */
async function readBody(t: Listed, signal: AbortSignal): Promise<'read' | 'missing' | 'slow' | 'refused'> {
  if (signal.aborted) throw new Aborted();
  const shared = t.i.startsWith(TQC1_PREFIX);
  let text: string | null;
  bodiesRead++;
  try {
    text = await nodeText(`/arbitrary/${shared ? TQC1_SERVICE : 'BLOG_COMMENT'}/${enc(t.n)}/${enc(t.i)}`, signal, BODY_TIMEOUT);
  } catch (e) {
    if (!(e instanceof NodeBusy)) throw e;
    if (!e.slow) return 'refused';
    putOff(t, true);
    return 'slow';
  }
  if (text === null) {
    putOff(t, false);
    return 'missing';
  }
  text = (shared ? (parseBody(text)?.text ?? '') : text).trim();
  // A deleted comment is published over with "D".
  if (text === 'D') text = '';
  keepBody(t, text);
  return 'read';
}

function keepBody(t: Listed, text: string): void {
  const s = store as CommentStore;
  const meta = parseCommentId(t.i);
  const key = bodyKey(t);
  const body: Stored = { hash: meta?.hash ?? '', kind: meta?.kind ?? 'base', text: text.slice(0, TEXT_KEEP), name: t.n, created: t.c, identifier: t.i, u: t.u };
  if (meta?.legacy) body.legacy = true;
  s.bodies[key] = body;
  if (body.text) live.set(key, body);
  else live.delete(key);
}

/** Asks for a body again later, each time later than before; a first timeout is tried again at the next fill. */
function putOff(t: Listed, slow: boolean): void {
  t.x = (t.x ?? 0) + 1;
  const n = t.x - (slow ? 2 : 1);
  if (n >= 0) t.w = Date.now() + Math.min(RETRY_MAX, RETRY_FIRST * 2 ** n);
}

interface Fill {
  p: Promise<void>;
  ctrl: AbortController;
  waiters: number;
  budget: number;
}
let fill: Fill | null = null;
/** The last finished fill listed and read without a failure (false: results may miss comments). */
let fillOk = true;
export const commentFillOk = () => fillOk;

function startFill(budget: number): Fill {
  const ctrl = new AbortController();
  const f: Fill = { ctrl, waiters: 0, budget, p: Promise.resolve() };
  f.p = (async () => {
    const s = await loadStore();
    let ok = true;
    try {
      ok = await refreshListing(s, ctrl.signal);
      const now = Date.now();
      // Newest first, BODY_PARALLEL at a time, while the browser is idle. `todo` keeps every row
      // until its text is read, so a fill that stops half way loses nothing.
      const queue = s.todo.filter((t) => s.bodies[bodyKey(t)]?.u !== t.u && !(t.w && t.w > now)).sort((a, b) => b.c - a.c);
      while (queue.length && bodiesRead < f.budget) {
        await idle();
        if (ctrl.signal.aborted) throw new Aborted();
        const batch = queue.splice(0, Math.min(BODY_PARALLEL, f.budget - bodiesRead));
        const got = await Promise.all(batch.map((t) => readBody(t, ctrl.signal)));
        if (got.some((g) => g === 'slow' || g === 'refused')) ok = false;
        saveSoon();
        // The node refuses everything: more requests would only use up the budget.
        if (got.every((g) => g === 'refused')) break;
        // Only some: it may be these comments, so they wait like slow ones when it happens again.
        batch.forEach((t, i) => got[i] === 'refused' && putOff(t, true));
      }
    } catch (e) {
      if (!isAborted(e)) ok = false;
    } finally {
      s.todo = s.todo.filter((t) => s.bodies[bodyKey(t)]?.u !== t.u);
      // A cancelled fill says nothing about the node.
      if (!ctrl.signal.aborted) fillOk = ok;
      saveSoon(true);
      if (fill === f) fill = null;
    }
  })();
  return f;
}

/**
 * The comment cache, refreshed and filled up to `budget` comment bodies in this page session
 * (newest first, 8 at a time, when the browser is idle). Resolves with every cached comment when
 * the fill is done, or with what is cached when `signal` aborts. Several callers share one fill; it
 * stops when none of them waits any more. Desktop lists every comment (limit 0) at most every
 * 2 minutes; GO and public nodes list the newest 500 once, then only newer rows (`after`).
 */
export async function commentCache(o: { signal: AbortSignal; budget: number }): Promise<Map<string, CachedComment>> {
  await loadStore();
  if (o.signal.aborted) return new Map(live);
  // A cancelled fill is still `fill` until its last requests settle: it reads nothing more.
  if (!fill || fill.ctrl.signal.aborted) fill = startFill(o.budget);
  else fill.budget = Math.max(fill.budget, o.budget);
  const f = fill;
  f.waiters++;
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    f.waiters--;
    if (f.waiters <= 0) f.ctrl.abort();
  };
  o.signal.addEventListener('abort', leave, { once: true });
  try {
    await Promise.race([f.p, new Promise<void>((r) => o.signal.addEventListener('abort', () => r(), { once: true }))]);
  } finally {
    o.signal.removeEventListener('abort', leave);
    if (!o.signal.aborted && !left) {
      left = true;
      f.waiters--;
    }
  }
  return new Map(live);
}

// ---------------------------------------------------------------- Super Like and tip messages

export interface CachedMessage {
  kind: 'superlike' | 'tip';
  text: string;
  by: string;
  created: number;
  /** The video it is for (Super Likes, and tips on a video listing). */
  video?: { name: string; metadataId: string };
  /** A tip on a series or collection. */
  title?: { service: string; name: string; identifier: string };
  /** A tip: the name it was paid to, and its payment (one payment counts once). */
  to?: string;
  sig?: string;
}

const LISTING_TTL = 5 * 60_000;
const listings = new Map<string, { at: number; rows: SearchRow[] }>();
/** The newest Super Like and tip rows, listed once per 5 minutes (every deep search asks for them). */
async function listing(params: SearchParams, signal: AbortSignal): Promise<SearchRow[]> {
  const url = searchUrl(params);
  const hit = listings.get(url);
  if (hit && Date.now() - hit.at < LISTING_TTL) return hit.rows;
  const rows = await searchRows(params, signal);
  listings.set(url, { at: Date.now(), rows });
  return rows;
}

/**
 * Super Like messages this device has already read (service.ts keeps them under
 * `slm:<name>/<identifier>/<updated ?? created>`, only for Super Likes whose payment checked out):
 * one listing of the newest Super Likes, then disk reads only; no message is fetched here.
 */
export async function superlikeMessages(signal: AbortSignal, limit: number): Promise<CachedMessage[]> {
  const rows = await listing({ service: 'BLOG_COMMENT', identifier: 'qtube_superlike_', prefix: true, reverse: true, limit }, signal);
  const out = await Promise.all(
    rows.map(async (r): Promise<CachedMessage | null> => {
      const m = await idb.get<{ comment?: string; video?: { name: string; metadataId: string } }>(`slm:${r.name}/${r.identifier}/${r.updated ?? r.created}`);
      if (!m?.comment || !m.video?.name || !m.video.metadataId) return null;
      return { kind: 'superlike', text: m.comment, by: r.name, created: r.created, video: m.video };
    }),
  );
  return out.filter((x): x is CachedMessage => x !== null);
}

interface TipRecord {
  titleRef?: { service?: unknown; name?: unknown; identifier?: unknown };
  to?: unknown;
  amount?: unknown;
  signature?: unknown;
  message?: unknown;
}
const TIP_KEY = 'ds:tips-v2';
const TIP_BODIES = 20;
const TIP_TRIES = 3;
let tipBodies = 0;
/** Tips asked for in this page session without an answer, and how often. */
const tipTries = new Map<string, number>();
const owners = new Map<string, Promise<string | null>>();
/** The address that owns a name, null when nobody has the name; throws when the node gave no answer. */
function nameOwner(name: string, signal: AbortSignal): Promise<string | null> {
  const k = name.trim().toLowerCase();
  let p = owners.get(k);
  if (!p) {
    p = nodeText(`/names/${enc(name.trim())}`, signal, 8000).then((t) => {
      const o = t ? (JSON.parse(t) as { owner?: unknown }).owner : null;
      return typeof o === 'string' ? o : null;
    });
    owners.set(k, p);
    p.catch(() => owners.delete(k));
  }
  return p;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The message of a tip record whose own fields add up (B.9, rules 1-3); null: not a tip to show. Its payment is checked after this. */
function tipMessage(r: SearchRow, rec: TipRecord | null): (CachedMessage & { to: string; sig: string }) | null {
  const ref = rec?.titleRef;
  if (!rec || !ref || typeof ref.name !== 'string' || typeof ref.identifier !== 'string') return null;
  if (typeof rec.message !== 'string' || !rec.message.trim()) return null;
  if (typeof rec.signature !== 'string' || !rec.signature || typeof rec.to !== 'string' || !(Number(rec.amount) > 0)) return null;
  const isVideo = /^qtube_vid_/.test(ref.identifier);
  // A video counts under its listing, whichever of its two ids the record names.
  const id = isVideo && !ref.identifier.endsWith('_metadata') ? `${ref.identifier}_metadata` : ref.identifier;
  const service = isVideo ? 'DOCUMENT' : 'PLAYLIST';
  // The record sits under the hash of the title it names.
  const own = [titleHash(service, ref.name, id), titleHash(String(ref.service || service), ref.name, ref.identifier)];
  if (!own.some((h) => r.identifier.startsWith(`subscreen_tip_${h}_`))) return null;
  const msg = { kind: 'tip' as const, text: rec.message.trim().slice(0, 200), by: r.name, created: r.created, to: rec.to, sig: rec.signature };
  if (isVideo) return sameName(ref.name, rec.to) ? { ...msg, video: { name: ref.name, metadataId: id } } : null;
  // Auto-grouped series have no publisher of their own: deepSearch checks `to` against the group.
  if (!ref.identifier.startsWith('subscreen_series_') && !sameName(ref.name, rec.to)) return null;
  return { ...msg, title: { service, name: ref.name, identifier: id } };
}

/**
 * Whether the payment went from the record's publisher to the name it was for, for the amount it
 * says (B.9, rules 4-5). Throws when the node gave no answer to one of the lookups.
 */
async function checkTip(from: string, to: string, amount: number, sig: string, signal: AbortSignal): Promise<boolean | 'unknown'> {
  const t = await nodeText(`/transactions/signature/${enc(sig)}`, signal, 8000);
  if (!t) return 'unknown';
  const tx = JSON.parse(t) as { type?: unknown; amount?: unknown; creatorAddress?: unknown; recipient?: unknown };
  if (tx.type !== 'PAYMENT' || Math.abs(Number(tx.amount) - amount) >= 1e-8) return false;
  const [sender, recipient] = await Promise.all([nameOwner(from, signal), nameOwner(to, signal)]);
  return Boolean(sender && recipient) && tx.creatorAddress === sender && tx.recipient === recipient;
}

/**
 * Subscreen tip messages (a few rows network-wide): bodies read and checked once, the answers kept
 * on this device. A tip the node could not answer for is not kept, and is asked for again.
 */
export async function tipMessages(signal: AbortSignal): Promise<CachedMessage[]> {
  const rows = await listing({ service: 'DOCUMENT', identifier: 'subscreen_tip_', prefix: true, reverse: true, limit: 100 }, signal);
  const kept = (await idb.get<Record<string, CachedMessage | null>>(TIP_KEY)) ?? {};
  let changed = false;
  try {
    for (const r of rows) {
      if (signal.aborted) throw new Aborted();
      const key = `${r.name}/${r.identifier}/${r.updated ?? r.created}`;
      if (key in kept || tipBodies >= TIP_BODIES || (tipTries.get(key) ?? 0) >= TIP_TRIES) continue;
      tipBodies++;
      try {
        const text = await nodeText(`/arbitrary/DOCUMENT/${enc(r.name)}/${enc(r.identifier)}`, signal, 6000);
        if (text === null) throw new Error('The node does not have this tip now.');
        let msg: CachedMessage | null = null;
        const rec = parseTip(text);
        const m = tipMessage(r, rec);
        if (m) {
          const paid = await checkTip(r.name, m.to, Number(rec?.amount), m.sig, signal);
          // A payment the node does not know (yet, when the tip is new) is not an answer for good.
          if (paid === 'unknown' && Date.now() - r.created < 86_400_000) throw new Error('No such payment yet.');
          if (paid === true) msg = m;
        }
        kept[key] = msg;
        changed = true;
      } catch {
        // Cancelled (this search's own signal: another one's shared lookup may have been, too), or not answered.
        if (signal.aborted) throw new Aborted();
        tipTries.set(key, (tipTries.get(key) ?? 0) + 1);
      }
    }
  } finally {
    if (changed) void idb.set(TIP_KEY, kept);
  }
  // One payment counts once: for its oldest record.
  const seen = new Set<string>();
  return Object.values(kept)
    .filter((m): m is CachedMessage => Boolean(m))
    .sort((a, b) => a.created - b.created)
    .filter((m) => !m.sig || (!seen.has(m.sig) && seen.add(m.sig)));
}

function parseTip(text: string): TipRecord | null {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? (v as TipRecord) : null;
  } catch {
    return null;
  }
}
