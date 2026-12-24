// A list worked out again (a new array of new objects) that keeps the objects of the last one where
// nothing in them changed: cards drawn from it (memo) are then not drawn again. Pure, so it can be
// tested on its own.

const sameFields = (a: object, b: object): boolean => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/**
 * `next`, with each item equal to the one of the same `key` in `prev` (the same fields, the same
 * values) replaced by that one; `prev` itself when the list is the same, in the same order.
 */
export function keepStable<T extends object>(prev: readonly T[] | undefined, next: T[], key: (x: T) => string): T[] {
  if (!prev?.length) return next;
  const old = new Map(prev.map((x) => [key(x), x]));
  let same = prev.length === next.length;
  const out = next.map((x, i) => {
    const was = old.get(key(x));
    const kept = was && sameFields(was, x) ? was : x;
    if (kept !== prev[i]) same = false;
    return kept;
  });
  return same ? (prev as T[]) : out;
}
