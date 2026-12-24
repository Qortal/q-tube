// "Add to a collection" (a movie) and "Add episodes to an existing series" (a series): one of the
// publishing name's own playlists of that kind, the one whose name starts the title first.
import { useQuery } from '@tanstack/react-query';
import { Library, ListPlus } from 'lucide-react';
import { useId } from 'react';
import { loadPublisherCollections, loadPublisherSeries } from '../../../lib/subscreen';
import type { TitleRef } from '../../../lib/subscreen/types/title';
import type { TitlePort } from './port';
import { matchesCollection, showName } from './util';

export type PlaylistRow = { ref: TitleRef; title: string };

/** The publisher's collections or series, newest first; shared by the picker and the forms. */
function usePublisherPlaylists(kind: 'collection' | 'series', owner: string | null) {
  return useQuery({
    queryKey: ['pt-publisher-playlists', kind, owner?.toLowerCase() ?? ''],
    queryFn: () => (kind === 'collection' ? loadPublisherCollections(owner!) : loadPublisherSeries(owner!)),
    enabled: Boolean(owner),
    staleTime: 2 * 60_000,
  });
}

export function CollectionPicker({
  port,
  kind,
  owner,
  title,
  value,
  onChange,
  disabled,
}: {
  port: TitlePort;
  kind: 'collection' | 'series';
  owner: string | null;
  /** The title being published: playlists it starts with come first. */
  title: string;
  value?: PlaylistRow;
  onChange: (row: PlaylistRow | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const list = usePublisherPlaylists(kind, owner);
  const nameOf = (row: PlaylistRow) => (kind === 'series' ? showName(port, row.title) : row.title);
  const rows = [...(list.data ?? [])].sort((a, b) => Number(matchesCollection(nameOf(b), title)) - Number(matchesCollection(nameOf(a), title)));
  // Chosen in a kept draft, and gone or not listed since: still shown, so it can be taken off.
  const missing = value && !rows.some((r) => r.ref.identifier === value.ref.identifier) ? value : undefined;
  // Nothing to offer: the field stays hidden, as in Subscreen.
  if (!rows.length && !value) return null;

  const series = kind === 'series';
  return (
    <div className="pub-field pt-collection">
      <label htmlFor={`${id}-pick`}>
        {series ? <ListPlus aria-hidden="true" /> : <Library aria-hidden="true" />}
        {series ? 'Add episodes to an existing series' : 'Add to a collection'} <span className="pub-optional">optional</span>
      </label>
      <select
        id={`${id}-pick`}
        className="select"
        disabled={disabled}
        value={value?.ref.identifier ?? ''}
        onChange={(e) => onChange(rows.find((r) => r.ref.identifier === e.target.value) ?? null)}
      >
        <option value="">{series ? 'A new series' : 'No collection'}</option>
        {missing && <option value={missing.ref.identifier}>{missing.title}</option>}
        {rows.map((r) => (
          <option key={r.ref.identifier} value={r.ref.identifier}>
            {matchesCollection(nameOf(r), title) ? `${r.title} · matches the title` : r.title}
          </option>
        ))}
      </select>
    </div>
  );
}
