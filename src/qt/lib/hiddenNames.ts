// Channels hidden with "Hide this channel" (Settings > Hidden channels, kept on this device): what
// is left out and what stays. A hidden channel's videos, titles, Revs, playlists, comments, replies
// and Super Likes show nowhere, whatever the capitals of its name. Your own names never count as
// hidden, so what you publish always shows (the list is the device's, and another account signed
// in here may have hidden a name that is now yours). Pure (no page, no node), so it can be tested
// on its own: lib/hidden.ts gives the hooks.

const lower = (s: string) => s.toLowerCase();

/** The hidden list without your own names. The same array when none of them is in it. */
export function hiddenWithout(
  hidden: readonly string[],
  own: readonly string[]
): readonly string[] {
  if (!hidden.length || !own.length) return hidden;
  const mine = new Set(own.map(lower));
  return hidden.some((h) => mine.has(lower(h)))
    ? hidden.filter((h) => !mine.has(lower(h)))
    : hidden;
}

/** The hidden names, lower case, your own left out: what `isHiddenName` looks in. */
export function hiddenKeys(
  hidden: readonly string[],
  own: readonly string[] = []
): ReadonlySet<string> {
  return new Set(hiddenWithout(hidden, own).map(lower));
}

/** The channel is hidden (a missing name never is). */
export const isHiddenName = (
  keys: ReadonlySet<string>,
  name: string | null | undefined
): boolean => Boolean(name) && keys.size > 0 && keys.has(lower(name!));

/** Without what hidden channels made; the same array when nothing goes. */
export function dropHidden<T>(
  list: readonly T[],
  keys: ReadonlySet<string>,
  nameOf: (item: T) => string | null | undefined
): T[] {
  if (!keys.size) return list as T[];
  const out = list.filter((x) => !isHiddenName(keys, nameOf(x)));
  return out.length === list.length ? (list as T[]) : out;
}

/** The list with `name` hidden too (once, whatever its capitals). */
export function addHidden(hidden: readonly string[], name: string): string[] {
  const n = name.trim();
  if (!n || hidden.some((h) => lower(h) === lower(n))) return [...hidden];
  return [...hidden, n];
}

/** The list with `name` shown again (every way it was written). */
export const removeHidden = (
  hidden: readonly string[],
  name: string
): string[] => hidden.filter((h) => lower(h) !== lower(name.trim()));
