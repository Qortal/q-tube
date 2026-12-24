// Likes, replies and quick reactions on Revs, read and sent the way Torq does (formats in
// revSocialFormat.ts), so the same likes and replies show in both apps. Comments written to the
// Torq Standard (tqc1) on a Rev are read too and shown in the same list; they are never written
// from here. Nothing here touches React: the hooks are in revQueries.ts.
//
// What the screens use (use… and deleteRevReplyFlow from revQueries.ts, the rest from here):
//   counts on a Rev card   useRevCounts(rev)                  likes, replies (null: not known), liked, own
//   the heart              useRevLikes(rev, open)             known, count, likers, liked, waiting, saving, own
//                          useRevLike(rev).mutate(on)         like or unlike at once (one approval)
//   a double-tap           queueRevLikeTap(rev, liked)        waits for approval; false: not queued
//                          revLikedNow(rev)                   liked? (reads its likes when not known)
//   (pass the Rev with its `created`: the shared index has only the week's likes and replies)
//   replies                useRevReplies(rev, open)           newest first, with what is sent or waits
//                          useRevRepliesPeek(rev, open, n)    the newest n and how many in all (a
//                                                             card beside a Rev card's count)
//                          useSendRevReply(rev).mutate({ text, as })
//                          deleteRevReplyFlow(rev, reply)     asks first; your own replies only
//                          a reply: name, text (plain), createdAt, author (the Rev's), own,
//                          state ('sending' | 'waiting'), source ('torq' | 'tqc1': read only),
//                          to (whom a tqc1 answer answers), app (another app's label)
//   quick reactions       QUICK_REACTIONS, queueRevReactionTap(rev, emoji),
//                          takeBackRevReactionTap(reply.waitingId)
//   waiting for approval   useRevPending(name?), useRevPendingNames(), saveRevPending(name),
//                          discardRevPendingFor(name)
//                          (nothing waiting can be taken back while it is being saved: `saving`)
//   "From watching Revs"   revViewerClosed() as the viewer closes; useRevSummary() says when to
//                          show it (auto: save at once); closeRevSummary()
//   without React          refreshRevEngagement(), revCounts(rev, name), revLikeState(rev, name),
//                          likeRev(rev, on), fetchRevReplies(rev) and revRepliesView(…),
//                          sendRevReply(rev, text, as), deleteRevReply(rev, reply)
// Your own Revs (under any of your names) cannot be liked or reacted to; replying is allowed.
// Likes, replies and reactions go out under the active name (a reply can name another of yours).
// Every one is a public publish with a small fee; waiting ones are saved together, one approval.
//
// What the node is asked:
//  - for every Rev at once, two searches that are the same for everyone (the week's likes and
//    replies), in the background lane, with the Revs list and at most every 5 minutes: the
//    counts on cards and buttons. The last full answer is kept on this device.
//  - for one Rev, only when its likes or replies are opened: its likes, its replies (and their
//    bodies) and its tqc1 comments. Its likes also while it is shown in the viewer when the
//    shared index cannot tell them (its like search failed, or the Rev is older than the week).
//    The card beside a Rev card's reply count asks the same, but only the newest bodies.
import { HOST, idb, qr, search, type SearchRow } from './core';
import { commentText, comments } from './comments';
import type { QComment } from './commentTree.ts';
import { REV_WINDOW } from './rev';
import {
  consumeQueuedNames,
  discardRevPending,
  flushRevPending,
  onRevPending,
  pendingCount,
  pendingNames,
  pendingOf,
  queueRevLike,
  queueRevReaction,
  revPendingSaving,
  takeBackRevReaction,
  unqueueRevLike,
  type FlushResult,
  type PendingBatch,
  type PendingReaction,
} from './revPending.ts';
import {
  buildRevEngagement,
  cleanReplyText,
  countRevReplies,
  isGoneRow,
  isTorqId,
  isTorqName,
  LIKE_HEAD,
  LIKED64,
  likersFromRows,
  mergeRevReplies,
  newRevReplyId,
  overlayLikers,
  QUICK_REACTIONS,
  readRevReplyBody,
  REV_REPLY_LIST_LIMIT,
  REV_REPLY_PREFIX,
  revKey,
  revLikeId,
  revReplyPrefix,
  revReplyResource,
  torqReplyKeys,
  UNLIKED64,
  type LikeChange,
  type RevEngagement,
  type RevLiker,
  type RevRef,
  type RevReplyTarget,
} from './revSocialFormat.ts';
import { asName, currentSession, isMine, noNameText, publish, rowText } from './service';
import { isHubDecline } from './store';
import type { CommentThread } from './threads';
import { qdnSubject, threadKey } from './tqc1.ts';

export type {
  FlushResult,
  PendingReaction,
  RevEngagement,
  RevLiker,
  RevRef,
  RevReplyTarget,
};
export {
  QUICK_REACTIONS,
  REV_REPLY_MAX,
  revMention,
} from './revSocialFormat.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------- what changed here

let version = 0;
const subs = new Set<() => void>();
function changed(): void {
  version += 1;
  subs.forEach((f) => f());
}
onRevPending(changed);

/** Told when anything shown about Rev likes and replies changes: the index, sends, the queue. */
export function onRevSocial(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}
export const revSocialVersion = () => version;

/** The name likes and replies go out under (the active name), or null when signed out. */
export function revActiveName(): string | null {
  const s = currentSession();
  return s ? s.activeName || s.primaryName || s.names[0] || null : null;
}

/** The active name (or `as`, one of yours); "Sign in with a Qortal name to …" without one. */
function nameFor(what: string, as?: string | null): string {
  if (!revActiveName())
    throw new Error(noNameText(`Sign in with a Qortal name to ${what}.`));
  return asName(as).name;
}

// ---------------------------------------------------------------- the shared index

const INDEX_KEY = 'rev-engagement-v1';
/** The index is read again when the Revs list is refreshed and the index is older than this. */
const INDEX_TTL = 5 * 60_000;
/** After a failed or partial read, not again before this. */
const INDEX_RETRY = 30_000;
/** A kept index is shown at once when it is younger than this. */
const INDEX_KEEP = 86_400_000;
const PAGE = 1000;
const PAGES = 5;

/** The index as known here: a half is null when its search failed and nothing was known before. */
export type RevIndex = Omit<RevEngagement, 'likes' | 'replies'> & {
  likes: RevEngagement['likes'] | null;
  replies: RevEngagement['replies'] | null;
};

let index: RevIndex | null = null;
let indexRead: Promise<void> | null = null;
let indexTried = 0;
let snapshotRead = false;
/** Counted from this time on, when Revs from before the week show with their counts. */
let countFrom = Infinity;
/** A first read has finished (whether or not it answered). */
let indexSettled = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** The index as known now (null before the first read). */
export const revEngagementNow = (): RevIndex | null => index;

/**
 * The index can tell this Rev's likes or replies: that half was read, and the Rev is not older
 * than the week it asks for (a Rev without `created` is taken as one of the week's).
 */
function indexCovers(rev: RevRef, half: 'likes' | 'replies'): boolean {
  if (!index?.[half]) return false;
  return !(
    typeof rev.created === 'number' &&
    rev.created > 0 &&
    rev.created < index.since
  );
}

/**
 * The week's rows under one prefix, oldest first, a page at a time. `cut`: there were more than
 * the pages allow.
 */
async function weekRows(
  prefix: string,
  since: number
): Promise<{ rows: SearchRow[]; cut: boolean }> {
  const rows: SearchRow[] = [];
  const seen = new Set<string>();
  let after = since;
  for (let page = 0; page < PAGES; page += 1) {
    const found = await search(
      {
        service: 'DOCUMENT',
        identifier: prefix,
        prefix: true,
        after,
        limit: PAGE,
      },
      { lane: 'background' }
    );
    for (const r of found) {
      const k = `${r.name}\n${r.identifier}`;
      // The node also lists identifiers that only contain the prefix, in any case.
      if (!r.identifier?.startsWith(prefix) || seen.has(k)) continue;
      seen.add(k);
      rows.push(r);
    }
    if (found.length < PAGE) return { rows, cut: false };
    // The last millisecond again: two rows can share it (the repeats are skipped).
    after = Math.max(after + 1, found[found.length - 1].created - 1);
  }
  return { rows, cut: true };
}

/**
 * Read the likes and replies of the week's Revs, when the index is older than `maxAgeMs`
 * (5 minutes). Two searches, the same for everyone (`after` is rounded to the hour), in the
 * background lane. The last full index is kept on this device and shown at once next time.
 */
export function refreshRevEngagement(
  opts: { maxAgeMs?: number } = {}
): Promise<void> {
  return readIndex(opts.maxAgeMs ?? INDEX_TTL, false);
}

const hour = (t: number) => Math.floor(t / 3_600_000) * 3_600_000;

/**
 * Revs from before the week show with their counts (a channel's, day by day): the likes and replies
 * are read from this Rev's time on, still in two searches for all of them.
 */
export function countRevsFrom(created: number): void {
  const from = hour(created);
  if (!(from > 0) || from >= Math.min(countFrom, index?.since ?? Infinity))
    return;
  countFrom = from;
  const again = () => {
    indexTried = 0;
    void readIndex(0, false);
  };
  // One read may be on its way with the later time.
  if (indexRead) void indexRead.then(again);
  else again();
}

function readIndex(maxAgeMs: number, retry: boolean): Promise<void> {
  if (indexRead) return indexRead;
  indexRead = (async () => {
    if (!snapshotRead) {
      snapshotRead = true;
      const kept = await idb.get<RevEngagement>(INDEX_KEY);
      if (
        !index &&
        kept &&
        typeof kept.at === 'number' &&
        Date.now() - kept.at < INDEX_KEEP &&
        kept.likes &&
        kept.replies
      ) {
        index = kept;
        changed();
      }
    }
    const now = Date.now();
    const since = Math.min(countFrom, hour(now - REV_WINDOW));
    const fresh =
      index &&
      index.complete &&
      index.since <= since &&
      now - index.at < maxAgeMs;
    if (fresh || now - indexTried < INDEX_RETRY) return;
    indexTried = now;
    const [likes, replies] = await Promise.allSettled([
      weekRows(LIKE_HEAD, since),
      weekRows(REV_REPLY_PREFIX, since),
    ]);
    // A search that failed is tried once more a little later (then with the Revs list again).
    if (
      !retry &&
      (likes.status === 'rejected' || replies.status === 'rejected')
    ) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(
        () => void readIndex(0, true),
        INDEX_RETRY + 1000
      );
    }
    if (likes.status === 'rejected' && replies.status === 'rejected') return;
    const complete =
      likes.status === 'fulfilled' &&
      replies.status === 'fulfilled' &&
      !likes.value.cut &&
      !replies.value.cut;
    const next: RevIndex = buildRevEngagement(
      likes.status === 'fulfilled' ? likes.value.rows : [],
      replies.status === 'fulfilled' ? replies.value.rows : [],
      { at: Date.now(), since, complete }
    );
    // A search that failed keeps what the last one found, or stays unknown (never "none").
    if (likes.status === 'rejected') next.likes = index?.likes ?? null;
    if (replies.status === 'rejected') next.replies = index?.replies ?? null;
    index = next;
    changed();
    if (complete) void idb.set(INDEX_KEY, next);
  })().finally(() => {
    indexRead = null;
    if (!indexSettled) {
      indexSettled = true;
      changed();
    }
  });
  return indexRead;
}

let soonTimer: ReturnType<typeof setTimeout> | undefined;
/** After your own like, reply or save: read the index again once, a little later. */
function refreshSoon(delayMs = 8000): void {
  clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    indexTried = 0;
    void readIndex(0, false);
  }, delayMs);
}

// ---------------------------------------------------------------- likes

/** How long a like or unlike sent from here wins over the node's lists. */
const SENT_KEEP = 30 * 60_000;
interface SentLike {
  name: string;
  revIdentifier: string;
  on: boolean;
  at: number;
}
const likeKey = (name: string, revIdentifier: string) =>
  `${name.toLowerCase()}\n${revIdentifier}`;
const sentLikes = new Map<string, SentLike>();
/** Likes and unlikes waiting for the approval in Qortal Hub or GO: what they will be. */
const savingLikes = new Map<string, boolean>();

function noteSentLike(name: string, revIdentifier: string, on: boolean): void {
  const key = likeKey(name, revIdentifier);
  sentLikes.delete(key);
  sentLikes.set(key, { name, revIdentifier, on, at: Date.now() });
  if (sentLikes.size > 500)
    sentLikes.delete(sentLikes.keys().next().value as string);
  changed();
}

/** What a Rev's own like search found, and when it was asked, by Rev identifier. */
const ownLikeReads = new Map<string, { likers: RevLiker[]; at: number }>();

/**
 * Who likes one Rev, from its own search: only when its likes are opened, or when the shared
 * index cannot tell (revLikesNeedOwnRead) and the Rev is shown. Its likes show from it until the
 * index is read again.
 */
export async function fetchRevLikes(rev: RevRef): Promise<RevLiker[]> {
  const id = revLikeId(rev.identifier);
  const at = Date.now();
  // The node's identifier search also finds identifiers that contain this one: likersFromRows
  // keeps only this one.
  const rows = await search({ service: 'DOCUMENT', identifier: id, limit: 0 });
  const likers = likersFromRows(rows, id);
  ownLikeReads.delete(rev.identifier);
  ownLikeReads.set(rev.identifier, { likers, at });
  if (ownLikeReads.size > 300)
    ownLikeReads.delete(ownLikeReads.keys().next().value as string);
  changed();
  return likers;
}

/**
 * The shared index cannot tell this Rev's likes (its like search failed, or the Rev is older
 * than the week it asks for): the Rev's own search is needed while it is shown. False before the
 * index was first read.
 */
export const revLikesNeedOwnRead = (rev: RevRef) =>
  indexSettled && !indexCovers(rev, 'likes');

export interface RevLikeState {
  /** The node's likes are known (else count and likers are only what was sent from here). */
  known: boolean;
  count: number;
  /** The newest first. */
  likers: RevLiker[];
  /** The active name likes it (sent, being sent or waiting for approval). */
  liked: boolean;
  /** The active name's like waits on this device for approval. */
  waiting: boolean;
  /** A like or unlike of the active name is being approved or sent (alone or with what waited). */
  saving: boolean;
  /** A Rev under one of your names: it cannot be liked. */
  own: boolean;
}

/**
 * The likes of a Rev as they show: the newer of its own search (when it was read) and the shared
 * index (when it covers the Rev), with what was sent, is being sent or waits here.
 */
export function revLikeState(rev: RevRef, name: string | null): RevLikeState {
  const now = Date.now();
  const changes: LikeChange[] = [];
  for (const s of sentLikes.values())
    if (s.revIdentifier === rev.identifier && now - s.at < SENT_KEEP)
      changes.push({ name: s.name, on: s.on, at: s.at });
  let saving = false;
  let waiting = false;
  if (name) {
    const target = savingLikes.get(likeKey(name, rev.identifier));
    const queued = pendingOf(name).likes[rev.identifier];
    if (target !== undefined) {
      saving = true;
      changes.push({ name, on: target, at: now, force: true });
    } else if (queued) {
      waiting = true;
      saving = revPendingSaving(name);
      changes.push({ name, on: true, at: queued.at, force: true });
    }
  }
  const read = ownLikeReads.get(rev.identifier);
  const ix = indexCovers(rev, 'likes') ? index : null;
  const base =
    read && (!ix || read.at >= ix.at)
      ? read.likers
      : ix
        ? (ix.likes?.[revKey(rev.identifier)] ?? [])
        : null;
  const likers = overlayLikers(base ?? [], changes);
  return {
    known: base !== null,
    count: likers.length,
    likers,
    liked: Boolean(name && likers.some((l) => same(l.name, name))),
    waiting,
    saving,
    own: isMine(rev.name),
  };
}

/**
 * Whether the active name likes a Rev, reading the Rev's own likes first when they are not known
 * yet (the shared index has not answered): a like on top of one already there would cost a
 * second fee for nothing. Throws when they cannot be read.
 */
export async function revLikedNow(rev: RevRef): Promise<boolean> {
  const name = revActiveName();
  let state = revLikeState(rev, name);
  if (!state.known) {
    await fetchRevLikes(rev);
    state = revLikeState(rev, name);
  }
  return state.liked;
}

/**
 * Like or unlike a Rev at once as the active name (one approval in Qortal Hub or GO, one
 * small publish fee), as Torq's heart does. A like that waits on this device is only taken
 * back (nothing is published) when `on` is false.
 */
export async function likeRev(
  rev: RevRef,
  on: boolean
): Promise<'saved' | 'unqueued'> {
  const name = nameFor('like a Rev');
  if (isMine(rev.name)) throw new Error('You cannot like your own Rev.');
  const queued = pendingOf(name).likes[rev.identifier];
  // It is in the save that runs now: it would be published anyway.
  if (queued && revPendingSaving(name))
    throw new Error('This like is being saved now. Try again when it is done.');
  if (queued && !on) {
    unqueueRevLike(name, rev.identifier);
    return 'unqueued';
  }
  const key = likeKey(name, rev.identifier);
  if (savingLikes.has(key))
    throw new Error('Your last like of this Rev is still being saved.');
  savingLikes.set(key, on);
  changed();
  const identifier = revLikeId(rev.identifier);
  try {
    if (on)
      await publish({ name, service: 'DOCUMENT', identifier, data64: LIKED64 });
    // As Torq takes a like back: the same resource again, as "D".
    else
      await qr({
        action: 'PUBLISH_MULTIPLE_QDN_RESOURCES',
        resources: [
          { name, service: 'DOCUMENT', identifier, data64: UNLIKED64 },
        ],
      });
  } finally {
    savingLikes.delete(key);
    changed();
  }
  if (queued) unqueueRevLike(name, rev.identifier);
  noteSentLike(name, rev.identifier, on);
  refreshSoon();
  return 'saved';
}

// ---------------------------------------------------------------- replies

export interface RevReply {
  name: string;
  identifier: string;
  /** Plain text: shown as text, never as HTML. */
  text: string;
  /** When it was written (0: unknown, sorts last). */
  createdAt: number;
  /** A Torq Rev reply, or a comment written to the Torq Standard (tqc1: only read here). */
  source: 'torq' | 'tqc1';
  /** The reply it answers (not there: it answers the Rev). */
  replyTo?: RevReplyTarget;
  /** A tqc1 comment written in another app: that app's name, to show as a label. */
  app?: string | null;
  /** Written by the Rev's publisher. */
  author: boolean;
  /** Under one of your names. */
  own: boolean;
  /** Being sent now, or waiting on this device for approval (a quick reaction). */
  state?: 'sending' | 'waiting';
  /** The queue id of a waiting reaction (to take it back). */
  waitingId?: string;
}

/** The thread a Rev has in the Torq Standard; no older Q-Tube comment keys (primary ''). */
export const revThread = (rev: RevRef): CommentThread => ({
  subject: qdnSubject('DOCUMENT', rev.name, rev.identifier),
  publisher: rev.name,
  primary: '',
  created: null,
});
/** The key of that thread in the engagement index (lib/service.ts engagement()). */
export const revThreadKey = (rev: RevRef) => threadKey(revThread(rev).subject);

/** Whose it is can change with the account (signing in, a new name): marked as it shows. */
const mark = (
  rev: RevRef,
  r: Omit<RevReply, 'author' | 'own'> & Partial<RevReply>
): RevReply => ({
  ...r,
  author: same(r.name, rev.name),
  own: isMine(r.name),
});

/** Torq's list: the newest 60 replies, without the deleted ones. */
async function torqReplyRows(rev: RevRef): Promise<SearchRow[]> {
  const prefix = revReplyPrefix(rev.identifier);
  const rows = await search({
    service: 'DOCUMENT',
    identifier: prefix,
    prefix: true,
    reverse: true,
    limit: REV_REPLY_LIST_LIMIT,
  });
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = `${r.name}\n${r.identifier}`;
    if (typeof r.name !== 'string' || seen.has(k)) return false;
    seen.add(k);
    return r.identifier?.startsWith(prefix) && !isGoneRow(r);
  });
}

/** A glance at a Rev's newest replies (the card beside the count on a Rev card), not all of them. */
export interface RevRepliesPeek {
  /** Of Torq's replies, the bodies of this many of the newest are read; the others are counted. */
  read: number;
  /** Torq replies by these names are neither read nor counted (channels you hid). */
  skip?: (name: string) => boolean;
  /** Once aborted (the card closed), bodies still waiting their turn are not read. */
  signal?: AbortSignal;
}

/**
 * Torq's replies to a Rev, their bodies checked as Torq checks them. `missing`: bodies the node
 * did not serve (not those that failed the checks). Throws when none of them was served. With
 * `peek`, only the newest are read; `unread`: the identifiers of the others.
 */
async function torqReplies(
  rev: RevRef,
  peek?: RevRepliesPeek
): Promise<{ replies: RevReply[]; missing: number; unread: string[] }> {
  const listed = await torqReplyRows(rev);
  const skip = peek?.skip;
  const all = skip ? listed.filter((r) => !skip(r.name)) : listed;
  const rows = peek ? all.slice(0, peek.read) : all;
  const texts = await Promise.all(
    rows.map((r) => rowText('DOCUMENT', r, peek?.signal))
  );
  const missing = texts.filter((t) => t === null).length;
  if (rows.length && missing === rows.length)
    throw new Error('The replies did not load.');
  const replies = texts.flatMap((t, i) => {
    const b = t === null ? null : readRevReplyBody(t, rows[i], rev);
    return b
      ? [
          mark(rev, {
            name: b.name,
            identifier: b.identifier,
            text: b.text,
            createdAt: b.createdAt,
            source: 'torq' as const,
            ...(b.replyTo && { replyTo: b.replyTo }),
          }),
        ]
      : [];
  });
  return {
    replies,
    missing,
    unread: all.slice(rows.length).map((r) => r.identifier),
  };
}

/**
 * The Rev's tqc1 comments, answers included, as one flat list. `toKey`: the parent key of an
 * answer whose parent is not a tqc1 comment (a Torq reply, see torqReplyKeys).
 */
async function tqc1Replies(
  rev: RevRef
): Promise<(RevReply & { toKey?: string })[]> {
  const data = await comments(revThread(rev));
  const flat: { c: QComment; to?: RevReplyTarget }[] = [];
  const walk = (list: QComment[], to?: RevReplyTarget) => {
    for (const c of list) {
      if (!c.deleted && !c.hidden) flat.push({ c, to });
      walk(c.replies, { name: c.name, identifier: c.identifier });
    }
  };
  walk(data.items);
  const out = await Promise.all(
    flat.map(async ({ c, to }) => {
      let text = c.text ?? '';
      if (c.more || c.text === null)
        text = await commentText(c).then(
          (t) => t.text,
          () => text
        );
      text = (text ?? '').trim();
      return text
        ? mark(rev, {
            name: c.name,
            identifier: c.identifier,
            text,
            createdAt: c.created,
            source: 'tqc1',
            ...(to && { replyTo: to }),
            ...(!to && c.to ? { toKey: c.to } : {}),
            ...(c.app ? { app: c.app } : {}),
          })
        : null;
    })
  );
  return out.filter((r): r is RevReply & { toKey?: string } => Boolean(r));
}

/** A Rev's replies as read from the node. */
export interface RevRepliesRead {
  replies: RevReply[];
  /** One of the two lists, or some reply bodies, did not load. */
  partial: boolean;
  /** A glance (`peek`): Torq replies listed but not read (always none without it). */
  unread: string[];
}

/**
 * A Rev's replies from the node, the newest first: Torq's (bodies checked as Torq checks them)
 * and the Rev's tqc1 comments. With `peek`, of Torq's replies only the newest are read.
 */
export async function fetchRevReplies(
  rev: RevRef,
  peek?: RevRepliesPeek
): Promise<RevRepliesRead> {
  const [torq, tq] = await Promise.allSettled([
    torqReplies(rev, peek),
    tqc1Replies(rev),
  ]);
  if (torq.status === 'rejected' && tq.status === 'rejected') throw torq.reason;
  const listed = torq.status === 'fulfilled' ? [...torq.value.replies] : [];
  const answers = tq.status === 'fulfilled' ? tq.value : [];
  // A tqc1 answer to a Torq reply stands under it, as answers to tqc1 comments do.
  const keys = answers.some((r) => r.toKey) ? torqReplyKeys(listed) : null;
  for (const { toKey, ...r } of answers) {
    const replyTo = toKey ? keys?.get(toKey) : undefined;
    listed.push(replyTo ? { ...r, replyTo } : r);
  }
  const replies = mergeRevReplies({
    waiting: [],
    sending: [],
    listed,
    sent: [],
    deleted: new Set(),
  });
  return {
    replies,
    partial:
      torq.status === 'rejected' ||
      tq.status === 'rejected' ||
      torq.value.missing > 0,
    unread: torq.status === 'fulfilled' ? torq.value.unread : [],
  };
}

/** How long a reply sent from here shows before the node lists it. */
const SENT_REPLY_KEEP = 60 * 60_000;
const sentReplies = new Map<string, { r: RevReply; at: number }[]>();
const sendingReplies = new Map<string, RevReply[]>();
const deletedReplies = new Set<string>();

function noteSentReply(revIdentifier: string, r: RevReply): void {
  const list = (sentReplies.get(revIdentifier) ?? []).filter(
    (x) => x.r.identifier !== r.identifier
  );
  sentReplies.set(revIdentifier, [...list, { r, at: Date.now() }]);
  changed();
}

function sentFor(revIdentifier: string): RevReply[] {
  const now = Date.now();
  const left = (sentReplies.get(revIdentifier) ?? []).filter(
    (x) => now - x.at < SENT_REPLY_KEEP && !deletedReplies.has(x.r.identifier)
  );
  if (left.length) sentReplies.set(revIdentifier, left);
  else sentReplies.delete(revIdentifier);
  return left.map((x) => x.r);
}

/** The reactions of `name` waiting for approval under this Rev. */
const waitingOf = (rev: RevRef, name: string | null) =>
  name
    ? pendingOf(name).reactions.filter(
        (p) => p.revIdentifier === rev.identifier
      )
    : [];

/**
 * A Rev's replies as they show: reactions waiting for approval and replies being sent on top,
 * then the rest newest first, with what was sent from here and without what was deleted.
 * Waiting reactions show as being sent while they are being saved (they cannot be taken back).
 */
export function revRepliesView(
  rev: RevRef,
  node: RevReply[],
  name: string | null
): RevReply[] {
  const saving = revPendingSaving(name);
  const waiting = waitingOf(rev, name).map((p) =>
    mark(rev, {
      name: name!,
      identifier: p.identifier,
      text: p.emoji,
      createdAt: p.at,
      source: 'torq',
      state: saving ? 'sending' : 'waiting',
      waitingId: p.id,
    })
  );
  return mergeRevReplies({
    waiting,
    sending: sendingReplies.get(rev.identifier) ?? [],
    listed: node,
    sent: sentFor(rev.identifier),
    deleted: deletedReplies,
  }).map((r) => mark(rev, r));
}

/**
 * Of the replies a glance listed but did not read (`unread`), how many still count: not deleted
 * here, nor among `shown` (the replies as they show, which have what was sent from here).
 */
export function revRepliesUnread(
  unread: readonly string[],
  shown: readonly RevReply[]
): number {
  if (!unread.length) return 0;
  const seen = new Set(shown.map((r) => r.identifier));
  return unread.filter((id) => !seen.has(id) && !deletedReplies.has(id)).length;
}

/**
 * How many replies a Rev has before its list is read: the shared index (not deleted, bodies
 * not checked, as Torq counts them), with what was sent, is being sent or waits here, and
 * `tqc1` comments counted by the engagement index. Null when the index cannot tell (not read,
 * its reply search failed, or the Rev is older than its week).
 */
export function revReplyCount(
  rev: RevRef,
  name: string | null,
  tqc1 = 0
): number | null {
  if (!indexCovers(rev, 'replies')) return null;
  return countRevReplies({
    listed: index?.replies?.[revKey(rev.identifier)] ?? [],
    sent: [
      ...sentFor(rev.identifier),
      ...(sendingReplies.get(rev.identifier) ?? []),
    ].map((r) => r.identifier),
    deleted: deletedReplies,
    waiting: waitingOf(rev, name).length,
    tqc1,
  });
}

/**
 * What a Rev card shows: likes and replies, from the shared index (null: not known, show no
 * number).
 */
export function revCounts(
  rev: RevRef,
  name: string | null,
  /** The engagement index's comment counts by thread key (tqc1 comments), when loaded. */
  tqc1?: Record<string, number> | null
): {
  likes: number | null;
  replies: number | null;
  liked: boolean;
  own: boolean;
} {
  const likes = revLikeState(rev, name);
  return {
    likes: likes.known ? likes.count : null,
    replies: revReplyCount(rev, name, tqc1?.[revThreadKey(rev)] ?? 0),
    liked: likes.liked,
    own: likes.own,
  };
}

/**
 * Reply to a Rev (or to one of its replies, `replyTo`) as the active name (or `as`, another of
 * yours), in Torq's format: one approval and one small publish fee. The text is cleaned as Torq
 * cleans it (300 characters). It shows at once.
 */
export async function sendRevReply(
  rev: RevRef,
  text: string,
  as?: string | null,
  replyTo?: RevReplyTarget
): Promise<RevReply> {
  const name = nameFor('reply', as);
  if (!cleanReplyText(text)) throw new Error('Write a reply first.');
  if (!isTorqName(name))
    throw new Error(`Replies from “${name}” cannot be shown in Torq.`);
  if (!isTorqName(rev.name) || !isTorqId(rev.identifier))
    throw new Error('This Rev cannot take replies.');
  const identifier = newRevReplyId(rev.identifier);
  const { resource, reply: data } = revReplyResource(
    name,
    rev,
    text,
    identifier,
    Date.now(),
    replyTo
  );
  const row = mark(rev, {
    name,
    identifier,
    text: data.text,
    createdAt: data.createdAt,
    source: 'torq',
    ...(data.replyTo && { replyTo: data.replyTo }),
  });
  sendingReplies.set(rev.identifier, [
    ...(sendingReplies.get(rev.identifier) ?? []),
    { ...row, state: 'sending' },
  ]);
  changed();
  try {
    await publish(resource);
    noteSentReply(rev.identifier, row);
  } finally {
    const left = (sendingReplies.get(rev.identifier) ?? []).filter(
      (r) => r.identifier !== identifier
    );
    if (left.length) sendingReplies.set(rev.identifier, left);
    else sendingReplies.delete(rev.identifier);
    changed();
  }
  refreshSoon();
  return row;
}

/**
 * Delete one of your Torq replies, as Torq does: the same resource again as "D" (one small
 * publish fee). Its old title and description stay on the node, and copies can stay on other
 * nodes for a while.
 */
export async function deleteRevReply(rev: RevRef, r: RevReply): Promise<void> {
  if (r.source !== 'torq' || r.state || !isMine(r.name))
    throw new Error('You can only delete your own replies.');
  const { name } = asName(r.name);
  await qr({
    action: 'PUBLISH_MULTIPLE_QDN_RESOURCES',
    resources: [
      {
        name,
        service: 'DOCUMENT',
        identifier: r.identifier,
        data64: UNLIKED64,
      },
    ],
  });
  deletedReplies.add(r.identifier);
  if (deletedReplies.size > 500)
    deletedReplies.delete(deletedReplies.values().next().value as string);
  sentFor(rev.identifier);
  changed();
  refreshSoon();
}

// ---------------------------------------------------------------- the approval queue

/**
 * A double-tap: queue a like for approval when the viewer closes. Only for someone else's Rev
 * that the active name does not like yet (`liked`: as shown; and its likes must be known, see
 * revLikesNeedOwnRead) and whose like is not being saved. True when it was queued. (The burst
 * shows either way.)
 */
export function queueRevLikeTap(
  rev: RevRef & { likeEmoji?: string },
  liked: boolean
): boolean {
  const name = revActiveName();
  if (!name || liked || isMine(rev.name)) return false;
  if (savingLikes.has(likeKey(name, rev.identifier))) return false;
  // Not known whether it is liked already: a second like would cost a second fee.
  const state = revLikeState(rev, name);
  if (!state.known || state.liked) return false;
  return queueRevLike(name, rev);
}

/** A quick reaction (QUICK_REACTIONS) on someone else's Rev, waiting for approval. */
export function queueRevReactionTap(
  rev: RevRef,
  emoji: string
): PendingReaction {
  const name = revActiveName();
  if (!name) throw new Error(noNameText('Sign in with a Qortal name to react to a Rev.'));
  if (isMine(rev.name)) throw new Error('You cannot react to your own Rev.');
  if (!(QUICK_REACTIONS as readonly string[]).includes(emoji))
    throw new Error('This reaction cannot be sent.');
  return queueRevReaction(name, rev, emoji);
}

/**
 * Take back a reaction that waits for approval (the active name's). Not while it is being saved:
 * it would be published anyway (then it can be deleted as a reply).
 */
export function takeBackRevReactionTap(id: string): boolean {
  const name = revActiveName();
  if (!name) return false;
  if (
    revPendingSaving(name) &&
    pendingOf(name).reactions.some((r) => r.id === id)
  )
    throw new Error('This reaction is being saved now.');
  return takeBackRevReaction(name, id);
}

/** What was saved shows as sent at once. */
function noteSaved(batch: PendingBatch): void {
  for (const l of batch.likes) noteSentLike(batch.name, l.revIdentifier, true);
  for (const { reply: b } of batch.reactions)
    noteSentReply(
      b.revIdentifier,
      mark(
        { name: b.revName, identifier: b.revIdentifier },
        {
          name: b.name,
          identifier: b.identifier,
          text: b.text,
          createdAt: b.createdAt,
          source: 'torq',
        }
      )
    );
}

/**
 * Save everything waiting for `name` (the active name) with one approval: one
 * PUBLISH_MULTIPLE_QDN_RESOURCES, one small publish fee for each item. Declined or failed items
 * keep waiting.
 */
export async function saveRevPending(
  name = revActiveName()
): Promise<{ result: FlushResult; error?: unknown }> {
  if (!name) return { result: 'nothing' };
  const out = await flushRevPending(name, {
    publish: (resources) =>
      qr({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources }),
    isDecline: isHubDecline,
    onSaved: noteSaved,
    timeoutMs: 300_000,
    timeoutMessage: `No answer from ${HOST}. Try again.`,
  });
  if (out.result === 'saved') refreshSoon();
  return out;
}

/** Forget everything waiting for `name` (the active name); false while it is being saved. */
export function discardRevPendingFor(name = revActiveName()): boolean {
  return Boolean(name && discardRevPending(name));
}

export const revPendingSavingNow = () => revPendingSaving(revActiveName());

/**
 * The names of yours something waits for, the active one first (likes and reactions are queued
 * under the name active at the time, and the reply box can switch names).
 */
export function revPendingNames(): string[] {
  const active = revActiveName();
  return pendingNames()
    .filter((n) => isMine(n) && pendingCount(pendingOf(n)) > 0)
    .sort((a, b) => Number(b === active) - Number(a === active));
}

// ---------------------------------------------------------------- the "From watching Revs" summary

export interface RevSummary {
  open: boolean;
  /** It saves by itself (opened as the viewer closed). */
  auto: boolean;
  /** Whose waiting likes and reactions it shows (null: the active name's). */
  name: string | null;
  /** Other names of yours with some waiting too: each gets its own, one after the other. */
  next: string[];
  /** Goes up each time it opens (for another name too). */
  seq: number;
}
let summary: RevSummary = {
  open: false,
  auto: false,
  name: null,
  next: [],
  seq: 0,
};
/** Whether the summary is open, for whom, and whether it saves by itself. */
export const revSummaryNow = () => summary;
/** Open it for `names` (one after the other; none: the active name). */
export function openRevSummary(auto = false, names: string[] = []): void {
  const [name = null, ...next] = names;
  summary = { open: true, auto, name, next, seq: summary.seq + 1 };
  changed();
}
/** Close it; it opens again for the next name with something still waiting, if any. */
export function closeRevSummary(): void {
  if (!summary.open) return;
  const next = summary.next.filter((n) => pendingCount(pendingOf(n)) > 0);
  if (next.length) openRevSummary(summary.auto, next);
  else {
    summary = {
      open: false,
      auto: false,
      name: null,
      next: [],
      seq: summary.seq,
    };
    changed();
  }
}

/**
 * Call as the Revs viewer closes: when names of yours queued something while it was open, the
 * summary opens and saves it (one approval for each name, the active one first). True when it
 * opened.
 */
export function revViewerClosed(): boolean {
  const queued = new Set(consumeQueuedNames());
  const names = revPendingNames().filter((n) => queued.has(n));
  if (!names.length) return false;
  openRevSummary(true, names);
  return true;
}
