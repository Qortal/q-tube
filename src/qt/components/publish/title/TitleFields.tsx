// The fields a movie and a series share: title, release year (with Subscreen's "is this the
// year?" confirmation), genre and description.
import clsx from 'clsx';
import { CalendarCheck } from 'lucide-react';
import { useId } from 'react';
import type { PublishDraft } from '../../../lib/subscreen/types/publish';
import type { GenreKind } from '../../../lib/genres';
import { MentionBox } from '../../MentionBox';
import { draftFiling } from '../../../lib/titleDraft';
import { GenreField } from '../../GenreField';
import type { TitlePort } from './port';
import type { DraftUpdate } from './useTitleForm';
import { yearFromTypedTitle, type YearUi } from './util';

const TITLE_INPUT_MAX = 120;

export function TitleFields({
  port,
  draft,
  update,
  year,
  setYear,
  disabled,
  joining,
  onKind,
  openGenres,
}: {
  port: TitlePort;
  draft: PublishDraft;
  update: DraftUpdate;
  /** The year state for this draft (currentYear). */
  year: YearUi;
  /** Sets the year state, and the draft's year once it is no guess. */
  setYear: (ui: YearUi) => void;
  disabled?: boolean;
  /** Adding episodes to this series: its title stays. */
  joining?: string;
  /** Video, Movie or TV Series chosen above the genres: that window opens. */
  onKind?: (kind: GenreKind) => void;
  /** The genres are open from the start: the kind was chosen there. */
  openGenres?: boolean;
}) {
  const id = useId();
  const series = draft.kind === 'series';
  const { validYear } = port.years;
  const yearInvalid = Boolean(year.text) && !validYear(year.text);

  const changeTitle = (value: string) => {
    // One line, as on the title page: a pasted line break becomes a space.
    const next = value.replace(/\s*\n\s*/g, ' ');
    const guessed = yearFromTypedTitle(port, year, next);
    update((d) => ({ ...d, title: next, episodes: port.episodes.retitleEpisodeDrafts(d.episodes, next) }));
    if (guessed) setYear(guessed);
  };

  return (
    <div className="pt-fields">
      <div className="pub-field">
        <div className="pub-label-row">
          <label htmlFor={`${id}-title`}>{series ? 'Series title' : 'Title'}</label>
          <span className={clsx('pub-count', draft.title.length > 50 && 'near')} aria-hidden="true">
            {draft.title.length}/{TITLE_INPUT_MAX}
          </span>
        </div>
        <input
          id={`${id}-title`}
          className="input input-lg pt-title"
          value={draft.title}
          maxLength={TITLE_INPUT_MAX}
          autoComplete="off"
          disabled={disabled}
          readOnly={Boolean(joining)}
          placeholder={series ? 'Series title' : 'Movie title'}
          onChange={(e) => changeTitle(e.target.value)}
        />
        {joining ? null : draft.title.trim().length > 50 ? (
          <p className="pub-hint">Search results show the first 50 characters.</p>
        ) : null}
      </div>

      <div className="pt-row pt-year-genre">
        <div className="pub-field pt-year">
          <label htmlFor={`${id}-year`}>{series ? 'First year' : 'Release year'}</label>
          <input
            id={`${id}-year`}
            className={clsx('input', yearInvalid && 'invalid')}
            value={year.text}
            inputMode="numeric"
            maxLength={4}
            placeholder={series ? 'First year' : 'Year'}
            disabled={disabled}
            aria-invalid={yearInvalid}
            onChange={(e) => setYear({ text: e.target.value.replace(/\D/g, '').slice(0, 4), unconfirmed: false, rejected: year.rejected, forYear: undefined })}
          />
        </div>
        <div className="pub-field pt-genre">
          <label htmlFor={`${id}-genre`}>Genres</label>
          <GenreField
            id={`${id}-genre`}
            value={draftFiling(draft)}
            disabled={disabled}
            onKind={joining ? undefined : onKind}
            startOpen={openGenres}
            onChange={(v) => update((d) => ({ ...d, subcategory: undefined, genres: v.genres?.length ? [...v.genres] : undefined }))}
          />
        </div>
      </div>
      {yearInvalid && <p className="pub-error">Enter a four-digit year, such as 1999.</p>}
      {year.unconfirmed && year.text && (
        <div className="pub-note info pt-year-confirm" role="status">
          <CalendarCheck aria-hidden="true" />
          <div>
            <span>{`Year ${year.text} (from the ${year.source === 'title' ? 'title' : 'file name'})`}</span>
            <span className="pt-row">
              <button type="button" className="btn btn-sm btn-primary" disabled={disabled} onClick={() => setYear({ ...year, unconfirmed: false })}>
                Confirm
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={disabled}
                onClick={() => setYear({ text: '', unconfirmed: false, rejected: Number(year.text), forYear: undefined })}
              >
                Not the year
              </button>
            </span>
          </div>
        </div>
      )}

      <div className="pub-field">
        <label htmlFor={`${id}-desc`}>
          Description <span className="pub-optional">optional</span>
        </label>
        <MentionBox
          id={`${id}-desc`}
          rows={4}
          value={draft.description}
          disabled={disabled}
          placeholder={`What is ${series ? 'the series' : 'the movie'} about? Who is in it, and why watch it?`}
          onText={(description) => update((d) => ({ ...d, description }))}
        />
      </div>
    </div>
  );
}
