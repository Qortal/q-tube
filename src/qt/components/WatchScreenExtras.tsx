// Movies and TV Series on the Watch page (shared with Subscreen): a movie shows its rating (read
// only) and a link to its Movie page, and its Subscreen tips join the Super Likes; an episode
// links to its series. Every title ref uses the name as the node returns it (video.rowName).
import { useQuery } from '@tanstack/react-query';
import { Clapperboard, Loader2, Star, Tv } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isGo } from '../lib/core';
import { Link, navigate } from '../lib/router';
import { useRatingSummary, useTitleTips } from '../lib/screenQueries';
import { isScreenCategory, peekGroupedSeries, screenTitlePath, seriesForEpisode, titleKey, videoTitleRef, type CatalogItem, type TitleRef } from '../lib/subscreen';
import { formatAverage, RATING_GOLD } from '../lib/subscreen/utils/ratingFormat';
import type { VideoDetail } from '../lib/types';
import type { SupportItem } from './QSocial';
import '../styles/upnext.css';

type ScreenVideo = Pick<VideoDetail, 'rowName' | 'category'>;

/** The video as a title (B.2): its listing under the row's own name. */
const refOf = (video: ScreenVideo, metadataId: string): TitleRef => videoTitleRef(video.rowName, metadataId);

/** Subscreen tips on a movie, as Super Like list items (an episode's tips belong to its series). */
function useMovieTips(video: ScreenVideo, metadataId: string, on: boolean): { items: SupportItem[]; loading: boolean } {
  const ref = useMemo(() => (on ? refOf(video, metadataId) : null), [video, on, metadataId]);
  const publishers = useMemo(() => (on ? [video.rowName] : []), [video, on]);
  const tips = useTitleTips(ref, publishers);
  const items = useMemo(
    () => (tips.data ?? []).filter((t) => !t.pending).map((t): SupportItem => ({ kind: 'tip', name: t.from, amount: t.amount, comment: t.message ?? '', created: t.created ?? 0, signature: t.signature })),
    [tips.data],
  );
  return useMemo(() => ({ items, loading: tips.isLoading }), [items, tips.isLoading]);
}

/** Normalised episode identity: the listing id without `_metadata`, the name in lower case. */
const episodeId = (name: string, identifier: string) => `${name.toLowerCase()}/${identifier.replace(/_metadata$/, '')}`;

/** Where "Series page" goes: the series at this episode, or the video's own title page. */
function seriesTarget(series: CatalogItem | null, video: ScreenVideo, metadataId: string): string {
  if (!series) return screenTitlePath(refOf(video, metadataId));
  const self = episodeId(video.rowName, metadataId);
  const n = (series.episodes ?? []).findIndex((e) => episodeId(e.name, e.identifier) === self);
  return screenTitlePath(series.ref, n >= 0 ? { episode: n } : {});
}

const seriesKey = (ref: TitleRef) => ['scr', 'seriesOf', titleKey(ref)] as const;

/**
 * Next to the channel: a movie's rating and Movie page link, or an episode's Series page link.
 * `onTips` gets a movie's Subscreen tips for the Super Likes list (undefined for an episode).
 */
export function WatchScreenExtras({ video, metadataId, onTips }: { video: ScreenVideo; metadataId: string; onTips?: (tips: { items: SupportItem[]; loading: boolean } | undefined) => void }) {
  const movie = video.category === 1;
  const tips = useMovieTips(video, metadataId, movie);
  useEffect(() => {
    onTips?.(movie ? tips : undefined);
  }, [onTips, movie, tips]);
  useEffect(() => () => onTips?.(undefined), [onTips]);
  if (!isScreenCategory(video.category)) return null;
  return movie ? <MovieExtras video={video} metadataId={metadataId} /> : <EpisodeExtras video={video} metadataId={metadataId} />;
}

function MovieExtras({ video, metadataId }: { video: ScreenVideo; metadataId: string }) {
  const ref = useMemo(() => refOf(video, metadataId), [video, metadataId]);
  const rating = useRatingSummary(ref);
  const path = screenTitlePath(ref);
  const r = rating.data;
  return (
    <div className="ws-extras">
      <Link to={path} className="ws-rating" data-tip="Ratings from Q-Tube and Subscreen" aria-label={r && r.count ? `Rated ${formatAverage(r.average)} out of 10 by ${r.count}` : 'Not rated yet'}>
        <Star fill={r && r.count ? RATING_GOLD : 'none'} style={{ color: RATING_GOLD }} />
        {rating.isLoading ? (
          <span className="faint">Rating…</span>
        ) : r && r.count ? (
          <>
            <b>{formatAverage(r.average)}</b>
            <span className="faint">/10 · {r.count === 1 ? '1 rating' : `${r.count} ratings`}</span>
          </>
        ) : (
          <span className="faint">Not rated yet</span>
        )}
      </Link>
      <Link to={path} className="btn btn-sm ws-link">
        <Clapperboard /> Movie page
      </Link>
    </div>
  );
}

function EpisodeExtras({ video, metadataId }: { video: ScreenVideo; metadataId: string }) {
  const ref = useMemo(() => refOf(video, metadataId), [video, metadataId]);
  const go = isGo();
  // Desktop looks the series up when the browser is idle. GO (slow phones) only peeks at the series
  // list already in memory (no network) and searches on a tap.
  const [idle, setIdle] = useState(false);
  const [scanWanted, setScanWanted] = useState(false);
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => setIdle(true), { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(() => setIdle(true), 1500);
    return () => clearTimeout(t);
  }, []);
  const scan = !go || scanWanted;
  const series = useQuery({
    queryKey: [...seriesKey(ref), scan ? 'scan' : 'peek'],
    queryFn: () => seriesForEpisode(ref, { scan }).catch(() => null),
    enabled: tapped || (idle && (!go || peekGroupedSeries().length > 0)),
    staleTime: 10 * 60_000,
  });
  // A scan's answer is final; a peek only when it found the series.
  const resolved = series.isFetched && !series.isFetching && (scan || Boolean(series.data));
  const target = resolved ? seriesTarget(series.data ?? null, video, metadataId) : screenTitlePath(ref);
  // A tap before the answer waits for it, then goes (once).
  const went = useRef(false);
  useEffect(() => {
    if (tapped && resolved && !went.current) {
      went.current = true;
      navigate(target);
    }
  }, [tapped, resolved, target]);
  return (
    <div className="ws-extras">
      <Link
        to={target}
        className="btn btn-sm ws-link"
        aria-busy={tapped || undefined}
        onClick={(e) => {
          if (resolved) return;
          e.preventDefault();
          setScanWanted(true);
          setTapped(true);
        }}
      >
        {tapped ? <Loader2 className="spin" /> : <Tv />} {tapped ? 'Finding the series…' : 'Series page'}
      </Link>
    </div>
  );
}

export default WatchScreenExtras;
