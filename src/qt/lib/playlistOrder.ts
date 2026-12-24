// A playlist's play order (shuffle included), and the places of its entries when some are left out
// (videos of channels you hid). Places in links (`?i=`, the shuffle seed's ".<k>") are always the
// entry's place in the playlist as it is listed, so a link plays the same video on every device,
// whatever each has hidden. Pure, so it can be tested on its own.

/** A 32-bit hash of the seed (FNV-1a). */
function seedHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The order the entries play in: 0…n-1, or with a shuffle seed a permutation fixed by the seed (so
 * the same link plays the same order). A seed ending in ".<k>" starts with entry k (the one that
 * was playing when Shuffle was turned on).
 */
export function playOrder(n: number, seed: string | null): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  if (!seed || n < 2) return order;
  let a = seedHash(seed) || 1;
  const rnd = () => {
    // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const first = /\.(\d+)$/.exec(seed);
  const k = first ? Number(first[1]) : -1;
  if (k >= 0 && k < n) {
    order.splice(order.indexOf(k), 1);
    order.unshift(k);
  }
  return order;
}

/**
 * The listed places of the entries that are kept (`at[k]`: where shown entry k is in the list), or
 * null when every entry is kept (the places are then the same).
 */
export function keptPlaces<T>(list: readonly T[], keep: (item: T) => boolean): number[] | null {
  const at: number[] = [];
  list.forEach((x, i) => keep(x) && at.push(i));
  return at.length === list.length ? null : at;
}

/** Where shown entry `k` is in the list. */
export const listedPlace = (at: readonly number[] | null, k: number): number => (at ? (at[k] ?? k) : k);

/**
 * The shown entry for listed place `i` (a link's `?i=`): that entry, or when it is left out the
 * next one that is shown (the last one after the end). `shown`: how many are shown.
 */
export function shownPlace(at: readonly number[] | null, i: number, shown: number): number {
  const last = Math.max(0, shown - 1);
  if (!at) return Math.min(Math.max(0, i), last);
  const k = at.findIndex((x) => x >= i);
  return k < 0 ? last : k;
}

/**
 * The play order of the shown entries (shown places), drawn over the whole list so a shuffle link
 * plays the same order everywhere, the entries left out skipped.
 */
export function shownOrder(at: readonly number[] | null, listed: number, seed: string | null): number[] {
  if (!at) return playOrder(listed, seed);
  const shownAt = new Map(at.map((x, k) => [x, k]));
  return playOrder(listed, seed).flatMap((x) => (shownAt.has(x) ? [shownAt.get(x)!] : []));
}
