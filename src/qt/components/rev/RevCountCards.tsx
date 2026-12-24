// Who likes a Rev and its newest replies, in a small card beside the counts on a Rev card: after
// the mouse or the keyboard rests on a count, or a finger is held on it. The likes are those the
// count was taken from (nothing more is asked of the node). The replies are read as their card
// opens, only the newest ones (the rest are counted); the replies under the Rev do not read
// those again, and replies just read there show at once here.
import clsx from 'clsx';
import { Heart, MessageCircle } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { plainMentions } from '../../lib/appLinks.ts';
import { num, timeAgo } from '../../lib/format';
import { hostTop } from '../../lib/hostBars';
import {
  swallowLift,
  useLikerRows,
  type LikersCardControl,
} from '../../lib/likers';
import { askRevReplies, type Rev } from '../../lib/rev';
import type { RevReaction } from '../../lib/revGrid.ts';
import { useRevLikes, useRevRepliesPeek } from '../../lib/revQueries';
import type { RevReply } from '../../lib/revSocial';
import { channelPath, Link, useRoute } from '../../lib/router';
import { useLayer } from '../../lib/store';
import { Avatar, Skeleton, useLayerRoot } from '../ui';
import '../../styles/likers-list.css';
import '../../styles/rev-count-cards.css';

/** Names shown in the likes card, and replies in the replies card; the rest are counted below them. */
const LIKERS_SHOWN = 20;
const REPLIES_SHOWN = 5;

const GAP = 8;
const EDGE = 8;
/** The height a card is given room for while what it lists is still loading. */
const LOADING_H = 300;

// The card is drawn over the page but belongs, for React, to the Rev card it was opened from: a
// press on it is not one on the Rev card.
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/** What can take the focus in the card, in order. */
const STEPS = 'a[href]:not([tabindex="-1"]), button:not([disabled])';

function useCloseOnNav(close: () => void) {
  const { nav } = useRoute();
  const [at] = useState(nav);
  useEffect(() => {
    if (nav !== at) close();
  }, [nav, at, close]);
}

/**
 * The card's frame: below the count, or above it where there is more room, from the count's left
 * edge, kept inside the Revs row (or the grid of Revs) and the window, and below the host's bar (GO's,
 * over the top of the frame). Escape, Back, a press elsewhere, a scroll that moves the count, the
 * window getting narrower or wider (the phone turned) or another page close it.
 */
function CountCard({
  card,
  label,
  loading,
  className,
  children,
}: {
  card: LikersCardControl;
  /** The id of its heading. */
  label: string;
  loading: boolean;
  className?: string;
  children: ReactNode;
}) {
  const root = useLayerRoot();
  const { anchor, home, box, close, dismiss, takeFocus } = card;
  useCloseOnNav(close);
  useLayer(true, dismiss, dismiss, true);

  // The side is chosen once, so the card does not jump when what it lists arrives.
  const side = useRef<'above' | 'below' | null>(null);
  // Placed again when the window gets taller or shorter.
  const [, setPlaced] = useState(0);
  useLayoutEffect(() => {
    const el = box();
    const at = anchor();
    if (!el || !at) return;
    const a = at.getBoundingClientRect();
    const above = a.top - GAP - EDGE - hostTop();
    const below = window.innerHeight - a.bottom - GAP - EDGE;
    el.style.maxHeight = '';
    const need = loading ? LOADING_H : el.offsetHeight;
    side.current ??= below >= need || below >= above ? 'below' : 'above';
    const up = side.current === 'above';
    el.dataset.side = side.current;
    el.style.maxHeight = `${Math.floor(up ? above : below)}px`;
    el.style.top = up ? '' : `${Math.round(a.bottom + GAP)}px`;
    el.style.bottom = up
      ? `${Math.round(window.innerHeight - a.top + GAP)}px`
      : '';
    const row = at.closest('.rev-shelf, .rg')?.getBoundingClientRect();
    const lo = Math.max(EDGE, row?.left ?? 0);
    const hi = Math.min(window.innerWidth - EDGE, row?.right ?? Infinity);
    el.style.left = `${Math.round(Math.max(lo, Math.min(a.left, hi - el.offsetWidth)))}px`;
  });

  // Arrow Down on the count: into the card, as soon as there is something to go to.
  useEffect(() => {
    const first = box()?.querySelector<HTMLElement>(STEPS);
    if (first && takeFocus()) first.focus({ preventScroll: true });
  });

  useLayoutEffect(() => {
    // Only what moves the count: not the card's own list.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor())) close();
    };
    // In GO, its bars coming or going make the frame shorter or taller, and a finger dragging
    // over the card's list can bring them: the card follows the count. It closes once the count
    // has left the window, or the window's width changed.
    const width = window.innerWidth;
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = anchor()?.getBoundingClientRect();
        if (
          !a ||
          window.innerWidth !== width ||
          (!a.width && !a.height) ||
          a.bottom < 0 ||
          a.top > window.innerHeight
        )
          close();
        else setPlaced((n) => n + 1);
      });
    };
    const onBlur = () => {
      if (!box()?.contains(document.activeElement)) close();
    };
    // A press anywhere else closes it. One by a finger (which opened it by being held on the count)
    // only closes it: what lies under the card is nearly always another Rev or a video, and the
    // tap must not open that too.
    const onPress = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Node && (box()?.contains(t) || anchor()?.contains(t)))
        return;
      close();
      if (e.pointerType !== 'mouse') swallowLift();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, [anchor, box, close]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return;
    e.stopPropagation();
    if (e.key === 'Tab') {
      // One stop for the whole card: back to the count, or on to what comes after it.
      home()?.focus({ preventScroll: true });
      if (e.shiftKey) e.preventDefault();
      else card.press();
      return;
    }
    const all = Array.from(box()?.querySelectorAll<HTMLElement>(STEPS) ?? []);
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'ArrowDown'
        ? Math.min(i + 1, all.length - 1)
        : e.key === 'ArrowUp'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? all.length - 1
              : null;
    if (to === null || !all.length) return;
    e.preventDefault();
    if (to < 0) home()?.focus({ preventScroll: true });
    else all[to].focus();
  };

  return createPortal(
    <div
      {...card.boxProps}
      className={clsx('menu floating likers-card rev-count-card', className)}
      role="group"
      aria-labelledby={label}
      onKeyDown={onKeyDown}
      onClick={stop}
      onAuxClick={stop}
      onPointerDown={stop}
      onMouseDown={stop}
      onDragStart={stop}
      onContextMenu={stop}
      onWheel={stop}
    >
      {children}
    </div>,
    root
  );
}

function Loading() {
  return (
    <div className="likers-list" role="status" aria-label="Loading">
      {['58%', '74%', '46%'].map((w) => (
        <div key={w} className="likers-row">
          <Skeleton w={28} h={28} r={14} style={{ flex: 'none' }} />
          <Skeleton w={w} h={11} />
        </div>
      ))}
    </div>
  );
}

/** Who likes the Rev: your own names first, then the newest; not channels you hid. */
export function RevLikesCard({
  rev,
  card,
}: {
  rev: Rev;
  card: LikersCardControl;
}) {
  const id = useId();
  const likes = useRevLikes(rev, false);
  const rows = useLikerRows(likes.likers);
  const loading = !likes.known && likes.loading;
  const more = rows.length - LIKERS_SHOWN;
  return (
    <CountCard card={card} label={id} loading={loading}>
      <div className="likers-head">
        <Heart className="likers-heart" aria-hidden />
        <h2 id={id}>
          Liked by
          {!loading && <span className="tabular"> {num(rows.length)}</span>}
        </h2>
      </div>
      {loading ? (
        <Loading />
      ) : (
        <ul className="likers-list" aria-labelledby={id}>
          {rows.slice(0, LIKERS_SHOWN).map((r) => (
            <li key={r.name}>
              <Link
                to={channelPath(r.name)}
                className="likers-row"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey) card.close();
                }}
              >
                <Avatar
                  name={r.name}
                  size={28}
                  ring="tap"
                  onPlay={() => card.close()}
                />
                <span className="likers-who">
                  <span className="likers-name">
                    <span>{r.name}</span>
                    {r.own && <span className="likers-you">You</span>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="likers-note">and {num(more)} more</p>}
    </CountCard>
  );
}

/** Who liked or reacted to any of a person's Revs, in the grid of all Revs. */
export function RevReactionsCard({
  people,
  loading,
  card,
}: {
  people: readonly RevReaction[];
  /** Reactions are replies: they are still being read. */
  loading: boolean;
  card: LikersCardControl;
}) {
  const id = useId();
  const n = people.length;
  return (
    <CountCard card={card} label={id} loading={loading && !n}>
      <div className="likers-head">
        <Heart className="likers-heart" aria-hidden />
        <h2 id={id}>
          {n
            ? `${num(n)} ${n === 1 ? 'person' : 'people'} reacted`
            : loading
              ? 'Who reacted'
              : 'No likes or reactions yet'}
        </h2>
      </div>
      {n > 0 && (
        <ul className="likers-list" aria-labelledby={id}>
          {people.map((p) => (
            <li key={p.name}>
              <Link
                to={channelPath(p.name)}
                className="likers-row"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey) card.close();
                }}
              >
                <Avatar
                  name={p.name}
                  size={26}
                  ring="tap"
                  onPlay={() => card.close()}
                />
                <span className="likers-who">
                  <span className="likers-name">
                    <span>{p.name}</span>
                  </span>
                </span>
                <span className="rev-reacted">
                  {p.liked && <Heart role="img" aria-label="liked" />}
                  {p.emojis.join(' ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {loading &&
        (n ? (
          <p className="likers-note">Looking for reactions…</p>
        ) : (
          <Loading />
        ))}
    </CountCard>
  );
}

const when = (r: RevReply) =>
  r.state === 'sending'
    ? 'Sending…'
    : r.state === 'waiting'
      ? 'Waiting for approval'
      : r.createdAt
        ? timeAgo(r.createdAt)
        : '';

/**
 * The newest replies to the Rev, read as the card opens; not channels you hid, nor deleted
 * replies. A reply, or "and N more", opens the Revs at this one with its replies.
 */
export function RevRepliesCard({
  rev,
  card,
  onOpen,
}: {
  rev: Rev;
  card: LikersCardControl;
  /** Opens the Revs at this Rev, as a tap on its card does. */
  onOpen: () => void;
}) {
  const id = useId();
  const replies = useRevRepliesPeek(rev, true, REPLIES_SHOWN);
  const list = replies.replies;
  const loading = !list && replies.loading;
  const more =
    (replies.total ?? 0) - Math.min(list?.length ?? 0, REPLIES_SHOWN);
  const openAt = (reply?: string) => {
    askRevReplies(rev.identifier, reply);
    card.close();
    onOpen();
  };
  let body: ReactNode;
  if (loading) body = <Loading />;
  else if (!list)
    body = (
      <p className="likers-note rev-count-empty">
        The replies did not load. Is your node running?
      </p>
    );
  else if (!list.length)
    body = <p className="likers-note rev-count-empty">No replies to show.</p>;
  else
    body = (
      <ul className="likers-list" aria-labelledby={id}>
        {list.slice(0, REPLIES_SHOWN).map((r) => (
          <li key={r.identifier} className="rev-count-reply">
            <div className="rev-count-reply-head">
              <Link
                to={channelPath(r.name)}
                className="rev-count-reply-name"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey) card.close();
                }}
              >
                <Avatar
                  name={r.name}
                  size={28}
                  ring="tap"
                  onPlay={() => card.close()}
                />
                <span>{r.name}</span>
              </Link>
              <span className="rev-count-reply-when">{when(r)}</span>
            </div>
            <button
              type="button"
              className="rev-count-reply-text"
              onClick={() => openAt(r.identifier)}
            >
              <span>{plainMentions(r.text)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  return (
    <CountCard
      card={card}
      label={id}
      loading={loading}
      className="rev-count-replies"
    >
      <div className="likers-head">
        <MessageCircle aria-hidden />
        <h2 id={id}>
          Replies
          {replies.total !== null && (
            <span className="tabular"> {num(replies.total)}</span>
          )}
        </h2>
      </div>
      {body}
      {more > 0 && (
        <button
          type="button"
          className="likers-note rev-count-more"
          onClick={() => openAt()}
        >
          and {num(more)} more
        </button>
      )}
    </CountCard>
  );
}
