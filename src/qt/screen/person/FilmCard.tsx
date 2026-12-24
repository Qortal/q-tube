import clsx from 'clsx';
import { Film as FilmIcon, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useVisible } from '../../components/VideoCard';
import { videoAttr } from '../../lib/longPress';
import { useExtracts } from '../../lib/queries';
import { Link } from '../../lib/router';
import { CATEGORY_SERIES, screenTitlePath, type CatalogItem, type RatingSummary } from '../../lib/subscreen';
import { formatQuality } from '../../lib/subscreen/utils/media';
import { PosterArt, PosterCardSkeleton, RatingChip } from '../shared';
import { qtubeListing } from '../shared/cards';
import { filmLength, useFilmPoster } from './films';
import type { Film } from './personLoad';

const canHover = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

const asItem = (f: Film, poster?: string | null): CatalogItem => ({ ref: f.ref, kind: f.category === CATEGORY_SERIES ? 'playlist' : 'video', title: f.title, description: '', category: f.category ?? 0, poster: poster ?? undefined });

/** The poster, or while the listing is on its way to your node: the title on an empty frame. */
export function FilmArt({ film, eager, size = 'sm' }: { film: Film; eager?: boolean; size?: 'sm' | 'md' }): JSX.Element {
  const [box, visible] = useVisible<HTMLDivElement>('300px');
  const poster = useFilmPoster(film, visible || Boolean(eager));
  const item = useMemo(() => asItem(film, poster.data), [film, poster.data]);
  const waiting = film.state === 'read' && !poster.isFetched;
  return (
    <div ref={box} className="prs-art">
      {film.state === 'read' && !waiting ? (
        <PosterArt item={item} size={size} eager={eager} />
      ) : (
        <div className={clsx('scr-art', `scr-art--${size}`, !waiting && 'is-empty')}>
          {waiting ? (
            <span className={clsx('scr-art-wait skeleton', !visible && !eager && 'still')} aria-hidden="true" />
          ) : (
            <span className="scr-art-empty">
              <FilmIcon aria-hidden="true" />
              <span className="scr-art-title">{film.title}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One of a person's titles as a poster card, like the Movies page's: poster, quality, title, year
 * and length, score. `part` is what they did for it ("as Jack"). Drawn from what the person page knows,
 * so it needs no request of its own besides the poster.
 */
export function FilmCard({ film, rating, progress, part }: { film: Film; rating?: RatingSummary; progress?: number | null; part?: string }): JSX.Element {
  const listing = film.state === 'read' ? qtubeListing(film.ref) : null;
  // Preview frames on desktop hover, as on the Movies page.
  const [hovering, setHovering] = useState(false);
  const [tick, setTick] = useState(0);
  const delay = useRef(0);
  const { data: frames = [] } = useExtracts(listing?.name ?? '', listing?.metadataId ?? '', hovering && Boolean(listing));
  useEffect(() => {
    if (!hovering || frames.length < 2) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 650);
    return () => clearInterval(t);
  }, [hovering, frames.length]);
  useEffect(() => () => clearTimeout(delay.current), []);

  if (film.state === 'wait') return <PosterCardSkeleton />;
  const frame = hovering && frames.length > 1 ? tick % frames.length : -1;
  const quality = formatQuality(film.quality);
  const meta = [film.year ? String(film.year) : '', filmLength(film, true)].filter(Boolean).join(' · ');
  return (
    <Link
      to={screenTitlePath(film.ref)}
      className="scr-card"
      data-film={film.key}
      data-video={listing ? videoAttr(listing.name, listing.metadataId) : undefined}
      onMouseEnter={() => {
        if (!canHover()) return;
        delay.current = window.setTimeout(() => {
          setTick(0);
          setHovering(true);
        }, 350);
      }}
      onMouseLeave={() => {
        clearTimeout(delay.current);
        setHovering(false);
      }}
    >
      <div className="scr-card-art">
        <FilmArt film={film} />
        {frame >= 0 && frames.map((src, n) => <img key={n} src={src} alt="" aria-hidden="true" className={clsx('scr-card-frame', frame === n && 'show')} draggable={false} />)}
        {quality && <span className="scr-badge scr-card-quality">{quality}</span>}
        {progress != null && progress > 0 && (
          <div className="scr-card-progress" aria-hidden="true">
            <i style={{ width: `${Math.round(Math.min(1, progress) * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="scr-card-meta">
        <div className="scr-card-title" title={film.title}>
          {film.title}
        </div>
        {meta && <div className="scr-card-sub">{meta}</div>}
        {part && (
          <div className="prs-as" title={part}>
            {part}
          </div>
        )}
        <RatingChip summary={rating} compact />
      </div>
    </Link>
  );
}

export function FilmFeatureSkeleton(): JSX.Element {
  return (
    <div className="prs-feature is-skeleton" aria-hidden="true">
      <div className="prs-feature-art">
        <div className="scr-art">
          <span className="scr-art-wait skeleton" />
        </div>
      </div>
      <div className="prs-feature-text">
        <span className="skeleton scr-skel-line" style={{ width: '60%', height: 20 }} />
        <span className="skeleton scr-skel-line" style={{ width: '35%' }} />
        <span className="skeleton scr-skel-line" style={{ marginTop: 14 }} />
        <span className="skeleton scr-skel-line" />
        <span className="skeleton scr-skel-line short" />
      </div>
    </div>
  );
}

/** The only title (or one of two): its poster beside what there is to say about it, instead of one small card in an empty grid. */
export function FilmFeature({ film, rating, part }: { film: Film; rating?: RatingSummary; part: string }): JSX.Element {
  if (film.state === 'wait') return <FilmFeatureSkeleton />;
  const quality = formatQuality(film.quality);
  const listing = film.state === 'read' ? qtubeListing(film.ref) : null;
  const held = listing ? videoAttr(listing.name, listing.metadataId) : undefined;
  return (
    <article className="prs-feature" data-film={film.key}>
      <Link to={screenTitlePath(film.ref)} className="prs-feature-art" data-video={held} aria-hidden="true" tabIndex={-1}>
        <FilmArt film={film} size="md" />
      </Link>
      <div className="prs-feature-text">
        <h3 className="prs-feature-title">
          <Link to={screenTitlePath(film.ref)} data-video={held}>{film.title}</Link>
        </h3>
        <p className="prs-feature-meta">
          {[film.year ? String(film.year) : '', filmLength(film), quality].filter(Boolean).map((t) => (
            <span key={t}>{t}</span>
          ))}
          {rating?.count ? <RatingChip summary={rating} /> : null}
        </p>
        {part && <p className="prs-feature-part">{part}</p>}
        {film.about && <p className="prs-feature-about">{film.about}</p>}
        {film.state === 'read' && (
          <Link to={screenTitlePath(film.ref, { play: true })} className="btn btn-primary prs-feature-play">
            <Play aria-hidden="true" /> {film.category === CATEGORY_SERIES ? 'Start watching' : 'Play'}
          </Link>
        )}
      </div>
    </article>
  );
}
