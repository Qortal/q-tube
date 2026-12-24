// Genres as chips to switch on and off in place: the likely ones, the others picked, and a button for
// the list of all of them.
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { genreName, GENRES_MAX, type GenreKind } from '../../lib/genres';
import { CategoryIcon } from '../CategoryIcon';
import { GenrePicker } from '../GenrePicker';
import { GenrePopup } from '../GenrePopup';

export function GenreChoice({
  kind,
  likely,
  value,
  onChange,
  what,
  disabled,
}: {
  kind: GenreKind;
  /** Always there, picked or not, and first. */
  likely: readonly number[];
  value: readonly number[];
  onChange: (next: number[]) => void;
  /** What they are for. */
  what: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const words = kind === 'video' ? 'categories' : 'genres';
  const shown = [...likely, ...value.filter((g) => !likely.includes(g))];
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) more.current?.focus({ preventScroll: true });
  };
  return (
    <div className="og-picks" role="group" aria-label={`New ${words}: ${what}`}>
      {shown.map((g) => {
        const on = value.includes(g);
        return (
          <button
            key={g}
            type="button"
            className="chip"
            aria-pressed={on}
            disabled={disabled || (!on && value.length >= GENRES_MAX)}
            onClick={() =>
              onChange(on ? value.filter((x) => x !== g) : [...value, g])
            }
          >
            <CategoryIcon id={g} /> {genreName(g)}
          </button>
        );
      })}
      <button
        ref={more}
        type="button"
        className="chip og-more"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Plus aria-hidden="true" /> {shown.length ? 'More' : `Choose ${words}`}
      </button>
      {open && !disabled && (
        <GenrePopup
          anchor={more}
          title={kind === 'video' ? 'Categories' : 'Genres'}
          onClose={close}
        >
          {(focus) => (
            <GenrePicker
              kind={kind}
              value={value}
              onChange={onChange}
              ranked
              focus={focus}
            >
              <p className="genre-for truncate">
                For <b>{what}</b>
              </p>
            </GenrePicker>
          )}
        </GenrePopup>
      )}
    </div>
  );
}
