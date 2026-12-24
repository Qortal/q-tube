// What is picked for a channel's older titles, and what that means for publishing. Nothing here picks
// a genre by itself: a title starts with the one it has if that is one idea, and with none otherwise.
import { cleanGenres, GENRES_MAX } from '../genres';
import { PER_REQUEST } from '../publishVideo';
import { partKey, type Kept, type Sent } from './kept';
import type { OlderTitle } from './titles';

/** A title to publish, with the genres it gets. */
export interface Job {
  title: OlderTitle;
  genres: readonly number[];
}

const same = (a: readonly number[], b: readonly number[]) =>
  a.join() === b.join();

const some = (t: OlderTitle, kept: Kept, state: Sent['state']): boolean =>
  t.parts.some((p) => kept.sent[partKey(p)]?.state === state);
/** A Stop in GO took a part of it back: it does not open until it is sent again. */
export const wasTaken = (t: OlderTitle, kept: Kept) => some(t, kept, 'taken');
/** Hub was asked about it and may still send it: the page was closed, or no answer came. */
export const isAsked = (t: OlderTitle, kept: Kept) => some(t, kept, 'asked');

/** What its row shows as picked. Picks from when it was a movie are none for a series. */
export function picksOf(t: OlderTitle, kept: Kept): readonly number[] {
  const own = kept.picks[t.id];
  return own && cleanGenres(own, t.kind).length === own.length ? own : t.has;
}

/** For setPicks: null when it is back to what the title starts with. */
export const asPick = (
  t: OlderTitle,
  genres: readonly number[]
): readonly number[] | null => (same(genres, t.has) ? null : genres);

/** What has to be published for a title: null when nothing is picked, or only what it has. */
export function jobOf(t: OlderTitle, kept: Kept): Job | null {
  const genres = picksOf(t, kept);
  const change = !same(genres, t.has) || wasTaken(t, kept);
  return genres.length && change ? { title: t, genres } : null;
}

/** All that can be published now, what a Stop took back first. What Hub may still send waits. */
export function jobsOf(titles: readonly OlderTitle[], kept: Kept): Job[] {
  const jobs = titles.flatMap((t) =>
    isAsked(t, kept) ? [] : (jobOf(t, kept) ?? [])
  );
  const taken = jobs.filter((job) => wasTaken(job.title, kept));
  return taken.length
    ? [...taken, ...jobs.filter((job) => !taken.includes(job))]
    : jobs;
}

/** For setPicks: the same genres for each of these, after the one a title has. */
export const picksForAll = (
  titles: readonly OlderTitle[],
  kept: Kept,
  genres: readonly number[]
): Record<string, readonly number[] | null> =>
  Object.fromEntries(
    titles.map((t) => [
      t.id,
      asPick(
        t,
        [...new Set([...picksOf(t, kept), ...genres])].slice(0, GENRES_MAX)
      ),
    ])
  );

// ---------------------------------------------------------------- how much that is

/** Each part of a title is published, and paid for, on its own. */
export const resourcesOf = (jobs: readonly Job[]): number =>
  jobs.reduce((n, { title }) => n + title.parts.length, 0);

/** The first jobs that this many resources are enough for. */
function firstOf(jobs: readonly Job[], resources: number): Job[] {
  const end = jobs.findIndex((job) => (resources -= resourcesOf([job])) < 0);
  return end < 0 ? [...jobs] : jobs.slice(0, end);
}

/** The jobs that this many resources pay for, each whole or not at all: one too dear holds up no other. */
export const payable = (jobs: readonly Job[], resources: number): Job[] =>
  jobs.filter((job) => {
    const left = resources - resourcesOf([job]);
    if (left >= 0) resources = left;
    return left >= 0;
  });

const withParts = (job: Job, from: number, to?: number): Job => ({
  ...job,
  title: { ...job.title, parts: job.title.parts.slice(from, to) },
});

/** Takes the next jobs from `queue`, as many as fit into `room` whole. One over a whole request goes in pieces. */
export function takeNext(queue: Job[], room = PER_REQUEST): Job[] {
  const [first] = queue;
  if (first?.title.parts.length > PER_REQUEST && room === PER_REQUEST) {
    queue[0] = withParts(first, PER_REQUEST);
    return [withParts(first, 0, PER_REQUEST)];
  }
  const out = firstOf(queue, room);
  queue.splice(0, out.length);
  return out;
}

/** How many requests they take, so how often Hub asks. */
export function requestsOf(jobs: readonly Job[]): number {
  const queue = [...jobs];
  let count = 0;
  for (; queue.length; count++) takeNext(queue);
  return count;
}
