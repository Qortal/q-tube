// Torq Standard, Comments v1 (`tqc1`): one comment thread per thing, shared by every Q-App.
// The spec is docs/torq-standard-comments.md in Torq's repository; this follows its reference module and
// is checked against its test vectors by scripts/test-tqc1.mjs. Nothing here reads or sends.
import { sha256Hex } from './sha256.ts';

export const TQC1_SERVICE = 'COMMENT';
export const TQC1_PREFIX = 'tqc1-';
/** One byte: how a comment is deleted. The node lists it with a size of 32. */
export const DELETED_COMMENT_DATA64 = 'RA==';
export const DELETED_DESCRIPTION = '~tqc1~~x~';
const DELETED_SIZE = 32;
const DESCRIPTION_MAX = 240;
/** How much of a long text the description keeps. */
const START_MAX = 160;
/** A file this small is kept in the transaction itself; the node lists it as 256 at most. */
const ON_CHAIN_MAX = 239;
const ON_CHAIN_LISTED_MAX = 256;
const SUBJECT_MAX = 200;
const MAX_MENTIONS = 3;
const MAX_TAGS = 3;
const MAX_TAG_BYTES = 24;
const MAX_APP_BYTES = 24;
const APP_LABEL_MAX = 24;
/** How Q-Tube names itself in `~a:` (section 4): its registered name, in every description it writes. */
// Always 'Q-Tube', also when the app is published under another name (a copy):
// comments are real and public, and their label never changes afterwards.
export const COMMENT_APP = 'Q-Tube';

const encoder = new TextEncoder();
export const byteLength = (text: string) => encoder.encode(text).length;
const lowerName = (name: string) => name.trim().toLowerCase();

// ---------------------------------------------------------------- subjects and keys

/** A QDN resource as a subject: `DOCUMENT:simon james`, a line break, the identifier as published. */
export function qdnSubject(service: string, name: string, identifier?: string | null): string {
  const id = identifier?.trim() && identifier !== 'default' ? identifier : null;
  return `${service.toUpperCase()}:${lowerName(name)}${id ? `\n${id}` : ''}`;
}
/** S: what every comment of a thread has in its identifier. */
export const threadKey = (subject: string) => sha256Hex(subject).slice(0, 16);
export const nameKey = (name: string) => sha256Hex(lowerName(name)).slice(0, 16);
/** P of an answer to a comment in an older format. */
export const olderCommentKey = (service: string, name: string, identifier: string) => sha256Hex(qdnSubject(service, name, identifier)).slice(0, 12);

/** C: 12 random characters of a-z and 0-9, each as likely. */
export function newCommentId(): string {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 252 && out.length < 12) out += abc[b % 36];
  return out;
}

export const threadPrefix = (S: string) => `${TQC1_PREFIX}${S}-`;
export const commentIdentifier = (S: string, P: string, C: string) => `${TQC1_PREFIX}${S}-${P}-${C}`;
export const subjectIdentifier = (S: string) => `${TQC1_PREFIX}${S}-subject`;
export const ownerIdentifier = (S: string) => `${TQC1_PREFIX}${S}-owner`;

export interface CommentId {
  S: string;
  P: string;
  C: string;
}
/** Null for anything that is not a comment (the records of a thread too). */
export function parseCommentIdentifier(identifier: string): CommentId | null {
  const m = /^tqc1-([0-9a-f]{16})-(0|[a-z0-9]{12})-([a-z0-9]{12})$/.exec(identifier);
  return m && { S: m[1], P: m[2], C: m[3] };
}

// ---------------------------------------------------------------- the description

/** At most `max` bytes, cut at a whole character, and before a word rather than inside it. */
function startOf(text: string, max: number): string {
  let out = '';
  let used = 0;
  for (const ch of text) {
    used += byteLength(ch);
    if (used > max) {
      const space = out.search(/\s\S*$/);
      return space > 0 && byteLength(out.slice(space)) <= 24 ? out.slice(0, space) : out;
    }
    out += ch;
  }
  return out;
}

// Words that say nothing about a text.
const COMMON = new Set(
  `a about above after again against all also am an and any are aren as at be because been before
  being below between both but by can could did didn do does doesn doing don done down during each else
  even ever every few for from further get gets got had has hasn have haven having he her here hers
  herself him himself his how i if in into is isn it its itself just let lets like ll me more most much
  must my myself no nor not now of off on once one only or other our ours ourselves out over own re
  really same she should so some still such than that thats the their theirs them themselves then there
  theres these they this those through to too under until up us very was wasn we were weren what when
  where which while who whom why will with won would yes yet you your yours yourself yourselves ve im ive
  id youre cant dont wont isnt yeah lol okay ok thanks thank please https http www com org net html htm utm`.split(/\s+/),
);
const DENSE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
function isKeyword(word: string): boolean {
  if (!word || COMMON.has(word)) return false;
  if (/^\d+$/.test(word)) return word.length >= 4;
  return [...word].length >= (DENSE_SCRIPT.test(word) ? 2 : 3);
}
function wordsOf(text: string): Map<string, { n: number; at: number }> {
  const segments = Intl.Segmenter
    ? [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter((s) => s.isWordLike).map((s) => s.segment)
    : (text.match(/[\p{L}\p{M}\p{N}'’._]+/gu) ?? []);
  const found = new Map<string, { n: number; at: number }>();
  for (const part of segments.flatMap((s) => s.split(/['’._]+/))) {
    const word = part.toLowerCase();
    if (!isKeyword(word)) continue;
    const entry = found.get(word) ?? { n: 0, at: found.size };
    entry.n++;
    found.set(word, entry);
  }
  return found;
}
/** Words of `text` that a search does not find in `searchable` yet: the most used first, then the longest. */
function pickKeywords(text: string, searchable: string, max: number): string {
  const seen = searchable.toLowerCase();
  const found = wordsOf(text);
  const unseen = [...found.keys()].filter((w) => !seen.includes(w));
  const words = unseen.filter((w) => !unseen.some((other) => other !== w && other.includes(w)));
  words.sort((a, b) => found.get(b)!.n - found.get(a)!.n || byteLength(b) - byteLength(a) || found.get(a)!.at - found.get(b)!.at);
  let out = '';
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (byteLength(next) <= max) out = next;
  }
  return out;
}

/** A hashtag as a token: no '#', lower case, no '~' or spaces; null when it is too long. */
export function tagToken(raw: string): string | null {
  const tag = raw.trim().replace(/^#+/, '').toLowerCase().replace(/[~\s]+/g, '');
  return tag && byteLength(tag) <= MAX_TAG_BYTES ? tag : null;
}

/** An app's name as a token: trimmed, no '~' or line breaks; null when it is empty or over 24 bytes. */
export function appToken(raw: string | null | undefined): string | null {
  const app = (raw ?? '').replace(/[~\r\n]+/g, ' ').trim();
  return app && byteLength(app) <= MAX_APP_BYTES ? app : null;
}

export interface DescriptionInput {
  /** The app it is written in (`~a:`): Q-Tube unless told otherwise; null leaves the token out. */
  app?: string | null;
  /** The name key of who it answers. */
  answersKey?: string | null;
  mentionKeys?: string[];
  tags?: string[];
  hasMedia?: boolean;
  text: string;
}
/** A line of tokens, a line break and the text, or its start and words from the rest: 240 bytes at most. */
export function buildDescription({ app = COMMENT_APP, answersKey, mentionKeys = [], tags = [], hasMedia, text }: DescriptionInput): string {
  let head = '~tqc1~';
  const appName = appToken(app);
  if (appName) head += `~a:${appName}~`;
  if (answersKey) head += `~r:${answersKey}~`;
  for (const key of mentionKeys.slice(0, MAX_MENTIONS)) head += `~@:${key}~`;
  for (const tag of tags.map(tagToken).filter(Boolean).slice(0, MAX_TAGS)) head += `~t:${tag}~`;
  if (hasMedia) head += '~m~';
  const body = text.trim();
  if (!body) return head;
  if (byteLength(head) + 1 + byteLength(body) <= DESCRIPTION_MAX) return `${head}\n${body}`;
  head += '~+~';
  const room = DESCRIPTION_MAX - byteLength(head) - 1;
  const start = startOf(body, Math.min(START_MAX, room));
  const keywords = pickKeywords(body, `${head}\n${start}`, room - byteLength(start) - '~k:~'.length);
  return keywords ? `${head}~k:${keywords}~\n${start}` : `${head}\n${startOf(body, room)}`;
}

export interface ParsedDescription {
  /** The app it was written in, as its first `~a:` says; null when it does not say. */
  app: string | null;
  /** The name key of who it answers. */
  answers: string | null;
  mentions: string[];
  tags: string[];
  /** For searching; never shown. */
  keywords: string;
  hasMedia: boolean;
  /** The text goes on in the body. */
  more: boolean;
  deleted: boolean;
  isSubject: boolean;
  hidden: string[];
  pinned: string[];
  locked: boolean;
  text: string;
}
/** Null when it is not a `tqc1` description. Tokens are read from the first line only. */
export function parseDescription(description: string | null | undefined): ParsedDescription | null {
  if (!description?.startsWith('~tqc1~')) return null;
  const br = description.indexOf('\n');
  const tokens: string[] = (br < 0 ? description : description.slice(0, br)).match(/~[^~]+~/g) ?? [];
  const values = (key: string) => tokens.filter((t) => t.startsWith(`~${key}:`)).map((t) => t.slice(key.length + 2, -1));
  return {
    app: values('a')[0] || null,
    answers: values('r')[0] ?? null,
    mentions: values('@'),
    tags: values('t'),
    keywords: values('k')[0] ?? '',
    hasMedia: tokens.includes('~m~'),
    more: tokens.includes('~+~'),
    deleted: tokens.includes('~x~'),
    isSubject: tokens.includes('~s~'),
    hidden: values('h'),
    pinned: values('pin'),
    locked: tokens.includes('~lock~'),
    text: br < 0 ? '' : description.slice(br + 1),
  };
}

/** Characters that would turn or hide the text around a label. */
const UNSEEN = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu;
/**
 * The label of a comment written in another app (section 7, step 6): that app's name as plain text,
 * 24 characters at most. Null for Q-Tube's own (its name in any case: names are the same whatever
 * their case) and when no app is named.
 */
export function otherApp(app: string | null | undefined): string | null {
  const name = (app ?? '').replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
  if (!name || name.toLowerCase() === COMMENT_APP.toLowerCase()) return null;
  return [...name].slice(0, APP_LABEL_MAX).join('').trim();
}

// ---------------------------------------------------------------- the body

export interface CommentMedia {
  service: string;
  identifier: string;
  name?: string;
}
export interface CommentContent {
  text: string;
  /** The comment it answers, when that one has an older format. */
  parent?: { service: string; name: string; identifier: string };
  media?: CommentMedia[];
  edited?: number;
  /** What an app adds, under its own key. */
  [extra: string]: unknown;
}
export interface CommentBody extends CommentContent {
  tqc: 1;
}
/** As small as it can be, so that a short comment is kept on the chain itself. */
export function buildBody({ text, parent, media, edited, ...extras }: CommentContent): string {
  return JSON.stringify({ tqc: 1, text: text.trim(), ...(parent && { parent }), ...(media?.length && { media }), ...(edited && { edited }), ...extras });
}
export const goesOnChain = (body: string) => byteLength(body) <= ON_CHAIN_MAX;

/** A body as read from QDN; null when it is not one. */
export function parseBody(raw: string | null): CommentBody | null {
  try {
    const body = JSON.parse(raw ?? '') as CommentBody;
    return body && typeof body.text === 'string' ? body : null;
  } catch {
    return null;
  }
}

/** The small record that says what a thread is about, published with its first comment. */
export function subjectRecord(subject: string): { identifier: string; description: string; body: string } {
  if (byteLength(subject) > SUBJECT_MAX) throw new Error('This video’s identifier is too long for comments.');
  return { identifier: subjectIdentifier(threadKey(subject)), description: `~tqc1~~s~\n${subject}`, body: JSON.stringify({ tqc: 1, subject }) };
}

// ---------------------------------------------------------------- rows of a search

export interface Tqc1Row {
  name: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number;
  metadata?: { description?: string };
  /** Not published yet: on its way from here, or it did not go out (comments.ts). */
  state?: 'sending' | 'failed';
}
export const isDeletedRow = (r: Tqc1Row) => r.size <= DELETED_SIZE || Boolean(parseDescription(r.metadata?.description)?.deleted);
export const isOnChainRow = (r: Tqc1Row) => r.size <= ON_CHAIN_LISTED_MAX;
/**
 * Some nodes publish descriptions without the letters they do not know (ä, ё, emoji), which then
 * read as "?" or U+FFFD. The body has the right text.
 */
const isGarbled = (text: string) => /�|\?\?|\?\p{L}/u.test(text);
/** The text of a comment's row as far as it is there, and whether the body must be read. */
export function rowText(r: Tqc1Row): { text: string | null; more: boolean } {
  const d = parseDescription(r.metadata?.description);
  return d ? { text: d.text, more: d.more || d.hasMedia || isGarbled(d.text) } : { text: null, more: true };
}

/** What the threads in these rows are about, by S, from their subject records (each checked against S). */
export function subjectsOf(rows: Tqc1Row[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const S = /^tqc1-([0-9a-f]{16})-subject$/.exec(r.identifier)?.[1];
    const d = S ? parseDescription(r.metadata?.description) : null;
    if (S && d?.isSubject && threadKey(d.text) === S) out.set(S, d.text);
  }
  return out;
}
