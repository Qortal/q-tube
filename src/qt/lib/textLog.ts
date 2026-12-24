// The words of every video listing this device has read (title, description, a few numbers), kept
// for deep search: the node's search sees only QDN titles and descriptions, not the listings' text.
// Kept in memory first, then written to IndexedDB in 50 small shards when the browser is idle.
import { idb, isGo } from './core';

export interface TextEntry {
  t: string;
  /** The description, at most 4000 characters (1000 on GO). */
  d: string;
  dur: number | null;
  cat: number | null;
  sub: number | null;
  /** The exact genres, when the publisher picked them. */
  genres?: readonly number[];
  year: number | null;
  /** When it was last seen (ms). */
  u: number;
}

export const TEXT_SHARDS = 50;
/** Entries kept in memory and, all shards together, on disk. */
export const TEXT_MAX = 2000;
const SHARD_MAX = Math.ceil(TEXT_MAX / TEXT_SHARDS);
const FLUSH_GAP = 2000;
export const textDescriptionMax = () => (isGo() ? 1000 : 4000);

/** The IndexedDB key of the shard that holds `key` (`${name}/${metadataId}`). */
export function textShardKey(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return `ds:t:${(h >>> 0) % TEXT_SHARDS}`;
}

const ring = new Map<string, TextEntry>();
const pending = new Set<string>();
/** Keys already on disk with this text in this session (a cached listing shown again is not written again). */
const written = new Map<string, string>();
let timer: number | null = null;
let lastFlush = 0;

const sig = (e: TextEntry) => `${e.t}\u0000${e.d.length}\u0000${e.dur}\u0000${e.cat}\u0000${e.sub}\u0000${e.genres ?? ''}\u0000${e.year}`;

/** Remember a listing's text (in memory now, on disk when the browser is idle). */
export function rememberMeta(name: string, metadataId: string, e: TextEntry): void {
  const key = `${name}/${metadataId}`;
  const entry: TextEntry = { ...e, t: String(e.t || '').slice(0, 300), d: String(e.d || '').slice(0, textDescriptionMax()) };
  ring.delete(key);
  ring.set(key, entry);
  if (ring.size > TEXT_MAX) {
    const oldest = ring.keys().next().value as string;
    ring.delete(oldest);
    written.delete(oldest);
  }
  if (written.get(key) === sig(entry)) return;
  pending.add(key);
  schedule();
}

/** Listings their publishers deleted: their words are no longer found (in memory now, on disk soon after; each shard read once). */
export function forgetMeta(list: { name: string; metadataId: string }[]): void {
  const shards = new Map<string, string[]>();
  for (const { name, metadataId } of list) {
    const key = `${name}/${metadataId}`;
    ring.delete(key);
    pending.delete(key);
    written.delete(key);
    const shard = textShardKey(key);
    shards.set(shard, [...(shards.get(shard) ?? []), key]);
  }
  for (const [shard, keys] of shards)
    void idb.get<Record<string, TextEntry>>(shard).then((kept) => {
      if (!kept || !keys.some((k) => k in kept)) return;
      for (const k of keys) delete kept[k];
      void idb.set(shard, kept);
    });
}

/** What is in memory now (newest last); deep search adds it to what the shards hold. */
export function textRing(): ReadonlyMap<string, TextEntry> {
  return ring;
}

function schedule(): void {
  if (timer != null) return;
  const wait = Math.max(0, lastFlush + FLUSH_GAP - Date.now());
  timer = window.setTimeout(() => {
    const run = () => void flush();
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 10_000 });
    else run();
  }, wait);
}

async function flush(): Promise<void> {
  lastFlush = Date.now();
  const keys = [...pending];
  pending.clear();
  const byShard = new Map<string, string[]>();
  for (const k of keys) {
    const s = textShardKey(k);
    byShard.set(s, [...(byShard.get(s) ?? []), k]);
  }
  for (const [shard, list] of byShard) {
    const kept = (await idb.get<Record<string, TextEntry>>(shard)) ?? {};
    for (const k of list) {
      const e = ring.get(k);
      if (!e) continue;
      kept[k] = e;
      written.set(k, sig(e));
    }
    const all = Object.keys(kept);
    if (all.length > SHARD_MAX) all.sort((a, b) => kept[a].u - kept[b].u).slice(0, all.length - SHARD_MAX).forEach((k) => delete kept[k]);
    await idb.set(shard, kept);
  }
  timer = null;
  if (pending.size) schedule();
}
