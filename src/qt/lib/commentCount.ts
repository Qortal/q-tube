// What a video row's comment count and its card show (components/CommentCount.tsx), from rows of
// the node's comment lists (commentIndex.ts): the video's thread put together as the Watch page puts
// it together (commentTree.ts), without the answers that show under its Super Likes there, and
// without channels you hid. Nothing here reads or sends (scripts/test-comment-count.mjs tests it).
import { buildThread, countOf, withSuperLikes, withoutHiddenNames, type OlderRows, type OwnerRecord, type QComment, type SuperLikeRow } from './commentTree.ts';
import { ownerIdentifier, parseDescription, type Tqc1Row } from './tqc1.ts';

export interface ThreadRowsIn {
  S: string;
  subject: string;
  /** The channel that published the video: only its record hides or pins comments. */
  publisher: string;
  /** The shared rows of the thread (`tqc1-{S}-…`). */
  rows: Tqc1Row[];
  /** The rows of each older key. */
  older: OlderRows[];
  /** Older comments whose body says they were deleted (rowKey). */
  gone: Set<string>;
}

/** What the publisher hides and pins, when the description of its record says it all. */
function ownerOf(t: ThreadRowsIn): OwnerRecord | null {
  const row = t.rows.find((r) => r.identifier === ownerIdentifier(t.S) && r.name.toLowerCase() === t.publisher.trim().toLowerCase());
  const d = parseDescription(row?.metadata?.description);
  return d && !d.more ? { hidden: d.hidden, pinned: d.pinned, locked: d.locked } : null;
}

export interface ThreadComments {
  /** The comments as the Watch page lists them. */
  items: QComment[];
  /** Some answer something that is not in the thread: whether they show depends on the video's Super Likes. */
  open: boolean;
}

/**
 * The thread's comments as the Watch page lists them. An answer whose comment is not in the thread
 * shows among the comments there, unless it answers one of the video's Super Likes (`superLikes`,
 * their listings): then it shows under that one (withSuperLikes). While they are not known, such
 * answers are left out, as the Watch page leaves them out while its Super Likes load.
 */
export function threadComments(t: ThreadRowsIn, superLikes?: SuperLikeRow[]): ThreadComments {
  const tree = buildThread({ S: t.S, subject: t.subject, rows: t.rows, older: t.older, gone: t.gone, owner: ownerOf(t) });
  const open = tree.items.some((c) => c.to !== undefined);
  if (!open) return { items: tree.items, open };
  return { items: superLikes ? withSuperLikes(tree, superLikes).items : tree.items.filter((c) => c.to === undefined), open };
}

export interface ShownComments {
  /** What "N comments" on the Watch page says. */
  count: number;
  /** Comments and answers, the newest first: not deleted, not hidden by the publisher, not from channels you hid. */
  newest: QComment[];
}

/** The count and the newest comments, without channels you hid (`isHidden`). */
export function shownComments(items: QComment[], isHidden: (name: string) => boolean): ShownComments {
  const kept = withoutHiddenNames(items, isHidden).items;
  const newest: QComment[] = [];
  const walk = (list: QComment[]) => {
    for (const c of list) {
      if (!c.deleted && !c.muted && !c.hidden) newest.push(c);
      walk(c.replies);
    }
  };
  walk(kept);
  newest.sort((a, b) => b.created - a.created);
  return { count: countOf(kept), newest };
}
