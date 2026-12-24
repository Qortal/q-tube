import clsx from 'clsx';
import { Star } from 'lucide-react';
import type { JSX } from 'react';
import type { RatingSummary } from '../../lib/subscreen';
import { formatAverage } from '../../lib/subscreen/utils/ratingFormat';
import '../../styles/screen.css';

/**
 * The community score in gold: "★ 7.4 · 12 votes" (and "You 8" when you rated it), or "★ 7.4" when
 * `compact`. Not rated: "Not rated yet" (nothing when compact). No summary yet: an empty chip of the
 * same height, so cards do not jump when the index arrives.
 */
export function RatingChip({ summary, compact }: { summary: RatingSummary | undefined; compact?: boolean }): JSX.Element {
  if (!summary) return <span className={clsx('scr-rating', 'is-empty', compact && 'compact')} aria-hidden="true" />;
  if (!summary.count)
    return (
      <span className={clsx('scr-rating', 'is-none', compact && 'compact')} aria-hidden={compact ? 'true' : undefined}>
        {compact ? null : 'Not rated yet'}
      </span>
    );
  const average = formatAverage(summary.average);
  const votes = `${summary.count} ${summary.count === 1 ? 'vote' : 'votes'}`;
  const mine = summary.userScore || 0;
  return (
    <span className={clsx('scr-rating', compact && 'compact')} role="img" aria-label={`Rated ${average} out of 10 from ${votes}${mine ? `, you rated ${mine}` : ''}`}>
      <Star className="scr-rating-star" aria-hidden="true" />
      <b className="scr-rating-score">{average}</b>
      {!compact && <span className="scr-rating-count">· {votes}</span>}
      {!compact && mine ? <span className="scr-rating-you">You {mine}</span> : null}
    </span>
  );
}
