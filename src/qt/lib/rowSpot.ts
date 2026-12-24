import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cameBack } from './router';

// Home's sideways rows (Revs, Trending, Super Likes, Continue watching…) are built again when Home
// shows again after a full page, Settings, or a video on a wide window. The router puts back how
// far the page was scrolled down; each row puts back how far it was scrolled sideways.

/** How far each row was scrolled sideways, by row. */
const spots = new Map<string, number>();

/**
 * A sideways row that opens where it was left when its page is opened by a Back, and at its start
 * on a fresh visit. Cards can come in after the row (the list still filling in): it goes on until
 * it gets there, unless the row is moved first (`leave`). `count`: the cards in the row now.
 * Call it before any layout effect of the row that reads where the row is.
 */
export function useRowSpot(
  key: string | undefined,
  track: RefObject<HTMLElement | null>,
  count: number
): { onScroll: () => void; leave: () => void } {
  const [start] = useState(() => {
    if (!key) return 0;
    if (!cameBack()) spots.delete(key);
    return spots.get(key) ?? 0;
  });
  const want = useRef(start);
  useLayoutEffect(() => {
    const el = track.current;
    const to = want.current;
    if (!el || to <= 0 || count <= 0) return;
    el.scrollTo({ left: to, behavior: 'instant' as ScrollBehavior });
    // Not all of its cards are in yet: it goes on once more come.
    const short =
      el.scrollLeft < to - 2 &&
      el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    if (!short) want.current = 0;
  }, [count, track]);
  return {
    onScroll: () => {
      const el = track.current;
      if (key && el) spots.set(key, el.scrollLeft);
    },
    leave: () => {
      want.current = 0;
    },
  };
}

/**
 * A row at its start whose first card changes (one put back by Undo, a video watched just now, a
 * new Super Like) shows the new first card: the browser would otherwise move the row on to keep the
 * card that was first where it was (it snaps back to it). Not when the row first fills in, nor when
 * it was scrolled.
 */
export function useFirstInView(
  track: RefObject<HTMLElement | null>,
  first: string,
  atStart: boolean
): void {
  const was = useRef(first);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = first;
    const el = track.current;
    if (!el || !before || !first || before === first || !atStart) return;
    if (el.scrollLeft > 0)
      el.scrollTo({ left: 0, behavior: 'instant' as ScrollBehavior });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
}
