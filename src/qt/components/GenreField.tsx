// The genres of a movie or series, or the categories of a video, in a form: the chosen ones as chips,
// and a list to pick from (a popover on computers, a sheet from the bottom on phones, or in place).
import clsx from 'clsx';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  filedAs,
  filedAsKind,
  genreName,
  GENRES_MAX,
  genreTags,
  kindOf,
  MOVIES,
  oldChoice,
  pickedGenres,
  SERIES,
  type Filed,
  type GenreKind,
} from '../lib/genres';
import { CategoryIcon } from './CategoryIcon';
import { GenrePicker } from './GenrePicker';
import { GenrePopup } from './GenrePopup';
import { KindChoice } from './KindChoice';
import '../styles/names.css';

export function GenreField({
  id,
  value,
  onChange,
  kinds,
  onKind,
  startOpen,
  required,
  invalid,
  describedBy,
  disabled,
  inPlace,
}: {
  id?: string;
  value: Filed;
  onChange: (next: Filed) => void;
  /** It may be a movie or a series as well as a video: the list lets you say which. */
  kinds?: boolean;
  /** Another kind has a form of its own: it opens in place of this one. */
  onKind?: (kind: GenreKind) => void;
  /** The list is open from the start: the kind was chosen in it, in the form before this one. */
  startOpen?: boolean;
  required?: boolean;
  /** Not filled in right; `describedBy` is the message about it. */
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  /** The list opens in the form itself, under the field. */
  inPlace?: boolean;
}) {
  const own = useId();
  const [open, setOpen] = useState<'popup' | 'place' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const kind = kindOf(value.category);
  const picks = pickedGenres(value);
  // Published before with one genre for two ideas, or one that is no genre now.
  const old = picks.length ? [] : genreTags(value);
  const choice = oldChoice(value);
  const words = kind === 'video' ? 'categories' : 'genres';
  const title = kind === 'video' ? 'Categories' : 'Genres';
  const set = (genres: number[]) => onChange(filedAs(kind, genres));
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  };
  const empty = !picks.length && !old.length;
  useEffect(() => {
    if (!startOpen) return;
    // Once the form around it stands and has taken the focus.
    const timer = setTimeout(() => {
      trigger.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
      setOpen('popup');
    }, 60);
    return () => clearTimeout(timer);
  }, [startOpen]);

  const picker = (focus: boolean) => (
    <>
      {(kinds || onKind) && (
        <KindChoice
          value={kind}
          onChange={(k) =>
            onKind ? onKind(k) : onChange(filedAsKind(value, k))
          }
        />
      )}
      <GenrePicker
        key={kind}
        kind={kind}
        value={picks}
        onChange={set}
        ranked
        focus={focus}
      />
    </>
  );

  return (
    <>
      <div
        className={clsx(
          'genre-field',
          invalid && 'invalid',
          disabled && 'disabled'
        )}
      >
        {kinds && kind !== 'video' && (
          <span className="genre-kind">
            <CategoryIcon id={kind === 'movie' ? MOVIES : SERIES} />{' '}
            {kind === 'movie' ? 'Movie' : 'TV Series'}
          </span>
        )}
        {picks.map((g, i) => (
          <span key={g} className="genre-pick">
            {i > 0 && !disabled ? (
              <button
                type="button"
                className="genre-first"
                data-tip="Make it the main one"
                onClick={() => set([g, ...picks.filter((x) => x !== g)])}
              >
                <CategoryIcon id={g} /> {genreName(g)}
              </button>
            ) : (
              <span className="genre-first">
                <CategoryIcon id={g} /> {genreName(g)}
              </span>
            )}
            <button
              type="button"
              className="genre-off"
              aria-label={`Take ${genreName(g)} off`}
              disabled={disabled}
              onClick={() => set(picks.filter((x) => x !== g))}
            >
              <X aria-hidden="true" />
            </button>
          </span>
        ))}
        {old.map((g) => (
          <span key={g.id} className="genre-pick old">
            <span className="genre-first">{g.name}</span>
          </span>
        ))}
        <button
          ref={trigger}
          id={id}
          type="button"
          className={clsx('genre-add', empty && 'genre-choose')}
          aria-haspopup={inPlace ? undefined : 'dialog'}
          aria-expanded={Boolean(open)}
          aria-required={required}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          data-pub-invalid={invalid ? 'true' : undefined}
          disabled={disabled}
          onClick={() =>
            open ? close() : setOpen(inPlace ? 'place' : 'popup')
          }
        >
          {empty ? (
            <>
              <span className="grow truncate">Choose {words}</span>
              <ChevronDown aria-hidden="true" />
            </>
          ) : picks.length < GENRES_MAX ? (
            <>
              <Plus aria-hidden="true" /> {old.length ? 'Choose' : 'Add'}
            </>
          ) : (
            'Change'
          )}
        </button>
      </div>
      {choice && !disabled && (
        <div
          className="genre-choice"
          role="group"
          aria-labelledby={`${own}-old`}
        >
          <span id={`${own}-old`}>
            “{choice.name}” is two {words} now. Which fits best?
          </span>
          {choice.now.map((g) => (
            <button
              key={g}
              type="button"
              className="chip"
              onClick={() => set([g])}
            >
              <CategoryIcon id={g} /> {genreName(g)}
            </button>
          ))}
        </div>
      )}
      {open === 'place' && <div className="genre-place">{picker(true)}</div>}
      {open === 'popup' && (
        <GenrePopup anchor={trigger} title={title} onClose={close}>
          {picker}
        </GenrePopup>
      )}
    </>
  );
}
