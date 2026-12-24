/**
 * `now` with entry `at` of `was` back in it: after the nearest one that stood before it and is still
 * there, else in front.
 */
export function putBack<T>(now: readonly T[], was: readonly T[], at: number, keyOf: (x: T) => string): T[] {
  const places = new Map(now.map((x, i) => [keyOf(x), i]));
  let to = 0;
  for (let i = at - 1; i >= 0; i--) {
    const place = places.get(keyOf(was[i]));
    if (place === undefined) continue;
    to = place + 1;
    break;
  }
  return [...now.slice(0, to), was[at], ...now.slice(to)];
}
