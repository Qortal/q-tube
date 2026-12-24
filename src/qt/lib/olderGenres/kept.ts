// What the page for older titles (pages/OlderGenres.tsx) keeps on this device, for each channel: the
// genres picked and not published yet, what became of those that were sent, and what they replace.
import { createStore, del, get, set } from 'idb-keyval';
import { create } from 'zustand';
import type { SearchRow } from '../core';
import type { GenreKind } from '../genres';
import type { PlaylistSource } from '../types';
import type { OlderTitle, Part } from './titles';

/** A listing or a playlist as it was read. */
export type Source =
  | { raw: Record<string, unknown>; row?: SearchRow }
  | { playlist: PlaylistSource };

/** What became of a listing or a playlist Hub was asked about. */
export interface Sent {
  /**
   * `asked`: nobody knows yet, as the page was closed or no answer came. `landed`: it went through.
   * `taken`: it did, then a Stop in GO deleted its data, so it does not open until it is sent again.
   */
  state: 'asked' | 'landed' | 'taken';
  /** When Hub was asked, or something showed that it was still at that request. */
  at: number;
  /** The genres it was sent with, while nobody knows what became of it. */
  genres?: readonly number[];
}

export interface Kept {
  /** By a title's id. */
  picks: Readonly<Record<string, readonly number[]>>;
  /** By partKey. */
  sent: Readonly<Record<string, Sent>>;
  /**
   * By partKey, for those in `sent`: as it was before it was sent, for as long as a Stop in GO may still
   * delete it, and after one did. Then QDN lists the new version, and this is the only copy left to make
   * it from again.
   */
  before: Readonly<Record<string, { title: OlderTitle; source: Source }>>;
}

export const partKey = (p: Part): string => `${p.service}/${p.identifier}`;
export function partOf(key: string): Part {
  const cut = key.indexOf('/');
  return {
    service: key.slice(0, cut) as Part['service'],
    identifier: key.slice(cut + 1),
  };
}

/** Hub sends the titles of a request one by one. After so long without one it is no longer at it. */
export const HUB_MAY_TAKE = 10 * 60_000;
/** Hub cannot send or delete it any more. */
export const isOver = (s: Sent | undefined): boolean =>
  !s || s.state === 'taken' || Date.now() - s.at > HUB_MAY_TAKE;

/** Its own database: "Clear cache" in Settings must lose no pick, and never the only copy of a title. */
const store = createStore('qtube-genres-v1', 'kv');
const read = <T>(key: string) =>
  get<T>(key, store).catch((): undefined => undefined);
/** Undefined: nothing is kept under it. */
const write = (key: string, value?: unknown) =>
  (value ? set(key, value, store) : del(key, store)).catch(() => undefined);

const EMPTY: Kept = { picks: {}, sent: {}, before: {} };
/** By then every list has what was published. */
const LISTED_BY = 24 * 60 * 60_000;

const channels = create<Record<string, Kept>>(() => ({}));
const keyOf = (name: string) => name.toLowerCase();

/** Undefined until loadKept is done. */
export const useKept = (name: string): Kept | undefined =>
  channels((all) => all[keyOf(name)]);
export const keptOf = (name: string): Kept =>
  channels.getState()[keyOf(name)] ?? EMPTY;

export async function loadKept(name: string): Promise<void> {
  const key = keyOf(name);
  if (channels.getState()[key]) return;
  const [kept, before = {}] = await Promise.all([
    read<Partial<Kept>>(`kept:${key}`),
    read<Kept['before']>(`before:${key}`),
  ]);
  if (channels.getState()[key]) return;
  const sent = Object.fromEntries(
    Object.entries(kept?.sent ?? {}).filter(
      ([part, s]) =>
        s.state !== 'landed' || part in before || Date.now() - s.at < LISTED_BY
    )
  );
  // Closed before Hub was asked: that replaced nothing.
  const copies = Object.entries(before).filter(([part]) => part in sent);
  channels.setState({
    [key]: {
      picks: kept?.picks ?? {},
      sent,
      before: Object.fromEntries(copies),
    },
  });
}

/** Changes what is kept, here and on the device (done once it is written there). */
export async function changeKept(
  name: string,
  change: (now: Kept) => Partial<Kept>
): Promise<void> {
  const key = keyOf(name);
  const now = keptOf(name);
  const next = { ...now, ...change(now) };
  channels.setState({ [key]: next });
  await Promise.all([
    write(`kept:${key}`, { picks: next.picks, sent: next.sent }),
    next.before !== now.before &&
      write(
        `before:${key}`,
        Object.keys(next.before).length ? next.before : undefined
      ),
  ]);
}

/** `now` with these set, or taken out when there is nothing for them. */
export function merged<T>(
  now: Readonly<Record<string, T>>,
  set: Readonly<Record<string, T | null | undefined>>
): Record<string, T> {
  const out = { ...now };
  for (const [key, value] of Object.entries(set))
    if (value == null) delete out[key];
    else out[key] = value;
  return out;
}

/** Sets what is picked for titles, by their id; null for nothing picked. */
export const setPicks = (
  name: string,
  picks: Readonly<Record<string, readonly number[] | null>>
): Promise<void> =>
  changeKept(name, (now) => ({ picks: merged(now.picks, picks) }));

/**
 * The titles of a kind there is something to do for. What went through is left out: lists have it only
 * later. What was sent and may not open since comes first when a list has it with its new genres.
 * `isPartial`: a playlist could not be read, so no list says which episodes without one are left. The
 * copies do.
 */
export function stillOpen(
  kind: GenreKind,
  titles: readonly OlderTitle[],
  kept: Kept,
  isPartial = false
): OlderTitle[] {
  const listed = new Map(titles.map((t) => [t.id, t]));
  const added = new Map<string, OlderTitle>();
  for (const [key, { title }] of Object.entries(kept.before)) {
    if (title.kind !== kind) continue;
    const list = listed.has(title.id) ? listed : added;
    const now = list.get(title.id) ?? { ...title, parts: [] };
    const had = now.parts.map(partKey);
    const isLeft = (p: Part) =>
      partKey(p) === key || (isPartial && p.service === 'DOCUMENT');
    const more = title.parts.filter(
      (p) => isLeft(p) && !had.includes(partKey(p))
    );
    if (more.length)
      list.set(title.id, { ...now, parts: [...now.parts, ...more] });
  }
  return [...added.values(), ...listed.values()].flatMap((t) => {
    const parts = t.parts.filter(
      (p) => kept.sent[partKey(p)]?.state !== 'landed'
    );
    if (parts.length === t.parts.length) return [t];
    return parts.length ? [{ ...t, parts }] : [];
  });
}
