// How many likes the videos of a small list have. Searches that are the same for everyone list the
// reactions on the network; the few reactions of the videos on screen are then read one by one, since
// a row does not say whether it is a like, a dislike or one taken back. A reaction never changes
// under its signature, so each is read once and kept on this device.
// The newest reactions are asked for every 20 minutes. They are all there is for a recent video. The
// whole list is much bigger: it is read for older videos only, once a day.
// The searches cover the whole CHAIN_COMMENT service: only older videos' reactions have the
// `qtube_like_` prefix, newer ones have a bare hash (see likeIdentifier in service.ts).
import { enc, getText, idb, limiter, search, type SearchRow } from './core';
import type { Liker, LikeType } from './types';

/** Who reacted, the start of the reaction's signature, and when it was last changed. */
export type Row = [name: string, sig: string, stamp: number];
type Listed = [id: string, ...Row];
/** The node's list as far as it is known here. */
interface List {
  /** When the newest reactions were last asked for, and when the oldest of those was sent. */
  at: number;
  from: number;
  /** When the whole list was last read (0: never). */
  full: number;
  rows: Listed[];
}
/** A reaction sent from here: it counts at once, before the node lists it. */
interface Own {
  id: string;
  name: string;
  type: LikeType;
  at: number;
}

const ROWS_KEY = 'like-index-v1';
const TYPES_KEY = 'like-types-v1';
const OWN_KEY = 'qt.likes-sent';
const NEWEST = 400;
const TTL = 20 * 60_000;
const FULL_TTL = 24 * 60 * 60_000;
const RETRY = 60_000;
/** How long a reaction sent from here wins over the node's list (it is confirmed well before). */
const OWN_TTL = 30 * 60_000;

let index: Map<string, Row[]> | null = null;
let list: List = { at: 0, from: Infinity, full: 0, rows: [] };
let version = 0;

/** The reactions sent from here, in earlier visits too. Kept in localStorage: a reload right after a like does not lose it. */
function keptOwn(): Own[] {
  try {
    return JSON.parse(localStorage.getItem(OWN_KEY) || '[]') as Own[];
  } catch {
    return [];
  }
}
let own: Own[] = keptOwn();
function keepOwn(now: Own[]): void {
  own = now;
  try {
    localStorage.setItem(OWN_KEY, JSON.stringify(own));
  } catch {
    /* storage unavailable: until Q-Tube is reloaded */
  }
}

/** What each reaction says, by signature. */
const types = new Map<string, LikeType>();
/** Reactions the node could not give, and when to ask again. They count as no like, as on the Watch page. */
const misses = new Map<string, number>();
/** The rows on screen that wait for something: each one's signal is aborted when it leaves the screen. */
type Waiting = Set<AbortSignal | undefined>;
const wanted = (who: Waiting) => [...who].some((s) => !s?.aborted);
const reading = new Map<string, { p: Promise<void>; who: Waiting }>();
const slot = limiter(4);

const subs = new Set<() => void>();
export const onLikeIndex = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};
const tell = () => subs.forEach((cb) => cb());
/** Goes up when rows on screen have to look again: there is a new list, or it is time for another try. */
export const likeIndexVersion = () => version;
const lookAgain = () => {
  version++;
  tell();
};

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function put(map: Map<string, Row[]>, id: string, row: Row): void {
  const rows = map.get(id) ?? [];
  const i = rows.findIndex((r) => sameName(r[0], row[0]));
  if (i < 0) map.set(id, [...rows, row]);
  // One reaction per name: its latest.
  else if (row[2] >= rows[i][2]) map.set(id, [...rows.slice(0, i), row, ...rows.slice(i + 1)]);
}

const listed = (r: SearchRow): Listed => [r.identifier, r.name, String((r as { latestSignature?: string }).latestSignature ?? `${r.identifier}/${r.name}/${r.updated ?? r.created}`).slice(0, 16), r.updated ?? r.created];

/** Makes the index from these rows, with the reactions sent from here on top. */
function build(rows: Listed[], news: Partial<List>): void {
  const map = new Map<string, Row[]>();
  for (const [id, ...row] of rows) put(map, id, row);
  list = { ...list, ...news, rows: [...map].flatMap(([id, of]) => of.map((r): Listed => [id, ...r])) };
  for (const o of own) put(map, o.id, [o.name, `own:${o.type}`, o.at]);
  index = map;
}

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 300);
  });

/** Once the pictures on screen are there, or after 20 s: the whole list must not slow them down. */
export async function picturesLoaded(): Promise<void> {
  const loading = () =>
    [...document.querySelectorAll('.vthumb > .skeleton')].some((el) => {
      const r = el.getBoundingClientRect();
      // Not one below the bottom bar: that picture does not load yet.
      return el.parentElement?.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
  for (let i = 0; i < 40 && loading(); i++) await new Promise((r) => setTimeout(r, 500));
}

let restoring: Promise<void> | null = null;
const restored = () => (restoring ??= restore());
async function restore(): Promise<void> {
  const [kept, said] = await Promise.all([idb.get<Pick<List, 'at' | 'rows'> & Partial<List>>(ROWS_KEY), idb.get<Record<string, LikeType>>(TYPES_KEY)]);
  for (const [sig, t] of Object.entries(said ?? {})) types.set(sig, t);
  if (!kept) return;
  build(kept.rows, { full: kept.at, ...kept });
  tell();
}

let newest: { at: number; found: Promise<SearchRow[]> } | null = null;
function askNewest() {
  if (newest && Date.now() - newest.at < TTL) return newest;
  const asked = (newest = { at: Date.now(), found: search({ service: 'CHAIN_COMMENT', limit: NEWEST, reverse: true }) });
  asked.found.catch(() => newest === asked && (newest = null));
  return asked;
}
/** The newest reactions on the network: one search for the lists and the recommendations together. */
export const newestReactions = (): Promise<SearchRow[]> => askNewest().found;

async function readNewest(): Promise<void> {
  await idle();
  const asked = askNewest();
  const found = await asked.found;
  const rows = found.map(listed);
  // What was sent from here is in the node's list by now. Where it changed an old reaction, that one
  // is not among the newest, so it is looked up.
  const old = own.filter((o) => Date.now() - o.at >= OWN_TTL);
  for (const o of old) {
    if (found.some((r) => r.identifier === o.id && sameName(r.name, o.name))) continue;
    rows.push(...(await search({ service: 'CHAIN_COMMENT', identifier: o.id, limit: 1000 })).filter((r) => r.identifier === o.id).map(listed));
  }
  if (old.length) keepOwn(own.filter((o) => !old.includes(o)));
  build([...list.rows, ...rows], { at: asked.at, from: found.length < NEWEST ? 0 : Math.min(...found.map((r) => r.created)) });
  void idb.set(ROWS_KEY, list);
  lookAgain();
}

const wantAll: Waiting = new Set();
async function readAll(): Promise<void> {
  await picturesLoaded();
  const go = wanted(wantAll);
  wantAll.clear();
  if (go) await readWhole();
}
async function readWhole(): Promise<void> {
  const found = await search({ service: 'CHAIN_COMMENT', limit: 0 });
  // A node that does not have the list yet: ask again soon, not tomorrow.
  if (!found.length) throw new Error('No reactions.');
  build(found.map(listed), { full: Date.now() });
  void idb.set(ROWS_KEY, list);
  lookAgain();
}

const loads = new Map<() => Promise<void>, Promise<void>>();
let retryAt = 0;
let fails = 0;
/** One load of a kind at a time. After a failed one the rows on screen ask again by themselves, in 1, 2, then every 5 minutes. */
function load(what: () => Promise<void>): Promise<void> {
  let p = loads.get(what);
  if (!p) {
    if (Date.now() < retryAt) return Promise.resolve();
    p = what()
      .then(
        () => void (fails = 0),
        () => {
          const wait = [1, 2, 5][Math.min(fails++, 2)] * RETRY;
          retryAt = Date.now() + wait;
          setTimeout(lookAgain, wait + 100);
        },
      )
      .finally(() => loads.delete(what));
    loads.set(what, p);
  }
  return p;
}

/** Every reaction to a video is newer than the video, so for a recent one the newest reactions are all. */
const recent = (created: number | null) => created != null && created >= list.from;
/** Whether the list has every reaction to a video published then (null: not known when). */
const covers = (created: number | null) => list.full > 0 || recent(created);

/** The list as far as a video of that age needs it. One kept here is used while the node is asked again. */
async function ready(created: number | null, signal?: AbortSignal): Promise<void> {
  await restored();
  if (Date.now() - list.at >= TTL) {
    const p = load(readNewest);
    if (!covers(created)) await p;
  }
  if (signal?.aborted || recent(created) || Date.now() - list.full < FULL_TTL) return;
  wantAll.add(signal);
  const p = load(readAll);
  if (!covers(created)) await p;
}

/**
 * What a reaction's text says. Q-Tube wrote 1, -1 and 0 until June 2026 and the words since; anything
 * else is no reaction.
 */
export function likeTypeOf(text: string | null): LikeType {
  try {
    const t = (JSON.parse(text || '{}') as { likeType?: unknown } | null)?.likeType;
    if (t === 'LIKE' || t === 1) return 'LIKE';
    if (t === 'DISLIKE' || t === -1) return 'DISLIKE';
  } catch {
    /* not a like */
  }
  return 'NEUTRAL';
}

const typeOf = (sig: string): LikeType | undefined => (sig.startsWith('own:') ? (sig.slice(4) as LikeType) : (types.get(sig) ?? ((misses.get(sig) ?? 0) > Date.now() ? 'NEUTRAL' : undefined)));

let saving = 0;
function saveTypes(): void {
  clearTimeout(saving);
  saving = window.setTimeout(() => {
    // Only what the list still has.
    const live = new Set([...(index?.values() ?? [])].flatMap((rows) => rows.map((r) => r[1])));
    for (const sig of types.keys()) if (!live.has(sig)) types.delete(sig);
    void idb.set(TYPES_KEY, Object.fromEntries(types));
  }, 1500);
}

function read(id: string, [name, sig]: Row, signal?: AbortSignal): Promise<void> {
  const now = reading.get(sig);
  if (now) {
    now.who.add(signal);
    return now.p;
  }
  const who: Waiting = new Set([signal]);
  const p = slot(async () => {
    // Every row that asked has left the screen while this waited its turn.
    if (!wanted(who)) return;
    const text = await getText(`/arbitrary/CHAIN_COMMENT/${enc(name)}/${enc(id)}`, 10_000).catch(() => null);
    if (text == null) return void misses.set(sig, Date.now() + 5 * RETRY);
    types.set(sig, likeTypeOf(text));
    saveTypes();
  }).finally(() => reading.delete(sig));
  reading.set(sig, { p, who });
  return p;
}

/** The one of these identifiers that has reactions (a video's, when its age is unknown, can be either kind). */
const pick = (ids: string[]) => ids.find((id) => index?.has(id)) ?? ids[0];

const last = new Map<string, Liker[]>();
/**
 * Who likes a video published then, the newest like first, as far as it is known: undefined before its reactions
 * are read. The same list is returned until it changes.
 */
export function likersNow(ids: string[], created: number | null): Liker[] | undefined {
  if (!index || !covers(created)) return undefined;
  const id = pick(ids);
  const had = last.get(id);
  const out: Liker[] = [];
  for (const [name, sig, stamp] of index.get(id) ?? []) {
    const t = typeOf(sig);
    // Changed since it was read: the list it had stays until the new reaction is.
    if (!t) return had;
    if (t === 'LIKE') out.push({ name, at: stamp });
  }
  out.sort((a, b) => b.at - a.at);
  if (had && had.length === out.length && had.every((l, i) => l.name === out[i].name && l.at === out[i].at)) return had;
  last.set(id, out);
  return out;
}

/** Reads what is missing to count a video's likes. For videos on screen only: `signal` is aborted when it has left. */
export async function readLikes(ids: string[], created: number | null, signal?: AbortSignal): Promise<void> {
  await ready(created, signal);
  if (signal?.aborted || !covers(created)) return;
  const id = pick(ids);
  const missing = (index?.get(id) ?? []).filter((r) => !typeOf(r[1]));
  if (!missing.length) return;
  await Promise.all(missing.map((r) => read(id, r, signal)));
  tell();
}

// ---------------------------------------------------------------- a channel's totals (lib/channelStats.ts)

/** Every reaction on the network, the list read again after 20 minutes. False: there is no list. */
export async function allReactions(fresh = false): Promise<boolean> {
  await restored();
  if (fresh || Date.now() - list.full >= TTL) await load(readWhole);
  return list.full > 0;
}
/** One reaction per person, those sent from here included. */
export const reactionsTo = (id: string): Row[] => index?.get(id) ?? [];
export function reactionsBy(name: string): [id: string, row: Row][] {
  const out: [string, Row][] = [];
  index?.forEach((rows, id) => rows.forEach((r) => sameName(r[0], name) && out.push([id, r])));
  return out;
}
/** What a reaction says; undefined until it is read. */
export const reactionType = ([, sig]: Row): LikeType | undefined => (sig.startsWith('own:') ? (sig.slice(4) as LikeType) : types.get(sig));
export const readReaction = read;

/** Your own like, dislike or neither, just published: every list shows it at once. */
export function noteLike(id: string, name: string, type: LikeType): void {
  // With the ones sent from another tab meanwhile. One per video and name: the newest.
  const sent = new Map<string, Own>();
  for (const o of [...own, ...keptOwn(), { id, name, type, at: Date.now() }]) {
    const key = `${o.id}/${o.name.toLowerCase()}`;
    if (o.at >= (sent.get(key)?.at ?? 0)) sent.set(key, o);
  }
  keepOwn([...sent.values()]);
  if (index) put(index, id, [name, `own:${type}`, Date.now()]);
  tell();
}

/** The reactions sent from here to one video: the node may not list them yet, or still have the ones before. */
export function sentReactions(id: string): { name: string; type: LikeType; at: number }[] {
  return own.filter((o) => o.id === id && Date.now() - o.at < OWN_TTL);
}
