// Everything the screens ask for: feeds, videos, channels, playlists, likes, comments, Super Likes,
// the signed-in account and the local library. Reads Q-Tube's QDN formats exactly as the original
// app (and LinQ / YT-LinQ) write them, so all of them show the same videos and conversations.
import { parseCategoryHeader } from './categories';
import { filedFrom, filedFromHeader, genreSearches, inEveryGenre } from './genres';
import { newestOlderComments, newestSharedComments } from './commentIndex';
import { fileNameFor, goFolderFor, goKeepsAName, goLocationName, goSettledName, mediaFormat } from './fileName';
import { check as checkGone, GoneError, isGone, markGone, onGone } from './gone';
import { isGoneText } from './goneRules';
import { likeTypeOf, newestReactions, noteLike, sentReactions } from './likeIndex';
import { forgetMissing } from './missingDetails';
import { parseWatchNext } from './metaDoc';
import { askAgainIn, firstNames, ownNames, sameNames, type OwnNames } from './ownNames.ts';
import type { Tombstone } from './publishVideo';
import { errorText, isHubDecline } from './store';
import * as sync from './sync';
import { isPeek, joinHistory, joinLists, joinProgress } from './takeOver.ts';
import { forgetMeta, rememberMeta, textDescriptionMax } from './textLog';
import { videoThread } from './threads';
import { putBack } from './putBack.ts';
import { steadyBody } from './steadyRead.ts';
import { isDeletedRow, parseCommentIdentifier, threadKey } from './tqc1.ts';
import {
  atMost,
  dataUrlToObjectUrl,
  detailsOf,
  enc,
  getJson,
  getText,
  HttpError,
  hasNoData,
  hasQortal,
  idb,
  isGo,
  legacy,
  limiter,
  Lru,
  qr,
  qtubeHash,
  randomSuffix,
  request,
  resourceUrl,
  search,
  toBase64,
  type Lane,
  type SearchRow,
} from './core';
import type {
  CardMeta,
  ChannelInfo,
  FeedPage,
  FeedQuery,
  HistoryEntry,
  LibraryVideo,
  LikeSummary,
  LikeType,
  Playlist,
  PlaylistCard,
  PlaylistItem,
  PlaylistSource,
  PlaylistSummary,
  ResourceStatus,
  SavedPlaylist,
  Session,
  SuperLike,
  VideoCard,
  VideoDetail,
  VideoRefInput,
} from './types';

export const VIDEO_PREFIX = 'qtube_vid_';
export const PLAYLIST_PREFIX = 'qtube_playlist_';
export const LIKE_PREFIX = 'qtube_like_';
export const SUPERLIKE_PREFIX = 'qtube_superlike_';
const COMMENT_PREFIX = 'qc_v1_qtube_';
const CHANNEL_DESCRIPTION_ID = 'qtube_channel_description';
const SUPERLIKE_FOR = 'FOR096';
const SUPERLIKE_SUFFIX = 'qtube_sl';
const LIKE_HASH_SINCE = 1759360823338;
export const SUPERLIKE_HASH_SINCE = 1744041600000;
export const SUPERLIKE_MIN = 1;
export const SUPERLIKE_MESSAGE_MAX = 200;
/** What Q-Tube publishes over a deleted video's listing and file: one byte ("D"). */
const DELETED_DATA64 = 'RA==';

const metaIdOf = (identifier: string) => (identifier.endsWith('_metadata') ? identifier : `${identifier}_metadata`);
export const videoIdOf = (identifier: string) => identifier.replace(/_metadata$/, '');

export function prettyTitle(identifier: string): string {
  const slug = identifier.replace(VIDEO_PREFIX, '').replace(/_metadata$/, '').replace(/_[a-z0-9]{5,12}$/i, '');
  const t = slug.replace(/[-_]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : identifier;
}

export function htmlToPlainText(html: string): string {
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ================================================================ session

let session: Session | null = null;
let sessionPromise: Promise<Session | null> | null = null;
const sessionSubs = new Set<() => void>();
export const onSessionChange = (cb: () => void) => {
  sessionSubs.add(cb);
  return () => {
    sessionSubs.delete(cb);
  };
};
export const currentSession = () => session;
/** The first sign-in: 'asking' while it runs, 'done' once it has finished, signed in or not. */
let firstAsk: 'asking' | 'done' | null = null;
const askSubs = new Set<() => void>();
/**
 * Whether the account at start is known. In Qortal Hub or GO the app asks for it at once (Root),
 * and until the answer a list of your own cannot tell "none" from "not read yet"; with no host to
 * ask, there is nothing to wait for.
 */
export const accountKnown = (): boolean => firstAsk === 'done' || (firstAsk === null && !hasQortal());
/** Told once, when the first sign-in has finished. */
export const onAccountKnown = (cb: () => void) => {
  askSubs.add(cb);
  return () => {
    askSubs.delete(cb);
  };
};
/** Told when the active name changes. Separate from onSessionChange, which restarts sync and reloads the library. */
const nameSubs = new Set<() => void>();
export const onActiveNameChange = (cb: () => void) => {
  nameSubs.add(cb);
  return () => {
    nameSubs.delete(cb);
  };
};

/** Throws when the node did not answer: that is not the same as having no names. */
async function namesOf(address: string): Promise<OwnNames> {
  const [list, primary] = await Promise.all([
    getJson<unknown>(`/names/address/${enc(address)}?limit=0`),
    getJson<{ name?: string } | null>(`/names/primary/${enc(address)}`).catch((e) => (hasNoData(e) ? null : Promise.reject(e))),
  ]);
  return ownNames(list, primary?.name);
}

const activeKey = (address: string) => `qt.name.${address}`;
const recentKey = (address: string) => `qt.recentNames.${address}`;
const readLocal = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeLocal = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage full or blocked: the choice lasts for this session */
  }
};

/** The name this account chose last time, if it still owns it; else the primary name. */
function restoreActiveName(address: string, names: string[], primaryName: string | null): string | null {
  const saved = readLocal(activeKey(address));
  if (saved && names.includes(saved)) return saved;
  if (saved == null) {
    // Once: the publish window's remembered name (not per account), when this account owns it.
    try {
      const old = (JSON.parse(readLocal('qt.publish') || '{}') as { name?: unknown }).name;
      if (typeof old === 'string' && names.includes(old)) {
        writeLocal(activeKey(address), old);
        return old;
      }
    } catch {
      /* not JSON: nothing to take over */
    }
  }
  return primaryName || names[0] || null;
}

/** Ask the hosting app who is signed in (it asks the user the first time). */
export function signIn(): Promise<Session | null> {
  if (!sessionPromise) {
    // GET_USER_ACCOUNT can hang until Hub's 30 s timeout (Hub locked, say): ask once more
    // after a timeout, then leave the Sign in button.
    const ask = () => qr<{ address?: string; publicKey?: string }>({ action: 'GET_USER_ACCOUNT' });
    sessionPromise = ask()
      .catch((e) => (/timed out|timeout/i.test(e instanceof Error ? e.message : String((e as { error?: unknown })?.error ?? e)) ? ask() : Promise.reject(e)))
      .then(async (acct) => {
        const address = acct?.address;
        if (!address) {
          // The next press of Sign in asks again.
          sessionPromise = null;
          return null;
        }
        const read = await firstNames(() => namesOf(address), (ms) => new Promise((r) => setTimeout(r, ms)));
        namesReadAt = Date.now();
        const n = read ?? { names: [], primaryName: null };
        // Before the account's lists are read; a browser store that does not answer does not hold up the sign-in.
        await atMost(3000, takeOverSignedOut(address));
        session = { address, publicKey: acct.publicKey, ...n, activeName: restoreActiveName(address, n.names, n.primaryName), namesUnread: !read };
        sessionSubs.forEach((s) => s());
        watchNames();
        return session;
      })
      .catch(() => {
        sessionPromise = null;
        return null;
      });
    if (firstAsk === null) {
      firstAsk = 'asking';
      // After the session is set and told: a list waiting for this never sees the account missing.
      void sessionPromise.then(() => {
        firstAsk = 'done';
        askSubs.forEach((s) => s());
      });
    }
  }
  return sessionPromise;
}

let namesReadAt = 0;
let namesFailed = 0;
let namesTimer: number | undefined;
let namesRead: Promise<void> | null = null;

/** Reads the account's names again. Those known stay when the node does not answer. */
export function refreshNames(): Promise<void> {
  namesRead ??= (async () => {
    const was = session;
    if (!was) return;
    try {
      const n = await namesOf(was.address);
      if (!session || session.address !== was.address) return;
      namesFailed = 0;
      if (sameNames(session, n) && !session.namesUnread) return;
      const kept = session.activeName;
      const activeName = kept && n.names.includes(kept) ? kept : restoreActiveName(was.address, n.names, n.primaryName);
      // The first names start what waited for one; a change of them does not start it all over.
      const tell = session.names.length ? nameSubs : sessionSubs;
      session = { ...session, ...n, activeName, namesUnread: false };
      tell.forEach((s) => s());
    } catch {
      namesFailed++;
    }
  })().finally(() => {
    namesReadAt = Date.now();
    namesRead = null;
    askForNamesLater();
  });
  return namesRead;
}

/** Without a name, the node is asked again by itself. */
function askForNamesLater(): void {
  window.clearTimeout(namesTimer);
  if (!session || session.names.length) return;
  namesTimer = window.setTimeout(() => (document.hidden && !session?.namesUnread ? askForNamesLater() : void refreshNames()), askAgainIn(session.namesUnread ? namesFailed : null));
}

let watchingNames = false;
/** A name can be registered in the host meanwhile: looked for when Q-Tube is shown or used again. */
function watchNames(): void {
  askForNamesLater();
  if (watchingNames) return;
  watchingNames = true;
  const onShown = () => {
    if (document.hidden || !session) return;
    if (Date.now() - namesReadAt > (session.names.length ? 60_000 : 2000)) void refreshNames();
  };
  document.addEventListener('visibilitychange', onShown);
  window.addEventListener('focus', onShown);
}

export const NAMES_UNREAD = 'Reading your names from your node…';
/** `text` for an account without a name; while its names are not read yet, that instead. */
export const noNameText = (text: string): string => (session?.namesUnread ? NAMES_UNREAD : text);

/** The names this account used last (newest first, at most five). */
export function recentNames(): string[] {
  if (!session) return [];
  try {
    const list = JSON.parse(readLocal(recentKey(session.address)) || '[]') as unknown;
    return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string' && session!.names.includes(n)).slice(0, 5) : [];
  } catch {
    return [];
  }
}

/**
 * Publish, comment, like and Super Like as another of your names from now on (remembered per
 * account). Does not restart sync: subscriptions stay on the primary name.
 */
export function setActiveName(name: string): void {
  if (!session || !session.names.includes(name)) throw new Error(`“${name}” is not one of your names.`);
  const recent = [name, ...recentNames().filter((n) => n !== name)].slice(0, 5);
  writeLocal(activeKey(session.address), name);
  writeLocal(recentKey(session.address), JSON.stringify(recent));
  if (session.activeName === name) return;
  session = { ...session, activeName: name };
  nameSubs.forEach((s) => s());
}

function myName(): string | null {
  return session ? session.activeName || session.primaryName || session.names[0] || null : null;
}

function me(): { name: string; address: string } {
  if (!session) throw new Error('Sign in first.');
  const name = myName();
  if (!name) throw new Error(noNameText('Your account needs a Qortal name to do this.'));
  return { name, address: session.address };
}

/** One of the account's names, as given, or the active name: what a publish uses. */
export function asName(name?: string | null): { name: string; address: string } {
  if (!name) return me();
  if (!session) throw new Error('Sign in first.');
  const own = session.names.find((n) => n.toLowerCase() === name.toLowerCase());
  if (!own) throw new Error(`“${name}” is not one of your names.`);
  return { name: own, address: session.address };
}

export function isMine(name: string): boolean {
  return Boolean(session?.names.some((n) => n.toLowerCase() === name.toLowerCase()));
}

export async function publish(spec: Record<string, unknown>): Promise<void> {
  await qr({ action: 'PUBLISH_QDN_RESOURCE', ...spec });
  forgetMissing({ service: String(spec.service), name: String(spec.name), identifier: String(spec.identifier) });
}

// ================================================================ feeds

/** Rows asked for at once, at most. */
const ROWS_MAX = 200;

/**
 * The newest rows of a few searches as one list. Where one of them goes on, the others' rows from
 * before its last one wait for the next page, so that none is missed in between.
 */
async function newestOf(searches: ReturnType<typeof genreSearches>, params: Record<string, unknown> & { limit: number }): Promise<{ rows: SearchRow[]; more: boolean }> {
  const lists = await Promise.all(searches.map((one) => search({ ...params, ...one })));
  const full = lists.filter((list) => list.length >= params.limit);
  if (lists.length === 1) return { rows: lists[0], more: full.length > 0 };
  const from = Math.max(0, ...full.map((list) => list[list.length - 1].created));
  const rows = new Map(lists.flat().map((r) => [`${r.name}/${r.identifier}`, r]));
  return { rows: [...rows.values()].filter((r) => r.created >= from).sort((a, b) => b.created - a.created), more: full.length > 0 };
}

export async function feed(q: FeedQuery): Promise<FeedPage> {
  const limit = Math.min(Math.max(q.limit ?? 24, 1), 60);
  const names = (q.names || []).filter(Boolean);
  if (q.names && !names.length) return { items: [], nextBefore: null };
  const categories = q.categories ?? [];
  const searches = categories.length ? genreSearches(categories) : [{}];
  const out: VideoCard[] = [];
  const seenChannels = new Set<string>();
  let before = q.before;
  let exhausted = false;
  let want = Math.max(limit + 8, 24) * (q.mix ? 3 : 1);
  for (let round = 0; round < 5 && out.length < limit; round++) {
    const { rows, more } = await newestOf(searches as ReturnType<typeof genreSearches>, {
      service: 'DOCUMENT',
      identifier: VIDEO_PREFIX,
      query: q.query?.trim() || undefined,
      name: names.length ? names : undefined,
      exactmatchnames: names.length ? true : undefined,
      includemetadata: true,
      reverse: true,
      limit: want,
      before,
    });
    if (!rows.length) {
      exhausted = true;
      break;
    }
    let used = 0;
    let other = 0;
    for (const r of rows) {
      used++;
      // Tiny resources are Q-Tube "deleted" placeholders; only metadata docs describe videos.
      if (r.size <= 64 || !r.identifier.endsWith('_metadata')) continue;
      // An old code can stand for two categories, and a movie's "Documentaries" is no video's.
      if (categories.length && !inEveryGenre(filedFromHeader(r.metadata?.description), categories)) {
        other++;
        continue;
      }
      if (q.mix) {
        const k = r.name.toLowerCase();
        if (seenChannels.has(k)) continue;
        seenChannels.add(k);
      }
      out.push(cardFromRow(r));
      if (out.length >= limit) break;
    }
    // The next page starts after the last row looked at: the ones left over here are its first.
    before = rows[used - 1].created;
    if (used === rows.length && !more) {
      exhausted = true;
      break;
    }
    // Mostly others: the next round looks further at once.
    want = other > rows.length / 2 ? Math.min(want * 3, ROWS_MAX) : Math.max(limit - out.length + 8, 24) * (q.mix ? 3 : 1);
  }
  // None here yet, with more to look through: the next page goes on from the last row.
  return { items: out, nextBefore: exhausted ? null : (before ?? null) };
}

export function cardFromRow(r: SearchRow): VideoCard {
  const metadataId = r.identifier;
  const title = r.metadata?.title?.trim() || prettyTitle(metadataId);
  // Remember the listing's title: history and Watch later show it before the card loads.
  titleHints.set(`${r.name}/${metadataId}`, title);
  return {
    name: r.name,
    identifier: videoIdOf(metadataId),
    metadataId,
    title,
    created: r.created,
    updated: r.updated,
    ...parseCategoryHeader(r.metadata?.description),
    size: r.size,
  };
}
const titleHints = new Lru<string, string>(3000);
export const titleHint = (name: string, metadataId: string) => titleHints.get(`${name}/${metadataId}`);

// ================================================================ metadata documents

interface MetaDoc {
  title?: string;
  fullDescription?: string;
  htmlDescription?: string;
  description?: string;
  videoImage?: string;
  extracts?: string[];
  videoReference?: { name: string; identifier: string; service: string };
  commentsId?: string;
  category?: number | string;
  subcategory?: number | string;
  duration?: number;
  fileSize?: number;
  videoType?: string;
}

/** What is kept of a metadata document in IndexedDB (poster and frames as data: URLs). */
interface MetaRecord {
  v: number;
  title: string;
  description: string;
  htmlDescription?: string;
  category: number | null;
  subcategory: number | null;
  duration: number | null;
  fileSize: number | null;
  commentsId?: string;
  videoType?: string;
  videoRef: { name: string; identifier: string; service: string };
  poster: string | null;
  extracts: number;
  raw: Record<string, unknown>;
}

const RECORD_VERSION = 4;
const metaMem = new Lru<string, MetaRecord>(400);
const metaInflight = new Map<string, Promise<MetaRecord | null>>();
const docSlot = limiter(6);
const posterUrls = new Lru<string, string>(800);
/** When each document was fetched from the network in this session: newest version as of then. */
const fetchedNow = new Map<string, number>();

async function fetchDoc(name: string, metadataId: string): Promise<MetaRecord | null> {
  let text: string;
  const asked = Date.now();
  try {
    text = await docSlot(async () => {
      const res = await request(`/arbitrary/DOCUMENT/${enc(name)}/${enc(metadataId)}`, 60_000);
      if (!res.ok) throw new HttpError(res.status, `The node answered ${res.status}.`);
      return res.text();
    });
  } catch (err) {
    if (err instanceof HttpError) return null;
    throw err;
  }
  // The placeholder its publisher put over it: deleted (a slow or missing body is not).
  if (isGoneText(text)) {
    markGone(name, metadataId);
    return null;
  }
  let doc: MetaDoc;
  try {
    doc = JSON.parse(text) as MetaDoc;
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object' || !('title' in doc || 'videoReference' in doc)) return null;
  const extracts = (Array.isArray(doc.extracts) ? doc.extracts : []).filter((x) => typeof x === 'string' && x.startsWith('data:image')).slice(0, 6);
  const num = (v: unknown) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { videoImage: _poster, extracts: _x, ...raw } = doc as MetaDoc & Record<string, unknown>;
  // The original editor cut fullDescription to 150 characters on one line; its whole text, line
  // breaks included, is in htmlDescription. LinQ and the new editor keep the whole text in both.
  // A tie goes to the HTML text: a short text from the original editor is as long in both, with
  // its line breaks (and so its chapters) only in the HTML.
  const fullText = String(doc.fullDescription || '');
  const htmlText = doc.htmlDescription ? htmlToPlainText(String(doc.htmlDescription)) : '';
  const rec: MetaRecord = {
    v: RECORD_VERSION,
    title: String(doc.title || prettyTitle(metadataId)),
    description: (htmlText.length >= fullText.length ? htmlText : fullText) || String(doc.description || ''),
    htmlDescription: doc.htmlDescription,
    category: num(doc.category),
    subcategory: num(doc.subcategory),
    duration: Number(doc.duration) || null,
    fileSize: Number(doc.fileSize) || null,
    commentsId: doc.commentsId,
    videoType: doc.videoType,
    videoRef: doc.videoReference?.identifier ? doc.videoReference : { name, identifier: videoIdOf(metadataId), service: 'VIDEO' },
    poster: typeof doc.videoImage === 'string' && doc.videoImage.startsWith('data:image') ? doc.videoImage : null,
    extracts: extracts.length,
    raw,
  };
  const key = `${name}/${metadataId}`;
  fetchedNow.set(key, asked);
  void idb.set(`m:${key}`, rec);
  if (extracts.length) void idb.set(`x:${key}`, extracts);
  else void idb.del(`x:${key}`);
  logText(name, metadataId, rec);
  return rec;
}

/** A release year as Subscreen reads it: a whole number from 1888 to next year. */
function validYear(v: unknown): number | null {
  const y = Number(v);
  return Number.isInteger(y) && y >= 1888 && y <= new Date().getFullYear() + 1 ? y : null;
}
const finiteOrNull = (v: unknown): number | null => (v === '' || v == null || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Keep the listing's words for deep search (textLog.ts). */
function logText(name: string, metadataId: string, rec: MetaRecord): void {
  rememberMeta(name, metadataId, {
    t: rec.title,
    d: rec.description.slice(0, textDescriptionMax()),
    dur: rec.duration,
    cat: rec.category,
    sub: rec.subcategory,
    genres: filedFrom(rec.raw).genres ?? undefined,
    year: validYear(rec.raw.year),
    u: Date.now(),
  });
}

/** A video's metadata: memory, then IndexedDB, then the network (once, however many ask). */
export function loadMeta(name: string, metadataId: string, opts: { fresh?: boolean } = {}): Promise<MetaRecord | null> {
  const key = `${name}/${metadataId}`;
  // Deleted by its publisher: what was kept of it is not shown again.
  if (isGone(name, metadataId)) return Promise.resolve(null);
  if (!opts.fresh) {
    const hit = metaMem.get(key);
    if (hit) return Promise.resolve(hit);
  }
  let p = metaInflight.get(key);
  if (!p) {
    p = (async () => {
      if (!opts.fresh) {
        const disk = await idb.get<MetaRecord>(`m:${key}`);
        if (disk && disk.v === RECORD_VERSION) {
          logText(name, metadataId, disk);
          return disk;
        }
      }
      return fetchDoc(name, metadataId);
    })()
      .then((rec) => {
        if (!rec || isGone(name, metadataId)) return null;
        metaMem.set(key, rec);
        return rec;
      })
      .finally(() => metaInflight.delete(key));
    metaInflight.set(key, p);
  }
  return p;
}

/** A listing's details for its card; throws while the node has none (a 404 can mean "not fetched yet"), so that is not kept as the answer. */
async function listed(name: string, metadataId: string): Promise<MetaRecord> {
  const rec = await loadMeta(name, metadataId);
  if (!rec && isGone(name, metadataId)) throw new GoneError();
  if (!rec) throw new Error('The node does not have this listing yet.');
  return rec;
}

/** Card details (title, duration, category) for a visible thumbnail. */
export async function card(name: string, metadataId: string): Promise<CardMeta> {
  const rec = await listed(name, metadataId);
  return { title: rec.title, duration: rec.duration, year: validYear(rec.raw.year), ...filedFrom(rec.raw), category: rec.category, extracts: rec.extracts };
}

/** The poster as an object URL (null when the video has none). */
export async function poster(name: string, metadataId: string): Promise<string | null> {
  const key = `${name}/${metadataId}`;
  const hit = posterUrls.get(key);
  if (hit) return hit;
  const url = dataUrlToObjectUrl((await listed(name, metadataId)).poster);
  if (url) posterUrls.set(key, url);
  return url;
}

const extractMem = new Lru<string, string[]>(60);
/** Preview frames (object URLs), from IndexedDB or the metadata document. */
export async function extracts(name: string, metadataId: string): Promise<string[]> {
  const key = `${name}/${metadataId}`;
  const hit = extractMem.get(key);
  if (hit) return hit;
  let list = await idb.get<string[]>(`x:${key}`);
  if (!list) {
    const rec = await loadMeta(name, metadataId);
    if (rec?.extracts) list = (await idb.get<string[]>(`x:${key}`)) ?? [];
  }
  const urls = (list ?? []).map((d) => dataUrlToObjectUrl(d)).filter((u): u is string => Boolean(u));
  extractMem.set(key, urls);
  return urls;
}

export async function video(name: string, identifier: string): Promise<VideoDetail> {
  const metadataId = metaIdOf(identifier);
  if (isGone(name, metadataId)) throw new GoneError();
  // The search matches the name in any case; the row has it as published.
  const [rec, row] = await Promise.all([
    loadMeta(name, metadataId),
    search({ service: 'DOCUMENT', identifier: metadataId, name, exactmatchnames: true, limit: 1 })
      .then((r) => r.find((x) => x.identifier === metadataId))
      .catch(() => undefined),
  ]);
  // A deleted listing's row is the placeholder's few bytes (gone.ts has seen it too).
  if ((row && row.size <= 64) || isGone(name, metadataId)) throw new GoneError();
  let meta = rec;
  const key = `${name}/${metadataId}`;
  const stamp = (meta?.raw as { __updated?: number } | undefined)?.__updated;
  if (meta && row?.updated && stamp !== row.updated) {
    // Edited since it was cached: fetch the new version, unless this session did well after the
    // edit (right after one, a node can still give the old text).
    const fresh = (fetchedNow.get(key) ?? 0) > row.updated + 120_000 ? meta : await loadMeta(name, metadataId, { fresh: true }).catch(() => null);
    if (fresh) {
      // Read that soon after the edit it shows, but does not count as the new version for good.
      if ((fetchedNow.get(key) ?? 0) > row.updated + 120_000) {
        (fresh.raw as { __updated?: number }).__updated = row.updated;
        void idb.set(`m:${key}`, fresh);
      }
      if (fresh !== meta) posterUrls.delete(key);
      meta = fresh;
    }
  }
  if (!meta) throw new Error(row ? 'This video’s details are not available from the network right now.' : 'This video could not be found.');
  const sourceUrl = /Source:\s*(https:\/\/[^\s<>"]+)/.exec(meta.description)?.[1] ?? null;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { __updated: _u, ...raw } = meta.raw as Record<string, unknown>;
  const rowName = row?.name ?? name;
  const self = { name: rowName.toLowerCase(), identifier: metadataId };
  const watchNext = parseWatchNext(raw.watchNext).filter((p) => !(p.name.toLowerCase() === self.name && p.identifier === self.identifier));
  return {
    name,
    identifier: meta.videoRef.identifier || videoIdOf(metadataId),
    metadataId,
    title: meta.title,
    description: meta.description,
    htmlDescription: meta.htmlDescription,
    category: meta.category,
    subcategory: meta.subcategory,
    genres: filedFrom(raw).genres,
    duration: meta.duration,
    fileSize: meta.fileSize,
    created: row?.created ?? null,
    updated: row?.updated ?? null,
    commentsId: meta.commentsId,
    videoType: meta.videoType,
    extracts: meta.extracts,
    sourceUrl,
    raw,
    videoRef: meta.videoRef,
    year: validYear(raw.year),
    quality: finiteOrNull(raw.quality),
    watchNext,
    rowName,
  };
}

// ================================================================ playback

/** Where the node is with a file; `build` asks it to fetch and assemble it. */
export async function status(service: string, name: string, identifier: string, build = true, lane: Lane = 'page'): Promise<ResourceStatus> {
  return getJson<ResourceStatus>(`/arbitrary/resource/status/${service}/${enc(name)}/${enc(identifier)}${build ? '?build=true' : ''}`, 15_000, lane);
}

const building = new Map<string, Promise<ResourceStatus>>();
/**
 * Ask the node to build a resource. A status with `build=true` can take 10 s or more while
 * the node fetches, so it runs on the side (one at a time per resource) and the polling
 * uses the plain status, which answers in about half a second.
 */
export function buildStatus(service: string, name: string, identifier: string): Promise<ResourceStatus> {
  const k = `${service}/${name}/${identifier}`;
  let p = building.get(k);
  if (!p) {
    p = status(service, name, identifier, true).finally(() => building.delete(k));
    building.set(k, p);
  }
  return p;
}

/** Statuses after which asking again does not help. */
const CANNOT_HAVE = new Set(['NOT_PUBLISHED', 'BUILD_FAILED', 'UNSUPPORTED', 'BLOCKED']);

/** Resolves when the page is shown again (or the wait is called off). */
function whenShown(signal?: AbortSignal): Promise<void> {
  return new Promise((res) => {
    const done = () => {
      document.removeEventListener('visibilitychange', onChange);
      signal?.removeEventListener('abort', done);
      res();
    };
    const onChange = () => {
      if (!document.hidden) done();
    };
    if (!document.hidden || signal?.aborted) return res();
    document.addEventListener('visibilitychange', onChange);
    signal?.addEventListener('abort', done, { once: true });
  });
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res) => {
    if (signal?.aborted) return res();
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener('abort', done);
      res();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** The node takes a new fetch request for a file at most every 15 s; asking more often adds nothing. */
const BUILD_EVERY = 15_000;

/**
 * Have the node fetch a file and assemble it; resolves true once it is READY, false when the
 * node says it cannot be had or `timeoutMs` runs out. The plain status answers fast; the build
 * request (one at a time, on the side) is what makes the node fetch, so it is repeated until
 * READY. Nothing is asked while the page is hidden, and that time does not count.
 * `background`: for checks nobody is waiting on. One request at a time, in the background lane
 * (lib/core.ts), the build request at most every 15 s, and every 3 s after `slowAfterMs`.
 */
export async function waitForResource(
  service: string,
  name: string,
  identifier: string,
  opts: { timeoutMs: number; signal?: AbortSignal; onProgress?: (pct: number) => void; slowAfterMs?: number; background?: boolean }
): Promise<boolean> {
  const { signal, background } = opts;
  let spent = 0;
  let last = Date.now();
  let builtAt = -Infinity;
  while (!signal?.aborted) {
    if (document.hidden) {
      await whenShown(signal);
      last = Date.now();
      continue;
    }
    let busy = false;
    try {
      if (background) {
        // The plain status first (fast); the build request, awaited, only when it is due.
        let s = await status(service, name, identifier, false, 'background');
        if (s.status !== 'READY' && Date.now() - builtAt >= BUILD_EVERY) {
          builtAt = Date.now();
          s = await status(service, name, identifier, true, 'background');
          if (CANNOT_HAVE.has(s.status)) return false;
        }
        if (s.status === 'READY') return true;
        busy = s.status === 'DOWNLOADED' || s.status === 'BUILDING';
      } else {
        const s = await status(service, name, identifier, false);
        if (s.status === 'READY') return true;
        if (CANNOT_HAVE.has(s.status)) {
          const built = await buildStatus(service, name, identifier);
          if (built.status === 'READY') return true;
          if (CANNOT_HAVE.has(built.status)) return false;
        } else {
          void buildStatus(service, name, identifier).catch(() => undefined);
        }
        if (typeof s.percentLoaded === 'number') opts.onProgress?.(s.percentLoaded);
        // Fetched and being put together: READY is a moment away.
        busy = s.status === 'DOWNLOADED' || s.status === 'BUILDING';
      }
    } catch {
      /* the node is busy: ask again */
    }
    const t = Date.now();
    if (!document.hidden) spent += t - last;
    last = t;
    if (spent >= opts.timeoutMs || signal?.aborted) return false;
    await pause(busy ? 250 : opts.slowAfterMs && spent > opts.slowAfterMs ? 3000 : 1000, signal);
    const t2 = Date.now();
    if (!document.hidden) spent += t2 - last;
    last = t2;
  }
  return false;
}

const kicked = new Set<string>();
/** Ask the node to start downloading a file in the background (once per session). */
export function startDownload(service: string, name: string, identifier: string): void {
  const k = `${service}/${name}/${identifier}`;
  if (kicked.has(k)) return;
  kicked.add(k);
  void request(resourceUrl(service, name, identifier, { async: true }), 30_000)
    .then((r) => r.body?.cancel()) // only the kick matters, never the bytes
    .catch(() => kicked.delete(k));
}

const warmed = new Set<string>();
/** Have the node fetch a video ahead of time (the next one while this one plays). */
export async function warmVideo(ref: { service: string; name: string; identifier: string }): Promise<void> {
  const k = `${ref.service}/${ref.name}/${ref.identifier}`;
  if (warmed.has(k)) return;
  warmed.add(k);
  try {
    const s = await status(ref.service, ref.name, ref.identifier, true);
    if (s.status !== 'READY' && s.status !== 'NOT_PUBLISHED') startDownload(ref.service, ref.name, ref.identifier);
  } catch {
    warmed.delete(k);
  }
}

export const videoSrc = (ref: { name: string; identifier: string; service?: string }) => resourceUrl(ref.service || 'VIDEO', ref.name, ref.identifier);

// ================================================================ channels

const nameDataCache = new Lru<string, Promise<{ name: string; owner: string; registered?: number } | null>>(400);
export function nameData(name: string) {
  const k = name.toLowerCase();
  let p = nameDataCache.get(k);
  if (!p) {
    p = getJson<{ name: string; owner: string; registered?: number }>(`/names/${enc(name)}`).catch(() => null);
    nameDataCache.set(k, p);
  }
  return p;
}

/** A name's owner for checking Super Likes: kept on this device for a day (payments use nameData). */
export async function ownerForCheck(name: string): Promise<string | null> {
  const key = `own:${name.toLowerCase()}`;
  const hit = await idb.get<{ owner: string; at: number }>(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.owner;
  const owner = (await nameData(name))?.owner ?? null;
  if (owner) void idb.set(key, { owner, at: Date.now() });
  return owner;
}

/**
 * A channel's description as plain text: classic Q-Tube's `{"htmlDescription": "…"}` (a few older
 * ones have `description`). A removed one (body `D`), an empty one or anything else is null.
 */
export function parseChannelDescription(text: string | null | undefined): string | null {
  const body = String(text ?? '').trim();
  if (!body || body === 'D' || body === 'RA==') return null;
  let j: unknown;
  try {
    j = JSON.parse(body);
  } catch {
    // Not JSON: an old plain-text description (never a broken JSON object).
    return body.startsWith('{') || body.startsWith('[') ? null : body;
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as { description?: unknown; htmlDescription?: unknown; deleted?: unknown };
  if (o.deleted === true) return null;
  const plain = typeof o.description === 'string' ? o.description.trim() : '';
  if (plain) return plain;
  const html = typeof o.htmlDescription === 'string' ? htmlToPlainText(o.htmlDescription) : '';
  return html || null;
}

export async function channelDescription(name: string): Promise<string | null> {
  const text = await getText(`/arbitrary/DOCUMENT/${enc(name)}/${CHANNEL_DESCRIPTION_ID}`, 10_000).catch(() => null);
  return parseChannelDescription(text);
}

/** The same for editing it: a node that gives no answer is an error, not an empty description. */
export async function channelDescriptionToEdit(name: string): Promise<string> {
  const res = await request(`/arbitrary/DOCUMENT/${enc(name)}/${CHANNEL_DESCRIPTION_ID}`, 15_000);
  if (res.ok) return parseChannelDescription(await res.text()) ?? '';
  if (res.status === 404) return '';
  throw new HttpError(res.status, `The node answered ${res.status}.`);
}

/**
 * Save a channel's description in classic Q-Tube's format exactly (`{"htmlDescription": "<p>…</p>"}`,
 * no QDN title, description or file name), under that channel's own name. Empty text removes it
 * (the body `D`, as classic's Delete). Resolves false when the text is unchanged (nothing is published).
 */
export async function saveChannelDescription(name: string, text: string): Promise<boolean> {
  const own = session?.names.find((n) => n.toLowerCase() === name.toLowerCase());
  if (!own || !isMine(name)) throw new Error(`“${name}” is not one of your names.`);
  const next = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  const current = await getText(`/arbitrary/DOCUMENT/${enc(own)}/${CHANNEL_DESCRIPTION_ID}`, 10_000);
  if ((parseChannelDescription(current) ?? '') === next) return false;
  const { descriptionHtml } = await import('./publishVideo');
  const data64 = next ? toBase64(JSON.stringify({ htmlDescription: descriptionHtml(next) })) : DELETED_DATA64;
  await publish({ name: own, service: 'DOCUMENT', identifier: CHANNEL_DESCRIPTION_ID, data64 });
  return true;
}

export async function channel(name: string): Promise<ChannelInfo> {
  const [data, description, followed, subs] = await Promise.all([nameData(name), channelDescription(name), followedNames().catch(() => [] as string[]), subscriptions()]);
  const lower = name.toLowerCase();
  return {
    name: data?.name || name,
    owner: data?.owner ?? null,
    registered: data?.registered ?? null,
    isMine: Boolean(session && data?.owner === session.address),
    description,
    followed: followed.some((n) => n.toLowerCase() === lower),
    subscribed: subs.some((n) => n.toLowerCase() === lower),
  };
}

/** Names this node follows (it hosts their data). */
export async function followedNames(): Promise<string[]> {
  const r = await qr<string[]>({ action: 'GET_LIST_ITEMS', list_name: 'followedNames' });
  return Array.isArray(r) ? r : [];
}

export async function setFollow(name: string, follow: boolean): Promise<void> {
  if (follow) await qr({ action: 'ADD_LIST_ITEMS', list_name: 'followedNames', items: [name] });
  else await qr({ action: 'DELETE_LIST_ITEM', list_name: 'followedNames', items: [name] });
}

/** Channels whose videos you want on your Subscriptions page (per account; synced across devices by sync.ts). */
interface LegacySubscription {
  userName: string;
  subscriberName: string;
}
const keyFor = (address: string | null | undefined, key: string) => `${address || 'anonymous'}/${key}`;
/** For the account signed in now. Read once per change: it can be another one by the time the change is written. */
const scoped = (key: string) => keyFor(session?.address, key);

export async function subscriptions(): Promise<string[]> {
  const list = (await legacy.get<LegacySubscription[]>(scoped('subscriptions'))) ?? [];
  return [...new Set(list.map((s) => s.subscriberName).filter(Boolean))];
}

/** Saved on this device at once and to QDN a moment later (see sync.ts). */
export function setSubscribed(name: string, on: boolean): Promise<string[]> {
  return sync.setSubscribed(name, on);
}

// ================================================================ playlists

/**
 * How many videos a playlist's QDN header lists (`**category:C;subcategory:S;c:<code>;…**`; classic
 * lists at most 10, so 10 means "10 or more"). Null when the header cannot tell: none, no codes,
 * cut by the node (no closing `**`), or damaged by the classic editor (text glued to a code, so
 * more codes follow the header).
 */
export function playlistHeaderCount(description: string | null | undefined): number | null {
  const d = String(description || '');
  const m = /^\*\*([\s\S]*?)\*\*/.exec(d);
  if (!m) return null;
  const rest = d.slice(m[0].length);
  if (/(^|;)c:/.test(rest)) return null;
  return (m[1].match(/(?:^|;)c:[^;]*/g) ?? []).length || null;
}

function playlistRows(q: { query?: string; names?: string[]; limit?: number; offset?: number }): Promise<SearchRow[]> {
  const names = (q.names || []).filter(Boolean);
  return search({
    service: 'PLAYLIST',
    identifier: PLAYLIST_PREFIX,
    query: q.query?.trim() || undefined,
    name: names.length ? names : undefined,
    exactmatchnames: names.length ? true : undefined,
    includemetadata: true,
    reverse: true,
    limit: q.limit ?? 24,
    offset: q.offset ?? 0,
  });
}

function playlistCard(r: SearchRow): PlaylistCard {
  const qdnTitle = r.metadata?.title?.trim() || '';
  return {
    name: r.name,
    identifier: r.identifier,
    title: qdnTitle || prettyTitle(r.identifier.replace(PLAYLIST_PREFIX, '').replace(/_metadata$/, '')),
    created: r.created,
    updated: r.updated,
    count: playlistHeaderCount(r.metadata?.description),
    // QDN titles are cut to 50 characters: the playlist's own title is the whole one.
    titleGuessed: !qdnTitle || qdnTitle.length >= 50,
    ...parseCategoryHeader(r.metadata?.description),
  };
}

export async function playlists(q: { query?: string; names?: string[]; limit?: number; offset?: number }): Promise<PlaylistCard[]> {
  return (await playlistRows(q)).filter((r) => r.size > 64).map(playlistCard);
}

/** One page of playlists, newest first: `next` is the offset of the next page, null after the last one. */
export async function playlistPage(q: { query?: string; names?: string[]; limit: number; offset: number }): Promise<{ items: PlaylistCard[]; next: number | null }> {
  const rows = await playlistRows(q);
  return { items: rows.filter((r) => r.size > 64).map(playlistCard), next: rows.length < q.limit ? null : q.offset + rows.length };
}

/** The title a playlist card shows: the QDN one, or the playlist's own once read when that is missing or cut. */
export function playlistCardTitle(card: PlaylistCard, summary?: PlaylistSummary | null): string {
  return card.titleGuessed && summary?.title ? summary.title : card.title;
}

type PlaylistBody = Record<string, unknown> & { videos?: unknown };

/** A playlist's body; `removed` when it is a deleted placeholder ("D"). */
async function playlistBody(name: string, identifier: string): Promise<{ doc: PlaylistBody | null; removed: boolean }> {
  const res = await request(`/arbitrary/PLAYLIST/${enc(name)}/${enc(identifier)}`, 45_000);
  if (!res.ok) throw new HttpError(res.status, res.status === 404 ? 'This playlist could not be found.' : `The node answered ${res.status}.`);
  const text = (await res.text()).trim();
  if (!text || text === 'D' || text === 'RA==') return { doc: null, removed: true };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('This playlist could not be read.');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('This playlist could not be read.');
  if ((doc as { deleted?: unknown }).deleted === true) return { doc: null, removed: true };
  return { doc: doc as PlaylistBody, removed: false };
}

const EPISODE_KINDS = new Set(['episode', 'chapter', 'part']);
const finiteOrUndef = (v: unknown): number | undefined => finiteOrNull(v) ?? undefined;
const textOrUndef = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);

/** One entry of a playlist body (Subscreen's parseVideoRef checks), or null when it names no video. */
function playlistItem(e: unknown): PlaylistItem | null {
  if (!e || typeof e !== 'object') return null;
  const v = e as Record<string, unknown>;
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  const ident = typeof v.identifier === 'string' ? v.identifier.trim() : '';
  if (!name || !ident) return null;
  const metadataId = metaIdOf(ident);
  const item: PlaylistItem = { name, metadataId, identifier: videoIdOf(ident), title: '' };
  const season = finiteOrUndef(v.season);
  if (season !== undefined) item.season = season;
  const episode = finiteOrUndef(v.episode);
  if (episode !== undefined) item.episode = episode;
  const episodeTitle = textOrUndef(v.episodeTitle, 300);
  if (episodeTitle) item.episodeTitle = episodeTitle;
  if (typeof v.episodeKind === 'string' && EPISODE_KINDS.has(v.episodeKind)) item.episodeKind = v.episodeKind as PlaylistItem['episodeKind'];
  const label = textOrUndef(v.label, 300);
  if (label) item.label = label;
  const order = finiteOrUndef(v.order);
  if (order !== undefined) item.order = order;
  const code = textOrUndef(v.code, 64);
  if (code) item.code = code;
  const duration = finiteOrUndef(v.duration);
  if (duration !== undefined && duration > 0) item.duration = duration;
  const playlistTitle = textOrUndef(v.playlistTitle, 300);
  if (playlistTitle) item.playlistTitle = playlistTitle;
  // The playlist's own name for the entry first, then what Q-Tube already knows, then the identifier.
  item.title = item.label || item.episodeTitle || item.playlistTitle || titleHint(name, metadataId) || prettyTitle(ident);
  return item;
}

const playlistItems = (doc: PlaylistBody | null): PlaylistItem[] =>
  (Array.isArray(doc?.videos) ? doc.videos : [])
    .slice(0, 1000)
    .map(playlistItem)
    .filter((x): x is PlaylistItem => x !== null);

export async function playlist(name: string, identifier: string): Promise<Playlist> {
  const [{ doc, removed }, row] = await Promise.all([
    playlistBody(name, identifier),
    search({ service: 'PLAYLIST', identifier, name, exactmatchnames: true, limit: 1 })
      .then((r) => r[0])
      .catch(() => undefined),
  ]);
  const num = (v: unknown) => finiteOrNull(v);
  return {
    name,
    identifier,
    title: String(doc?.title || row?.metadata?.title || 'Playlist'),
    description: String(doc?.description || (typeof doc?.htmlDescription === 'string' ? htmlToPlainText(doc.htmlDescription) : '')),
    image: typeof doc?.image === 'string' && doc.image.startsWith('data:image') ? doc.image : null,
    created: row?.created ?? null,
    videos: playlistItems(doc),
    raw: (doc ?? {}) as Record<string, unknown>,
    removed: removed || undefined,
    category: num(doc?.category),
    subcategory: num(doc?.subcategory),
    genres: filedFrom((doc ?? {}) as Record<string, unknown>).genres,
    year: validYear(doc?.year),
    commentsId: typeof doc?.commentsId === 'string' && doc.commentsId ? doc.commentsId : undefined,
  };
}

/** What is kept of a playlist summary on this device (the cover as a small data: URL). */
interface SummaryRecord {
  stamp: number;
  s: Omit<PlaylistSummary, 'image'>;
  cover: string | null;
  /** Its videos, so those their publishers deleted are left out of the count and the picture. */
  refs?: { name: string; metadataId: string }[];
}
const summaryMem = new Lru<string, PlaylistSummary>(300);
const summarySlot = limiter(3);
const COVER_MAX = 480;

/** A data: image URL as a webp of at most 480 px on its longer side (small ones stay as they are). */
async function smallCover(dataUrl: string): Promise<string | null> {
  if (dataUrl.length < 60_000) return dataUrl;
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: m[1] }));
    const scale = Math.min(1, COVER_MAX / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!out) return dataUrl;
    return await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(out);
    });
  } catch {
    return null;
  }
}

/** What is kept of a playlist: from one read of it, until it changes (`stamp` = its `updated`, else `created`). */
async function summaryRecord(name: string, identifier: string, stamp: number): Promise<SummaryRecord> {
  const key = `${name}/${identifier}`;
  const kept = await idb.get<SummaryRecord>(`pl:${key}`);
  if (kept && kept.stamp === stamp && Array.isArray(kept.refs)) return kept;
  return summarySlot(async () => {
    const { doc, removed } = await playlistBody(name, identifier);
    const items = playlistItems(doc);
    const category = finiteOrNull(doc?.category);
    const seasons = new Set(items.map((i) => i.season).filter((x) => x !== undefined)).size;
    const episodic = items.some((i) => i.season !== undefined || i.episode !== undefined);
    const kind: PlaylistSummary['kind'] = episodic || category === 2 ? 'series' : category === 1 && items.some((i) => i.label) ? 'collection' : 'playlist';
    const image = typeof doc?.image === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(doc.image) ? doc.image : null;
    const r: SummaryRecord = {
      stamp,
      s: {
        title: String(doc?.title || '').trim(),
        count: items.length,
        totalSec: Math.round(items.reduce((n, i) => n + (i.duration ?? 0), 0)),
        description: String(doc?.description || (typeof doc?.htmlDescription === 'string' ? htmlToPlainText(doc.htmlDescription) : '')).slice(0, 2000),
        first: items[0] ? { name: items[0].name, metadataId: items[0].metadataId } : null,
        kind,
        seasons,
        year: validYear(doc?.year),
        removed: removed || undefined,
      },
      cover: image ? await smallCover(image) : null,
      refs: items.slice(0, 2000).map((i) => ({ name: i.name, metadataId: i.metadataId })),
    };
    void idb.set(`pl:${key}`, r);
    return r;
  });
}

/** The videos a playlist lists, deleted ones too. */
export const playlistVideos = async (name: string, identifier: string, stamp: number): Promise<{ name: string; metadataId: string }[]> => (await summaryRecord(name, identifier, stamp)).refs ?? [];

/**
 * A playlist card's picture, exact count, length and kind, from one read of the playlist; kept on
 * this device until the playlist changes (`stamp` = its `updated`, else `created`). The cover is
 * the playlist's picture, else the first video's poster.
 */
export async function playlistSummary(name: string, identifier: string, stamp: number): Promise<PlaylistSummary> {
  const memKey = `${name}/${identifier}/${stamp}`;
  const hit = summaryMem.get(memKey);
  if (hit) return hit;
  const rec = await summaryRecord(name, identifier, stamp);
  // Without the videos their publishers deleted: the count, and the first one's picture (asked
  // about before its kept picture is shown, when no answer showed it lately).
  const refs = rec.refs ?? [];
  const playable = () => refs.filter((r) => !isGone(r.name, r.metadataId));
  let left = playable();
  if (!rec.cover && left[0]) {
    await checkGone(left[0].name, left[0].metadataId);
    left = playable();
  }
  const first = left[0] ? { name: left[0].name, metadataId: left[0].metadataId } : refs.length ? null : rec.s.first;
  const count = refs.length ? rec.s.count - (refs.length - left.length) : rec.s.count;
  let image = rec.cover ? dataUrlToObjectUrl(rec.cover) : null;
  let late = false;
  if (!image && first) image = await poster(first.name, first.metadataId).catch(() => ((late = true), null));
  const out: PlaylistSummary = { ...rec.s, count, first, image };
  // Without its first video's picture yet: not kept, so the next look asks again.
  if (!late) summaryMem.set(memKey, out);
  return out;
}

// A change to a playlist reads its list, changes it and publishes the whole list again. Two things
// would lose a change: a second change that starts before the first is published, and a node that
// still answers with the old list for a while after it. So changes to one playlist wait for each
// other, and what this session published is kept until the node has it.
const playlistTails = new Map<string, Promise<unknown>>();
const playlistKeyOf = (name: string, identifier: string) => `${name.toLowerCase()}/${identifier}`;

/** Run `job` (read, change and publish a playlist) once the changes to that playlist before it are done or failed. */
export function inPlaylistOrder<T>(name: string, identifier: string, job: () => Promise<T>): Promise<T> {
  const key = playlistKeyOf(name, identifier);
  const run = (playlistTails.get(key) ?? Promise.resolve()).then(job);
  const tail = run.then(
    () => {},
    () => {},
  );
  playlistTails.set(key, tail);
  void tail.then(() => playlistTails.get(key) === tail && playlistTails.delete(key));
  return run;
}

/** Per playlist: what this session published (`doc` null: deleted) and the marks of the older bodies the node may still answer with. */
const playlistSent = new Map<string, { doc: PlaylistBody | null; title: string | null; description: string | null; mark: string; older: Set<string> }>();
/** The marks of the bodies read since the last publish. */
const playlistReads = new Map<string, Set<string>>();

/** Tells versions of one playlist's body apart. */
function bodyMark(doc: PlaylistBody | null): string {
  if (!doc) return 'D';
  const text = JSON.stringify(doc);
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

/** Remember what was just published over a playlist: it counts until the node answers with it, or with a newer one. */
export function rememberPlaylist(name: string, identifier: string, doc: Record<string, unknown> | null, qdn?: { title: string; description: string }): void {
  const key = playlistKeyOf(name, identifier);
  const last = playlistSent.get(key);
  const mark = bodyMark(doc);
  const older = new Set([...(last ? [...last.older, last.mark] : []), ...(playlistReads.get(key) ?? [])]);
  older.delete(mark);
  playlistSent.set(key, { doc, title: qdn?.title ?? null, description: qdn?.description ?? null, mark, older });
  playlistReads.delete(key);
}

/** A playlist's body as published now, this session's own publish included (no cache), also when the node has no copy (`remembered`). */
export async function playlistBodyNow(name: string, identifier: string): Promise<{ doc: Record<string, unknown> | null; removed: boolean; remembered?: boolean }> {
  const key = playlistKeyOf(name, identifier);
  let read: { doc: PlaylistBody | null; removed: boolean };
  try {
    read = await playlistBody(name, identifier);
  } catch (e) {
    // A playlist made a moment ago: the node may not have it yet.
    const sent = playlistSent.get(key);
    if (sent && e instanceof HttpError && e.status === 404) return { doc: sent.doc, removed: !sent.doc, remembered: true };
    throw e;
  }
  const mark = bodyMark(read.doc);
  const sent = playlistSent.get(key);
  if (sent?.older.has(mark)) return { doc: sent.doc, removed: !sent.doc };
  const reads = playlistReads.get(key);
  if (reads) reads.add(mark);
  else playlistReads.set(key, new Set([mark]));
  return read;
}

/** A playlist's body and search row as published now (no cache): what the editor and Save to playlist change. */
export async function playlistSource(name: string, identifier: string): Promise<PlaylistSource> {
  const [{ doc, removed, remembered }, details, row] = await Promise.all([
    playlistBodyNow(name, identifier),
    detailsOf({ service: 'PLAYLIST', name, identifier }).catch(() => null),
    search({ service: 'PLAYLIST', identifier, name, exactmatchnames: true, includemetadata: true, limit: 5 })
      .then((rows) => rows.find((r) => r.identifier === identifier && r.name.toLowerCase() === name.toLowerCase()))
      .catch(() => undefined),
  ]);
  // The search row may still be the one from before this session's publish, like the body.
  const sent = playlistSent.get(playlistKeyOf(name, identifier));
  const own = sent?.mark === bodyMark(doc) ? sent : undefined;
  return {
    name: row?.name ?? name,
    identifier,
    doc,
    removed,
    remembered,
    row: row ? { name: row.name, title: own?.title ?? details?.title ?? row.metadata?.title ?? null, description: own?.description ?? details?.description ?? row.metadata?.description ?? null, created: row.created, updated: row.updated ?? null } : null,
  };
}

/** The cached picture, count and kind of a playlist are read again next time (it was just published). */
function forgetPlaylist(name: string, identifier: string): void {
  void idb.del(`pl:${name}/${identifier}`);
}

/** A playlist to publish: its body (`data64` is its JSON) and its QDN title and description (`**category:…;c:<code>;…**` header). */
interface PlaylistToPublish {
  name: string;
  identifier: string;
  title: string;
  description: string;
  data64: string;
  body: Record<string, unknown>;
}

/** The PLAYLIST resource of one of your playlists (`tag1: 'qtube_vid_'`). */
export function playlistToSend(r: PlaylistToPublish) {
  const { name } = asName(r.name);
  if (!r.identifier.startsWith(PLAYLIST_PREFIX)) throw new Error('That is not a Q-Tube playlist.');
  return { action: 'PUBLISH_QDN_RESOURCE' as const, name, service: 'PLAYLIST' as const, identifier: r.identifier, title: r.title, description: r.description, tag1: VIDEO_PREFIX, data64: r.data64 };
}

/** It was published (`name` as in playlistToSend): it counts until the node answers with it. */
export function playlistSentNow(r: PlaylistToPublish): void {
  rememberPlaylist(r.name, r.identifier, r.body, r);
  forgetPlaylist(r.name, r.identifier);
}

/** Publish a playlist (one PLAYLIST resource) under one of your names. The caller builds the body, and runs inside inPlaylistOrder. */
export async function publishPlaylist(r: PlaylistToPublish): Promise<void> {
  const sent = playlistToSend(r);
  await publish(sent);
  playlistSentNow({ ...r, name: sent.name });
}

/** Delete one of your playlists: an empty placeholder (`D`) under its owner, as Q-Tube deletes. The videos stay. */
export async function deletePlaylist(name: string, identifier: string): Promise<void> {
  const own = asName(name);
  if (!identifier.startsWith(PLAYLIST_PREFIX)) throw new Error('That is not a Q-Tube playlist.');
  await publish({ name: own.name, service: 'PLAYLIST', identifier, data64: DELETED_DATA64 });
  rememberPlaylist(own.name, identifier, null);
  forgetPlaylist(own.name, identifier);
}

// ================================================================ likes

const texts = new Lru<string, string>(3000);
const textSlot = limiter(8);
/** A resource's body as text (null: the node did not serve it). Once `signal` is aborted, one still waiting its turn is not read. */
export async function rowText(service: string, r: SearchRow, signal?: AbortSignal): Promise<string | null> {
  const key = `${service}/${r.name}/${r.identifier}/${r.updated ?? r.created}`;
  const hit = texts.get(key);
  if (hit !== undefined) return hit;
  return textSlot(async () => {
    if (signal?.aborted) return null;
    const t = await getText(`/arbitrary/${service}/${enc(r.name)}/${enc(r.identifier)}`).catch(() => null);
    if (t != null) texts.set(key, t);
    return t;
  });
}

/**
 * How many people reacted to and commented on recent Q-Tube videos, from three searches that are the
 * same for everyone (the newest likes and the newest comments on the network, shared and older), so the node learns
 * nothing about what you watch. Likes are counted without reading them: a reaction is a reaction.
 * Keys: a video's like identifier for reactions; for comments its thread key (tqc1.ts), and
 * qtubeHash(metadataId) for the older ones.
 */
export interface EngagementIndex {
  at: number;
  reactions: Record<string, number>;
  comments: Record<string, number>;
  /** The same from the last week only, newer ones counting more (half after two days): what is trending. */
  heatReactions: Record<string, number>;
  heatComments: Record<string, number>;
}
const ENGAGEMENT_TTL = 20 * 60_000;
let engagementMemo: EngagementIndex | null = null;
export async function engagement(): Promise<EngagementIndex> {
  if (engagementMemo && Date.now() - engagementMemo.at < ENGAGEMENT_TTL) return engagementMemo;
  const kept = await idb.get<EngagementIndex>('engagement-v3');
  if (kept && Date.now() - kept.at < ENGAGEMENT_TTL) return (engagementMemo = kept);
  // The same searches as the comment counts in the lists (commentIndex.ts): asked once for both.
  const [likeRes, commentRes, olderRes] = await Promise.allSettled([newestReactions(), newestSharedComments(), newestOlderComments()]);
  // A failed search must not be kept as "nobody engaged" for the next twenty minutes.
  const complete = [likeRes, commentRes, olderRes].every((r) => r.status === 'fulfilled');
  if (!complete && kept) return kept;
  if (likeRes.status === 'rejected' && commentRes.status === 'rejected' && olderRes.status === 'rejected') throw likeRes.reason;
  const likeRows = likeRes.status === 'fulfilled' ? likeRes.value : [];
  const commentRows = [commentRes, olderRes].flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  // One reaction per person per video; at most three comments per person per video.
  const now = Date.now();
  const count = (rows: SearchRow[], keyOf: (r: SearchRow) => string | null, cap: number) => {
    const per = new Map<string, number>();
    const all: Record<string, number> = {};
    const heat: Record<string, number> = {};
    for (const r of rows) {
      const k = keyOf(r);
      if (!k) continue;
      const who = `${k}|${r.name.toLowerCase()}`;
      const n = per.get(who) ?? 0;
      if (n >= cap) continue;
      per.set(who, n + 1);
      all[k] = (all[k] ?? 0) + 1;
      const days = (now - r.created) / 86_400_000;
      if (days < 7) heat[k] = (heat[k] ?? 0) + 0.5 ** (Math.max(days, 0) / 2);
    }
    return { all, heat };
  };
  const likes = count(likeRows, (r) => r.identifier, 1);
  const threadOf = (r: SearchRow) => {
    if (r.identifier.startsWith(COMMENT_PREFIX)) return r.identifier.slice(COMMENT_PREFIX.length, COMMENT_PREFIX.length + 20);
    return isDeletedRow(r) ? null : (parseCommentIdentifier(r.identifier)?.S ?? null);
  };
  const talk = count(commentRows, threadOf, 3);
  const index: EngagementIndex = { at: now, reactions: likes.all, comments: talk.all, heatReactions: likes.heat, heatComments: talk.heat };
  if (!complete) return index; // used now, fetched again next time
  void idb.set('engagement-v3', index);
  return (engagementMemo = index);
}

/** A video published in the last week, with its keys in the engagement index. */
export interface RecentVideo {
  name: string;
  metadataId: string;
  created: number;
  like: string;
  comment: string;
  thread: string;
}
const RECENT_DAYS = 7;
let recentMemo: { at: number; list: RecentVideo[] } | null = null;
/**
 * Every Q-Tube video of the last week, kept on this device: the first time it is one search
 * (about 1,400 short rows), after that only what is newer. Used to find what is trending.
 */
export async function recentVideos(): Promise<RecentVideo[]> {
  if (recentMemo && Date.now() - recentMemo.at < 5 * 60_000) return recentMemo.list.filter((v) => !isGone(v.name, v.metadataId));
  const since = Date.now() - RECENT_DAYS * 86_400_000;
  const kept = ((await idb.get<RecentVideo[]>('recent-videos-v2')) ?? []).filter((v) => v.created >= since && !isGone(v.name, v.metadataId));
  let after = kept.reduce((m, v) => Math.max(m, v.created), since);
  const found: SearchRow[] = [];
  let failed = false;
  for (let round = 0; round < 6; round++) {
    const rows = await search({ service: 'DOCUMENT', identifier: VIDEO_PREFIX, after, limit: 1500, includemetadata: false }).catch(() => {
      failed = true;
      return [] as SearchRow[];
    });
    found.push(...rows);
    if (rows.length < 1500) break;
    after = rows.reduce((m, r) => Math.max(m, r.created), after);
  }
  const known = new Set(kept.map((v) => `${v.name}/${v.metadataId}`));
  const fresh = found.filter((r) => r.size > 64 && r.identifier.endsWith('_metadata') && !known.has(`${r.name}/${r.identifier}`));
  const added = await Promise.all(
    fresh.map(async (r) => ({ name: r.name, metadataId: r.identifier, created: r.created, ...(await engagementKeys({ name: r.name, metadataId: r.identifier, created: r.created })) })),
  );
  const list = [...added, ...kept].sort((a, b) => b.created - a.created).slice(0, 6000);
  if (added.length || list.length !== kept.length) void idb.set('recent-videos-v2', list);
  // After a failed search the list is used as it is, and asked for again next time.
  if (failed && !list.length) throw new Error('The node did not answer.');
  if (!failed) recentMemo = { at: Date.now(), list };
  return list;
}

/** The keys a video has in the engagement index. */
export async function engagementKeys(v: { name: string; metadataId: string; created?: number | null }): Promise<{ like: string; comment: string; thread: string }> {
  const [like, comment] = await Promise.all([likeIdentifier(v as VideoRefInput), qtubeHash(v.metadataId)]);
  return { like, comment, thread: threadKey(videoThread(v).subject) };
}

export async function likeIdentifier(v: VideoRefInput): Promise<string> {
  if (v.created != null && v.created < LIKE_HASH_SINCE) return `${LIKE_PREFIX}${v.metadataId.slice(0, 39)}`;
  return qtubeHash(v.metadataId + v.name);
}

export async function likes(v: VideoRefInput): Promise<LikeSummary> {
  const identifier = await likeIdentifier(v);
  const rows = (await search({ service: 'CHAIN_COMMENT', identifier, limit: 1000 })).filter((r) => r.identifier === identifier);
  const all = await Promise.all(rows.map(async (r) => ({ name: r.name, type: likeTypeOf(await rowText('CHAIN_COMMENT', r)), at: r.updated ?? r.created })));
  // One you just sent counts before the node lists it.
  for (const o of sentReactions(identifier)) {
    const i = all.findIndex((r) => r.name.toLowerCase() === o.name.toLowerCase());
    if (i < 0) all.push(o);
    else if (o.at >= all[i].at) all[i] = o;
  }
  const mine = myName()?.toLowerCase();
  const likers = all.filter((r) => r.type === 'LIKE').sort((a, b) => b.at - a.at).map(({ name, at }) => ({ name, at }));
  return {
    likes: likers.length,
    likers,
    dislikes: all.filter((r) => r.type === 'DISLIKE').length,
    mine: (mine && all.find((r) => r.name.toLowerCase() === mine)?.type) || 'NEUTRAL',
  };
}

export async function like(v: VideoRefInput, type: LikeType): Promise<void> {
  const m = me();
  if (type !== 'NEUTRAL' && isMine(v.name)) throw new Error('You cannot like your own video.');
  const identifier = await likeIdentifier(v);
  await publish({ name: m.name, service: 'CHAIN_COMMENT', identifier, data64: toBase64(JSON.stringify({ likeType: type })), filename: 'like_metadata.json' });
  noteLike(identifier, m.name, type);
}

// ================================================================ Super Likes

interface Tx {
  amount?: string;
  recipient?: string;
  timestamp?: number;
}
const txMem = new Lru<string, Tx | null>(2000);
/** A payment, by signature (confirmed payments never change, so they are kept in IndexedDB). `unread` is called when the node gave no answer at all. */
async function payment(signature: string, unread?: () => void): Promise<Tx | null> {
  const hit = txMem.get(signature);
  if (hit !== undefined) return hit;
  const disk = await idb.get<Tx>(`tx:${signature}`);
  if (disk) {
    txMem.set(signature, disk);
    return disk;
  }
  try {
    const tx = await getJson<Tx & { error?: unknown }>(`/transactions/signature/${enc(signature)}`, 15_000);
    if (!tx || tx.error) {
      txMem.set(signature, null);
      return null;
    }
    const keep = { amount: tx.amount, recipient: tx.recipient, timestamp: tx.timestamp };
    txMem.set(signature, keep);
    void idb.set(`tx:${signature}`, keep);
    return keep;
  } catch (e) {
    if (!(e instanceof HttpError)) unread?.();
    return null; // not confirmed yet: asked again next time
  }
}

function sigOf(description: string | undefined | null): string | null {
  const inner = /\*\*(.*?)\*\*/.exec(String(description || ''))?.[1];
  return inner ? (/sig:(.*?)(;|$)/.exec(inner)?.[1] ?? null) : null;
}

const paidFor = (p: { amount: number; recipient?: string; timestamp: number }, creator: string | null, postedAt: number): boolean =>
  Boolean(creator) && p.amount >= SUPERLIKE_MIN && p.recipient === creator && Math.abs(p.timestamp - postedAt) <= 180_000;

async function readSuperlike(r: SearchRow, creator: string | null): Promise<SuperLike | null> {
  return (await readSuperlikeFull(r, creator))?.s ?? null;
}

interface SuperlikeMessage {
  comment: string;
  video?: SuperLike['video'];
  /** The video id the message names (`notificationInformation.identifier`), if any. */
  forId?: string;
  /** The payment's signature, for a listing whose description the node does not have. */
  tx?: string;
}
/** A Super Like's message (its text, and the video it is for), read once and kept on this device until the listing changes. */
export async function superlikeMessage(r: SearchRow, unread?: () => void): Promise<SuperlikeMessage> {
  const key = `slm:${r.name}/${r.identifier}/${r.updated ?? r.created}`;
  const kept = await idb.get<SuperlikeMessage>(key);
  if (kept) return kept;
  const msg: SuperlikeMessage = { comment: '' };
  const text = await rowText('BLOG_COMMENT', r);
  if (text == null) {
    unread?.();
    return msg;
  }
  try {
    const j = JSON.parse(text || '{}') as { comment?: string; transactionReference?: unknown; notificationInformation?: { name?: string; identifier?: string } };
    msg.comment = String(j.comment ?? '');
    const to = j.notificationInformation;
    if (to?.name && to.identifier) msg.video = { name: to.name, metadataId: to.identifier };
    if (typeof to?.identifier === 'string' && to.identifier) msg.forId = to.identifier;
    if (typeof j.transactionReference === 'string') msg.tx = j.transactionReference;
  } catch {
    /* no message */
  }
  void idb.set(key, msg);
  return msg;
}

/** The signature of a Super Like's payment. Its description has it; where the node has no description, its message does. */
async function paymentSig(r: SearchRow, unread?: () => void): Promise<string | null> {
  const sig = sigOf(r.metadata?.description) ?? (r.metadata || r.size <= 64 ? null : ((await superlikeMessage(r, unread)).tx ?? null));
  // Some older ones say "undefined".
  return sig && sig.length > 60 ? sig : null;
}

/** A checked Super Like, plus the video id its message names, if any. */
async function readSuperlikeFull(r: SearchRow, creator: string | null): Promise<{ s: SuperLike; forId?: string } | null> {
  const sig = await paymentSig(r);
  if (!sig) return null;
  const tx = await payment(sig);
  if (!tx || !paidFor({ amount: Number(tx.amount), recipient: tx.recipient, timestamp: Number(tx.timestamp) }, creator, r.created)) return null;
  const msg = await superlikeMessage(r);
  return { s: { name: r.name, identifier: r.identifier, amount: Number(tx.amount), comment: msg.comment, created: r.created, signature: sig, video: msg.video }, forId: msg.forId ?? msg.video?.metadataId };
}

/** What a Super Like was paid and to whom: all that does not change when a name gets a new owner. */
export interface SuperlikeFacts {
  sig: string;
  amount: number;
  recipient: string;
  timestamp: number;
  /** The channel it is for. */
  to: string | null;
  /** The video it names, read only where its identifier fits more than one. */
  video: string | null;
}
/**
 * The channel a Super Like's description names, if it has the whole name: it is cut at 20 characters,
 * and letters outside ASCII are lost ("?" or U+FFFD). The message has it right.
 */
function wholeName(r: SearchRow): string | null {
  const named = /nm:([^;*]+)/.exec(r.metadata?.description || '')?.[1];
  return named && named.length < 20 && /^[ -~]+$/.test(named) && !named.includes('?') ? named : null;
}
/** null: it has no payment. undefined: the node gave no answer. */
export async function superlikeFacts(r: SearchRow): Promise<SuperlikeFacts | null | undefined> {
  let missed = false;
  const unread = () => void (missed = true);
  const sig = await paymentSig(r, unread);
  const tx = sig ? await payment(sig, unread) : null;
  if (!sig || !tx?.recipient) return missed ? undefined : null;
  const named = wholeName(r);
  // An old identifier is cut at 39 characters: only the message says which video it is for.
  const msg = named && !r.identifier.startsWith(`${SUPERLIKE_PREFIX}${VIDEO_PREFIX}`) ? null : await superlikeMessage(r, unread);
  if (missed) return undefined;
  return { sig, amount: Number(tx.amount), recipient: tx.recipient, timestamp: Number(tx.timestamp), to: msg?.video?.name ?? named, video: msg?.forId ?? null };
}
/** Whether that payment was made to this owner, when the Super Like was sent. */
export const superlikePaid = (f: SuperlikeFacts, owner: string | null, postedAt: number): boolean => paidFor(f, owner, postedAt);

/** Super Like listings asked for at a time, and the most read for one video. */
const SUPERLIKE_PAGE = 100;
const SUPERLIKES_MOST = 1000;

/**
 * The listings of a video's Super Likes (up to SUPERLIKES_MOST), their messages and payments not read:
 * `legacy` when only the older key found one. A search that fails finds none; with `strict` it throws.
 */
export async function superlikeListings(v: VideoRefInput, strict = false): Promise<{ r: SearchRow; legacy: boolean }[]> {
  const hashed = `${SUPERLIKE_PREFIX}${await qtubeHash(v.metadataId)}`;
  const queries = [hashed];
  // Videos from before the hashed key also have the old one. An unknown `created` (null, 0) is not "old".
  if (typeof v.created === 'number' && v.created > 0 && v.created < SUPERLIKE_HASH_SINCE) queries.push(`${SUPERLIKE_PREFIX}${v.metadataId.slice(0, 39)}`);
  const rows = new Map<string, { r: SearchRow; legacy: boolean }>();
  for (const q of queries) {
    // Page after page until one is not full, so a video with more than a hundred has them all.
    for (let offset = 0; offset < SUPERLIKES_MOST; offset += SUPERLIKE_PAGE) {
      const asked = search({ service: 'BLOG_COMMENT', query: q, limit: SUPERLIKE_PAGE, offset: offset || undefined, includemetadata: true, reverse: true });
      const page = await (strict ? asked : asked.catch(() => [] as SearchRow[]));
      for (const r of page) {
        const k = `${r.name}/${r.identifier}`;
        if (r.identifier.startsWith(q) && !rows.has(k)) rows.set(k, { r, legacy: q !== hashed && !r.identifier.startsWith(hashed) });
      }
      if (page.length < SUPERLIKE_PAGE) break;
    }
  }
  return [...rows.values()];
}

/**
 * A video's Super Likes (all of them, up to SUPERLIKES_MOST), each checked against its payment, newest
 * first. With more than a page of them, the newest page is checked first and handed to `first`, so
 * they can show while the older ones are checked (each is a payment and a message to read).
 */
export async function superlikes(v: VideoRefInput, first?: (newest: SuperLike[]) => void): Promise<SuperLike[]> {
  const creator = await ownerForCheck(v.name);
  const rows = await superlikeListings(v);
  const check = async ({ r, legacy }: { r: SearchRow; legacy: boolean }): Promise<SuperLike | null> => {
    const x = await readSuperlikeFull(r, creator);
    // 39 characters can be shared by two videos of one slug: an old-key Super Like counts only
    // when its message names this video (or names none).
    if (!x || (legacy && x.forId && x.forId !== v.metadataId)) return null;
    return x.s;
  };
  const paid = (xs: (SuperLike | null)[]) => xs.filter((x): x is SuperLike => x !== null).sort((a, b) => b.created - a.created);
  // A Super Like's time is its listing's, so the newest listings are the ones shown first.
  const all = rows.sort((a, b) => b.r.created - a.r.created);
  const head = await Promise.all(all.slice(0, SUPERLIKE_PAGE).map(check));
  if (all.length <= SUPERLIKE_PAGE) return paid(head);
  first?.(paid(head));
  return paid([...head, ...(await Promise.all(all.slice(SUPERLIKE_PAGE).map(check)))]);
}

/** The newest Super Like listings across Q-Tube (one search; each is checked on its own). */
export async function recentSuperlikeRows(limit = 24): Promise<SearchRow[]> {
  return (await superlikeRows(limit)).rows;
}

/** The same, for a page that shows more as it scrolls: `more` when the search was cut at `limit`. */
export async function superlikeRows(limit: number, offset = 0): Promise<{ rows: SearchRow[]; more: boolean; read: number }> {
  const raw = await search({ service: 'BLOG_COMMENT', query: SUPERLIKE_PREFIX, limit, offset: offset || undefined, includemetadata: true, reverse: true });
  return { rows: raw.filter((r) => r.identifier.startsWith(SUPERLIKE_PREFIX) && sigOf(r.metadata?.description)), more: raw.length >= limit, read: raw.length };
}

/** One Super Like, checked against its payment; null when unpaid or unreadable. */
export async function resolveSuperlike(r: SearchRow): Promise<SuperLike | null> {
  const owner = wholeName(r) ?? (await superlikeMessage(r)).video?.name;
  const creator = owner ? await ownerForCheck(owner) : null;
  const s = await readSuperlike(r, creator);
  return s && s.video ? s : null;
}

export async function sendSuperlike(v: VideoRefInput & { amount: number; comment: string; paid?: string | null; as?: string | null }): Promise<SuperLike> {
  const m = asName(v.as);
  // Any of your names: the QORT would go back to your own account.
  if (isMine(v.name)) throw new Error('You cannot Super Like your own video.');
  const amount = Math.round(Number(v.amount) * 1e8) / 1e8;
  if (!(amount >= SUPERLIKE_MIN)) throw new Error(`A Super Like is at least ${SUPERLIKE_MIN} QORT.`);
  const comment = String(v.comment || '').trim().slice(0, SUPERLIKE_MESSAGE_MAX);
  const creator = (await nameData(v.name))?.owner;
  if (!creator) throw new Error(`“${v.name}” is not a registered name.`);
  let signature = v.paid || '';
  if (!signature) {
    const tx = await qr<{ signature?: string }>({ action: 'SEND_COIN', coin: 'QORT', recipient: creator, amount });
    signature = String(tx?.signature || '');
    if (!signature) throw new Error('The payment did not go through.');
  }
  try {
    const identifier = `${SUPERLIKE_PREFIX}${await qtubeHash(v.metadataId)}_${randomSuffix()}`;
    await publish({
      name: m.name,
      service: 'BLOG_COMMENT',
      identifier,
      title: '',
      description: `**sig:${signature};${SUPERLIKE_FOR}:${v.name}_${SUPERLIKE_SUFFIX};nm:${v.name.slice(0, 20)}**`,
      tags: [SUPERLIKE_PREFIX],
      filename: 'superlike_metadata.json',
      data64: toBase64(
        JSON.stringify({
          comment,
          transactionReference: signature,
          notificationInformation: { name: v.name, identifier: v.metadataId, for: `${v.name}_${SUPERLIKE_SUFFIX}` },
          about:
            "Super likes are a way to support your favorite content creators. Attach a message to the Super like and have your message seen before normal comments. There is a minimum superLikeAmount for a Super like. Each Super like is verified before displaying to make there aren't any non-paid Super likes",
        }),
      ),
    });
    return { name: m.name, identifier, amount, comment, created: Date.now(), signature };
  } catch (err) {
    const e = new Error(`Your ${amount} QORT reached ${v.name}, but the Super Like message was not published: ${errorText(err)}`) as Error & { paid?: string };
    e.paid = signature;
    throw e;
  }
}

export async function balance(): Promise<number | null> {
  if (!session) return null;
  const b = await getText(`/addresses/balance/${enc(session.address)}`).catch(() => null);
  return b == null ? null : Number(b);
}

// ================================================================ deleting your own video

export async function deleteVideo(v: { name: string; identifier: string }): Promise<void> {
  if (!isMine(v.name)) throw new Error(`“${v.name}” is not one of your names.`);
  const metadataId = metaIdOf(v.identifier);
  const rec = await loadMeta(v.name, metadataId).catch(() => null);
  const ref = rec?.videoRef;
  const videoId = ref?.identifier && (!ref.name || ref.name.toLowerCase() === v.name.toLowerCase()) ? ref.identifier : videoIdOf(metadataId);
  await qr({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources: videoPlaceholders(v.name, metadataId, videoId) });
  // Gone from every list on this device at once (the node can list the old row for a few minutes).
  markGone(v.name, metadataId);
  forgetListing(v.name, metadataId);
}

/** The empty placeholders published over a video to delete it: its listing first, then its file. */
export function videoPlaceholders(name: string, metadataId: string, videoId: string): Tombstone[] {
  return [
    { action: 'PUBLISH_QDN_RESOURCE', service: 'DOCUMENT', name, identifier: metadataId, data64: DELETED_DATA64 },
    { action: 'PUBLISH_QDN_RESOURCE', service: 'VIDEO', name, identifier: videoId, data64: DELETED_DATA64 },
  ];
}

/** A listing's poster and frames are made again from what is stored of it now. */
export function forgetPictures(name: string, metadataId: string): void {
  const key = `${name}/${metadataId}`;
  const url = posterUrls.get(key);
  if (url) URL.revokeObjectURL(url);
  posterUrls.delete(key);
  extractMem.get(key)?.forEach((u) => URL.revokeObjectURL(u));
  extractMem.delete(key);
}

/** Drops what this device keeps of a listing that was deleted: its details, poster and frames. */
export function forgetListing(name: string, metadataId: string): void {
  const key = `${name}/${metadataId}`;
  metaMem.delete(key);
  metaInflight.delete(key);
  fetchedNow.delete(key);
  forgetPictures(name, metadataId);
  void idb.del(`m:${key}`);
  void idb.del(`x:${key}`);
}

// Found deleted anywhere: what this device keeps of it goes (lists filter it out themselves). One
// pass for all that one answer found: the week's list and the history are read and written once.
onGone((marks) => {
  const videos = marks.filter((m) => m.kind === 'video');
  if (!videos.length) return;
  for (const m of videos) forgetListing(m.name, m.id);
  forgetMeta(videos.map((m) => ({ name: m.name, metadataId: m.id })));
  summaryMem.clear();
  if (recentMemo) recentMemo = { ...recentMemo, list: recentMemo.list.filter((v) => !isGone(v.name, v.metadataId)) };
  void idb.get<RecentVideo[]>('recent-videos-v2').then((list) => {
    if (list?.some((v) => isGone(v.name, v.metadataId))) void idb.set('recent-videos-v2', list.filter((v) => !isGone(v.name, v.metadataId)));
  });
  void dropGoneFromHistory();
});

// ================================================================ library (this device)

interface LegacyHistory {
  identifier: string;
  name: string;
  service: string;
  created: number;
  watchedAt: number;
}
interface Progress {
  position: number;
  duration: number | null;
  at: number;
  title: string;
  /** The video's category, its detail and its exact ones, for recommendations on this device. */
  cat?: number | null;
  sub?: number | null;
  genres?: readonly number[] | null;
}
interface BookmarkVideo {
  name: string;
  identifier: string;
  service: string;
  created?: number;
  addedAt: number;
  type: 'video' | 'playlist';
  metadata?: { title?: string };
}
interface BookmarkList {
  id: string;
  title: string;
  description: string;
  created: number;
  updated: number;
  lastAdded: number;
  videos: BookmarkVideo[];
  lastAccessed: number;
  type: 'list' | 'folder';
  children?: string[];
}

export const WATCH_LATER = 'watch-later';

let progressCache: { key: string; map: Record<string, Progress> } | null = null;
async function progressMap(key: string): Promise<Record<string, Progress>> {
  if (progressCache?.key === key) return progressCache.map;
  const map = (await idb.get<Record<string, Progress>>(key)) ?? {};
  // Asked for twice at once: both get the same one.
  if (progressCache?.key === key) return progressCache.map;
  // A read that ends after a sign-in is not the new account's.
  if (scoped('progress') === key) progressCache = { key, map };
  return map;
}

/** When a kept video was published. Where that was not known, the entry has the moment it was watched or saved instead. */
const publishedOf = (created: number | undefined, at: number) => (created && Math.abs(at - created) >= 1000 ? created : null);

export async function history(): Promise<HistoryEntry[]> {
  const [list, prog] = await Promise.all([legacy.get<LegacyHistory[]>(scoped('watched-v1')), progressMap(scoped('progress'))]);
  // One found deleted while another account was on (or none): this account's history lets go of it too.
  if (list?.some((h) => isGone(h.name, h.identifier))) void dropGoneFromHistory();
  return (list ?? []).filter((h) => !isGone(h.name, h.identifier)).map((h) => {
    const metadataId = metaIdOf(h.identifier);
    const p = prog[`${h.name}/${metadataId}`];
    return { name: h.name, identifier: videoIdOf(metadataId), metadataId, title: p?.title || titleHint(h.name, metadataId) || prettyTitle(metadataId), position: p?.position ?? 0, duration: p?.duration ?? null, watchedAt: Math.max(h.watchedAt, p?.at ?? 0), category: p?.cat ?? null, subcategory: p?.sub, genres: p?.genres, published: publishedOf(h.created, h.watchedAt) };
  });
}

/** Changes to the watch history run one after another, so none writes over another's. */
let historyTail: Promise<unknown> = Promise.resolve();
function inHistoryOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = historyTail.then(job);
  historyTail = run.catch(() => undefined);
  return run;
}

/** Videos begun signed out, at their beginning: the account's place in them was not known. */
const begunSignedOut = new Set<string>();

let progressTimer: number | null = null;
export async function saveProgress(v: LibraryVideo & { position: number; duration: number | null; created?: number | null; category?: number | null }): Promise<HistoryEntry> {
  // Whose history it goes to is settled now: a sign-in may come in between.
  const progressKey = scoped('progress');
  const historyKey = scoped('watched-v1');
  const signedOut = !session;
  const prog = await progressMap(progressKey);
  const key = `${v.name}/${v.metadataId}`;
  const was = prog[key];
  const listing = metaMem.get(key);
  const filed = listing ? filedFrom(listing.raw) : { subcategory: was?.sub, genres: was?.genres };
  // Signed in while it plays: a peek does not take the place the account has further in (as joinProgress).
  if (signedOut) begunSignedOut.add(key);
  else if (!(was && was.position > v.position && isPeek(v))) begunSignedOut.delete(key);
  else if (begunSignedOut.has(key)) v = { ...v, position: was.position, duration: was.duration ?? v.duration };
  prog[key] = { position: v.position, duration: v.duration, at: Date.now(), title: v.title, cat: v.category ?? was?.cat ?? null, sub: filed.subcategory ?? undefined, genres: filed.genres?.length ? filed.genres : undefined };
  // Keep the newest 400 resume points.
  const keys = Object.keys(prog);
  if (keys.length > 400) keys.sort((a, b) => prog[a].at - prog[b].at).slice(0, keys.length - 400).forEach((k) => delete prog[k]);
  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = window.setTimeout(() => void idb.set(progressKey, prog), 800);
  await inHistoryOrder(async () => {
    const list = (await legacy.get<LegacyHistory[]>(historyKey)) ?? [];
    const entry: LegacyHistory = { identifier: v.metadataId, name: v.name, service: 'DOCUMENT', created: v.created || Date.now(), watchedAt: Date.now() };
    const first = list[0];
    if (!first || first.name !== v.name || metaIdOf(first.identifier) !== v.metadataId) {
      await legacy.set(historyKey, [entry, ...list.filter((h) => !(h.name === v.name && metaIdOf(h.identifier) === v.metadataId))].slice(0, 200));
    }
  });
  return { ...v, watchedAt: Date.now() };
}

/** Takes videos out of the watch history (one, several at once, or all), with their resume points. */
export function removeHistory(v: { name: string; metadataId: string } | { name: string; metadataId: string }[] | 'all'): Promise<void> {
  const progressKey = scoped('progress');
  const historyKey = scoped('watched-v1');
  return inHistoryOrder(async () => {
    const prog = await progressMap(progressKey);
    if (v === 'all') {
      await legacy.set(historyKey, []);
      if (scoped('progress') === progressKey) progressCache = { key: progressKey, map: {} };
      await idb.set(progressKey, {});
      return;
    }
    const gone = new Set((Array.isArray(v) ? v : [v]).map((x) => `${x.name}/${x.metadataId}`));
    if (!gone.size) return;
    const list = (await legacy.get<LegacyHistory[]>(historyKey)) ?? [];
    await legacy.set(historyKey, list.filter((h) => !gone.has(`${h.name}/${metaIdOf(h.identifier)}`)));
    for (const k of gone) delete prog[k];
    await idb.set(progressKey, prog);
  });
}

/** Takes one video out of the watch history. The answer puts it back as it was, unless it was watched again since. */
export function takeFromHistory(v: { name: string; metadataId: string }): Promise<() => Promise<void>> {
  const progressKey = scoped('progress');
  const historyKey = scoped('watched-v1');
  const key = `${v.name}/${v.metadataId}`;
  const isIt = (h: LegacyHistory) => `${h.name}/${metaIdOf(h.identifier)}` === key;
  return inHistoryOrder(async () => {
    const list = (await legacy.get<LegacyHistory[]>(historyKey)) ?? [];
    const at = list.findIndex(isIt);
    const prog = await progressMap(progressKey);
    const place = prog[key];
    if (at >= 0) await legacy.set(historyKey, list.filter((h) => !isIt(h)));
    if (place) {
      delete prog[key];
      await idb.set(progressKey, prog);
    }
    return () =>
      inHistoryOrder(async () => {
        const now = (await legacy.get<LegacyHistory[]>(historyKey)) ?? [];
        if (at >= 0 && !now.some(isIt)) await legacy.set(historyKey, putBack(now, list, at, (h) => `${h.name}/${metaIdOf(h.identifier)}`));
        const map = await progressMap(progressKey);
        if (!place || map[key]) return;
        map[key] = place;
        await idb.set(progressKey, map);
      });
  });
}

/** Videos their publishers deleted leave the watch history (any capitals of the name), with their resume points. */
let dropping: Promise<void> | null = null;
function dropGoneFromHistory(): Promise<void> {
  // Asked again while one waits its turn: that one reads the history when it runs, so it does for both.
  dropping ??= inHistoryOrder(async () => {
    dropping = null;
    const progressKey = scoped('progress');
    const historyKey = scoped('watched-v1');
    const list = (await legacy.get<LegacyHistory[]>(historyKey)) ?? [];
    if (list.some((h) => isGone(h.name, h.identifier))) await legacy.set(historyKey, list.filter((h) => !isGone(h.name, h.identifier)));
    const prog = await progressMap(progressKey);
    const keys = Object.keys(prog).filter((k) => {
      const i = k.indexOf('/qtube_vid_');
      return i > 0 && isGone(k.slice(0, i), k.slice(i + 1));
    });
    if (!keys.length) return;
    for (const k of keys) delete prog[k];
    // The resume points are written by saveProgress's own timer too: this writes what is in memory now.
    await idb.set(progressKey, prog);
  });
  return dropping;
}

/**
 * What was watched and saved here while signed out goes into the account that signs in, and is gone
 * from the signed-out side. Only on this device: nothing is published.
 */
function takeOverSignedOut(address: string): Promise<void> {
  return inHistoryOrder(async () => {
    const from = keyFor(null, 'progress');
    // The newest resume point may still wait to be written.
    if (progressTimer && progressCache?.key === from) {
      clearTimeout(progressTimer);
      progressTimer = null;
      await idb.set(from, progressCache.map);
    }
    await Promise.allSettled([
      idb.moveInto(from, keyFor(address, 'progress'), joinProgress<Progress>),
      legacy.moveInto(keyFor(null, 'watched-v1'), keyFor(address, 'watched-v1'), joinHistory<LegacyHistory>),
      legacy.moveInto(keyFor(null, 'bookmarks-v1'), keyFor(address, 'bookmarks-v1'), joinLists<BookmarkList>),
    ]);
    progressCache = null;
  });
}

/** Changes to the saved lists run one after another too: each reads them all and writes them all. */
let listsTail: Promise<unknown> = Promise.resolve();
function inListsOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = listsTail.then(job);
  listsTail = run.catch(() => undefined);
  return run;
}

const bookmarks = async (key: string): Promise<Record<string, BookmarkList>> => (await legacy.get<Record<string, BookmarkList>>(key)) ?? {};

export interface SavedList {
  id: string;
  title: string;
  videos: LibraryVideo[];
}

/** Watch later and your other saved lists (the original app's bookmark lists). */
export async function savedLists(): Promise<SavedList[]> {
  const key = scoped('bookmarks-v1');
  const all = await bookmarks(key);
  const lists = Object.values(all).filter((l) => l.type !== 'folder');
  const out = lists.map((l) => ({
    id: l.id,
    title: l.id === WATCH_LATER ? 'Watch later' : l.title,
    videos: (l.videos ?? [])
      .filter((v) => v.type !== 'playlist')
      .map((v) => {
        const metadataId = metaIdOf(v.identifier);
        return { name: v.name, identifier: videoIdOf(metadataId), metadataId, title: v.metadata?.title || titleHint(v.name, metadataId) || prettyTitle(metadataId), addedAt: v.addedAt, published: publishedOf(v.created, v.addedAt) };
      })
      .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)),
  }));
  if (!out.some((l) => l.id === WATCH_LATER)) out.unshift({ id: WATCH_LATER, title: 'Watch later', videos: [] });
  return out.sort((a, b) => (a.id === WATCH_LATER ? -1 : b.id === WATCH_LATER ? 1 : a.title.localeCompare(b.title)));
}

export function toggleSaved(listId: string, v: LibraryVideo & { created?: number | null }, on?: boolean): Promise<boolean> {
  const key = scoped('bookmarks-v1');
  return inListsOrder(async () => {
    const all = await bookmarks(key);
    const now = Date.now();
    const list: BookmarkList = all[listId] ?? { id: listId, title: listId === WATCH_LATER ? 'Watch later' : listId, description: '', created: now, updated: now, lastAdded: now, videos: [], lastAccessed: now, type: 'list' };
    const has = list.videos.some((x) => x.name === v.name && metaIdOf(x.identifier) === v.metadataId);
    const add = on ?? !has;
    list.videos = list.videos.filter((x) => !(x.name === v.name && metaIdOf(x.identifier) === v.metadataId));
    if (add) {
      list.videos.unshift({ name: v.name, identifier: v.metadataId, service: 'DOCUMENT', created: v.created ?? undefined, addedAt: now, type: 'video', metadata: { title: v.title } });
      list.lastAdded = now;
    }
    list.updated = now;
    await legacy.set(key, { ...all, [listId]: list });
    return add;
  });
}

/** Playlists saved in your lists (the original app saves them as list entries with `type: 'playlist'`), newest first. */
export async function savedPlaylists(): Promise<SavedPlaylist[]> {
  const key = scoped('bookmarks-v1');
  const all = await bookmarks(key);
  const out: SavedPlaylist[] = [];
  for (const l of Object.values(all)) {
    if (l.type === 'folder') continue;
    for (const v of l.videos ?? []) {
      if (v.type !== 'playlist' || !v.name || !v.identifier) continue;
      out.push({ listId: l.id, name: v.name, identifier: v.identifier, title: v.metadata?.title || prettyTitle(v.identifier.replace(PLAYLIST_PREFIX, '')), addedAt: v.addedAt ?? 0, created: v.created ?? null });
    }
  }
  return out.sort((a, b) => b.addedAt - a.addedAt);
}

/** Save a playlist to one of your lists, or take it out (toggleSaved for a playlist, in the original app's bookmark format). */
export function toggleSavedPlaylist(listId: string, p: { name: string; identifier: string; title: string; created?: number | null }, on?: boolean): Promise<boolean> {
  const key = scoped('bookmarks-v1');
  return inListsOrder(async () => {
    const all = await bookmarks(key);
    const now = Date.now();
    const list: BookmarkList = all[listId] ?? { id: listId, title: listId === WATCH_LATER ? 'Watch later' : listId, description: '', created: now, updated: now, lastAdded: now, videos: [], lastAccessed: now, type: 'list' };
    const same = (x: BookmarkVideo) => x.type === 'playlist' && x.service === 'PLAYLIST' && (x.name || '').toLowerCase() === p.name.toLowerCase() && x.identifier === p.identifier;
    const has = list.videos.some(same);
    const add = on ?? !has;
    list.videos = list.videos.filter((x) => !same(x));
    if (add) {
      list.videos.unshift({ name: p.name, identifier: p.identifier, service: 'PLAYLIST', type: 'playlist', addedAt: now, created: p.created ?? now, metadata: { title: p.title } });
      list.lastAdded = now;
    }
    list.updated = now;
    await legacy.set(key, { ...all, [listId]: list });
    return add;
  });
}

/**
 * Takes a video or a playlist out of a list. The answer puts it back where it was, with the time it
 * was saved, unless it was saved again or the list was deleted since.
 */
export function takeFromList(listId: string, v: { name: string; id: string; playlist?: boolean }): Promise<() => Promise<void>> {
  const key = scoped('bookmarks-v1');
  const keyOf = (x: BookmarkVideo) => (x.type === 'playlist' ? `playlist|${(x.name || '').toLowerCase()}/${x.identifier}` : `video|${x.name}/${metaIdOf(x.identifier)}`);
  const it = v.playlist ? `playlist|${v.name.toLowerCase()}/${v.id}` : `video|${v.name}/${v.id}`;
  return inListsOrder(async () => {
    const all = await bookmarks(key);
    const was = all[listId]?.videos ?? [];
    const at = was.findIndex((x) => keyOf(x) === it);
    if (at >= 0) await legacy.set(key, { ...all, [listId]: { ...all[listId], videos: was.filter((x) => keyOf(x) !== it), updated: Date.now() } });
    return () =>
      inListsOrder(async () => {
        const now = await bookmarks(key);
        const list = now[listId];
        if (at < 0 || !list || (list.videos ?? []).some((x) => keyOf(x) === it)) return;
        await legacy.set(key, { ...now, [listId]: { ...list, videos: putBack(list.videos ?? [], was, at, keyOf), updated: Date.now() } });
      });
  });
}

export function createList(title: string): Promise<string> {
  const key = scoped('bookmarks-v1');
  return inListsOrder(async () => {
    const all = await bookmarks(key);
    const id = `list-${Date.now().toString(36)}${randomSuffix(4)}`;
    const now = Date.now();
    await legacy.set(key, { ...all, [id]: { id, title: title.trim() || 'New list', description: '', created: now, updated: now, lastAdded: now, videos: [], lastAccessed: now, type: 'list' } });
    return id;
  });
}

export function deleteList(id: string): Promise<void> {
  const key = scoped('bookmarks-v1');
  return inListsOrder(async () => {
    const all = await bookmarks(key);
    delete all[id];
    for (const l of Object.values(all)) if (l.children) l.children = l.children.filter((c) => c !== id);
    await legacy.set(key, all);
  });
}

// ================================================================ saving a video file

// A video or its sound saved on the device through the host (SAVE_FILE). What GO 0.0.20 and Hub
// 3.0.3 do with it, in short:
// - a whole file (blob): the host asks, answers at once, then writes it; GO keeps the name as it
//   is (only `/ \ ? % * : | " < >` would become "_", fileName.ts swaps them for look-alikes first),
//   Hub hands it to the browser as a download, whose Save window cleans the name by Chromium's
//   rules (fileName.ts leaves out what they would turn into "_");
// - by `location`: the host asks, fetches the file from the node itself and answers once it is
//   written; GO renames such a file to plain ASCII ("headphones_on_world_off.mp4"), Hub keeps it.
// GO lists both in its own notifications and the phone's tray (a whole file above 4 MB).

/** Desktop Hub: files this small go over whole; bigger ones Hub streams from the node by `location`. */
const STREAM_FROM_BYTES = 100 * 1024 * 1024;
/**
 * GO: files up to this size go over whole, so they keep the title as their name. Bigger ones GO
 * fetches itself (by `location`), which a phone handles better, under GO's plain-letter name.
 */
const GO_WHOLE_UP_TO = 1024 * 1024 * 1024;
/** GO shows a whole file in its notifications above this size (NOTIFY_SAVE_MIN_BYTES), else a short message. */
const GO_NOTES_ABOVE = 4 * 1024 * 1024;
/** A whole file is gathered this much at a time, so the frame never holds all of it (the browser keeps big blobs on disk). */
const BLOB_PART = 8 * 1024 * 1024;

export type SaveStage = 'fetch' | 'save';

export interface SaveRequest {
  name: string;
  identifier: string;
  service?: string;
  title: string;
  /** The file's name without its ending, when other files go by it (savedStem); else it comes from the title. */
  stem?: string;
  size?: number;
  mimeType?: string;
  /** 0-1 while Q-Tube reads the file, null when it cannot tell. */
  onProgress?: (frac: number | null) => void;
  /** fetch: Q-Tube reads the file; save: the host has it (its dialog, its own download). */
  onStage?: (stage: SaveStage) => void;
  signal?: AbortSignal;
  /** Resolves once the node answers and has the file: asked again when the connection broke. */
  ready: () => Promise<void>;
  /** true while the read waits for the connection to come back, false once it goes on. */
  onHold?: (held: boolean) => void;
  /** The file's size, once the node said it. */
  onSize?: (size: number) => void;
}

export interface SaveResult {
  /** The name the file is saved under, as the host names it. */
  filename: string;
  /** Where it went when Q-Tube can tell ("Documents/Qortal Go/Videos"); null on a computer, where the person picks the place. */
  where: string | null;
  /** The host lists the save in its own notifications (GO's, and the phone's tray). */
  hostNotes: boolean;
  /** The host said the file is written; else only that it took it (a whole file is answered at once). */
  written: boolean;
}

/** The browser could not keep the whole file (no room left on the device). */
class NoRoom extends Error {
  constructor() {
    super('This device has no room left to hold the whole file.');
  }
}

/** Save a file: Hub / GO ask where; a plain browser downloads it. */
export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  if (hasQortal()) {
    await qr({ action: 'SAVE_FILE', blob, filename, mimeType: blob.type || 'application/octet-stream' });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

const aborted = () => new DOMException('Aborted', 'AbortError');

/** The file from `from` on, read through breaks in the connection (steadyRead.ts). */
const readFile = (url: string, v: SaveRequest, from = 0) => steadyBody({ url, from, size: v.size, signal: v.signal, ready: v.ready, onHold: v.onHold });

/** The stream's first bytes, enough to tell the file's real format, in the parts they came in. */
async function firstBytes(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<{ parts: Uint8Array[]; head: Uint8Array }> {
  const parts: Uint8Array[] = [];
  const head = new Uint8Array(4096);
  let got = 0;
  while (got < head.length) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    head.set(value.subarray(0, head.length - got), got);
    got += value.length;
  }
  return { parts, head: head.subarray(0, Math.min(got, head.length)) };
}

/**
 * The whole file as a blob of `type`, gathered a few MB at a time (`first`: the parts read
 * already), and checked readable: a blob the device had no room for fails when read, and the host
 * would only find out after it said yes.
 */
async function wholeFile(reader: ReadableStreamDefaultReader<Uint8Array>, first: Uint8Array[], type: string, total: number, onProgress: SaveRequest['onProgress']): Promise<Blob> {
  const parts: Blob[] = [];
  let batch: Uint8Array[] = [...first];
  let inBatch = first.reduce((n, p) => n + p.length, 0);
  let got = inBatch;
  onProgress?.(total ? Math.min(1, got / total) : null);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    batch.push(value);
    inBatch += value.length;
    got += value.length;
    if (inBatch >= BLOB_PART) {
      parts.push(new Blob(batch as BlobPart[]));
      batch = [];
      inBatch = 0;
    }
    onProgress?.(total ? Math.min(1, got / total) : null);
  }
  if (batch.length) parts.push(new Blob(batch as BlobPart[]));
  const blob = new Blob(parts, { type });
  try {
    if (blob.size) await blob.slice(blob.size - 1).arrayBuffer();
  } catch {
    throw new NoRoom();
  }
  return blob;
}

/** A video's sound as an .m4a file (MP4 videos with AAC sound; no re-encoding), titled inside as the video is. */
export async function saveAudioFile(v: SaveRequest): Promise<SaveResult> {
  const url = videoSrc(v);
  v.onStage?.('fetch');
  v.onProgress?.(null);
  const { body, total } = await readFile(url, v);
  const { mp4ToM4a } = await import('./audio');
  const bytes = await mp4ToM4a(body, total || v.size || 0, v.onProgress, async (from) => new Response((await readFile(url, v, from)).body).arrayBuffer(), { title: v.title, artist: v.name });
  const go = isGo();
  const filename = fileNameFor(v.title, 'm4a', { host: go ? 'go' : 'hub', fallback: `Sound by ${v.name}` });
  // Cancelled while the sound was being put together: the host is not asked.
  if (v.signal?.aborted) throw aborted();
  v.onStage?.('save');
  v.onProgress?.(null);
  await saveBlob(new Blob([bytes as BlobPart], { type: 'audio/mp4' }), filename);
  return { filename, where: go ? goFolderFor('audio/mp4') : null, hostNotes: go && bytes.length > GO_NOTES_ABOVE, written: false };
}

const videoFallback = (v: { name: string }) => `Video by ${v.name}`;

/**
 * GO keeps only plain letters of a name it fetches itself: a title with none would leave a file
 * named "mp4". Then the channel's name and a piece of the video's id.
 */
const goAskedName = (filename: string, ext: string, v: { name: string; identifier: string }): string =>
  goKeepsAName(filename) ? filename : fileNameFor(`${videoFallback(v)} ${v.identifier.slice(-6)}`, ext, { host: 'go' });

/**
 * The name, without its ending, for a video saved together with other files (subtitles), which
 * players find by it: one the host keeps as it is. When its size is not known, that is the name GO
 * gives a file it fetches itself, which a whole file can have too.
 */
export function savedStem(v: Pick<SaveRequest, 'title' | 'name' | 'identifier' | 'size'>): string {
  const go = isGo();
  // The longest ending a video gets: with any other the name fits as well.
  const ext = 'webm';
  const filename = fileNameFor(v.title, ext, { host: go ? 'go' : 'hub', fallback: videoFallback(v) });
  const name = go && (!v.size || v.size > GO_WHOLE_UP_TO) ? goSettledName(goAskedName(filename, ext, v)) : filename;
  return name.slice(0, -ext.length - 1);
}

/**
 * Save a video file under its title, with the extension of its real format (read from its first
 * bytes). GO: a whole file up to 1 GB (the title stays its name), else GO fetches it. Desktop Hub:
 * a whole file under 100 MB, else Hub streams it from the node. A plain browser downloads it.
 */
export async function saveVideoFile(v: SaveRequest): Promise<SaveResult> {
  const service = v.service || 'VIDEO';
  const url = videoSrc({ ...v, service });
  const go = isGo();
  v.onStage?.('fetch');
  v.onProgress?.(null);
  // Every read asks for a range: GO follows a plain read of a big file as a download of its own.
  const { body, total, type } = await readFile(url, v);
  const reader = body.getReader();
  const first = await firstBytes(reader);
  const fmt = mediaFormat(first.head, v.mimeType || type);
  const size = total || v.size || 0;
  if (size) v.onSize?.(size);
  const fallback = videoFallback(v);
  const filename = v.stem ? `${v.stem}.${fmt.ext}` : fileNameFor(v.title, fmt.ext, { host: go ? 'go' : 'hub', fallback });
  const where = go ? goFolderFor(fmt.mime) : null;

  const byLocation = async (): Promise<SaveResult> => {
    // Hub's Save window takes the name as it is, the joiners of an emoji or of Persian included.
    const asked = go ? goAskedName(filename, fmt.ext, v) : v.stem ? filename : fileNameFor(v.title, fmt.ext, { host: 'hub-location', fallback });
    if (v.signal?.aborted) throw aborted();
    v.onStage?.('save');
    v.onProgress?.(null);
    await qr({ action: 'SAVE_FILE', filename: asked, mimeType: fmt.mime, location: { service, name: v.name, identifier: v.identifier } });
    return { filename: go ? goLocationName(asked) : asked, where, hostNotes: go, written: true };
  };

  let from = reader;
  let read = first.parts;
  if (hasQortal() && (go ? !size || size > GO_WHOLE_UP_TO : !size || size >= STREAM_FROM_BYTES)) {
    await reader.cancel().catch(() => undefined);
    try {
      return await byLocation();
    } catch (e) {
      // Only a Hub without `location` goes on with the whole file; a decline is a decline.
      if (go || isHubDecline(e) || !/blob|location|data/i.test(errorText(e))) throw e;
      v.onStage?.('fetch');
      from = (await readFile(url, v)).body.getReader();
      read = [];
    }
  }
  let blob: Blob;
  try {
    blob = await wholeFile(from, read, fmt.mime, size, v.onProgress);
  } catch (e) {
    // No room on the phone for the whole file: GO can still fetch it itself.
    if (e instanceof NoRoom && go && hasQortal() && !v.signal?.aborted) return byLocation();
    throw e;
  }
  if (v.signal?.aborted) throw aborted();
  v.onStage?.('save');
  v.onProgress?.(null);
  await saveBlob(blob, filename);
  return { filename, where, hostNotes: go && blob.size > GO_NOTES_ABOVE, written: false };
}
