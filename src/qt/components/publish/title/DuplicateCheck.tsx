// "You may have published this already" (Subscreen mayBePublishedCopy + loadPublishedMatches):
// looked up while the form is filled in, so a second copy of a title is noticed before its fee.
// The copies are shown here (poster, runtime, publisher), not linked: a link would change the page
// under the publish window, which stays open over it.
import { useQuery } from '@tanstack/react-query';
import { Copy, Film } from 'lucide-react';
import type { CatalogItem } from '../../../lib/subscreen/types/title';
import { useDebounced } from '../../ui';
import type { TitlePort } from './port';
import { plural } from './util';

const SHOWN = 3;

function when(created?: number) {
  if (!created) return '';
  try {
    return new Date(created).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function DuplicateCheck({
  port,
  kind,
  title,
  year,
  duration,
  name,
  enabled = true,
}: {
  port: TitlePort;
  kind: 'movie' | 'series';
  title: string;
  year?: number;
  /** The movie file's runtime in seconds, when read. */
  duration?: number;
  /** The publishing name: its own copies are said so. */
  name: string;
  enabled?: boolean;
}) {
  const typed = useDebounced(title.trim(), 800);
  const found = useQuery({
    queryKey: ['pt-published-matches', kind, typed.toLowerCase()],
    queryFn: async () => (await import('../../../lib/subscreen/utils/qdn')).loadPublishedMatches(kind, typed),
    enabled: enabled && typed.length >= 2,
    staleTime: 60_000,
    retry: false,
  });
  if (!enabled || !found.data?.length || typed !== title.trim()) return null;

  const draft = { title: typed, year: year ?? port.years.titleYear({ title: typed }), duration };
  const matches =
    kind === 'movie'
      ? found.data.filter((item) => port.copies.mayBePublishedCopy(draft, item))
      : found.data.filter((item) => {
          const [mine, theirs] = [draft.year, port.years.titleYear(item)];
          return !(mine && theirs && mine !== theirs);
        });
  if (!matches.length) return null;

  const mine = (item: CatalogItem) => (item.publishers?.length ? item.publishers : [item.ref.name]).some((p) => p.toLowerCase() === name.trim().toLowerCase());
  const own = matches.filter(mine);
  const shown = own.length ? own : matches;
  const facts = (item: CatalogItem) =>
    [
      port.years.titleYear(item),
      item.episodes?.length ? plural(item.episodes.length, 'episode') : port.media.formatDuration(item.duration),
      port.media.formatQuality(item.quality),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="pub-note info pt-dup" role="status">
      <Copy aria-hidden="true" />
      <div>
        <strong>{own.length ? 'You may have published this already' : 'This may already be on QDN'}</strong>
        <ul className="pt-dup-list">
          {shown.slice(0, SHOWN).map((item) => {
            const date = when(item.created);
            const known = facts(item);
            return (
              <li key={`${item.ref.name}/${item.ref.identifier}`}>
                <span className="pt-dup-poster" aria-hidden="true">
                  {item.poster ? <img src={item.poster} alt="" loading="lazy" /> : <Film />}
                </span>
                <span className="pt-dup-text">
                  <b>{item.title}</b>
                  {known && <span>{known}</span>}
                  <span>{`by ${item.ref.name}${date ? ` · ${date}` : ''}`}</span>
                </span>
              </li>
            );
          })}
        </ul>
        {`${shown.length > SHOWN ? `And ${shown.length - SHOWN} more. ` : ''}Publishing again adds another copy.`}
      </div>
    </div>
  );
}
