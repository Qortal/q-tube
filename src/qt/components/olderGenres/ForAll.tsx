// The same genres for every title the list shows, in one step that can be undone. Titles something is
// picked for keep that.
import { useState } from 'react';
import { num } from '../../lib/format';
import { genreName, type GenreKind } from '../../lib/genres';
import { keptOf, setPicks, type Kept } from '../../lib/olderGenres/kept';
import { jobOf, picksForAll } from '../../lib/olderGenres/picks';
import type { OlderTitle } from '../../lib/olderGenres/titles';
import { Button } from '../ui';
import { GenreChoice } from './GenreChoice';

type Picks = Record<string, readonly number[] | null>;

export function ForAll({
  name,
  kind,
  titles,
  kept,
  likely,
  hint,
  busy,
}: {
  name: string;
  kind: GenreKind;
  /** All that the list shows, further down too. */
  titles: readonly OlderTitle[];
  kept: Kept;
  likely: readonly number[];
  /** Until something is chosen. */
  hint?: string;
  /** What is picked is being published: that cannot be undone. */
  busy: boolean;
}) {
  const [genres, setGenres] = useState<number[]>([]);
  const [did, setDid] = useState<{
    text: string;
    before: Picks;
    after: Picks;
  } | null>(null);
  const free = titles.filter((t) => !jobOf(t, kept));
  const count = (n: number) => `${num(n)} title${n === 1 ? '' : 's'}`;
  const after = picksForAll(free, kept, genres);
  // Not those that have just these already.
  const more = free.filter((t) => after[t.id]);

  const pick = () => {
    const before = Object.fromEntries(
      free.map((t) => [t.id, kept.picks[t.id] ?? null])
    );
    void setPicks(name, after);
    setDid({
      text: `${genres.map(genreName).join(', ')} picked for ${count(more.length)}.`,
      before,
      after,
    });
    setGenres([]);
  };
  // What was changed by hand since stays.
  const undo = () => {
    if (!did) return;
    const { picks } = keptOf(name);
    void setPicks(
      name,
      Object.fromEntries(
        Object.entries(did.before).filter(
          ([id]) => (picks[id] ?? null)?.join() === did.after[id]?.join()
        )
      )
    );
    setDid(null);
  };

  if (did)
    return (
      <div className="og-all" role="status">
        <span>{did.text}</span>
        <Button size="sm" disabled={busy} onClick={undo}>
          Undo
        </Button>
      </div>
    );
  if (!free.length)
    return (
      <div className="og-all">
        <span>Something is picked for all {num(titles.length)} shown.</span>
      </div>
    );
  return (
    <div className="og-all">
      <span>
        {free.length === titles.length
          ? `For all ${num(free.length)} shown:`
          : `For the ${num(free.length)} without a pick:`}
      </span>
      <GenreChoice
        kind={kind}
        likely={likely}
        value={genres}
        onChange={setGenres}
        what={count(free.length)}
      />
      {genres.length ? (
        <Button
          size="sm"
          variant="primary"
          disabled={!more.length}
          onClick={pick}
        >
          {more.length
            ? `Pick for ${count(more.length)}`
            : 'All have it already'}
        </Button>
      ) : (
        hint && <small>{hint}</small>
      )}
    </div>
  );
}
