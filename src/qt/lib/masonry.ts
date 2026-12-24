// Cards in columns of their own, each put in the column that is shortest when its turn comes, in
// the list's order: what comes first is read first, at the top, left to right, and a short card
// beside a tall one leaves no hole under it. Pure (no page), so it can be tested on its own;
// lib/useMasonry.ts measures the cards and places them.

export interface MasonryLayout {
  /** Each card's column, from 0 on the left. */
  col: number[];
  /** Each card's distance from the top of the list, in px. */
  top: number[];
  /** The list's height: its longest column. */
  height: number;
}

/**
 * Places cards of these heights in `cols` columns, `gap` px apart. A card that already has a column
 * in `prev` (-1: none yet) keeps it while that column ends no more than `slack` px below the
 * shortest one, so small changes (a font loading, a line more) do not move cards from one column
 * to another; Infinity keeps every card where it is and only closes the gaps above them. A card
 * never moves for a change below it: its place depends only on the cards before it.
 */
export function packMasonry(
  heights: readonly number[],
  cols: number,
  gap: number,
  prev?: readonly number[] | null,
  slack = 0
): MasonryLayout {
  const n = Math.max(1, Math.floor(cols) || 1);
  const ends = new Array<number>(n).fill(0);
  const col: number[] = [];
  const top: number[] = [];
  for (let i = 0; i < heights.length; i += 1) {
    // The shortest column; less than a pixel apart counts as even, and then the left one wins.
    let best = 0;
    for (let c = 1; c < n; c += 1) if (ends[c] < ends[best] - 0.5) best = c;
    const was = prev?.[i] ?? -1;
    if (was >= 0 && was < n && ends[was] - ends[best] <= slack) best = was;
    col.push(best);
    top.push(ends[best]);
    ends[best] += Math.max(0, heights[i] || 0) + gap;
  }
  const height = heights.length ? Math.max(...ends) - gap : 0;
  return { col, top, height: Math.max(0, height) };
}
