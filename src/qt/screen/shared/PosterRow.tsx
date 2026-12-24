import clsx from 'clsx';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { ShelfLink } from '../../components/ShelfLink';
import { useFirstInView } from '../../lib/rowSpot';
import { scrollMotion } from '../../lib/motion';
import { Button, IconButton } from '../../components/ui';
import type { CatalogItem, RatingSummary } from '../../lib/subscreen';
import { cardKey, progressFor, ratingFor, useProgressMap } from './cards';
import { PosterCard, PosterCardSkeleton } from './PosterCard';
import '../../styles/screen.css';

/** Placeholder cards at the end of a row that goes on: they keep Forward on and show more is coming. */
const COMING_CARDS = 3;

/**
 * A titled sideways row of poster cards ("Newest", "Top rated", a genre). `more` makes the title a
 * button and adds "See all", both showing the row's full list; `action` is a control of the row's
 * own, before See all (Continue watching's Clear history); `loading` with no items yet shows
 * skeleton cards. A row that goes on (Newest) passes `moreComing` while there is more to show and
 * `onEnd`, called whenever its end is less than a screen away: scrolled, arrowed, grown, and when
 * `busy` (a page on its way, the list being checked) goes off, so a page that added nothing to
 * the row is followed by the next one. `startLeft` opens the row scrolled that far (Back to its
 * page), once its cards are there; `onMove` is told where the row is as it scrolls. `onRemove`:
 * each card has an X (`removeLabel`) on its poster (Continue watching). Empty and not loading:
 * nothing.
 */
export function PosterRow({
  title,
  items,
  ratings,
  more,
  action,
  loading,
  onEnd,
  moreComing,
  busy,
  startLeft,
  onMove,
  onRemove,
  removeLabel = 'Remove',
}: {
  title: string;
  items: CatalogItem[];
  ratings?: Map<string, RatingSummary>;
  more?: () => void;
  action?: ReactNode;
  loading?: boolean;
  onEnd?: () => void;
  moreComing?: boolean;
  busy?: boolean;
  startLeft?: number;
  onMove?: (left: number) => void;
  onRemove?: (item: CatalogItem) => void;
  removeLabel?: string;
}): JSX.Element {
  const track = useRef<HTMLDivElement>(null);
  const progress = useProgressMap();
  const [edges, setEdges] = useState({ start: true, end: true });
  // Read when the row moves, so the scroll handler and the observer stay the same functions.
  const ending = useRef({ onEnd, moreComing, onMove });
  useLayoutEffect(() => {
    ending.current = { onEnd, moreComing, onMove };
  });
  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    // Scrolling draws the row again only when it reaches or leaves an end (the arrows, the fades).
    const start = el.scrollLeft <= 2;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
    const { onEnd: atEnd, moreComing: going, onMove: moved } = ending.current;
    moved?.(el.scrollLeft);
    if (atEnd && going && el.clientWidth > 0 && el.scrollLeft + 2 * el.clientWidth >= el.scrollWidth) atEnd();
  }, []);
  // Back on its page: the row opens where it was left. Its cards can come in after it (the list
  // still filling in): it goes on until it gets there, unless the row is moved first.
  const leftTo = useRef(startLeft ?? 0);
  useLayoutEffect(() => {
    const el = track.current;
    const to = leftTo.current;
    if (!el || to <= 0) return;
    el.scrollLeft = to;
    const short = el.scrollLeft < to - 2 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    if (!short) leftTo.current = 0;
  }, [items.length]);
  const leave = () => {
    leftTo.current = 0;
  };
  useFirstInView(track, items[0] ? cardKey(items[0]) : '', edges.start);
  useEffect(() => {
    const el = track.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, items.length]);
  // Ready again (a page came in, maybe with nothing new for this row), or the end: look again.
  useEffect(() => measure(), [measure, busy, moreComing]);
  const scroll = (dir: number) => {
    const el = track.current;
    if (!el) return;
    leave();
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: scrollMotion() });
  };

  if (!loading && !items.length) return <></>;
  return (
    <section className="shelf scr-row" aria-label={title} data-continue={onRemove ? '' : undefined}>
      <div className="shelf-head">
        <h2>{more ? <ShelfLink onClick={more}>{title}</ShelfLink> : title}</h2>
        <span className="grow" />
        {action}
        {more && (
          <Button size="sm" variant="ghost" onClick={more} aria-label={`See all ${title}`}>
            See all
          </Button>
        )}
        <span className="scr-row-arrows">
          <IconButton label="Back" size="sm" disabled={edges.start} onClick={() => scroll(-1)}>
            <ChevronLeft />
          </IconButton>
          <IconButton label="Forward" size="sm" disabled={edges.end} onClick={() => scroll(1)}>
            <ChevronRight />
          </IconButton>
        </span>
      </div>
      <div ref={track} className={clsx('scr-row-track', !edges.start && 'fade-start', !edges.end && 'fade-end')} onScroll={measure} onPointerDown={leave} onWheel={leave}>
        {items.length
          ? items.map((item) => {
              const card = <PosterCard key={cardKey(item)} item={item} rating={ratingFor(ratings, item.ref)} progress={progressFor(progress, item.ref)} />;
              return onRemove ? (
                <div key={cardKey(item)} className="removable scr-removable">
                  {card}
                  <IconButton label={removeLabel} size="sm" className="remove-btn" onClick={() => onRemove(item)}>
                    <X />
                  </IconButton>
                </div>
              ) : (
                card
              );
            })
          : Array.from({ length: 6 }, (_, i) => <PosterCardSkeleton key={i} />)}
        {items.length > 0 && moreComing && Array.from({ length: COMING_CARDS }, (_, i) => <PosterCardSkeleton key={`end${i}`} />)}
      </div>
    </section>
  );
}
