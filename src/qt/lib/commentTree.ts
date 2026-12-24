// One comment thread as a tree: the comments every app shares (tqc1.ts) and Q-Tube's and
// Subscreen's older ones together, oldest first. Nothing here reads or sends
// (scripts/test-tqc1.mjs tests it).
import { isDeletedRow, isOnChainRow, nameKey, olderCommentKey, otherApp, parseCommentIdentifier, parseDescription, rowText, subjectIdentifier, subjectsOf, TQC1_SERVICE, type Tqc1Row } from './tqc1.ts';

export const OLDER_SERVICE = 'BLOG_COMMENT';

export interface QComment {
  service: string;
  name: string;
  identifier: string;
  created: number;
  updated?: number;
  /** Null until its body is read. */
  text: string | null;
  /** Its body has more to show than `text`. */
  more: boolean;
  /** Short enough to be kept on the chain itself. */
  onChain: boolean;
  /** From before comments were shared: it can be answered, not changed. */
  legacy: boolean;
  /** What an answer to it has as its parent. */
  key: string;
  /** The comment it answers (not the comment itself: a tree without circles can be compared and kept). */
  parent?: Pick<QComment, 'service' | 'name' | 'identifier' | 'legacy'>;
  /** What it answers when that is not in the thread, as a Super Like is not: its key, or the last six characters of its identifier for an older answer. */
  to?: string;
  /** The name key of who it answers, as published. */
  answersKey: string | null;
  /** The other app it was written in, to show as a label (Torq); null for Q-Tube's own, older ones and when it does not say. */
  app: string | null;
  deleted: boolean;
  /** Hidden or pinned by the video's publisher. */
  hidden: boolean;
  pinned: boolean;
  /** Yours and not published yet (or its change is not): on its way, or it did not go out. */
  state?: Tqc1Row['state'];
  /** From a channel you hid: it stays only for its answers, without its name or text (withoutHiddenNames). */
  muted?: boolean;
  replies: QComment[];
}

/** Rows of one key of the older formats (`qc_v1_qtube_<hash>_`), answers included. */
export interface OlderRows {
  prefix: string;
  rows: Tqc1Row[];
}
/** What the thread's publisher hides, pins or closes (the standard's section 10). */
export interface OwnerRecord {
  hidden: string[];
  pinned: string[];
  locked: boolean;
}
export interface ThreadRows {
  S: string;
  subject: string;
  /** The keys of other threads shown with this one (a series and its playlists). */
  also?: string[];
  /** The search for `tqc1-{S}-` (and for each of `also`). */
  rows: Tqc1Row[];
  older: OlderRows[];
  /** Older comments whose body says that they were deleted (rowKey). */
  gone: Set<string>;
  owner?: OwnerRecord | null;
}
export interface CommentTree {
  items: QComment[];
  /** Older answers to something that is not in the thread: to a Super Like, or lost. */
  loose: QComment[];
  /** Every comment and answer that is there, without the loose ones. */
  count: number;
  /** Whether the thread says what it is about; else the next comment does. */
  hasSubject: boolean;
  locked: boolean;
}

/**
 * What is hidden and pinned when threads show as one (a series and its playlists), this page's
 * first: each publisher speaks for their own thread, and only the first can be closed here.
 */
export function joinOwners(rows: Tqc1Row[], threads: { S: string; owner?: OwnerRecord | null }[]): OwnerRecord {
  const there = new Set(rows.map((r) => parseCommentIdentifier(r.identifier)).map((id) => id && `${id.S}/${id.C}`));
  return {
    hidden: threads.flatMap(({ S, owner }) => (owner?.hidden ?? []).filter((C) => there.has(`${S}/${C}`))),
    pinned: threads[0]?.owner?.pinned ?? [],
    locked: Boolean(threads[0]?.owner?.locked),
  };
}

export const rowKey = (r: { name: string; identifier: string }) => `${r.name.toLowerCase()}/${r.identifier}`;

export function buildThread(t: ThreadRows): CommentTree {
  const all: QComment[] = [];
  /** Where the parent of each is looked up, once all are known. */
  const answers = new Map<QComment, () => QComment | undefined>();
  const answered = new Map<QComment, string>();
  const shared = new Map<string, QComment>();
  const older = new Map<string, QComment>();
  const keys = new Set([t.S, ...(t.also ?? [])]);
  const hidden = new Set(t.owner?.hidden);
  const pinned = new Set(t.owner?.pinned);
  const seen = new Set<string>();
  const first = (r: Tqc1Row) => !seen.has(rowKey(r)) && Boolean(seen.add(rowKey(r)));
  const base = (r: Tqc1Row) => ({ name: r.name, identifier: r.identifier, created: r.created, updated: r.updated && r.updated !== r.created ? r.updated : undefined, state: r.state, replies: [] });

  for (const r of [...t.rows].sort((a, b) => a.created - b.created)) {
    const id = parseCommentIdentifier(r.identifier);
    if (!id || !keys.has(id.S) || !first(r)) continue;
    const deleted = isDeletedRow(r);
    const d = parseDescription(r.metadata?.description);
    const c: QComment = {
      ...base(r),
      ...(deleted ? { text: '', more: false } : rowText(r)),
      service: TQC1_SERVICE,
      onChain: isOnChainRow(r),
      legacy: false,
      key: id.C,
      answersKey: d?.answers ?? null,
      app: otherApp(d?.app),
      deleted,
      hidden: hidden.has(id.C),
      pinned: pinned.has(id.C),
    };
    // Two comments with the same id: the older keeps it.
    if (!shared.has(id.C)) shared.set(id.C, c);
    if (id.P !== '0') {
      answers.set(c, () => shared.get(id.P) ?? older.get(id.P));
      answered.set(c, id.P);
    }
    all.push(c);
  }

  for (const { prefix, rows } of t.older) {
    // An answer has the last six characters of the comment it answers; a comment goes before an
    // answer that ends the same. Answers to Super Likes have the same names but no comment here:
    // they are loose (withSuperLikes).
    const tails = new Map<string, QComment>();
    const sorted = [...rows].sort((a, b) => a.created - b.created);
    for (const kind of ['base_', 'reply_'])
      for (const r of sorted) {
        if (!r.identifier.startsWith(prefix + kind) || !first(r)) continue;
        const tail = kind === 'reply_' ? r.identifier.slice(prefix.length + kind.length).match(/^(.{6})_/)?.[1] : null;
        if (tail === undefined) continue;
        const c: QComment = {
          ...base(r),
          service: OLDER_SERVICE,
          text: null,
          more: true,
          onChain: false,
          legacy: true,
          key: olderCommentKey(OLDER_SERVICE, r.name, r.identifier),
          answersKey: null,
          app: null,
          deleted: t.gone.has(rowKey(r)),
          hidden: false,
          pinned: false,
        };
        older.set(c.key, c);
        if (tail !== null) {
          answers.set(c, () => tails.get(tail));
          answered.set(c, tail);
        }
        const end = r.identifier.slice(-6);
        if (!tails.has(end)) tails.set(end, c);
        all.push(c);
      }
  }

  all.sort((a, b) => a.created - b.created);
  const at = new Map(all.map((c, i) => [c, i]));
  const top: QComment[] = [];
  const loose: QComment[] = [];
  for (const c of all) {
    const to = answers.get(c)?.();
    // Only under an older comment, so that two answers never hide each other.
    if (to && at.get(to)! < at.get(c)!) {
      c.parent = { service: to.service, name: to.name, identifier: to.identifier, legacy: to.legacy };
      to.replies.push(c);
    } else {
      if (answered.has(c)) c.to = answered.get(c);
      (c.legacy && c.to !== undefined ? loose : top).push(c);
    }
  }
  // A deleted comment stays in its place while it has answers.
  const there = (list: QComment[]): QComment[] =>
    list.filter((c) => {
      c.replies = there(c.replies);
      return !c.deleted || c.replies.length > 0;
    });
  const items = there(top);
  return {
    items: [...items.filter((c) => c.pinned), ...items.filter((c) => !c.pinned)],
    loose: there(loose),
    count: countOf(items),
    // One whose description has not reached this node yet counts: else every writer paid for another.
    hasSubject: t.rows.some((r) => r.identifier === subjectIdentifier(t.S) && (!r.metadata?.description || subjectsOf([r]).has(t.S))),
    locked: Boolean(t.owner?.locked),
  };
}

/** Comments and answers that show: not deleted, nor kept only for their answers. */
export const countOf = (list: QComment[]): number => list.reduce((n, c) => n + (c.deleted || c.muted ? 0 : 1) + countOf(c.replies), 0);

// ---------------------------------------------------------------- answers to Super Likes

/** A Super Like: a BLOG_COMMENT of its own, in no thread. */
export interface SuperLikeRow {
  name: string;
  identifier: string;
  created: number;
}
/** A Super Like as what an answer answers: the same way as an older comment (the standard's section 14). */
export const superLikeHost = (s: SuperLikeRow): QComment => ({
  service: OLDER_SERVICE,
  name: s.name,
  identifier: s.identifier,
  created: s.created,
  text: '',
  more: false,
  onChain: false,
  legacy: true,
  key: olderCommentKey(OLDER_SERVICE, s.name, s.identifier),
  answersKey: null,
  app: null,
  deleted: false,
  hidden: false,
  pinned: false,
  replies: [],
});

/** The answers to the video's Super Likes, by rowKey, oldest first; and the thread without them. */
export function withSuperLikes(tree: Pick<CommentTree, 'items' | 'loose' | 'count'>, likes: SuperLikeRow[]): { items: QComment[]; count: number; answers: Map<string, QComment[]> } {
  const answers = new Map<string, QComment[]>();
  const open = [...tree.items, ...tree.loose].filter((c) => c.to !== undefined);
  const placed = new Set<QComment>();
  if (open.length)
    for (const s of [...likes].sort((a, b) => a.created - b.created)) {
      const { service, name, identifier, legacy, key } = superLikeHost(s);
      const end = identifier.slice(-6);
      const mine = open.filter((c) => !placed.has(c) && (c.legacy ? c.to === end && c.created >= s.created : c.to === key));
      mine.forEach((c) => placed.add(c));
      if (mine.length) answers.set(rowKey(s), mine.map((c) => ({ ...c, parent: { service, name, identifier, legacy } })).sort((a, b) => a.created - b.created));
    }
  const items = tree.items.filter((c) => !placed.has(c));
  return { items, count: tree.count - countOf(tree.items.filter((c) => placed.has(c))), answers };
}

// ---------------------------------------------------------------- channels you hid

/**
 * Without the comments of channels you hid (`isHidden`; your own names never are: lib/hiddenNames.ts).
 * One that has answers still showing keeps its place for them, as a deleted one does, but shows no
 * name or text (`muted`); one without goes, and so does a deleted one whose answers all went.
 * `removed`: how many comments no longer count (deleted ones never counted). The lists and the
 * comments that do not change are the same objects (they come from the query cache).
 */
export function withoutHiddenNames(list: QComment[], isHidden: (name: string) => boolean): { items: QComment[]; removed: number } {
  let removed = 0;
  const walk = (cs: QComment[]): QComment[] => {
    let changed = false;
    const out: QComment[] = [];
    for (const c of cs) {
      const replies = c.replies.length ? walk(c.replies) : c.replies;
      const hid = isHidden(c.name);
      if (hid && !c.deleted) removed++;
      if (!hid && replies === c.replies) {
        out.push(c);
        continue;
      }
      changed = true;
      // Nothing of it shows any more: its own answers were all from channels you hid.
      if (!replies.length && (hid || c.deleted || c.muted)) continue;
      out.push(hid && !c.deleted ? { ...c, text: '', more: false, muted: true, replies } : { ...c, replies });
    }
    return changed ? out : cs;
  };
  return { items: walk(list), removed };
}

// ---------------------------------------------------------------- what a text says

/** `@name` and `@{name with spaces}`, as Torq writes them; not inside links or e-mail addresses. */
export function mentionsIn(text: string): { at: number; length: number; name: string }[] {
  return [...text.matchAll(/(?<![\p{L}\p{N}_.@/:=-])@(?:\{([^{}\n]{1,40})\}|([\p{L}\p{N}_](?:[\p{L}\p{N}_.-]{0,38}[\p{L}\p{N}_])?))/gu)].map((m) => ({ at: m.index, length: m[0].length, name: (m[1] ?? m[2]).trim() }));
}
export const mentionKeysOf = (text: string) => [...new Set(mentionsIn(text).map((m) => nameKey(m.name)))];
export const hashtagsOf = (text: string) => [...new Set([...text.matchAll(/(?<![\p{L}\p{N}_/&#])#([\p{L}\p{N}_]{1,24})(?![\p{L}\p{N}_])/gu)].map((m) => m[1].toLowerCase()))];
