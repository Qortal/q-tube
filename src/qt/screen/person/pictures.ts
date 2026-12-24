// Which of the people on a page have a picture. A cast list names dozens of people and few have
// one: instead of a failed picture and a question for each, the node is asked once for all names.
import { useEffect, useSyncExternalStore } from 'react';
import { search } from '../../lib/core';

const KEY = 'qt.portraits';
const KEPT = 400;
const PER_ASK = 60;

const lower = (name: string) => name.trim().toLowerCase();

/** The people who had a picture last time: theirs are asked for right away. */
function kept(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}
const known = new Map<string, boolean>(kept().map((n) => [n, true]));
/** Asked in this visit (or being asked). */
const asked = new Set<string>();
const waiting = new Map<string, string>();
const subs = new Set<() => void>();
let timer = 0;

async function ask(): Promise<void> {
  timer = 0;
  const all = [...waiting];
  waiting.clear();
  for (let i = 0; i < all.length; i += PER_ASK) {
    const part = all.slice(i, i + PER_ASK);
    try {
      const rows = await search({ service: 'THUMBNAIL', identifier: 'qortal_avatar', name: part.map(([, name]) => name.trim()), exactmatchnames: true, limit: 0 });
      const have = new Set(rows.filter((r) => r.identifier === 'qortal_avatar' && r.size > 32).map((r) => lower(r.name)));
      for (const [key] of part) known.set(key, have.has(key));
    } catch {
      // No answer: letters for now, asked again with the next page.
      for (const [key] of part) asked.delete(key);
    }
    subs.forEach((f) => f());
  }
  try {
    const had = [...known].filter(([, has]) => has).map(([key]) => key);
    localStorage.setItem(KEY, JSON.stringify(had.slice(-KEPT)));
  } catch {
    /* storage is full or blocked: asked again next time */
  }
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

/** Whether this person has a picture; null until the node said so. */
export function useHasPicture(name: string): boolean | null {
  const key = lower(name);
  useEffect(() => {
    if (!key || asked.has(key)) return;
    asked.add(key);
    waiting.set(key, name);
    timer ||= window.setTimeout(() => void ask(), 40);
  }, [key, name]);
  return useSyncExternalStore(subscribe, () => known.get(key) ?? null);
}
