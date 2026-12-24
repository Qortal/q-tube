// The order the Revs play in, as Torq plays them: person by person, each person's Revs from the
// oldest to the newest, then on to the next person. Someone's Revs together are a story. Pure (no
// page, no node), so it can be tested on its own.

/** What of a Rev its order needs. */
export interface StoryRev {
  name: string;
  identifier: string;
}

/** One person's Revs, in the order they play. */
export interface Story<T extends StoryRev> {
  key: string;
  name: string;
  revs: T[];
}

/** Revs that came in together: the week's, or a page of older ones. */
export interface StoryBatch<T extends StoryRev> {
  key: string;
  revs: readonly T[];
}

/** Where the viewer is: a story and a Rev in it. */
export interface StoryPlace {
  story: number;
  rev: number;
}

/** The most Revs one story has (Torq's number); more of the same person's come in a later one. */
export const STORY_MAX = 10;

const lower = (s: string) => s.toLowerCase();

/**
 * The stories with the Revs of `batches` that are not in them yet. A story keeps its place once it
 * is there, and so does everything already in it: a new Rev joins its person's story of the same
 * batch (`sort` puts it in its place), or starts a story at the end. The same list when there is
 * nothing new.
 */
export function growStories<T extends StoryRev>(
  stories: readonly Story<T>[],
  batches: readonly StoryBatch<T>[],
  sort: (revs: T[]) => T[],
  max = STORY_MAX
): readonly Story<T>[] {
  const have = new Set(stories.flatMap((s) => s.revs.map((r) => r.identifier)));
  let out: Story<T>[] | null = null;
  const touched = new Set<number>();
  for (const batch of batches) {
    for (const r of batch.revs) {
      if (have.has(r.identifier)) continue;
      have.add(r.identifier);
      out ??= stories.map((s) => ({ ...s, revs: s.revs }));
      const of = `${batch.key}|${lower(r.name)}|`;
      let at = -1;
      let count = 0;
      for (let i = 0; i < out.length; i++) {
        if (!out[i].key.startsWith(of)) continue;
        count += 1;
        if (out[i].revs.length < max) {
          at = i;
          break;
        }
      }
      if (at < 0) {
        at = out.length;
        out.push({ key: `${of}${count}`, name: r.name, revs: [] });
      }
      out[at] = { ...out[at], revs: [...out[at].revs, r] };
      touched.add(at);
    }
  }
  if (!out) return stories;
  for (const i of touched) out[i] = { ...out[i], revs: sort(out[i].revs) };
  return out;
}

/**
 * The stories as they show: only the Revs that `show` lets through, and no empty ones. The Rev on
 * screen stays until it is left.
 */
export function shownStories<T extends StoryRev>(
  stories: readonly Story<T>[],
  show: (r: T) => boolean,
  current: string | null
): Story<T>[] {
  const out: Story<T>[] = [];
  for (const s of stories) {
    const revs = s.revs.filter((r) => r.identifier === current || show(r));
    if (revs.length)
      out.push(revs.length === s.revs.length ? s : { ...s, revs });
  }
  return out;
}

/** Where a Rev is in the stories (null: not in them). */
export function placeOf<T extends StoryRev>(
  stories: readonly Story<T>[],
  identifier: string | null
): StoryPlace | null {
  if (identifier === null) return null;
  for (let story = 0; story < stories.length; story++) {
    const rev = stories[story].revs.findIndex(
      (r) => r.identifier === identifier
    );
    if (rev >= 0) return { story, rev };
  }
  return null;
}

/** Where a story starts: at the first Rev not watched yet, or its first one when all were. */
export function firstUnseen<T extends StoryRev>(
  revs: readonly T[],
  seen: (identifier: string) => boolean
): number {
  const i = revs.findIndex((r) => !seen(r.identifier));
  return i < 0 ? 0 : i;
}

/** The next person, from their first Rev not watched yet (null: nobody after). */
export function nextPerson<T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace,
  seen: (identifier: string) => boolean
): StoryPlace | null {
  const next = stories[at.story + 1];
  if (!next) return null;
  return { story: at.story + 1, rev: firstUnseen(next.revs, seen) };
}

/** The person before, from their first Rev (null: nobody before). */
export const previousPerson = (at: StoryPlace): StoryPlace | null =>
  at.story > 0 ? { story: at.story - 1, rev: 0 } : null;

/** What plays after a Rev: the person's next one, then the next person (null: the end). */
export function nextRev<T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace,
  seen: (identifier: string) => boolean
): StoryPlace | null {
  if (at.rev + 1 < (stories[at.story]?.revs.length ?? 0))
    return { story: at.story, rev: at.rev + 1 };
  return nextPerson(stories, at, seen);
}

/** The person's Rev before, then the person before (null: the first Rev of all). */
export const previousRev = (at: StoryPlace): StoryPlace | null =>
  at.rev > 0 ? { story: at.story, rev: at.rev - 1 } : previousPerson(at);

/** The Revs that up to `reach` quick taps or swipes either way bring on screen, the nearest first. */
export function withinReach<T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace,
  seen: (identifier: string) => boolean,
  reach: number
): T[] {
  const out: (T | undefined)[] = [];
  const own = stories[at.story]?.revs ?? [];
  for (let step = 1; step <= reach; step++) {
    const after = stories[at.story + step]?.revs;
    out.push(
      own[at.rev + step],
      after?.[firstUnseen(after, seen)],
      stories[at.story - step]?.revs[0],
      own[at.rev - step]
    );
  }
  return out.filter((r): r is T => r !== undefined);
}

/**
 * The Revs in the order they are made ready: the one on screen, then by turns the person's next
 * one and the next person's, `people` people on (a swipe skips the rest of somebody's Revs), then
 * all others in the order they play. People with none that `can` be had are passed over.
 */
export function readyOrder<T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace | null,
  seen: (identifier: string) => boolean,
  can: (r: T) => boolean,
  people: number
): T[] {
  const { story, rev } = at ?? { story: 0, rev: 0 };
  const mine = stories[story]?.revs.slice(rev) ?? [];
  const own = mine.slice(1).filter(can);
  const first = mine.slice(0, 1);
  let found = 0;
  for (let i = story + 1; i < stories.length && found < people; i++) {
    const revs = stories[i].revs.filter(can);
    if (!revs.length) continue;
    first.push(...own.slice(found, found + 1), revs[firstUnseen(revs, seen)]);
    found += 1;
  }
  const have = new Set(first);
  const all = [...mine, ...stories.slice(story + 1).flatMap((s) => s.revs)];
  return [...first, ...all.filter((r) => !have.has(r))];
}

/** How many people after the one on screen have a Rev that `can` be had. */
export const peopleAfter = <T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace | null,
  can: (r: T) => boolean
): number =>
  stories.slice((at?.story ?? -1) + 1).filter((s) => s.revs.some(can)).length;

/** What a Rev is to the one on screen, for how it is drawn and loaded. */
export type SlideRole =
  /** On screen. */
  | 'on'
  /** The same person's next or previous one: takes its place at once. */
  | 'after'
  | 'before'
  /** The next or previous person: turns in from the side. */
  | 'right'
  | 'left'
  /** Plays after the next one: made ready behind. */
  | 'ahead';

export interface Slide<T extends StoryRev> {
  rev: T;
  role: SlideRole;
  place: StoryPlace;
  /** Its video is there, loaded ahead with its first picture. */
  video: boolean;
}

/**
 * The Revs around the one on screen that are drawn, with the most important first: the one on
 * screen, what plays next, the next person, the one before, and the one after next. The first
 * `videos` of them have their video loaded (a phone holds only so many at once); the others show
 * their poster.
 */
export function slidesAround<T extends StoryRev>(
  stories: readonly Story<T>[],
  at: StoryPlace,
  seen: (identifier: string) => boolean,
  videos: number
): Slide<T>[] {
  const out: Slide<T>[] = [];
  const add = (place: StoryPlace | null, role: SlideRole) => {
    const rev = place && stories[place.story]?.revs[place.rev];
    if (!place || !rev) return;
    if (out.some((s) => s.rev.identifier === rev.identifier)) return;
    out.push({ rev, role, place, video: out.length < videos });
  };
  add(at, 'on');
  const next = nextRev(stories, at, seen);
  if (next?.story === at.story) add(next, 'after');
  add(nextPerson(stories, at, seen), 'right');
  if (at.rev > 0) add({ story: at.story, rev: at.rev - 1 }, 'before');
  // The person before turns in on a swipe back: there with the others, however many come first.
  add(previousPerson(at), 'left');
  if (next) add(nextRev(stories, next, seen), 'ahead');
  return out;
}

/**
 * A Rev's video: on its way (`busy`), or enough of it there to start at once (`there`; also when
 * none will come, so nothing waits for it).
 */
export type SlideLoad = 'busy' | 'there';

/**
 * The videos load one after the other, in the order of slidesAround: from a slow or distant node
 * a browser loads only a few at once, and the one on screen must never wait for the ones around
 * it. What is there already stays.
 */
export function inTurn<T extends StoryRev>(
  slides: readonly Slide<T>[],
  load: (identifier: string) => SlideLoad | undefined
): Slide<T>[] {
  let wait = false;
  return slides.map((s) => {
    if (!s.video || load(s.rev.identifier) === 'there') return s;
    if (wait) return { ...s, video: false };
    wait = true;
    return s;
  });
}
