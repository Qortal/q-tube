// Reading subtitle resources from the node: the small metadata answer (cached on this device)
// and, only when a track is picked, its body.
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e; changed: metadata first and
// cached, bodies on pick only, one build request and a 30 s wait instead of a fetch per track.
import { idb, request } from '../core';
import type { Meta } from './describe';
import type { SubRow } from './find';

const enc = encodeURIComponent;
export const LOAD_FAIL = 'Couldn’t load these subtitles. Try again';
const BODY_MAX = 4_000_000;

// ---------------------------------------------------------------- the body
// Reading a body (Q-Tube's JSON, base64 or plain text) is in read.ts, which has no node access.
export { readBody, type BodyText } from './read';

async function getCapped(path: string, timeoutMs: number): Promise<string | null> {
  const res = await request(path, timeoutMs);
  if (!res.ok) return null;
  if (Number(res.headers.get('content-length') || 0) > BODY_MAX) throw new Error('These subtitles are too large to show.');
  const t = await res.text();
  if (t.length > BODY_MAX) throw new Error('These subtitles are too large to show.');
  return t;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A track's body. With `wait`, a node that does not have it yet is asked to build it once and
 * checked every 2 s for up to 30 s; without, a missing body is simply null.
 */
export async function fetchBody(t: { name: string; identifier: string }, opts: { wait: boolean; signal?: AbortSignal }): Promise<string | null> {
  const path = `/arbitrary/FILE/${enc(t.name)}/${enc(t.identifier)}`;
  if (!opts.wait) return getCapped(`${path}?async=true`, 15_000).catch(() => null);
  let body = await getCapped(path, 30_000).catch((e: unknown) => {
    if (e instanceof Error && /too large/.test(e.message)) throw e;
    return null;
  });
  if (body != null) return body;
  const status = `/arbitrary/resource/status/FILE/${enc(t.name)}/${enc(t.identifier)}`;
  await request(`${status}?build=true`, 10_000).catch(() => undefined);
  const until = Date.now() + 30_000;
  while (Date.now() < until && !opts.signal?.aborted) {
    await sleep(2000);
    const st = await request(status, 10_000)
      .then((r) => (r.ok ? (r.json() as Promise<{ status?: string }>) : null))
      .catch(() => null);
    if (st?.status === 'READY') break;
  }
  if (opts.signal?.aborted) return null;
  body = await getCapped(path, 30_000).catch(() => null);
  return body;
}

// ---------------------------------------------------------------- metadata (level 1), cached

export interface MetaEntry {
  /** When it was fetched. */
  at: number;
  meta: Meta | null;
  /** The node answered 1401 for a row that was updated: deleted. */
  gone?: boolean;
  /** The script found in the body (bare zh / sr rows). */
  script?: string;
}

const KEY = 'qt.subtitles.meta:';
const INDEX_KEY = 'qt.subtitles.meta.index';
const MAX_ENTRIES = 2000;
const mem = new Map<string, MetaEntry>();
let index: string[] | null = null;
let indexLoad: Promise<string[]> | null = null;
let indexTimer: ReturnType<typeof setTimeout> | null = null;

const keyOf = (r: Pick<SubRow, 'name' | 'identifier' | 'created' | 'updated'>) => `${KEY}${r.name}/${r.identifier}@${r.updated || r.created}`;

function loadIndex(): Promise<string[]> {
  if (index) return Promise.resolve(index);
  indexLoad ??= idb.get<string[]>(INDEX_KEY).then((v) => (index = Array.isArray(v) ? v : []));
  return indexLoad;
}

async function remember(key: string, e: MetaEntry): Promise<void> {
  mem.set(key, e);
  if (mem.size > 400) mem.delete(mem.keys().next().value as string);
  void idb.set(key, e);
  const list = await loadIndex();
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1);
  list.push(key);
  while (list.length > MAX_ENTRIES) void idb.del(list.shift()!);
  if (indexTimer) clearTimeout(indexTimer);
  indexTimer = setTimeout(() => void idb.set(INDEX_KEY, list), 1500);
}

/** An entry is kept while fresh: 10 minutes for a resource changed in the last hour (the node may lag). */
function fresh(r: Pick<SubRow, 'created' | 'updated'>, e: MetaEntry): boolean {
  const changed = r.updated || r.created || 0;
  if (Date.now() - changed < 3_600_000) return Date.now() - e.at < 600_000;
  return true;
}

/** The cached level-1 answer for a row, if there is a fresh one. */
export async function cachedMeta(r: SubRow): Promise<MetaEntry | null> {
  const key = keyOf(r);
  const m = mem.get(key) ?? (await idb.get<MetaEntry>(key));
  if (!m || !fresh(r, m)) return null;
  mem.set(key, m);
  return m;
}

/** /arbitrary/metadata for a row: `{ title, description, files }`, 'gone' for a deleted one, null on failure. */
export async function fetchMeta(r: SubRow): Promise<MetaEntry | null> {
  const hit = await cachedMeta(r);
  if (hit && (hit.meta || hit.gone)) return hit;
  try {
    const res = await request(`/arbitrary/metadata/FILE/${enc(r.name)}/${enc(r.identifier)}`, 15_000);
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: number } | null;
      if (err?.error === 1401 && r.updated) {
        const e: MetaEntry = { at: Date.now(), meta: null, gone: true };
        void remember(keyOf(r), e);
        return e;
      }
      return null;
    }
    const j = (await res.json()) as Meta & { files?: unknown };
    const meta: Meta = {
      title: typeof j.title === 'string' ? j.title : undefined,
      description: typeof j.description === 'string' ? j.description : undefined,
      tags: Array.isArray(j.tags) ? j.tags.filter((x): x is string => typeof x === 'string') : undefined,
      files: Array.isArray(j.files) ? j.files.filter((x): x is string => typeof x === 'string') : undefined,
    };
    const e: MetaEntry = { at: Date.now(), meta, script: mem.get(keyOf(r))?.script };
    void remember(keyOf(r), e);
    return e;
  } catch {
    return null;
  }
}

/** Keep the script found in a body with the row's metadata. */
export async function rememberScript(r: SubRow, script: string): Promise<void> {
  const key = keyOf(r);
  const e = mem.get(key) ?? (await idb.get<MetaEntry>(key)) ?? { at: Date.now(), meta: null };
  await remember(key, { ...e, script });
}

/** Run `fn` over `items`, `n` at a time, in order; stops starting new ones once `stop()` says so. */
export async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>, stop?: () => boolean): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length && !stop?.()) {
      const x = items[i++];
      await fn(x).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}
