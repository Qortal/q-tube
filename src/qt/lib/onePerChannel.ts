// Mixed shows one video per channel, the newest of each. The node is asked page by page, and each
// page knows only its own channels.

/**
 * This many pages in a row with only known channels, and the list ends: the rest is more of the same.
 * An empty page says nothing (a rare category is looked for further back).
 */
const DRY_PAGES = 3;

/** The first video of each channel over all pages, and whether the last pages brought no new one. */
export function onePerChannel<T extends { name: string }>(pages: readonly (readonly T[])[]): { items: T[]; dry: boolean } {
  const seen = new Set<string>();
  const items: T[] = [];
  let without = 0;
  for (const page of pages) {
    const before = items.length;
    for (const v of page) {
      const name = v.name.toLowerCase();
      if (seen.has(name)) continue;
      seen.add(name);
      items.push(v);
    }
    if (page.length) without = items.length > before ? 0 : without + 1;
  }
  return { items, dry: without >= DRY_PAGES };
}
