// Which Revs a list of Revs shows and which it asks to have made ready, in the list's order: the
// same rule as the Revs row on Home (components/rev/RevRow.tsx), for the page of all of the week's
// Revs. Pure (no page, no node), so it can be tested on its own.

/** What lib/revReady.ts knows of a Rev (null: not asked). */
export type RevWindowState =
  'queued' | 'running' | 'slow' | 'ready' | 'failed' | null;

export interface RevWindow<T> {
  /** The Revs that show, in order. */
  shown: T[];
  /** The Revs to make ready now, in order (slow ones go on in the background). */
  wanted: T[];
  /** Wanted Revs not ready yet and not slow. */
  pending: number;
  /** Revs past the window that may still become ready (not shown, not failed, not wanted). */
  rest: number;
  /** Wanted Revs the node is still slow to fetch (they go on in the background). */
  slow: number;
}

/**
 * `need`: how many places the window has (shown and being made ready). A Rev that shows takes a
 * place; one that failed waits for its next try and takes none; a slow one goes on in the
 * background, and past the first `lookahead` slow ones it holds its place, so a node that cannot
 * fetch Revs is not asked for the whole list.
 */
export function pickRevs<T extends { identifier: string }>(
  all: readonly T[],
  o: {
    stateOf: (identifier: string) => RevWindowState;
    isShown: (r: T) => boolean;
    need: number;
    lookahead: number;
  }
): RevWindow<T> {
  const shown: T[] = [];
  const wanted: T[] = [];
  let near = 0;
  let pending = 0;
  let skipped = 0;
  let rest = 0;
  for (const r of all) {
    const state = o.stateOf(r.identifier);
    if (o.isShown(r)) {
      shown.push(r);
      near += 1;
    } else if (state === 'failed') {
      continue;
    } else if (state === 'slow') {
      wanted.push(r);
      if (++skipped > o.lookahead) near += 1;
    } else if (near < o.need) {
      wanted.push(r);
      near += 1;
      pending += 1;
    } else {
      rest += 1;
    }
  }
  return { shown, wanted, pending, rest, slow: skipped };
}
