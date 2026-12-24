// Who likes a Rev, or its replies, in a list beside the button the mouse rests on, as in Torq. A
// computer has room for it beside the Rev, and a reply can be written there too.
import { Heart, MessageCircle } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hostTop } from '../../lib/hostBars';
import { useActiveName } from '../../lib/queries';
import type { Rev } from '../../lib/rev';
import { useRevCounts, useRevLikes, useRevReplies } from '../../lib/revQueries';
import type { RevReply } from '../../lib/revSocial';
import { channelPath, Link } from '../../lib/router';
import { useLayer } from '../../lib/store';
import { Avatar } from '../ui';
import type { RevSheetTab } from './RevSheet';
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

/** The button it is beside, and what it lists. */
export interface PeekAt {
  tab: RevSheetTab;
  anchor: HTMLElement;
}

const FACES = [32, 32] as const;
/** From the button, and from the window's edges (px). */
const GAP = 14;
const EDGE = 12;

export function RevPeek({
  rev,
  at: { tab, anchor },
  onEnter,
  onLeave,
  onWriting,
  onAll,
  onClose,
}: {
  rev: Rev;
  at: PeekAt;
  onEnter: () => void;
  onLeave: () => void;
  /** A reply is being written in it: it stays when the mouse leaves it. */
  onWriting: (on: boolean) => void;
  /** Opens the sheet with all of them. */
  onAll: () => void;
  onClose: () => void;
}) {
  useLayer(true, onClose, onClose, true);
  const panel = useRef<HTMLDivElement>(null);
  // At the right of the button, its foot on the button's; at the left where there is no room. It
  // is placed again as it grows and as the window changes.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const right = a.right + GAP;
      const fits = right + el.offsetWidth <= window.innerWidth - EDGE;
      const top = Math.min(
        a.bottom - el.offsetHeight,
        window.innerHeight - EDGE - el.offsetHeight
      );
      el.dataset.side = fits ? 'right' : 'left';
      el.style.left = `${Math.max(EDGE, fits ? right : a.left - GAP - el.offsetWidth)}px`;
      el.style.top = `${Math.max(EDGE + hostTop(), top)}px`;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    window.addEventListener('resize', place);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor]);
  return (
    <div
      ref={panel}
      className="rv-peek"
      data-talk="peek"
      role="dialog"
      aria-label={tab === 'likes' ? 'Likes' : 'Replies'}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      {tab === 'likes' ? (
        <Likes rev={rev} onAll={onAll} />
      ) : (
        <Replies rev={rev} onAll={onAll} onWriting={onWriting} />
      )}
    </div>
  );
}

function Likes({ rev, onAll }: { rev: Rev; onAll: () => void }) {
  const likes = useRevLikes(rev, true);
  const likeEmoji = useRevDoc(rev)?.likeEmoji;
  const n = likes.count;
  return (
    <>
      <div className="rv-peek-head">
        <span className="rt-heart" aria-hidden>
          {likeEmoji ?? <Heart />}
        </span>
        <h2>
          {n ? `Liked by ${n === 1 ? '1 person' : `${n} people`}` : 'Likes'}
        </h2>
        {likes.likers.length > 0 && (
          <button type="button" onClick={onAll}>
            See all
          </button>
        )}
      </div>
      {likes.likers.length > 0 ? (
        <div className="rv-peek-list">
          {likes.likers.map((l) => (
            <div key={l.name} className="rt-reply rt-liker">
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
            </div>
          ))}
        </div>
      ) : likes.loading ? (
        <RevTalkWait what="likes" />
      ) : !likes.known ? (
        <RevTalkEmpty title="The likes did not load" onRetry={likes.reload} />
      ) : (
        <RevTalkEmpty title="No likes yet">
          {likes.own
            ? 'When people like this Rev, they show here.'
            : 'Double-tap a Rev to like it.'}
        </RevTalkEmpty>
      )}
    </>
  );
}

function Replies({
  rev,
  onAll,
  onWriting,
}: {
  rev: Rev;
  onAll: () => void;
  onWriting: (on: boolean) => void;
}) {
  const me = useActiveName();
  const counts = useRevCounts(rev);
  const replies = useRevReplies(rev, true);
  const lines = useRevLines(replies.replies);
  const talk = useRevTalk(rev, replies.replies);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const own = Boolean(counts?.own);
  const n = replies.count ?? counts?.replies ?? 0;

  const [focused, setFocused] = useState(false);
  const writing = focused || talk.text.trim() !== '';
  const told = useRef(onWriting);
  useEffect(() => {
    told.current = onWriting;
  });
  useEffect(() => told.current(writing), [writing]);
  useEffect(() => () => told.current(false), []);

  const sent = newestSent(replies.replies);
  useLayoutEffect(() => {
    if (sent) scrollToReply(list.current, sent);
  }, [sent]);
  const answer = (r: RevReply) => {
    talk.aim(r);
    field.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <div className="rv-peek-head">
        <MessageCircle aria-hidden />
        <h2>{n ? (n === 1 ? '1 reply' : `${n} replies`) : 'Replies'}</h2>
        {Boolean(lines?.length) && (
          <button type="button" onClick={onAll}>
            See all
          </button>
        )}
      </div>
      {!lines ? (
        replies.failed ? (
          <RevTalkEmpty
            title="The replies did not load"
            onRetry={replies.reload}
          />
        ) : (
          <RevTalkWait what="replies" />
        )
      ) : lines.length ? (
        <div ref={list} className="rv-peek-list">
          {lines.map((line) => (
            <RevReplyRow
              key={line.reply.identifier}
              rev={rev}
              line={line}
              faces={FACES}
              answered={talk.to?.identifier === line.reply.identifier}
              onAnswer={me ? answer : undefined}
              onOpen={onAll}
            />
          ))}
        </div>
      ) : (
        <RevTalkEmpty title="No replies yet">
          {own ? undefined : `Be the first to reply to ${rev.name}.`}
        </RevTalkEmpty>
      )}
      <RevReplyBox
        talk={talk}
        field={field}
        placeholder={own ? 'Reply…' : `Reply to ${rev.name}…`}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </>
  );
}
