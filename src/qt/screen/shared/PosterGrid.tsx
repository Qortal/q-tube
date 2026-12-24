import type { JSX } from 'react';
import type { CatalogItem, RatingSummary } from '../../lib/subscreen';
import { Sentinel } from '../../pages/Feed';
import { cardKey, progressFor, ratingFor, useProgressMap } from './cards';
import { PosterCard, PosterCardSkeleton } from './PosterCard';
import '../../styles/screen.css';

/**
 * A grid of poster cards: two columns on phones, as many 168 px columns as fit above 600 px.
 * `onEnd` is called when the end comes near (endless lists) until `done`; `loading` adds
 * skeleton cards (a full screen of them while the list is empty). The watch on the end stays in
 * place between pages (only switched off), so the page's height does not change with each one.
 */
export function PosterGrid({ items, ratings, onEnd, loading, done }: { items: CatalogItem[]; ratings?: Map<string, RatingSummary>; onEnd?: () => void; loading?: boolean; done?: boolean }): JSX.Element {
  const progress = useProgressMap();
  return (
    <>
      <div className="scr-grid">
        {items.map((item) => (
          <PosterCard key={cardKey(item)} item={item} rating={ratingFor(ratings, item.ref)} progress={progressFor(progress, item.ref)} />
        ))}
        {loading && Array.from({ length: items.length ? 6 : 12 }, (_, i) => <PosterCardSkeleton key={`s${i}`} />)}
      </div>
      {onEnd && <Sentinel active={!loading && !done} onVisible={onEnd} />}
    </>
  );
}
