import { createContext, useContext, useSyncExternalStore } from 'react';
import { fixAddress, splitTail, startOf } from './startAt';
import { clearTransition, keepsPlayer, withTransition } from './transitions';

// A small path router. Q-Tube runs under the node's /render/APP/Q-Tube base, so qortal:// links
// like qortal://APP/Q-Tube/video/<name>/<id> open the right page; Hub and GO can also send
// NAVIGATE_TO_PATH while the app is open.

type QdnWindow = Window & { _qdnBase?: string; _qdnName?: string; _qdnService?: string; _qdnIdentifier?: string };
const qw = window as QdnWindow;
const RENDER_BASE_RE = /^\/render\/(?:APP|WEBSITE|hash)\/[^/]+/i;
const base = (qw._qdnBase || location.pathname.match(RENDER_BASE_RE)?.[0] || '').replace(/\/+$/, '');

// ---------------------------------------------------------------- telling Hub where we are
// Hub's back/forward buttons, reload and Copy link use what the app reports. A path
// that Hub itself asked for (NAVIGATE_TO_PATH) is shown but adds no history entry.

let hubPaths: string[] = [];
let hubIndex = -1;
let skipHubEntry = false;
/** The video went down to the bar: the page shown next is a step back, not a new one (see goBack). */
let stepBack = false;

function hubPath(): string {
  // The encoded path without the base or a query: Hub appends ?theme=…&identifier=… itself.
  let p = location.pathname;
  if (base && p.startsWith(base)) p = p.slice(base.length);
  p = p.replace(/\/+$/, '');
  return p === '/' ? '' : p;
}

declare const handleQDNResourceDisplayed: unknown;
/**
 * Hub 3's q-apps.js reports every navigation itself (Navigation API) and follows Hub's
 * back/forward (PERFORMING_NON_MANUAL); a second report would compete with its history.
 * Only hosts whose script doesn't (older Hubs, GO builds without it) get ours.
 */
const hostReports = () => typeof handleQDNResourceDisplayed === 'function' && typeof (window as unknown as { navigation?: unknown }).navigation === 'object';

/** Hub's back/forward is on its way (PERFORMING_NON_MANUAL, then NAVIGATE_TO_PATH). */
let hostTraversal = false;

window.addEventListener('message', (e) => {
  const d = e.data as { action?: string; currentIndex?: unknown } | null;
  if (d?.action === 'PERFORMING_NON_MANUAL' && typeof d.currentIndex === 'number') {
    skipHubEntry = true;
    hubIndex = d.currentIndex;
    hostTraversal = true;
  }
});

// The list q-apps.js keeps for the host's back and forward (its own top-level variables).
declare const customQDNHistoryPaths: unknown;
declare let currentIndex: unknown;
declare const sendNavigationInfoToParent: unknown;
/** The same step in that list: from the entry the script adds for this page (after 100 ms) to the one it had before. */
function stepScriptBack() {
  setTimeout(() => {
    try {
      if (!Array.isArray(customQDNHistoryPaths) || typeof currentIndex !== 'number' || typeof sendNavigationInfoToParent !== 'function') return;
      const before = currentIndex > 0 ? customQDNHistoryPaths.lastIndexOf(customQDNHistoryPaths[currentIndex], currentIndex - 1) : -1;
      if (before < 0) return;
      currentIndex = before;
      sendNavigationInfoToParent(false);
    } catch {
      /* another script: the host's Back opens the video again, as before */
    }
  }, 130);
}

/**
 * Closes the menu or window opened last; false when none is open (set by App). `pastPassing`: a
 * card that shows only while the pointer rests on something closes on the way and does not count.
 */
let closeLayer: (pastPassing?: boolean) => boolean = () => false;
export const setBackCloses = (close: (pastPassing?: boolean) => boolean): void => {
  closeLayer = close;
};

/** That script's flag: false while the page it notes next is the host's own step, not a new page. */
declare let isManualNavigation: unknown;

/** Our own list of pages, for a host whose script keeps none. */
const reportHistory = (first = false) =>
  window.parent.postMessage({ requestedHandler: 'UI', action: 'NAVIGATION_HISTORY', payload: { customQDNHistoryPaths: hubPaths, currentIndex: hubIndex, isDOMContentLoaded: first } }, '*');

/**
 * Where the host's list was before its step to entry `at` (a Back or a Forward): the entry beside
 * it that is the page shown, the one after it when both are. Null when neither is.
 */
function stepStart(list: unknown[], at: number): number | null {
  for (const i of [at + 1, at - 1]) {
    const p = list[i];
    if (typeof p === 'string' && pathOf(fromHost(p)) === snapshot.path) return i;
  }
  return null;
}

/**
 * The host's Back (or Forward) closed a menu instead of leaving the page: the host's list goes back
 * to the page shown. Its script has already moved to the step's entry; a step whose start is not
 * known was a Back.
 */
function stayHere() {
  skipHubEntry = false;
  if (window.parent === window) return;
  if (hostReports()) {
    try {
      if (typeof currentIndex !== 'number' || typeof sendNavigationInfoToParent !== 'function' || !Array.isArray(customQDNHistoryPaths)) return;
      isManualNavigation = true;
      const before = stepStart(customQDNHistoryPaths, currentIndex);
      if (before !== null) currentIndex = before;
      else if (currentIndex + 1 < customQDNHistoryPaths.length) currentIndex += 1;
      sendNavigationInfoToParent(false);
    } catch {
      /* another script: its Back works again from the next page on */
    }
    return;
  }
  hubIndex = stepStart(hubPaths, hubIndex) ?? Math.min(hubIndex + 1, hubPaths.length - 1);
  reportHistory();
}

/** Full screen is being left: the page still has its element until the browser says it is done. */
let leavingFullScreen = false;

/**
 * Leaves full screen when something of the page is in it: on a phone, Back does that before it
 * changes the page. False when nothing is in full screen, or when it is already being left: a
 * second Back pressed meanwhile then goes back a page instead of doing nothing.
 */
export function leaveFullScreen(): boolean {
  if (!document.fullscreenElement || leavingFullScreen) return false;
  leavingFullScreen = true;
  // A browser that neither ends nor refuses it does not keep Back from leaving full screen again.
  const late = window.setTimeout(() => done(), 2000);
  const done = () => {
    leavingFullScreen = false;
    document.removeEventListener('fullscreenchange', done);
    window.clearTimeout(late);
  };
  document.addEventListener('fullscreenchange', done);
  void document.exitFullscreen().then(done, done);
  return true;
}

/** The host's list has no page before the one shown: its Back would leave Q-Tube. */
export function hostAtStart(): boolean {
  if (window.parent === window) return false;
  if (!hostReports()) return hubIndex <= 0;
  try {
    return typeof currentIndex === 'number' && currentIndex <= 0;
  } catch {
    return false;
  }
}

/** When the phone's Back last closed something in the app itself (ANDROID_BACK); 0: it did not. */
let backTakenAt = 0;
/**
 * Qortal GO asks the app first about each press of the phone's Back (ANDROID_BACK) and waits 400 ms
 * for the answer; with none in time it steps back itself. On a busy page that step still comes after
 * the press closed a menu: it is the same press, and the page stays. `taken`: the press closed something.
 */
export function noteAndroidBack(taken: boolean): void {
  backTakenAt = taken ? performance.now() : 0;
}

/**
 * Addresses q-apps.js has still to note, oldest first. It notes each 100 ms after it shows, by a
 * timer set in its own 'navigate' listener, which was added before this one: the timer here runs
 * right after the script's for the same address. `keep`: how the script notes an address that is to
 * keep its index (see keepScriptIndex).
 */
const noting: { keep: string | null }[] = [];
try {
  (window as unknown as { navigation?: EventTarget }).navigation?.addEventListener('navigate', () => {
    noting.push({ keep: null });
    setTimeout(() => {
      noting.shift();
      // The address before is noted now: the next one keeps the index if it is the entry there.
      const next = noting[0];
      if (next?.keep != null) keepIfNoted(next.keep);
    }, 100);
  });
} catch {
  /* no Navigation API: no script that notes pages late either */
}

/**
 * An address whose path the script notes the same as the entry at its index (Home, Movies and TV
 * Series are all '/'; a filter or a second search keeps the path): finding it there, the script
 * moves its index to the end of its list, onto a page a Back had left. Its "not manual" flag, as
 * after a host's own step, keeps the index where it is. The script reads that flag only when it
 * notes the address, so while an address before is still to be noted (two changes within 100 ms),
 * the flag is set once that one is noted.
 */
function keepScriptIndex(target: string): void {
  if (!hostReports()) return;
  let noted: string;
  try {
    const url = new URL(target, location.href);
    const root = qw._qdnBase || '';
    const full = url.pathname + url.hash;
    noted = (root && full.startsWith(root) ? full.slice(root.length) : full) || '/';
  } catch {
    return;
  }
  if (noting.length > 1) noting[noting.length - 1].keep = noted;
  else keepIfNoted(noted);
}

function keepIfNoted(noted: string): void {
  try {
    if (Array.isArray(customQDNHistoryPaths) && typeof currentIndex === 'number' && customQDNHistoryPaths[currentIndex] === noted) isManualNavigation = false;
  } catch {
    /* another script: it notes the page as before */
  }
}

function tellHub() {
  const target = window.parent !== window ? window.parent : null;
  if (!target) return;
  if (hostReports()) {
    if (stepBack) stepScriptBack();
    return;
  }
  const path = hubPath();
  let name = qw._qdnName?.trim() || '';
  if (!name) {
    const last = base.split('/').filter(Boolean).pop() || 'Q-Tube';
    try {
      name = decodeURIComponent(last);
    } catch {
      name = last;
    }
  }
  const service = qw._qdnService?.toUpperCase() === 'WEBSITE' ? 'WEBSITE' : 'APP';
  const identifier = String(qw._qdnIdentifier || '').trim();
  const okId = identifier && identifier !== 'null' && identifier !== 'undefined' && !/[?&=]/.test(identifier);
  target.postMessage({ requestedHandler: 'UI', action: 'QDN_RESOURCE_DISPLAYED', service, name, path, ...(okId ? { identifier } : {}) }, '*');
  if (skipHubEntry) {
    skipHubEntry = false;
    return;
  }
  const before = stepBack && hubIndex > 0 ? hubPaths.lastIndexOf(path, hubIndex - 1) : -1;
  if (before >= 0) hubIndex = before;
  else if (hubPaths[hubIndex] !== path) {
    hubPaths = hubPaths.slice(0, hubIndex + 1);
    hubPaths.push(path);
    hubIndex = hubPaths.length - 1;
  }
  reportHistory(hubPaths.length === 1);
}

/**
 * A path for the pages to read. A `%` in a name stays encoded (`%25`): match() decodes each part
 * once more, and a bare `%` there is an error.
 */
const readable = (p: string) => decodeURI(p.replace(/%25/g, '%2525'));

/** `nav` counts page changes, so open menus, dialogs and the drawer can close on one. */
interface Route {
  path: string;
  query: URLSearchParams;
  nav: number;
}
/**
 * The page under a video (phones and tablets): it stays as it was, out of sight, and is there at
 * once, at its spot, when the video slides down or Back leaves it. It goes on reading the address
 * it was opened with.
 */
export interface KeptPage extends Route {
  /** Its address, for navigate(). */
  to: string;
  layer: number;
}
interface Shown extends Route {
  /** Each kept page has a layer of its own in the Shell; the page shown has this one. */
  layer: number;
  kept: KeptPage | null;
  /** Steps back or forward that keep the path (Home, Movies and TV Series share '/'): each opens at its spot too. */
  steps: number;
}

/**
 * The address shown, without the base. A query typed after an '&' (`/video/a/b&t=90`, which the
 * host opens as it is) is read as the query.
 */
function shownAddress(): { path: string; search: string } {
  let p = location.pathname;
  if (base && p.startsWith(base)) p = p.slice(base.length);
  const [path, tail] = splitTail(p);
  if (!tail) return { path: p, search: location.search };
  const q = new URLSearchParams(location.search);
  for (const [k, v] of new URLSearchParams(tail)) if (!q.has(k)) q.set(k, v);
  const qs = q.toString();
  return { path, search: qs ? `?${qs}` : '' };
}

function read(nav = 0): Route {
  const { path, search } = shownAddress();
  return { path: readable(path.replace(/\/+$/, '')) || '/', query: new URLSearchParams(search), nav };
}

let snapshot: Shown = { ...read(), layer: 0, kept: null, steps: 0 };
let layers = 0;
const subs = new Set<() => void>();
const isWatch = (p: string) => p.startsWith('/video/') || p.startsWith('/playlist/');
const scrollTops = new Map<string, number>();
/** A new page: another path, or other words on the search page (it opens at the top; Back restores the old one). */
const pageKey = (r: { path: string; query: URLSearchParams }) => (r.path === '/search' ? `/search?q=${(r.query.get('q') || '').trim().toLowerCase()}` : r.path);
/** The scrolling element of the page shown (a kept page has its own). */
export const pageScroll = () => document.querySelector<HTMLElement>('.page-scroll:not([data-kept])');

/** Pages a video or a title opens on, over the page before. */
const isOver = (p: string) => isWatch(p) || p.startsWith('/title/');
/** Where a page is kept: the layouts in which a video slides down (minimize.ts). */
const KEEP = '(max-width: 1180px)';
/** The layers once `next` shows. `to`: its address. */
function layersFor(next: Route, to: string): Pick<Shown, 'layer' | 'kept'> {
  const { layer, kept, path, query } = snapshot;
  if (kept?.to === to) return { layer: kept.layer, kept: null };
  if (!isOver(next.path)) return { layer, kept: null };
  if (isOver(path)) return { layer, kept };
  if (!matchMedia(KEEP).matches) return { layer, kept: null };
  return { layer: ++layers, kept: { path, query, nav: next.nav, to: shownTo, layer } };
}

// ---------------------------------------------------------------- in-app back
// Pages the user came from, with where each list was scrolled. The app's own Back uses this, not
// history.back(): the frame shares its session history with Hub's other tabs, so history.back()
// could undo a navigation somewhere else.

interface BackEntry {
  to: string;
  path: string;
  key: string;
  top: number;
}
const backStack: BackEntry[] = [];
const MAX_BACK = 50;

function locationTo(): string {
  const { path, search } = shownAddress();
  return (path || '/') + search;
}
/** The page shown now, as a path for navigate() (with the query). */
let shownTo = locationTo();

function here(): BackEntry {
  return { to: shownTo, path: snapshot.path, key: pageKey(snapshot), top: pageScroll()?.scrollTop ?? 0 };
}

function remember(entry: BackEntry) {
  backStack.push(entry);
  if (backStack.length > MAX_BACK) backStack.splice(0, backStack.length - MAX_BACK);
}

/**
 * Back or forward by the host (Hub's arrows, the browser's): keep the app's own list in step.
 * `toKey`: the page key when the full address is known (Hub sends paths without the query).
 */
function traversed(from: BackEntry, toPath: string, toKey = toPath): { top: number; to?: string } {
  const prev = backStack[backStack.length - 1];
  if (prev && prev.path === toPath && (toKey === toPath || prev.key === toKey)) {
    backStack.pop();
    return { top: prev.top, to: prev.to };
  }
  remember(from);
  return { top: scrollTops.get(toKey) ?? 0 };
}

// ---------------------------------------------------------------- the pages shown, one by one
// Every address shown, in order, with the spot each was left at: the steps a mouse's Back and
// Forward take. The host's list keeps paths only, so a step that changes only the query (Home and
// Movies, a second search, another entry of a playlist) is a step here and none there.

interface Visit {
  to: string;
  path: string;
  top: number;
  /** Opening it put the page before on the app's own Back list. */
  remembered: boolean;
}
const visits: Visit[] = [{ to: shownTo, path: snapshot.path, top: 0, remembered: false }];
let visitAt = 0;
const MAX_VISITS = 200;

/**
 * Notes the address shown now: a new visit after the one shown (`push`), the same visit at another
 * address (`replace`: a page that puts itself right is no step of its own), or visit `how` again.
 * `top`: where the page left was scrolled.
 */
function visited(how: 'push' | 'replace' | number, path: string, top: number, remembered: boolean) {
  const shown = { to: shownTo, path };
  if (how === 'replace') {
    Object.assign(visits[visitAt], shown);
    return;
  }
  visits[visitAt].top = top;
  if (typeof how === 'number') {
    visitAt = how;
    Object.assign(visits[visitAt], shown);
    return;
  }
  visits.splice(visitAt + 1, visits.length, { ...shown, top: 0, remembered });
  if (visits.length > MAX_VISITS) visits.splice(0, visits.length - MAX_VISITS);
  visitAt = visits.length - 1;
}

/** The visit of `path` nearest to the one shown, looked for in direction `dir` first. */
function findVisit(path: string, dir: -1 | 1): number | undefined {
  for (const d of [dir, -dir]) for (let i = visitAt + d; i >= 0 && i < visits.length; i += d) if (visits[i].path === path) return i;
  return undefined;
}

/**
 * Where each address was left last (the oldest first). The browser's own Back and Forward (Q-Tube
 * as the top page) step to the same page at another address (another entry of a playlist, Home
 * and Movies) with no spot of their own: they land there, as a step along the visits does.
 */
const leftAt = new Map<string, number>();
function noteLeft(from: BackEntry) {
  leftAt.delete(from.to);
  leftAt.set(from.to, from.top);
  if (leftAt.size > MAX_VISITS) leftAt.delete(leftAt.keys().next().value as string);
}

// The scroll position the next page should open at; Shell applies it once that page is in the DOM.
let pendingScroll: number | null = null;
let stopKeeping: (() => void) | null = null;
/** The page shown was opened by a Back (the app's, the host's or the browser's), at its old spot. */
let openedByBack = false;
/** True while the page shown is one that a Back opened: it can show again what it showed before. */
export const cameBack = (): boolean => openedByBack;

function apply(at: Route, animate: boolean, restore?: number) {
  const from = snapshot.path;
  const to = locationTo();
  let next: Shown;
  const newPage = pageKey(at) !== pageKey(snapshot);
  // Also a step back or forward to the same page at another address (Home and Movies are both '/').
  openedByBack = restore !== undefined && (newPage || to !== shownTo);
  if (newPage) {
    scrollTops.set(pageKey(snapshot), pageScroll()?.scrollTop ?? 0);
    const page = { ...at, nav: snapshot.nav + 1 };
    next = { ...page, ...layersFor(page, to), steps: snapshot.steps };
    // A kept page is still where it was; a link to it opens it at the top, like any other.
    const back = snapshot.kept !== null && next.layer === snapshot.kept.layer;
    pendingScroll = back && (stepBack || restore !== undefined) ? null : (restore ?? 0);
  } else {
    // The same page at another address (Home and Movies, a Movies full list and its rows): a step
    // back or forward still returns to where that address was left.
    const step = restore !== undefined && to !== shownTo;
    if (step) pendingScroll = restore;
    next = { ...at, nav: snapshot.nav, layer: snapshot.layer, kept: snapshot.kept, steps: snapshot.steps + (step ? 1 : 0) };
  }
  shownTo = to;
  const run = () => {
    snapshot = next;
    subs.forEach((s) => s());
  };
  if (next.path !== from) {
    if (!isWatch(next.path)) clearTransition();
    // A snapshot would freeze a player on its way to the corner, or from it to its page.
    if (animate && !keepsPlayer(next.path, next.query)) withTransition(run);
    else run();
    tellHub();
  } else run();
}

/**
 * Called by Shell right after a new page is committed (inside the view transition's update, so
 * the old page is never scrolled by mistake). Lists that fill in after the page shows (skeletons
 * first) are followed until the saved spot can be reached, for a short while, and never against
 * the user's own scrolling.
 */
export function settleScroll(el: HTMLElement | null): void {
  const top = pendingScroll;
  pendingScroll = null;
  stopKeeping?.();
  if (!el || top == null) return;
  const set = () => el.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  set();
  if (top <= 0 || Math.abs(el.scrollTop - top) <= 1 || typeof ResizeObserver !== 'function') return;
  const page = el.firstElementChild;
  const ro = new ResizeObserver(() => {
    set();
    if (Math.abs(el.scrollTop - top) <= 1) stop();
  });
  const userScroll = ['touchstart', 'wheel', 'keydown', 'pointerdown'] as const;
  const stop = () => {
    ro.disconnect();
    clearTimeout(timer);
    userScroll.forEach((t) => el.removeEventListener(t, stop));
    if (stopKeeping === stop) stopKeeping = null;
  };
  const timer = setTimeout(stop, 4000);
  if (page) ro.observe(page);
  userScroll.forEach((t) => el.addEventListener(t, stop, { passive: true }));
  stopKeeping = stop;
}

window.addEventListener('popstate', () => {
  const next = read();
  const key = pageKey(next);
  // Back closes an open menu, window or the Revs first, also when only the query changes (Movies
  // and Home are both '/'), and the page stays.
  if (locationTo() !== shownTo && closeLayer()) {
    history.pushState(null, '', href(shownTo));
    return;
  }
  const from = here();
  noteLeft(from);
  const to = locationTo();
  // The same page at another address: where that address was left.
  apply(next, true, key === pageKey(snapshot) ? (to !== shownTo ? leftAt.get(to) : undefined) : traversed(from, next.path, key).top);
});
tellHub();

/** A path the host sent or keeps, as an address for navigate(). */
function fromHost(raw: string): string {
  let to = raw.startsWith('/') ? raw : `/${raw}`;
  to = to.replace(RENDER_BASE_RE, '') || '/';
  if (base && to.startsWith(base)) to = to.slice(base.length) || '/';
  return fixAddress(to);
}

/** The path of an address, as the pages read it. */
function pathOf(to: string): string {
  const path = to.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  try {
    return readable(path);
  } catch {
    return path;
  }
}

// ---------------------------------------------------------------- a link's moment on the page shown
// A link with t= opens its video there (Watch reads it as it opens). A link to the page already
// shown changes no page: the page is asked to go to that moment instead.

type StartAsk = (seconds: number) => void;
const startAsks = new Set<StartAsk>();
/** A link with a moment (t=) was opened for the page shown: `cb` takes the player there. */
export function onStartAsked(cb: StartAsk): () => void {
  startAsks.add(cb);
  return () => void startAsks.delete(cb);
}
/** An address without its moment and the host's own parameters: the page it opens. */
function pageOf(to: string): string {
  const q = to.indexOf('?');
  const query = new URLSearchParams(q < 0 ? '' : to.slice(q + 1));
  for (const k of ['t', 'theme', 'lang', 'identifier', 'time', 'isManualNavigation']) query.delete(k);
  query.sort();
  return `${pathOf(to)}?${query}`;
}
/** Asks the page shown to go to the moment of `to`, when `to` opens that same page with one. */
function askStart(to: string, samePage: boolean) {
  const at = startOf(to);
  if (samePage && at != null) startAsks.forEach((f) => f(at));
}

/** Hub asked for this path (its back/forward, a deep link or a notification). */
export function navigateFromHub(raw: string): void {
  const to = fromHost(raw);
  const traversal = hostTraversal;
  hostTraversal = false;
  // (Hub's own back and forward come back to a page, not to a moment.)
  const samePage = !traversal && pageOf(to) === pageOf(shownTo);
  // GO's own step for a press of its Back that closed a menu here, answered too late (noteAndroidBack).
  const late = backTakenAt > 0 && performance.now() - backTakenAt < 2000;
  backTakenAt = 0;
  // Back on a phone closes an open menu or window first, then leaves full screen, and the page
  // stays: also when the host asks for the address shown, or for another query on the same path
  // (Movies and Home are both '/').
  if (traversal && (late || closeLayer() || leaveFullScreen())) return stayHere();
  if (location.pathname + location.search === href(to)) {
    // Already there: a same-URL replace still lets Hub's script use up its "not manual" flag,
    // which would otherwise swallow the next real navigation.
    history.replaceState(history.state, '', location.href);
    skipHubEntry = false;
    askStart(to, samePage);
    return;
  }
  // Only a changed path is reported, so only then is there an entry to skip.
  const nextPath = pathOf(to);
  skipHubEntry = nextPath !== snapshot.path;
  if (nextPath === snapshot.path) {
    go(to, {});
    askStart(to, samePage);
    return;
  }
  // Hub's back and forward come back to where the list was; a deep link or a notification is a
  // new page, which the app's Back then returns from.
  if (!traversal) return go(to, {});
  const back = traversed(here(), nextPath);
  // Hub keeps paths without their query: a search comes back with its words.
  go(back.to && !to.includes('?') ? back.to : to, { restore: back.top, fromHistory: true, at: findVisit(nextPath, back.to ? -1 : 1) });
}

// ---------------------------------------------------------------- a mouse's Back and Forward buttons
// Hub does nothing with them, and Chromium on its own would step the session history that the
// frame shares with Hub's other tabs. The app takes each press itself, as one step along the pages
// shown, and moves the host's list with it, so that the host's Back goes on from there. On Android
// the system turns the mouse's Back into the phone's Back key, which GO already hands to the app.

/**
 * Moves the host's list to its entry for `path` (the nearest one in direction `dir`; the one it is
 * at while the path stays), before the app shows that page.
 */
function hostFollows(path: string, dir: -1 | 1, moves: boolean): void {
  const find = (list: unknown[], at: number) => {
    for (let i = moves ? at + dir : at; i >= 0 && i < list.length; i += dir) {
      const p = list[i];
      if (typeof p === 'string' && pathOf(fromHost(p)) === path) return i;
    }
    return -1;
  };
  try {
    if (hostReports()) {
      if (!Array.isArray(customQDNHistoryPaths) || typeof currentIndex !== 'number' || typeof sendNavigationInfoToParent !== 'function') return;
      const i = find(customQDNHistoryPaths, currentIndex);
      // A path its list does not have there: the script takes the page as a new one.
      if (i < 0 && moves) return;
      // The page shown next is the host's own step (as after its PERFORMING_NON_MANUAL), not a new
      // one: without this the script would also move its index to the end of its list.
      isManualNavigation = false;
      if (i >= 0 && i !== currentIndex) {
        currentIndex = i;
        sendNavigationInfoToParent(false);
      }
    } else if (moves) {
      const i = find(hubPaths, hubIndex);
      if (i < 0) return;
      skipHubEntry = true;
      hubIndex = i;
      reportHistory();
    }
  } catch {
    /* another script: it takes the page as a new one */
  }
}

/** One step along the pages shown (`dir`), the host's list with it. False: no page that way. */
function sideStep(dir: -1 | 1): boolean {
  const at = visitAt + dir;
  const next = visits[at];
  if (!next) return false;
  if (href(next.to) === location.pathname + location.search) {
    visitAt = at;
    return true;
  }
  hostFollows(next.path, dir, next.path !== read().path);
  // The app's own Back list, as its Back or the link would have left it.
  if (dir < 0) {
    if (visits[visitAt].remembered && backStack[backStack.length - 1]?.to === next.to) backStack.pop();
  } else if (next.remembered) remember(here());
  go(next.to, { restore: next.top, fromHistory: true, at });
  return true;
}

/** Home, Subscriptions, Bookmarks or History is shown (Movies and TV Series are Home's path too). */
const atRoot = () => {
  const { path, query } = read();
  return isRootPath(path) && !(path === '/' && query.has('cat'));
};

/** Either button closes the menu or window on top first, as the host's Back does; then Back (-1) leaves full screen. */
function sideButton(dir: -1 | 1): void {
  if (closeLayer(true)) return;
  if (dir < 0 && leaveFullScreen()) return;
  if (window.parent === window) return history.go(dir);
  if (sideStep(dir)) return;
  // The first page, opened by a link, and nothing after it yet: the top bar's Back, to Home. Once
  // Home is after it, Back there does nothing, as the host's Back does at the start of its list.
  if (dir < 0 && visits.length === 1 && !atRoot()) goBack();
}

if (!/Android/i.test(navigator.userAgent)) {
  // q-apps.js notes each page 100 ms after it shows (see noting), and a page of a host's step is
  // noted by dropping its "not manual" flag. A second step before that would leave the script's
  // list on another page than the one shown, so a press waits until the step before is noted.
  const busy = () => {
    if (!hostReports()) return false;
    try {
      return noting.length > 0 || isManualNavigation === false;
    } catch {
      return noting.length > 0;
    }
  };
  const presses: (-1 | 1)[] = [];
  let timer = 0;
  let waited = 0;
  const run = () => {
    timer = 0;
    while (presses.length) {
      if (busy() && waited < 25) {
        waited++;
        timer = window.setTimeout(run, 40);
        return;
      }
      waited = 0;
      sideButton(presses.shift()!);
    }
  };

  let pressed = false;
  const onSide = (e: MouseEvent) => {
    if (e.button !== 3 && e.button !== 4) return;
    // Not the browser's step too, and nothing else of the app's: a menu that closes on a press
    // beside it would close on top of the step.
    e.preventDefault();
    e.stopImmediatePropagation();
    // A pointerup and the mouseup after it are one press.
    if ((e.type !== 'pointerup' && e.type !== 'mouseup') || pressed) return;
    pressed = true;
    setTimeout(() => (pressed = false));
    presses.push(e.button === 3 ? -1 : 1);
    if (!timer) run();
  };
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick'] as const) window.addEventListener(type, onSide, true);
}

export function href(to: string): string {
  return `${base}${to.startsWith('/') ? to : `/${to}`}`;
}

/**
 * `remember: false`: a new history entry that the app's own Back skips (see setQuery). `at`: the
 * page is visit `at` again (a step back or forward), not a new one.
 */
function go(to: string, opts: { replace?: boolean; restore?: number; fromHistory?: boolean; step?: boolean; remember?: boolean; at?: number }): void {
  const target = href(to);
  const from = here();
  const pushed = !opts.replace && location.pathname + location.search !== target;
  if (pushed) noteLeft(from);
  if (opts.replace) history.replaceState(null, '', target);
  else if (pushed) history.pushState(null, '', target);
  if (opts.replace || pushed) keepScriptIndex(target);
  const remembered = !opts.replace && !opts.fromHistory && opts.remember !== false && locationTo() !== from.to;
  if (remembered) remember(from);
  stepBack = Boolean(opts.step);
  const next = read();
  apply(next, true, opts.restore);
  stepBack = false;
  if (opts.at !== undefined || opts.replace || pushed) visited(opts.at ?? (opts.replace ? 'replace' : 'push'), next.path, from.top, remembered);
}

export function navigate(to: string, opts: { replace?: boolean; step?: boolean; remember?: boolean } = {}): void {
  hostTraversal = false;
  go(to, opts);
}

/** The address the app's own Back opens (null: it knows none, and Back opens Home). */
export const backTarget = (): string | null => backStack[backStack.length - 1]?.to ?? null;

/**
 * The app's own Back: the page before, at the spot it was scrolled to; Home when there is none
 * (a deep link). A new history entry, like a link, so the host's own Back still works as before.
 * `step`: the video was dragged down to the bar. The host goes back with it where it can, so that
 * the phone's Back key does not open the same video again.
 */
export function goBack(step = false): void {
  hostTraversal = false;
  const prev = backStack.pop();
  if (!prev) return go('/', { step });
  go(prev.to, { restore: prev.top, fromHistory: true, step });
}

/** Set around a kept page: the address it goes on reading. */
export const KeptContext = createContext<KeptPage | null>(null);
/** False in a page that is kept under a video. */
export const useIsShown = (): boolean => useContext(KeptContext) === null;
/** The address of the page kept under the video now. */
export const keptAddress = (): string | null => snapshot.kept?.to ?? null;
/** The page shown, by number: a new one on each page change (`nav`). */
export const shownPage = (): number => snapshot.nav;

export function useRoute(): Route {
  const kept = useContext(KeptContext);
  const now = useShownRoute();
  return kept ?? now;
}

/** The page shown now, for what is not a component. */
export const routeNow = (): Shown => snapshot;

/** The page shown, with its layers (the Shell). */
export function useShownRoute(): Shown {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => snapshot,
  );
}

/** The pages of the phone's bottom bar: the top bar shows the menu there, and Back elsewhere. */
export const isRootPath = (path: string) => path === '/' || path === '/subscriptions' || path === '/bookmarks' || path === '/history';

/** Match "/video/:name/:id" against a path; returns decoded params or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const s = path.split('/').filter(Boolean);
  const rest = p[p.length - 1] === '*';
  if (rest ? s.length < p.length - 1 : p.length !== s.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '*') break;
    if (p[i].startsWith(':')) out[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return out;
}

/**
 * Changes the address's query on the same page. `replace: false` makes a new history entry (the
 * browser's Back undoes it); with `remember: false` too, the app's own list of pages skips it, so
 * Hub's Back, which knows paths only, still finds the page before with its query.
 */
export function setQuery(patch: Record<string, string | null | undefined>, opts: { replace?: boolean; remember?: boolean } = { replace: true }): void {
  const { path, query } = read();
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === '') query.delete(k);
    else query.set(k, v);
  }
  const qs = query.toString();
  navigate(qs ? `${path}?${qs}` : path, opts);
}

export function Link(props: React.ComponentProps<'a'> & { to: string }) {
  const { to, onClick, ...rest } = props;
  return (
    <a
      href={href(to)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    />
  );
}

export const watchPath = (name: string, identifier: string) => `/video/${encodeURIComponent(name)}/${encodeURIComponent(identifier.endsWith('_metadata') ? identifier : `${identifier}_metadata`)}`;
export const channelPath = (name: string, section?: string) => `/channel/${encodeURIComponent(name)}${section ? `/${section}` : ''}`;
export const playlistPath = (name: string, id: string) => `/playlist/${encodeURIComponent(name)}/${encodeURIComponent(id)}`;
