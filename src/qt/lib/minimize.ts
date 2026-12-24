import { useEffect, useRef, type RefObject } from 'react';
import { longPressActive } from './longPress';
import { swipeFade, swipeFollow, swipeLeaves } from './playerKeys';
import { playsVideo, reducedMotion, takeOff } from './playerHost';
import { backTarget, goBack, href, keptAddress, navigate, useRoute } from './router';
import '../styles/minimize.css';

// Drag the video down to minimize it (phones and tablets): the watch page follows
// the finger, shrinking towards the bottom bar, and a release far or fast enough goes back to the
// page before while the video plays on in the mini player (lib/playerHost.ts). Also the mini
// player bar's swipes.

/** Pixels a finger moves before a press becomes a drag; a smaller move stays a tap. */
const LOCK = 10;
/** Released past this part of the way down: minimize. */
const COMMIT = 0.3;
/** A flick: px per ms over the last moments before release. */
const FLING = 0.45;
/** Layouts where the player spans the page (phones and tablets). */
const LAYOUT = '(max-width: 1180px)';
/** The mini player as a bar above the phone nav (qtube.css). */
export const BAR = '(max-width: 760px), (max-height: 500px) and (pointer: coarse), (max-height: 500px) and (hover: none)';
/** A drag never starts on these: the seek bar, buttons, menus and fields keep their own touch. */
const NO_DRAG =
  'button, a[href], input, select, textarea, label, [role="button"], [role="slider"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="dialog"], [role="listbox"], [contenteditable="true"], [contenteditable=""], .qp-bar, .qp-menu, [data-no-minimize]';
/** The large play buttons in the middle of the picture and Back / Forward beside them, where a thumb lands: a tap is theirs, a drag is not. */
const DRAG_OK = '.qp-bigplay, .qp-center, .qp-skip';

// ---------------------------------------------------------------- one finger, followed

// The click a drag leaves behind must not tap the player or open the bar's video.
let quietUntil = 0;
let quietOn = false;
function quietClicks(ms: number) {
  quietUntil = performance.now() + ms;
  if (quietOn) return;
  quietOn = true;
  window.addEventListener(
    'click',
    (e) => {
      if (performance.now() > quietUntil) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}

interface Follow {
  /** At the press: may this press become a drag? */
  start(e: PointerEvent): boolean;
  /** It moved LOCK px from (x0, y0): take it (true) or leave it to the page (false). */
  lock(dx: number, dy: number, x0: number, y0: number): boolean;
  /** Once per frame while dragging. */
  move(dx: number, dy: number): void;
  /** Released (velocities in px/ms) or taken away by the system or a second finger. */
  end(dx: number, dy: number, vx: number, vy: number, cancelled: boolean): void;
}

/** Follows one touch or pen press on `el` (never the mouse). Returns the function that stops it. */
function follow(el: HTMLElement, h: Follow): () => void {
  let d: { id: number; x0: number; y0: number; dx: number; dy: number; on: boolean; pts: { x: number; y: number; t: number }[] } | null = null;
  let frame = 0;
  const draw = () => {
    frame = 0;
    if (d?.on) h.move(d.dx, d.dy);
  };
  const stop = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('pointerdown', onOther, true);
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const finish = (e: PointerEvent | null, cancelled: boolean) => {
    const was = d;
    d = null;
    stop();
    if (!was?.on) return;
    quietClicks(400);
    // Speed over the last 100 ms of moving (of a single move: since the one before); a finger that
    // rested before lifting has none.
    const now = e?.timeStamp ?? performance.now();
    const last = was.pts.length - 1;
    const b = was.pts[last];
    let i = last;
    while (i > 0 && was.pts[i - 1].t >= b.t - 100) i--;
    if (i === last && i > 0) i--;
    const a = was.pts[i];
    const dt = now - b.t > 80 ? 0 : b.t - a.t;
    h.end(was.dx, was.dy, dt > 0 ? (b.x - a.x) / dt : 0, dt > 0 ? (b.y - a.y) / dt : 0, cancelled);
  };
  const onMove = (e: PointerEvent) => {
    if (!d || e.pointerId !== d.id) return;
    d.dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    // A busy phone sends several moves as one event: each of them counts for the speed.
    const all = e.getCoalescedEvents?.() ?? [];
    for (const m of all.length ? all : [e]) d.pts.push({ x: m.clientX, y: m.clientY, t: m.timeStamp });
    if (d.pts.length > 24) d.pts.splice(0, d.pts.length - 24);
    if (!d.on) {
      if (Math.max(Math.abs(d.dx), Math.abs(d.dy)) < LOCK) return;
      if (!h.lock(d.dx, d.dy, d.x0, d.y0)) {
        d = null;
        stop();
        return;
      }
      d.on = true;
      quietClicks(60_000);
    }
    if (!frame) frame = requestAnimationFrame(draw);
  };
  const onUp = (e: PointerEvent) => {
    if (d && e.pointerId === d.id) finish(e, false);
  };
  const onCancel = (e: PointerEvent) => {
    if (d && e.pointerId === d.id) finish(e, true);
  };
  // A second finger (a pinch, a two-finger gesture): let go.
  const onOther = (e: PointerEvent) => {
    if (d && e.pointerId !== d.id) finish(e, true);
  };
  const onDown = (e: PointerEvent) => {
    if (d || e.pointerType === 'mouse' || !e.isPrimary || e.button > 0 || !h.start(e)) return;
    d = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, on: false, pts: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('pointerdown', onOther, true);
  };
  el.addEventListener('pointerdown', onDown);
  return () => {
    el.removeEventListener('pointerdown', onDown);
    if (d?.on) finish(null, true);
    d = null;
    stop();
  };
}

// ---------------------------------------------------------------- the watch page: drag down to minimize

/** Where the bar's picture will be: the phone bar above the bottom nav, else the corner player. */
function barSpot(): { left: number; top: number; width: number } {
  if (matchMedia(BAR).matches) {
    const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
    const bottom = nav && nav.height > 0 ? nav.top - 6 : innerHeight - 8;
    return { left: 8, top: bottom - 64, width: (64 * 16) / 9 };
  }
  const width = Math.min(340, innerWidth - 32);
  return { left: innerWidth - 22 - width, top: innerHeight - 22 - 56 - (width * 9) / 16, width };
}

/** A press on the shown controls (the seek bar and the button rows; their empty parts let taps through to the video). */
function onControls(zone: HTMLElement, x: number, y: number): boolean {
  const band = zone.querySelector('.qp-controls.show');
  if (!band) return false;
  const r = band.getBoundingClientRect();
  let top = r.bottom;
  for (const kid of Array.from(band.children)) {
    const k = kid.getBoundingClientRect();
    if (k.height > 0) top = Math.min(top, k.top);
  }
  // The seek bar's finger strip reaches 14 px above it (player-touch.css).
  return x >= r.left && x <= r.right && y >= top - 14 && y <= r.bottom;
}

/** The page under the video goes out of sight again, or is the page shown by now. */
function hideUnder(el?: HTMLElement | null) {
  if (!el) return;
  el.style.opacity = '';
  el.style.transition = '';
  if (el.dataset.kept) el.dataset.kept = '';
}

export interface MinimizeOptions {
  /** Released far or fast enough, and on its way to the bar: leave the page (keepInBar in playerHost.ts). */
  onMinimize: () => void;
  /** The page that follows the finger. Default: the `.watch2` around the zone. */
  page?: HTMLElement;
}

/**
 * Drag down on `zone` (the watch page's `.watch-player`) to minimize. Touch and pen only, in
 * phone and tablet layouts, with the page scrolled to the top, never in full screen or with a
 * phone held sideways. Taps, double taps, the seek bar, buttons, sideways moves and page
 * scrolling stay with the player and the page. Returns the function that removes it.
 */
export function attachMinimize(zone: HTMLElement, o: MinimizeOptions): () => void {
  const page = o.page ?? zone.closest<HTMLElement>('.watch2') ?? zone;
  const scroller = zone.closest<HTMLElement>('.page-scroll') ?? (document.scrollingElement as HTMLElement | null);
  const layout = matchMedia(LAYOUT);
  const allowed = () => !document.fullscreenElement && document.documentElement.dataset.watch !== 'side' && layout.matches && (!scroller || scroller.scrollTop < 1);

  // While a drag can start, the player leaves downward moves to this script (minimize.css), so
  // the browser does not take them as a scroll. Lower down the page they scroll it as before.
  const mark = () => {
    const v = allowed() ? 'on' : 'off';
    if (zone.dataset.qtMin !== v) zone.dataset.qtMin = v;
  };
  mark();
  scroller?.addEventListener('scroll', mark, { passive: true });
  window.addEventListener('resize', mark);
  document.addEventListener('fullscreenchange', mark);
  layout.addEventListener?.('change', mark);
  const watchMark = new MutationObserver(mark);
  watchMark.observe(document.documentElement, { attributes: true, attributeFilter: ['data-watch'] });

  let g: {
    player: DOMRect;
    origin: { x: number; y: number };
    spot: { left: number; top: number };
    /** The scale at the bar. */
    s: number;
    /** Where the finger grabbed the player. */
    y0: number;
    travel: number;
    fade: HTMLElement[];
    /** The page before, waiting under this one: it comes in as this one goes. */
    under: HTMLElement | null;
  } | null = null;
  let busy = false;
  let timer = 0;
  let left = false;

  const draw = (p: number) => {
    if (!g) return;
    const s = 1 - p * (1 - g.s);
    // The player's top left corner: the grabbed point stays under the finger going down; across,
    // it slides to the bar's side.
    const qx = g.player.left + (g.spot.left - g.player.left) * p;
    const qy = g.y0 + p * g.travel - s * (g.y0 - g.player.top);
    const tx = qx - g.origin.x - s * (g.player.left - g.origin.x);
    const ty = qy - g.origin.y - s * (g.player.top - g.origin.y);
    page.style.transform = p > 0 ? `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(4)})` : '';
    const op = p > 0 ? String(Math.max(0, 1 - p * 2.5).toFixed(3)) : '';
    for (const el of g.fade) el.style.opacity = op;
    if (g.under) g.under.style.opacity = Math.min(1, p * 2.5).toFixed(3);
  };
  const timed = (ms: number) => {
    if (!g) return;
    const t = ms ? `transform ${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)` : '';
    page.style.transition = t;
    for (const el of g.fade) el.style.transition = ms ? `opacity ${ms}ms linear` : '';
    if (g.under) g.under.style.transition = ms ? `opacity ${ms}ms linear` : '';
  };
  const reset = () => {
    if (g) for (const el of g.fade) {
      el.style.opacity = '';
      el.style.transition = '';
      el.classList.remove('qt-min-fade');
    }
    hideUnder(g?.under);
    page.style.transform = '';
    page.style.transition = '';
    page.classList.remove('qt-min-drag');
    g = null;
    busy = false;
  };

  const stopFollow = follow(zone, {
    start: (e) => {
      // (With the player's menu open a press beside it only closes the menu.)
      if (busy || !allowed() || zone.querySelector('.qp-menu, .qp-subs-menu')) return false;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || !zone.contains(t)) return false;
      const hit = t.closest(NO_DRAG);
      if (hit && zone.contains(hit) && !hit.matches(DRAG_OK)) return false;
      return !onControls(zone, e.clientX, e.clientY);
    },
    lock: (dx, dy, _x0, startY) => {
      // Mostly straight down; anything else stays with the player and the page. A press held on
      // the player (2× while held) is not a drag.
      if (dy < LOCK || Math.abs(dx) > dy * 0.75 || !allowed() || longPressActive()) return false;
      const player = zone.getBoundingClientRect();
      const box = page.getBoundingClientRect();
      const spot = barSpot();
      const s = Math.min(1, spot.width / (player.width || 1));
      const y0 = Math.min(player.bottom, Math.max(player.top, startY));
      // Everything beside the player, up to the page (a title's poster and text are in its grid).
      const fade: HTMLElement[] = [];
      for (let n: HTMLElement = zone; n !== page && n.parentElement; n = n.parentElement) for (const c of Array.from(n.parentElement.children)) if (c !== n && c instanceof HTMLElement) fade.push(c);
      fade.forEach((el) => el.classList.add('qt-min-fade'));
      page.classList.add('qt-min-drag');
      const under = leaveTarget().to === keptAddress() ? document.querySelector<HTMLElement>('.page-scroll[data-kept]') : null;
      if (under) under.dataset.kept = 'shown';
      g = { player, origin: { x: box.left, y: box.top }, spot, s, y0, travel: Math.max(120, spot.top - y0 + s * (y0 - player.top)), fade, under };
      return true;
    },
    move: (_dx, dy) => {
      if (g) draw(Math.min(1, Math.max(0, dy / g.travel)));
    },
    end: (_dx, dy, _vx, vy, cancelled) => {
      if (!g) return;
      const p = Math.min(1, Math.max(0, dy / g.travel));
      const go = !cancelled && ((p >= COMMIT && vy > -FLING) || (vy >= FLING && dy >= 30));
      const still = reducedMotion();
      busy = true;
      if (go) {
        const done = () => {
          o.onMinimize();
          // The page normally goes away now. If it is still here (nothing to go back to), put it back.
          timer = window.setTimeout(() => page.isConnected && reset(), 1500);
        };
        if (still) return done();
        // The page goes on towards the bar by itself (on the compositor) while the page before is
        // drawn; the player then goes on from the same point of the same movement in the bar.
        const ms = Math.round(140 + 160 * (1 - p));
        const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
        const from = (zone.querySelector('.qplayer') ?? zone).getBoundingClientRect();
        const at = page.style.transform || 'none';
        for (const el of g.fade) el.style.transition = 'opacity 90ms linear';
        if (g.under) g.under.style.transition = 'opacity 90ms linear';
        draw(1);
        const a = page.animate([{ transform: at }, { transform: page.style.transform }], { duration: ms, easing });
        const leave = () => {
          if (left) return;
          takeOff(from, { ms, easing, startTime: a.startTime as number | null });
          done();
        };
        a.ready.then(leave, leave);
        return;
      }
      if (still) return reset();
      const ms = Math.round(120 + 100 * p);
      timed(ms);
      draw(0);
      for (const el of g.fade) el.style.opacity = '1';
      timer = window.setTimeout(reset, ms + 20);
    },
  });

  return () => {
    stopFollow();
    // Left another way while it was still moving down: that page change stands, no second one.
    left = true;
    window.clearTimeout(timer);
    scroller?.removeEventListener('scroll', mark);
    window.removeEventListener('resize', mark);
    document.removeEventListener('fullscreenchange', mark);
    layout.removeEventListener?.('change', mark);
    watchMark.disconnect();
    delete zone.dataset.qtMin;
    if (page.isConnected) reset();
    else hideUnder(g?.under);
  };
}

/**
 * attachMinimize for a component: `zone` is what holds the player (the watch page's `.watch-player`),
 * `on` while a player is there, `page` the selector of the page that follows the finger.
 */
export function useMinimizeGesture(zone: RefObject<HTMLElement | null>, onMinimize: () => void, o: { on?: boolean; page?: string } = {}): void {
  const { on = true, page } = o;
  const latest = useRef(onMinimize);
  useEffect(() => {
    latest.current = onMinimize;
  });
  useEffect(() => {
    const el = zone.current;
    if (!el || !on) return;
    return attachMinimize(el, { onMinimize: () => latest.current(), page: page ? (el.closest<HTMLElement>(page) ?? undefined) : undefined });
  }, [zone, on, page]);
}

// ---------------------------------------------------------------- where minimize goes

// The pages shown lately, newest last (useRouteTrail, from the always-mounted mini player).
const trail: { to: string; watch: boolean; nav: number }[] = [];

/** Keeps the trail of pages shown. Called by MiniPlayer, which the Shell always mounts. */
export function useRouteTrail(): void {
  const { path, query, nav } = useRoute();
  const qs = query.toString();
  useEffect(() => {
    const base = href('/').slice(0, -1);
    let p = location.pathname;
    if (base && p.startsWith(base)) p = p.slice(base.length);
    const to = (p || '/') + location.search;
    const watch = playsVideo(path, new URLSearchParams(qs));
    const last = trail[trail.length - 1];
    if (last && last.nav === nav) {
      last.to = to;
      last.watch = watch;
      return;
    }
    trail.push({ to, watch, nav });
    if (trail.length > 12) trail.shift();
  }, [path, qs, nav]);
}

/**
 * Where the watch page is left for: the page before it, as the app's Back (Home after a deep
 * link). When that is another video (or the playlist's entry before), it would take over from the
 * mini player: then the last page that is not a video (Home if none).
 */
function leaveTarget(): { to: string; back: boolean } {
  const before = backTarget() ?? '/';
  const [path, query] = before.split('?');
  if (!playsVideo(path, new URLSearchParams(query))) return { to: before, back: true };
  for (let i = trail.length - 2; i >= 0; i--) if (!trail[i].watch) return { to: trail[i].to, back: false };
  return { to: '/', back: false };
}

/** Leave the watch page for the page before it, at its scroll spot. */
export function leaveWatch(): void {
  const { to, back } = leaveTarget();
  if (back) goBack(true);
  else navigate(to, { step: true });
}

// ---------------------------------------------------------------- full screen: drag down to leave it

/** A press this close to the top is Android's own: its swipe from the edge brings the system bars. */
const EDGE = 48;
/** What is open over the full-screen video: a press beside it only closes it. */
const OPEN_OVER = '.qp-menu, .qp-subs-menu, .qp-subs-sheet, [role="menu"], [role="dialog"]';
/** How long the video takes to spring back after a short drag. */
const SPRING_MS = 180;

/**
 * Full screen on a phone: dragging the video down makes it follow the finger at half its way,
 * fading a little, and letting go far or fast enough leaves full screen; a short drag springs
 * back. Touch and pen only. Not from the top edge, the seek bar, buttons or menus, nor while a
 * press holds the video at 2×; sideways and upward drags are left alone, and a second finger lets
 * go (a pinch). Returns the function that removes it.
 */
export function attachFullSwipe(player: HTMLElement): () => void {
  let timer = 0;
  let after: (() => void) | null = null;
  const reset = () => {
    window.clearTimeout(timer);
    if (after) document.removeEventListener('fullscreenchange', after);
    after = null;
    player.style.transform = '';
    player.style.opacity = '';
    player.style.transition = '';
    player.style.willChange = '';
  };
  const height = () => player.clientHeight || innerHeight;
  const draw = (dy: number) => {
    const y = swipeFollow(dy);
    player.style.transform = y > 0 ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
    player.style.opacity = y > 0 ? swipeFade(y, height()).toFixed(3) : '';
  };
  const stopFollow = follow(player, {
    start: (e) => {
      const full = document.fullscreenElement;
      if (!full || !full.contains(player) || e.clientY < EDGE || longPressActive() || full.querySelector(OPEN_OVER)) return false;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || !player.contains(t)) return false;
      const hit = t.closest(NO_DRAG);
      if (hit && player.contains(hit) && !hit.matches(DRAG_OK)) return false;
      return !onControls(player, e.clientX, e.clientY);
    },
    lock: (dx, dy) => {
      // Mostly straight down; a press held at 2× is not a drag.
      if (dy < LOCK || Math.abs(dx) > dy * 0.75 || !document.fullscreenElement || longPressActive()) return false;
      reset();
      player.style.willChange = 'transform, opacity';
      return true;
    },
    move: (_dx, dy) => draw(dy),
    end: (_dx, dy, _vx, vy, cancelled) => {
      if (!cancelled && document.fullscreenElement && swipeLeaves(dy, vy, height())) {
        // The video stays where the finger left it until full screen has ended.
        after = reset;
        document.addEventListener('fullscreenchange', after);
        timer = window.setTimeout(reset, 1000);
        void document.exitFullscreen().catch(reset);
        return;
      }
      if (reducedMotion() || !player.style.transform) return reset();
      player.style.transition = `transform ${SPRING_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity ${SPRING_MS}ms linear`;
      player.style.transform = '';
      player.style.opacity = '';
      timer = window.setTimeout(reset, SPRING_MS + 20);
    },
  });
  return () => {
    stopFollow();
    reset();
  };
}

// ---------------------------------------------------------------- the mini player bar

/**
 * The phone bar's swipes: up opens the video, down or sideways closes it. The bar follows the
 * finger; a short swipe springs back. Taps stay taps. `expand` gets where a swipe up left the
 * picture. Returns the function that removes it.
 */
export function attachBarSwipe(bar: HTMLElement, on: { expand: (from?: DOMRect) => void; close: () => void }): () => void {
  const phone = matchMedia(BAR);
  let side = false;
  let w = 1;
  let h = 1;
  let busy = false;
  const put = (tx: number, ty: number, op: number, ms = 0) => {
    bar.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity ${ms}ms linear` : '';
    bar.style.transform = tx || ty ? `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)` : '';
    bar.style.opacity = op < 1 ? op.toFixed(3) : '';
  };
  const settle = () => {
    bar.classList.remove('qt-swiping');
    put(0, 0, 1);
    busy = false;
  };
  const away = (tx: number, ty: number) => {
    busy = true;
    if (reducedMotion()) {
      settle();
      return on.close();
    }
    put(tx, ty, 0, 160);
    window.setTimeout(() => {
      settle();
      on.close();
    }, 160);
  };
  const back = () => {
    if (reducedMotion()) return settle();
    busy = true;
    put(0, 0, 1, 160);
    window.setTimeout(settle, 170);
  };
  return follow(bar, {
    // Not from its seek bar, which a finger drags sideways to seek.
    start: (e) => phone.matches && !busy && !(e.target instanceof Element && e.target.closest('.mini-seek')),
    lock: (dx, dy) => {
      // The finger that opened the video's actions does not move the bar behind them.
      if (longPressActive()) return false;
      // Sideways or up and down, whichever is more.
      side = Math.abs(dx) > Math.abs(dy);
      w = bar.offsetWidth || 1;
      h = bar.offsetHeight || 1;
      bar.dataset.landed ??= 'swipe'; // its entry animation must not start over (player-host.css)
      bar.classList.add('qt-swiping');
      return true;
    },
    move: (dx, dy) => {
      if (side) put(dx, 0, 1 - Math.min(1, Math.abs(dx) / w) * 0.8);
      else if (dy > 0) put(0, dy, 1 - Math.min(1, dy / (h * 1.5)) * 0.8);
      else put(0, dy * 0.35, 1);
    },
    end: (dx, dy, vx, vy, cancelled) => {
      if (cancelled) return back();
      if (side) {
        if (Math.abs(dx) > w * 0.3 || (Math.abs(vx) >= FLING && Math.abs(dx) > 24 && Math.sign(vx) === Math.sign(dx))) return away(Math.sign(dx) * w, 0);
      } else if (dy > 0) {
        if (dy > h * 0.45 || (vy >= FLING && dy > 16)) return away(0, h * 1.5);
      } else if (dy < -24 || (vy <= -FLING && dy < -12)) {
        const from = bar.querySelector('.qplayer')?.getBoundingClientRect();
        settle();
        return on.expand(from);
      }
      back();
    },
  });
}
