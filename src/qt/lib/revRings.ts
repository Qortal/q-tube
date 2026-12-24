// Who has a ring around their picture: everyone who posted a video Rev, this week or before it.
// Nothing here needs the page, so it is tested on its own (scripts/test-rev-rings.mjs).

/** 'new': there is a Rev of theirs not watched here yet; 'seen': all of them were. */
export type RevRing = 'new' | 'seen';

interface Posted {
  name: string;
  identifier: string;
}

/** The Revs known of everyone. */
export interface KnownRevs<T extends Posted> {
  /** Those of the last week. */
  revs: readonly T[];
  /** Those from before it (some of the week's oldest may be among them too). */
  past: readonly T[];
  /** identifier -> when it was watched here. */
  seen: Readonly<Record<string, number>>;
}

/** How long it is remembered that a Rev was watched, and of how many. */
const SEEN_FOR = 180 * 86_400_000;
const SEEN_MOST = 2000;

/**
 * The watched Revs with this one added. Old ones are forgotten, but never one that still counts for
 * someone's ring (`known`): it would turn back to unwatched.
 */
export function withSeen(
  seen: Readonly<Record<string, number>>,
  identifier: string,
  known: readonly Posted[],
  now: number
): Record<string, number> {
  const rings = new Set(known.map((r) => r.identifier));
  return Object.fromEntries(
    Object.entries({ ...seen, [identifier]: now })
      .filter(
        ([id, at]) =>
          typeof at === 'number' && (at >= now - SEEN_FOR || rings.has(id))
      )
      .sort((a, b) => b[1] - a[1])
      .filter(([id], i) => i < SEEN_MOST || rings.has(id))
  );
}

/**
 * Everyone's ring, by their name in small letters. Only the Revs that a press on the ring plays
 * count: this week's, or for someone without any the ones from before it; `plays` picks them out of
 * one person's.
 */
export function ringsOf<T extends Posted>(
  { revs, past, seen }: KnownRevs<T>,
  plays: (theirs: T[]) => T[]
): Map<string, RevRing> {
  const rings = new Map<string, RevRing>();
  for (const list of [revs, past]) {
    const people = new Map<string, T[]>();
    for (const r of list) {
      const who = r.name.toLowerCase();
      if (rings.has(who)) continue;
      const theirs = people.get(who);
      if (theirs) theirs.push(r);
      else people.set(who, [r]);
    }
    for (const [who, theirs] of people)
      rings.set(
        who,
        plays(theirs).some((r) => !seen[r.identifier]) ? 'new' : 'seen'
      );
  }
  return rings;
}
