import { videoAttr } from '../../lib/longPress';
import clsx from 'clsx';
import { memo, useEffect, useMemo, useRef, useState, type JSX, type RefObject } from 'react';
import { useExtracts } from '../../lib/queries';
import { Link } from '../../lib/router';
import { CATEGORY_SERIES, screenTitlePath, type CatalogItem, type RatingSummary } from '../../lib/subscreen';
import { formatDuration, formatQuality, resolveCatalogQuality } from '../../lib/subscreen/utils/media';
import { titleYear } from '../../lib/subscreen/utils/releaseYear';
import { formatSeriesCatalogMeta } from '../../lib/subscreen/utils/seriesGroup';
import { qtubeListing, useHydratedItem } from './cards';
import { PosterArt } from './PosterArt';
import { RatingChip } from './RatingChip';
import '../../styles/screen.css';

const canHover = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

/** "2004 · 1h 39m" or "2019 · 2 seasons · 16 episodes". */
function metaLine(item: CatalogItem): string {
  const year = titleYear(item);
  const length = item.category === CATEGORY_SERIES ? formatSeriesCatalogMeta(item.episodes) : formatDuration(item.duration);
  return [year ? String(year) : '', length].filter(Boolean).join(' · ');
}

/** How long a card that comes into view must stay before its listing is read. */
const SETTLE_MS = 180;

/**
 * Near the screen (`margin`): at once for a card that is there as it comes, else once it has stayed
 * a moment, so the cards a fling passes over do not queue their reads before the ones it stops on.
 */
function useSettledVisible<T extends Element>(margin: string): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    let first = true;
    let timer = 0;
    const io = new IntersectionObserver(
      (entries) => {
        const near = entries[entries.length - 1].isIntersecting;
        clearTimeout(timer);
        if (near && first) setVisible(true);
        else if (near) timer = window.setTimeout(() => setVisible(true), SETTLE_MS);
        first = false;
      },
      { rootMargin: margin }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(timer);
    };
  }, [visible, margin]);
  return [ref, visible];
}

/**
 * A title as a 2:3 poster card: poster, title, year · runtime (or episodes), quality badge and the
 * gold score from the rating index (`rating`; cards never ask for ratings themselves). The listing
 * is read once the card is near the screen (at most 4 at a time). `progress` (0-1) draws how far
 * you got. Opens the title page, unless `onOpen` is given: then a click calls it instead. Drawn
 * again only when its own props change: a row that scrolls or grows, or a grid that gets its next
 * page, leaves the cards already there alone.
 */
export const PosterCard = memo(function PosterCard({ item, rating, progress, onOpen }: { item: CatalogItem; rating?: RatingSummary; progress?: number | null; onOpen?(): void }): JSX.Element {
  const [ref, visible] = useSettledVisible<HTMLAnchorElement>('300px');
  const { item: shown, settled, unfit } = useHydratedItem(item, visible);
  const meta = useMemo(() => metaLine(shown), [shown]);
  const quality = useMemo(() => formatQuality(resolveCatalogQuality(shown)), [shown]);

  // Preview frames on desktop hover, as on video cards.
  const [hovering, setHovering] = useState(false);
  const [tick, setTick] = useState(0);
  const delay = useRef<number | null>(null);
  const listing = qtubeListing(item.ref);
  const own = shown.extracts?.length ? shown.extracts : null;
  const fetched = useExtracts(listing?.name ?? '', listing?.metadataId ?? '', hovering && !own && Boolean(listing));
  const frames = own ?? fetched.data ?? [];
  useEffect(() => {
    if (!hovering || frames.length < 2) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 650);
    return () => clearInterval(t);
  }, [hovering, frames.length]);
  useEffect(() => () => void (delay.current && clearTimeout(delay.current)), []);
  const frame = hovering && frames.length > 1 ? tick % frames.length : -1;

  // Removed, a clip, or no video after all (its listing said so): no card, and no gap.
  if (unfit) return <></>;
  const showArt = Boolean(shown.poster) || settled;
  return (
    <Link
      ref={ref}
      to={screenTitlePath(item.ref)}
      className="scr-card"
      data-video={listing ? videoAttr(listing.name, listing.metadataId) : undefined}
      onClick={(e) => {
        if (!onOpen) return;
        e.preventDefault();
        onOpen();
      }}
      onMouseEnter={() => {
        if (!canHover()) return;
        delay.current = window.setTimeout(() => {
          setTick(0);
          setHovering(true);
        }, 350);
      }}
      onMouseLeave={() => {
        if (delay.current) clearTimeout(delay.current);
        setHovering(false);
      }}
    >
      <div className="scr-card-art">
        {showArt ? (
          <PosterArt item={shown} size="sm" />
        ) : (
          <div className="scr-art scr-art--sm">
            <span className={clsx('scr-art-wait skeleton', !visible && 'still')} aria-hidden="true" />
          </div>
        )}
        {frame >= 0 && frames.map((src, n) => <img key={n} src={src} alt="" aria-hidden="true" className={clsx('scr-card-frame', frame === n && 'show')} draggable={false} />)}
        {quality && <span className="scr-badge scr-card-quality">{quality}</span>}
        {progress != null && progress > 0 && (
          <div className="scr-card-progress" aria-hidden="true">
            <i style={{ width: `${Math.round(Math.min(1, progress) * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="scr-card-meta">
        <div className="scr-card-title" title={shown.title}>
          {shown.title}
        </div>
        {meta && <div className="scr-card-sub">{meta}</div>}
        <RatingChip summary={rating} compact />
      </div>
    </Link>
  );
});

/** A poster card's place while its list loads. */
export function PosterCardSkeleton(): JSX.Element {
  return (
    <div className="scr-card is-skeleton" aria-hidden="true">
      <div className="scr-card-art">
        <div className="scr-art scr-art--sm">
          <span className="scr-art-wait skeleton" />
        </div>
      </div>
      <div className="scr-card-meta">
        <span className="skeleton scr-skel-line" />
        <span className="skeleton scr-skel-line short" />
      </div>
    </div>
  );
}
