// Hold a finger on any video in a list (about half a second, without moving), right-click it with
// the mouse, or press the ContextMenu key (or Shift+F10) on it: its actions open (Save for later,
// Copy link, Download). One set of listeners on `window` serves every list, including lists that
// mount later. A video is the nearest link to a watch page (cards, rows, side lists, search
// results, the Super Like strip) or an element with `data-video` (items that are not such a link:
// the mini player, playlist entries, screen-mode posters, Revs). The actions themselves are loaded
// on first use (components/VideoActions.tsx).
import { href } from './router';
import { toast } from './store';

/** What was pressed: a Q-Tube video (`id` is its listing or file id) or a Rev. */
export interface VideoTarget {
  kind: 'video' | 'rev';
  name: string;
  id: string;
}

export interface VideoActionsRequest {
  target: VideoTarget;
  /** The item pressed: the popover sits by it and focus goes back to it. */
  el: HTMLElement;
  via: 'touch' | 'mouse' | 'keyboard';
  /** Where it was pressed (keyboard: the item's corner). */
  x: number;
  y: number;
}

/** `data-video` for an item that is not a link to its watch page. */
export const videoAttr = (name: string, metadataId: string) => `${encodeURIComponent(name)}/${encodeURIComponent(metadataId)}`;
/** `data-video` for a Rev (its rev.json identifier). */
export const revAttr = (name: string, identifier: string) => `rev:${videoAttr(name, identifier)}`;
/**
 * Asked of a pressed Rev by its actions: reply to it (`detail`: its identifier). Where its replies
 * unfold beside it that is done there (and the event's default prevented); else the Revs open at it.
 */
export const REV_REPLY_EVENT = 'rev-reply';

/** How long a finger stays down before the actions open. */
const HOLD_MS = 480;
/** A press that moves further than this is a scroll or a swipe. */
const SLOP = 10;
/** The page loads the actions once a press has lasted this long (a tap is shorter). */
const WARM_MS = 200;
/** After the finger lifts, a click near it is the end of the long press, not a tap. */
const GHOST_MS = 450;
const GHOST_PX = 24;
const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const QORTAL_VIDEO = /^qortal:\/\/APP\/Q-Tube\/video\/([^/?#]+)\/([^/?#]+)/i;
/**
 * A count in a video row that shows a card of its own when a finger is held on it (who liked, the
 * newest comments): a finger held there is not a long press on the video.
 */
const OWN_HOLD = '[data-own-hold]';
const ownHold = (t: EventTarget | null) => t instanceof Element && t.closest(OWN_HOLD) !== null;

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

function pair(a: string, b: string): { name: string; id: string } | null {
  const name = decode(a);
  const id = decode(b);
  return name && id ? { name, id } : null;
}

function fromAttr(v: string): VideoTarget | null {
  const rev = v.startsWith('rev:');
  const parts = (rev ? v.slice(4) : v).split('/');
  const p = parts.length === 2 ? pair(parts[0], parts[1]) : null;
  return p ? { kind: rev ? 'rev' : 'video', ...p } : null;
}

function fromHref(a: HTMLAnchorElement): VideoTarget | null {
  const raw = a.getAttribute('href') || '';
  const q = QORTAL_VIDEO.exec(raw);
  if (q) {
    const p = pair(q[1], q[2]);
    return p ? { kind: 'video', ...p } : null;
  }
  let path: string;
  try {
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin) return null;
    path = u.pathname;
  } catch {
    return null;
  }
  const base = href('/').slice(0, -1);
  if (base && !path.startsWith(`${base}/`)) return null;
  // /video/<name>/<id>, or /video/<name>/<id>/<comment> (a link to a comment).
  const s = path.slice(base.length).split('/').filter(Boolean);
  if (s[0] !== 'video' || (s.length !== 3 && s.length !== 4)) return null;
  const p = pair(s[1], s[2]);
  return p ? { kind: 'video', ...p } : null;
}

/**
 * The video item around `node`, or null. The nearest link or `data-video` element decides: a link
 * to a channel inside a video row is that channel, not the video.
 */
export function videoTargetAt(node: EventTarget | null): { target: VideoTarget; el: HTMLElement } | null {
  const start = node instanceof Text ? node.parentElement : node;
  if (!(start instanceof Element) || start.closest(FIELD)) return null;
  const el = start.closest<HTMLElement>('a[href], [data-video]');
  if (!el) return null;
  const attr = el.getAttribute('data-video');
  const target = attr != null ? fromAttr(attr) : el instanceof HTMLAnchorElement ? fromHref(el) : null;
  return target ? { target, el } : null;
}

type Loaded = typeof import('../components/VideoActions');
let loading: Promise<Loaded> | null = null;
const load = () => {
  loading ??= import('../components/VideoActions').catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
};

/** When the actions were last asked for; a new press clears it. */
let lastOpen = -Infinity;
/** Counts requests and presses: a request still waiting for the actions to load is dropped at the next one. */
let turn = 0;
/** They could not be loaded: right-click gives the browser's own menu again. */
let failed = false;

/** Open the actions of a video (also for a "More" button of its own). */
export function openVideoActions(req: VideoActionsRequest): void {
  lastOpen = performance.now();
  const mine = ++turn;
  const page = location.pathname;
  void load().then(
    (m) => {
      failed = false;
      // Only while the user is still where they asked for them.
      if (mine === turn && location.pathname === page && req.el.isConnected) m.showVideoActions(req);
    },
    () => {
      if (mine !== turn) return;
      failed = true;
      toast.error('Could not open the video’s actions', 'Reload Q-Tube and try again.');
    },
  );
}

/** True while the actions cannot be loaded; each call tries again (some browsers keep the failure until a reload). */
function unavailable(): boolean {
  if (failed)
    void load().then(
      () => (failed = false),
      () => undefined,
    );
  return failed;
}

let held = false;
/** A press held on the page's player, which plays at 2× until it lets go (QPlayer.tsx). */
let playerHeld = false;
/**
 * True from the moment a long press opened the actions, or a press held on the player sped it up,
 * until its finger has lifted (gestures of their own can stand down).
 */
export const longPressActive = () => held || playerHeld;
/** The player's hold began (true) or ended (false). */
export function holdOnPlayer(on: boolean): void {
  playerHeld = on;
}

interface Press {
  id: number;
  x0: number;
  y0: number;
  target: VideoTarget;
  el: HTMLElement;
  /** Where the item was when the press began. */
  at: DOMRect;
  timer: number;
  warm: number;
  fired: boolean;
  /** Puts back the item's own selection and callout styles. */
  restore: () => void;
}

const SUPPRESS = ['-webkit-touch-callout', '-webkit-user-select', 'user-select'] as const;

/** No text selection, callout or link menu on the item while a finger is on it. */
function quiet(el: HTMLElement): () => void {
  const before = SUPPRESS.map((p) => [p, el.style.getPropertyValue(p)] as const);
  for (const p of SUPPRESS) el.style.setProperty(p, 'none');
  return () => {
    for (const [p, v] of before) {
      if (v) el.style.setProperty(p, v);
      else el.style.removeProperty(p);
    }
  };
}

/** Installs long press, right-click and the ContextMenu key on video items. Returns the function that removes it. */
export function installVideoActions(): () => void {
  let press: Press | null = null;
  let ghost: { until: number; x: number; y: number } | null = null;
  /** When a finger last came down on a count with a card of its own. */
  let ownPress = -Infinity;

  const end = () => {
    const p = press;
    press = null;
    if (!p) return;
    clearTimeout(p.timer);
    clearTimeout(p.warm);
    p.restore();
  };

  const fire = () => {
    const p = press;
    if (!p || p.fired || !p.el.isConnected) return;
    p.fired = true;
    held = true;
    try {
      navigator.vibrate?.(10);
    } catch {
      // Not allowed here (no tap on the page yet, or the host turned it off).
    }
    getSelection()?.removeAllRanges();
    openVideoActions({ target: p.target, el: p.el, via: 'touch', x: p.x0, y: p.y0 });
  };

  const onDown = (e: PointerEvent) => {
    // A new press: whatever click or context menu follows is its own, and actions still loading
    // for an earlier press no longer open.
    ghost = null;
    lastOpen = -Infinity;
    turn++;
    if (e.pointerType === 'mouse') return;
    // A second finger: a pinch or a two-finger gesture, never a long press.
    if (!e.isPrimary) {
      if (press && !press.fired) end();
      return;
    }
    // A new first finger: a press still open lost its end (its item went away under it).
    end();
    held = false;
    if (ownHold(e.target)) {
      ownPress = performance.now();
      return;
    }
    const hit = videoTargetAt(e.target);
    if (!hit) return;
    press = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      ...hit,
      at: hit.el.getBoundingClientRect(),
      fired: false,
      timer: window.setTimeout(fire, HOLD_MS),
      warm: window.setTimeout(() => void load().catch(() => undefined), WARM_MS),
      restore: quiet(hit.el),
    };
  };

  const onMove = (e: PointerEvent) => {
    const p = press;
    if (!p || p.fired || e.pointerId !== p.id) return;
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > SLOP) end();
  };

  const onUp = (e: PointerEvent) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    if (p.fired) {
      ghost = { until: performance.now() + GHOST_MS, x: e.clientX, y: e.clientY };
      // Seen by gesture code that listens after this one (the mini player's tap, for one).
      e.preventDefault();
    }
    end();
    // Cleared after the other listeners of this event have seen it.
    setTimeout(() => (held = false), 0);
  };

  // The browser took the touch (a scroll), or a second finger came down.
  const onCancel = (e: Event) => {
    if (press && !press.fired) end();
    else if (e.type === 'pointercancel' && press && (e as PointerEvent).pointerId === press.id) {
      end();
      setTimeout(() => (held = false), 0);
    }
  };
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 1) onCancel(e);
  };

  // A list that moves under the finger is a scroll; one that scrolls elsewhere (a shelf that turns
  // by itself) is not, nor is the last event of a scroll that ended before the press.
  const onScroll = () => {
    const p = press;
    if (!p || p.fired) return;
    const r = p.el.getBoundingClientRect();
    if (Math.hypot(r.left - p.at.left, r.top - p.at.top) > SLOP) end();
  };
  // The finger of a long press lifts over the open sheet: no mouse press or click comes of it (it
  // would take the focus from the first action).
  const onTouchEnd = (e: TouchEvent) => {
    if (ghost && e.cancelable) e.preventDefault();
  };

  // The click that ends a long press must not open the video (or press an action under the finger).
  const onClick = (e: MouseEvent) => {
    const g = ghost;
    if (!g) return;
    ghost = null;
    if (performance.now() > g.until || Math.hypot(e.clientX - g.x, e.clientY - g.y) > GHOST_PX) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onContextMenu = (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    // Just opened by this same press (the ContextMenu key sends this after its keydown, a touch
    // screen after its long press), or over the open actions.
    if (performance.now() - lastOpen < 700 || target?.closest('[data-video-actions]')) {
      e.preventDefault();
      return;
    }
    // The browser's own long press on such a count: the count's card opens, not the actions.
    if (ownHold(target) && performance.now() - ownPress < 2000) return;
    const p = press;
    if (p) {
      // The browser's own long press came first: the same menu, at once.
      e.preventDefault();
      fire();
      return;
    }
    const hit = videoTargetAt(e.target);
    if (!hit || unavailable()) return;
    e.preventDefault();
    const type = (e as PointerEvent).pointerType;
    // Without coordinates (some keyboards send it this way): at the item.
    if (!type && !e.clientX && !e.clientY) return openAtItem(hit, 'keyboard');
    openVideoActions({ ...hit, via: type === 'touch' || type === 'pen' ? 'touch' : 'mouse', x: e.clientX, y: e.clientY });
  };

  const openAtItem = (hit: { target: VideoTarget; el: HTMLElement }, via: 'keyboard') => {
    const r = hit.el.getBoundingClientRect();
    openVideoActions({ ...hit, via, x: r.left + Math.min(16, r.width / 2), y: r.top + Math.min(r.height, 48) });
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    const hit = videoTargetAt(e.target);
    if (!hit || unavailable()) return;
    e.preventDefault();
    openAtItem(hit, 'keyboard');
  };

  // No native link drag out of a pressed item.
  const onDragStart = (e: DragEvent) => {
    if (press) e.preventDefault();
  };
  const onSelectStart = (e: Event) => {
    if (press) e.preventDefault();
  };
  const onHide = () => {
    if (press && !press.fired) end();
  };

  const capture = { capture: true };
  const passive = { capture: true, passive: true };
  window.addEventListener('pointerdown', onDown, capture);
  window.addEventListener('pointermove', onMove, passive);
  window.addEventListener('pointerup', onUp, capture);
  window.addEventListener('pointercancel', onCancel, capture);
  window.addEventListener('touchstart', onTouchStart, passive);
  window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
  window.addEventListener('scroll', onScroll, passive);
  window.addEventListener('click', onClick, capture);
  window.addEventListener('contextmenu', onContextMenu, capture);
  window.addEventListener('keydown', onKey, capture);
  window.addEventListener('dragstart', onDragStart, capture);
  document.addEventListener('selectstart', onSelectStart, capture);
  window.addEventListener('blur', onHide);
  document.addEventListener('visibilitychange', onHide);
  return () => {
    end();
    held = false;
    window.removeEventListener('pointerdown', onDown, capture);
    window.removeEventListener('pointermove', onMove, passive);
    window.removeEventListener('pointerup', onUp, capture);
    window.removeEventListener('pointercancel', onCancel, capture);
    window.removeEventListener('touchstart', onTouchStart, passive);
    window.removeEventListener('touchend', onTouchEnd, capture);
    window.removeEventListener('scroll', onScroll, passive);
    window.removeEventListener('click', onClick, capture);
    window.removeEventListener('contextmenu', onContextMenu, capture);
    window.removeEventListener('keydown', onKey, capture);
    window.removeEventListener('dragstart', onDragStart, capture);
    document.removeEventListener('selectstart', onSelectStart, capture);
    window.removeEventListener('blur', onHide);
    document.removeEventListener('visibilitychange', onHide);
  };
}
