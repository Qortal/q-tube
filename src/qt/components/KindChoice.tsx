// What a title is: a video, a movie or a TV series. Three equal tiles in the middle, above the
// genres (GenreField.tsx, GenresDialog.tsx), with the icons and colours of the Publish button's menu.
import { Film, Tv, Video } from 'lucide-react';
import type { GenreKind } from '../lib/genres';
import '../styles/genres.css';

const KINDS: { id: GenreKind; label: string; icon: typeof Video }[] = [
  { id: 'video', label: 'Video', icon: Video },
  { id: 'movie', label: 'Movie', icon: Film },
  { id: 'series', label: 'TV Series', icon: Tv },
];

export function KindChoice({
  value,
  onChange,
}: {
  value: GenreKind;
  onChange: (next: GenreKind) => void;
}) {
  return (
    <div className="kind-choice" role="group" aria-label="What it is">
      {KINDS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className="kind-tile"
          data-kind={id}
          aria-pressed={value === id}
          onClick={() => value !== id && onChange(id)}
        >
          <span className="kind-icon" aria-hidden="true">
            <Icon />
          </span>
          {label}
        </button>
      ))}
    </div>
  );
}
