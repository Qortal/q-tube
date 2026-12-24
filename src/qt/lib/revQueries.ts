// React hooks for likes, replies and quick reactions on Revs, over lib/revSocial.ts (what each
// one gives is listed at the top of that file). Kept out of queries.ts: only the Rev screens
// load them.
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { useHiddenKeys, useHiddenNames } from './hidden';
import { dropHidden, isHiddenName } from './hiddenNames.ts';
import { useActiveName, useEngagement, useSession } from './queries';
import { useRevs } from './rev';
import {
  pendingCount,
  pendingOf,
  revPendingSaving,
  type PendingSet,
} from './revPending.ts';
import * as rs from './revSocial';
import { confirmDialog, toast } from './store';

/** Re-renders when anything shown about Rev likes and replies changes (the index, sends, the queue). */
function useRevSocialVersion(): number {
  return useSyncExternalStore(rs.onRevSocial, rs.revSocialVersion);
}

/**
 * Likes and replies of the week's Revs, from two searches that are the same for everyone. Read
 * when the Revs list is refreshed, at most every few minutes; null before the first read.
 */
export function useRevEngagement(enabled = true): rs.RevIndex | null {
  const loadedAt = useRevs((s) => s.loadedAt);
  useEffect(() => {
    if (enabled) void rs.refreshRevEngagement();
  }, [enabled, loadedAt]);
  return useSyncExternalStore(rs.onRevSocial, rs.revEngagementNow);
}

export interface RevCounts {
  /** Null when not known (the index failed, or the Rev is older than its week): show no number. */
  likes: number | null;
  replies: number | null;
  /** The active name likes it. */
  liked: boolean;
  /** It is under one of your names. */
  own: boolean;
}

/**
 * The like and reply counts of a Rev card (Home's Revs row, the Revs page, the Revs beside the
 * one on screen in the feed), with your own likes and replies counted at once. Likes from
 * channels you hid are left out, as useRevLikes leaves them out (never your own).
 */
export function useRevCounts(
  rev: rs.RevRef | null,
  enabled = true
): RevCounts | null {
  useRevEngagement(enabled);
  useRevSocialVersion();
  useSession();
  const name = useActiveName();
  const hide = useHiddenKeys();
  // tqc1 comments on the Rev, when the engagement index is loaded for something else (no read of its own).
  const tqc1 = useEngagement(false).data?.comments;
  if (!rev) return null;
  const counts = rs.revCounts(rev, name, tqc1);
  if (counts.likes === null || !hide.size) return counts;
  const { likers } = rs.revLikeState(rev, name);
  const gone = likers.length - dropHidden(likers, hide, (l) => l.name).length;
  return gone ? { ...counts, likes: counts.likes - gone } : counts;
}

const NO_LIKES: rs.RevLikeState = {
  known: false,
  count: 0,
  likers: [],
  liked: false,
  waiting: false,
  saving: false,
  own: false,
};

/**
 * A Rev's likes: from the shared index, and from the Rev's own search once `open` (its likes are
 * shown), or while it is shown when the index cannot tell them. The newer of the two shows.
 * Likes from channels you hid are left out, of the list and the count (never your own).
 */
export function useRevLikes(
  rev: rs.RevRef | null,
  open: boolean
): rs.RevLikeState & { loading: boolean; reload: () => void } {
  useRevEngagement();
  useRevSocialVersion();
  useSession();
  const name = useActiveName();
  const read = Boolean(rev) && (open || rs.revLikesNeedOwnRead(rev!));
  const q = useQuery({
    queryKey: ['rev-likes', rev?.name ?? '', rev?.identifier ?? ''],
    queryFn: () => rs.fetchRevLikes(rev!),
    enabled: read,
    staleTime: 30_000,
  });
  const state = rev ? rs.revLikeState(rev, name) : NO_LIKES;
  const hide = useHiddenKeys();
  const likers = dropHidden(state.likers, hide, (l) => l.name);
  return { ...state, likers, count: state.count - (state.likers.length - likers.length), loading: read && (q.isPending || (q.isFetching && !state.known)), reload: () => void q.refetch() };
}

/** Like (true) or unlike (false) a Rev at once, as Torq's heart does; it shows at once. A like waiting for approval is only taken back. */
export function useRevLike(rev: rs.RevRef | null) {
  return useMutation({
    mutationFn: (on: boolean) => rs.likeRev(rev!, on),
    onError: (err, on) =>
      toast.fail(
        on ? 'Could not like this Rev' : 'Could not remove your like',
        err
      ),
  });
}

const repliesQuery = (rev: rs.RevRef | null) => ({
  queryKey: ['rev-replies', rev?.name ?? '', rev?.identifier ?? ''],
  queryFn: () => rs.fetchRevReplies(rev!),
  staleTime: (query: { state: { data?: rs.RevRepliesRead } }) =>
    query.state.data?.partial ? 0 : 30_000,
});

/**
 * A Rev's replies (Torq's and tqc1 comments), read when `open`; kept 30 s as Torq does (a list
 * with `partial`, some of it not loaded, is read again when opened again). Replies from channels
 * you hid are left out (never your own). `count` is null before they load.
 */
export function useRevReplies(rev: rs.RevRef | null, open: boolean) {
  const q = useQuery({ ...repliesQuery(rev), enabled: open && Boolean(rev) });
  useRevSocialVersion();
  useSession();
  const name = useActiveName();
  const hide = useHiddenKeys();
  const all =
    rev && q.data ? rs.revRepliesView(rev, q.data.replies, name) : undefined;
  const replies = all && dropHidden(all, hide, (r) => r.name);
  return {
    replies,
    count: replies?.length ?? null,
    loading: open && q.isPending,
    failed: q.isError,
    partial: Boolean(q.data?.partial),
    reload: () => void q.refetch(),
  };
}

/**
 * The likes and replies of several Revs together (a row of the grid of all Revs): the likes from the
 * shared index, the replies read when `open`. Some Revs' replies are better than none: `failed` only
 * when none loaded.
 */
export function useRevRow(revs: readonly rs.RevRef[], open: boolean) {
  useRevEngagement();
  const name = useActiveName();
  const hide = useHiddenKeys();
  const tqc1 = useEngagement(false).data?.comments;
  const qs = useQueries({
    queries: revs.map((rev) => ({ ...repliesQuery(rev), enabled: open })),
  });
  useRevSocialVersion();
  useSession();
  const each = revs.map((rev, i) => {
    const likes = rs.revLikeState(rev, name);
    const read = qs[i].data;
    return {
      rev,
      likes: {
        known: likes.known,
        likers: dropHidden(likes.likers, hide, (l) => l.name),
      },
      replies:
        read &&
        dropHidden(
          rs.revRepliesView(rev, read.replies, name),
          hide,
          (r) => r.name
        ),
      count: rs.revCounts(rev, name, tqc1).replies,
    };
  });
  const read = open && each.some((one) => one.replies);
  return {
    each,
    /** All replies there are to read were read (or did not load). */
    loading: open && qs.some((q) => q.isPending),
    failed: open && !read && qs.every((q) => q.isError),
    partial: read && qs.some((q) => q.isError || q.data?.partial),
    reload: () => {
      for (const q of qs) if (q.isError || q.data?.partial) void q.refetch();
    },
  };
}

/**
 * A glance at a Rev's newest replies (the card beside the count on a Rev card), read when `open`:
 * the same lists as useRevReplies, but of Torq's replies only the newest `read` are read (not
 * from channels you hid) and the rest are counted. Replies just read for the list under the Rev
 * show at once. Kept 30 s, also when some of it did not load: the card opens again at every rest
 * of the mouse. A read still going when the card closes stops. `total`: how many replies in all,
 * null before they load.
 */
export function useRevRepliesPeek(
  rev: rs.RevRef | null,
  open: boolean,
  read: number
) {
  const qc = useQueryClient();
  const hidden = useHiddenNames();
  const hide = useHiddenKeys();
  const full = ['rev-replies', rev?.name ?? '', rev?.identifier ?? ''];
  const q = useQuery({
    queryKey: [
      'rev-replies-peek',
      rev?.name ?? '',
      rev?.identifier ?? '',
      read,
      hidden,
    ],
    queryFn: ({ signal }) =>
      rs.fetchRevReplies(rev!, {
        read,
        skip: (name) => isHiddenName(hide, name),
        signal,
      }),
    enabled: open && Boolean(rev),
    staleTime: 30_000,
    initialData: () => qc.getQueryData<rs.RevRepliesRead>(full),
    initialDataUpdatedAt: () => qc.getQueryState(full)?.dataUpdatedAt,
  });
  useRevSocialVersion();
  useSession();
  const name = useActiveName();
  const all =
    rev && q.data ? rs.revRepliesView(rev, q.data.replies, name) : undefined;
  const replies = all && dropHidden(all, hide, (r) => r.name);
  return {
    replies,
    total:
      replies && q.data
        ? replies.length + rs.revRepliesUnread(q.data.unread, all!)
        : null,
    loading: open && q.isPending,
    failed: q.isError,
  };
}

/**
 * Sends a reply to a Rev, or to one of its replies; it shows at once as being sent. When it did
 * not go out, that is said, and it rejects (what was typed is put back).
 */
export async function sendRevReplyFlow(
  rev: rs.RevRef,
  text: string,
  replyTo?: rs.RevReplyTarget
): Promise<void> {
  try {
    await rs.sendRevReply(rev, text, null, replyTo);
  } catch (err) {
    toast.fail('Could not send your reply', err);
    throw err;
  }
}

/** Delete one of your Rev replies after asking. Resolves true once it is done. */
export async function deleteRevReplyFlow(
  rev: rs.RevRef,
  reply: rs.RevReply
): Promise<boolean> {
  const { ok } = await confirmDialog({
    title: 'Delete this reply?',
    body: 'It disappears here and in Torq. Copies can stay on some Qortal nodes for a while. This costs one small publish fee.',
    confirmLabel: 'Delete reply',
    tone: 'danger',
  });
  if (!ok) return false;
  try {
    await rs.deleteRevReply(rev, reply);
    return true;
  } catch (e) {
    toast.fail('Could not delete the reply', e);
    return false;
  }
}

/**
 * Double-tap likes and quick reactions waiting for approval under `of` (the active name when not
 * given), and whether they are being saved.
 */
export function useRevPending(of?: string | null): {
  name: string | null;
  set: PendingSet;
  count: number;
  saving: boolean;
} {
  useRevSocialVersion();
  const active = useActiveName();
  const name = of ?? active;
  const set = pendingOf(name);
  return {
    name,
    set,
    count: pendingCount(set),
    saving: revPendingSaving(name),
  };
}

/** The names of yours with likes or reactions waiting (the active one first), and how many in all. */
export function useRevPendingNames(): { names: string[]; count: number } {
  useRevSocialVersion();
  useSession();
  useActiveName();
  const names = rs.revPendingNames();
  return {
    names,
    count: names.reduce((n, name) => n + pendingCount(pendingOf(name)), 0),
  };
}

/** The "From watching Revs" summary: open, for whom, and whether it saves by itself (opened as the viewer closed). */
export function useRevSummary(): rs.RevSummary {
  return useSyncExternalStore(rs.onRevSocial, rs.revSummaryNow);
}
