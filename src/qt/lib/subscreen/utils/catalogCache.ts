// Ported from Subscreen src/utils/catalogCache.ts @ ee4455e; keep in step with it.
import type { CatalogItem } from '../types/title';
import { lruSet } from './async';

/** In-memory (per tab session) catalog lists so Back renders instantly. */
export interface CatalogSessionEntry {
  at: number;
  items: CatalogItem[];
  hasMore: boolean;
  /** Raw search offset for the next page. */
  nextOffset: number;
  pages: number;
  /** Keys of the rows page 0 contributed, so a revalidation replaces only that slice. */
  page0Keys?: string[];
}

const entries = new Map<string, CatalogSessionEntry>();
const MAX_ENTRIES = 30;

// Genre counts confirmed by reading runtimes, per list and Don't show choice. An estimate
// never comes back for them in this tab session.
const exactGenreCounts = new Map<string, ReadonlyMap<number, number>>();

export function readExactGenreCounts(key: string): ReadonlyMap<number, number> {
  return exactGenreCounts.get(key) ?? new Map<number, number>();
}

export function writeExactGenreCounts(key: string, counts: ReadonlyMap<number, number>) {
  lruSet(exactGenreCounts, key, counts, MAX_ENTRIES);
}

export function catalogSessionKey(category: number, query?: string, subcategory?: number) {
  return `${category}|${(query || '').trim().toLowerCase()}|${subcategory ?? ''}`;
}

export function readCatalogSession(key: string) {
  return entries.get(key) ?? null;
}

export function writeCatalogSession(key: string, entry: CatalogSessionEntry) {
  lruSet(entries, key, entry, MAX_ENTRIES);
}

/** Marks every list stale (next mount revalidates) without dropping what is shown. */
export function markCatalogSessionStale() {
  for (const entry of entries.values()) entry.at = 0;
}

export function clearCatalogSession() {
  entries.clear();
}

/** Applies `update` to every cached item; return the same object to leave it unchanged. */
export function patchCatalogSession(update: (item: CatalogItem) => CatalogItem | null) {
  for (const entry of entries.values()) {
    let changed = false;
    const next: CatalogItem[] = [];
    for (const item of entry.items) {
      const patched = update(item);
      if (patched !== item) changed = true;
      if (patched) next.push(patched);
    }
    if (changed) entry.items = next;
  }
}
