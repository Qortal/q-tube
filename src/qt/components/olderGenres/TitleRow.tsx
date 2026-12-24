// One older title on the page that gives them new genres (pages/OlderGenres.tsx): what it is, the
// genre it had, and what to pick from.
import clsx from 'clsx';
import { AlertTriangle, Clock, Lightbulb } from 'lucide-react';
import { memo, useMemo } from 'react';
import { HOST } from '../../lib/core';
import { genreName } from '../../lib/genres';
import { genreSaid } from '../../lib/olderGenres/hint';
import type { OlderTitle } from '../../lib/olderGenres/titles';
import { useCard, usePlaylistSummary } from '../../lib/queries';
import { Link, watchPath } from '../../lib/router';
import {
  playlistTitleRef,
  screenTitlePath,
  videoTitleRef,
} from '../../lib/subscreen';
import { PlaylistPicture } from '../playlist/PlaylistPicture';
import { Thumb, useVisible } from '../VideoCard';
import { GenreChoice } from './GenreChoice';

/** A series is published again through its playlists, or episode by episode without one. */
function partsNote({ playlist, parts, kind }: OlderTitle): string {
  if (kind !== 'series' || (playlist && parts.length === 1)) return '';
  const each = parts.length > 1 ? ', a fee for each' : '';
  return playlist
    ? `${parts.length} playlists${each}`
    : `${parts.length} episode${each ? 's' : ''} without a playlist${each}`;
}

export const TitleRow = memo(function TitleRow({
  name,
  title: t,
  picks,
  taken,
  asked,
  problem,
  disabled,
  onPick,
}: {
  name: string;
  title: OlderTitle;
  picks: readonly number[];
  /** A Stop in GO deleted what was sent of it. */
  taken: boolean;
  /** Hub may still send it, from before the page was closed. */
  asked: boolean;
  /** Why it was not published. */
  problem?: string;
  disabled: boolean;
  onPick: (t: OlderTitle, genres: readonly number[]) => void;
}) {
  const [ref, visible] = useVisible<HTMLAnchorElement>('300px');
  const { playlist } = t;
  const [part] = t.parts;
  const card = useCard(name, part.identifier, visible && !playlist);
  const list = usePlaylistSummary(
    playlist ? { name, ...playlist } : null,
    visible
  );
  // QDN lists a title cut short.
  const full = t.kind === 'series' ? list.data?.title : card.data?.title;
  const title = full || t.title;
  const said = useMemo(() => genreSaid(t.halves, t.title, t.text), [t]);
  const about = [
    t.old
      ? `Until now: ${t.old}`
      : `No ${t.kind === 'video' ? 'category' : 'genre'} so far`,
    t.kind === 'movie' && card.data?.year,
    partsNote(t),
    picks.length > 1 && `Main one: ${genreName(picks[0])}`,
  ].filter(Boolean);
  const to =
    t.kind === 'video'
      ? watchPath(name, part.identifier)
      : screenTitlePath(
          playlist
            ? playlistTitleRef(name, playlist.identifier)
            : videoTitleRef(name, part.identifier)
        );
  const note = problem
    ? `Not published: ${problem}`
    : taken &&
      `The Stop in ${HOST} deleted what was sent of it, so it does not open until you publish it again.`;
  return (
    <li
      className={clsx(
        'og-row',
        picks !== t.has && picks.length > 0 && 'picked'
      )}
    >
      <Link
        ref={ref}
        to={to}
        className="og-pic"
        tabIndex={-1}
        aria-hidden="true"
      >
        {playlist ? (
          <PlaylistPicture image={list.data?.image} waiting={!list.isFetched} />
        ) : (
          <Thumb
            name={name}
            metadataId={part.identifier}
            durationSec={t.kind === 'series' ? null : card.data?.duration}
            visible={visible}
            hoverable={false}
            progress={0}
          />
        )}
      </Link>
      <div className="og-about">
        <Link to={to} className="og-title clamp-2">
          {title}
        </Link>
        <p className="og-was">{about.join(' · ')}</p>
        {said && (
          <p className="og-hint">
            <Lightbulb aria-hidden="true" />
            <span>
              Its {said.where} says “{said.words}”
            </span>
          </p>
        )}
        {asked && (
          <p className="og-hint og-asked">
            <Clock aria-hidden="true" />
            <span>{HOST} was asked about it and may still send it</span>
          </p>
        )}
        {note && (
          <p className="og-hint og-problem">
            <AlertTriangle aria-hidden="true" />
            <span>{note}</span>
          </p>
        )}
      </div>
      <GenreChoice
        kind={t.kind}
        likely={t.halves.length ? t.halves : t.has}
        value={picks}
        onChange={(next) => onPick(t, next)}
        what={title}
        disabled={disabled}
      />
    </li>
  );
});
