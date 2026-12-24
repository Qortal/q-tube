// How many older titles each of your channels had left to pick genres for when they were last counted:
// the line on your channel page shows that at once, and counts again only when the page has nothing else
// to do.
const KEY = 'qt.olderGenresLeft';

function all(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') ?? {};
  } catch {
    return {};
  }
}

export function lastLeft(name: string): number {
  const left = all()[name.toLowerCase()];
  return typeof left === 'number' ? left : 0;
}

export function setLastLeft(name: string, left: number): void {
  if (left === lastLeft(name)) return;
  // One with nothing left is not kept.
  const next = { ...all(), [name.toLowerCase()]: left || undefined };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: counted anew the next time */
  }
}
