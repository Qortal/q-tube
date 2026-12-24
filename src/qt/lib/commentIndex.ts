// How many comments the videos of a small list have, and the newest of them. Searches that are the
// same for everyone list the comments on the network: the shared ones (tqc1.ts), whose rows carry
// the start of their text, and Q-Tube's older ones. The rows of the videos on screen are put
// together on this device (commentCount.ts), so the node learns nothing about what is looked at,
// and no video's comments are searched for on their own. Two kinds of row ask about one video, as
// its Watch page does: one that does not say when the video was published (a playlist's queue)
// asks for its listing first, and a thread with an answer to something that is not in it (rare)
// has the video's Super Likes searched for.
// The newest comments are asked for every 20 minutes, by the same two searches that find what is
// trending (service.ts): they are all there is for a recent video. The whole lists are read for
// older videos only, once a day, and the keys from before July 2025 only for a video that old. A
// channel's numbers are counted from the same lists (channelStats.ts allComments), which they have
// read again once they are 20 minutes old: the rows are read and kept once for both.
import { rowKey, type OlderRows, type QComment, type SuperLikeRow } from './commentTree.ts';
import { shownComments, threadComments, type ShownComments } from './commentCount.ts';
import { enc, getText, idb, limiter, search, type SearchRow } from './core';
import { picturesLoaded } from './likeIndex';
import { superlikeListings } from './service';
import { COMMENT_BASE, LEGACY_COMMENT_BASE, LEGACY_COMMENTS_UNTIL, threadPrefixes, videoThread } from './threads';
import { threadKey, TQC1_PREFIX, TQC1_SERVICE, type Tqc1Row } from './tqc1.ts';

export { shownComments, type ShownComments };

const OLDER_SERVICE = 'BLOG_COMMENT';
const LISTS_KEY = 'comment-index-v2';
const LEGACY_KEY = 'comment-legacy-v2';
const GONE_KEY = 'comment-gone-v1';
/** Where a channel's numbers kept their own copy of the lists. */
const STATS_KEY = 'cs-comments-v3';
/** As many as Trending reads (service.ts), so both use the same two searches. */
const NEWEST = 400;
const TTL = 20 * 60_000;
const FULL_TTL = 24 * 60 * 60_000;
const RETRY = 60_000;
/** An older comment this small may say that it was deleted ("D", or nothing). */
const TINY = 32;

const SHARED = { service: TQC1_SERVICE, identifier: TQC1_PREFIX, prefix: true, includemetadata: true };
const OLDER = { service: OLDER_SERVICE, identifier: COMMENT_BASE, prefix: true };

/** A row as kept: what a count needs, and its signature's start for a channel's numbers. */
type Row = Tqc1Row & { latestSignature?: string };
/** The node's lists as far as they are known here. */
interface Lists {
  /** When the newest comments were last asked for, and from when the newest of both lists go back. */
  at: number;
  from: number;
  /** When the whole lists were last read (0: never). */
  full: number;
  shared: Row[];
  older: Row[];
}
interface Legacy {
  at: number;
  rows: Row[];
}

let lists: Lists = { at: 0, from: Infinity, full: 0, shared: [], older: [] };
let legacy: Legacy = { at: 0, rows: [] };
/** The shared rows by thread, and the older rows by key (`qc_v1_qtube_<hash20>_`, `qcomment_v1_qtube_<12>_`). */
let byThread = new Map<string, Tqc1Row[]>();
let byKey = new Map<string, Tqc1Row[]>();
let byOldKey = new Map<string, Tqc1Row[]>();
const KEY_LENGTH = COMMENT_BASE.length + 21;
const OLD_KEY_LENGTH = LEGACY_COMMENT_BASE.length + 13;
function grouped(rows: Tqc1Row[], keyOf: (r: Tqc1Row) => string | undefined): Map<string, Tqc1Row[]> {
  const by = new Map<string, Tqc1Row[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (!k) continue;
    const list = by.get(k);
    if (list) list.push(r);
    else by.set(k, [r]);
  }
  return by;
}
/** What the body of a tiny older comment said: deleted (true), there (false), not read (null: as on the Watch page, it counts). */
const gone = new Map<string, boolean | null>();
let version = 0;

const subs = new Set<() => void>();
export const onCommentIndex = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};
/** Goes up whenever something here changed: rows on screen look again. */
export const commentIndexVersion = () => version;
const changed = () => {
  version++;
  subs.forEach((cb) => cb());
};

/** Only what a count, or a channel's numbers, need of a row. */
function slim(r: SearchRow): Row {
  const out: Row = { name: r.name, identifier: r.identifier, size: r.size, created: r.created };
  if (r.updated) out.updated = r.updated;
  if (r.metadata?.description != null) out.metadata = { description: r.metadata.description };
  const sig = (r as { latestSignature?: string }).latestSignature;
  if (sig) out.latestSignature = sig.slice(0, 16);
  return out;
}
/** One row per comment: its latest. */
function merged(kept: Row[], found: Row[]): Row[] {
  const by = new Map(kept.map((r) => [rowKey(r), r]));
  for (const r of found) {
    const was = by.get(rowKey(r));
    if (!was || (r.updated ?? r.created) >= (was.updated ?? was.created)) by.set(rowKey(r), r);
  }
  return [...by.values()];
}
function keep(next: Lists): void {
  lists = next;
  byThread = grouped(next.shared, (r) => /^tqc1-([0-9a-f]{16})-/.exec(r.identifier)?.[1]);
  byKey = grouped(next.older, (r) => r.identifier.slice(0, KEY_LENGTH));
}
function keepLegacy(next: Legacy): void {
  legacy = next;
  byOldKey = grouped(next.rows, (r) => r.identifier.slice(0, OLD_KEY_LENGTH));
}

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 300);
  });

let restoring: Promise<void> | null = null;
const restored = () => (restoring ??= restore());
async function restore(): Promise<void> {
  const [kept, old, said] = await Promise.all([idb.get<Lists>(LISTS_KEY), idb.get<Legacy>(LEGACY_KEY), idb.get<Record<string, boolean>>(GONE_KEY)]);
  for (const [k, v] of Object.entries(said ?? {})) gone.set(k, v);
  if (kept) keep(kept);
  if (old) keepLegacy(old);
  void idb.del(STATS_KEY);
  changed();
}

let asked: { at: number; shared: Promise<SearchRow[]>; older: Promise<SearchRow[]> } | null = null;
function askNewest() {
  if (asked && Date.now() - asked.at < TTL) return asked;
  const now = (asked = { at: Date.now(), shared: search({ ...SHARED, limit: NEWEST, reverse: true }), older: search({ ...OLDER, limit: NEWEST, reverse: true }) });
  // A failed search is asked again next time.
  const drop = () => void (asked === now && (asked = null));
  now.shared.catch(drop);
  now.older.catch(drop);
  return now;
}
/** The newest shared comments on the network: one search for the lists and Trending together. */
export const newestSharedComments = (): Promise<SearchRow[]> => askNewest().shared;
/** The newest of Q-Tube's older comments, the same way. */
export const newestOlderComments = (): Promise<SearchRow[]> => askNewest().older;

async function readNewest(): Promise<void> {
  await idle();
  const a = askNewest();
  const [shared, older] = await Promise.all([a.shared, a.older]);
  // How far back both lists are whole: to the start when a list had fewer rows than asked for.
  const back = (rows: SearchRow[]) => (rows.length < NEWEST ? 0 : Math.min(...rows.map((r) => r.created)));
  keep({ ...lists, at: a.at, from: Math.max(back(shared), back(older)), shared: merged(lists.shared, shared.map(slim)), older: merged(lists.older, older.map(slim)) });
  void idb.set(LISTS_KEY, lists);
  changed();
}

/** The rows on screen that wait for the whole lists: each one's signal is aborted when it has left. */
const wantAll = new Set<AbortSignal | undefined>();
async function readAll(): Promise<void> {
  // The pictures on screen come first.
  await picturesLoaded();
  const go = [...wantAll].some((s) => !s?.aborted);
  wantAll.clear();
  if (go) await load(readWhole);
}
async function readWhole(): Promise<void> {
  const [shared, older] = await Promise.all([search({ ...SHARED, limit: 0 }), search({ ...OLDER, limit: 0 })]);
  // A node that does not have the lists yet: asked again soon, not tomorrow.
  if (!shared.length && !older.length) throw new Error('The node has no comment lists.');
  keep({ ...lists, full: Date.now(), shared: shared.map(slim), older: older.map(slim) });
  void idb.set(LISTS_KEY, lists);
  changed();
}

async function readLegacy(): Promise<void> {
  const rows = await search({ service: OLDER_SERVICE, identifier: LEGACY_COMMENT_BASE, prefix: true, before: LEGACY_COMMENTS_UNTIL, limit: 0 });
  keepLegacy({ at: Date.now(), rows: rows.map(slim) });
  void idb.set(LEGACY_KEY, legacy);
  changed();
}

const loads = new Map<() => Promise<void>, Promise<void>>();
const retryAt = new Map<() => Promise<void>, number>();
let fails = 0;
/** One load of a kind at a time. After a failed one the rows on screen ask again by themselves, in 1, 2, then every 5 minutes. */
function load(what: () => Promise<void>): Promise<void> {
  let p = loads.get(what);
  if (!p) {
    if (Date.now() < (retryAt.get(what) ?? 0)) return Promise.resolve();
    p = what()
      .then(
        () => void (fails = 0),
        () => {
          const wait = [1, 2, 5][Math.min(fails++, 2)] * RETRY;
          retryAt.set(what, Date.now() + wait);
          setTimeout(changed, wait + 100);
        },
      )
      .finally(() => loads.delete(what));
    loads.set(what, p);
  }
  return p;
}

/**
 * Every comment on a video is newer than the video, so for a recent one the newest comments are all;
 * and for every video when the newest are all there is.
 */
const recent = (created: number) => lists.from === 0 || created >= lists.from;
/** Whether the lists have every comment on a video published then. */
const covers = (created: number) => lists.full > 0 || recent(created);

/** A video's thread: what its comments are listed under. */
export interface VideoComments {
  /** The row's: its video, and the date the row gave (null: none). */
  key: string;
  name: string;
  metadataId: string;
  S: string;
  subject: string;
  publisher: string;
  /** When the video was published. */
  created: number;
  /** The older keys; `legacy` for the oldest kind, kept from before July 2025. */
  keys: { prefix: string; legacy: boolean }[];
}

const HOUR = 60 * 60_000;
/** When videos were published, for rows that do not say. */
const dates = new Map<string, Promise<number | null>>();
/**
 * When a video was published, from the search its own page makes (service.ts video()), in the
 * background lane. Null when the node has no listing of it: asked again an hour later.
 */
function publishedAt(name: string, metadataId: string): Promise<number | null> {
  const k = `${name.toLowerCase()}/${metadataId}`;
  let p = dates.get(k);
  if (!p) {
    const asked = search({ service: 'DOCUMENT', identifier: metadataId, name, exactmatchnames: true, limit: 1 }, { lane: 'background' }).then((rows) => {
      const r = rows.find((x) => x.identifier === metadataId);
      // A deleted listing's row is the placeholder's few bytes.
      return r && r.size > 64 ? r.created : null;
    });
    const forget = (wait: number) => setTimeout(() => dates.get(k) === asked && dates.delete(k), wait);
    asked.then(
      (at) => at === null && forget(HOUR),
      () => {
        // A failed search: the rows still on screen ask again in a minute.
        forget(RETRY);
        setTimeout(changed, RETRY + 100);
      },
    );
    dates.set(k, (p = asked));
  }
  return p;
}

/**
 * The thread of a video in a list, as the Watch page has it (threads.ts). Its older keys go by when
 * the video was published: a row that does not say has it looked up first. Null when the node has
 * no listing of the video (as its Watch page, it shows no comments then).
 */
export async function videoComments(v: { name: string; metadataId: string; created: number | null }): Promise<VideoComments | null> {
  const created = v.created ?? (await publishedAt(v.name, v.metadataId));
  if (created === null) return null;
  const t = videoThread({ ...v, created });
  const keys = (await threadPrefixes(t)).map((p) => ({ prefix: p.prefix, legacy: p.role === 'legacy' }));
  return { key: `${v.name}/${v.metadataId}/${v.created}`, name: v.name, metadataId: v.metadataId, S: threadKey(t.subject), subject: t.subject, publisher: t.publisher, created, keys };
}

/** The older rows of each key; the oldest kind only from the video's own time (threads.ts). */
function olderOf(t: VideoComments): OlderRows[] {
  const since = t.created - 60_000;
  return t.keys.map(({ prefix, legacy: old }) => ({
    prefix,
    rows: old ? (byOldKey.get(prefix) ?? []).filter((r) => since <= r.created && r.created < LEGACY_COMMENTS_UNTIL) : (byKey.get(prefix) ?? []),
  }));
}
const tinyKey = (r: Tqc1Row) => `${rowKey(r)}/${r.updated ?? r.created}`;

/**
 * The listings of the Super Likes of videos whose thread has an answer to something that is not in
 * it, by video: when they were read, or the search failed.
 */
const superLikes = new Map<string, { at: number; rows?: SuperLikeRow[] }>();
const likesKey = (t: VideoComments) => `${t.name.toLowerCase()}/${t.metadataId}`;
const asking = new Map<string, Promise<void>>();
/** Reads a video's Super Like listings (their messages not read), as its Watch page searches them. */
function readSuperLikes(t: VideoComments): Promise<void> {
  const k = likesKey(t);
  let p = asking.get(k);
  if (!p) {
    p = superlikeListings({ name: t.name, metadataId: t.metadataId, created: t.created }, true)
      .then(
        (found) => void superLikes.set(k, { at: Date.now(), rows: found.map(({ r }) => ({ name: r.name, identifier: r.identifier, created: r.created })) }),
        () => {
          // Kept as it was; asked again in a minute, by the rows still on screen.
          superLikes.set(k, { ...superLikes.get(k), at: Date.now() - TTL + RETRY });
          setTimeout(changed, RETRY + 100);
        },
      )
      .then(changed)
      .finally(() => asking.delete(k));
    asking.set(k, p);
  }
  return p;
}

/** Per thread (one per row): what it last gave, whether it has answers to something not in it, and when. */
const memo = new WeakMap<VideoComments, { at: number; items: QComment[] | undefined; open: boolean }>();
/**
 * The comments of a video as its Watch page lists them, as far as they are known: undefined until
 * the lists cover it. The same list is returned until something here changes.
 */
export function commentsNow(t: VideoComments): QComment[] | undefined {
  const hit = memo.get(t);
  if (hit?.at === version) return hit.items;
  let items: QComment[] | undefined;
  let open = hit?.open ?? false;
  if (covers(t.created) && (!t.keys.some((k) => k.legacy) || legacy.at > 0)) {
    const older = olderOf(t);
    const tiny = older.flatMap((o) => o.rows).filter((r) => r.size <= TINY);
    if (tiny.every((r) => gone.has(tinyKey(r))))
      ({ items, open } = threadComments(
        {
          S: t.S,
          subject: t.subject,
          publisher: t.publisher,
          rows: byThread.get(t.S) ?? [],
          older,
          gone: new Set(tiny.filter((r) => gone.get(tinyKey(r))).map(rowKey)),
        },
        superLikes.get(likesKey(t))?.rows,
      ));
    // Only the bodies of tiny older comments are still to be read (one listed again, as deleted or
    // changed): what was shown stays until they are, so the count does not go and come back.
    else items = hit?.items;
  }
  memo.set(t, { at: version, items, open });
  return items;
}

const slot = limiter(4);
let saving = 0;
function saveGone(): void {
  clearTimeout(saving);
  saving = window.setTimeout(() => {
    const said: Record<string, boolean> = {};
    for (const [k, v] of gone) if (v !== null) said[k] = v;
    void idb.set(GONE_KEY, said);
  }, 1500);
}
/** Reads whether a tiny older comment was deleted. Each is read once; true when this read it. */
function readTiny(r: Tqc1Row, signal?: AbortSignal): Promise<boolean> {
  return slot(async () => {
    if (signal?.aborted || gone.has(tinyKey(r))) return false;
    const text = await getText(`/arbitrary/${OLDER_SERVICE}/${enc(r.name)}/${enc(r.identifier)}`, 10_000).catch(() => null);
    gone.set(tinyKey(r), text == null ? null : text.trim() === '' || text.trim() === 'D');
    if (text != null) saveGone();
    return true;
  });
}

/** Reads what is missing to count a video's comments. For rows on screen only: `signal` is aborted when it has left. */
export async function readComments(t: VideoComments, signal?: AbortSignal): Promise<void> {
  await restored();
  if (Date.now() - lists.at >= TTL) {
    const p = load(readNewest);
    if (!covers(t.created)) await p;
  }
  if (signal?.aborted) return;
  if (!recent(t.created) && Date.now() - lists.full >= FULL_TTL) {
    wantAll.add(signal);
    const p = load(readAll);
    if (!covers(t.created)) await p;
  }
  if (signal?.aborted) return;
  if (t.keys.some((k) => k.legacy) && Date.now() - legacy.at >= FULL_TTL) {
    const p = load(readLegacy);
    if (!legacy.at) await p;
  }
  if (signal?.aborted || !covers(t.created)) return;
  const tiny = olderOf(t)
    .flatMap((o) => o.rows)
    .filter((r) => r.size <= TINY && !gone.has(tinyKey(r)));
  // Reads given up because the row left the screen change nothing: the rows on screen are not told.
  if (tiny.length && (await Promise.all(tiny.map((r) => readTiny(r, signal)))).some(Boolean)) changed();
  if (signal?.aborted) return;
  // An answer to something not in the thread shows as a comment, unless it answers one of the
  // video's Super Likes: they are asked for only for such a thread, once in 20 minutes.
  commentsNow(t);
  if (!memo.get(t)?.open || Date.now() - (superLikes.get(likesKey(t))?.at ?? 0) < TTL) return;
  await readSuperLikes(t);
}

// ---------------------------------------------------------------- a channel's numbers (channelStats.ts)

/**
 * Every comment on the network, as far as the lists have them: the shared ones and both older
 * kinds. The whole lists are read again once they are 20 minutes old (`fresh`: now). Throws while
 * there are none.
 */
export async function allComments(fresh = false): Promise<SearchRow[]> {
  await restored();
  await Promise.all([(fresh || Date.now() - lists.full >= TTL) && load(readWhole), (fresh || Date.now() - legacy.at >= TTL) && load(readLegacy)]);
  if (!lists.full || !legacy.at) throw new Error('The comment lists could not be read.');
  return [...lists.shared.map((r) => ({ ...r, service: TQC1_SERVICE })), ...[...lists.older, ...legacy.rows].map((r) => ({ ...r, service: OLDER_SERVICE }))];
}
