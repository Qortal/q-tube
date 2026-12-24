// A channel's titles from before genres stood alone, for the page that lists them (pages/OlderGenres.tsx)
// and the line on your channel page that says how many there are (components/olderGenres/OlderLeft.tsx).
// Both read them from here, so what the line counts is what the page lists.
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { loadKept, stillOpen, useKept } from './kept';
import { setLastLeft } from './left';
import { needsPick, readListings, readShows } from './titles';

/** `on`: whether to read them now; what was read before is given in any case. */
export function useOlderTitles(name: string, on = true, staleTime = 60_000) {
  const client = useQueryClient();
  const readAgain = (list: string) =>
    void client.invalidateQueries({ queryKey: [list, name] });
  const listings = useQuery({
    queryKey: ['older-genres', name],
    queryFn: () => readListings(name, () => readAgain('older-genres')),
    enabled: on,
    staleTime,
  });
  const episodes = listings.data?.episodes;
  const shows = useQuery({
    queryKey: ['older-genres-shows', name, listings.dataUpdatedAt],
    queryFn: () =>
      readShows(name, episodes ?? [], () => readAgain('older-genres-shows')),
    enabled: on && Boolean(episodes),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const kept = useKept(name);
  useEffect(() => void loadKept(name), [name]);

  const titles = useMemo(
    () =>
      kept && {
        movie: stillOpen('movie', listings.data?.movie ?? [], kept),
        series: stillOpen(
          'series',
          shows.data?.shows ?? [],
          kept,
          Boolean(shows.data?.unread)
        ),
        video: stillOpen('video', listings.data?.video ?? [], kept),
      },
    [listings.data, shows.data, kept]
  );
  /** How many of them something has to be picked for; undefined until that is known. */
  const left =
    titles && listings.data && (shows.data || shows.isError)
      ? Object.values(titles).flat().filter(needsPick).length
      : undefined;
  useEffect(() => {
    if (left !== undefined) setLastLeft(name, left);
  }, [name, left]);
  /** How many more there may be: the node has no title and genre of these now. */
  const unknown = (listings.data?.unknown ?? 0) + (shows.data?.unknown ?? 0);
  return { listings, shows, kept, titles, left, unknown };
}
