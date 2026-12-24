// Likes, replies and quick reactions on Revs, in Torq's own formats (Torq 2.0.1 and 2.0.2), so what Q-Tube
// writes shows in Torq and Torq's show here. Nothing here reads, sends or touches React
// (scripts/test-revsocial.mjs tests it); lib/revSocial.ts does the reading and sending.
//
//   like      DOCUMENT x9qg7nNIUHvVit{h14(revId)}                      "this post has been liked"
//   unlike    the same, published again as "D" (RA==)
//   reply     DOCUMENT MhNiRYdzkaP9dz-49iuX.-{h14(revId)}-{15}-v1      JSON, title "Rev reply",
//             description ~rply{h14(rev name)}~,~rv{revId}~ and, while they fit, whom else it
//             concerns: ~rto{h14(name)}~ who it answers, ~@{h14(name)}~ each one it mentions
//   reaction  a reply whose text is one of the quick emoji
import { olderCommentKey } from './tqc1.ts';
import {
  isTorqControl,
  REV_LIKE_PREFIX,
  REV_REPLY_PREFIX,
  torqHash,
} from './torqKeys.ts';

export {
  isRevId,
  isTorqControl,
  REV_LIKE_PREFIX,
  REV_REPLY_PREFIX,
  revLikeEmoji,
  TORQ_SALT,
  torqHash,
} from './torqKeys.ts';

const h14 = (word: string) => torqHash(word, 14);

// ---------------------------------------------------------------- identifiers

/** hash("like", 14): a like of a post or a Rev is this and the hash of what is liked. */
export const LIKE_HEAD = REV_LIKE_PREFIX;
/** "this post has been liked", Torq's like body. */
export const LIKED64 = 'dGhpcyBwb3N0IGhhcyBiZWVuIGxpa2Vk';
/** "D": what an unlike or a deleted reply is published as. */
export const UNLIKED64 = 'RA==';
export const REV_REPLY_TITLE = 'Rev reply';
/** Torq's quick reactions under a Rev. */
export const QUICK_REACTIONS = ['🔥', '😍', '😂', '😮', '👏', '💯'] as const;
/** A reply's text is cut to this many characters (code points). */
export const REV_REPLY_MAX = 300;
/** Torq lists the newest 60 replies of a Rev. */
export const REV_REPLY_LIST_LIMIT = 60;
/** A deleted reply or an unlike is listed with this size, or smaller. */
export const DELETED_SIZE = 32;

/** A Rev as replies and likes need it: its publisher's name, as the node lists it, and its identifier. */
export interface RevRef {
  name: string;
  identifier: string;
  /** When it was posted, when known: the shared index has only the likes and replies of its week. */
  created?: number;
}

/** The key of a Rev in likes, replies and the engagement index: h14 of its identifier. */
export const revKey = (revIdentifier: string) => h14(revIdentifier);
export const revLikeId = (revIdentifier: string) =>
  LIKE_HEAD + h14(revIdentifier);
export const revReplyPrefix = (revIdentifier: string) =>
  `${REV_REPLY_PREFIX}${h14(revIdentifier)}-`;

/** The reply another one answers: who wrote it, and its identifier. */
export interface RevReplyTarget {
  name: string;
  identifier: string;
}
/** A `replyTo` as published, or undefined when it is not one. */
export function readRevReplyTarget(value: unknown): RevReplyTarget | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { name, identifier } = value as Record<string, unknown>;
  return isTorqName(name) && isTorqId(identifier)
    ? { name, identifier }
    : undefined;
}

/** The people a text names, as Torq reads @name and @{name}, in order. */
function namesIn(text: string): string[] {
  const all = text.matchAll(
    /@\{([^}]+)\}|(?:^|\s)@([a-zA-Z0-9_-]+)(?=\s|$)/g
  );
  return Array.from(all, (m) => (m[1] ?? m[2] ?? '').trim()).filter(Boolean);
}
/** QDN keeps this many bytes of a description. */
const DESCRIPTION_BYTES = 240;

/**
 * A reply's description, which the people it concerns are told by: the Rev's publisher, then who
 * it answers and whom it names (never its writer, nor anyone twice), while they fit.
 */
export function revReplyDescription(
  rev: RevRef,
  reply?: { name: string; text: string; replyTo?: RevReplyTarget }
): string {
  let out = `~rply${h14(rev.name)}~,~rv${rev.identifier}~`;
  if (!reply) return out;
  const told = [reply.name, rev.name].map((n) => n.trim().toLowerCase());
  const add = (name: string, mark: string) => {
    if (!isTorqName(name) || told.includes(name.trim().toLowerCase()))
      return true;
    told.push(name.trim().toLowerCase());
    const next = `${out},~${mark}${h14(name)}~`;
    if (new TextEncoder().encode(next).length > DESCRIPTION_BYTES) return false;
    out = next;
    return true;
  };
  if (reply.replyTo && !add(reply.replyTo.name, 'rto')) return out;
  for (const name of namesIn(reply.text)) if (!add(name, '@')) break;
  return out;
}

const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** `n` characters of [0-9A-Za-z], as qapp-core's short-unique-id makes them. */
export function alnum(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => ALNUM[b % ALNUM.length]).join('');
}
export const newRevReplyId = (revIdentifier: string) =>
  `${revReplyPrefix(revIdentifier)}${alnum(15)}-v1`;
/** A reply identifier of this Rev as Torq makes it (as newRevReplyId does). */
export const isRevReplyIdOf = (identifier: unknown, revIdentifier: string) =>
  typeof identifier === 'string' &&
  identifier.startsWith(revReplyPrefix(revIdentifier)) &&
  /^[0-9A-Za-z]{15}-v1$/.test(
    identifier.slice(revReplyPrefix(revIdentifier).length)
  );

/** The Rev key of a like identifier (exactly 28 characters), or null. */
export function likeRevKey(identifier: unknown): string | null {
  return typeof identifier === 'string' &&
    identifier.length === LIKE_HEAD.length + 14 &&
    identifier.startsWith(LIKE_HEAD)
    ? identifier.slice(LIKE_HEAD.length)
    : null;
}

/** The Rev key of a reply identifier, or null. A hash can end in "~", so it is cut, never split. */
export function replyRevKey(identifier: unknown): string | null {
  const at = REV_REPLY_PREFIX.length;
  return typeof identifier === 'string' &&
    identifier.startsWith(REV_REPLY_PREFIX) &&
    identifier.length > at + 15 &&
    identifier[at + 14] === '-'
    ? identifier.slice(at, at + 14)
    : null;
}

// ---------------------------------------------------------------- text and names (Torq's checks)

/** Text as Torq cleans it: line ends as \n, controls out (\n stays), 500 characters, trimmed. */
export function cleanTorqText(text: unknown): string {
  if (typeof text !== 'string') return '';
  return Array.from(text.replace(/\r\n?/g, '\n'))
    .filter((c) => c === '\n' || !isTorqControl(c.codePointAt(0)!))
    .slice(0, 500)
    .join('')
    .trim();
}

/** A reply's text as Torq writes and reads it: cleaned, then 300 characters, trimmed. */
export const cleanReplyText = (text: unknown) =>
  Array.from(cleanTorqText(text)).slice(0, REV_REPLY_MAX).join('').trim();

/** A name Torq accepts in a reply: 1-40 characters, already trimmed, no controls, no < or >. */
export function isTorqName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    name.length <= 40 &&
    name === name.trim() &&
    !Array.from(name).some(
      (c) => isTorqControl(c.codePointAt(0)!) || c === '<' || c === '>'
    )
  );
}

/** An identifier Torq accepts. */
export const isTorqId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\w.~!-]{1,64}$/.test(id);

/** How a reply names someone so Torq links it: @name, or @{name} for other characters. */
export const revMention = (name: string) =>
  /^[a-zA-Z0-9_-]+$/.test(name) ? `@${name}` : `@{${name}}`;

// ---------------------------------------------------------------- reply bodies

export function utf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A reply as Torq keeps it. `createdAt` 0: the body had no time. */
export interface RevReplyData {
  name: string;
  identifier: string;
  revName: string;
  revIdentifier: string;
  text: string;
  createdAt: number;
  /** The reply it answers; not there when it answers the Rev. */
  replyTo?: RevReplyTarget;
}

/** A reply's body, byte for byte as Torq writes it (keys in this order). `text` is cleaned here. */
export function buildRevReplyBody(
  name: string,
  rev: RevRef,
  text: string,
  createdAt: number,
  replyTo?: RevReplyTarget
): string {
  const clean = cleanReplyText(text);
  if (!clean) throw new Error('Write a reply first.');
  const target = readRevReplyTarget(replyTo);
  return JSON.stringify({
    version: 1,
    name,
    revName: rev.name,
    revIdentifier: rev.identifier,
    text: clean,
    createdAt,
    ...(target && { replyTo: target }),
  });
}

/** The resource one reply (or reaction) publishes, as Torq makes it. */
export function revReplyResource(
  name: string,
  rev: RevRef,
  text: string,
  identifier: string,
  createdAt: number,
  replyTo?: RevReplyTarget
): {
  resource: {
    name: string;
    service: 'DOCUMENT';
    identifier: string;
    data64: string;
    title: string;
    description: string;
  };
  body: string;
  reply: RevReplyData;
} {
  const target = readRevReplyTarget(replyTo);
  const body = buildRevReplyBody(name, rev, text, createdAt, target);
  const clean = cleanReplyText(text);
  return {
    resource: {
      name,
      service: 'DOCUMENT',
      identifier,
      data64: utf8Base64(body),
      title: REV_REPLY_TITLE,
      description: revReplyDescription(rev, {
        name,
        text: clean,
        replyTo: target,
      }),
    },
    body,
    reply: {
      name,
      identifier,
      revName: rev.name,
      revIdentifier: rev.identifier,
      text: clean,
      createdAt,
      ...(target && { replyTo: target }),
    },
  };
}

function parseBody(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    /* maybe base64 */
  }
  try {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/**
 * A reply's body as Torq reads it (and then checks it in its list): version 1, written by the
 * name that published it, about this very Rev (name and identifier exactly), with text left
 * after cleaning. Anything else is not shown.
 */
export function readRevReplyBody(
  raw: unknown,
  row: { name: string; identifier: string },
  rev: RevRef
): RevReplyData | null {
  const b = parseBody(raw);
  if (!b || typeof b !== 'object' || b.version !== 1) return null;
  const { name, revName, revIdentifier } = b;
  if (!isTorqName(name) || (row.name && name !== row.name)) return null;
  if (!isTorqName(revName) || !isTorqId(revIdentifier)) return null;
  const text = cleanReplyText(b.text);
  if (!text) return null;
  if (revIdentifier !== rev.identifier || revName !== rev.name) return null;
  const replyTo = readRevReplyTarget(b.replyTo);
  return {
    name,
    identifier: row.identifier,
    revName,
    revIdentifier,
    text,
    createdAt:
      typeof b.createdAt === 'number' && Number.isFinite(b.createdAt)
        ? b.createdAt
        : 0,
    ...(replyTo && replyTo.identifier !== row.identifier && { replyTo }),
  };
}

// ---------------------------------------------------------------- likes and the shared index

/** A search row, as far as these need it. */
export interface RevSocialRow {
  name: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number;
}

export interface RevLiker {
  name: string;
  at: number;
}

/** A deleted reply or an unlike. */
export const isGoneRow = (r: { size: number }) => r.size <= DELETED_SIZE;

/**
 * Who likes, from like rows (as Torq counts them): rows not taken back, one per name (the newest), the
 * newest first. With `likeId`, only rows of exactly that identifier (the node's identifier
 * search also finds identifiers that only contain it).
 */
export function likersFromRows(
  rows: RevSocialRow[],
  likeId?: string
): RevLiker[] {
  const by = new Map<string, RevLiker>();
  for (const r of rows) {
    if (likeId !== undefined && r.identifier !== likeId) continue;
    if (isGoneRow(r)) continue;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!name) continue;
    const at = r.updated || r.created || 0;
    const had = by.get(name);
    if (!had || at > had.at) by.set(name, { name, at });
  }
  return [...by.values()].sort((a, b) => b.at - a.at);
}

/** Likes and replies of the recent Revs, by Rev key, from the two searches every viewer makes alike. */
export interface RevEngagement {
  /** When it was read from the node. */
  at: number;
  /** Rows published from then on were asked for. */
  since: number;
  /** Who likes each Rev, the newest first. */
  likes: Record<string, RevLiker[]>;
  /** The replies under each Rev (their identifiers), not deleted; bodies are not checked. */
  replies: Record<string, string[]>;
  /** Both searches answered, in full. */
  complete: boolean;
}

export function buildRevEngagement(
  likeRows: RevSocialRow[],
  replyRows: RevSocialRow[],
  meta: { at: number; since: number; complete: boolean }
): RevEngagement {
  const likeGroups = new Map<string, RevSocialRow[]>();
  for (const r of likeRows) {
    const k = likeRevKey(r.identifier);
    if (!k) continue;
    const list = likeGroups.get(k);
    if (list) list.push(r);
    else likeGroups.set(k, [r]);
  }
  const likes: Record<string, RevLiker[]> = {};
  for (const [k, rows] of likeGroups) {
    const list = likersFromRows(rows);
    if (list.length) likes[k] = list;
  }
  const replySets = new Map<string, Set<string>>();
  for (const r of replyRows) {
    const k = replyRevKey(r.identifier);
    if (!k || isGoneRow(r)) continue;
    const set = replySets.get(k) ?? new Set<string>();
    set.add(r.identifier);
    replySets.set(k, set);
  }
  const replies: Record<string, string[]> = {};
  for (const [k, set] of replySets) replies[k] = [...set];
  return { ...meta, likes, replies };
}

// ---------------------------------------------------------------- what this device adds

/** A like or unlike made here that the node may not list yet. */
export interface LikeChange {
  name: string;
  on: boolean;
  at: number;
  /** Wins even over a newer row on the node (being saved now, or waiting for approval). */
  force?: boolean;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Who likes, with the changes made here applied in order: a like adds the name (when the node
 * does not list it yet), an unlike takes it out unless the node lists a newer like. The newest
 * first.
 */
export function overlayLikers(
  base: readonly RevLiker[],
  changes: readonly LikeChange[]
): RevLiker[] {
  const likers = [...base];
  for (const c of changes) {
    const i = likers.findIndex((l) => sameName(l.name, c.name));
    if (c.on) {
      if (i < 0) likers.push({ name: c.name, at: c.at });
    } else if (i >= 0 && (c.force || likers[i].at <= c.at)) likers.splice(i, 1);
  }
  return likers.sort((a, b) => b.at - a.at);
}

/** Replies newest first; the same time in a fixed order. */
export const newestFirst = (
  a: { createdAt: number; identifier: string },
  b: { createdAt: number; identifier: string }
) =>
  b.createdAt - a.createdAt ||
  (a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0);

/**
 * A Rev's replies as they show: reactions waiting for approval, then replies being sent, then
 * the node's list and what was sent from here (once each), newest first, without what was
 * deleted here.
 */
export function mergeRevReplies<
  T extends { identifier: string; createdAt: number },
>(parts: {
  waiting: readonly T[];
  sending: readonly T[];
  listed: readonly T[];
  sent: readonly T[];
  deleted: ReadonlySet<string>;
}): T[] {
  const top = new Set(
    [...parts.waiting, ...parts.sending].map((r) => r.identifier)
  );
  const seen = new Set<string>();
  const rest: T[] = [];
  for (const r of [...parts.listed, ...parts.sent]) {
    if (top.has(r.identifier) || parts.deleted.has(r.identifier)) continue;
    if (seen.has(r.identifier)) continue;
    seen.add(r.identifier);
    rest.push(r);
  }
  return [
    ...[...parts.waiting].sort(newestFirst),
    ...[...parts.sending].sort(newestFirst),
    ...rest.sort(newestFirst),
  ];
}

/**
 * Torq replies by the key a tqc1 answer to one of them has as its parent (the Torq
 * Standard answers a comment of another format so: the first 12 hex characters of
 * SHA-256("DOCUMENT:{name in lower case}\n{identifier}")).
 */
export function torqReplyKeys(
  replies: readonly RevReplyTarget[]
): Map<string, RevReplyTarget> {
  return new Map(
    replies.map(({ name, identifier }) => [
      olderCommentKey('DOCUMENT', name, identifier),
      { name, identifier },
    ])
  );
}

/**
 * How many replies a Rev has before its list is read: the replies the node lists (bodies not
 * checked, as Torq counts them) and those sent or being sent from here, once each and without
 * what was deleted here, then the reactions waiting for approval and the Rev's tqc1 comments.
 */
export function countRevReplies(parts: {
  listed: readonly string[];
  sent: readonly string[];
  deleted: ReadonlySet<string>;
  waiting: number;
  tqc1: number;
}): number {
  const ids = new Set([...parts.listed, ...parts.sent]);
  for (const id of parts.deleted) ids.delete(id);
  return ids.size + parts.waiting + parts.tqc1;
}
