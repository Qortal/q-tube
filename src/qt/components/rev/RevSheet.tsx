// The sheet that rises over a Rev, as in Torq: its replies as conversations, the quick reactions and
// a box to reply, and who likes it. Dragged down, or with a tap on the Rev above it, it goes away.
import { Heart, MessageCircle, X } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useActiveName } from '../../lib/queries';
import { revReducedMotion, type Rev } from '../../lib/rev';
import {
  canMove,
  EASE_IN,
  EASE_OUT,
  playMotion,
  releaseTiming,
} from '../../lib/revMotion.ts';
import { useRevCounts, useRevLikes, useRevReplies } from '../../lib/revQueries';
import {
  QUICK_REACTIONS,
  queueRevReactionTap,
  type RevReply,
} from '../../lib/revSocial';
import { channelPath, Link } from '../../lib/router';
import { errorText, toast, useLayer } from '../../lib/store';
import { Avatar } from '../ui';
import { keepTabIn } from './keepTab';
import {
  newestSent,
  RevReplyBox,
  RevReplyRow,
  RevTalkEmpty,
  RevTalkWait,
  scrollToReply,
  useRevLines,
  useRevTalk,
} from './RevTalk';
import { useRevDoc } from './useRevDoc';
import { useSheetDrag } from './useSheetDrag';

export type RevSheetTab = 'replies' | 'likes';

const FACES = [34, 26] as const;

/** The quick reactions. Each waits with your likes and is saved with them as the Revs close. */
function Reactions({ rev }: { rev: Rev }) {
  const [flying, setFlying] = useState<
    { id: number; emoji: string; left: number; drift: number }[]
  >([]);
  const count = useRef(0);
  const react = (emoji: string, button: HTMLElement) => {
    try {
      queueRevReactionTap(rev, emoji);
    } catch (e) {
      toast.error('Could not react', errorText(e));
      return;
    }
    setFlying((all) => [
      ...all,
      {
        id: ++count.current,
        emoji,
        left: button.offsetLeft + button.offsetWidth / 2,
        drift: Math.round((Math.random() - 0.5) * 60),
      },
    ]);
  };
  return (
    <div className="rv-quick" role="group" aria-label="Quick reactions">
      {QUICK_REACTIONS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={`React with ${emoji}`}
          onClick={(e) => react(emoji, e.currentTarget)}
        >
          {emoji}
        </button>
      ))}
      {flying.map((f) => (
        <span
          key={f.id}
          className="rv-fly"
          aria-hidden
          style={{ left: f.left, '--drift': `${f.drift}px` } as CSSProperties}
          onAnimationEnd={() =>
            setFlying((all) => all.filter((one) => one.id !== f.id))
          }
        >
          {f.emoji}
        </span>
      ))}
    </div>
  );
}

export function RevSheet({
  rev,
  tab,
  write,
  focus,
  closing,
  onTab,
  onClose,
  onClosed,
}: {
  rev: Rev;
  tab: RevSheetTab;
  /** Opens with the cursor in the box. */
  write: boolean;
  /** The reply a notification is about: brought into view, and lit for a moment. */
  focus?: string;
  /** It is to go: it slides away, then `onClosed`. */
  closing: boolean;
  onTab: (tab: RevSheetTab) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  useLayer(!closing, onClose);
  const me = useActiveName();
  const counts = useRevCounts(rev);
  const replies = useRevReplies(rev, tab === 'replies');
  const likes = useRevLikes(rev, tab === 'likes');
  const likeEmoji = useRevDoc(rev)?.likeEmoji;
  const { own } = likes;
  const talk = useRevTalk(rev, replies.replies);
  const lines = useRevLines(replies.replies);
  const sheet = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const replyCount = replies.count ?? counts?.replies ?? null;
  const likeCount = likes.known ? likes.count : (counts?.likes ?? null);

  // ------------------------------------------------ coming and going

  useLayoutEffect(() => {
    if (!canMove(sheet.current, revReducedMotion())) return;
    void playMotion(
      sheet.current,
      [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }],
      { duration: 420, easing: EASE_OUT }
    );
  }, []);
  const leaving = useRef(false);
  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  });
  /** Slides away; let go of by a finger (`from` px down, at its speed), it goes on from there. */
  const slideAway = (from = 0, speed?: number) => {
    if (leaving.current) return;
    leaving.current = true;
    // The keyboard goes with it.
    field.current?.blur();
    const el = sheet.current;
    if (!canMove(el, revReducedMotion())) return closed.current();
    const timing =
      speed === undefined
        ? { duration: 240, easing: EASE_IN }
        : releaseTiming(el.offsetHeight * 1.05 - from, speed);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      closed.current();
    };
    void playMotion(
      el,
      [
        { transform: `translateY(${from}px)` },
        { transform: 'translateY(105%)' },
      ],
      { ...timing, keep: true }
    ).then(finish);
    // A page out of sight moves nothing: it goes all the same.
    window.setTimeout(finish, timing.duration + 250);
  };
  useEffect(() => {
    if (closing) slideAway();
    // Once, as it is told to.
  }, [closing]);
  const grip = useSheetDrag(sheet, list, (offset, speed) => {
    slideAway(offset, speed);
    onClose();
  });

  // ------------------------------------------------ where the keys and the list are

  // The keys go to the sheet as it opens (to the box when there is something to write), and back
  // to where they were once it is gone.
  useEffect(() => {
    const before = document.activeElement;
    list.current?.focus({ preventScroll: true });
    const raf = write
      ? requestAnimationFrame(() =>
          field.current?.focus({ preventScroll: true })
        )
      : 0;
    return () => {
      cancelAnimationFrame(raf);
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected) return;
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Each tab opens at its top, where a drag down puts the sheet away.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [tab]);
  const sent = tab === 'replies' ? newestSent(replies.replies) : null;
  useLayoutEffect(() => {
    if (sent) scrollToReply(list.current, sent);
  }, [sent]);
  const found =
    tab === 'replies' &&
    focus !== undefined &&
    Boolean(replies.replies?.some((r) => r.identifier === focus));
  useLayoutEffect(() => {
    if (found && focus) scrollToReply(list.current, focus, true);
  }, [found, focus]);

  const answer = (r: RevReply) => {
    talk.aim(r);
    field.current?.focus({ preventScroll: true });
  };
  // The reply being answered stays in view, also as a phone's keyboard takes room from the list.
  const answered = tab === 'replies' ? talk.to?.identifier : undefined;
  useEffect(() => {
    const el = list.current;
    if (!el || !answered) return;
    const watch = new ResizeObserver(() => scrollToReply(el, answered));
    watch.observe(el);
    return () => watch.disconnect();
  }, [answered]);

  // ------------------------------------------------ what it lists

  let rows: ReactNode;
  if (tab === 'likes') {
    if (likes.likers.length)
      rows = likes.likers.map((l, i) => (
        <div
          key={l.name}
          className="rt-reply rt-rise rt-liker"
          style={{ animationDelay: `${Math.min(i, 8) * 25}ms` }}
        >
          <Link
            to={channelPath(l.name)}
            className="rt-face"
            tabIndex={-1}
            aria-hidden
          >
            <Avatar name={l.name} size={FACES[0]} />
          </Link>
          <Link to={channelPath(l.name)} className="rt-name rt-body">
            {l.name}
          </Link>
          <span className="rt-heart" aria-hidden>
            {likeEmoji ?? <Heart />}
          </span>
        </div>
      ));
    else if (likes.loading) rows = <RevTalkWait what="likes" />;
    else if (!likes.known)
      rows = (
        <RevTalkEmpty title="The likes did not load" onRetry={likes.reload} />
      );
    else
      rows = (
        <RevTalkEmpty
          icon={likeEmoji ? <span aria-hidden>{likeEmoji}</span> : <Heart />}
          title="No likes yet"
        >
          {own
            ? 'When people like this Rev, they show here.'
            : 'Double-tap a Rev to like it.'}
        </RevTalkEmpty>
      );
  } else if (!lines)
    rows = replies.failed ? (
      <RevTalkEmpty title="The replies did not load" onRetry={replies.reload} />
    ) : (
      <RevTalkWait what="replies" />
    );
  else
    rows = (
      <>
        {replies.partial && (
          <div className="rt-partial">
            Other replies did not load
            <button type="button" onClick={replies.reload}>
              Try again
            </button>
          </div>
        )}
        {lines.length
          ? lines.map((line, i) => (
              <RevReplyRow
                key={line.reply.identifier}
                rev={rev}
                line={line}
                faces={FACES}
                order={i}
                answered={talk.to?.identifier === line.reply.identifier}
                lit={line.reply.identifier === focus}
                onAnswer={me ? answer : undefined}
              />
            ))
          : !replies.partial && (
              <RevTalkEmpty icon={<MessageCircle />} title="No replies yet">
                {own
                  ? 'When people reply to this Rev, their replies show here.'
                  : `Be the first to reply to ${rev.name}.`}
              </RevTalkEmpty>
            )}
      </>
    );

  const tabButton = (of: RevSheetTab, label: string, n: number | null) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === of}
      onClick={() => onTab(of)}
    >
      {label}
      {n ? <span>{n}</span> : null}
    </button>
  );
  return (
    <section
      ref={sheet}
      className="rv-sheet"
      role="dialog"
      aria-label={tab === 'replies' ? 'Replies' : 'Likes'}
      onKeyDown={(e) => {
        if (e.key === 'Tab' && sheet.current) keepTabIn(e, sheet.current);
      }}
    >
      <div className="rv-grip" {...grip}>
        <i aria-hidden />
        <div className="rv-sheet-head">
          <div className="rv-tabs" role="tablist" aria-label="Of this Rev">
            {tabButton('replies', 'Replies', replyCount)}
            {tabButton('likes', 'Likes', likeCount)}
          </div>
          <button
            type="button"
            className="rt-tool rv-sheet-x"
            aria-label="Close"
            onClick={onClose}
          >
            <X />
          </button>
        </div>
      </div>
      <div
        ref={list}
        className="rv-sheet-list"
        data-talk="sheet"
        role="tabpanel"
        aria-label={tab === 'replies' ? 'Replies' : 'Likes'}
        tabIndex={-1}
      >
        {rows}
      </div>
      {tab === 'replies' && (
        <div className="rv-sheet-foot" data-talk="sheet">
          {me && !own && <Reactions rev={rev} />}
          <RevReplyBox
            talk={talk}
            field={field}
            placeholder={own ? 'Reply…' : `Reply to ${rev.name}…`}
            face
            note
          />
        </div>
      )}
    </section>
  );
}
