// Phone swipes: in from the left edge opens the side panel (and a swipe to the left closes it),
// and a pull down at the top of a feed refreshes it. One set of listeners on `window` serves both,
// on every page. Touch and pen only, in the phone layout only.
//
// The browser is told which moves are left to this file with `touch-action`
// (styles/touch-gestures.css), so scrolling never waits for a script: up and down always scrolls,
// sideways rows scroll, and only a move that could scroll nothing (to the right at a row's start,
// down at the top of a page that can be refreshed) comes here. A refresh without a pull (a tab
// tapped again at the top of its page: refreshPage) shows the same spinner, on every screen size.
import { useEffect, useRef } from 'react';
import { CancelledError, type Query } from '@tanstack/react-query';
import { queryClient } from './queries';
import { pageScroll, useIsShown } from './router';
import { errorText, toast, useUi } from './store';
import '../styles/touch-gestures.css';

/** The phone layout: the one with the drawer (layout.css). */
const PHONE = '(max-width: 760px)';
/** The drawer's start zone, in px from the left edge. Android keeps the first 20-24 for its own Back. */
const EDGE = 48;
/** Pixels a finger moves before a press becomes a swipe; a smaller move stays a tap. */
const LOCK = 10;
/** Released past this part of the drawer's width: it goes on to the other side. */
const COMMIT = 0.4;
/** A flick: px per ms over the last moments before the release. */
const FLING = 0.35;
/** How far the pull's spinner comes down for each px of the finger, and where letting go refreshes. */
const PULL_RATE = 0.5;
const PULL_AT = 60;
const PULL_MAX = 92;
/** Where the spinner waits while loading, and for how long: at least, and at most. */
const PULL_REST = 46;
const SPIN_MIN = 500;
const SPIN_MAX = 25_000;

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
/** Something is open over the page (a window, a menu, the bell's list): swipes there belong to it. */
const OVER = '[aria-modal="true"], .modal-backdrop, [role="menu"], .nameswitch-pop, .notify-pop';
/** Controls that use a sideways or downward drag themselves. */
const OWN = 'input[type="range"], [role="slider"], [data-no-swipe]';

function reducedMotion(): boolean {
  return document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function tick(): void {
  try {
    navigator.vibrate?.(10);
  } catch {
    // Not allowed here.
  }
}


// ---------------------------------------------------------------- what a pull refreshes

type Refresh = () => unknown;
/** The loaders of the page shown now. None: a pull does nothing there. */
const loaders = new Set<Refresh>();
/** The loaders of the refresh that is running (empty when none is). */
const running = new Set<Refresh>();
/** Set while the gestures are installed. */
let onLoaders: (() => void) | null = null;

/**
 * Adds a loader to the page shown now: a pull runs all of them, and its spinner stays until they
 * are done. `run` returns a promise; a rejected one shows a short message. Returns the function
 * that takes the loader away again (leaving the page).
 */
export function onPullRefresh(run: Refresh): () => void {
  loaders.add(run);
  onLoaders?.();
  return () => {
    loaders.delete(run);
    running.delete(run);
    onLoaders?.();
  };
}

/** onPullRefresh for a component: the pull works while it is shown (and `on`). */
export function usePullRefresh(run: Refresh, on = true): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  // Not for a page kept under a video: a pull there is the video's.
  const shown = useIsShown();
  const live = on && shown;
  useEffect(() => (live ? onPullRefresh(() => latest.current()) : undefined), [live]);
}

/** Set while the gestures are installed: a refresh of the page shown without a pull. */
let runRefresh: ((scroller: HTMLElement) => boolean) | null = null;

/**
 * Refreshes the page shown as a pull down does, with its spinner (on every screen size). False
 * when the page has nothing to refresh, or a refresh is on its way.
 */
export function refreshPage(): boolean {
  const el = pageScroll();
  return Boolean(el && runRefresh?.(el));
}

type Pages = { pages: unknown[]; pageParams: unknown[] };
const isPages = (d: unknown): d is Pages => Boolean(d) && Array.isArray((d as Pages).pages) && Array.isArray((d as Pages).pageParams);

const refetching = new Map<string, Promise<void>>();

async function again(q: Query): Promise<void> {
  const { data: before, dataUpdatedAt: updatedAt } = q.state;
  // A list that was scrolled far down starts again from its first page, not from all of them.
  if (isPages(before) && before.pages.length > 1)
    queryClient.setQueryData(q.queryKey, { pages: before.pages.slice(0, 1), pageParams: before.pageParams.slice(0, 1) }, { updatedAt });
  try {
    await q.fetch(undefined, { cancelRefetch: true });
  } catch (e) {
    if (e instanceof CancelledError) return;
    // The list that was there stays: the message says the refresh failed.
    if (before !== undefined) queryClient.setQueryData(q.queryKey, before, { updatedAt });
    throw e;
  }
}

/**
 * Fetches the queries of these kinds again, only the ones on screen now: the first part of their
 * key ('feed', 'playlists', …) or the first two ('scr/person'). Rejects when one failed, after
 * all have ended.
 */
export async function refetchShown(...kinds: string[]): Promise<void> {
  const shown = queryClient.getQueryCache().findAll({ type: 'active', predicate: ({ queryKey: [a, b] }) => kinds.includes(String(a)) || kinds.includes(`${a}/${b}`) });
  const ended = await Promise.allSettled(
    shown.map((q) => {
      let p = refetching.get(q.queryHash);
      if (!p) {
        p = again(q).finally(() => refetching.delete(q.queryHash));
        refetching.set(q.queryHash, p);
      }
      return p;
    }),
  );
  const failed = ended.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

// ---------------------------------------------------------------- the drawer, under the finger

interface Panel {
  el: HTMLElement;
  /** Stands in for the scrim, which the page only has while the drawer is open. */
  veil: HTMLElement;
  width: number;
  /** Where the finger took it, and how much of it showed then. */
  x0: number;
  from: number;
  timer: number;
}

/**
 * Moves `#qt-drawer` with the finger (transform and opacity only). Opening and closing go through
 * the store, as the menu button does, so focus, Escape and what is behind it work the same.
 */
function drawerSwipe() {
  let d: Panel | null = null;
  let ours = false;

  const clear = () => {
    if (!d) return;
    clearTimeout(d.timer);
    const { el, veil } = d;
    d = null;
    el.style.transition = el.style.transform = el.style.visibility = '';
    veil.remove();
    // Opened by a swipe: its scrim is dark already and must not fade in again.
    if (useUi.getState().drawer) el.dataset.qtSwipe = 'open';
    else delete el.dataset.qtSwipe;
  };
  const shown = (p: Panel, x: number) => {
    // The panel's edge catches up with the finger, which took it a little further in.
    const s = p.from ? p.width + x - p.x0 : ((x - p.x0) * p.width) / Math.max(1, p.width - p.x0);
    return Math.min(p.width, Math.max(0, s));
  };
  const stop = useUi.subscribe((s, was) => {
    if (s.drawer === was.drawer || ours) return;
    // Opened or closed some other way (a page change, Escape): that wins.
    if (d) clear();
    else if (!s.drawer) delete document.getElementById('qt-drawer')?.dataset.qtSwipe;
  });

  return {
    busy: () => d !== null,
    begin(x: number): boolean {
      const el = document.getElementById('qt-drawer');
      if (!el || d) return false;
      const open = useUi.getState().drawer;
      const veil = document.createElement('div');
      veil.className = 'qt-swipe-veil';
      veil.style.opacity = open ? '1' : '0';
      document.body.append(veil);
      el.dataset.qtSwipe = 'drag';
      el.style.transition = 'none';
      el.style.visibility = 'visible';
      const width = el.offsetWidth || 280;
      d = { el, veil, width, x0: x, from: open ? width : 0, timer: 0 };
      return true;
    },
    move(x: number) {
      if (!d || d.timer) return;
      const s = shown(d, x);
      d.el.style.transform = `translate3d(${(s - d.width).toFixed(1)}px, 0, 0)`;
      d.veil.style.opacity = (s / d.width).toFixed(3);
    },
    end(x: number, v: number, cancelled: boolean) {
      if (!d || d.timer) return;
      const s = shown(d, x);
      const was = d.from > 0;
      const far = was ? d.width - s : s;
      const speed = was ? -v : v;
      const open = !cancelled && speed > -FLING && (speed >= FLING || far >= d.width * COMMIT) ? !was : was;
      const left = open ? d.width - s : s;
      const ms = reducedMotion() || left < 1 ? 0 : Math.round(Math.min(240, Math.max(90, left / Math.max(Math.abs(v), d.width / 240))));
      d.el.style.transition = ms ? `transform ${ms}ms ${EASE}` : 'none';
      d.veil.style.transition = ms ? `opacity ${ms}ms linear` : 'none';
      d.el.style.transform = open ? 'translate3d(0, 0, 0)' : 'translate3d(-102%, 0, 0)';
      d.veil.style.opacity = open ? '1' : '0';
      d.timer = window.setTimeout(clear, ms + 20);
      if (open === was) return;
      // Opened as by the menu button: closing gives focus back to the top bar, never to a text
      // field that had it (its keyboard would come up).
      if (open) [...document.querySelectorAll<HTMLElement>('.topbar .icon-btn')].find((b) => b.getClientRects().length)?.focus({ preventScroll: true });
      ours = true;
      useUi.getState().setDrawer(open);
      ours = false;
    },
    clear,
    remove() {
      stop();
      clear();
    },
  };
}

// ---------------------------------------------------------------- the pull's spinner

/** A round spinner that comes down from under the top bar, and the refresh itself. */
function pullDown() {
  let el: HTMLElement | null = null;
  let icon: HTMLElement;
  let note: HTMLElement;
  let state: 'idle' | 'pull' | 'ready' | 'busy' | 'away' = 'idle';
  let y = 0;
  let timer = 0;
  // Counts refreshes: one that was given up (the page went away) must not end the next one.
  let turn = 0;

  const set = (s: typeof state) => {
    state = s;
    if (el) el.dataset.state = s;
  };
  const build = () => {
    if (el) return;
    el = document.createElement('div');
    el.className = 'qt-pull';
    el.innerHTML =
      '<span class="qt-pull-ball" aria-hidden="true"><span class="qt-pull-turn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></span></span>' +
      '<span class="qt-pull-text" aria-hidden="true">Release to refresh</span><span class="sr-only" role="status"></span>';
    icon = el.querySelector<HTMLElement>('.qt-pull-turn')!;
    note = el.querySelector<HTMLElement>('[role="status"]')!;
    document.body.append(el);
  };
  const draw = (to: number, ms = 0) => {
    y = to;
    if (!el) return;
    el.style.transition = ms ? `transform ${ms}ms ${EASE}, opacity ${ms}ms linear` : 'none';
    el.style.transform = `translate3d(0, ${to.toFixed(1)}px, 0)`;
    el.style.opacity = Math.min(1, to / 24).toFixed(3);
  };
  const away = () => {
    clearTimeout(timer);
    const ms = reducedMotion() ? 0 : 180;
    set('away');
    draw(0, ms);
    timer = window.setTimeout(() => {
      set('idle');
      icon.style.transform = '';
    }, ms + 20);
  };

  const refresh = async () => {
    const mine = ++turn;
    set('busy');
    icon.style.transform = '';
    draw(PULL_REST, reducedMotion() ? 0 : 180);
    note.textContent = 'Refreshing…';
    for (const run of loaders) running.add(run);
    const start = performance.now();
    const work = Promise.all([...running].map(async (run) => run())).then(
      () => 'done' as const,
      (e: unknown) => ({ e }),
    );
    let cut = 0;
    const result = await Promise.race([work, new Promise<'slow'>((r) => (cut = window.setTimeout(() => r('slow'), SPIN_MAX)))]);
    clearTimeout(cut);
    const early = SPIN_MIN - (performance.now() - start);
    if (early > 0) await new Promise((r) => setTimeout(r, early));
    if (mine !== turn) return;
    running.clear();
    note.textContent = result === 'done' ? 'Refreshed' : '';
    away();
    if (result === 'slow') toast.info('Still loading', 'The node is slow to answer. The page updates once it does.');
    else if (result !== 'done') toast.error('Could not refresh', errorText(result.e));
  };

  /** Under the top of the page's scroller, centred on it (beside the side bar on computers). */
  const place = (scroller: HTMLElement) => {
    const r = scroller.getBoundingClientRect();
    el!.style.top = `${Math.round(r.top)}px`;
    el!.style.left = `${Math.round(r.left)}px`;
    el!.style.right = `${Math.round(Math.max(0, innerWidth - r.right))}px`;
  };

  return {
    busy: () => state === 'busy',
    begin(scroller: HTMLElement) {
      build();
      clearTimeout(timer);
      place(scroller);
      note.textContent = '';
      set('pull');
      draw(0);
    },
    /** A refresh without a pull: the spinner comes down and turns as for a pull. False: nothing to refresh, or one is on its way. */
    run(scroller: HTMLElement): boolean {
      if (state === 'busy' || !loaders.size) return false;
      build();
      clearTimeout(timer);
      place(scroller);
      note.textContent = '';
      draw(0);
      // Drawn at the top first, so it comes down from there.
      void el!.offsetHeight;
      void refresh();
      return true;
    },
    /** `dy`: how far the finger is below where it took the page. */
    move(dy: number) {
      const at = Math.max(0, dy) * PULL_RATE;
      const to = at <= PULL_AT ? at : Math.min(PULL_MAX, PULL_AT + (at - PULL_AT) * 0.4);
      draw(to);
      icon.style.transform = `rotate(${Math.round(to * 4.5)}deg)`;
      const ready = to >= PULL_AT;
      if (ready === (state === 'ready')) return;
      set(ready ? 'ready' : 'pull');
      if (ready) tick();
    },
    end(cancelled: boolean) {
      if (cancelled || y < PULL_AT || !loaders.size) away();
      else void refresh();
    },
    /** The page that was being refreshed is gone. */
    drop() {
      if (state !== 'busy') return;
      turn++;
      running.clear();
      note.textContent = '';
      away();
    },
    remove() {
      turn++;
      running.clear();
      clearTimeout(timer);
      el?.remove();
      el = null;
      state = 'idle';
    },
  };
}

// ---------------------------------------------------------------- one finger

interface Press {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  /** What this press may become. */
  edge: boolean;
  shut: boolean;
  pull: HTMLElement | null;
  /** What it is, once it moved far enough, and the y it was at then. */
  on: 'drawer' | 'pull' | null;
  y1: number;
  pts: { x: number; t: number }[];
}

/**
 * Installs both swipes for the whole app. `busy` (optional) holds them back while another gesture
 * has the finger. Returns the function that removes them.
 */
export function installTouchGestures(o: { busy?: () => boolean } = {}): () => void {
  const phone = matchMedia(PHONE);
  const drawer = drawerSwipe();
  const spinner = pullDown();
  let press: Press | null = null;
  let frame = 0;
  // The click a swipe can leave behind must not open what was under the finger.
  let quiet: { until: number; x: number; y: number } | null = null;

  const held = () => {
    const root = document.documentElement.dataset;
    // A phone held sideways on the watch page: the video has the whole frame (player-touch.css).
    const sideways = root.watch === 'side' && innerWidth > innerHeight;
    return Boolean(document.fullscreenElement || sideways || root.search === 'open' || o.busy?.() || document.querySelector(OVER));
  };

  // <div class="page-scroll" data-qt-pull="on">: at the top of a page that can be refreshed, a
  // move down is left to this file.
  const mark = () => {
    const el = pageScroll();
    if (!el) return;
    const on = phone.matches && loaders.size > 0 && el.scrollTop < 1;
    if (on !== (el.dataset.qtPull === 'on')) {
      if (on) el.dataset.qtPull = 'on';
      else delete el.dataset.qtPull;
    }
  };
  // A row that was scrolled (data-qt-x) takes moves to the right again, also at the edge.
  const onScroll = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    if (el.classList.contains('page-scroll')) return mark();
    const on = el.scrollLeft > 4;
    if (on !== el.hasAttribute('data-qt-x')) el.toggleAttribute('data-qt-x', on);
  };

  const draw = () => {
    frame = 0;
    if (press?.on === 'drawer') drawer.move(press.x);
    else if (press?.on === 'pull') spinner.move(press.y - press.y1);
  };
  const unfollow = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const finish = (cancelled: boolean, now = performance.now()) => {
    const p = press;
    press = null;
    unfollow();
    if (!p?.on) return;
    quiet = { until: performance.now() + 350, x: p.x, y: p.y };
    if (p.on === 'pull') {
      spinner.move(p.y - p.y1);
      return spinner.end(cancelled);
    }
    // Speed over the last 100 ms: a finger that stopped before it lifted has none.
    const pts = p.pts.filter((at) => at.t >= now - 100);
    const a = pts[0];
    const b = pts[pts.length - 1];
    drawer.end(p.x, a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0, cancelled);
  };

  const onMove = (e: PointerEvent) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    p.x = e.clientX;
    p.y = e.clientY;
    p.pts.push({ x: p.x, t: e.timeStamp });
    if (p.pts.length > 12) p.pts.shift();
    if (!p.on) {
      const dx = p.x - p.x0;
      const dy = p.y - p.y0;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK) return;
      const side = Math.abs(dx) >= Math.abs(dy);
      const swipe = side && (dx > 0 ? p.edge : p.shut);
      const pull = !side && dy > 0 && p.pull && p.pull.scrollTop < 1 ? p.pull : null;
      if ((!swipe && !pull) || held() || (swipe && !drawer.begin(p.x))) {
        press = null;
        return unfollow();
      }
      p.on = swipe ? 'drawer' : 'pull';
      p.y1 = p.y;
      if (pull) spinner.begin(pull);
    }
    if (!frame) frame = requestAnimationFrame(draw);
  };
  // Released; or taken away (pointercancel): the browser scrolls, or Android took it for Back.
  const onUp = (e: PointerEvent) => {
    if (press && e.pointerId === press.id) finish(e.type === 'pointercancel', e.timeStamp);
  };

  const onDown = (e: PointerEvent) => {
    quiet = null;
    // A second finger (a pinch), or a press whose end never came: let go.
    if (press) finish(true);
    if (e.pointerType === 'mouse' || !e.isPrimary || e.button > 0 || !phone.matches || drawer.busy()) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest(OWN)) return;
    const open = useUi.getState().drawer;
    const page = open ? null : t.closest<HTMLElement>('.shell > .main');
    const edge = Boolean(page) && e.clientX <= EDGE;
    const shut = open && Boolean(t.closest('#qt-drawer, .mobile-scrim'));
    const scroller = page && loaders.size && !spinner.busy() ? t.closest<HTMLElement>('.page-scroll') : null;
    const pull = scroller && scroller.scrollTop < 1 ? scroller : null;
    if ((!edge && !shut && !pull) || held()) return;
    // An element that takes every touch itself (the seek bar, a drag handle).
    for (let el: Element | null = t; el && el !== page; el = el.parentElement) if (getComputedStyle(el).touchAction === 'none') return;
    press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, edge, shut, pull, on: null, y1: 0, pts: [{ x: e.clientX, t: e.timeStamp }] };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  };

  const onClick = (e: MouseEvent) => {
    const q = quiet;
    quiet = null;
    if (!q || performance.now() > q.until || Math.hypot(e.clientX - q.x, e.clientY - q.y) > 24) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onLayout = () => {
    if (press) finish(true);
    drawer.clear();
    mark();
  };

  onLoaders = () => {
    if (!running.size) spinner.drop();
    mark();
  };
  runRefresh = spinner.run;
  mark();
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  phone.addEventListener('change', onLayout);
  return () => {
    press = null;
    unfollow();
    onLoaders = null;
    runRefresh = null;
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('scroll', onScroll, true);
    phone.removeEventListener('change', onLayout);
    drawer.remove();
    spinner.remove();
    delete pageScroll()?.dataset.qtPull;
  };
}
