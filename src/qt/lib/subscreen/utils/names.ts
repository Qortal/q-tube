// Ported from Subscreen src/utils/names.ts @ ee4455e; keep in step with it.
import { nodeFetch } from '../../nodeFetch.ts';
import { isQortalAvailable } from './qdn';

export interface AccountName {
  name: string;
  owner?: string;
}

function asNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const row of value) {
    if (typeof row === 'string' && row.trim()) {
      names.push(row.trim());
      continue;
    }
    if (row && typeof row === 'object' && typeof (row as AccountName).name === 'string') {
      const name = (row as AccountName).name.trim();
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}

function registeredName(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const name = (value as AccountName).name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/** `Qabcd…wxyz` for accounts shown without a name (guide 5.3). */
export function shortAddress(address: string) {
  return address.length > 12 ? `${address.slice(0, 5)}…${address.slice(-4)}` : address;
}

const resolvedNames = new Map<string, string | null>();
const pendingNames = new Map<string, Promise<string | null>>();

function rememberResolved(key: string, name: string | null) {
  resolvedNames.set(key, name);
  if (name) resolvedNames.set(name.toLowerCase(), name);
}

export async function searchQortalNames(query: string, limit = 12): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const response = await nodeFetch(
      `/names/search?query=${encodeURIComponent(trimmed)}&prefix=true&limit=${limit}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!response.ok) return [];
    return asNames(await response.json());
  } catch {
    return [];
  }
}

export async function resolveQortalName(
  displayName?: string | null
): Promise<string | null> {
  const trimmed = displayName?.trim() ?? '';
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  if (resolvedNames.has(key)) return resolvedNames.get(key) ?? null;
  const inflight = pendingNames.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const exact = await nodeFetch(`/names/${encodeURIComponent(trimmed)}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (exact.ok) {
        const name = registeredName(await exact.json()) || trimmed;
        rememberResolved(key, name);
        return name;
      }
    } catch {
      // Fall through to a prefix search for a case-insensitive exact match.
    }

    try {
      const match =
        (await searchQortalNames(trimmed, 20)).find(
          (name) => name.toLowerCase() === key
        ) ?? null;
      rememberResolved(key, match);
      return match;
    } catch {
      rememberResolved(key, null);
      return null;
    }
  })().finally(() => {
    pendingNames.delete(key);
  });

  pendingNames.set(key, task);
  return task;
}

const accountNames = new Map<string, Promise<string[]>>();

async function fetchAccountNames(address: string): Promise<string[] | null> {
  try {
    const response = await nodeFetch(`/names/address/${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok) return asNames(await response.json());
  } catch {
    // Fall through to qortalRequest only when HTTP cannot be used.
  }
  if (!isQortalAvailable()) return null;
  try {
    const result = await qortalRequest({
      action: 'GET_ACCOUNT_NAMES',
      address,
      limit: 50,
    });
    return asNames(result);
  } catch {
    return null;
  }
}

/** Names owned by an account. Merged while in flight and cached for the session. */
export async function loadAccountNames(address: string): Promise<string[]> {
  if (!address) return [];
  const cached = accountNames.get(address);
  if (cached) return cached;
  const task = fetchAccountNames(address).then((names) => {
    // Remember successes only; a failed lookup is retried next time.
    if (names === null) accountNames.delete(address);
    return names ?? [];
  });
  accountNames.set(address, task);
  return task;
}

/** Drop the cached name list, e.g. after the user registers a new name. */
export function forgetAccountNames(address: string) {
  accountNames.delete(address);
}

/** Core's primary name for an address ('' when none). Not names[0] (guide 5.2). */
export async function loadPrimaryName(address: string): Promise<string> {
  if (!address) return '';
  try {
    const response = await nodeFetch(`/names/primary/${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return '';
    return registeredName(await response.json()) ?? '';
  } catch {
    return '';
  }
}

const PREFERRED_NAME_PREFIX = 'subscreen.preferredName.';
const LEGACY_PREFERRED_NAME_KEY = 'subscreen.preferredName';

/**
 * The publishing name the user last picked for this address. Migrates the old
 * single key when it belongs to this account's names.
 */
export function readPreferredName(address: string, owned: string[] = []): string {
  try {
    const stored = localStorage.getItem(PREFERRED_NAME_PREFIX + address);
    if (stored) return stored;
    const legacy = localStorage.getItem(LEGACY_PREFERRED_NAME_KEY);
    if (legacy && owned.includes(legacy)) {
      localStorage.setItem(PREFERRED_NAME_PREFIX + address, legacy);
      localStorage.removeItem(LEGACY_PREFERRED_NAME_KEY);
      return legacy;
    }
  } catch {
    // Storage blocked: fall back to the primary name.
  }
  return '';
}

export function writePreferredName(address: string, name: string) {
  try {
    localStorage.setItem(PREFERRED_NAME_PREFIX + address, name);
  } catch {
    // Storage blocked: the choice lasts for this session only.
  }
}
