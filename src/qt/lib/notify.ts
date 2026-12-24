// Notifications for the signed-in account (likes, Super Likes, comments, replies and mentions):
// what is kept on this device (per account, in its own IndexedDB store, so clearing the cache
// keeps it), and when to check. A check runs every 2 minutes while Q-Tube is shown, at once when
// it is shown again after a minute, and never while it is hidden. The check itself
// (notifyCheck.ts) and Qortal Hub's part (notifyHub.ts) load on demand.
import { createStore, get, set } from 'idb-keyval';
import { useMemo } from 'react';
import { create } from 'zustand';
import { picturesLoaded } from './likeIndex';
import {
  applyCheck,
  emptyState,
  isUnread,
  markAll,
  markOpened as openedIn,
  mergeStates,
  NOTE_KINDS,
  readUpTo,
  shownNotes,
  unreadCount,
  type KindsOn,
  type Note,
  type NotifyState,
  type Target,
} from './notifyState.ts';
import { useKeep } from './gone';
import { currentSession, onSessionChange } from './service';
import { useSettings, type Settings } from './store';
import { useHiddenNames } from './hidden';

/** Settings, opened at its notifications (pages/Settings.tsx). */
export const NOTIFY_SETTINGS_PATH = '/settings?show=notifications';

const db = createStore('qtube-notify-v1', 'kv');
const stateKey = (address: string) => `notify-v1:${address}`;
const EVERY = 2 * 60_000;
const AGAIN_AFTER = 60_000;

interface View {
  address: string | null;
  /** Null while it is read from this device. */
  state: NotifyState | null;
  checking: boolean;
}
export const useNotify = create<View>(() => ({
  address: null,
  state: null,
  checking: false,
}));

export const kindsOn = (
  s: Pick<
    Settings,
    | 'notifyLikes'
    | 'notifySuperLikes'
    | 'notifyComments'
    | 'notifyReplies'
    | 'notifyMentions'
  >
): KindsOn => ({
  like: s.notifyLikes,
  superlike: s.notifySuperLikes,
  comment: s.notifyComments,
  reply: s.notifyReplies,
  mention: s.notifyMentions,
});
export const anyKindOn = (s: Settings) => NOTE_KINDS.some((k) => kindsOn(s)[k]);

/**
 * When "Mark all read" was last pressed, by account. Kept at once and apart from the notes, so it
 * holds when Q-Tube is closed right after it, or when the notes could not be saved.
 */
const READ_KEY = 'qt.notify.read';
function marks(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(READ_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function keepMark(address: string, at: number): void {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify({ ...marks(), [address]: at }));
  } catch {
    /* storage unavailable */
  }
}
const withMark = (address: string, s: NotifyState): NotifyState => {
  const at = marks()[address];
  return typeof at === 'number' ? readUpTo(s, at) : s;
};

async function read(address: string): Promise<NotifyState | null> {
  try {
    const s = await get<NotifyState>(stateKey(address), db);
    return s?.v === 1 ? withMark(address, s) : null;
  } catch {
    return null;
  }
}

let saving: Promise<void> = Promise.resolve();
/** Changes what is kept. What another tab kept meanwhile is merged in first, so neither loses anything. */
function commit(
  address: string,
  change: (s: NotifyState) => NotifyState
): Promise<void> {
  saving = saving.then(async () => {
    const stored = (await read(address)) ?? emptyState();
    const here = useNotify.getState();
    const base =
      here.address === address && here.state
        ? mergeStates(stored, here.state, Date.now())
        : stored;
    const next = withMark(address, change(base));
    await set(stateKey(address), next, db).catch(() => undefined);
    if (useNotify.getState().address === address)
      useNotify.setState({ state: next });
  });
  return saving;
}

// ---------------------------------------------------------------- checking

let running: Promise<void> | null = null;
/** The first check waits for Home's pictures; until then the timer does not check. */
let ready = false;

/** Checks now, whatever the time since the last check. */
export function checkNow(): Promise<void> {
  if (running) return running;
  const s = currentSession();
  const here = useNotify.getState();
  if (!s?.names.length || here.address !== s.address || !here.state)
    return Promise.resolve();
  const { address, names } = s;
  const on = kindsOn(useSettings.getState());
  running = (async () => {
    useNotify.setState({ checking: true });
    try {
      const { runCheck } = await import('./notifyCheck');
      const state = mergeStates(
        (await read(address)) ?? emptyState(),
        useNotify.getState().state ?? emptyState(),
        Date.now()
      );
      const result = await runCheck({ address, names, on, state });
      await commit(address, (cur) => applyCheck(cur, result, Date.now()));
    } catch {
      await commit(address, (cur) => ({
        ...cur,
        lastCheck: Date.now(),
        failed: true,
      }));
    } finally {
      useNotify.setState({ checking: false });
      running = null;
    }
  })();
  return running;
}

/**
 * Checks when the last check is at least `gap` ms old, Q-Tube is shown, and there is something to
 * check for. `asked`: the notes were opened, so the first check does not wait for Home's pictures.
 */
export async function tick(gap: number, asked = false): Promise<void> {
  if ((!ready && !asked) || running || document.hidden) return;
  const s = currentSession();
  const here = useNotify.getState();
  if (
    !s?.names.length ||
    here.address !== s.address ||
    !here.state ||
    !anyKindOn(useSettings.getState())
  )
    return;
  if (Date.now() - (here.state.lastCheck ?? 0) < gap) return;
  await checkNow();
}

/** What another tab kept since. */
async function reload(): Promise<void> {
  const { address } = useNotify.getState();
  if (address) await commit(address, (s) => s);
}

let account = 0;
async function switchAccount(): Promise<void> {
  const address = currentSession()?.address ?? null;
  if (address === useNotify.getState().address) return void hubAgain();
  const mine = ++account;
  ready = false;
  useNotify.setState({ address, state: null, checking: false });
  if (!address) return;
  const state = (await read(address)) ?? emptyState();
  if (mine !== account) return;
  useNotify.setState({ state });
  hubAgain();
  // Not while Home is loading its pictures: at most 15 s after sign-in.
  await Promise.race([
    picturesLoaded(),
    new Promise((r) => setTimeout(r, 12_000)),
  ]);
  await new Promise((r) => setTimeout(r, 3000));
  if (mine !== account) return;
  ready = true;
  await tick(AGAIN_AFTER);
}

let stop: (() => void) | null = null;
/** Starts watching (once, from the app's root). */
export function startNotify(): () => void {
  if (stop) return stop;
  const offSession = onSessionChange(() => void switchAccount());
  const timer = window.setInterval(() => void tick(EVERY), 30_000);
  const onShown = () => {
    if (document.hidden) return;
    void reload().then(() => tick(AGAIN_AFTER));
  };
  document.addEventListener('visibilitychange', onShown);
  const offSettings = useSettings.subscribe((s, was) => {
    const kinds = NOTE_KINDS.some((k) => kindsOn(s)[k] !== kindsOn(was)[k]);
    if (kinds || s.notifyHub !== was.notifyHub) hubAgain();
    // Turned on again: check for what came meanwhile.
    if (kinds && anyKindOn(s) && !anyKindOn(was)) void tick(0);
  });
  void switchAccount();
  stop = () => {
    offSession();
    offSettings();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onShown);
    stop = null;
  };
  return stop;
}

// ---------------------------------------------------------------- reading

export function markAllRead(): void {
  const { address, state } = useNotify.getState();
  const s = currentSession();
  if (!address || !s || s.address !== address) return;
  const seen = state ? state.notes.filter((n) => isUnread(state, n)) : [];
  const at = Date.now();
  keepMark(address, at);
  void commit(address, (st) => markAll(st, s.names, at));
  hubSeen(seen);
}

export function markOpened(notes: Note[]): void {
  const { address } = useNotify.getState();
  if (!address || !notes.length) return;
  void commit(address, (st) =>
    openedIn(
      st,
      notes.map((n) => n.key)
    )
  );
  hubSeen(notes);
}

function useKinds(): { on: KindsOn; hidden: readonly string[] } {
  const like = useSettings((s) => s.notifyLikes);
  const superlike = useSettings((s) => s.notifySuperLikes);
  const comment = useSettings((s) => s.notifyComments);
  const reply = useSettings((s) => s.notifyReplies);
  const mention = useSettings((s) => s.notifyMentions);
  const hidden = useHiddenNames();
  return useMemo(
    () => ({ on: { like, superlike, comment, reply, mention }, hidden }),
    [like, superlike, comment, reply, mention, hidden]
  );
}

/** About a video, Rev or title its publisher deleted (as far as this device knows). */
function useGoneTarget(): (t: Target) => boolean {
  const keep = useKeep();
  return useMemo(() => (t: Target) => !keep(t.name, t.identifier), [keep]);
}

/** Older comments' videos, as their notes found them when they showed (Notifications looks them up). */
const olderTargets = new Map<string, Target>();
const useOlderTargets = create<{ v: number }>(() => ({ v: 0 }));
const olderKey = (older: string, at: number) => `${older}|${at}`;
export function noteOlderTarget(older: string, at: number, t: Target | null): void {
  const k = olderKey(older, at);
  if (!t || olderTargets.has(k)) return;
  olderTargets.set(k, t);
  useOlderTargets.setState((s) => ({ v: s.v + 1 }));
}
const targetOf = (n: Note): Target | undefined =>
  n.on ?? (n.older ? olderTargets.get(olderKey(n.older, n.at)) : undefined);

/** How many are new (kinds that are on, not from hidden channels, not about deleted videos). */
export function useUnread(): number {
  const state = useNotify((s) => s.state);
  const { on, hidden } = useKinds();
  const gone = useGoneTarget();
  const looked = useOlderTargets((s) => s.v);
  return useMemo(
    () => (state ? unreadCount(state, on, hidden, gone, targetOf) : 0),
    // `looked`: an older comment's video was found (it may be one that was deleted).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, on, hidden, gone, looked]
  );
}

/** The notes to show, newest first; null while they are read from this device. */
export function useNotes(): Note[] | null {
  const state = useNotify((s) => s.state);
  const { on, hidden } = useKinds();
  const gone = useGoneTarget();
  const looked = useOlderTargets((s) => s.v);
  return useMemo(
    () => (state ? shownNotes(state, on, hidden, gone, targetOf) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, on, hidden, gone, looked]
  );
}

// ---------------------------------------------------------------- Qortal Hub

/** Tells Hub what to watch, when that is on (its module loads only then). */
function hubAgain(): void {
  const settings = useSettings.getState();
  const s = currentSession();
  if (!settings.notifyHub || !s?.names.length) return;
  void import('./notifyHub')
    .then((m) => m.hubSync(s.names, kindsOn(settings)))
    .catch(() => undefined);
}

function hubSeen(notes: Note[]): void {
  if (!useSettings.getState().notifyHub || !notes.length) return;
  void import('./notifyHub')
    .then((m) => m.hubSeen(notes))
    .catch(() => undefined);
}
