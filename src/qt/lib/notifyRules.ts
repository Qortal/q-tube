// Notifications: what a new row on the network means for the signed-in account (a like, a Super
// Like, a comment, a reply or a mention), and how notes are shown. What has been read is in
// notifyState.ts. Nothing here reads, sends or keeps: the searches are in notifyCheck.ts and the
// keeping in notify.ts. Rev likes and replies are read with the Rev library's own rules
// (revSocialFormat.ts). scripts/test-notify.mjs tests both.
import {
  isDeletedRow,
  nameKey,
  olderCommentKey,
  parseBody,
  parseCommentIdentifier,
  parseDescription,
  qdnSubject,
  rowText,
  threadKey,
} from './tqc1.ts';
import {
  isGoneRow,
  likeRevKey,
  readRevReplyBody,
  replyRevKey,
  revKey,
} from './revSocialFormat.ts';
import { isRevId, REV_LIKE_PREFIX, REV_REPLY_PREFIX } from './torqKeys.ts';
import {
  LATE,
  photoRev,
  type KindsOn,
  type Note,
  type NoteKind,
  type SlimRow,
  type SourceId,
  type Target,
} from './notifyState.ts';

// What is kept and read (the part the app loads at start).
export * from './notifyState.ts';

const lower = (s: string) => s.toLowerCase();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
/** Every window starts this much before the last row (rows can be listed late). */
export const OVERLAP = LATE;

// ---------------------------------------------------------------- the searches

/**
 * One search per source and check, the same for every account: the node learns nothing about whom
 * they are for. Rev likes are searched only for an account with Revs; Rev replies for one with
 * Revs or Rev replies of its own (an answer to one is a reply).
 */
export const SOURCES: Record<
  SourceId,
  {
    params: Record<string, string | boolean>;
    kinds: NoteKind[];
    /** Rows must start with it (the node's `identifier` matches loosely). */
    prefix?: string;
  }
> = {
  likes: { params: { service: 'CHAIN_COMMENT' }, kinds: ['like'] },
  blog: {
    params: { service: 'BLOG_COMMENT', includemetadata: true },
    kinds: ['superlike', 'comment', 'reply'],
  },
  tqc1: {
    params: {
      service: 'COMMENT',
      identifier: 'tqc1-',
      prefix: true,
      includemetadata: true,
    },
    kinds: ['comment', 'reply', 'mention'],
    prefix: 'tqc1-',
  },
  revLikes: {
    params: { service: 'DOCUMENT', identifier: REV_LIKE_PREFIX, prefix: true },
    kinds: ['like'],
    prefix: REV_LIKE_PREFIX,
  },
  revReplies: {
    params: {
      service: 'DOCUMENT',
      identifier: REV_REPLY_PREFIX,
      prefix: true,
      includemetadata: true,
    },
    kinds: ['comment', 'reply'],
    prefix: REV_REPLY_PREFIX,
  },
};

/** What of the account's the Rev sources are for. */
export interface HasRevs {
  /** Video Revs of its own (likes and replies on them). */
  revs: boolean;
  /** Rev replies of its own (answers to them). */
  revReplies: boolean;
}

/** The sources a check needs for the kinds that are on. */
export function sourcesToRun(on: KindsOn, has: HasRevs): SourceId[] {
  return (Object.keys(SOURCES) as SourceId[]).filter((id) =>
    id === 'revLikes'
      ? on.like && has.revs
      : id === 'revReplies'
        ? (on.comment && has.revs) || (on.reply && has.revReplies)
        : SOURCES[id].kinds.some((k) => on[k])
  );
}

/** Where a source's search starts: a week back at most, a little before its newest row so far. */
export function windowFor(
  cursor: number | undefined,
  now: number,
  catchUp: number | null = null
): number {
  const floor = now - WEEK;
  const after = Math.max((cursor ?? floor) - OVERLAP, floor);
  return catchUp == null ? after : Math.min(after, Math.max(catchUp, floor));
}

/** The newest row a source has given: it never goes back. */
export function nextCursor(
  cursor: number | undefined,
  after: number,
  rows: { created: number }[]
): number {
  return rows.reduce((max, r) => Math.max(max, r.created), cursor ?? after);
}

/**
 * When a row counts as found. What a first look or a catch-up finds is dated when it was made;
 * a row that came in since the last check is new now, even when it was made before a "Mark all read".
 */
export const foundTime = (
  created: number,
  firstRun: boolean,
  after: number,
  now: number
): number => (firstRun || created < after ? created : now);

/**
 * A search back to a week ago for a name not watched before, or back to the account's newest
 * videos, Revs and comments that the last search did not know yet (their likes and answers were
 * passed over then). Null: none needed.
 */
export function catchUpFrom(
  names: string[],
  watched: string[],
  newest: number[],
  upTo: number,
  now: number
): number | null {
  if (!watched.length) return null;
  if (names.some((n) => !watched.includes(lower(n)))) return now - WEEK;
  if (!upTo) return null;
  const later = newest.filter((c) => c > upTo);
  return later.length
    ? Math.max(
        later.reduce((a, b) => Math.min(a, b)),
        now - WEEK
      )
    : null;
}

// ---------------------------------------------------------------- the account's own keys

/** A video or playlist as channelStats.ts keys it. */
export interface KeyedLike {
  id: string;
  created: number;
  like?: string;
  superlikes: string[];
  threads: string[];
}
/** One of the account's comments, Super Likes or Rev replies: what an answer to it has. */
export interface Own {
  to: string;
  identifier: string;
  superlike: boolean;
  /** A Rev reply in Torq's format (answered in tqc1 by its key, section 14 of the standard). */
  revReply?: true;
  S?: string;
}
/** One of the account's Rev replies. */
export interface MyRevReply {
  /** The name it is under. */
  to: string;
  identifier: string;
  created: number;
}
export interface MyKeys {
  names: string[];
  /** nameKey → the name. */
  nameKeys: Map<string, string>;
  /** A video's like identifier → the video (older ones can share one). */
  likes: Map<string, Target[]>;
  /** `qtube_superlike_<key>` → the video. */
  superlikes: Map<string, Target[]>;
  /** A thread's S → its video, title or Rev. */
  threads: Map<string, Target>;
  /** `qc_v1_qtube_<hash>_` → its video or title. */
  older: Map<string, Target[]>;
  /** hash(Rev id, 14) → the Rev. */
  revs: Map<string, Target>;
  /** hash(Rev id, 14) → the account's replies under that Rev (anyone's Rev). */
  revReplies: Map<string, MyRevReply[]>;
  /** C of the account's tqc1 comments. */
  myComments: Map<string, Own>;
  /** olderCommentKey of the account's older comments and Super Likes. */
  myOlderKeys: Map<string, Own>;
  /** `qc_v1_qtube_<hash>_|<last 6 of the identifier>` of the same: how an older answer names them. */
  myOlderTails: Map<string, Own>;
  /** When the newest of all these was made. */
  newest: number;
  /** When each was made (for catchUpFrom). */
  made: number[];
}

export interface KeyLists {
  names: string[];
  videos: { name: string; keyed: KeyedLike }[];
  playlists: { name: string; keyed: KeyedLike }[];
  /** The account's Rev DOCUMENTs. */
  revs: SlimRow[];
  /** The account's BLOG_COMMENT rows. */
  blog: SlimRow[];
  /** The account's tqc1 COMMENT rows. */
  tqc1: SlimRow[];
  /** The account's Rev replies (DOCUMENT rows under REV_REPLY_PREFIX). */
  revReplies: SlimRow[];
}

/** A Rev reply's identifier as Torq makes it: the prefix, hash(Rev id, 14), 15 letters or digits, -v1. */
const REV_REPLY_ID = /^MhNiRYdzkaP9dz-49iuX\.-.{14}-[0-9A-Za-z]{15}-v1$/;
/** The Rev a reply identifier is under (hash(Rev id, 14)); null when it is not one. */
export const replyKeyOf = (identifier: string): string | null =>
  REV_REPLY_ID.test(identifier) ? replyRevKey(identifier) : null;
export const OLDER_BASE = 'qc_v1_qtube_';
const SUPERLIKE_PREFIX = 'qtube_superlike_';
const HASHED_SUPERLIKE = /^qtube_superlike_([^_]{20})_[^_]+$/;

/** An older comment's identifier: its thread key, and for an answer the end of what it answers. */
export function parseOlderId(
  identifier: string
): { prefix: string; tail?: string } | null {
  const reply = /^(qc_v1_qtube_[^_]+_)reply_(.{6})_(.+)$/.exec(identifier);
  if (reply) return { prefix: reply[1], tail: reply[2] };
  const base = /^(qc_v1_qtube_[^_]+_)base_(.+)$/.exec(identifier);
  return base ? { prefix: base[1] } : null;
}

/** "rv1;v;10000;…": a video or a photo Rev, and its length. */
export function revKind(desc: string | undefined): {
  video?: boolean;
  ms?: number;
} {
  const [tag, kind, ms] = (desc ?? '').split(',')[0].split(';');
  if (tag !== 'rv1' || (kind !== 'v' && kind !== 'i')) return {};
  const n = Number(ms);
  return { video: kind === 'v', ms: Number.isFinite(n) && n > 0 ? n : 0 };
}

function push<K, V>(map: Map<K, V[]>, key: K, v: V): void {
  const of = map.get(key);
  if (of) of.push(v);
  else map.set(key, [v]);
}

export function buildMyKeys(l: KeyLists): MyKeys {
  const canon = new Map(l.names.map((n) => [lower(n), n]));
  const nameOf = (n: string) => canon.get(lower(n)) ?? n;
  const k: MyKeys = {
    names: l.names,
    nameKeys: new Map(l.names.map((n) => [nameKey(n), n])),
    likes: new Map(),
    superlikes: new Map(),
    threads: new Map(),
    older: new Map(),
    revs: new Map(),
    revReplies: new Map(),
    myComments: new Map(),
    myOlderKeys: new Map(),
    myOlderTails: new Map(),
    newest: 0,
    made: [],
  };
  const made = (at: number) => {
    k.made.push(at);
    k.newest = Math.max(k.newest, at);
  };
  const keyed = ({ keyed: v }: { keyed: KeyedLike }, t: Target) => {
    if (v.like) push(k.likes, v.like, t);
    for (const s of v.superlikes) push(k.superlikes, s, t);
    for (const th of v.threads) {
      if (th.startsWith('tqc1-')) k.threads.set(th.slice(5, -1), t);
      else if (th.startsWith(OLDER_BASE)) push(k.older, th, t);
    }
    made(v.created);
  };
  for (const v of l.videos)
    keyed(v, {
      type: 'video',
      service: 'DOCUMENT',
      name: v.name,
      identifier: v.keyed.id,
      created: v.keyed.created,
    });
  for (const p of l.playlists)
    keyed(p, {
      type: 'title',
      service: 'PLAYLIST',
      name: p.name,
      identifier: p.keyed.id,
      created: p.keyed.created,
    });
  for (const r of l.revs) {
    // A deleted Rev is a tiny placeholder.
    if (!isRevId(r.identifier) || r.size <= 64) continue;
    const { video, ms } = revKind(r.metadata?.description);
    const t: Target = {
      type: 'rev',
      service: 'DOCUMENT',
      name: r.name,
      identifier: r.identifier,
      created: r.created,
      ...(video !== undefined ? { video } : {}),
      ...(video ? { durationMs: ms } : {}),
    };
    k.revs.set(revKey(r.identifier), t);
    k.threads.set(threadKey(qdnSubject('DOCUMENT', r.name, r.identifier)), t);
    made(r.created);
  }
  for (const r of l.blog) {
    const superlike = r.identifier.startsWith(SUPERLIKE_PREFIX);
    let prefix: string | undefined;
    if (superlike) {
      if (r.size <= 64) continue;
      const h = HASHED_SUPERLIKE.exec(r.identifier)?.[1];
      prefix = h && `${OLDER_BASE}${h}_`;
    } else {
      const older = parseOlderId(r.identifier);
      if (!older) continue;
      prefix = older.prefix;
    }
    const own: Own = {
      to: nameOf(r.name),
      identifier: r.identifier,
      superlike,
    };
    k.myOlderKeys.set(
      olderCommentKey('BLOG_COMMENT', r.name, r.identifier),
      own
    );
    if (prefix) k.myOlderTails.set(`${prefix}|${r.identifier.slice(-6)}`, own);
    made(r.created);
  }
  for (const r of l.tqc1) {
    const id = parseCommentIdentifier(r.identifier);
    if (!id) continue;
    k.myComments.set(id.C, {
      to: nameOf(r.name),
      identifier: r.identifier,
      superlike: false,
      S: id.S,
    });
    made(r.created);
  }
  for (const r of l.revReplies) {
    const key = replyKeyOf(r.identifier);
    // A deleted reply is published again as "D".
    if (!key || isGoneRow(r)) continue;
    const to = nameOf(r.name);
    push(k.revReplies, key, {
      to,
      identifier: r.identifier,
      created: r.created,
    });
    k.myOlderKeys.set(olderCommentKey('DOCUMENT', r.name, r.identifier), {
      to,
      identifier: r.identifier,
      superlike: false,
      revReply: true,
    });
    made(r.created);
  }
  return k;
}

// ---------------------------------------------------------------- what a row is

/** What is still to be read before a row is a note. */
export type BodyNeed = 'like' | 'superlike' | 'older' | 'tqc1' | 'revReply';
export interface Candidate {
  kind: NoteKind;
  to: string;
  on: Target | null;
  parent?: Note['parent'];
  /** The account's name it also mentions (`~@:`): a mention when it is not for the account otherwise. */
  mention?: string;
  focus?: string;
  text?: string;
  /** Its body must be read. */
  body?: BodyNeed;
  /** Its thread must be looked up (a tqc1 S that is not one of the account's). */
  subject?: string;
  /** The videos an older Super Like identifier fits. */
  choices?: Target[];
  older?: string;
}

/** The one of these that was there when `at` happened: the newest by then, else the oldest. */
export function pickTarget(list: Target[], at: number): Target {
  const sorted = [...list].sort((a, b) => b.created - a.created);
  return sorted.find((t) => t.created <= at) ?? sorted[sorted.length - 1];
}

const TEXT_MAX = 300;
/** One line of at most 300 characters (whole ones: an emoji is not cut). */
export function shortText(text: string, max = TEXT_MAX): string {
  const one = text.replace(/\s+/g, ' ').trim();
  const parts =
    typeof Intl !== 'undefined' && Intl.Segmenter
      ? [
          ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
            one
          ),
        ].map((s) => s.segment)
      : Array.from(one);
  return parts.length > max
    ? `${parts.slice(0, max).join('').trimEnd()}…`
    : one;
}

/** A tqc1 comment's text from its row; null when only its body has it. */
function tqc1Text(row: SlimRow): string | null {
  const d = parseDescription(row.metadata?.description);
  const { text, more } = rowText(row);
  // Only a garbled description makes the body needed: a long one is cut, and pictures say so.
  if (text === null || (more && d && !d.more && !d.hasMedia)) return null;
  return d?.more ? `${text}…` : text;
}

/**
 * What a row is for the account. Null: not for it (not remembered). 'skip': for it, but never a
 * note (a dislike, a deleted comment). `isOwn`: one of the account's names did it.
 */
export function classify(
  source: SourceId,
  row: SlimRow,
  keys: MyKeys,
  isOwn: (name: string) => boolean
): Candidate | 'skip' | null {
  if (isOwn(row.name)) return null;
  const id = row.identifier;
  if (source === 'likes') {
    const of = keys.likes.get(id);
    if (!of) return null;
    const on = pickTarget(of, row.created);
    return { kind: 'like', to: on.name, on, body: 'like' };
  }
  if (source === 'revLikes') {
    const key = likeRevKey(id);
    const rev = key ? keys.revs.get(key) : undefined;
    if (!rev) return null;
    // Taken back: the same resource with a one-byte body.
    if (isGoneRow(row) || photoRev(rev)) return 'skip';
    return { kind: 'like', to: rev.name, on: rev };
  }
  if (source === 'revReplies') {
    // On one of the account's Revs, or under a Rev it replied to (an answer to that reply is
    // told by its text, so the body decides: settleRevReply).
    const key = replyKeyOf(id);
    const rev = key ? keys.revs.get(key) : undefined;
    const there = key ? keys.revReplies.get(key) : undefined;
    // Under someone else's Rev only what came after the account's own reply can answer it.
    if (!rev && !there?.some((r) => r.created <= row.created)) return null;
    if (isGoneRow(row) || photoRev(rev)) return 'skip';
    return rev
      ? { kind: 'comment', to: rev.name, on: rev, focus: id, body: 'revReply' }
      : {
          kind: 'reply',
          to: there![0].to,
          on: null,
          parent: 'revReply',
          focus: id,
          body: 'revReply',
        };
  }
  if (source === 'blog') {
    if (id.startsWith(SUPERLIKE_PREFIX)) {
      const of = keys.superlikes.get(id.slice(0, id.lastIndexOf('_')));
      if (!of) return null;
      if (row.size <= 64) return 'skip';
      const on = pickTarget(of, row.created);
      return {
        kind: 'superlike',
        to: on.name,
        on,
        focus: id,
        body: 'superlike',
        choices: of,
      };
    }
    const older = parseOlderId(id);
    if (!older) return null;
    const mine = older.tail
      ? keys.myOlderTails.get(`${older.prefix}|${older.tail}`)
      : undefined;
    const of = keys.older.get(older.prefix);
    const on = of ? pickTarget(of, row.created) : null;
    if (mine)
      return {
        kind: 'reply',
        to: mine.to,
        on,
        parent: mine.superlike ? 'superlike' : 'comment',
        focus: id,
        body: 'older',
        ...(on ? {} : { older: older.prefix }),
      };
    if (!on) return null;
    return { kind: 'comment', to: on.name, on, focus: id, body: 'older' };
  }
  // tqc1
  const c = parseCommentIdentifier(id);
  if (!c) return null;
  const d = parseDescription(row.metadata?.description);
  const answered = d?.answers ? keys.nameKeys.get(d.answers) : undefined;
  // `~@:` names someone the text mentions (in any app, on any subject).
  const mentioned = d?.mentions
    .map((m) => keys.nameKeys.get(m))
    .find((n): n is string => Boolean(n));
  const mine =
    c.P !== '0'
      ? (keys.myComments.get(c.P) ?? keys.myOlderKeys.get(c.P))
      : undefined;
  const target = keys.threads.get(c.S);
  let out: Candidate;
  if (mine)
    out = {
      kind: 'reply',
      to: mine.to,
      on: target ?? null,
      parent: mine.superlike
        ? 'superlike'
        : mine.revReply
          ? 'revReply'
          : 'comment',
    };
  else if (c.P !== '0' && answered)
    out = {
      kind: 'reply',
      to: answered,
      on: target ?? null,
      parent: 'comment',
    };
  else if (target && c.P === '0')
    out = { kind: 'comment', to: target.name, on: target };
  else if (c.P === '0' && answered)
    out = { kind: 'comment', to: answered, on: null };
  else if (mentioned)
    out = { kind: 'mention', to: mentioned, on: target ?? null };
  // Answers between other people under the account's item.
  else if (target) out = { kind: 'comment', to: target.name, on: target };
  else return null;
  if (isDeletedRow(row) || photoRev(out.on)) return 'skip';
  const text = tqc1Text(row);
  return {
    ...out,
    focus: id,
    ...(mentioned && out.kind !== 'mention' ? { mention: mentioned } : {}),
    ...(text === null ? { body: 'tqc1' as const } : { text }),
    ...(out.on ? {} : { subject: c.S }),
  };
}

/** Whose a subject is: its publisher, or the name of a profile (`name:`); null when none says. */
export function subjectOwner(subject: string): string | null {
  return /^(?:[A-Z_]+|name):([^\n]+)/.exec(subject)?.[1] ?? null;
}

/**
 * What a candidate is once its thread's subject is known (`about`; null: the thread does not say).
 * A comment that names the account on someone else's item is a note only when it mentions the
 * account: then it is a mention. On something Q-Tube does not show (a Torq post, a profile) an
 * answer to the account's comment, a comment on the account's own item and a mention are notes
 * with nothing to show here (Torq opens them: opensIn).
 */
export function withSubject(
  c: Pick<Candidate, 'kind' | 'to' | 'mention'>,
  about: { subject: string; target: Target | null } | null,
  isOwn: (name: string) => boolean
): { kind: NoteKind; to: string; on: Target | null } | 'skip' {
  const mention = c.kind === 'mention' ? c.to : c.mention;
  const target = about?.target ?? null;
  if (about && !isQtubeSubject(about.subject)) {
    const owner = subjectOwner(about.subject);
    if (c.kind === 'comment' && !(owner && isOwn(owner)))
      return mention ? { kind: 'mention', to: mention, on: null } : 'skip';
    return { kind: c.kind, to: c.to, on: null };
  }
  if (c.kind === 'comment' && target && !isOwn(target.name))
    return mention ? { kind: 'mention', to: mention, on: target } : 'skip';
  return { kind: c.kind, to: c.to, on: target };
}

/** The names a Rev reply's text mentions as Torq writes them (@name, or @{name}), in lower case. */
export function mentionedNames(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(
    /(?:^|[^\p{L}\p{N}_@])@(?:\{([^{}\n]{1,40})\}|([A-Za-z0-9_-]{1,40}))/gu
  ))
    out.add((m[1] ?? m[2]).trim().toLowerCase());
  return out;
}

/** A body's fields, without checking them (readRevReplyBody checks). */
function bodyFields(raw: string | null): Record<string, unknown> | null {
  try {
    const b: unknown = JSON.parse(raw ?? '');
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * What a Rev reply in Torq's format is for the account, from its body (checked as Torq checks
 * it). On one of its Revs: a comment, or a reply when it names one of the account's names that
 * replied there before. Under someone else's Rev: a reply when it names one of those names, else
 * nothing. Null: not shown in Torq, or not for the account.
 */
export function settleRevReply(
  raw: string | null,
  row: { name: string; identifier: string; created: number },
  keys: Pick<MyKeys, 'revs' | 'revReplies'>
): {
  kind: 'comment' | 'reply';
  to: string;
  parent?: 'revReply';
  text: string;
  on: Target;
} | null {
  const key = replyKeyOf(row.identifier);
  if (!key) return null;
  const mine = keys.revs.get(key);
  let rev: { name: string; identifier: string } | undefined = mine;
  if (!rev) {
    // Someone else's Rev: the body names it, and it must be the one the identifier is under.
    const b = bodyFields(raw);
    if (
      !b ||
      typeof b.revName !== 'string' ||
      !isRevId(b.revIdentifier) ||
      revKey(b.revIdentifier) !== key
    )
      return null;
    rev = { name: b.revName, identifier: b.revIdentifier };
  }
  const data = readRevReplyBody(raw, row, rev);
  if (!data) return null;
  const named = mentionedNames(data.text);
  const answers = (keys.revReplies.get(key) ?? []).find(
    (r) => r.created <= row.created && named.has(lower(r.to))
  );
  const on: Target = mine ?? {
    type: 'rev',
    service: 'DOCUMENT',
    name: rev.name,
    identifier: rev.identifier,
    created: 0,
  };
  if (answers)
    return {
      kind: 'reply',
      to: answers.to,
      parent: 'revReply',
      text: data.text,
      on,
    };
  return mine ? { kind: 'comment', to: mine.name, text: data.text, on } : null;
}

/** A tqc1 body's text. */
export const tqc1BodyText = (raw: string | null): string =>
  parseBody(raw)?.text ?? '';

/** Threads whose subject Q-Tube can open: videos, titles, Revs and series put together. */
export const isQtubeSubject = (subject: string): boolean =>
  /^((DOCUMENT:[^\n]+\n(qtube_vid_.+_metadata|MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-.+))|(PLAYLIST:[^\n]+\n.+)|(app:subscreen:.+))$/.test(
    subject
  );

const GROUPED_SERIES = 'app:subscreen:subscreen_series_';
/** A series put together from several publications (no resource: its page goes by this ref). */
export const isGroupedSeries = (t: Pick<Target, 'name' | 'identifier'>) =>
  t.name === 'subscreen' && t.identifier.startsWith('subscreen_series_');

/** A Rev's subject: its publisher (in small letters) and identifier; null for anything else. */
export function revSubject(
  subject: string
): { name: string; identifier: string } | null {
  const m =
    /^DOCUMENT:([^\n]+)\n(MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-.+)$/.exec(
      subject
    );
  return m ? { name: m[1], identifier: m[2] } : null;
}

/**
 * What a looked-up subject's item is as a target. A series put together in Q-Tube is known by its
 * subject alone.
 */
export function subjectTarget(
  subject: string,
  found: { name: string; identifier: string; created?: number } | null
): Target | null {
  if (subject.startsWith(GROUPED_SERIES))
    return {
      type: 'title',
      service: 'PLAYLIST',
      name: 'subscreen',
      identifier: subject.slice('app:subscreen:'.length),
      created: 0,
    };
  if (!found) return null;
  const playlist = subject.startsWith('PLAYLIST:');
  const rev = found.identifier.startsWith(
    'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-'
  );
  return {
    type: playlist ? 'title' : rev ? 'rev' : 'video',
    service: playlist ? 'PLAYLIST' : 'DOCUMENT',
    name: found.name,
    identifier: found.identifier,
    created: found.created ?? 0,
  };
}

// ---------------------------------------------------------------- how notes are shown

export interface NoteGroup {
  key: string;
  kind: NoteKind;
  /** Newest first. */
  notes: Note[];
  at: number;
}
export interface NoteSection {
  title: 'Today' | 'Yesterday' | 'This week' | 'Earlier';
  groups: NoteGroup[];
}

const onKey = (t: Target | null) =>
  t ? `${t.service}/${lower(t.name)}/${t.identifier}` : '';

/**
 * By day, newest first. In each section, likes of the same thing are one row; the new ones
 * (`unread`) are a row of their own, so likes already read do not come back as new with them.
 */
export function groupNotes(
  notes: Note[],
  now: number,
  unread: (n: Note) => boolean = () => false
): NoteSection[] {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const yesterday = new Date(today - 12 * HOUR).setHours(0, 0, 0, 0);
  const sectionOf = (at: number): NoteSection['title'] =>
    at >= today
      ? 'Today'
      : at >= yesterday
        ? 'Yesterday'
        : now - at < WEEK
          ? 'This week'
          : 'Earlier';
  const sections: NoteSection[] = [];
  for (const n of [...notes].sort((a, b) => b.at - a.at)) {
    const title = sectionOf(n.at);
    let sec = sections[sections.length - 1];
    if (sec?.title !== title) sections.push((sec = { title, groups: [] }));
    const joins =
      n.kind === 'like' && n.on
        ? sec.groups.find(
            (g) =>
              g.kind === 'like' &&
              onKey(g.notes[0].on) === onKey(n.on) &&
              unread(g.notes[0]) === unread(n)
          )
        : undefined;
    if (joins) joins.notes.push(n);
    else sec.groups.push({ key: n.key, kind: n.kind, notes: [n], at: n.at });
  }
  return sections;
}

/** "Ana", "Ana and Ben", "Ana, Ben and 3 others". */
export function whoText(names: string[]): string {
  const u = [...new Set(names)];
  if (u.length <= 1) return u[0] ?? '';
  if (u.length === 2) return `${u[0]} and ${u[1]}`;
  if (u.length === 3) return `${u[0]}, ${u[1]} and ${u[2]}`;
  return `${u[0]}, ${u[1]} and ${u.length - 2} others`;
}

/** "5 QORT", "7.50 QORT". */
export const qortAmount = (n: number) =>
  `${n.toLocaleString('en', { minimumFractionDigits: Math.abs(n - Math.round(n)) < 0.005 ? 0 : 2, maximumFractionDigits: Math.abs(n - Math.round(n)) < 0.005 ? 0 : 2 })} QORT`;

/** One of the account's names (without them: the name the note is for). */
export type IsMine = (name: string) => boolean;

/** "your Rev", or "Juan's Rev" when it is someone else's. */
const whoseRev = (n: Note, mine: IsMine) =>
  n.on && !mine(n.on.name) ? `${n.on.name}'s Rev` : 'your Rev';

/** What happened, after the name(s): "liked your video", "replied to your comment". */
export function noteVerb(
  g: Pick<NoteGroup, 'kind' | 'notes'>,
  isMine?: IsMine
): string {
  const n = g.notes[0];
  const mine = isMine ?? ((name: string) => lower(name) === lower(n.to));
  const t = n.on?.type;
  switch (g.kind) {
    case 'like':
      return t === 'rev' ? 'liked your Rev' : 'liked your video';
    case 'superlike':
      return 'Super Liked';
    case 'comment':
      return t === 'rev'
        ? 'commented on your Rev'
        : n.on
          ? 'commented on'
          : 'commented on something you published';
    case 'reply':
      return n.parent === 'superlike'
        ? 'replied to your Super Like'
        : n.parent === 'revReply'
          ? n.on
            ? `replied to your reply on ${whoseRev(n, mine)}`
            : 'replied to your reply on a Rev'
          : 'replied to your comment';
    case 'mention':
      return t === 'rev'
        ? `mentioned you in a comment on ${whoseRev(n, mine)}`
        : n.on
          ? 'mentioned you in a comment on'
          : 'mentioned you in a comment';
  }
}

/** What a title is called until its name is known (a series put together has none to look up). */
export const untitled = (on: Target | null): string =>
  on?.type !== 'title'
    ? 'a video'
    : isGroupedSeries(on)
      ? 'a series'
      : 'a playlist';

/** Whether the line names the title after the verb. */
export const namesTitle = (g: Pick<NoteGroup, 'kind' | 'notes'>): boolean =>
  (g.kind === 'like' ||
    g.kind === 'superlike' ||
    g.kind === 'comment' ||
    g.kind === 'mention') &&
  Boolean(g.notes[0].on) &&
  g.notes[0].on!.type !== 'rev';

/**
 * Where a note opens: 'here' in Q-Tube (a video Rev plays in the Revs, with its replies open at
 * the one a note is about); 'torq' for what Q-Tube does not show (a comment on a Torq post, a
 * profile or a thread that does not say, a photo Rev or one not known to be a video); null when
 * there is nothing to open (an older comment whose video is gone).
 */
export function opensIn(
  n: Pick<Note, 'kind' | 'on' | 'focus'>
): 'here' | 'torq' | null {
  if (!n.on) return n.focus?.startsWith('tqc1-') ? 'torq' : null;
  if (n.on.type !== 'rev') return 'here';
  return n.on.video ? 'here' : 'torq';
}
export const opensInTorq = (n: Pick<Note, 'kind' | 'on' | 'focus'>) =>
  opensIn(n) === 'torq';

/** Torq's own address of a comment (as its Hub alerts for answers and mentions link it). */
export const torqCommentLink = (name: string, identifier: string) =>
  `qortal://APP/Torq/post/${encodeURIComponent(name)}/${encodeURIComponent(identifier)}`;

/** Torq's own address of a Rev reply: the Rev with its replies (as its Hub alert links it). */
export const torqRevReplyLink = (name: string, identifier: string) =>
  `qortal://APP/Torq/rev-reply/${encodeURIComponent(name)}/${encodeURIComponent(identifier)}`;

/** A Rev reply in Torq's format (not a tqc1 comment on the Rev). */
export const isTorqRevReply = (identifier: string | undefined) =>
  Boolean(identifier && replyKeyOf(identifier));

/** The whole line, as read out: "Ana liked your video X", "Ben Super Liked X · 5 QORT". */
export function noteText(
  g: Pick<NoteGroup, 'kind' | 'notes'>,
  title?: string | null,
  forName?: string | null,
  isMine?: IsMine
): string {
  const n = g.notes[0];
  let s = `${whoText(g.notes.map((x) => x.who))} ${noteVerb(g, isMine)}`;
  if (namesTitle(g)) s += ` ${title || untitled(n.on)}`;
  if (g.kind === 'superlike' && n.qort != null) s += ` · ${qortAmount(n.qort)}`;
  if (forName) s += ` (for ${forName})`;
  return s;
}

// ---------------------------------------------------------------- Qortal Hub's own notifications

/** The filter keys Hub accepts (NOTIFICATION_FILTER_SPEC in Hub's get.ts). */
export const HUB_FILTER_KEYS = [
  'service',
  'query',
  'identifier',
  'names',
  'title',
  'description',
  'keywords',
  'prefix',
  'defaultResource',
  'followedOnly',
  'excludeBlocked',
  'after',
  'before',
  'mode',
] as const;
export const HUB_IDS = ['qtube-comments', 'qtube-superlikes'] as const;

/**
 * Comments and replies both carry `~r:` (whom they answer), so Hub cannot tell them apart: it
 * watches for them only while both kinds are on, so it never tells about one that is off.
 */
export const hubAnswers = (on: KindsOn) => on.comment && on.reply;

/** What Hub says for a comment row, by the kinds it watches for. */
function commentsMessage(on: KindsOn): string {
  const answers = hubAnswers(on);
  if (answers && on.mention)
    return 'New comment, reply or mention for you on Q-Tube';
  return answers
    ? 'New comment or reply for you on Q-Tube'
    : 'Someone mentioned you in a comment';
}

export interface HubItem {
  notificationId: (typeof HUB_IDS)[number];
  link: string;
  message: { en: string };
  filters: Record<string, string | boolean | string[]>;
}

/**
 * What Hub watches for while Q-Tube is closed: comments and answers to the account's names,
 * comments in any app that mention them, and Super Likes for them. Likes cannot be: their rows do
 * not say whose video they are for. Neither can answers to Rev replies: only the body names
 * whom they answer (Torq's own alert covers replies on the account's Revs).
 */
export function hubItems(
  names: string[],
  on: KindsOn,
  appName: string
): HubItem[] {
  const link = `qortal://APP/${appName}/notifications`;
  const out: HubItem[] = [];
  if (!names.length) return out;
  // Any one of the keywords in a comment's description is enough.
  const keywords = [
    ...(hubAnswers(on) ? names.map((n) => `~r:${nameKey(n)}~`) : []),
    ...(on.mention ? names.map((n) => `~@:${nameKey(n)}~`) : []),
  ];
  if (keywords.length)
    out.push({
      notificationId: 'qtube-comments',
      link,
      message: { en: commentsMessage(on) },
      filters: {
        service: 'COMMENT',
        identifier: 'tqc1-',
        prefix: true,
        mode: 'ALL',
        excludeBlocked: true,
        keywords,
      },
    });
  if (on.superlike)
    out.push({
      notificationId: 'qtube-superlikes',
      link,
      message: { en: 'A Super Like may be waiting for you on Q-Tube' },
      filters: {
        service: 'BLOG_COMMENT',
        identifier: SUPERLIKE_PREFIX,
        prefix: true,
        mode: 'ALL',
        excludeBlocked: true,
        keywords: names.map((n) => `FOR096:${n}_qtube_sl`),
      },
    });
  return out;
}

/** Hub's id for what a note is (null: Hub is not told about it). */
export const hubIdOf = (n: Note): (typeof HUB_IDS)[number] | null =>
  n.key.startsWith('COMMENT/')
    ? 'qtube-comments'
    : n.kind === 'superlike'
      ? 'qtube-superlikes'
      : null;
