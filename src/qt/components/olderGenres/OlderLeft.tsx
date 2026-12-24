// On your own channel page: how many of its older titles still have no genres of their own, and the way
// to the page that gives them some (pages/OlderGenres.tsx).
import { ChevronRight, Tags } from 'lucide-react';
import { useEffect, useState } from 'react';
import { num } from '../../lib/format';
import { picturesLoaded } from '../../lib/likeIndex';
import { lastLeft } from '../../lib/olderGenres/left';
import { useOlderTitles } from '../../lib/olderGenres/useOlderTitles';
import { channelPath, Link, useIsShown } from '../../lib/router';
import { usePullRefresh } from '../../lib/touchGestures';

/** Counted again after this long. */
const TTL = 5 * 60_000;

export function OlderLeft({ name }: { name: string }) {
  // The pictures come first, and so does a video this page waits under.
  const shown = useIsShown();
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    let on = true;
    void picturesLoaded().then(() => on && setQuiet(true));
    return () => {
      on = false;
    };
  }, []);
  const { left = lastLeft(name), listings } = useOlderTitles(
    name,
    shown && quiet,
    TTL
  );
  // The number comes in by itself: the pull does not wait for it.
  usePullRefresh(async () => void listings.refetch());
  if (!left) return null;
  return (
    <Link to={channelPath(name, 'genres')} className="og-left">
      <Tags />
      <span>
        {left === 1
          ? '1 older title needs new genres'
          : `${num(left)} older titles need new genres`}
      </span>
      <ChevronRight />
    </Link>
  );
}
