// Reading and writing comments. New ones follow the Torq Standard (tqc1.ts), so Q-Tube, Torq and
// Subscreen show the same thread; Q-Tube's older ones are read next to them and never written.
import { buildThread, hashtagsOf, joinOwners, mentionKeysOf, OLDER_SERVICE, rowKey, type CommentTree, type QComment, type ThreadRows } from './commentTree.ts';
import { Lru, qr, search, toBase64, type SearchRow } from './core';
import { asName, isMine, publish, rowText } from './service';
import { isHubDecline } from './store';
import { LEGACY_COMMENTS_UNTIL, threadPrefixes, type CommentThread } from './threads';
import {
  buildBody,
  buildDescription,
  COMMENT_APP,
  commentIdentifier,
  DELETED_COMMENT_DATA64,
  DELETED_DESCRIPTION,
  goesOnChain,
  nameKey,
  newCommentId,
  ownerIdentifier,
  parseBody,
  parseCommentIdentifier,
  parseDescription,
  subjectRecord,
  threadKey,
  threadPrefix,
  TQC1_SERVICE,
  type CommentBody,
  type CommentMedia,
  type Tqc1Row,
} from './tqc1.ts';

export interface CommentsData extends CommentTree {
  /** Some of it did not load. */
  partial: boolean;
}

/** What the node listed last, by thread: a comment just sent is added to it at once. */
const threads = new Lru<string, ThreadRows & { partial: boolean }>(60);

type Row = SearchRow & Pick<Tqc1Row, 'state'>;

interface Sent {
  row: SearchRow;
  at: number;
  /** The node has it once what it lists is newer than this: a change starts at the time of what it changes, a new comment at 0. */
  after: number;
}
/** Sent from here, until the node lists it as sent. */
const sent = new Map<string, Sent[]>();
const SENT_KEEP = 60 * 60_000;
/** On its way from here, or not published: shown over what is there (by rowKey). */
interface Pending extends Sent {
  S: string;
  row: Row;
  /** What to try again with; a deletion has none. */
  draft?: CommentDraft;
}
const pending = new Map<string, Pending>();
/** Bodies of `sent` and `pending`, by textKey. */
const sentBodies = new Map<string, string>();
const textKey = (c: { name: string; identifier: string; created: number; updated?: number }) => `${rowKey(c)}/${c.updated ?? c.created}`;

function withSent(S: string, rows: SearchRow[]): Row[] {
  const out: Row[] = [...rows];
  /** Shows `row` as it was sent; false once the node lists it like that. */
  const put = ({ row, at, after }: Pick<Pending, 'row' | 'at' | 'after'>): boolean => {
    const i = out.findIndex((r) => rowKey(r) === rowKey(row));
    if (i < 0) out.push(row);
    else if (out[i].metadata?.description === row.metadata?.description && (out[i].updated ?? out[i].created) > after) return false;
    else out[i] = { ...row, created: out[i].created, updated: at };
    return true;
  };
  const left = (sent.get(S) ?? []).filter((s) => Date.now() - s.at <= SENT_KEEP && put(s));
  if (left.length) sent.set(S, left);
  else sent.delete(S);
  for (const [key, p] of pending) if (p.S === S && !put(p)) pending.delete(key);
  return out;
}

function assemble(S: string): CommentsData | undefined {
  const t = threads.get(S);
  return t && { ...buildThread({ ...t, rows: [S, ...(t.also ?? [])].reduce((rows, key) => withSent(key, rows), t.rows as SearchRow[]) }), partial: t.partial };
}
/** A list as it is now, with what was sent from here, when the comment `identifier` belongs in it (a series has its playlists' too); nothing before it loaded or something was sent. */
export function threadNow(subject: string, identifier: string): CommentsData | undefined {
  const S = threadKey(subject);
  const t = threads.get(S);
  return t && [S, ...(t.also ?? [])].includes(threadOf(identifier, S)) ? assemble(S) : undefined;
}

/** Deleted older comments were published over with "D" or nothing; only a tiny one can be. */
async function goneOf(rows: SearchRow[]): Promise<Set<string>> {
  const gone = new Set<string>();
  const read = Promise.all(
    rows
      .filter((r) => r.size <= 32)
      .map(async (r) => {
        const text = (await rowText(OLDER_SERVICE, r))?.trim();
        if (text === '' || text === 'D') gone.add(rowKey(r));
      }),
  );
  // One that is slow to arrive does not hold up the others.
  await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 2500))]);
  return gone;
}

async function ownerRecord(thread: { publisher: string }, S: string, rows: SearchRow[]): Promise<ThreadRows['owner']> {
  const row = rows.find((r) => r.identifier === ownerIdentifier(S) && r.name.toLowerCase() === thread.publisher.trim().toLowerCase());
  const d = parseDescription(row?.metadata?.description);
  if (!row || (d && !d.more)) return d;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []);
  try {
    const body = JSON.parse((await rowText(TQC1_SERVICE, row)) ?? '') as { hidden?: unknown; pinned?: unknown; locked?: unknown };
    return { hidden: strings(body.hidden), pinned: strings(body.pinned), locked: body.locked === true };
  } catch {
    return null;
  }
}

/** A whole thread: one search for the shared comments (and for each thread shown with it), and one for each key of the older ones. */
export async function comments(thread: CommentThread): Promise<CommentsData> {
  const S = threadKey(thread.subject);
  const also = (thread.also ?? []).map((t) => ({ ...t, S: threadKey(t.subject) }));
  const shared = [S, ...also.map((t) => t.S)].map((key) => search({ service: TQC1_SERVICE, identifier: threadPrefix(key), prefix: true, includemetadata: true, limit: 0 }));
  const since = (thread.created ?? 0) - 60_000;
  const older = (await threadPrefixes(thread)).map(async ({ prefix, role }) => ({
    prefix,
    rows: (await search({ service: OLDER_SERVICE, identifier: prefix, prefix: true, limit: 0 })).filter((r) => role !== 'legacy' || (since <= r.created && r.created < LEGACY_COMMENTS_UNTIL)),
  }));
  const [a, b] = await Promise.all([Promise.allSettled(shared), Promise.allSettled(older)]);
  const failed = [...a, ...b].filter((r) => r.status === 'rejected');
  if (failed.length === a.length + b.length) throw failed[0].reason;
  const rows = a.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const lists = b.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const [gone, owners] = await Promise.all([goneOf(lists.flatMap((l) => l.rows)), Promise.all([{ ...thread, S }, ...also].map(async (t) => ({ S: t.S, owner: await ownerRecord(t, t.S, rows) })))]);
  const owner = joinOwners(rows, owners);
  threads.set(S, { S, subject: thread.subject, also: also.map((t) => t.S), rows, older: lists, gone, owner, partial: failed.length > 0 });
  return assemble(S)!;
}

/** A comment's whole text; throws while the node does not have it. */
export async function commentText(c: QComment): Promise<{ text: string; media: CommentMedia[] }> {
  const raw = sentBodies.get(textKey(c)) ?? (await rowText(c.service, { ...c, size: 0 }));
  if (raw === null) throw new Error('This comment is not on your node yet.');
  if (c.legacy) return { text: raw.trim() === 'D' ? '' : raw.trim(), media: [] };
  const body = parseBody(raw);
  if (!body) throw new Error('This comment cannot be read.');
  const media = Array.isArray(body.media) ? body.media.filter((m) => m && typeof m.service === 'string' && typeof m.identifier === 'string') : [];
  return { text: body.text, media };
}

export const COMMENT_TEXT_MAX = 10_000;
/** Who a comment is for; a series put together has no publisher. */
const answersTo = (name?: string) => (name ? nameKey(name) : null);
const parentOf = (c: QComment['parent'] | null): CommentBody['parent'] => (c?.legacy ? { service: c.service, name: c.name, identifier: c.identifier } : undefined);

export interface CommentDraft {
  text: string;
  /** The comment it answers. */
  replyTo?: QComment | null;
  /** The comment it changes. */
  edit?: QComment | null;
  /** The name it is written as, else the active one. */
  as?: string | null;
  /** Its identifier when it is tried again: one that did go out is written over, not there twice. */
  identifier?: string;
}
/** Whether this would be kept on the chain itself. */
export function fitsOnChain({ text, replyTo, edit }: CommentDraft): boolean {
  return goesOnChain(buildBody({ text, parent: parentOf(edit ? edit.parent : replyTo), edited: edit ? Date.now() : undefined }));
}

/** The thread a comment is in: a series' page shows those of its playlists too. */
const threadOf = (identifier: string, S: string) => parseCommentIdentifier(identifier)?.S ?? S;

function note(S: string, row: SearchRow, body?: string, after = 0): void {
  const at = row.updated ?? row.created;
  if (body) sentBodies.set(textKey(row), body);
  sent.set(S, [...(sent.get(S) ?? []).filter((s) => rowKey(s.row) !== rowKey(row)), { row, at, after }]);
}
const bytesOf = (body: string) => new TextEncoder().encode(body).length;

/** Whether the node lists a resource (a request of two can fail after the first one went out). */
async function isListed(name: string, identifier: string): Promise<boolean> {
  const rows = await search({ service: TQC1_SERVICE, name, exactmatchnames: true, identifier, limit: 5 }).catch(() => [] as SearchRow[]);
  return rows.some((r) => r.identifier === identifier && r.name.toLowerCase() === name.toLowerCase());
}

/** Threads whose first comment is on its way, with what the thread is about. */
const opening = new Set<string>();

/**
 * Post a comment or an answer, or change one of yours (under its own name). The thread has it from
 * the call on, as `sending`. `done` ends when it is published, or fails when it was not: then it
 * stays as `failed`, to be tried again, changed or discarded. Throws when it cannot be sent at all.
 */
export function postComment(thread: CommentThread, v: CommentDraft): { identifier: string; done: Promise<void> } {
  const text = v.text.trim();
  if (!text) throw new Error('Write something first.');
  if (text.length > COMMENT_TEXT_MAX) throw new Error(`Comments can be at most ${COMMENT_TEXT_MAX.toLocaleString()} characters.`);
  const c = v.edit;
  if (c?.legacy) throw new Error('Comments from before can be answered, not changed.');
  if (c && !isMine(c.name)) throw new Error('You can only edit your own comments.');
  const { name } = asName(c ? c.name : v.as);
  const S = threadKey(thread.subject);
  const answered = c ?? v.replyTo;
  // Tried again: in the thread it was sent to, also from a series' page.
  const to = v.identifier ? threadOf(v.identifier, S) : answered && !answered.legacy ? threadOf(answered.identifier, S) : S;
  const identifier = c?.identifier ?? v.identifier ?? commentIdentifier(to, v.replyTo?.key ?? '0', newCommentId());
  const now = Date.now();
  // Every description says that Q-Tube wrote it (`~a:Q-Tube~`), edits and answers to Super Likes too.
  const about = {
    app: COMMENT_APP,
    mentionKeys: mentionKeysOf(text),
    tags: hashtagsOf(text),
    text,
    answersKey: c?.answersKey ?? answersTo((c ? c.parent : v.replyTo)?.name ?? thread.publisher),
  };
  const rowOf = (id: string, description: string, content: string, updated?: number): SearchRow => ({
    name,
    service: TQC1_SERVICE,
    identifier: id,
    size: Math.max(33, bytesOf(content)),
    created: c?.created ?? now,
    updated,
    metadata: { description },
  });
  const body = buildBody({ text, parent: parentOf(c ? c.parent : v.replyTo), edited: c ? now : undefined });
  const description = buildDescription(about);
  const row: Row = { ...rowOf(identifier, description, body, c ? now : undefined), state: 'sending' };
  const key = rowKey(row);
  // The node may list what it changes only later (sent from here a moment ago): then only what is
  // made from now on is the change. The same goes for another text tried again.
  const tried = pending.get(key);
  let after = 0;
  if (tried) after = tried.draft?.text === text ? tried.after : now;
  else if (c) after = sent.get(to)?.some((s) => rowKey(s.row) === key) ? now : (c.updated ?? c.created);
  const mine: Pending = { S: to, row, at: now, after, draft: { ...v, text, as: name, identifier } };

  const change = async (old: QComment) => {
    // What another app put in it (pictures, its own extras) stays.
    const was = parseBody(sentBodies.get(textKey(old)) ?? (await rowText(old.service, { ...old, size: 0 })));
    if (!was && old.more) throw new Error('This comment is not on your node yet. Try again in a minute.');
    const content = buildBody({ ...was, text, parent: was?.parent ?? parentOf(old.parent), edited: now });
    const says = buildDescription({ ...about, hasMedia: Boolean(was?.media?.length) });
    await publish({ name, service: TQC1_SERVICE, identifier, data64: toBase64(content), description: says });
    note(to, rowOf(identifier, says, content, Date.now()), content, after);
  };
  const add = async () => {
    const comment = { service: TQC1_SERVICE, name, identifier, data64: toBase64(body), description };
    if (to !== S || opening.has(S) || assemble(S)?.hasSubject) await publish(comment);
    else {
      // The thread's first comment also says what the thread is about.
      const record = subjectRecord(thread.subject);
      const resources = [comment, { service: TQC1_SERVICE, name, identifier: record.identifier, data64: toBase64(record.body), description: record.description }];
      opening.add(S);
      try {
        await qr({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources });
        note(S, rowOf(record.identifier, record.description, record.body));
      } catch (e) {
        // Only the record failed: the comment is there, and the next one brings the record.
        if (isHubDecline(e) || !(await isListed(name, identifier))) throw e;
      } finally {
        opening.delete(S);
      }
    }
    note(to, rowOf(identifier, description, body), body, after);
  };

  // The list did not load (yet): what is sent from here shows without the rest.
  if (!threads.has(S)) threads.set(S, { S, subject: thread.subject, also: (thread.also ?? []).map((t) => threadKey(t.subject)), rows: [], older: [], gone: new Set(), partial: true });
  pending.set(key, mine);
  sentBodies.set(textKey(row), body);
  const done = (c ? change(c) : add()).then(
    () => {
      if (pending.get(key) === mine) pending.delete(key);
    },
    (e) => {
      // No longer there: the node lists it, so it did go out.
      if (pending.get(key) !== mine) return;
      pending.set(key, { ...mine, row: { ...row, state: 'failed' } });
      throw e;
    },
  );
  return { identifier, done };
}

/** What one that was not published was sent from. */
export const unsentDraft = (c: QComment): CommentDraft | undefined => pending.get(rowKey(c))?.draft;
/** Take back one that was not published; a change of a comment leaves it as it was. */
export const discardUnsent = (c: QComment): void => void pending.delete(rowKey(c));

/**
 * Delete one of your comments: an empty placeholder takes its place, as QDN cannot take it back.
 * It is gone from the call on, and back when the deletion was not published.
 */
export function deleteComment(thread: CommentThread, c: QComment): Promise<void> {
  if (c.legacy || !isMine(c.name)) throw new Error('You can only delete your own comments.');
  const S = threadOf(c.identifier, threadKey(thread.subject));
  const { name } = asName(c.name);
  const at = Date.now();
  const row: SearchRow = { name, service: TQC1_SERVICE, identifier: c.identifier, size: 32, created: c.created, updated: at, metadata: { description: DELETED_DESCRIPTION } };
  const key = rowKey(row);
  pending.set(key, { S, row, at, after: 0 });
  return publish({ name, service: TQC1_SERVICE, identifier: c.identifier, data64: DELETED_COMMENT_DATA64, description: DELETED_DESCRIPTION })
    .then(() => note(S, { ...row, updated: Date.now() }))
    .finally(() => pending.delete(key));
}
