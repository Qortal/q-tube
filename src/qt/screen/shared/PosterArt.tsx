import clsx from 'clsx';
import { Film } from 'lucide-react';
import { useMemo, useState, type JSX } from 'react';
import { useVisible } from '../../components/VideoCard';
import { usePoster } from '../../lib/queries';
import type { CatalogItem } from '../../lib/subscreen';
import { posterOf, qtubeListing } from './cards';
import '../../styles/screen.css';

type Fit = 'cover' | 'contain';

// How each image fits the 2:3 frame, found from its own load (no extra request). Kept so a card
// that mounts again draws at once without a flash.
const fitCache = new Map<string, Fit>();
const FIT_CACHE_MAX = 600;
const fitKey = (src: string) => (src.length < 4000 ? src : `${src.slice(0, 48)}:${src.length}:${src.slice(-24)}`);

function rememberFit(src: string, fit: Fit) {
  const key = fitKey(src);
  fitCache.delete(key);
  fitCache.set(key, fit);
  if (fitCache.size > FIT_CACHE_MAX) {
    const oldest = fitCache.keys().next().value;
    if (oldest !== undefined) fitCache.delete(oldest);
  }
}

/**
 * A title's poster in a 2:3 frame. A portrait image fills it; a landscape one is drawn whole
 * (`contain`) over a blurred copy of itself. Without a poster of its own, a Q-Tube listing shows the
 * listing's image (read once it comes near the screen); otherwise the title on a plain frame.
 * `size` sets the fallback's scale (xs/sm cards, md title page); the frame fills its parent's width.
 */
export function PosterArt({ item, size, eager }: { item: CatalogItem; size: 'xs' | 'sm' | 'md'; eager?: boolean }): JSX.Element {
  const own = useMemo(() => posterOf(item), [item]);
  const listing = own ? null : qtubeListing(item.ref);
  const [box, visible] = useVisible<HTMLDivElement>('300px');
  const { data: listingPoster, isFetched } = usePoster(listing?.name ?? '', listing?.metadataId ?? '', Boolean(listing) && (visible || Boolean(eager)));
  const src = own || listingPoster || undefined;

  // The fit comes from the image's own load (React attaches onLoad before the image can finish);
  // an image measured before (cache) draws at once.
  const [loaded, setLoaded] = useState<{ src: string; fit: Fit } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const known = src ? fitCache.get(fitKey(src)) : undefined;
  const fit: Fit = loaded && loaded.src === src ? loaded.fit : (known ?? 'cover');
  const ready = Boolean(src) && (loaded?.src === src || Boolean(known));

  const settle = (el: HTMLImageElement, source: string) => {
    const next: Fit = el.naturalWidth > el.naturalHeight ? 'contain' : 'cover';
    rememberFit(source, next);
    setLoaded({ src: source, fit: next });
  };

  const showImage = Boolean(src) && failedSrc !== src;
  const letterbox = showImage && ready && fit === 'contain';
  const waiting = !showImage && Boolean(listing) && !isFetched;

  return (
    <div ref={box} className={clsx('scr-art', `scr-art--${size}`, !showImage && !waiting && 'is-empty')} data-poster-fit={showImage ? fit : 'empty'}>
      {letterbox && <img src={src} alt="" aria-hidden="true" className="scr-art-blur" decoding="async" draggable={false} />}
      {showImage ? (
        <img
          src={src}
          alt={item.title}
          className={clsx('scr-art-img', fit === 'contain' && 'contain', !ready && 'loading')}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={(e) => src && settle(e.currentTarget, src)}
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : waiting ? (
        <span className={clsx('scr-art-wait skeleton', !visible && !eager && 'still')} aria-hidden="true" />
      ) : (
        <span className="scr-art-empty">
          <Film aria-hidden="true" />
          <span className="scr-art-title">{item.title}</span>
        </span>
      )}
    </div>
  );
}
