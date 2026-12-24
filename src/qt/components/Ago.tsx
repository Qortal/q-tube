import { dateTime, timeAgo } from '../lib/format';

/**
 * A moment as "3 weeks ago", with its exact date and time on hover (the app's one tooltip layer)
 * and in the <time> element, where a video's actions read it (VideoActions). Nothing known: "—".
 */
export function Ago({ at }: { at: string | number | null | undefined }) {
  const t = typeof at === 'number' ? at : at ? Date.parse(at) : Number.NaN;
  // (A date out of the range a Date can hold has no ISO form.)
  if (!Number.isFinite(t) || Math.abs(t) > 8.64e15) return <>{timeAgo(at)}</>;
  return (
    <time dateTime={new Date(t).toISOString()} data-tip={dateTime(t)}>
      {timeAgo(t)}
    </time>
  );
}
