// The names of the account signed in, from the node's two answers, and when to ask for them again.
// Free of the app, so it can be tested on its own: lib/service.ts uses it.

export interface OwnNames {
  names: string[];
  /** The account's primary name; null when it has none. */
  primaryName: string | null;
}

/** The primary name first, then by the alphabet. Throws when the node's answer is no list. */
export function ownNames(list: unknown, primary: string | null | undefined): OwnNames {
  if (!Array.isArray(list)) throw new Error('The node did not list the names.');
  const names = (list as { name?: string }[]).map((n) => n?.name).filter((n): n is string => Boolean(n));
  const primaryName = primary || names[0] || null;
  if (primaryName && !names.includes(primaryName)) names.unshift(primaryName);
  return { names: names.sort((a, b) => (a === primaryName ? -1 : b === primaryName ? 1 : a.localeCompare(b))), primaryName };
}

export const sameNames = (a: OwnNames, b: OwnNames): boolean => a.primaryName === b.primaryName && a.names.join('\n') === b.names.join('\n');

const QUICK = [1000, 3000];
/** A node that takes this long is not asked again before the page goes on. */
const QUICK_WITHIN = 6000;

/** Asks, and twice more a moment later when that fails. Null when none of them worked. */
export async function firstNames(read: () => Promise<OwnNames>, wait: (ms: number) => Promise<unknown>, now: () => number = Date.now): Promise<OwnNames | null> {
  const from = now();
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch {
      if (i >= QUICK.length || now() - from > QUICK_WITHIN) return null;
      await wait(QUICK[i]);
    }
  }
}

const LATER = [5000, 15_000, 30_000];
/**
 * How long until an account that shows no names is asked for again: soon while the node has not
 * answered (`failed`: how often since), once a minute when it has none, as one may be registered
 * while Q-Tube is open.
 */
export const askAgainIn = (failed: number | null): number => (failed == null ? 60_000 : (LATER[failed] ?? 60_000));
