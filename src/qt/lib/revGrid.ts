// The grid of all Revs, a row for each person, as Torq orders it. Pure (no page, no node), so it can
// be tested on its own (scripts/test-rev-stories.mjs).
import type { Story, StoryRev } from './revStories.ts';

const lower = (s: string) => s.toLowerCase();

/**
 * The rows of the grid: your own Revs first, then the others in the stories' order. Someone whose
 * Revs are in several stories (more than one story holds, or older ones) has them in one row, in the
 * order they play (`sort`).
 */
export function gridRows<T extends StoryRev>(
  stories: readonly Story<T>[],
  own: ReadonlySet<string>,
  sort: (revs: T[]) => T[]
): Story<T>[] {
  const rows = new Map<string, Story<T>>();
  for (const s of stories) {
    const key = lower(s.name);
    const row = rows.get(key);
    rows.set(
      key,
      row
        ? { ...row, revs: sort([...row.revs, ...s.revs]) }
        : { key, name: s.name, revs: s.revs }
    );
  }
  const all = [...rows.values()];
  const mine = (s: Story<T>) => own.has(s.key);
  return [...all.filter(mine), ...all.filter((s) => !mine(s))];
}

/**
 * The order of the people on the Revs page: those with a Rev you have not watched first, of those the
 * ones you subscribe to, and otherwise by their newest Rev.
 */
export function orderPeople<T extends StoryRev & { created: number }>(
  stories: readonly Story<T>[],
  seen: (identifier: string) => boolean,
  subscribed: ReadonlySet<string>
): Story<T>[] {
  return stories
    .map((s) => ({
      s,
      fresh: s.revs.some((r) => !seen(r.identifier)),
      yours: subscribed.has(lower(s.name)),
      newest: Math.max(...s.revs.map((r) => r.created)),
    }))
    .sort(
      (a, b) =>
        Number(b.fresh) - Number(a.fresh) ||
        Number(b.yours) - Number(a.yours) ||
        b.newest - a.newest
    )
    .map((x) => x.s);
}

const EMOJI =
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f){1,12}$/u;

/** A reply that is only an emoji or two: a reaction, as Torq takes it. */
export function isReaction(text: string): boolean {
  const clean = text.trim();
  return !/^[\d#*]+$/.test(clean) && EMOJI.test(clean);
}

/** What someone gave a person's Revs. */
export interface RevReaction {
  name: string;
  liked: boolean;
  emojis: string[];
  at: number;
}

/** Who liked or reacted, one line for each person, the newest first. */
export function reactionsOf(
  likers: readonly { name: string; at: number }[],
  replies: readonly {
    name: string;
    text: string;
    createdAt: number;
    state?: string;
  }[]
): RevReaction[] {
  const people = new Map<string, RevReaction>();
  const of = (name: string, at: number) => {
    const key = lower(name);
    const p = people.get(key) ?? { name, liked: false, emojis: [], at: 0 };
    p.at = Math.max(p.at, at);
    people.set(key, p);
    return p;
  };
  for (const l of likers) of(l.name, l.at).liked = true;
  for (const r of replies) {
    if (r.state || !isReaction(r.text)) continue;
    const { emojis } = of(r.name, r.createdAt);
    const emoji = r.text.trim();
    if (!emojis.includes(emoji)) emojis.push(emoji);
  }
  return [...people.values()].sort((a, b) => b.at - a.at);
}
