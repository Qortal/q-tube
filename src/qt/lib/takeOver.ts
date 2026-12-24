// What was watched and saved on this device while signed out, added to what the account that signs
// in has: nothing of either is lost, and where both have the same thing the newer one counts.
// Free of the app, so it can be tested on its own: lib/service.ts and lib/continueDismissed.ts use it.
import { watchedShare } from './watched.ts';

const plainId = (id: string) => id.replace(/_metadata$/, '');

interface Watched {
  name: string;
  identifier: string;
  watchedAt: number;
}
/** Two watch histories as one, the newest first, each video once. */
export function joinHistory<T extends Watched>(signedOut: T[], account: T[] | undefined): T[] {
  const all = new Map<string, T>();
  for (const h of [...(account ?? []), ...signedOut]) {
    const key = `${h.name}/${plainId(h.identifier)}`;
    const has = all.get(key);
    if (!has || (h.watchedAt || 0) > (has.watchedAt || 0)) all.set(key, h);
  }
  return [...all.values()].sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
}

interface Point {
  position: number;
  duration: number | null;
  at: number;
}
export const isPeek = (p: Pick<Point, 'position' | 'duration'>) => watchedShare(p.position, p.duration) == null;
/**
 * Two sets of resume points as one: the later point of each video. A peek does not count against a
 * place further in: signed out, a video starts at its beginning, as the account's place is not known.
 */
export function joinProgress<T extends Point>(signedOut: Record<string, T>, account: Record<string, T> | undefined): Record<string, T> {
  const out = { ...account };
  for (const [key, p] of Object.entries(signedOut)) {
    const has = out[key];
    if (!has || (p.at > has.at && (!isPeek(p) || isPeek(has)))) out[key] = p;
  }
  return out;
}

interface Entry {
  name: string;
  identifier: string;
  type?: string;
  addedAt: number;
}
interface List {
  updated: number;
  lastAdded: number;
  videos: Entry[];
  children?: string[];
}
/** Two sets of saved lists as one: Watch later (and any list both have) holds the videos of both. */
export function joinLists<T extends List>(signedOut: Record<string, T>, account: Record<string, T> | undefined): Record<string, T> {
  const out = { ...account };
  for (const [id, list] of Object.entries(signedOut)) {
    const has = out[id];
    if (!has) {
      out[id] = list;
      continue;
    }
    const key = (v: Entry) => `${v.type === 'playlist' ? 'playlist' : 'video'}/${v.name}/${plainId(v.identifier)}`;
    const known = new Set((has.videos ?? []).map(key));
    const videos = [...(has.videos ?? []), ...(list.videos ?? []).filter((v) => !known.has(key(v)))].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    out[id] = { ...has, videos, updated: Math.max(has.updated || 0, list.updated || 0), lastAdded: Math.max(has.lastAdded || 0, list.lastAdded || 0) };
    if (has.children || list.children) out[id].children = [...new Set([...(has.children ?? []), ...(list.children ?? [])])];
  }
  return out;
}

/** Two lists of what was taken off Continue watching as one, the newest last. */
export function joinDismissed(signedOut: Readonly<Record<string, number>>, account: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = { ...account };
  for (const [key, at] of Object.entries(signedOut)) out[key] = Math.max(at, out[key] ?? 0);
  return Object.fromEntries(Object.entries(out).sort((a, b) => a[1] - b[1]));
}
