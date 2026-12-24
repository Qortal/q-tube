import { Search, Tv } from 'lucide-react';
import { genreName, genreNames, isNew } from '../lib/genres';
import { navigate } from '../lib/router';
import { Button, EmptyState } from './ui';

/** Nothing to show in these categories. One that is new has none from before: its name finds them. */
export function NoVideosIn({
  cats,
  subs,
  alone,
}: {
  cats: readonly number[];
  subs?: boolean;
  /** The page has no categories to pick from. */
  alone?: boolean;
}) {
  const from = subs ? ' from your subscriptions' : '';
  if (cats.length > 1)
    return (
      <EmptyState icon={<Tv />} title={`No videos${from} are all of these`}>
        {genreNames(cats)}.{!alone && ' Take one off to see more.'}
      </EmptyState>
    );
  const name = cats.length ? genreName(cats[0]) : '';
  if (!name || !isNew(cats[0]))
    return (
      <EmptyState
        icon={<Tv />}
        title={name ? `Nothing in ${name}${from}` : 'No videos found'}
      >
        {name && !alone && 'Try another category.'}
      </EmptyState>
    );
  return (
    <EmptyState
      icon={<Tv />}
      title={`Nothing in ${name}${from} yet`}
      action={
        <Button
          icon={<Search />}
          onClick={() =>
            navigate(
              `/search?${new URLSearchParams({ q: name.toLowerCase() })}`
            )
          }
        >
          Search for {name}
        </Button>
      }
    >
      This category is new. Older videos about it are in others.
    </EmptyState>
  );
}
