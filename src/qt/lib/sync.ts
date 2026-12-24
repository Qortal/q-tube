// Subscriptions that follow the account to every device.
//
// One QDN resource per account, under its main name: DOCUMENT_PRIVATE `qtube_subscriptions_v1`,
// encrypted with Hub's ENCRYPT_DATA so only that account can read it. Every channel carries the
// time it was last changed, and unsubscribes stay as "off" entries, so merging two devices' lists
// takes the newer change per channel and nothing is lost when both changed.
//
// The original on-device list (`<address>/subscriptions` in the classic store) stays in step, so
// the classic Q-Tube on the same device sees the same subscriptions; changes it makes there are
// picked up on the next sync.

import { createStore, get, set } from 'idb-keyval';
import { create } from 'zustand';
import { enc, getText, HOST, qr, search, toBase64 } from './core';
import { buildStatus, currentSession, onSessionChange, status } from './service';
import { errorText, isHubDecline, toast } from './store';
import { nameGroups } from './subsOrder';

export const SYNC_SERVICE = 'DOCUMENT_PRIVATE';
export const SYNC_IDENTIFIER = 'qtube_subscriptions_v1';
const PUBLISH_DELAY = 3_000; // one Hub prompt for a burst of changes
const PULL_EVERY = 60_000;
const SIGNED_OUT = 'anonymous'; // the list made while no account is signed in
const MIGRATED_AT = 1; // classic-list entries with no history lose to any real change
const CONFIRM_WITHIN = 3 * 60_000; // a publish the node has not listed by then did not happen
const MISS_LIMIT = 6; // looks for a copy still on its way (about 3 minutes) before saying so

export interface SubEntry {
  name: string;
  on: boolean;
  at: number;
}
type Entries = Record<string, SubEntry>;

interface SyncDoc {
  v: 1;
  app: 'Q-Tube';
  updated: number;
  subs: Entries;
}

interface LocalState {
  entries: Entries;
  /** What QDN holds as far as this device knows: tells which local changes still need saving. */
  saved: Entries;
  /** The copy last read from QDN, and its timestamp. */
  remote: Entries;
  remoteStamp: number | null;
  /** The last copy this device published, until the node lists it (or it is clearly lost). */
  published: { at: number; entries: Entries } | null;
  lastSync: number | null;
}

interface LegacySub {
  userName: string;
  subscriberName: string;
}

export type SyncPhase = 'off' | 'idle' | 'pulling' | 'publishing' | 'waiting' | 'error';

/** What the Settings and Subscriptions pages show. */
export const useSync = create<{ phase: SyncPhase; name: string | null; pending: number; lastSync: number | null; error: string | null }>(() => ({
  phase: 'off',
  name: null,
  pending: 0,
  lastSync: null,
  error: null,
}));

const listeners = new Set<() => void>();
/** A pull changed the list: the pages hear of it once saveState has written it. */
let newsFromQdn = false;
/** Called when the subscription list changed (a pull brought news from another device). */
export function onSubscriptionsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// ---------------------------------------------------------------- helpers

// Its own database: Settings → "Clear cache" must not forget which changes are still unsaved.
const syncStore = createStore('qtube-sync-v1', 'kv');
// The classic Q-Tube's store, read and written here with errors kept (a failed write must not
// look like an unsubscribe on the next load).
const classicStore = createStore('jotai-qtube-store', 'settings');
const key = (name: string) => name.trim().toLowerCase();
const classicKey = (address: string) => `${address}/subscriptions`;

function syncName(): string | null {
  const s = currentSession();
  return s ? s.primaryName || s.names[0] || null : null;
}

/** The newer of two entries; on a tie the one that is "on" (an add beats a remove made at the same moment). */
function newer(a: SubEntry | undefined, b: SubEntry | undefined): SubEntry | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return a.on ? a : b;
}

export function mergeEntries(...lists: Entries[]): Entries {
  const out: Entries = {};
  for (const list of lists) for (const [k, e] of Object.entries(list)) out[k] = newer(out[k], e)!;
  return out;
}

/** Changes on this device that QDN does not have yet (an "off" QDN never had is not one). */
function pendingCount(st: LocalState): number {
  return Object.entries(st.entries).filter(([k, e]) => {
    const s = st.saved[k];
    return s ? s.at !== e.at || s.on !== e.on : e.on;
  }).length;
}

function cleanEntries(raw: unknown): Entries {
  const out: Entries = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const e of Object.values(raw as Record<string, unknown>)) {
    const x = e as Partial<SubEntry> | null;
    if (!x || typeof x.name !== 'string' || !x.name.trim() || typeof x.at !== 'number' || !Number.isFinite(x.at)) continue;
    const k = key(x.name);
    out[k] = newer(out[k], { name: x.name.trim(), on: x.on !== false, at: x.at })!;
  }
  return out;
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const activeNames = (entries: Entries) =>
  Object.values(entries)
    .filter((e) => e.on)
    .map((e) => key(e.name))
    .sort()
    .join('\n');

// ---------------------------------------------------------------- local state

async function loadState(address: string): Promise<LocalState> {
  // A failed read stops the job (an unreadable record is not a first run).
  const stored = await get<Partial<LocalState>>(`sync:${address}`, syncStore);
  const st: LocalState = { entries: {}, saved: {}, remote: {}, remoteStamp: null, published: null, lastSync: null, ...stored };
  const classic = await get<LegacySub[]>(classicKey(address), classicStore).catch(() => undefined);
  if (!Array.isArray(classic)) return st;
  // Adopt what the classic list says: all of it the first time, and later what the classic
  // Q-Tube changed there since (one or two channels at a time, the way people use it).
  const inClassic = new Map(classic.filter((s) => s?.subscriberName).map((s) => [key(s.subscriberName), s.subscriberName.trim()]));
  const now = Date.now();
  const added = [...inClassic].filter(([k]) => !st.entries[k]?.on);
  const removed = Object.entries(st.entries).filter(([k, e]) => e.on && !inClassic.has(k));
  if (!stored) {
    for (const [k, name] of added) st.entries[k] = { name, on: true, at: MIGRATED_AT };
    return st;
  }
  // Many differences at once mean an old copy of the list (another tab that loaded it before
  // this app wrote it): keep ours, and the next save rewrites it.
  const readded = added.filter(([k]) => st.entries[k]).length;
  if (removed.length > 2 || readded > 2) return st;
  for (const [k, name] of added) st.entries[k] = { name: st.entries[k]?.name || name, on: true, at: Math.max(now, (st.entries[k]?.at ?? 0) + 1) };
  for (const [k, e] of removed) st.entries[k] = { ...e, on: false, at: Math.max(now, e.at + 1) };
  return st;
}

async function saveState(address: string, st: LocalState): Promise<void> {
  // The classic list first: if the page dies between the two writes, the next load reads the
  // change back from it instead of undoing it.
  const prev = await get<LegacySub[]>(classicKey(address), classicStore).catch(() => undefined);
  const userName = syncName() || '';
  const byKey = new Map((Array.isArray(prev) ? prev : []).filter((s) => s?.subscriberName).map((s) => [key(s.subscriberName), s]));
  const next: LegacySub[] = [];
  for (const [k, e] of Object.entries(st.entries)) if (e.on) next.push(byKey.get(k) ?? { userName, subscriberName: e.name });
  await set(classicKey(address), next, classicStore);
  await set(`sync:${address}`, st, syncStore);
  if (newsFromQdn) {
    newsFromQdn = false;
    listeners.forEach((l) => l());
  }
  if (currentSession()?.address === address) useSync.setState({ pending: syncName() ? pendingCount(st) : 0, lastSync: st.lastSync });
}

// ---------------------------------------------------------------- one job at a time

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------- QDN

/** Copies under the account's names, newest first. */
async function findRemote(names: string[]): Promise<{ name: string; stamp: number }[]> {
  if (!names.length) return [];
  // An account with a few hundred names: one search address for all of them is too long for the
  // node, which then answers nothing the app can read ("Failed to fetch"). One search per group.
  const pages = await Promise.all(
    nameGroups(names).map((group) => search({ service: SYNC_SERVICE, identifier: SYNC_IDENTIFIER, name: group, exactmatchnames: true, limit: 20 })),
  );
  return pages
    .flat()
    .filter((r) => r.identifier === SYNC_IDENTIFIER && names.some((n) => key(n) === key(r.name)))
    .map((r) => ({ name: r.name, stamp: r.updated ?? r.created }))
    .sort((a, b) => b.stamp - a.stamp);
}

class Unreadable extends Error {}
/** Copies that are not this account's (a name bought with someone else's list on it). */
const unreadable = new Set<string>();

/** Read and decrypt a copy; null while the node is still fetching it. */
async function readRemote(name: string): Promise<Entries | null> {
  const s = await status(SYNC_SERVICE, name, SYNC_IDENTIFIER, false);
  if (s.status === 'NOT_PUBLISHED') throw new Unreadable('gone');
  if (s.status !== 'READY') {
    void buildStatus(SYNC_SERVICE, name, SYNC_IDENTIFIER).catch(() => undefined);
    return null;
  }
  const encrypted = (await getText(`/arbitrary/${SYNC_SERVICE}/${enc(name)}/${SYNC_IDENTIFIER}?encoding=base64`))?.trim();
  if (!encrypted) return null;
  try {
    const plain = await qr<string>({ action: 'DECRYPT_DATA', encryptedData: encrypted });
    const doc = JSON.parse(decodeBase64Utf8(String(plain))) as Partial<SyncDoc>;
    return cleanEntries(doc?.subs);
  } catch (e) {
    if (isHubDecline(e)) throw e;
    throw new Unreadable(errorText(e));
  }
}

async function publishEntries(name: string, entries: Entries): Promise<void> {
  const doc: SyncDoc = { v: 1, app: 'Q-Tube', updated: Date.now(), subs: entries };
  const encrypted = await qr<string>({ action: 'ENCRYPT_DATA', data64: toBase64(JSON.stringify(doc)) });
  if (typeof encrypted !== 'string' || !encrypted) throw new Error(`${HOST} could not encrypt your subscriptions.`);
  await qr({ action: 'PUBLISH_QDN_RESOURCE', service: SYNC_SERVICE, name, identifier: SYNC_IDENTIFIER, data64: encrypted, filename: 'subscriptions.dat' });
}

let retryTimer: number | undefined;
let retryDelay = 5_000;
let misses = 0;
/** A save waited for another device's copy: do it once that copy is in. */
let pushAfterPull = false;

/** Bring in changes made on other devices. 'waiting' while the node is still fetching the newest copy. */
async function pullInto(st: LocalState, address: string): Promise<'ok' | 'waiting'> {
  const s = currentSession();
  if (!s || s.address !== address) return 'ok';
  for (const copy of await findRemote(s.names)) {
    if (copy.stamp === st.remoteStamp) break; // the one already read
    const id = `${copy.name}/${copy.stamp}`;
    if (unreadable.has(id)) continue;
    let entries: Entries | null;
    try {
      entries = await readRemote(copy.name);
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      unreadable.add(id);
      continue;
    }
    if (!entries) {
      misses++;
      window.clearTimeout(retryTimer);
      if (misses < MISS_LIMIT) retryTimer = window.setTimeout(() => void pull(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, PULL_EVERY);
      return 'waiting';
    }
    const before = activeNames(st.entries);
    st.entries = mergeEntries(st.entries, entries);
    st.remote = entries;
    st.remoteStamp = copy.stamp;
    if (before !== activeNames(st.entries)) newsFromQdn = true;
    break;
  }
  misses = 0;
  retryDelay = 5_000;
  const now = Date.now();
  // QDN has this device's last publish (or something newer), or it never got there.
  if (st.published && ((st.remoteStamp ?? 0) >= st.published.at || now - st.published.at > CONFIRM_WITHIN)) st.published = null;
  st.saved = st.published ? mergeEntries(st.remote, st.published.entries) : { ...st.remote };
  st.lastSync = now;
  return 'ok';
}

const waitingState = () =>
  misses >= MISS_LIMIT
    ? { phase: 'error' as const, error: 'Your list saved from another device has not reached this node yet. Sync now saves this device’s list anyway.' }
    : { phase: 'waiting' as const, error: null };

// ---------------------------------------------------------------- public API

/** Read from QDN and merge (no Hub prompt). */
export function pull(): Promise<void> {
  return serial(async () => {
    const s = currentSession();
    const name = syncName();
    if (!s || !name) {
      useSync.setState({ phase: 'off', name: null });
      return;
    }
    if (useSync.getState().phase !== 'error') useSync.setState({ phase: 'pulling', name, error: null });
    try {
      const st = await loadState(s.address);
      const r = await pullInto(st, s.address);
      await saveState(s.address, st);
      if (r === 'waiting') {
        useSync.setState(waitingState());
        return;
      }
      useSync.setState({ phase: 'idle', error: null });
      if (pushAfterPull) {
        pushAfterPull = false;
        window.setTimeout(() => void push().catch(() => undefined), 0);
      }
    } catch (e) {
      useSync.setState({ phase: 'error', error: errorText(e) });
    }
  });
}

let publishing = false;
let again = false;

/**
 * Save local changes to QDN, merging another device's first. Hub asks to confirm; the lock is
 * not held meanwhile, so subscribing goes on while the prompt is open. `force` saves even when
 * the newest copy cannot be read yet (only after it has been looked for a while).
 */
export async function push(force = false): Promise<void> {
  if (publishing) {
    again = true;
    return;
  }
  const plan = await serial(async () => {
    const s = currentSession();
    const name = syncName();
    if (!s || !name) return null;
    useSync.setState({ phase: 'publishing', name, error: null });
    try {
      const st = await loadState(s.address);
      const r = await pullInto(st, s.address);
      await saveState(s.address, st);
      if (r === 'waiting' && !force) {
        // A copy still on its way would be overwritten without its changes: save once it is in.
        pushAfterPull = true;
        useSync.setState(waitingState());
        return null;
      }
      if (!pendingCount(st)) {
        useSync.setState({ phase: 'idle' });
        return null;
      }
      return { address: s.address, name, entries: { ...st.entries } };
    } catch (e) {
      useSync.setState({ phase: 'error', error: errorText(e) });
      throw e;
    }
  });
  if (!plan) return;
  publishing = true;
  try {
    const startedAt = Date.now(); // before Hub signs, so the node's timestamp for it is never earlier
    try {
      await publishEntries(plan.name, plan.entries);
    } catch (e) {
      again = false;
      if (isHubDecline(e)) {
        useSync.setState({ phase: 'idle', error: null });
        return;
      }
      useSync.setState({ phase: 'error', error: errorText(e) });
      throw e;
    }
    await serial(async () => {
      const st = await loadState(plan.address);
      st.published = { at: startedAt, entries: plan.entries };
      st.saved = mergeEntries(st.saved, plan.entries);
      st.lastSync = Date.now();
      await saveState(plan.address, st);
    });
    useSync.setState({ phase: 'idle', error: null });
  } finally {
    publishing = false;
  }
  if (again) {
    again = false;
    schedulePush();
  }
}

let publishTimer: number | undefined;
function schedulePush() {
  window.clearTimeout(publishTimer);
  publishTimer = window.setTimeout(() => void push().catch((e) => toast.fail('Could not save your subscriptions to QDN', e)), PUBLISH_DELAY);
}

/** Subscribe or unsubscribe on this device now (several channels at once for an import); saved to QDN a moment later. */
export async function setSubscribed(names: string | string[], on: boolean): Promise<string[]> {
  const s = currentSession();
  const address = s?.address || SIGNED_OUT;
  const list = await serial(async () => {
    const st = await loadState(address);
    const now = Date.now();
    for (const name of Array.isArray(names) ? names : [names]) {
      const k = key(name);
      if (!k) continue;
      st.entries[k] = { name: st.entries[k]?.name || name.trim(), on, at: Math.max(now, (st.entries[k]?.at ?? 0) + 1) };
    }
    await saveState(address, st);
    return Object.values(st.entries)
      .filter((e) => e.on)
      .map((e) => e.name);
  });
  if (s && syncName()) schedulePush();
  return list;
}

/** "Sync now": read, merge, and save whatever this device has that QDN does not. */
export async function syncNow(): Promise<void> {
  window.clearTimeout(publishTimer);
  await push(misses >= MISS_LIMIT);
}

/**
 * Channels subscribed to while signed out join the list of the account that signs in, except those
 * it knows already (also as unsubscribed). Saved on this device only: Hub is not asked to publish
 * at sign-in, they go to QDN with the next change or Sync now.
 */
function adoptSignedOut(): Promise<void> {
  return serial(async () => {
    const address = currentSession()?.address;
    if (!address) return;
    const own = Object.entries((await loadState(SIGNED_OUT)).entries).filter(([, e]) => e.on);
    if (!own.length) return;
    const st = await loadState(address);
    if (currentSession()?.address !== address) return;
    for (const [k, e] of own) st.entries[k] ??= e;
    await saveState(address, st);
    await saveState(SIGNED_OUT, { entries: {}, saved: {}, remote: {}, remoteStamp: null, published: null, lastSync: null });
    listeners.forEach((l) => l());
  });
}

// ---------------------------------------------------------------- automatic pulls

let lastPullAt = 0;
function autoPull(force = false) {
  if (!currentSession() || document.hidden) return;
  if (!force && Date.now() - lastPullAt < PULL_EVERY - 2_000) return;
  lastPullAt = Date.now();
  void pull();
}

let started = false;
/** Pull after sign-in, when the app comes back into view, and once a minute while it is open. */
export function startSync(): void {
  if (started) return;
  started = true;
  onSessionChange(() => {
    window.clearTimeout(retryTimer);
    window.clearTimeout(publishTimer);
    misses = 0;
    pushAfterPull = false;
    useSync.setState({ phase: syncName() ? 'idle' : 'off', name: syncName(), pending: 0, error: null });
    void adoptSignedOut().catch(() => undefined);
    autoPull(true);
  });
  document.addEventListener('visibilitychange', () => autoPull());
  window.setInterval(() => autoPull(), PULL_EVERY);
  void adoptSignedOut().catch(() => undefined);
  autoPull(true);
}
