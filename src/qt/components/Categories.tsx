// The categories above a list of videos: a row of the most used ones, and a list of all of them, where
// several can be picked together (the videos that are both Science and a documentary).
import { LayoutGrid } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  genreName,
  genreNames,
  MOVIES,
  SERIES,
  TOP_CATEGORIES,
  writeIds,
} from '../lib/genres';
import { useFeed } from '../lib/queries';
import { navigate, useRoute } from '../lib/router';
import { useShowChosen } from '../lib/useShowChosen';
import { CategoryIcon } from './CategoryIcon';
import { GenrePicker } from './GenrePicker';
import { Button, Modal, Spinner } from './ui';
import '../styles/genres.css';

export function Categories({ cats }: { cats: readonly number[] }) {
  const { path, query } = useRoute();
  const [listOpen, setListOpen] = useState(false);
  // Another category starts fresh: Movies and TV Series keep their filters in the address, and a
  // movie genre means nothing in TV Series. A search stays (its words are in the address too).
  const open = (next: readonly number[]) => {
    const ids = writeIds(next);
    if (ids === writeIds(cats)) return;
    const q = path === '/search' ? query.get('q') : null;
    const params = new URLSearchParams({
      ...(q ? { q } : {}),
      ...(ids ? { cat: ids } : {}),
    });
    navigate(params.size ? `${path}?${params}` : path, { replace: true });
  };
  const box = useRef<HTMLDivElement>(null);
  useShowChosen(box, cats.join());
  // One keeps its place. Several stand together, first in the row, and so does one that is only in the whole list.
  const first =
    cats.length > 1 ? cats : cats.filter((id) => !TOP_CATEGORIES.includes(id));
  const row = [...first, ...TOP_CATEGORIES.filter((id) => !first.includes(id))];
  return (
    <>
      <div
        ref={box}
        className="chips cat-chips"
        role="toolbar"
        aria-label="Categories"
      >
        <button
          type="button"
          className="chip cat-all"
          aria-label="All categories"
          data-tip="All categories"
          aria-haspopup="dialog"
          onClick={() => setListOpen(true)}
        >
          <LayoutGrid aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={cats.length === 0}
          onClick={() => open([])}
        >
          All
        </button>
        {row.map((id) => {
          const on = cats.includes(id);
          return (
            <button
              key={id}
              type="button"
              className="chip"
              aria-pressed={on}
              onClick={() =>
                open(
                  on && cats.length > 1 ? cats.filter((x) => x !== id) : [id]
                )
              }
            >
              <CategoryIcon id={id} /> {genreName(id)}
            </button>
          );
        })}
      </div>
      {listOpen && (
        <AllCategories
          cats={cats}
          pages={path === '/' || path === '/search'}
          onOpen={(next) => {
            setListOpen(false);
            open(next);
          }}
          onClose={() => setListOpen(false)}
        />
      )}
    </>
  );
}

/** `pages`: Movies and TV Series open their own pages from here; elsewhere they are categories like the others. */
function AllCategories({
  cats,
  pages,
  onOpen,
  onClose,
}: {
  cats: readonly number[];
  pages: boolean;
  onOpen: (cats: readonly number[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<readonly number[]>(() =>
    cats.filter((id) => id !== MOVIES && id !== SERIES)
  );
  // Not every two go together: asked for as Home does, so the list is there at once when it opens.
  const several = picked.length > 1;
  const first = useFeed({ categories: picked, limit: 60 }, several);
  const none =
    several && first.isSuccess && !first.items.length && !first.hasNextPage;
  return (
    <Modal
      open
      wide
      pickOnly
      onClose={onClose}
      title="Categories"
      footer={
        <>
          {picked.length > 0 && (
            <Button variant="ghost" onClick={() => setPicked([])}>
              Clear
            </Button>
          )}
          <Button
            variant="primary"
            className="cat-show"
            disabled={none}
            onClick={() => onOpen(picked)}
          >
            {several && first.isPending && <Spinner />}
            <span className="truncate">
              {none
                ? 'No videos are all of these'
                : picked.length
                  ? `Show ${genreNames(picked)}`
                  : 'Show all videos'}
            </span>
          </Button>
        </>
      }
    >
      <GenrePicker kind="video" value={picked} onChange={setPicked} focus>
        <div className="cat-pages">
          {[MOVIES, SERIES].map((id) => (
            <button
              key={id}
              type="button"
              className="chip"
              onClick={() => onOpen([id])}
            >
              <CategoryIcon id={id} /> {genreName(id)}
            </button>
          ))}
          {pages && (
            <span className="faint">have their own pages, with genres.</span>
          )}
        </div>
      </GenrePicker>
    </Modal>
  );
}
