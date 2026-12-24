// The buttons of a Rev, as Torq places them: like, replies, share and more. On computers beside the
// Rev at its foot, on phones over it, where they move and turn with it.
import clsx from 'clsx';
import {
  Copy,
  ExternalLink,
  EyeOff,
  Heart,
  MoreHorizontal,
  Share2,
} from 'lucide-react';
import { memo, useState, type PointerEvent } from 'react';
import { copyAndSay } from '../../lib/clipboard';
import { compact } from '../../lib/format';
import { revLink, type Rev } from '../../lib/rev';
import {
  useRevCounts,
  useRevLike,
  useRevLikes,
  useRevReplies,
} from '../../lib/revQueries';
import { revLikedNow } from '../../lib/revSocial';
import { toast } from '../../lib/store';
import { Menu, MenuItem } from '../ui';
import { openWebLink } from '../WebLink';
import type { RevSheetTab } from './RevSheet';
import { useRevDoc } from './useRevDoc';

/** A round speech bubble. */
export function RepliesIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        d="M7.75 18.36A8.5 8.5 0 1 0 4.01 13.91L3 21Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const RevRail = memo(function RevRail({
  rev,
  active,
  onSheet,
  onHold,
  onPoint,
  onHide,
}: {
  rev: Rev;
  /** The one on screen: it reads its own likes when the shared counts cannot tell. */
  active: boolean;
  /** Opens the likes or the replies (`write`: with the cursor in the box). */
  onSheet: (tab: RevSheetTab, write: boolean) => void;
  /** Something of it is open, or waits for an approval: the Rev waits too. */
  onHold: (what: string, on: boolean) => void;
  /** A mouse is on a count (null: it left). */
  onPoint?: (tab: RevSheetTab, on: HTMLElement | null) => void;
  onHide: (name: string) => void;
}) {
  const likeEmoji = useRevDoc(rev)?.likeEmoji;
  const counts = useRevCounts(rev);
  const likes = useRevLikes(active ? rev : null, false);
  const like = useRevLike(rev);
  const own = active ? likes.own : Boolean(counts?.own);
  const liked = active ? likes.liked : Boolean(counts?.liked);
  const likeCount = active
    ? likes.known
      ? likes.count
      : null
    : (counts?.likes ?? null);
  // Once its replies were read (the sheet), the count they gave, as the sheet shows it.
  const read = useRevReplies(rev, false).count;
  const replyCount = read ?? counts?.replies ?? null;
  const [asking, setAsking] = useState(false);

  // The heart asks Qortal at once; a double tap waits with the others until the Revs close.
  const heart = async () => {
    if (own) return onSheet('likes', false);
    setAsking(true);
    onHold('like', true);
    try {
      // Whether it is liked already is read first when it is not known yet: a tap is then a like,
      // unless there is one.
      const on = likes.known ? !liked : !(await revLikedNow(rev));
      if (on || likes.known) await like.mutateAsync(on).catch(() => undefined);
    } catch (e) {
      toast.fail('Could not like this Rev', e);
    } finally {
      setAsking(false);
      onHold('like', false);
    }
  };
  const point = (tab: RevSheetTab) =>
    onPoint && {
      onPointerEnter: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') onPoint(tab, e.currentTarget);
      },
      onPointerLeave: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') onPoint(tab, null);
      },
    };
  const link = revLink(rev.name, rev.identifier);
  const open = () => openWebLink(link);
  const count = (n: number | null) => (n === null ? '' : compact(n));
  const lit = liked || (own && Boolean(likeCount));
  return (
    <div className="rv-rail">
      <span {...point('likes')}>
        <button
          type="button"
          className={clsx('rv-act', lit && 'on')}
          aria-label={
            own
              ? `Likes${likeCount ? ` (${likeCount})` : ''}`
              : liked
                ? 'Unlike'
                : 'Like'
          }
          aria-pressed={own ? undefined : liked}
          aria-busy={asking || likes.saving || undefined}
          disabled={!own && (asking || like.isPending || likes.saving)}
          onClick={() => void heart()}
        >
          <span className="rv-disc">
            {likeEmoji ? (
              <span className="rv-act-emoji">{likeEmoji}</span>
            ) : (
              <Heart />
            )}
          </span>
          <span className="rv-act-label">{count(likeCount)}</span>
        </button>
      </span>
      <span {...point('replies')}>
        <button
          type="button"
          className="rv-act"
          aria-label={`${own ? 'Replies' : `Reply to ${rev.name}`}${replyCount ? ` (${replyCount})` : ''}`}
          onClick={() => onSheet('replies', !own)}
        >
          <span className="rv-disc">
            <RepliesIcon />
          </span>
          <span className="rv-act-label">{count(replyCount)}</span>
        </button>
      </span>
      <Menu
        beside
        label="Share this Rev"
        onOpenChange={(on) => onHold('share', on)}
        trigger={(toggle) => (
          <button
            type="button"
            className="rv-act"
            aria-label="Share"
            onClick={toggle}
          >
            <span className="rv-disc">
              <Share2 />
            </span>
            <span className="rv-act-label">Share</span>
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<Copy />}
              onClick={() => {
                close();
                copyAndSay(link, () =>
                  toast.info('Link copied', 'It opens this Rev in Torq.')
                );
              }}
            >
              Copy link
            </MenuItem>
            <MenuItem
              icon={<ExternalLink />}
              onClick={() => {
                close();
                open();
              }}
            >
              Open in Torq
            </MenuItem>
          </>
        )}
      </Menu>
      <Menu
        beside
        label="More for this Rev"
        onOpenChange={(on) => onHold('more', on)}
        trigger={(toggle) => (
          <button
            type="button"
            className="rv-act"
            aria-label="More"
            onClick={toggle}
          >
            <span className="rv-disc">
              <MoreHorizontal />
            </span>
          </button>
        )}
      >
        {(close) =>
          own ? (
            <MenuItem
              icon={<ExternalLink />}
              onClick={() => {
                close();
                open();
              }}
            >
              Edit or delete in Torq
            </MenuItem>
          ) : (
            <MenuItem
              icon={<EyeOff />}
              onClick={() => {
                close();
                onHide(rev.name);
              }}
            >
              Hide {rev.name}
            </MenuItem>
          )
        }
      </Menu>
    </div>
  );
});
