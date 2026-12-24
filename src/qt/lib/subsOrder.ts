// The order of your channels on the Subscriptions page: the one that published last comes first.
//
// When each channel last published comes from the node's search in mode LATEST, which lists one row
// per channel (its newest), so all of them take one search per kind of publish, however many there
// are. The channels it finds nothing that counts for are looked for again, all of them together,
// further back: a deleted video leaves a tiny placeholder as the newest, and a node with its search
// cache off picks each channel's newest row of any kind before it filters.
//
// No React and no node access here: the search is passed in (scripts/test-subs-order.mjs).
import type { SearchRow } from './core';

type Params = Record<string, string | number | boolean | string[] | undefined | null>;
export type SearchFn = (params: Params) => Promise<SearchRow[]>;

/** A kind of publish: how the node lists it, and which of its rows count. */
export interface PublishKind {
  params: Params;
  counts: (r: SearchRow) => boolean;
}

/** When each channel last published, by lower-case name. Channels with nothing found are not in it. */
export type LastPublished = ReadonlyMap<string, number>;

/**
 * Characters of names in one search address. The node refuses an address with its headers over
 * 8 KB; the Subscriptions feed sends all the names in one, about 6.6 KB for 310 channels.
 */
export const NAMES_BUDGET = 6500;
/** Rows read at a time when looking further back. */
export const PAST_PAGE = 200;
/** Pages read further back before the channels still not found are left to one last search. */
const PAST_PAGES = 3;

const lower = (s: string) => s.toLowerCase();

/** Characters a name adds to a search address (`&name=…`, written as lib/core.ts query() writes it). */
export const nameCost = (n: string) => new URLSearchParams([['name', n]]).toString().length + 1;

/**
 * The names in as few groups as keep each search address short enough for the node, the groups
 * about the same size (no small group left over to cost a search of its own). A name longer than
 * the budget goes alone.
 */
export function nameGroups(names: readonly string[], budget = NAMES_BUDGET): string[][] {
  const costs = names.map(nameCost);
  const total = costs.reduce((a, b) => a + b, 0);
  for (let count = Math.max(1, Math.ceil(total / budget)); ; count++) {
    // Each name goes to the group its middle falls in, the total cut into `count` equal parts.
    const share = total / count;
    const groups: { names: string[]; size: number }[] = [];
    let done = 0;
    let part = -1;
    for (let i = 0; i < names.length; i++) {
      const at = Math.min(count - 1, Math.floor((done + costs[i] / 2) / share));
      done += costs[i];
      if (at === part) {
        groups[groups.length - 1].names.push(names[i]);
        groups[groups.length - 1].size += costs[i];
      } else groups.push({ names: [names[i]], size: costs[i] });
      part = at;
    }
    // Once each part is smaller than any name, every name is alone: this always ends.
    if (groups.every((g) => g.size <= budget || g.names.length === 1)) return groups.map((g) => g.names);
  }
}

function note(out: Map<string, number>, r: SearchRow): void {
  const k = lower(r.name);
  if (!(out.get(k)! >= r.created)) out.set(k, r.created);
}

/** One row per channel: its newest of `kind` (before `before`), in as few searches as the names allow. */
async function newestRows(names: readonly string[], kind: PublishKind, search: SearchFn, before?: number): Promise<SearchRow[]> {
  const pages = await Promise.all(
    nameGroups(names).map((name) => search({ ...kind.params, name, exactmatchnames: true, mode: 'LATEST', reverse: true, limit: name.length, before })),
  );
  return pages.flat();
}

/**
 * Channels with no newest row that counts: their rows are read together, newest first, until each
 * has one that counts (its newest that does) or the node has no more.
 */
async function lookFurther(names: readonly string[], kind: PublishKind, search: SearchFn, out: Map<string, number>): Promise<void> {
  const past = new Map(names.map((n) => [lower(n), n]));
  let before: number | undefined;
  for (let page = 0; past.size && page < PAST_PAGES; page++) {
    const rows = await search({ ...kind.params, name: [...past.values()], exactmatchnames: true, mode: 'ALL', reverse: true, limit: PAST_PAGE, before });
    for (const r of rows) {
      const k = lower(r.name);
      if (past.has(k) && kind.counts(r)) {
        note(out, r);
        past.delete(k);
      }
    }
    // A short page is the end: the channels left have nothing that counts.
    if (rows.length < PAST_PAGE) return;
    before = rows[rows.length - 1].created;
  }
  if (!past.size || before === undefined) return;
  // Everything of theirs since `before` was read: their newest row before it, and if that one does
  // not count either, they are left out.
  for (const r of await newestRows([...past.values()], kind, search, before)) if (past.has(lower(r.name)) && kind.counts(r)) note(out, r);
}

/**
 * When each of `names` last published anything of `kinds` (by lower-case name): per kind, the
 * newest row of each channel, then the channels whose newest does not count or that were not listed
 * looked for further back together. With the node's search cache on, the channels not listed have
 * nothing of that kind, and that search comes back empty at once; with it off, LATEST picks each
 * channel's newest row of any kind before the filters, so it finds the others there.
 */
export async function lastPublished(names: readonly string[], kinds: readonly PublishKind[], search: SearchFn): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!names.length) return out;
  const wanted = new Map(names.map((n) => [lower(n), n]));
  await Promise.all(
    kinds.map(async (kind) => {
      const found = new Set<string>();
      for (const r of await newestRows(names, kind, search)) {
        const k = lower(r.name);
        if (!wanted.has(k) || !kind.counts(r)) continue;
        note(out, r);
        found.add(k);
      }
      const past = [...wanted].filter(([k]) => !found.has(k)).map(([, n]) => n);
      await Promise.all(nameGroups(past).map((group) => lookFurther(group, kind, search, out)));
    }),
  );
  return out;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);

/** Newest first, ties by name; the channels with nothing found after them, by name. */
export function byLastPublished(names: readonly string[], last: LastPublished): string[] {
  return [...names].sort((a, b) => {
    const ta = last.get(lower(a));
    const tb = last.get(lower(b));
    if (ta !== undefined && tb !== undefined) return tb - ta || byName(a, b);
    if (ta !== undefined) return -1;
    if (tb !== undefined) return 1;
    return byName(a, b);
  });
}

/**
 * The order shown, kept while the channels change under it: the ones that stay keep their places
 * (with their names spelt as now), new ones go after them in their own order. The same array when
 * nothing changed.
 */
export function keepOrder(shown: readonly string[], names: readonly string[], last: LastPublished): readonly string[] {
  const now = new Map(names.map((n) => [lower(n), n]));
  const kept = shown.filter((n) => now.has(lower(n))).map((n) => now.get(lower(n))!);
  const known = new Set(kept.map(lower));
  const added = names.filter((n) => !known.has(lower(n)));
  if (!added.length && kept.length === shown.length && kept.every((n, i) => n === shown[i])) return shown;
  return [...kept, ...byLastPublished(added, last)];
}
