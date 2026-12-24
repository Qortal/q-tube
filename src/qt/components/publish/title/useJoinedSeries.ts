// "Add episodes to an existing series": what the chosen series already has (its episode codes and
// how many), and the empty fields it fills in. The form is taken down for the Review and comes back
// after it, so nothing here is kept in the form: the series is read again for the draft's `addTo`,
// and what it filled in is remembered by series.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { exactGenres, filedFrom } from '../../../lib/genres';
import { loadTitleForEdit } from '../../../lib/subscreen';
import type { PublishDraft } from '../../../lib/subscreen/types/publish';
import type { TitleRef } from '../../../lib/subscreen/types/title';
import type { PlaylistRow } from './CollectionPicker';
import type { TitlePort } from './port';
import type { DraftUpdate } from './useTitleForm';
import { showName } from './util';

type Fields = Partial<Pick<PublishDraft, 'description' | 'subcategory' | 'genres' | 'year' | 'coverImage'>>;
const FIELDS = ['description', 'year', 'coverImage'] as const;
/** What it is, new or as before: the two go together. */
const noGenre = (d: Fields) => !d.genres?.length && d.subcategory == null;

/** A series as last read. */
interface JoinedSeries {
  title: string;
  fields: Fields;
  codes: Set<string>;
  count: number;
}

const refKey = (ref: TitleRef) => `${ref.name.toLowerCase()}/${ref.identifier}`;

/** What each chosen series filled in, by refKey: 'due' from the choice until the series is read. */
const filledIn = new Map<string, Fields | 'due'>();

const isEmpty = (v: Fields[(typeof FIELDS)[number]]) => v == null || (typeof v === 'string' && !v.trim());

/** The draft as a new series again: what the series filled in, and was not changed since, goes. */
function leaveSeries(d: PublishDraft): PublishDraft {
  if (!d.addTo) return d;
  const filled = filledIn.get(refKey(d.addTo.ref));
  const next = { ...d, addTo: undefined };
  if (!filled || filled === 'due') return next;
  const same = (k: (typeof FIELDS)[number]) => filled[k] !== undefined && d[k] === filled[k];
  if (same('description')) next.description = '';
  if (!noGenre(filled) && d.genres === filled.genres && d.subcategory === filled.subcategory) next.genres = next.subcategory = undefined;
  if (same('year')) next.year = undefined;
  if (same('coverImage')) next.coverImage = undefined;
  return next;
}

async function readSeries(port: TitlePort, ref: TitleRef): Promise<JoinedSeries> {
  const source = await loadTitleForEdit(ref);
  const doc = source?.kind === 'playlist' ? port.parse.parsePlaylistDocument(source.raw) : null;
  if (!doc) throw new Error('The series could not be read.');
  const videos = doc.videos || [];
  const exact = exactGenres(filedFrom((source?.raw ?? {}) as Record<string, unknown>));
  return {
    title: doc.title,
    fields: {
      description: doc.description || undefined,
      ...(exact ? { genres: exact } : { subcategory: doc.subcategory }),
      year: doc.year,
      coverImage: doc.image?.startsWith('data:image') ? doc.image : undefined,
    },
    codes: new Set(videos.map((v) => port.series.formatEpisodeCode(v.season, v.episode, v.episodeKind)).filter(Boolean)),
    count: videos.length,
  };
}

export function useJoinedSeries(port: TitlePort, name: string, draft: PublishDraft, update: DraftUpdate) {
  const joining = draft.addTo;
  const key = joining ? refKey(joining.ref) : '';
  const read = useQuery({
    queryKey: ['pt-series', key],
    queryFn: () => readSeries(port, joining!.ref),
    enabled: Boolean(joining),
    staleTime: 0,
  });
  const series = joining ? read.data : undefined;

  // The series was read: its title, and its description, genre, first year and poster where those
  // are still empty. Once per choice; a draft kept from an earlier visit was filled in then.
  useEffect(() => {
    if (!series || !key) return;
    const filled = filledIn.get(key);
    if (!filled) filledIn.set(key, series.fields);
    if (filled !== 'due') return;
    update((d) => {
      if (!d.addTo || refKey(d.addTo.ref) !== key) return d;
      const title = series.title ? showName(port, series.title) : d.title;
      const values = Object.fromEntries(FIELDS.filter((k) => isEmpty(d[k]) && !isEmpty(series.fields[k])).map((k) => [k, series.fields[k]])) as Fields;
      if (noGenre(d)) Object.assign(values, { genres: series.fields.genres, subcategory: series.fields.subcategory });
      filledIn.set(key, values);
      return { ...d, ...values, title, episodes: port.episodes.retitleEpisodeDrafts(d.episodes, title), addTo: { ref: d.addTo.ref, title: series.title || d.addTo.title } };
    });
  }, [series, key, port, update]);

  // A series belongs to one name: switching names (here or in the window around the form) drops the choice.
  const owner = joining?.ref.name;
  useEffect(() => {
    if (owner && name && owner.toLowerCase() !== name.toLowerCase()) update(leaveSeries);
  }, [owner, name, update]);

  /** The title follows the chosen series; its cast & crew and trailer stay as they are, so the form's own are hidden and not published. */
  const choose = useCallback(
    (row: PlaylistRow | null) => {
      if (row) filledIn.set(refKey(row.ref), 'due');
      update((d) => {
        if (!row) return leaveSeries(d);
        const title = showName(port, row.title);
        return { ...leaveSeries(d), addTo: { ref: row.ref, title: row.title }, title, episodes: port.episodes.retitleEpisodeDrafts(d.episodes, title) };
      });
    },
    [port, update],
  );

  return { joining, series, reading: Boolean(joining) && read.isLoading, choose };
}
