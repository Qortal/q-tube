import { create } from 'zustand';
import type { QPlayerHandle, QPlayerProps } from '../components/QPlayer';
import { saveProgress } from './queries';
import { href, match } from './router';
import { accountKnown, currentSession } from './service';
import { splitTail } from './startAt';
import { goOnTo } from './startPlace.ts';
import { setKeepsPlayer } from './transitions';
import { queueKey, useWatchQueue } from './watchQueue';

// One player for the whole app. A page (Watch, a title's stage) says what to play and where (its
// slot); the player itself is rendered once, by MiniPlayer (always mounted), into `hostEl`, and that
// element moves between the page's slot and the mini player's picture. The <video> is never made
// again, so the sound goes on.

/** What plays, for the history and the mini player. */
export interface PlayItem {
  name: string;
  identifier: string;
  metadataId: string;
  title: string;
  created?: number | null;
  category?: number | null;
  videoRef: { service: string; name: string; identifier: string } | null;
  /** The address the mini player opens again. */
  page: string;
}
export type PageHooks = Pick<QPlayerProps, 'onTheater' | 'onTime' | 'onPause' | 'onEnded'>;
export type PlayerData = Omit<QPlayerProps, keyof PageHooks>;
export interface Session {
  /** A new number is a new player; the same number keeps it, whatever else changes. */
  id: number;
  key: string;
  item: PlayItem;
  player: PlayerData;
  /** Not to start by itself: paused in the bar while it was loading, or never started. */
  hold: boolean;
  /** The addresses that showed it (addressOf): opening one of them is opening this video. */
  pages: string[];
}
interface Host {
  session: Session | null;
  /** 'none' with a session: between two pages of the same video. */
  place: 'none' | 'page' | 'mini';
  /** The node could not play it (the <video> gave an error). */
  broken: boolean;
  /** Next was pressed while the video floats: the next one is on its way into its window. */
  carrying: boolean;
}
export const usePlayerHost = create<Host>(() => ({ session: null, place: 'none', broken: false, carrying: false }));
const { getState: get, setState: set } = usePlayerHost;

/** The player's ref: the same one wherever the player is. */
export const livePlayer: { current: QPlayerHandle | null } = { current: null };

// ---------------------------------------------------------------- the element that moves
export const hostEl = document.createElement('div');
hostEl.className = 'player-host';
// Between two places for a moment: never out of the document, or the browser pauses the video.
const garage = document.createElement('div');
garage.className = 'player-garage';
garage.append(hostEl);
document.body.append(garage);
// Media events reach an ancestor in the capture phase. Posters give errors too: only the video's counts.
hostEl.addEventListener(
  'error',
  (e) => {
    if (!(e.target instanceof HTMLVideoElement)) return;
    // A video that cannot play leaves the floating window while it is still here (its player shows
    // Try again in its place, without it).
    if (e.target === document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
    set({ broken: true });
    if (isCarried()) endCarry();
  },
  true,
);
hostEl.addEventListener('loadstart', () => get().broken && set({ broken: false }), true);

function put(into: HTMLElement) {
  if (hostEl.parentNode !== into) into.appendChild(hostEl); // one task: the <video> does not notice
}
const box = () => hostEl.firstElementChild as HTMLElement | null;
const video = () => livePlayer.current?.video ?? null;
const plays = () => {
  const v = video();
  return Boolean(v && !v.paused && !v.ended);
};

// ---------------------------------------------------------------- the host's floating window
/** The host lets this video float in a window of its own (Qortal Hub, a browser; not GO's WebView on phones). */
export const pipAllowed = (v: HTMLVideoElement | null | undefined): v is HTMLVideoElement =>
  Boolean(v && document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function' && !v.disablePictureInPicture);
/** The app's video is in the floating window. */
export const inPip = (): boolean => {
  const e = document.pictureInPictureElement;
  return Boolean(e && hostEl.contains(e));
};
/** Back from the floating window to where the player is (the bar or its page), playing or paused as it was. */
export function leavePip(): void {
  if (inPip()) void document.exitPictureInPicture().catch(() => undefined);
}

// The next video (Next, Up next's countdown, the window's own next and previous) takes the
// window's place once it can: the browser lets one video take another's place there without a
// press while one is in it. Only the video that Next started: another one opened meanwhile ends
// it. Given up after CARRY_MS (a slow node).
const CARRY_MS = 20_000;
/** After one video left the window: whether the next one took its place there. */
const TAKEN_MS = 400;
/** The session Next started (0: not started yet). */
let carryFor = 0;
let carryTimer = 0;
/** The video that plays is the one on its way into the window. */
const isCarried = () => get().carrying && get().session?.id === carryFor;
/** Next or previous is about to play: if this video floats (or the one before it is still on its way there), the next one floats in its place. */
export function carryPip(): void {
  if (!get().carrying && !inPip()) return;
  // The window closed while the next one loads: there is nothing left to take over.
  if (!get().carrying) document.pictureInPictureElement?.addEventListener('leavepictureinpicture', () => window.setTimeout(() => !document.pictureInPictureElement && get().carrying && endCarry(), TAKEN_MS), { once: true });
  set({ carrying: true });
  carryFor = 0;
  window.clearTimeout(carryTimer);
  carryTimer = window.setTimeout(endCarry, CARRY_MS);
}
function endCarry() {
  if (get().carrying) set({ carrying: false });
  carryFor = 0;
  window.clearTimeout(carryTimer);
  // Nothing took it over: a video that is no longer the app's does not stay in the window.
  const e = document.pictureInPictureElement;
  if (e && !hostEl.contains(e)) void document.exitPictureInPicture().catch(() => undefined);
}
/** A number for a new video. The first one after Next is the one to float; any other ends that. */
function newSession(): number {
  const id = ++ids;
  if (get().carrying) {
    if (carryFor) endCarry();
    else carryFor = id;
  }
  return id;
}
hostEl.addEventListener(
  'loadedmetadata',
  (e) => {
    const v = e.target;
    if (!isCarried() || !(v instanceof HTMLVideoElement)) return;
    if (!pipAllowed(v) || document.pictureInPictureElement === v) return endCarry();
    v.requestPictureInPicture().then(endCarry, endCarry);
  },
  true,
);

/** Still being fetched, and to play once it is here: Back takes it along as well. */
const awaited = () => {
  const { session, broken } = get();
  return Boolean(session && !broken && !session.player.ready && !session.player.failed && session.player.autoPlay);
};

// ---------------------------------------------------------------- addresses
const plain = (p: string) => {
  try {
    return decodeURI(p);
  } catch {
    return p;
  }
};
/** An address without what only says how to open it (?play, ?t, ?shuffle). */
const addressOf = (path: string, q: URLSearchParams) => `${path}|${q.get('i') ?? ''}|${q.get('episode') ?? ''}`;
const pageAddress = (page: string) => {
  const [path, query] = page.split('?');
  return addressOf(plain(path), new URLSearchParams(query));
};
/** The page shown now, as the router reads it. */
function here(): { path: string; q: URLSearchParams } {
  const base = href('/').slice(0, -1);
  let p = location.pathname;
  if (base && p.startsWith(base)) p = p.slice(base.length);
  // A query typed after an '&' is the query (as the router reads it).
  const [path, tail] = splitTail(p);
  const q = new URLSearchParams(location.search);
  for (const [k, v] of new URLSearchParams(tail)) if (!q.has(k)) q.set(k, v);
  return { path: plain(path.replace(/\/+$/, '')) || '/', q };
}
const isTitle = (path: string) => path.startsWith('/title/');
const bare = (id: string) => id.replace(/_metadata$/, '');
/** Pages that play a video as they open: the watch pages, and a movie's or series' page opened to play. */
export const playsVideo = (path: string, q: URLSearchParams): boolean => /^\/(video|playlist)\//.test(path) || (isTitle(path) && q.get('play') === '1');
/** Does it play the video that is on now? */
function opensSame(path: string, q: URLSearchParams): boolean {
  const s = get().session;
  if (!s || !playsVideo(path, q)) return false;
  if (s.pages.includes(addressOf(path, q))) return true;
  try {
    const m = match('/video/:name/:id', path) ?? match('/video/:name/:id/:comment', path) ?? match('/title/DOCUMENT/:name/:id', path);
    return Boolean(m && s.item.metadataId && m.name.toLowerCase() === s.item.name.toLowerCase() && bare(m.id) === bare(s.item.metadataId));
  } catch {
    return false; // a stray % in the address
  }
}

// ---------------------------------------------------------------- what plays
let hooks: PageHooks | null = null;
let lastOwner: object | null = null;
let maker: object | null = null; // the page that started this video
let closedOwner: object | null = null; // its video was closed (deleted, hidden) while the page still showed
let ids = 0;
let last = { time: 0, duration: 0 };
let kept = false; // the last publish() kept the player that was there
let opening = false; // the bar is opening its video's page

const keyOf = (i: PlayItem) => (i.metadataId ? `${i.name.toLowerCase()}/${i.metadataId}` : `${i.videoRef?.service}/${i.videoRef?.name}/${i.videoRef?.identifier}`);
const same = (a: PlayerData, b: PlayerData) => {
  const k = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof PlayerData>;
  for (const x of k) if (!Object.is(a[x], b[x])) return false;
  return true;
};
function save(force: boolean) {
  const s = get().session;
  if (!s?.item.metadataId || last.time <= 0) return;
  // Its saved place is still to be read: it is not written over.
  if (s.player.startUnread && (currentSession() || !accountKnown())) return;
  const { name, identifier, metadataId, title, created, category } = s.item;
  saveProgress({ name, identifier, metadataId, title, created, category, position: last.time, duration: last.duration || null }, force);
}

/** A page says what it plays. `owner`: one object per mounted page. `restart`: from the beginning, also when it already plays. */
export function publish(owner: object, item: PlayItem, player: PlayerData, h: PageHooks, restart = false) {
  if (owner === closedOwner) return;
  hooks = h;
  const cur = get().session;
  const key = keyOf(item);
  const opened = owner !== lastOwner;
  const fromBar = opening;
  lastOwner = owner;
  if (opened) opening = false;
  if (!cur || cur.key !== key || (opened && video()?.ended)) {
    if (cur) save(true);
    const id = newSession();
    // Another video was opened: the one in the floating window does not stay there.
    if (!get().carrying) leavePip();
    last = { time: 0, duration: 0 };
    kept = false;
    maker = owner;
    set({ broken: false, session: { id, key, item, player, hold: false, pages: [pageAddress(item.page)] } });
    return;
  }
  if (opened) kept = true;
  if (opened && restart) livePlayer.current?.seek(0);
  // A video that has not started: the bar's own Pause stays when the bar opens the page. Any other way here is a wish to play.
  const hold = opened && !fromBar ? false : cur.hold;
  // The same video: its player goes on. A page that has just opened may not know yet (listing, picture,
  // status, address) what the player already has.
  const was = cur.player;
  const next: PlayerData = {
    ...player,
    // Not loaded yet when the bar opens it: still from the link's moment (or the start) first asked for.
    startAt: owner === maker || was.startUnread ? player.startAt : was.startAt,
    startExact: owner === maker ? player.startExact : was.startExact,
    // Once the saved place was read, it is known for good.
    startUnread: was.startUnread && player.startUnread,
    src: player.src ?? was.src,
    ready: player.ready || was.ready,
    failed: player.failed && !was.ready,
    poster: player.poster || was.poster,
    video: player.video ?? was.video,
    meta: player.meta && (player.meta.artwork || !was.meta?.artwork) ? player.meta : was.meta,
    autoPlay: player.autoPlay && !hold,
  };
  const known: PlayItem = { ...item, title: item.title || cur.item.title, created: item.created ?? cur.item.created, category: item.category ?? cur.item.category, videoRef: item.videoRef ?? cur.item.videoRef };
  const at = pageAddress(item.page);
  const pages = cur.pages.includes(at) ? cur.pages : [...cur.pages, at];
  if (same(next, was) && hold === cur.hold && pages === cur.pages && JSON.stringify(known) === JSON.stringify(cur.item)) return;
  set({ session: { ...cur, item: known, player: next, hold, pages } });
}

/** While in the bar: what the page had not loaded yet when it closed (the listing, the node's answers for the file). */
export function patch(player: Partial<PlayerData>, item?: Partial<PlayItem>) {
  const s = get().session;
  if (s && (item || !same({ ...s.player, ...player }, s.player))) set({ session: { ...s, item: { ...s.item, ...item }, player: { ...s.player, ...player } } });
  if (player.failed && isCarried()) endCarry();
}
/** Play or pause before there is a video: whether it starts by itself once it can. */
export function holdBack(hold: boolean) {
  const s = get().session;
  if (s) set({ session: { ...s, hold, player: { ...s.player, autoPlay: !hold } } });
}
/** After an error: once more, from where it was. */
export const retry = () => livePlayer.current?.retry();

export const hostHooks = {
  onTheater: () => hooks?.onTheater(),
  onTime: (time: number, duration: number) => {
    last = { time, duration };
    if (hooks) hooks.onTime?.(time, duration);
    else save(false);
  },
  onPause: (time: number, duration: number) => {
    last = { time, duration };
    if (hooks) hooks.onPause?.(time, duration);
    else save(true);
  },
  onEnded: () => {
    if (hooks) hooks.onEnded?.();
    else close();
  },
};

// ---------------------------------------------------------------- where it plays
let slot: HTMLElement | null = null;
let slotPath = '';
let asked = false; // the drag: go on in the bar whatever the state (loading, paused, failed)
let leaving = false; // and the page is on its way out
let waiting = 0;

export function attachPage(el: HTMLElement): () => void {
  window.clearTimeout(waiting);
  slot = el;
  slotPath = location.pathname;
  // From the bar to its own page (Open, Back, its card, any link to it): it goes on from where it is
  // now. Floating, it comes back from the window at once, without a flight: the page's player would
  // show the host's grey box in its place.
  const fromBar = get().place === 'mini' && kept;
  if (!fromBar || inPip()) flight = null;
  else if (rise) flight = rise.flight();
  else takeOff();
  endRise();
  if (fromBar) leavePip();
  put(el);
  set({ place: 'page' });
  queueMicrotask(() => {
    noteHome(el);
    land(el);
  });
  return () => {
    if (slot !== el) return;
    slot = null;
    hooks = null;
    put(garage);
    save(true);
    const drag = asked;
    asked = leaving = false;
    const to = here();
    // The same page took its player away (a trailer over it, the next entry), or the next page plays a
    // video of its own: the video stops. (A watch page takes the slot in this same commit, see publish.)
    if (location.pathname === slotPath || (isTitle(to.path) && playsVideo(to.path, to.q) && !opensSame(to.path, to.q))) return stop();
    if (opensSame(to.path, to.q)) {
      // This video again, on a page that may have to load first: its player waits, and plays on. No page for it: the bar.
      set({ place: 'none' });
      waiting = window.setTimeout(() => get().place === 'none' && (plays() || awaited() ? toBar() : stop()), 1000);
      return;
    }
    if (drag || plays() || awaited()) toBar();
    else stop();
  };
}
function toBar() {
  const s = get().session;
  if (!s) return;
  const v = video();
  // Still loading: it starts once it can. Never started (its cover): it stays so.
  const hold = s.hold || (!v && s.player.ready && !s.player.autoPlay);
  const { upNext, previous } = s.player;
  set({ place: 'mini', session: { ...s, hold, player: { ...s.player, upNext: barStep(entryOf(upNext)), previous: barStep(entryOf(previous)), autoplayNext: false, autoPlay: v ? s.player.autoPlay : !hold } } });
}
const stop = () => {
  // Its window closes with it, unless the next video is on its way into it.
  if (!get().carrying) leavePip();
  set({ place: 'none', session: null, broken: false });
};

// ---------------------------------------------------------------- the bar's Next
/** A video the bar can go on to (Up next, a playlist's next or previous entry), and the address that plays it. */
interface BarEntry {
  name: string;
  metadataId: string;
  title: string;
  page: string;
}
type Step = { title: string; name?: string; metadataId?: string; page?: string } | null | undefined;
const entryOf = (x: Step): BarEntry | null => (x && x.name && x.metadataId && x.page ? { name: x.name, metadataId: x.metadataId, title: x.title, page: x.page } : null);
/** The page's Next or Previous, for the bar: it plays there, without opening the page. */
const barStep = (e: BarEntry | null) => (e ? { title: e.title, name: e.name, metadataId: e.metadataId, page: e.page, play: () => playInBar(e) } : null);
let stepped = false; // the bar went on to another video: it does not come in again
/** Plays `e` in the bar in place of its video. The bar loads it as it loads a page's video it was given early (MiniPlayer's Follow). */
function playInBar(e: BarEntry) {
  const cur = get().session;
  if (!cur || get().place !== 'mini') return;
  carryPip();
  save(true);
  last = { time: 0, duration: 0 };
  kept = false;
  maker = null;
  stepped = true;
  const item: PlayItem = { name: e.name, identifier: bare(e.metadataId), metadataId: e.metadataId, title: e.title, videoRef: null, page: e.page };
  const { theater, seekStep } = cur.player;
  goOnTo(keyOf(item));
  set({
    broken: false,
    // (`startUnread`: the bar looks up where it was left.)
    session: { id: newSession(), key: keyOf(item), item, hold: false, pages: [pageAddress(e.page)], player: { src: null, poster: '', ready: false, startUnread: true, theater, seekStep, autoPlay: true, meta: { title: e.title, artist: e.name } } },
  });
}

export function attachBar(el: HTMLElement, bar: HTMLElement): () => void {
  // It comes in by the flight: never by the bar's own entry animation as well. Nor when it goes on to the next video.
  if (flight) bar.dataset.landed = 'flight';
  else if (stepped) bar.dataset.landed = 'step';
  stepped = false;
  put(el);
  queueMicrotask(() => land(el));
  return () => {
    if (hostEl.parentNode === el) put(garage);
  };
}
export function close() {
  closedOwner = lastOwner;
  endRise();
  save(true);
  // The picks that were to play after it end with it: opened again, it starts a chain of its own.
  const item = usePlayerHost.getState().session?.item;
  if (item && useWatchQueue.getState().take(queueKey(item))) useWatchQueue.getState().clear();
  // Closed on purpose: the window closes too, also while a next video was on its way into it.
  endCarry();
  stop();
}
/** The drag's release: `leave` opens the page before, and the bar takes the video in any state. */
export function keepInBar(leave: () => void) {
  asked = true;
  leaving = false;
  leave();
  if (!leaving) asked = false; // nowhere to go: the page stays
}

// ---------------------------------------------------------------- the flight (FLIP)
interface Box {
  left: number;
  top: number;
  width: number;
}
interface Flight {
  from: Box;
  ms: number;
  easing: string;
  /** The movement has already begun (the page's drag, the bar's rise): go on from the same point of it. */
  startTime?: number | null;
  /** Where the bar's rise expected the page to have it, and where it is now if that was wrong. */
  expected?: { to: Box; now: Box };
}
let flight: Flight | null = null;
let flying: { a: Animation; el: HTMLElement } | null = null;
function endFlight() {
  const f = flying;
  flying = null;
  f?.a.cancel();
  f?.el.classList.remove('qt-flying');
}
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
/** Less motion asked for (Settings or the device): everything happens at once, without a flight. */
export const reducedMotion = (): boolean => document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The 16:9 picture in a player: a wide one (theater) has black sides, the bar's has none. */
function picture(r: DOMRect): Box {
  const width = Math.min(r.width, (r.height * 16) / 9);
  return { left: r.left + (r.width - width) / 2, top: r.top + (r.height - (width * 9) / 16) / 2, width };
}
/** The transform that shows the picture of a player resting at `rest` at `want`. */
function shownAt(rest: DOMRect, want: Box): string {
  const p = picture(rest);
  const s = want.width / p.width;
  return `translate3d(${want.left - rest.left - s * (p.left - rest.left)}px, ${want.top - rest.top - s * (p.top - rest.top)}px, 0) scale(${s})`;
}
/** Notes where the player is now (or `from`), for the place it goes to. */
export function takeOff(from?: DOMRect, f: Omit<Flight, 'from'> = { ms: 260, easing: EASE }) {
  const b = box();
  flight = b && !reducedMotion() && !document.fullscreenElement && !document.hidden ? { from: picture(from ?? b.getBoundingClientRect()), ...f } : null;
}
function land(el: HTMLElement) {
  let f = flight;
  flight = null;
  const b = box();
  endFlight(); // an earlier one, for another place
  if (!f || !b) return;
  const rest = el.getBoundingClientRect();
  if (!rest.width || !f.from.width) return;
  if (f.expected) {
    const to = picture(rest);
    const e = f.expected.to;
    // The page has it elsewhere: a short movement from where it is now, instead of the rest of the rise.
    if (Math.abs(e.left - to.left) + Math.abs(e.top - to.top) + Math.abs(e.width - to.width) > 2) f = { from: f.expected.now, ms: 180, easing: EASE };
  }
  const a = b.animate([{ transformOrigin: '0 0', transform: shownAt(rest, f.from) }, { transformOrigin: '0 0', transform: 'none' }], { duration: f.ms, easing: f.easing });
  flying = { a, el };
  if (f.startTime != null) a.startTime = f.startTime;
  el.classList.add('qt-flying');
  const done = () => flying?.a === a && endFlight();
  a.finished.then(done, done);
}

// ---------------------------------------------------------------- opening from the bar
/** Where the player sits on its page, scrolled to the top: the bar's picture can set off before that page is drawn. */
let home: (Box & { vw: number; vh: number }) | null = null;
function noteHome(el: HTMLElement) {
  if (document.fullscreenElement) return;
  const p = picture(el.getBoundingClientRect());
  home = p.width ? { ...p, top: p.top + (el.closest('.page-scroll')?.scrollTop ?? 0), vw: innerWidth, vh: innerHeight } : null;
}
let rise: { flight: () => Flight; end: () => void } | null = null;
function endRise() {
  rise?.end();
  rise = null;
}

/** Opens the video's page. The picture sets off at once; the page is drawn under it meanwhile. `from`: where a swipe left it. */
export function expand(go: (to: string) => void, from?: DOMRect) {
  const s = get().session;
  const b = box();
  if (!s || rise) return;
  const open = () => {
    opening = true;
    go(s.item.page);
  };
  // Floating: no flight from the bar; its page takes it out of the window (attachPage).
  if (inPip()) return open();
  const to = home && home.vw === innerWidth && home.vh === innerHeight ? home : null;
  const spot = hostEl.parentElement;
  const bar = spot?.closest<HTMLElement>('.mini-player');
  if (!b || !to || !spot || !bar || reducedMotion() || document.hidden) return open();
  const rest = spot.getBoundingClientRect();
  const start = picture(from ?? b.getBoundingClientRect());
  endFlight();
  const ms = 260;
  const a = b.animate([{ transformOrigin: '0 0', transform: shownAt(rest, start) }, { transformOrigin: '0 0', transform: shownAt(rest, to) }], { duration: ms, easing: EASE, fill: 'forwards' });
  spot.classList.add('qt-flying');
  bar.classList.add('qt-leaving');
  let back = 0;
  const me = {
    flight: (): Flight => {
      const startTime = a.startTime as number | null;
      const over = startTime != null && performance.now() - startTime >= ms;
      return { from: start, ms, easing: EASE, startTime, expected: { to, now: over ? to : picture(b.getBoundingClientRect()) } };
    },
    end: () => {
      window.clearTimeout(back);
      a.cancel();
      spot.classList.remove('qt-flying');
      bar.classList.remove('qt-leaving');
    },
  };
  rise = me;
  a.ready.then(
    () => {
      if (rise !== me) return;
      open();
      // Its page has no player yet (a slow node, a removed title): back into the bar.
      back = window.setTimeout(() => {
        a.reverse();
        a.finished.then(() => rise === me && endRise(), () => undefined);
      }, 1500);
    },
    () => undefined,
  );
}

/** Called by the router just before another page shows, with the old page still in place. True: no page cross-fade, the player moves by itself. */
setKeepsPlayer((to, q) => {
  const { place, session } = get();
  const again = opensSame(to, q);
  // The bar's own video opens (the bar, or any link to it): it flies up. Another page: the bar stays.
  if (place !== 'page' || !session) return again;
  if (asked) leaving = true;
  if (playsVideo(to, q) && !again) return false;
  if (document.fullscreenElement && !/^\/(video|playlist)\//.test(to)) void document.exitFullscreen().catch(() => undefined);
  if (again) return true;
  if (!asked && !plays() && !awaited()) return false;
  if (!asked) {
    if (slot) noteHome(slot);
    takeOff();
  } // else the drag has already said from where, and how it was moving
  return true;
});
