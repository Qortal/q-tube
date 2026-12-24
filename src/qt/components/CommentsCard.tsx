// The newest comments on a video, in a small card beside its comment count in a list
// (CommentCount.tsx): who wrote them, when, and the start of what they wrote. A comment opens the
// video at it, a name opens the channel. The card looks like the likers card beside it
// (LikersList.tsx, likers-list.css). Loaded on first use.
import { MessageSquare } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { plainMentions } from '../lib/appLinks.ts';
import { commentText } from '../lib/comments';
import { num, timeAgo } from '../lib/format';
import { hostTop } from '../lib/hostBars';
import { swallowLift } from '../lib/likers';
import { channelPath, Link, useRoute, watchPath } from '../lib/router';
import { useLayer } from '../lib/store';
import type { QComment } from '../lib/types';
import type { CommentsCardProps } from './CommentCount';
import { Avatar, Skeleton, useLayerRoot } from './ui';
import '../styles/likers-list.css';
import '../styles/comments-card.css';

/** Comments shown; the rest are counted under them. */
const SHOWN = 5;
const GAP = 8;
const EDGE = 8;
/** What can take the focus in the card, in order. */
const STEPS = 'a[href]:not([tabindex="-1"])';

// The card is drawn over the page but belongs, for React, to the video row it was opened from: a
// press on it is not one on the row.
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/** The video's page, opened at this comment (as a notification opens it). */
const at = (v: CommentsCardProps['v'], c: QComment) => `${watchPath(v.name, v.metadataId)}?${new URLSearchParams({ c: c.identifier })}`;

/** A page change closes it. */
function useCloseOnNav(close: () => void) {
  const { nav } = useRoute();
  const [was] = useState(nav);
  useEffect(() => {
    if (nav !== was) close();
  }, [nav, was, close]);
}

/** The text of a comment whose row does not carry it (Q-Tube's older ones): read as the card opens. */
function useText(c: QComment): { text: string | null; failed: boolean } {
  const [read, setRead] = useState<{ key: string; text: string | null; failed: boolean } | null>(null);
  const key = `${c.name}/${c.identifier}/${c.updated ?? c.created}`;
  const need = c.text === null;
  useEffect(() => {
    if (!need) return;
    let here = true;
    commentText(c).then(
      (r) => here && setRead({ key, text: r.text, failed: false }),
      () => here && setRead({ key, text: null, failed: true }),
    );
    return () => {
      here = false;
    };
  }, [c, key, need]);
  if (!need) return { text: c.more && c.text ? `${c.text}…` : c.text, failed: false };
  return read?.key === key ? read : { text: null, failed: false };
}

function Row({ c, v, onPick, onPlay }: { c: QComment; v: CommentsCardProps['v']; onPick: (e: React.MouseEvent) => void; onPlay: () => void }) {
  const { text, failed } = useText(c);
  return (
    <li className="comments-card-row">
      <Link to={channelPath(c.name)} className="comments-card-face" tabIndex={-1} aria-hidden="true" onClick={onPick}>
        <Avatar name={c.name} size={28} ring="tap" onPlay={onPlay} />
      </Link>
      <div className="comments-card-body">
        <div className="comments-card-head">
          <Link to={channelPath(c.name)} className="comments-card-name" onClick={onPick}>
            {c.name}
          </Link>
          <span className="comments-card-when">{timeAgo(c.created)}</span>
        </div>
        <Link to={at(v, c)} className="comments-card-text" onClick={onPick}>
          {text ? <span>{plainMentions(text)}</span> : failed ? <span className="comments-card-none">Not on your node yet</span> : text === '' ? <span className="comments-card-none">No text</span> : <Skeleton w="80%" h={11} />}
        </Link>
      </div>
    </li>
  );
}

export function CommentsCard({ card, v, count, newest }: CommentsCardProps) {
  const root = useLayerRoot();
  const id = useId();
  const { anchor, home, box, close, dismiss, takeFocus } = card;
  const shown = newest.slice(0, SHOWN);
  const more = count - shown.length;
  useCloseOnNav(close);
  useLayer(true, dismiss, dismiss, true);

  // Below the count, or above it where there is more room, from its left edge on, inside the
  // window and below the host's bar (GO's, over the top of the frame). The side is chosen once, so
  // the card does not jump when a text arrives. Placed again on every drawing, and when the window
  // gets taller or shorter.
  const side = useRef<'above' | 'below' | null>(null);
  const [, setPlaced] = useState(0);
  useLayoutEffect(() => {
    const el = box();
    const a = anchor()?.getBoundingClientRect();
    if (!el || !a) return;
    const above = a.top - GAP - EDGE - hostTop();
    const below = window.innerHeight - a.bottom - GAP - EDGE;
    el.style.maxHeight = '';
    side.current ??= below >= el.offsetHeight || below >= above ? 'below' : 'above';
    const up = side.current === 'above';
    el.dataset.side = side.current;
    el.style.maxHeight = `${Math.floor(up ? above : below)}px`;
    el.style.top = up ? '' : `${Math.round(a.bottom + GAP)}px`;
    el.style.bottom = up ? `${Math.round(window.innerHeight - a.top + GAP)}px` : '';
    el.style.left = `${Math.round(Math.max(EDGE, Math.min(a.left, window.innerWidth - el.offsetWidth - EDGE)))}px`;
  });

  // Arrow Down, Enter or Space on the count: into the card.
  useEffect(() => {
    const first = box()?.querySelector<HTMLElement>(STEPS);
    if (first && takeFocus()) first.focus({ preventScroll: true });
  });

  // Before it is painted: a scroll that is going on closes it too.
  useLayoutEffect(() => {
    // Only what moves the count: not the card's own list.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor())) close();
    };
    // In GO, its bars coming or going make the frame shorter or taller, and a finger dragging over
    // the card's list can bring them: the card follows the count. It closes once the count has left
    // the window, or the window's width changed (the phone turned).
    const width = window.innerWidth;
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = anchor()?.getBoundingClientRect();
        if (!a || window.innerWidth !== width || (!a.width && !a.height) || a.bottom < 0 || a.top > window.innerHeight) close();
        else setPlaced((n) => n + 1);
      });
    };
    const onBlur = () => {
      if (!box()?.contains(document.activeElement)) close();
    };
    // A press anywhere else closes it. One by a finger (which opened it by being held on the count)
    // only closes it: it does not also open what it landed on.
    const onPress = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Node && (box()?.contains(t) || anchor()?.contains(t))) return;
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
    const to = e.key === 'ArrowDown' ? Math.min(i + 1, all.length - 1) : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to === null || !all.length) return;
    e.preventDefault();
    if (to < 0) home()?.focus({ preventScroll: true });
    else all[to].focus();
  };
  // With a modifier key a link opens elsewhere, and the card stays.
  const onPick = (e: React.MouseEvent) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey) close();
  };

  return createPortal(
    <div
      {...card.boxProps}
      className="menu floating likers-card comments-card"
      role="group"
      aria-labelledby={id}
      onKeyDown={onKeyDown}
      onClick={stop}
      onAuxClick={stop}
      onPointerDown={stop}
      onMouseDown={stop}
      onDragStart={stop}
      onContextMenu={stop}
    >
      <div className="likers-head">
        <MessageSquare aria-hidden />
        <h2 id={id}>
          Comments<span className="tabular"> {num(count)}</span>
        </h2>
      </div>
      {shown.length ? (
        <ul className="likers-list comments-card-list" aria-labelledby={id}>
          {shown.map((c) => (
            <Row key={`${c.name}/${c.identifier}`} c={c} v={v} onPick={onPick} onPlay={close} />
          ))}
        </ul>
      ) : (
        <p className="likers-note comments-card-empty">The comments are hidden by {v.name}.</p>
      )}
      {more > 0 && shown.length > 0 && (
        <Link to={at(v, shown[shown.length - 1])} className="likers-note comments-card-more" onClick={onPick}>
          and {num(more)} more
        </Link>
      )}
    </div>,
    root,
  );
}
