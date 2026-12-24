// Low-level access to the Qortal node the Q-App runs on: reads go straight to the node's HTTP API
// (no request round-trip through the UI that hosts the app), writes go through qortalRequest so the
// user approves them. Everything here is cached, de-duplicated and rate limited.
import { createStore, del, get, set, type UseStore } from 'idb-keyval';
import { nodeFetch } from './nodeFetch.ts';
import { sha256 } from './sha256.ts';

// ---------------------------------------------------------------- small utilities

export class Lru<K, V> {
  private map = new Map<K, V>();
  constructor(private max: number) {}
  get(k: K): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  has(k: K): boolean {
    return this.map.has(k);
  }
  set(k: K, v: V): void {
    this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
  }
  delete(k: K): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

/**
 * Run at most `n` tasks at once; the rest wait their turn: newest first, so what you look at now
 * wins, or with `oldestFirst` in the order asked.
 */
export function limiter(n: number, oldestFirst = false) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= n) return;
    const job = oldestFirst ? queue.shift() : queue.pop();
    if (!job) return;
    active++;
    job();
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() =>
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          }),
      );
      next();
    });
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The node knows it and has no data of it, or does not know it. */
export const hasNoData = (e: unknown): boolean => e instanceof HttpError && (e.status === 400 || e.status === 404);

/** Waits for it, but no longer than this. */
export const atMost = (ms: number, p: Promise<unknown>): Promise<void> =>
  new Promise((resolve) => {
    const t = window.setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(t);
      resolve();
    };
    p.then(done, done);
  });

const readSlot = limiter(8);
/**
 * Work in the background (Revs made ready on Home) has four places of its own, so a node slow to
 * fetch files never holds up what the page itself reads (a browser opens six connections to a
 * host); its requests go in the order asked, which is the row's order.
 */
const backgroundSlot = limiter(4, true);
/**
 * 'check': a card's one small search asking whether its video was deleted (gone.ts). Those have a
 * queue of their own, so they never hold up the page's searches, the notification check or the
 * Revs made ready in the background.
 */
export type Lane = 'page' | 'background' | 'check';

/** GET from the node with a timeout. */
export async function request(path: string, timeoutMs = 20_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await nodeFetch(path, { signal: ctrl.signal });
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error('The node did not answer in time.', { cause: e });
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export async function getJson<T>(path: string, timeoutMs?: number, lane: Lane = 'page'): Promise<T> {
  return (lane === 'background' ? backgroundSlot : readSlot)(async () => {
    const res = await request(path, timeoutMs);
    if (!res.ok) throw new HttpError(res.status, `The node answered ${res.status}.`);
    return (await res.json()) as T;
  });
}

export async function getText(path: string, timeoutMs?: number, lane: Lane = 'page'): Promise<string | null> {
  return (lane === 'background' ? backgroundSlot : readSlot)(async () => {
    const res = await request(path, timeoutMs);
    if (!res.ok) return null;
    return res.text();
  });
}

export function query(params: Record<string, string | number | boolean | string[] | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const enc = encodeURIComponent;

// ---------------------------------------------------------------- search

export interface SearchRow {
  name: string;
  service: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number;
  metadata?: { title?: string; description?: string; tags?: string[]; category?: string };
}

/** Told of every answer the node gives to a search (gone.ts learns from them which listings were deleted). */
const rowObservers: ((rows: SearchRow[]) => void)[] = [];
export function addRowObserver(fn: (rows: SearchRow[]) => void): void {
  rowObservers.push(fn);
}
export function observeRows(rows: SearchRow[]): void {
  for (const fn of rowObservers) {
    try {
      fn(rows);
    } catch {
      /* an observer never breaks a search */
    }
  }
}

/** Asks the node one search (its whole address) for its rows. */
export type AskRows = (url: string) => Promise<SearchRow[]>;
let answering = (url: string, ask: AskRows): Promise<SearchRow[]> => ask(url);
/**
 * The answer to a search: the node's own rows and, on a computer with its own node, the listings
 * that node's search leaves out (missingDetails.ts). Every list and search of the app asks here.
 */
export const answerSearch = (url: string, ask: AskRows): Promise<SearchRow[]> => answering(url, ask);
export const setSearchAnswer = (fn: typeof answering): void => {
  answering = fn;
};

/** /arbitrary/resources/search; identical searches within a few seconds share one request. */
const searchInflight = new Map<string, { at: number; p: Promise<SearchRow[]> }>();
const searchSlot = limiter(3);
/** Searches in the background lane wait for each other, never for what the page searches. */
const backgroundSearchSlot = limiter(2, true);
/** A card's check for a deleted video: two at a time, the newest asked first (the cards on screen now). */
const checkSearchSlot = limiter(2);
export function search(params: Record<string, string | number | boolean | string[] | undefined | null>, opts: { lane?: Lane } = {}): Promise<SearchRow[]> {
  const lane = opts.lane ?? 'page';
  const url = '/arbitrary/resources/search' + query({ mode: 'ALL', excludeblocked: true, ...params });
  const key = lane === 'page' ? url : `${lane} ${url}`;
  const hit = searchInflight.get(key);
  if (hit && Date.now() - hit.at < 5000) return hit.p;
  // At most three searches at a time (two in the background, two checks), and a network failure (a
  // busy public node refusing a burst shows as one) is tried once more after a pause.
  const ask = (address: string) =>
    (lane === 'background' ? backgroundSearchSlot : lane === 'check' ? checkSearchSlot : searchSlot)(() =>
      getJson<SearchRow[]>(address, 25_000, lane).catch(async (e) => {
        if (!(e instanceof TypeError)) throw e;
        await new Promise((r) => setTimeout(r, 1500));
        return getJson<SearchRow[]>(address, 25_000, lane);
      }),
    ).then((r) => {
      const rows = Array.isArray(r) ? r : [];
      observeRows(rows);
      return rows;
    });
  const p = answerSearch(url, ask);
  searchInflight.set(key, { at: Date.now(), p });
  p.catch(() => searchInflight.delete(key));
  // An answer is shared only within 5 s of its request: drop it 5 s after it settles, so the rows are not kept.
  const drop = () => setTimeout(() => searchInflight.get(key)?.p === p && searchInflight.delete(key), 5000);
  p.then(drop, drop);
  if (searchInflight.size > 200) searchInflight.delete(searchInflight.keys().next().value as string);
  return p;
}

/** A node that has them answers at once. One that takes longer is looking for them on the network. */
const DETAILS_MS = 8_000;
/**
 * A resource's title and description as they are now, read from the resource itself. A search leaves
 * them out for about one listing in ten, and may have a change of them only later. Null when there are none.
 */
export async function detailsOf(r: Pick<SearchRow, 'service' | 'name' | 'identifier'>, lane?: Lane): Promise<{ title?: string; description?: string } | null> {
  try {
    const { title, description } = await getJson<NonNullable<SearchRow['metadata']>>(`/arbitrary/metadata/${r.service}/${enc(r.name)}/${enc(r.identifier)}`, DETAILS_MS, lane);
    return { title, description };
  } catch (e) {
    if (hasNoData(e)) return null;
    throw e;
  }
}

// ---------------------------------------------------------------- persistent cache (IndexedDB)

/**
 * Adds what one key holds to what another has, and takes the first away: both in one step, so that
 * nothing is lost when it fails halfway. Rejects then, with everything as it was.
 */
const moveInto = <T>(store: UseStore, from: string, to: string, join: (moved: T, has: T | undefined) => T): Promise<void> =>
  store(
    'readwrite',
    (s) =>
      new Promise<void>((resolve, reject) => {
        const tx = s.transaction;
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () => reject(tx.error);
        const moved = s.get(from);
        const has = s.get(to);
        has.onsuccess = () => {
          if (moved.result === undefined) return;
          try {
            s.put(join(moved.result as T, has.result as T | undefined), to);
            s.delete(from);
          } catch {
            tx.abort();
          }
        };
      }),
  );

const cacheStore = createStore('qtube-cache-v2', 'kv');
export const idb = {
  get: <T>(k: string) => get<T>(k, cacheStore).catch(() => undefined),
  set: (k: string, v: unknown) => set(k, v, cacheStore).catch(() => undefined),
  del: (k: string) => del(k, cacheStore).catch(() => undefined),
  moveInto: <T>(from: string, to: string, join: (moved: T, has: T | undefined) => T) => moveInto(cacheStore, from, to, join),
};

/** The store the original Q-Tube keeps per-account data in (subscriptions, history, bookmarks). */
const legacyStore = createStore('jotai-qtube-store', 'settings');
export const legacy = {
  get: <T>(k: string) => get<T>(k, legacyStore).catch(() => undefined),
  set: (k: string, v: unknown) => set(k, v, legacyStore).catch(() => undefined),
  moveInto: <T>(from: string, to: string, join: (moved: T, has: T | undefined) => T) => moveInto(legacyStore, from, to, join),
};

// ---------------------------------------------------------------- qortalRequest

type QR = (req: Record<string, unknown>) => Promise<unknown>;

/**
 * Hub's q-apps.js declares `qortalRequest` as a global binding, not a `window` property, so
 * `window.qortalRequest` is undefined there: look the name up directly (typeof never throws).
 */
function qortalFn(): QR | undefined {
  if (typeof qortalRequest === 'function') return qortalRequest as unknown as QR;
  const w = (window as unknown as { qortalRequest?: QR }).qortalRequest;
  return typeof w === 'function' ? w : undefined;
}

export function hasQortal(): boolean {
  return Boolean(qortalFn());
}

/** Running in Qortal GO (Android) rather than in Qortal Hub on a computer. */
export const isGo = (): boolean => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

/** The app Q-Tube runs in, by name, for texts such as "Confirm in Qortal Hub". */
export const HOST = isGo() ? 'Qortal GO' : 'Qortal Hub';

/**
 * Saves (SAVE_FILE) the host has not answered yet, by the page that asked: the host's "download?"
 * question may be open over it. The host answers only once the file is written, which for a big
 * file takes long after the question, so other pages do not wait for it.
 */
const savesPending: number[] = [];
let savePage: () => number = () => 0;
/** How the page shown is told (a number of its own for each page; set by the app). */
export const setSavePage = (page: () => number): void => {
  savePage = page;
};
/** A save asked for on the page shown is not answered yet. */
export const hostSaving = (): boolean => savesPending.includes(savePage());

/**
 * A file the host fetches itself (SAVE_FILE with a location) can take it many hours, with the
 * connection gone for up to a day. A request ends after one hour unless it is given longer.
 */
const FETCH_LIMIT_MS = 48 * 3600_000;

export async function qr<T = unknown>(req: Record<string, unknown>): Promise<T> {
  let fn = qortalFn();
  if (!fn) throw new Error('Open Q-Tube in Qortal Hub or Qortal GO to do this.');
  if (req.action === 'SAVE_FILE' && req.location && typeof qortalRequestWithTimeout === 'function') {
    fn = (r) => qortalRequestWithTimeout(r as never, FETCH_LIMIT_MS);
  }
  const save = req.action === 'SAVE_FILE' ? savePage() : null;
  if (save !== null) savesPending.push(save);
  try {
    const r = (await fn(req)) as T & { error?: unknown };
    if (r && typeof r === 'object' && 'error' in r && r.error) {
      const e = r.error as { cancelled?: unknown; message?: unknown } | string;
      if (typeof e === 'string') throw new Error(e);
      if (e && typeof e === 'object' && e.cancelled) throw new Error('Cancelled');
      // (What the host says about the files of a publish goes along.)
      throw Object.assign(new Error(typeof e?.message === 'string' && e.message ? e.message : typeof (r as { message?: unknown }).message === 'string' ? String((r as { message?: unknown }).message) : `${HOST} did not do this request.`), { error: e });
    }
    return r;
  } finally {
    if (save !== null) savesPending.splice(savesPending.indexOf(save), 1);
  }
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------------------------------------------------------------- hashing (same as qapp-core)

export async function qtubeHash(text: string, length = 20): Promise<string> {
  let s = '';
  sha256(text).forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '.').replace(/\//g, '~').replace(/_/g, '!').replace(/=+$/, '').slice(0, length);
}

const ALPHANUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function randomSuffix(length = 7): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHANUM[b % ALPHANUM.length]).join('');
}

// ---------------------------------------------------------------- media helpers

/** A data: URL as an object URL (keeps big base64 strings out of React state). */
export function dataUrlToObjectUrl(dataUrl: string | undefined | null): string | null {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: m[1] }));
  } catch {
    return null;
  }
}

/** The node's address for a file, for <video src> and <img src>. */
export function resourceUrl(service: string, name: string, identifier: string, opts: { async?: boolean } = {}): string {
  return `/arbitrary/${service}/${enc(name)}/${enc(identifier)}${opts.async ? '?async=true' : ''}`;
}
