// A series' episodes by season: season chips (when there are several), then 16:9 cards with the
// episode code, title, length and how far you got. A tap plays the episode on the stage above.
import { videoAttr } from '../../lib/longPress';
import clsx from 'clsx';
import { Play } from 'lucide-react';
import { memo, useMemo, type JSX } from 'react';
import { Thumb, useVisible } from '../../components/VideoCard';
import { duration as clock } from '../../lib/format';
import { scrollMotion } from '../../lib/motion';
import { useHold, useKeep } from '../../lib/gone';
import { useCard } from '../../lib/queries';
import { Link } from '../../lib/router';
import { CATEGORY_SERIES, screenTitlePath, type CatalogItem, type VideoRef } from '../../lib/subscreen';
import { episodeCode, episodeName, listingOfEpisode } from './titleData';
import '../../styles/screen-title.css';

type Season = number | 'other';

function heading(item: CatalogItem, season: Season): string {
  if (item.category !== CATEGORY_SERIES) return 'In this collection';
  if (season !== 'other') return `Season ${season}`;
  const kinds = new Set((item.episodes ?? []).map((e) => e.episodeKind));
  return kinds.size === 1 && kinds.has('part') ? 'Parts' : kinds.size === 1 && kinds.has('chapter') ? 'Chapters' : 'Episodes';
}

const anchor = (season: Season) => `scr-season-${String(season)}`;

/** Memoised: your history changes every few seconds while a video plays, and a series has up to hundreds of these. */
const EpisodeCard = memo(function EpisodeCard({ item, index, ep, selected, playing, progress, onSelect }: { item: CatalogItem; index: number; ep: VideoRef; selected: boolean; playing: boolean; progress: number | null; onSelect(index: number): void }) {
  const [box, visible] = useVisible<HTMLAnchorElement>('300px');
  const listing = listingOfEpisode(ep);
  // No search brought the series' episodes: each asks whether its publisher deleted it, and its
  // picture waits for the answer (a moment at most).
  const held = useHold(listing?.name ?? '', listing?.metadataId ?? '', visible && Boolean(listing) && !selected);
  const { data: card } = useCard(listing?.name ?? '', listing?.metadataId ?? '', visible && Boolean(listing), true);
  const code = episodeCode(ep, index, item.category);
  const title = episodeName(ep, card?.title) || code;
  const seconds = ep.duration || card?.duration || null;
  return (
    <Link
      ref={box}
      to={screenTitlePath(item.ref, { episode: index })}
      className={clsx('scr-ep', selected && 'is-selected')}
      data-video={listing ? videoAttr(listing.name, listing.metadataId) : undefined}
      aria-current={selected ? 'true' : undefined}
      data-episode-index={index}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onSelect(index);
      }}
    >
      <div className="scr-ep-thumb">
        {listing ? (
          <Thumb name={listing.name} metadataId={listing.metadataId} visible={visible && !held} durationSec={seconds} extracts={card?.extracts ?? 0} progress={progress ?? undefined} />
        ) : (
          <div className="vthumb scr-ep-blank">
            <Play aria-hidden="true" />
          </div>
        )}
        {selected && <span className="scr-badge scr-ep-now">{playing ? 'Playing' : 'Selected'}</span>}
      </div>
      <div className="scr-ep-meta">
        <span className="scr-ep-code">{code}</span>
        <span className="scr-ep-title clamp-2" title={title}>
          {title !== code ? title : ''}
        </span>
        {seconds ? <span className="scr-ep-len faint">{clock(seconds)}</span> : null}
      </div>
    </Link>
  );
});

export function EpisodeGrid({ item, selected, playing, progress, onSelect }: { item: CatalogItem; selected: number; playing: boolean; progress: (ep: VideoRef) => number | null; onSelect(index: number): void }): JSX.Element | null {
  const keep = useKeep();
  const groups = useMemo(() => {
    const seasons = new Map<Season, Array<{ index: number; ep: VideoRef }>>();
    (item.episodes ?? []).forEach((ep, index) => {
      // An episode its publisher deleted is left out (unless it is the one selected).
      const listing = listingOfEpisode(ep);
      if (index !== selected && listing && !keep(listing.name, listing.metadataId)) return;
      const key: Season = ep.season ?? 'other';
      const list = seasons.get(key) ?? [];
      list.push({ index, ep });
      seasons.set(key, list);
    });
    return [...seasons.entries()].sort((a, b) => (a[0] === 'other' ? 1 : b[0] === 'other' ? -1 : Number(a[0]) - Number(b[0])));
  }, [item.episodes, keep, selected]);
  if (!item.episodes?.length) return null;
  const selectedSeason: Season = item.episodes[selected]?.season ?? 'other';
  return (
    <section className="scr-section scr-episodes" aria-label={item.category === CATEGORY_SERIES ? 'Episodes' : 'In this collection'}>
      {groups.length > 1 && (
        <nav className="chips scr-season-chips" aria-label="Seasons">
          {groups.map(([season]) => (
            <button
              key={String(season)}
              type="button"
              className="chip"
              aria-pressed={season === selectedSeason}
              onClick={() => document.getElementById(anchor(season))?.scrollIntoView({ behavior: scrollMotion(), block: 'start' })}
            >
              {heading(item, season)}
            </button>
          ))}
        </nav>
      )}
      {groups.map(([season, entries]) => (
        <div key={String(season)} id={anchor(season)} className="scr-season">
          <h2 className="scr-section-title">
            {heading(item, season)}
            <span className="faint scr-count">{entries.length}</span>
          </h2>
          <div className="scr-ep-grid">
            {entries.map(({ index, ep }) => (
              <EpisodeCard key={`${ep.name}/${ep.identifier}/${index}`} item={item} index={index} ep={ep} selected={index === selected} playing={playing && index === selected} progress={progress(ep)} onSelect={onSelect} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
