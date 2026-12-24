// The saves still running, kept on this device so they go on by themselves the next time Q-Tube
// opens, when it was closed (or loaded again) in the middle of one. The page that runs one holds a
// lock of it, which the browser lets go of the moment the page is gone, however it ended. Each is
// also marked every few seconds, for browsers without locks: there a page takes over only what no
// page has marked for a while, or what its page let go of when it closed. So two open Q-Tubes never
// save the same video twice.
// Imports nothing the browser adds, so it can be tested on its own.
import type { SaveTarget } from './saveNotes.ts';

export interface RunningSave {
  id: string;
  target: SaveTarget;
  /** When it was started. */
  at: number;
  /** wait: the node gathers the file; fetch: it is read; save: the host was asked to save it. */
  stage: string;
}

interface Kept extends RunningSave {
  /** Last marked by its page (0: let go of). */
  beat: number;
}

const KEY = 'qt.saves.running.v1';
const BEAT_MS = 10_000;
/** Not marked for this long: its page is gone. (A page out of sight may be let run once a minute only.) */
const GONE_MS = 150_000;
/** Marked this lately, its page may only be about to hold it. */
const JUST_MS = 3000;
const LOCK = 'qt.save.';
/** Older ones are not taken up again. */
const KEEP_MS = 3 * 24 * 3600_000;

const mine = new Set<string>();
/** What lets go of the locks this page holds. */
const locks = new Map<string, () => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** This page runs it, for as long as it lives. */
function take(id: string): void {
  mine.add(id);
  const manager = globalThis.navigator?.locks;
  if (!manager || locks.has(id)) return;
  let letGoOf = () => {};
  const until = new Promise<void>((resolve) => (letGoOf = resolve));
  locks.set(id, letGoOf);
  manager.request(LOCK + id, () => until).catch(() => undefined);
}

function giveUp(id: string): void {
  mine.delete(id);
  locks.get(id)?.();
  locks.delete(id);
}

/** The saves a living page holds; null when the browser cannot tell. */
export async function heldSaves(): Promise<ReadonlySet<string> | null> {
  try {
    const all = await globalThis.navigator?.locks?.query();
    if (!all) return null;
    const names = (all.held ?? []).map((l) => l.name ?? '');
    return new Set(
      names.filter((n) => n.startsWith(LOCK)).map((n) => n.slice(LOCK.length))
    );
  } catch {
    return null;
  }
}

function read(): Record<string, Kept> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function write(all: Record<string, Kept>): void {
  try {
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode or full: the save runs as long as this page does.
  }
}

/** Marks the ones this page runs. */
function beat(at = Date.now()): void {
  const all = read();
  let any = false;
  for (const id of mine)
    if (all[id]) {
      all[id].beat = at;
      any = true;
    }
  if (any) write(all);
}

const letGo = () => beat(0);
const takeUp = () => beat();

function watch(): void {
  const on = mine.size > 0;
  if (on === (timer !== undefined)) return;
  if (on) {
    timer = setInterval(beat, BEAT_MS);
    // Closed or loaded again: the next page goes on with them at once. (A page the browser only
    // put aside comes back to its own.)
    globalThis.addEventListener?.('pagehide', letGo);
    globalThis.addEventListener?.('pageshow', takeUp);
  } else {
    clearInterval(timer);
    timer = undefined;
    globalThis.removeEventListener?.('pagehide', letGo);
    globalThis.removeEventListener?.('pageshow', takeUp);
  }
}

/** This page runs it, and how far it is. */
export function keepRunning(s: RunningSave): void {
  take(s.id);
  const all = read();
  all[s.id] = { ...s, beat: Date.now() };
  write(all);
  watch();
}

/** It ended. */
export function dropRunning(id: string): void {
  giveUp(id);
  const all = read();
  if (all[id]) {
    delete all[id];
    write(all);
  }
  watch();
}

/** The same is saved anew here: what was cut short of it is not taken up as well. */
export function forgetLeft(same: (t: SaveTarget) => boolean): void {
  const all = read();
  let changed = false;
  for (const [id, x] of Object.entries(all))
    if (!mine.has(id) && x?.target && same(x.target)) {
      delete all[id];
      changed = true;
    }
  if (changed) write(all);
}

/** Some save was cut short, or may have been. */
export const anyRunningLeft = (): boolean => {
  const all = read();
  return Object.keys(all).some((id) => !mine.has(id));
};

/**
 * The saves no page runs any more, oldest first: this page has them now. `held`: the ones a living
 * page holds (heldSaves). `again`: how long until one that is left alone now can be looked at again
 * (null: there are none).
 */
export function takeLeft(held: ReadonlySet<string> | null = null): {
  left: RunningSave[];
  again: number | null;
} {
  const now = Date.now();
  const all = read();
  const left: RunningSave[] = [];
  let again: number | null = null;
  let changed = false;
  for (const [id, x] of Object.entries(all)) {
    if (mine.has(id)) continue;
    if (!x?.target?.identifier || !(now - x.at < KEEP_MS)) {
      delete all[id];
      changed = true;
      continue;
    }
    const quiet = now - (x.beat || 0);
    const wait = held?.has(id) ? GONE_MS : (held ? JUST_MS : GONE_MS) - quiet;
    if (wait > 0) {
      again = Math.min(again ?? Infinity, wait);
      continue;
    }
    x.beat = now;
    changed = true;
    take(id);
    left.push({ id, target: x.target, at: x.at, stage: x.stage });
  }
  if (changed) write(all);
  watch();
  return { left: left.sort((a, b) => a.at - b.at), again };
}

/** For tests: as if the page had gone. */
export function forgetPage(): void {
  for (const id of [...mine]) giveUp(id);
  watch();
}
