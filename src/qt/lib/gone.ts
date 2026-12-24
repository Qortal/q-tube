// The videos, Revs and titles this device knows were deleted by their publisher, so that no list
// shows them. Learnt at no cost from every search answer (a deleted listing's row is a few bytes,
// goneRules.ts), from bodies that are the placeholder, and from your own deletions; kept in
// IndexedDB. Lists made on this device (history, Watch later, playlists, Trending's week, Super
// Likes, notifications) have no row of their own: their cards ask for theirs (`check`, one small
// search, at most once an hour, only for a listing no answer showed within the hour); the first
// screenful of such a list waits a moment for it (`useChecked`), and a card further down shows once
// it is answered (`useHold`), so a card does not show and then go. Cards of the feeds and searches
// never ask: their rows came with them. A listing that is only slow, missing or not fetched yet is
// never taken for deleted.
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { addRowObserver, idb, search, type SearchRow } from './core';
import { goneKey, goneKindOf, listingId, rowSaysLive, rowStamp, rowVerdict, type GoneKind } from './goneRules';

export interface GoneMark {
  /** The name as the node or the list had it. */
  name: string;
  /** The listing's id (a video's `…_metadata`). */
  id: string;
  kind: GoneKind;
  /** When it was deleted: the node's time for a row, this device's for a body or your own deletion. */
  at: number;
}

const MARKS_KEY = 'gone-v1';
const LIVE_KEY = 'gone-live-v1';
const MARKS_MAX = 4000;
const LIVE_KEPT = 3000;
/** How long a listing found live is trusted before a card of it asks again. */
export const CHECK_TTL = 60 * 60_000;
/** Found live within this: kept between visits, and a list waits only a moment for its check. */
const RECENT = 24 * 60 * 60_000;
/** The longest a list or a card waits for its check: found live within the day, or not. */
const WAIT_SEEN = 400;
const WAIT_UNSEEN = 1500;

const marks = new Map<string, GoneMark>();
/** Found live (a search row, or a check), and when: oldest first. */
const live = new Map<string, number>();

/** A new number each time a listing is found deleted (or published again): lists filter again. */
export const useGoneStore = create<{ v: number }>(() => ({ v: 0 }));
const bump = () => useGoneStore.setState((s) => ({ v: s.v + 1 }));

const listeners = new Set<(marks: GoneMark[]) => void>();
/**
 * Told of the listings newly found deleted, to drop what this device keeps of them: together, a
 * moment after they were found (one search answer can hold many), each listing once. The lists
 * themselves leave them out at once (useGoneStore).
 */
export function onGone(fn: (marks: GoneMark[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveAt = 0;
/** Kept on this device: soon after a listing is found deleted, at most every 20 s for what was found live. */
function save(soon = true): void {
  const delay = soon ? 1500 : 20_000;
  const at = Date.now() + delay;
  if (saveTimer && saveAt <= at) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveAt = at;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const list = [...marks.values()].sort((a, b) => b.at - a.at).slice(0, MARKS_MAX);
    const now = Date.now();
    const fresh = [...live].filter(([, at]) => now - at < RECENT).slice(-LIVE_KEPT);
    try {
      void idb.set(MARKS_KEY, list);
      void idb.set(LIVE_KEY, fresh);
    } catch {
      /* no storage here: kept for this visit only */
    }
  }, delay);
}

let loaded = false;
/** Resolves once what an earlier visit learnt is back (a few milliseconds after start). */
export const goneReady: Promise<void> = Promise.resolve()
  .then(() => Promise.all([idb.get<GoneMark[]>(MARKS_KEY), idb.get<[string, number][]>(LIVE_KEY)]))
  .then(([kept, seen]) => {
    // What this visit learnt before they were read is newer: it stays. (A listing published again
    // since is let go by the next row of it.)
    for (const m of Array.isArray(kept) ? kept : []) {
      if (!m || typeof m.name !== 'string' || typeof m.id !== 'string' || typeof m.at !== 'number') continue;
      const k = goneKey(m.name, m.id);
      if (marks.has(k)) continue;
      marks.set(k, m);
      live.delete(k);
    }
    const now = Date.now();
    const back = (Array.isArray(seen) ? seen : []).filter(([k, at]) => typeof k === 'string' && typeof at === 'number' && now - at < RECENT && !marks.has(k) && !live.has(k));
    if (back.length) {
      const after = [...live];
      live.clear();
      for (const [k, at] of [...back, ...after]) live.set(k, at);
    }
  })
  .catch(() => undefined)
  .then(() => {
    loaded = true;
    bump();
  });

let told: GoneMark[] = [];
let tellTimer: ReturnType<typeof setTimeout> | null = null;
const tell = (m: GoneMark) => {
  told.push(m);
  tellTimer ??= setTimeout(() => {
    tellTimer = null;
    const batch = told;
    told = [];
    for (const fn of listeners) {
      try {
        fn(batch);
      } catch {
        /* one cache failing to let go never stops the others */
      }
    }
  }, 100);
};

/** Deleted by its publisher, as far as this device knows. */
export function isGone(name: string, id: string): boolean {
  return marks.size > 0 && marks.has(goneKey(name, id));
}

/** What is known of it (null: not known to be deleted). */
export const goneMark = (name: string, id: string): GoneMark | null => marks.get(goneKey(name, id)) ?? null;

/**
 * It was deleted (`at`: when; your own deletion and a placeholder body use now). A later mark
 * only moves the time on; the caches are told once.
 */
export function markGone(name: string, id: string, at = Date.now(), kind?: GoneKind): void {
  if (!name || !id) return;
  const lid = listingId(id);
  const k = goneKey(name, lid);
  const was = marks.get(k);
  if (was && was.at >= at) return;
  const m: GoneMark = { name: name.trim(), id: lid, kind: kind ?? was?.kind ?? goneKindOf({ identifier: lid }) ?? 'video', at };
  marks.set(k, m);
  live.delete(k);
  if (marks.size > MARKS_MAX + 200) {
    const old = [...marks.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, marks.size - MARKS_MAX);
    for (const [ok] of old) marks.delete(ok);
  }
  save();
  bump();
  if (!was) tell(m);
}

/** Published again since it was deleted: it may show again. */
function unmark(k: string): void {
  if (!marks.delete(k)) return;
  save();
  bump();
}

/** Published again from this device (the node can still list the placeholder for a while). */
export function clearGone(name: string, id: string): void {
  if (name && id) unmark(goneKey(name, id));
}

function seenLive(k: string, at: number): void {
  live.delete(k);
  live.set(k, at);
  if (live.size > LIVE_KEPT * 4) for (const old of [...live.keys()].slice(0, LIVE_KEPT)) live.delete(old);
}

/** Every search answer: a deleted listing's row is the placeholder's few bytes. */
export function learnFromRows(rows: readonly SearchRow[]): void {
  let now = 0;
  let any = false;
  for (const r of rows) {
    if (!r || typeof r.identifier !== 'string' || typeof r.name !== 'string') continue;
    const kind = goneKindOf(r);
    if (!kind) continue;
    const k = goneKey(r.name, r.identifier);
    const was = marks.get(k);
    const verdict = rowVerdict(r, was);
    if (verdict === 'gone') markGone(r.name, r.identifier, rowStamp(r), kind);
    else if (verdict === 'back') unmark(k);
    if (verdict !== 'gone' && rowSaysLive(r) && !marks.has(k)) {
      seenLive(k, (now ||= Date.now()));
      any = true;
    }
  }
  if (any) save(false);
}
addRowObserver(learnFromRows);

// ---------------------------------------------------------------- lists made on this device

/** Not known either way for the last hour: a card of it asks the node. */
export function needsCheck(name: string, id: string): boolean {
  if (!name || !id) return false;
  const k = goneKey(name, id);
  if (marks.has(k)) return false;
  const at = live.get(k);
  return !(at && Date.now() - at < CHECK_TTL);
}

const checking = new Map<string, { at: number; p: Promise<void> }>();
/**
 * Asks the node for the listing's row (one small search of its own lane): the row tells whether it
 * was deleted. No row at all (not on this node yet) or no answer: not deleted. Only when no answer
 * showed it within the hour, unless `force` (what Autoplay is about to play).
 */
export function check(name: string, id: string, opts: { force?: boolean } = {}): Promise<void> {
  if (!name || !id) return Promise.resolve();
  const lid = listingId(id);
  const k = goneKey(name, lid);
  const due = () => !marks.has(k) && (opts.force || needsCheck(name, lid));
  if (!due()) return Promise.resolve();
  let c = checking.get(k);
  if (!c) {
    const service = /^qtube_playlist_/.test(lid) ? 'PLAYLIST' : 'DOCUMENT';
    const p = goneReady
      .then(() => (due() ? search({ service, name: name.trim(), identifier: lid, exactmatchnames: true, limit: 5 }, { lane: 'check' }) : null))
      .then((rows) => {
        // The rows went through learnFromRows. Nothing found: asked again in an hour.
        if (rows && !marks.has(k)) seenLive(k, Date.now());
        if (rows) save(false);
      })
      .catch(() => undefined)
      .finally(() => checking.delete(k));
    c = { at: Date.now(), p };
    checking.set(k, c);
  }
  return c.p;
}

/** The longest a list or a card waits for this listing's check (0: it does not wait). */
function waitFor(name: string, id: string): number {
  if (!loaded) return WAIT_UNSEEN;
  if (!needsCheck(name, id)) return 0;
  const seen = live.get(goneKey(name, id));
  return seen && Date.now() - seen < RECENT ? WAIT_SEEN : WAIT_UNSEEN;
}

/** What is left of that wait, counted from when its check started (now, if it has not). */
function waitLeft(name: string, id: string): number {
  const most = waitFor(name, id);
  if (!most) return 0;
  const since = checking.get(goneKey(name, id))?.at ?? Date.now();
  return Math.max(0, most - (Date.now() - since));
}

/** A list's filter that changes when a listing is found deleted (for useMemo and react-query's `select`). */
export function useKeep(): (name: string, id: string) => boolean {
  const v = useGoneStore((s) => s.v);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (name: string, id: string) => !isGone(name, id), [v]);
}

/** Re-renders when a listing is found deleted; true when this one is. */
export function useIsGone(name: string | null | undefined, id: string | null | undefined): boolean {
  return useGoneStore(() => Boolean(name && id && isGone(name, id)));
}

/**
 * The first screenful of a list made on this device (a row on Home, History, Saved, Trending):
 * false while the first `n` of `items` are asked about, so the list shows once, without the
 * deleted ones. It waits at most a moment (less for listings found live within the day). Once true
 * it stays true; what comes later is asked about by its own card.
 */
export function useChecked(items: readonly { name: string; metadataId: string }[] | undefined, n: number): boolean {
  useGoneStore((s) => s.v);
  const has = Boolean(items);
  const [done, setDone] = useState(false);
  // The wait counts from the first time there was something to ask about, not from each change.
  const [since] = useState(() => ({ at: 0 }));
  const first = items ? items.slice(0, n) : [];
  const unknown = !loaded || first.some((x) => needsCheck(x.name, x.metadataId));
  // Counted from `since` below: the longest any of them may take.
  const wait = first.reduce((most, x) => Math.max(most, waitFor(x.name, x.metadataId)), loaded ? 0 : WAIT_UNSEEN);
  const sig = has && !done && unknown ? first.map((x) => `${x.name}\t${x.metadataId}`).join('\n') : '';
  useEffect(() => {
    if (!sig) return;
    let on = true;
    const end = () => on && setDone(true);
    since.at ||= Date.now();
    const t = setTimeout(end, Math.max(0, since.at + wait - Date.now()));
    const list = sig.split('\n').map((s) => {
      const [name, id] = s.split('\t');
      return { name, id };
    });
    void goneReady.then(() => Promise.all(list.map((x) => check(x.name, x.id)))).then(end);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [sig, wait, since]);
  return done || (has && !unknown);
}

/**
 * A card of a list made on this device, once it comes near the screen: asks about its listing, and
 * is true while the answer is awaited (at most a moment), so a picture or title kept from an earlier
 * visit does not show and then go. A check a list already waited for is not waited for again.
 */
export function useHold(name: string, id: string, shown: boolean): boolean {
  const key = `${name}\t${id}`;
  const ask = shown && Boolean(name && id) && (!loaded || needsCheck(name, id));
  const left = ask ? waitLeft(name, id) : 0;
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    if (!ask) return;
    let on = true;
    const end = () => on && setAnswered(key);
    const p = goneReady.then(() => check(name, id));
    const t = setTimeout(end, waitLeft(name, id));
    void p.then(end);
    return () => {
      on = false;
      clearTimeout(t);
    };
    // `left` is read once, when the card asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, key]);
  return ask && left > 0 && answered !== key;
}

/** For a card made from a list on this device: asks once about its listing when it shows. */
export function useCheckWhenShown(name: string, id: string, shown: boolean): void {
  useEffect(() => {
    if (shown && name && id && needsCheck(name, id)) void check(name, id);
  }, [name, id, shown]);
}

/** A video (or Rev, or title) its publisher deleted: shown as such, never retried. */
export class GoneError extends Error {
  constructor(message = 'This video was deleted by its publisher.') {
    super(message);
    this.name = 'GoneError';
  }
}
export const isGoneError = (e: unknown): e is GoneError => e instanceof GoneError;
