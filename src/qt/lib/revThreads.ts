// A Rev's replies as conversations, in the order Torq shows them. Pure (scripts/test-revsocial.mjs).
import type { RevReplyTarget } from './revSocialFormat.ts';

/** One reply as listed: where it stands, and whom it answers. */
export interface RevReplyLine<T> {
  reply: T;
  /** 0 answers the Rev; 1 is under the reply its conversation began with. */
  depth: 0 | 1;
  /** The name of who it answers, when it answers a reply. */
  to?: string;
}

/** Far more than any real conversation has: it ends replies that answer each other in a ring. */
const MAX_HOPS = 50;

/**
 * The first reply on top, so what came first reads first. Answers to a reply are under the one
 * their conversation began with, the oldest first, and each says whom it answers. One whose reply
 * is gone (deleted, or not loaded) stays at the top level and still says whom it answered.
 */
export function threadRevReplies<
  T extends {
    identifier: string;
    createdAt: number;
    replyTo?: RevReplyTarget;
  },
>(replies: readonly T[]): RevReplyLine<T>[] {
  const ordered = [...replies].sort((a, b) => a.createdAt - b.createdAt);
  const byId = new Map(ordered.map((r) => [r.identifier, r]));
  const rootOf = (reply: T): T => {
    const seen = new Set([reply.identifier]);
    let at = reply;
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const parent = at.replyTo && byId.get(at.replyTo.identifier);
      if (!parent) return at;
      // Answers that answer each other: each stays on top, so none is lost.
      if (seen.has(parent.identifier)) return reply;
      seen.add(parent.identifier);
      at = parent;
    }
    return reply;
  };
  const roots: T[] = [];
  const answers = new Map<string, T[]>();
  for (const reply of ordered) {
    const root = rootOf(reply);
    if (root === reply) roots.push(reply);
    else
      answers.set(root.identifier, [
        ...(answers.get(root.identifier) ?? []),
        reply,
      ]);
  }
  return roots.flatMap((root) => [
    { reply: root, depth: 0 as const, to: root.replyTo?.name },
    ...(answers.get(root.identifier) ?? []).map((reply) => ({
      reply,
      depth: 1 as const,
      to: reply.replyTo?.name,
    })),
  ]);
}
