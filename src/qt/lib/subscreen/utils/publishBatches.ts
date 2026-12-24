// Ported from Subscreen src/utils/publishBatches.ts @ ee4455e; keep in step with it.
import { nodeFetch } from '../../nodeFetch.ts';
// Core refuses an account's 26th unconfirmed transaction and Hub does not split a
// PUBLISH_MULTIPLE batch (guide 7.7): publish at most 20 resources per call, wait for
// a block between calls, and keep the index (playlist / credits) in the last batch.

export const MAX_UNCONFIRMED = 25;
export const PER_BATCH = 20;
/** QDN fee per published resource (one ARBITRARY transaction each). */
export const QORT_PER_RESOURCE = 0.01;

/**
 * Packs groups greedily into batches of at most `size` resources without splitting
 * a group. Group order is kept, so the last group always lands in the last batch.
 */
export function packBatches<T>(groups: T[][], size = PER_BATCH): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  for (const group of groups) {
    if (!group.length) continue;
    if (current.length && current.length + group.length > size) {
      batches.push(current);
      current = [];
    }
    current = [...current, ...group];
  }
  if (current.length) batches.push(current);
  return batches;
}

export function formatQort(amount: number) {
  return amount.toFixed(2);
}

/** Unconfirmed non-chat transactions by this public key, or null when unknown. */
export async function unconfirmedCount(publicKey: string): Promise<number | null> {
  try {
    const response = await nodeFetch(
      `/transactions/unconfirmed?creator=${encodeURIComponent(publicKey)}&limit=100`
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return null;
    return rows.filter((row) => (row as { type?: unknown })?.type !== 'CHAT').length;
  } catch {
    return null;
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Resolves true once `needed` more transactions fit under the unconfirmed limit (or when
 * the count cannot be read), false when cancelled or after `timeoutMs` (10 minutes).
 * `onWait` is called once, the first time it has to wait.
 */
export async function waitForRoom(
  publicKey: string,
  needed: number,
  options?: { onWait?: () => void; signal?: { cancelled: boolean }; timeoutMs?: number }
): Promise<boolean> {
  const max = MAX_UNCONFIRMED - Math.min(needed, MAX_UNCONFIRMED);
  const until = Date.now() + (options?.timeoutMs ?? 10 * 60_000);
  let announced = false;
  while (!options?.signal?.cancelled && Date.now() < until) {
    const count = await unconfirmedCount(publicKey);
    if (options?.signal?.cancelled) return false;
    if (count === null || count <= max) return true;
    if (!announced) {
      announced = true;
      options?.onWait?.();
    }
    await waitOrCancel(document.visibilityState === 'hidden' ? 30_000 : 10_000, options?.signal);
  }
  return false;
}

/** Sleeps `ms`, waking early (checked every second) once `signal` is cancelled. */
async function waitOrCancel(ms: number, signal?: { cancelled: boolean }) {
  const until = Date.now() + ms;
  while (Date.now() < until && !signal?.cancelled) {
    await wait(Math.min(1000, until - Date.now()));
  }
}

/** Spendable QORT balance (public, no dialog), or null when it cannot be read. */
export async function loadQortBalance(address: string): Promise<number | null> {
  try {
    const response = await nodeFetch(`/addresses/balance/${encodeURIComponent(address)}`);
    if (!response.ok) return null;
    const value = Number(await response.json());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

let publicNode: Promise<boolean> | null = null;

/** IS_USING_PUBLIC_NODE (no dialog), asked once per page load; false when unknown. */
export function isUsingPublicNode(): Promise<boolean> {
  if (typeof qortalRequestWithTimeout !== 'function') return Promise.resolve(false);
  publicNode ??= qortalRequestWithTimeout({ action: 'IS_USING_PUBLIC_NODE' }, 5000)
    .then((value) => value === true)
    .catch(() => false);
  return publicNode;
}

/** Hub's per-file publish cap: 2 GB, 500 MB on a public node (guide 10.6). */
export const MAX_FILE_BYTES = 2 * 1024 ** 3;
export const PUBLIC_NODE_MAX_FILE_BYTES = 500 * 1024 ** 2;
