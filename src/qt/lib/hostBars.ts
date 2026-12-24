// Qortal GO on a phone draws its own top bar (its address, Tabs and account) above the app's frame.
// In GO's immersive mode, its default, the bar slides away while you scroll down and comes back
// when you scroll up, and while it is out GO lays the frame out below it, and above its tab buttons.
// GO keeps the bar's height from when it first measured it, though, and on a phone whose top inset
// (status bar, camera) was not known yet then, it lays the frame out that much too high: the top
// of Q-Tube sits under GO's bar. GO tells the frame nothing about its bars, but the frame's own
// height does: GO makes it shorter while they are out. From the frame's height with GO's bars
// away (learned once, and kept) and its height now, this works out how much of GO's bar covers
// the frame, and keeps it in --host-top (0 everywhere else, and wherever GO got it right). The top
// of the app makes room for it (styles/host-bars.css).
//
// GO lays the frame out with its bars only once they are all the way in, so that room would come
// after GO's bar had slid over the top of the app. GO brings its bars out on a finger dragging
// down over the frame, by a rule the frame can follow too (it gets the same touches): the room
// then starts on that same move and comes down with GO's bar.

/** GO's top bar below its top inset: 52 px and a 1 px line under it. */
export const GO_BAR = 53;
/** The room GO keeps for its tab buttons under a frame while its bars are out. */
export const GO_TABS = 60;
/** GO's measures are rounded. */
const SLACK = 3;
/** The on-screen keyboard makes the WebView at least this much shorter. */
const KEYBOARD = 100;
const STORE = 'qt.hostBars';
/** '0' while GO has been seen not to bring its bars on a finger dragging down (its Manual mode). */
const GUESS_STORE = 'qt.hostBars.guess';
const KEPT_MAX = 8;
/** GO's bars slide in in 280 ms and away in 240 ms, on this curve; Q-Tube's top moves with them. */
const SHOW_MS = 280;
const AWAY_MS = 240;
/** GO's bar is already out when GO lays the frame out: the room comes quickly. */
const OUT_MS = 160;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** Once the top has moved back: a moment more. */
const SETTLE_MS = 50;
/** After its bars have moved, GO takes no finger signal for this much longer. */
const QUIET_MS = 160;
/** GO's rule for a finger on a frame: a drag counts once it has gone 24 px up or down (1.4 times
 *  more than sideways), and turns once it has come 24 px back from its furthest point. */
const DRAG_SLOP = 24;
const VERTICAL_BIAS = 1.4;
/** GO lays the frame out with its bars well within this after the finger asked for them, and
 *  within this many frames drawn: a page too busy to draw (GO's page and the app's share one
 *  thread) keeps GO from laying the frame out just as long. */
const GUESS_MS = 1000;
const GUESS_FRAMES = 24;
/** GO laying the frame out with its bars this soon after a finger dragging down that it was not
 *  followed on shows that it brings them on that again. */
const GUESS_BACK_MS = 1500;
/** A finger that has moved less than this may still be a tap. */
const TAP_SLOP = 16;
/** An app's full screen: the frame takes a moment (the phone turns) to get its size back. */
const FULL_SETTLE_MS = 1000;
/** GO lays out a frame it puts away as it moves it off the screen, or soon after, and word that it
 *  has gone comes a moment later (about 150 ms on an S8+): moves learned this close to that were
 *  GO's layout, not its bars. */
const PUT_AWAY_MS = 500;
/** The part of the frame that must show for it to count as on the screen (as GO's bars move it,
 *  nearly all of it shows). */
const ON_SCREEN = 0.01;

export interface FrameNow {
  /** The frame's height with GO's bars away. */
  tall: number;
  /** The frame's height now. */
  now: number;
  /** A phone on its side: GO's tab buttons are in its top bar then, none under the frame. */
  landscape: boolean;
  /** The on-screen keyboard is up: GO's tab buttons step aside for it. */
  keyboard: boolean;
}

/**
 * How much of GO's top bar covers the top of the frame now: 0 while GO's bars are away, and
 * while they are out if GO laid the frame out below the whole bar. GO's bars being out take the
 * room of its tab buttons (in portrait) and the part of its bar it measured; the rest of the bar
 * covers the frame.
 */
export function goBarOverlap({ tall, now, landscape, keyboard }: FrameNow): number {
  const tabs = landscape || keyboard ? 0 : GO_TABS;
  const lost = tall - now;
  if (!(lost >= tabs + SLACK && lost <= tabs + GO_BAR + SLACK)) return 0;
  return Math.round(Math.min(GO_BAR, Math.max(0, tabs + GO_BAR - lost)));
}

type Kept = Record<string, number>;

/** The frame's size: its width and height, and the WebView's height (the keyboard shortens it). */
export interface FrameSize {
  width: number;
  height: number;
  outer: number;
}

export interface Seen {
  /** How much of GO's bar covers the frame now. */
  px: number;
  /** GO's bars came out or went away since the size before. */
  moved: 'out' | 'away' | null;
}

/**
 * What the frame's sizes say about GO's bars. Each place (frame width x WebView height) has a
 * height with GO's bars away. It is learned from a move only GO's bars make: between two sizes in
 * a row at one place, by what they take (their tab buttons and some of the top bar), the taller
 * one is the frame without them. A size seen once, however tall, teaches nothing, so an app's
 * full screen or a phone turning back cannot spoil it. A place met for the first time starts from
 * its first size, or, when only the keyboard changed the WebView's height (GO leaves its bars as
 * they are for it), with as much of GO's bar over the frame as just before.
 */
export class FrameSizes {
  /** Learned this time, per place. */
  private tallest: Kept = {};
  /** Places where GO's bars have come or gone this time: their height is surer than one kept. */
  private sure = new Set<string>();
  /** The WebView's tallest height per frame width (the keyboard makes it shorter). */
  private outerMax: Record<number, number> = {};
  /** How much of GO's bar covered the frame the last time its bars were out there, per place. */
  private outPx: Kept = {};
  private last: (FrameSize & { place: string; tabs: number }) | null = null;
  /** What each move of the last moments learned changed (oldest first, with when it was learned), to
   *  take back should it turn out GO put the frame away. */
  private undo: { at: number; place: string; tallest?: number; sure: boolean; kept?: number }[] = [];
  private kept: Kept;
  private save: (kept: Kept) => void;

  constructor(kept: Kept = {}, save: (kept: Kept) => void = () => undefined) {
    this.kept = kept;
    this.save = save;
  }

  private tallAt(place: string): number | undefined {
    return this.sure.has(place) ? this.tallest[place] : (this.kept[place] ?? this.tallest[place]);
  }

  /** The frame has this size now, at `t` (performance.now()). `learn` false: a size not to learn
   *  from (an app's full screen, and the moment after it); the next one does not count as a move
   *  from it either. */
  see(size: FrameSize, learn = true, t = performance.now()): Seen {
    const { width, height, outer } = size;
    this.outerMax[width] = Math.max(this.outerMax[width] ?? 0, outer);
    const place = `${width}x${outer}`;
    const landscape = width > height;
    const keyboard = outer > 0 && outer < this.outerMax[width] - KEYBOARD;
    const tabs = landscape || keyboard ? 0 : GO_TABS;
    const last = this.last;
    let moved: Seen['moved'] = null;
    if (!learn) this.last = null;
    else {
      if (last && last.place === place) {
        const d = last.height - height;
        if (Math.abs(d) >= tabs + SLACK && Math.abs(d) <= tabs + GO_BAR + SLACK) {
          moved = d > 0 ? 'out' : 'away';
          const tall = Math.max(last.height, height);
          // Moves from before the last moments can no longer be taken back.
          this.undo = this.undo.filter((u) => t - u.at <= PUT_AWAY_MS);
          this.undo.push({ at: t, place, tallest: this.tallest[place], sure: this.sure.has(place), kept: this.kept[place] });
          this.tallest[place] = tall;
          this.sure.add(place);
          if (this.kept[place] !== tall) {
            delete this.kept[place];
            this.kept[place] = tall;
            this.save(this.kept);
          }
        }
      } else if (this.tallest[place] === undefined) {
        let tall = height;
        const before = last && last.width === width ? this.tallAt(last.place) : undefined;
        if (last && before !== undefined) {
          // The keyboard came or went: GO's bars are as they were, over the frame as much as before.
          const lost = before - last.height;
          if (lost >= last.tabs + SLACK && lost <= last.tabs + GO_BAR + SLACK) tall = height + Math.min(GO_BAR, lost - last.tabs) + tabs;
        }
        this.tallest[place] = tall;
      }
      this.last = { ...size, place, tabs };
    }
    const tall = this.tallAt(place);
    const px = tall === undefined ? 0 : goBarOverlap({ tall, now: height, landscape, keyboard });
    if (px > 0) this.outPx[place] = px;
    return { px, moved };
  }

  /**
   * GO put the frame away at `time` (another of its tabs or sections is up). It still lays the frame
   * out there, at the sizes of that section, as it moves it away or soon after, and word of it
   * comes after such sizes: the moves learned from PUT_AWAY_MS before `time` on were GO's layout,
   * not its bars, and are taken back, newest first (a real one among them is learned again at the
   * next move). Older moves stay. The next size does not count as a move from the last.
   */
  putAway(time = performance.now()): void {
    const undo = this.undo;
    this.undo = [];
    this.last = null;
    let changed = false;
    for (let i = undo.length - 1; i >= 0 && time - undo[i].at <= PUT_AWAY_MS; i--) {
      const u = undo[i];
      if (u.tallest === undefined) delete this.tallest[u.place];
      else this.tallest[u.place] = u.tallest;
      if (u.sure) this.sure.add(u.place);
      else this.sure.delete(u.place);
      if (this.kept[u.place] !== u.kept) {
        if (u.kept === undefined) delete this.kept[u.place];
        else this.kept[u.place] = u.kept;
        changed = true;
      }
    }
    if (changed) this.save(this.kept);
  }

  /** While GO's bars are away: how much of GO's bar will cover the frame when they come out here
   *  (0 while they are out, and where that is not known yet). */
  comingOut(size: FrameSize): number {
    const last = this.last;
    const place = `${size.width}x${size.outer}`;
    if (!last || last.place !== place || last.height !== size.height) return 0;
    const tall = this.tallAt(place);
    if (tall === undefined || tall - size.height > SLACK) return 0;
    return this.outPx[place] ?? 0;
  }
}

function readKept(): Kept {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Kept) : {};
  } catch {
    return {};
  }
}

function writeKept(kept: Kept): void {
  try {
    const keys = Object.keys(kept);
    for (const k of keys.slice(0, Math.max(0, keys.length - KEPT_MAX))) delete kept[k];
    localStorage.setItem(STORE, JSON.stringify(kept));
  } catch {
    /* private mode: learned again next time */
  }
}

function readGuess(): boolean {
  try {
    return localStorage.getItem(GUESS_STORE) !== '0';
  } catch {
    return true;
  }
}

function writeGuess(on: boolean): void {
  try {
    if (on) localStorage.removeItem(GUESS_STORE);
    else localStorage.setItem(GUESS_STORE, '0');
  } catch {
    /* private mode */
  }
}

let started = false;
/** How much of GO's bar covers the frame now, in CSS px. */
let shown = 0;

/** How much of GO's top bar covers the top of the frame now (0 outside GO): menus placed by
 *  script keep below it. */
export const hostTop = (): number => shown;

/**
 * Keeps --host-top on the root while Q-Tube runs in GO's frame on a touch screen; the root has
 * data-host-bars while GO's bar covers some of the frame (and until the frame has moved back).
 * `go`: running in Qortal GO (core.ts isGo).
 */
export function watchHostBars(go: boolean): void {
  if (started || !go || typeof window === 'undefined' || window.parent === window) return;
  if (!matchMedia('(hover: none), (pointer: coarse)').matches) return;
  started = true;
  const root = document.documentElement;
  // A length, so that it can move smoothly from one value to the next.
  try {
    CSS.registerProperty({ name: '--host-top', syntax: '<length>', inherits: true, initialValue: '0px' });
  } catch {
    /* registered already, or not supported: it then changes at once */
  }
  /** The phone's own setting, which GO follows too: its bars then come and go at once. */
  const osStill = matchMedia('(prefers-reduced-motion: reduce)');
  const sizes = new FrameSizes(readKept(), writeKept);
  const sizeNow = (): FrameSize => ({ width: innerWidth, height: innerHeight, outer: outerHeight || 0 });
  let move: Animation | null = null;
  let clear = 0;
  /** What the frame's size says now. */
  let truth = 0;
  /** GO takes no finger signal until then. */
  let quietUntil = 0;
  /** An app's full screen, and the moment after it, when nothing is learned. */
  let fullWas = false;
  /** GO has moved the frame off the screen (another of its tabs or sections is up): it still has a
   *  size, GO's layout for that section, with nothing to learn from it. */
  let offScreen = false;
  let settleUntil = 0;
  let settleTimer = 0;
  /** Whether the room starts with the finger (GO brings its bars on it), the move it started on,
   *  and when it would have started, while it does not. */
  let guessing = readGuess();
  let guess: { at: number; timer: number; frames: number; raf: number } | null = null;
  let wouldAt = -Infinity;
  /** A finger resting on the frame: maybe a tap. */
  const tap = { id: -1, x: 0, y: 0, still: false, owed: false, timer: 0 };

  /** The top makes `px` of room; `withGo`: as GO's bar slides in; `atOnce`: GO's bar did not
   *  slide (an app's full screen covers it, or uncovers it as it was). */
  const to = (px: number, withGo = false, atOnce = false) => {
    if (px === shown) return;
    const away = px < shown;
    // A tap lands where the finger lifts, and in GO's Manual mode its bars go as the finger
    // touches: the top keeps its room until then, so that what is under the finger stays there.
    if (away && tap.still) {
      tap.owed = true;
      return;
    }
    // From where the top is now (it may still be moving).
    const from = move?.playState === 'running' ? getComputedStyle(root).getPropertyValue('--host-top').trim() : `${shown}px`;
    shown = px;
    window.clearTimeout(clear);
    move?.cancel();
    move = null;
    root.style.setProperty('--host-top', `${px}px`);
    const keys = [{ '--host-top': from }, { '--host-top': `${px}px` }];
    if (osStill.matches || atOnce) {
      /* at once, as GO's bars */
    } else if (root.dataset.motion !== 'reduced') move = root.animate(keys, { duration: withGo ? SHOW_MS : away ? AWAY_MS : OUT_MS, easing: EASE });
    // Only Q-Tube's own setting (GO's bar still slides): the top keeps its room until GO's bar
    // has slid away, then moves up at once.
    else if (away) move = root.animate(keys, { duration: AWAY_MS, easing: 'step-end' });
    if (px > 0) root.setAttribute('data-host-bars', '');
    else {
      // Gone again: the rules stay until the top has moved back up (however long that takes on a
      // busy page), so that nothing of them is left to move as they go.
      const m = move;
      const drop = () => {
        clear = window.setTimeout(() => shown === 0 && root.removeAttribute('data-host-bars'), SETTLE_MS);
      };
      if (m) m.finished.then(() => move === m && drop(), () => undefined);
      else drop();
    }
  };

  /** The move the room started on is over: what it was, if any. */
  const endGuess = () => {
    const g = guess;
    if (g) {
      window.clearTimeout(g.timer);
      cancelAnimationFrame(g.raf);
    }
    guess = null;
    return g;
  };

  const sync = () => {
    // A frame GO has put away (another tab, another section) has no size: nothing to learn.
    if (innerWidth < 1 || innerHeight < 1) return;
    const t = performance.now();
    const full = Boolean(document.fullscreenElement);
    if (full !== fullWas) {
      fullWas = full;
      settle();
    }
    const seen = sizes.see(sizeNow(), !offScreen && !full && t >= settleUntil, t);
    // An app's full screen covers GO's bars.
    truth = full ? 0 : seen.px;
    if (seen.moved) quietUntil = t + (seen.moved === 'away' && !osStill.matches ? AWAY_MS : 0) + QUIET_MS;
    if (seen.moved === 'out' && !guessing && t - wouldAt < GUESS_BACK_MS) {
      guessing = true;
      writeGuess(true);
    }
    const was = endGuess();
    if (was) {
      const early = t - was.at < SHOW_MS / 2;
      // GO brought its bars as the finger said: the top is on its way already. Much sooner than
      // GO's slide takes: GO did not slide them (its own animations are off), so there at once.
      if (truth > 0 && truth === shown) {
        if (early) move?.finish();
        return;
      }
    }
    to(truth, false, full || t < settleUntil);
  };

  const settle = () => {
    settleUntil = performance.now() + FULL_SETTLE_MS;
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(sync, FULL_SETTLE_MS + 20);
  };

  /** GO's rule says its bars come out now (in its Auto mode): the room comes with GO's bar. */
  const fingerDown = () => {
    const t = performance.now();
    if (osStill.matches || guess || shown > 0 || t < quietUntil || t < settleUntil || document.fullscreenElement) return;
    const px = sizes.comingOut(sizeNow());
    if (!px) return;
    if (!guessing) {
      wouldAt = t;
      return;
    }
    quietUntil = t + SHOW_MS + QUIET_MS;
    const g = { at: t, timer: window.setTimeout(wrong, GUESS_MS), frames: 0, raf: 0 };
    const drawn = () => {
      g.frames++;
      g.raf = requestAnimationFrame(drawn);
    };
    g.raf = requestAnimationFrame(drawn);
    guess = g;
    to(px, true);
  };
  /** GO did not bring its bars (its Manual mode): the room goes again, and no longer comes with
   *  the finger until GO is seen to bring them on it. */
  const wrong = () => {
    if (!guess) return;
    // Not drawn enough yet for GO to have laid the frame out: a little longer (not for ever: a
    // frame GO has put away draws nothing).
    if (guess.frames < GUESS_FRAMES && performance.now() - guess.at < GUESS_MS * 4) {
      guess.timer = window.setTimeout(wrong, 100);
      return;
    }
    wouldAt = guess.at;
    endGuess();
    guessing = false;
    writeGuess(false);
    to(truth);
  };

  // The finger as GO's native layer reads it (ImmersivePlugin: a drag's first move must be mostly
  // up or down; a second finger ends it), in screen px, so that GO moving the frame changes nothing.
  const finger = { x: 0, y: 0, anchor: 0, dir: 0, multi: true };
  const opts = { capture: true, passive: true } as const;
  addEventListener(
    'touchstart',
    (e) => {
      const p = e.touches[0];
      if (e.touches.length !== 1 || !p) {
        finger.multi = true;
        return;
      }
      Object.assign(finger, { x: p.screenX, y: p.screenY, anchor: p.screenY, dir: 0, multi: false });
    },
    opts,
  );
  addEventListener(
    'touchmove',
    (e) => {
      const p = e.touches[0];
      if (finger.multi || !p) return;
      if (e.touches.length > 1) {
        finger.multi = true;
        return;
      }
      const y = p.screenY;
      if (finger.dir === 0) {
        const dy = y - finger.y;
        if (Math.abs(dy) < DRAG_SLOP || Math.abs(dy) <= VERTICAL_BIAS * Math.abs(p.screenX - finger.x)) return;
        finger.dir = Math.sign(dy);
      } else {
        const d = y - finger.anchor;
        if (d * finger.dir > 0) {
          finger.anchor = y;
          return;
        }
        if (Math.abs(d) < DRAG_SLOP) return;
        finger.dir = -finger.dir;
      }
      finger.anchor = y;
      if (finger.dir > 0) fingerDown();
    },
    opts,
  );

  // A finger at rest, and its tap.
  const letGo = () => {
    window.clearTimeout(tap.timer);
    tap.id = -1;
    tap.still = false;
    if (tap.owed) {
      tap.owed = false;
      to(truth);
    }
  };
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch' || !e.isPrimary) return;
      window.clearTimeout(tap.timer);
      Object.assign(tap, { id: e.pointerId, x: e.screenX, y: e.screenY, still: true });
    },
    opts,
  );
  addEventListener('pointermove', (e) => e.pointerId === tap.id && Math.hypot(e.screenX - tap.x, e.screenY - tap.y) > TAP_SLOP && letGo(), opts);
  // A scroll: no tap.
  addEventListener('pointercancel', (e) => e.pointerId === tap.id && letGo(), opts);
  // The tap's click comes right after the finger lifts, at the spot it was.
  addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== tap.id) return;
      tap.id = -1;
      tap.timer = window.setTimeout(letGo, 150);
    },
    opts,
  );
  addEventListener('click', () => tap.still && letGo(), opts);

  document.addEventListener('fullscreenchange', () => {
    fullWas = Boolean(document.fullscreenElement);
    settle();
    sync();
  });
  window.addEventListener('resize', sync);
  // Off the screen: a frame with at least ON_SCREEN of it showing counts as on it (GO moves the
  // frame up and down as its bars slide); a sliver, or one only touching the screen's edge (GO keeps
  // the sections beside the one up just off it), does not. That line is one of the observer's
  // thresholds, so every crossing of it is reported: a frame that leaves by a sliver and comes to
  // rest at the edge crosses no other. GO's sizes for the frame can come before word that it has
  // gone (the word tells when it went), so what they taught is taken back. Back on the screen (a
  // tab chosen, or GO's sideways swipe between sections bringing it in), GO lays it out again a
  // moment later: like the moment after an app's full screen, nothing is learned until then.
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        const off = !(e.isIntersecting && e.intersectionRatio >= ON_SCREEN);
        if (off === offScreen) return;
        offScreen = off;
        if (off) sizes.putAway(e.time);
        else settle();
        sync();
      },
      { threshold: [0, ON_SCREEN] },
    ).observe(root);
  }
  sync();
}
