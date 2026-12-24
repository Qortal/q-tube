// The Rev viewer, as Torq's: person by person, each one's Revs from the oldest to the newest. A tap
// on the right goes on and on the left back, one in the middle pauses, two like it. Holding stops
// it, a swipe to the side turns to the next person, one up opens the replies, one down closes. On
// computers the arrow keys, Space, the wheel and the buttons beside the Rev do the same.
import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  EyeOff,
  LayoutGrid,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { hasQortal, isGo, qr } from '../../lib/core';
import { hideChannel, hiddenNamesNow } from '../../lib/hidden';
import { hiddenKeys, isHiddenName } from '../../lib/hiddenNames.ts';
import { claimMediaKeys, type MediaClaim } from '../../lib/mediaKeys';
import { leavePip, usePlayerHost } from '../../lib/playerHost';
import { useActiveName } from '../../lib/queries';
import {
  closeRevViewer,
  forgetRevRepliesAsk,
  markRevSeen,
  peekRevDoc,
  refreshRevs,
  revReducedMotion,
  revRepliesAsked,
  useRevs,
  useRevViewer,
  type Rev,
} from '../../lib/rev';
import {
  AXIS_SLOP,
  CLOSE_PX,
  DOUBLE_MS,
  DOUBLE_PX,
  EASE_IN,
  EASE_OUT,
  FLICK_PX,
  FLICK_SPEED,
  HOLD_MS,
  REPLIES_PX,
  SOFT_SPRING,
  TAP_SLOP,
  TURN,
  TURN_FRACTION,
  canMove,
  playMotion,
  releaseSpeed,
  releaseTiming,
  rubberBand,
  tapZone,
  turnFace,
  type MoveSample,
} from '../../lib/revMotion.ts';
import { forgetRevFailures } from '../../lib/revReady';
import {
  queueRevLikeTap,
  revLikedNow,
  revViewerClosed,
} from '../../lib/revSocial';
import { closingSpot } from '../../lib/revSpot';
import {
  firstUnseen,
  inTurn,
  nextPerson,
  nextRev,
  placeOf,
  previousPerson,
  previousRev,
  slidesAround,
  withinReach,
  type SlideLoad,
  type StoryPlace,
} from '../../lib/revStories.ts';
import { navigate, routeNow } from '../../lib/router';
import { currentSession, noNameText } from '../../lib/service';
import { closeTopLayer, isTextField, toast, useLayer } from '../../lib/store';
import { wheelSteps } from '../../lib/wheelSteps.ts';
import { tabOpenedLately } from '../WebLink';
import { keepTabIn } from './keepTab';
import { HEART_MS, RevHearts, type RevHeart } from './RevHearts';
import { RevPeek, type PeekAt } from './RevPeek';
import { RevRail } from './RevRail';
import { RevSheet, type RevSheetTab } from './RevSheet';
import { RevSlide, type SlidePlayer } from './RevSlide';
import { useNearPictures } from './useNearPictures';
import { useRevPoster } from './useRevPoster';
import { useRevStories } from './useRevStories';
import { useShownNow, useSteadyHeight } from './useRevScreen';
import '../../styles/rev-viewer.css';

const RevOverview = lazy(() => import('./RevOverview'));

/** A phone, or any touch screen up to a tablet's: the Rev fills the screen, its buttons over it. */
const PHONE = '(max-width: 760px), (max-width: 1000px) and (pointer: coarse)';
const onPhoneChange = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const isPhone = () => window.matchMedia(PHONE).matches;
/** A mouse that can rest on a button. */
const canHover = () =>
  window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/** How many videos are loaded at once: a phone holds only so many. */
const VIDEOS_PHONE = 4;
const VIDEOS = 5;
/** The pictures of the Revs this many quick swipes or taps away are there before their turn. */
const REACH = 3;
/** A Rev that cannot be shown is passed over after this long. */
const SKIP_MS = 2500;
/** How long a Rev is on screen before the Revs shown are marked seen (ms). */
const SEEN_AFTER_MS = 1500;
/** "More on the way" shows this long. */
const NOTE_MS = 2500;
/** A mouse rests this long on a button before its list opens, and may leave it this long. */
const PEEK_OPEN_MS = 180;
const PEEK_CLOSE_MS = 160;

// The sound choice is kept for this visit (also over a reload), not for the next one.
const MUTE_KEY = 'qt.revs.muted';
function mutedChosen(): boolean {
  try {
    return sessionStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}
function chooseMuted(m: boolean): void {
  try {
    sessionStorage.setItem(MUTE_KEY, m ? '1' : '0');
  } catch {
    /* storage unavailable: kept while the viewer is open */
  }
}

/** Runs `run` once the page has a moment (within `ms` at the latest). */
function whenIdle(run: () => void, ms: number): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: ms });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, Math.min(ms, 300));
  return () => window.clearTimeout(id);
}

/**
 * Revs shown, marked seen together. Marking one draws the Revs row and Home again under the
 * viewer, so it waits until a Rev has been on screen for a while (or the viewer closes), not into
 * the next swipe.
 */
const toMarkSeen = new Set<string>();
function markSeenNow(): void {
  const ids = [...toMarkSeen];
  toMarkSeen.clear();
  for (const one of ids) markRevSeen(one);
}

/** A control Space presses. */
const pressable = (t: EventTarget | null) =>
  t instanceof Element &&
  Boolean(t.closest('button, a[href], [role="button"], summary, select'));

const isOwn = (name: string) =>
  Boolean(
    currentSession()?.names.some((n) => n.toLowerCase() === name.toLowerCase())
  );

/** A finger (or the mouse) on the Rev. */
interface Press {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  axis: 'x' | 'y' | null;
  samples: MoveSample[];
  /** Runs out when it holds the Rev. */
  timer: number;
  held: boolean;
  /** Came down on a button or a link: it can swipe, not tap or hold. */
  control: boolean;
  /** Came down soon after a tap and near it: a double tap. */
  second: boolean;
}

/** Where a swipe let go of the turn (part of it, to the left less than 0) and its speed (px a ms). */
interface TurnRelease {
  off: number;
  speed: number;
}

export default function RevViewer() {
  const [opened] = useState(() => useRevViewer.getState());
  const { days } = opened;
  // Every Rev on a grid. Once one is picked there it is home: closing a Rev, or the end, goes back
  // to it, as a feed does after a story. Only its own X leaves then.
  const [grid, setGrid] = useState(opened.grid);
  const gridHome = useRef(opened.grid);
  const qc = useQueryClient();
  const phone = useSyncExternalStore(onPhoneChange, isPhone);
  // The Rev on screen, by identifier, so Revs joining or leaving never change it. Null: none yet.
  const [cur, setCur] = useState<string | null>(
    opened.list[opened.index]?.identifier ?? null
  );
  const seen = useRevs((s) => s.seen);
  const watched = useCallback(
    (id: string) => Boolean(seen[id]) || toMarkSeen.has(id),
    [seen]
  );
  const {
    stories,
    at,
    more,
    failed: unlisted,
    hiddenAll,
    rows,
    rowsLoading,
    moreRows,
    joinAll,
  } = useRevStories(opened, cur, grid, watched);
  // Opened before any Rev was ready: the first one, once there is one.
  if (cur === null && stories.length)
    setCur(stories[0].revs[firstUnseen(stories[0].revs, watched)].identifier);
  const rev = at ? stories[at.story].revs[at.rev] : null;

  const [left, setLeft] = useState<ReadonlyMap<string, number>>(
    () => new Map()
  );
  // Paused by a tap, Space or the button, until it plays again or another Rev shows.
  const [stopped, setStopped] = useState(false);
  const [muted, setMuted] = useState(mutedChosen);
  // The browser started it muted: "Tap to unmute".
  const [blocked, setBlocked] = useState(false);
  // The replies or likes of the Rev on screen (`focus`: the reply a notification opened them at).
  const [sheet, setSheet] = useState<{
    tab: RevSheetTab;
    id: string;
    write?: boolean;
    focus?: string;
    /** On its way out: the Rev goes on. */
    closing?: boolean;
  } | null>(null);
  const sheetOpen = Boolean(sheet && sheet.id === cur);
  const sheetUp = sheetOpen && !sheet?.closing;
  const closeSheet = useCallback(
    () => setSheet((s) => s && { ...s, closing: true }),
    []
  );
  /** What is open over the Rev, or waits for an approval: the Rev waits too. */
  const [holds, setHolds] = useState<ReadonlySet<string>>(() => new Set());
  const [peek, setPeek] = useState<PeekAt | null>(null);
  /** The Rev on screen cannot be shown. */
  const [cannot, setCannot] = useState<string | null>(null);
  const [hearts, setHearts] = useState<RevHeart[]>([]);
  const [note, setNote] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLElement | null>(null);
  const onScreen = useShownNow(rootEl);
  const covered =
    sheetUp || grid || holds.size > 0 || peek !== null || !onScreen;
  const play = !stopped && !covered;

  const col = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const around = useRef<HTMLDivElement>(null);
  useSteadyHeight(stack);

  // The Revs around the one on screen that are drawn, always in the order they play: the page never
  // moves one that is there already (a video that is moved stops). Their videos load in turn.
  const [loads, setLoads] = useState<ReadonlyMap<string, SlideLoad>>(
    () => new Map()
  );
  const slides = useMemo(
    () =>
      at
        ? inTurn(
            slidesAround(stories, at, watched, phone ? VIDEOS_PHONE : VIDEOS),
            (id) => loads.get(id)
          ).sort(
            (a, b) => a.place.story - b.place.story || a.place.rev - b.place.rev
          )
        : [],
    [stories, at, watched, phone, loads]
  );
  useNearPictures(
    useMemo(
      () => (at ? withinReach(stories, at, watched, REACH) : []),
      [stories, at, watched]
    )
  );
  const next = at ? nextRev(stories, at, watched) : null;
  const nextId = next ? stories[next.story].revs[next.rev].identifier : null;

  /** The videos and the slides, by their Rev's identifier. */
  const players = useRef(new Map<string, SlidePlayer>());
  const register = useCallback((id: string, player: SlidePlayer | null) => {
    if (player) players.current.set(id, player);
    else players.current.delete(id);
  }, []);
  const els = useRef(new Map<string, HTMLElement>());
  /** The Rev a move under way goes to (undefined: none). */
  const moving = useRef<string | undefined>(undefined);
  /** The turn under way: `end` finishes it at once. */
  const turn = useRef<{ end: () => void } | null>(null);
  const press = useRef<Press | null>(null);
  const paint = useRef(0);
  // How far the videos are, told by the slides: taken over once no finger and no move is under way.
  const loadsNow = useRef(new Map<string, SlideLoad>());
  const loadsTimer = useRef(0);
  const onLoad = useCallback((id: string, load: SlideLoad | undefined) => {
    if (load) loadsNow.current.set(id, load);
    else loadsNow.current.delete(id);
    if (loadsTimer.current) return;
    const take = () => {
      if (moving.current !== undefined || press.current) {
        loadsTimer.current = window.setTimeout(take, 60);
        return;
      }
      loadsTimer.current = 0;
      setLoads(new Map(loadsNow.current));
    };
    loadsTimer.current = window.setTimeout(take, 0);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(loadsTimer.current);
      loadsTimer.current = 0;
      // The slides go after this one and still tell: no finger or move holds that up any more.
      press.current = null;
      moving.current = undefined;
    },
    []
  );
  /** Off screen, back to its start. One that has to load anew waits for its turn. */
  const rewind = (id: string | null) => {
    if (!id || !players.current.get(id)?.rewind()) return;
    loadsNow.current.delete(id);
    setLoads(new Map(loadsNow.current));
  };
  const lastTap = useRef<{
    x: number;
    y: number;
    t: number;
    timer: number;
  } | null>(null);
  const closing = useRef(false);
  const noClickUntil = useRef(0);
  const heartSeq = useRef(0);
  /** The Rev on the way in, for the blurred picture around the Revs on computers. */
  const [heading, setHeading] = useState<string | null>(null);

  /** What the moves need of the last render. */
  const now = {
    cur,
    stories,
    at,
    rev,
    slides,
    more,
    covered,
    sheetUp,
    watched,
  };
  const live = useRef(now);
  useLayoutEffect(() => {
    live.current = now;
  });

  // ------------------------------------------------ from one Rev to the next

  const forgetTap = () => {
    if (lastTap.current) window.clearTimeout(lastTap.current.timer);
    lastTap.current = null;
  };

  /** How much of the Rev on screen has played, for its line once it is left. */
  const playedNow = (): number | null => {
    const id = live.current.cur;
    return id ? (players.current.get(id)?.progress() ?? null) : null;
  };

  /** Puts this Rev on screen; it is drawn before this returns. */
  const show = (id: string, played: number | null) => {
    const was = live.current.cur;
    flushSync(() => {
      if (was && played !== null) setLeft((m) => new Map(m).set(was, played));
      setCur(id);
      setStopped(false);
      setHeading(null);
    });
  };

  /** The same Rev from its start. */
  const again = () => {
    const id = live.current.cur;
    setStopped(false);
    if (id) players.current.get(id)?.replay();
  };

  /** Another Rev takes this one's place at once, and comes up over it. */
  const cut = (id: string, forward: boolean) => {
    forgetTap();
    const was = live.current.cur;
    if (id === was) return again();
    const old = was ? els.current.get(was) : undefined;
    const played = forward ? playedNow() : null;
    moving.current = id;
    if (was) players.current.get(was)?.stop();
    if (!live.current.covered) players.current.get(id)?.start();
    if (old) old.dataset.under = '';
    show(id, played);
    moving.current = undefined;
    players.current.get(id)?.settle();
    const tidy = () => {
      if (old) delete old.dataset.under;
      if (was !== live.current.cur && was !== moving.current) rewind(was);
    };
    const stage = els.current.get(id)?.querySelector('.rv-stage');
    if (!old || !canMove(stage, revReducedMotion())) return tidy();
    void playMotion(
      stage,
      [
        { opacity: 0.35, transform: 'scale(1.015)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 240, easing: 'ease-out' }
    ).then(tidy);
  };

  const shadeOf = (el: Element) => el.querySelector<HTMLElement>('.rv-shade');
  /** Puts a side `off` of its size from its place (lib/revMotion.ts). */
  const face = (el: HTMLElement, off: number, size: number) => {
    const f = turnFace(off, size);
    el.dataset.face = '';
    el.style.transform = f.transform;
    el.style.transformOrigin = f.origin;
    const shade = shadeOf(el);
    if (shade) shade.style.opacity = String(f.shade);
  };
  const unface = (el: HTMLElement | undefined) => {
    if (!el) return;
    delete el.dataset.face;
    el.style.transform = '';
    el.style.transformOrigin = '';
    const shade = shadeOf(el);
    if (shade) shade.style.opacity = '';
  };
  const sideEl = (role: 'left' | 'right') => {
    const s = live.current.slides.find((one) => one.role === role);
    return s && els.current.get(s.rev.identifier);
  };

  /**
   * Turns to another person: their Rev comes in as this one leaves, the two sides of a cube with
   * nothing between them. To the side as swiped, or up and down for the buttons and keys. Let go
   * of by a finger, it goes on at the finger's speed.
   */
  const turnTo = (
    id: string,
    dir: 1 | -1,
    axis: 'x' | 'y',
    release?: TurnRelease
  ) => {
    const box = col.current;
    const was = live.current.cur;
    const from = was ? els.current.get(was) : undefined;
    const to = els.current.get(id);
    if (!box || !from || !to || !canMove(from, revReducedMotion())) {
      unface(from);
      unface(to);
      root.current?.removeAttribute('data-turning');
      return cut(id, dir > 0);
    }
    forgetTap();
    const played = dir > 0 ? playedNow() : null;
    const size = axis === 'x' ? box.offsetWidth : box.offsetHeight;
    const off = release?.off ?? 0;
    const timing = release
      ? releaseTiming(size * (1 - Math.abs(off)), release.speed)
      : TURN;
    moving.current = id;
    if (was) players.current.get(was)?.stop();
    if (!live.current.covered) players.current.get(id)?.start();
    if (!phone) setHeading(id);
    root.current?.setAttribute('data-turning', '');
    const runs: Animation[] = [];
    const run = (el: HTMLElement, a: number, b: number) => {
      const start = turnFace(a, size, axis);
      const end = turnFace(b, size, axis);
      // It turns about one edge all the way: the one it shares with the other side.
      el.style.transformOrigin = turnFace(a || b, size, axis).origin;
      el.dataset.face = '';
      const how = { ...timing, fill: 'forwards' as const };
      runs.push(
        el.animate(
          [{ transform: start.transform }, { transform: end.transform }],
          how
        )
      );
      const shade = shadeOf(el);
      if (shade)
        runs.push(
          shade.animate([{ opacity: start.shade }, { opacity: end.shade }], how)
        );
    };
    run(from, off, -dir);
    run(to, off + dir, 0);
    const mine = {
      end: () => {
        if (turn.current !== mine) return;
        turn.current = null;
        show(id, played);
        for (const a of runs) a.cancel();
        unface(from);
        unface(to);
        root.current?.removeAttribute('data-turning');
        moving.current = undefined;
        players.current.get(id)?.settle();
        rewind(was);
      },
    };
    turn.current = mine;
    runs[0].finished.then(mine.end, () => undefined);
  };

  /** More people's Revs are on their way and none is there yet: this one plays again meanwhile. */
  const wait = () => {
    again();
    setNote((n) => n + 1);
  };
  /** After the last Rev. */
  const end = () => (live.current.more ? wait() : close());

  const moveTo = (
    to: StoryPlace | null,
    how: { axis?: 'x' | 'y'; release?: TurnRelease; flat?: boolean } = {}
  ) => {
    turn.current?.end();
    const now = live.current;
    if (!now.at || closing.current) return;
    if (!to) return end();
    const id = now.stories[to.story].revs[to.rev].identifier;
    const forward =
      to.story > now.at.story ||
      (to.story === now.at.story && to.rev > now.at.rev);
    if (to.story === now.at.story || how.flat) cut(id, forward);
    else turnTo(id, forward ? 1 : -1, how.axis ?? 'x', how.release);
  };
  /** The next Rev, then the next person (one person's next day runs on like the next Rev). */
  const goOn = () => {
    turn.current?.end();
    const { stories: list, at: now, watched: was } = live.current;
    if (now) moveTo(nextRev(list, now, was), { flat: days });
  };
  const goBack = () => {
    turn.current?.end();
    const { stories: list, at: now } = live.current;
    if (!now) return;
    const to = previousRev(now);
    if (!to) return again();
    // Back from a day's first Rev: the last one of the day before.
    if (days && to.story !== now.story)
      moveTo(
        { story: to.story, rev: list[to.story].revs.length - 1 },
        { flat: true }
      );
    else moveTo(to);
  };
  /** The person before or after. Never past the last one by a button or a key. */
  const goPerson = (
    dir: 1 | -1,
    how: { axis?: 'x' | 'y'; release?: TurnRelease } = {}
  ) => {
    turn.current?.end();
    const { stories: list, at: now, watched: was } = live.current;
    if (!now) return;
    const to = dir > 0 ? nextPerson(list, now, was) : previousPerson(now);
    if (to || how.release) moveTo(to, how);
  };

  // ------------------------------------------------ opening, closing and coming to rest

  const cover = (on: boolean) =>
    document.documentElement.classList.toggle(
      'revs-cover',
      on && !document.fullscreenElement
    );
  /** What fades with the window as the Rev is pulled down or closes. */
  const surroundings = () =>
    [scrim.current, around.current].filter((el) => el !== null);

  /**
   * Shrinks back into the card or avatar on the page it came from (or slides away), then closes.
   * `after` runs once closed. Let go of by a finger (`release`: where, and how fast), it goes on at
   * its speed. From the grid's Revs it goes back to the grid instead.
   */
  const close = (
    after?: () => void,
    release?: { x: number; y: number; vx: number; vy: number }
  ) => {
    if (closing.current) return;
    turn.current?.end();
    forgetTap();
    const box = col.current;
    if (gridHome.current && !after) {
      if (box) {
        box.style.transform = '';
        box.style.borderRadius = '';
      }
      for (const el of surroundings()) el.style.opacity = '';
      setGrid(true);
      return;
    }
    closing.current = true;
    cover(false);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      closeRevViewer();
      after?.();
    };
    if (!canMove(box, revReducedMotion())) return finish();
    const { cur: id, rev: shown } = live.current;
    if (id) players.current.get(id)?.stop();
    const spot = shown && !grid ? closingSpot(shown) : null;
    // Where it goes, from where the column is at rest (a finger may have moved it).
    const x = spot ? spot.x - (box.offsetLeft + box.offsetWidth / 2) : 0;
    const y = spot
      ? spot.y - (box.offsetTop + box.offsetHeight / 2)
      : Math.round(box.offsetHeight * 0.6);
    const scale = spot ? spot.width / Math.max(1, box.offsetWidth) : 0.8;
    const first: Keyframe = {
      transform: box.style.transform || 'none',
      opacity: 1,
    };
    const last: Keyframe = {
      transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
      opacity: 0,
    };
    // Phones keep their corners: rounding them would draw the whole Rev again on every frame.
    if (!phone && spot?.round) {
      first.borderRadius = getComputedStyle(box).borderRadius;
      last.borderRadius = '50%';
    }
    let timing = { duration: spot ? 300 : 240, easing: EASE_IN };
    if (release) {
      const dx = x - release.x;
      const dy = y - release.y;
      const far = Math.hypot(dx, dy);
      const toward = far > 0 ? (release.vx * dx + release.vy * dy) / far : 0;
      timing = releaseTiming(far, toward, { max: spot ? 300 : 260 });
    }
    void playMotion(box, [first, last], { ...timing, keep: true }).then(finish);
    for (const el of surroundings())
      void playMotion(
        el,
        [{ opacity: el.style.opacity || '1' }, { opacity: 0 }],
        {
          duration: release ? timing.duration : 240,
          easing: 'ease-out',
          keep: true,
        }
      );
    // A page out of sight moves nothing: it closes all the same.
    window.setTimeout(finish, timing.duration + 250);
  };
  /** The grid's X, Escape or Back: to the Rev it was opened over, or out once it is home. */
  const leaveGrid = () => {
    if (!gridHome.current) setGrid(false);
    else if (!closing.current) {
      closing.current = true;
      closeRevViewer();
    }
  };
  const isTop = useLayer(true, () => close());

  // It grows out of what was pressed to open it, or fades up. Then the page under it is not drawn
  // (rev-viewer.css): each frame of a finger moving the Revs would otherwise go over its layers too.
  useLayoutEffect(() => {
    const box = col.current;
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    setRootEl(root.current);
    const { from, grid: onGrid } = opened;
    if (!onGrid && canMove(box, revReducedMotion())) {
      const start: Keyframe = { transform: 'scale(0.94)', opacity: 0 };
      const rest: Keyframe = { transform: 'scale(1)', opacity: 1 };
      if (from) {
        const r = box.getBoundingClientRect();
        const x = from.x - (r.left + r.width / 2);
        const y = from.y - (r.top + r.height / 2);
        start.transform = `translate3d(${x}px, ${y}px, 0) scale(${from.width / Math.max(1, r.width)})`;
        rest.transform = 'translate3d(0, 0, 0) scale(1)';
        if (!isPhone() && from.round) {
          start.borderRadius = '50%';
          rest.borderRadius = getComputedStyle(box).borderRadius;
        }
      }
      void playMotion(box, [start, rest], {
        duration: from ? 380 : 280,
        easing: EASE_OUT,
      });
      for (const el of surroundings())
        void playMotion(el, [{ opacity: 0 }, { opacity: 1 }], {
          duration: 260,
          easing: 'ease-out',
        });
    }
    let faded = false;
    const sync = () => cover(faded && !closing.current);
    const timer = window.setTimeout(() => {
      faded = true;
      sync();
    }, 450);
    document.addEventListener('fullscreenchange', sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('fullscreenchange', sync);
      cover(false);
      before?.focus?.({ preventScroll: true });
    };
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Back to rest, when a finger lifts without having gone anywhere. */
  const settle = () => {
    cancelAnimationFrame(paint.current);
    const el = root.current;
    const still = revReducedMotion();
    const { cur: id } = live.current;
    const mine = id ? els.current.get(id) : undefined;
    const rest = (
      node: HTMLElement | null | undefined,
      frames: [Keyframe, Keyframe],
      duration: number,
      easing: string
    ) =>
      canMove(node, still)
        ? playMotion(node, frames, { duration, easing })
        : Promise.resolve(true);
    // The sides of a turn that was not finished (none moved: it lifted before the first frame).
    const sides = [mine, sideEl('left'), sideEl('right')].filter(
      (side) => side?.style.transform
    );
    if (!sides.length) el?.removeAttribute('data-turning');
    for (const side of sides) {
      if (!side) continue;
      const size = col.current?.offsetWidth ?? 0;
      const from = side.style.transform;
      const home = side === mine ? 0 : side === sideEl('left') ? -1 : 1;
      const origin = side.style.transformOrigin;
      const shade = shadeOf(side);
      const dark = shade?.style.opacity || '0';
      unface(side);
      side.dataset.face = '';
      side.style.transformOrigin = origin;
      const f = turnFace(home, size);
      void rest(
        side,
        [{ transform: from }, { transform: f.transform }],
        260,
        EASE_OUT
      ).then(() => {
        if (turn.current || press.current?.axis) return;
        unface(side);
        el?.removeAttribute('data-turning');
      });
      if (shade)
        void rest(
          shade,
          [{ opacity: dark }, { opacity: f.shade }],
          240,
          'ease-out'
        );
    }
    const box = col.current;
    if (box?.style.transform) {
      const from = box.style.transform;
      const radius = box.style.borderRadius;
      box.style.transform = '';
      box.style.borderRadius = '';
      const first: Keyframe = { transform: from };
      const last: Keyframe = { transform: 'translate3d(0, 0, 0) scale(1)' };
      if (radius) {
        first.borderRadius = radius;
        last.borderRadius = getComputedStyle(box).borderRadius;
      }
      void rest(box, [first, last], 320, SOFT_SPRING).then(() => {
        if (!closing.current && !press.current?.axis) cover(true);
      });
    }
    for (const node of surroundings()) {
      if (!node.style.opacity) continue;
      const from = node.style.opacity;
      node.style.opacity = '';
      void rest(node, [{ opacity: from }, { opacity: 1 }], 240, 'ease-out');
    }
    const rail = el?.querySelector<HTMLElement>(
      '.rv-slide[data-role="on"] .rv-rail'
    );
    if (rail?.style.transform) {
      const from = rail.style.transform;
      rail.style.transform = '';
      void rest(
        rail,
        [{ transform: from }, { transform: 'translate3d(0, 0, 0)' }],
        320,
        SOFT_SPRING
      );
    }
    el?.removeAttribute('data-pull');
    if (id) players.current.get(id)?.settle();
  };

  // ------------------------------------------------ its likes and replies

  // A mouse resting on the likes or the replies shows them beside the button. Going over to the
  // list keeps it, and so does a reply being written in it; leaving both puts it away.
  const peekTimer = useRef(0);
  const peekHeld = useRef(false);
  /** The mouse is on the list, or on its button. */
  const peekOn = useRef(false);
  const peekNow = useRef(peek);
  useEffect(() => {
    peekNow.current = peek;
  });
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  const onPoint = useCallback((tab: RevSheetTab, on: HTMLElement | null) => {
    window.clearTimeout(peekTimer.current);
    peekOn.current = on !== null;
    if (on) {
      const open = () => {
        if (!live.current.sheetUp) setPeek({ tab, anchor: on });
      };
      // One is open already: the other follows the mouse at once.
      if (peekNow.current) open();
      else peekTimer.current = window.setTimeout(open, PEEK_OPEN_MS);
    } else if (!peekHeld.current)
      peekTimer.current = window.setTimeout(() => setPeek(null), PEEK_CLOSE_MS);
  }, []);
  const closePeek = useCallback(() => {
    window.clearTimeout(peekTimer.current);
    peekHeld.current = false;
    setPeek(null);
  }, []);
  const onWriting = useCallback((on: boolean) => {
    peekHeld.current = on;
    window.clearTimeout(peekTimer.current);
    if (!on && !peekOn.current)
      peekTimer.current = window.setTimeout(() => setPeek(null), PEEK_CLOSE_MS);
  }, []);
  const openSheet = useCallback(
    (tab: RevSheetTab, write: boolean) => {
      const id = live.current.cur;
      if (!id) return;
      closePeek();
      setSheet({ tab, id, write });
    },
    [closePeek]
  );

  // ------------------------------------------------ a finger or the mouse on the Rev

  /** A double tap likes it (never takes a like back); it waits with the others until the end. */
  const me = useActiveName();
  const likeTap = async (r: Rev) => {
    if (isOwn(r.name)) return;
    if (!me) {
      toast.info(noNameText('Sign in with a Qortal name to like a Rev.'));
      return;
    }
    try {
      if (await revLikedNow(r)) return;
      queueRevLikeTap({ ...r, likeEmoji: peekRevDoc(r)?.likeEmoji }, false);
    } catch (e) {
      toast.fail('Could not like this Rev', e);
    }
  };
  const doubleTap = (x: number, y: number, t: number) => {
    const { rev: r } = live.current;
    const box = col.current?.getBoundingClientRect();
    if (!r || !box) return;
    const id = ++heartSeq.current;
    setHearts((list) => [
      ...list.slice(-3),
      {
        id,
        x: x - box.left,
        y: y - box.top,
        tilt: Math.round((Math.random() - 0.5) * 30),
        emoji: peekRevDoc(r)?.likeEmoji,
      },
    ]);
    window.setTimeout(
      () => setHearts((list) => list.filter((h) => h.id !== id)),
      HEART_MS + 50
    );
    void likeTap(r);
    // More taps straight after go on popping hearts, and skip nothing.
    forgetTap();
    lastTap.current = {
      x,
      y,
      t,
      timer: window.setTimeout(() => {
        lastTap.current = null;
      }, DOUBLE_MS),
    };
  };
  const tap = (x: number, y: number, t: number) => {
    const box = col.current?.getBoundingClientRect();
    if (!box) return;
    const zone = tapZone(box.width > 0 ? (x - box.left) / box.width : 1);
    forgetTap();
    // It waits a moment: a second tap makes it a like, not a skip.
    lastTap.current = {
      x,
      y,
      t,
      timer: window.setTimeout(() => {
        lastTap.current = null;
        if (zone === 'back') act.current.goBack();
        else if (zone === 'forward') act.current.goOn();
        else setStopped((s) => !s);
      }, DOUBLE_MS),
    };
  };

  /** The Rev follows the finger, drawn once a frame. */
  const follow = () => {
    cancelAnimationFrame(paint.current);
    paint.current = requestAnimationFrame(() => {
      const p = press.current;
      const box = col.current;
      if (!p?.axis || !box) return;
      if (p.axis === 'x') {
        const width = box.offsetWidth || innerWidth;
        const id = live.current.cur;
        const mine = id ? els.current.get(id) : undefined;
        const other = sideEl(p.dx < 0 ? 'right' : 'left');
        const idle = sideEl(p.dx < 0 ? 'left' : 'right');
        if (!mine) return;
        // Nobody on that side: it gives a little.
        const off = other
          ? Math.max(-1, Math.min(1, p.dx / width))
          : (Math.sign(p.dx) * rubberBand(Math.abs(p.dx), 60)) / width;
        face(mine, off, width);
        if (other) face(other, off < 0 ? off + 1 : off - 1, width);
        unface(idle);
        return;
      }
      if (p.dy >= 0) {
        const height = box.offsetHeight || innerHeight;
        const part = Math.min(1, p.dy / height);
        box.style.transform = `translate3d(${p.dx * 0.3}px, ${p.dy}px, 0) scale(${1 - part * 0.22})`;
        if (!phone)
          box.style.borderRadius = `${Math.max(12, Math.min(28, p.dy / 4))}px`;
        const fade = String(1 - Math.min(0.85, part * 1.6));
        for (const el of surroundings()) el.style.opacity = fade;
        return;
      }
      const lift = rubberBand(-p.dy, 150);
      const rail = root.current?.querySelector<HTMLElement>(
        '.rv-slide[data-role="on"] .rv-rail'
      );
      if (rail) rail.style.transform = `translate3d(0, ${-lift}px, 0)`;
      box.style.transform = `translate3d(0, ${-lift * 0.18}px, 0)`;
    });
  };

  const holdRev = (on: boolean) => {
    root.current?.toggleAttribute('data-held', on);
    const id = live.current.cur;
    const player = id ? players.current.get(id) : undefined;
    if (on) player?.stop();
    else player?.settle();
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target as Element;
    // The replies over the Rev, and what a menu draws elsewhere on the page, are not the Rev.
    if (!e.currentTarget.contains(t) || t.closest('.rv-sheet, .rv-dim')) return;
    if (closing.current || press.current || !live.current.at) return;
    // Something is open over it (a menu, a reply being written): the press only closes that.
    if (!act.current.isFree()) {
      noClickUntil.current = 0;
      if (peekNow.current) closePeek();
      return;
    }
    const control = Boolean(t.closest('button, a, input, textarea'));
    // A double tap is told as the second finger comes down, not as it lifts: the first tap must not
    // move on in the meantime.
    // All of it goes by when the touches were made: a busy page hands them over late.
    const last = lastTap.current;
    const second = Boolean(
      !control &&
      last &&
      e.timeStamp - last.t < DOUBLE_MS &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_PX
    );
    if (second) forgetTap();
    const p: Press = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
      axis: null,
      samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
      held: false,
      control,
      second,
      timer: control
        ? 0
        : window.setTimeout(() => {
            p.held = true;
            holdRev(true);
          }, HOLD_MS),
    };
    press.current = p;
  };

  /** Where the finger is now. */
  const track = (p: Press, e: ReactPointerEvent) => {
    p.dx = e.clientX - p.x;
    p.dy = e.clientY - p.y;
    const last = p.samples[p.samples.length - 1];
    if (last.x === e.clientX && last.y === e.clientY) return;
    p.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (p.samples.length > 12) p.samples.shift();
  };
  /** It is a swipe, by the way it went first. */
  const takeAxis = (p: Press) => {
    // A tap just before it does not also move on, in the middle of the swipe.
    forgetTap();
    // A turn still on its way is there now; this one starts from it.
    turn.current?.end();
    p.axis = Math.abs(p.dx) > Math.abs(p.dy) ? 'x' : 'y';
    window.clearTimeout(p.timer);
    const id = live.current.cur;
    if (id) players.current.get(id)?.stop();
    if (p.axis === 'x') {
      root.current?.setAttribute('data-turning', '');
      const other = live.current.slides.find(
        (s) => s.role === (p.dx < 0 ? 'right' : 'left')
      );
      if (other) players.current.get(other.rev.identifier)?.wake();
    } else {
      root.current?.setAttribute('data-pull', p.dy < 0 ? 'up' : 'down');
      // The page shows behind the Rev that is pulled away.
      if (p.dy > 0) cover(false);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    track(p, e);
    if (!p.axis) {
      if (Math.hypot(p.dx, p.dy) < AXIS_SLOP) return;
      takeAxis(p);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* a pointer that is gone already */
      }
    }
    follow();
  };

  const drop = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    window.clearTimeout(p.timer);
    cancelAnimationFrame(paint.current);
    if (!cancelled) {
      // Judged by where the finger lifted, not by the last move that was told. A busy page may tell
      // a quick flick with its lift alone.
      track(p, e);
      if (!p.axis && !p.held && Math.hypot(p.dx, p.dy) > FLICK_PX) takeAxis(p);
    }
    if (p.axis) noClickUntil.current = e.timeStamp + 300;
    if (p.held) holdRev(false);
    if (cancelled) {
      if (p.axis) settle();
      return;
    }
    const { vx, vy } = releaseSpeed(p.samples, e.timeStamp);
    if (p.axis === 'y') {
      const flick = Math.abs(p.dy) > FLICK_PX && Math.abs(vy) > FLICK_SPEED;
      const same = Math.sign(vy) === Math.sign(p.dy);
      if (p.dy > CLOSE_PX || (p.dy > 0 && flick && same)) {
        close(undefined, { x: p.dx * 0.3, y: p.dy, vx: vx * 0.3, vy });
        root.current?.removeAttribute('data-pull');
        return;
      }
      settle();
      if (-p.dy > REPLIES_PX || (p.dy < 0 && flick && same)) {
        const r = live.current.rev;
        openSheet('replies', Boolean(r && !isOwn(r.name)));
      }
      return;
    }
    if (p.axis === 'x') {
      const width = col.current?.offsetWidth || innerWidth;
      const dir = p.dx < 0 ? 1 : -1;
      const far = Math.abs(p.dx) > width * TURN_FRACTION;
      const flick =
        Math.abs(p.dx) > FLICK_PX &&
        Math.abs(vx) > FLICK_SPEED &&
        Math.sign(vx) === Math.sign(p.dx);
      const there = Boolean(sideEl(dir > 0 ? 'right' : 'left'));
      if ((!far && !flick) || (dir < 0 && !there)) return settle();
      // Past the last person: it comes to rest, then the Revs end.
      if (!there) settle();
      goPerson(dir, {
        release: {
          off: Math.max(-1, Math.min(1, p.dx / width)),
          speed: -dir * vx,
        },
      });
      return;
    }
    if (p.held || p.control || Math.hypot(p.dx, p.dy) >= TAP_SLOP) return;
    if (p.second) doubleTap(e.clientX, e.clientY, e.timeStamp);
    else tap(e.clientX, e.clientY, e.timeStamp);
  };
  /**
   * The mouse left the Rev before it was clear which way it goes (a finger stays the Rev's until it
   * lifts): a swipe goes on from here, any other press is over.
   */
  const onPointerLeave = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId || p.axis) return;
    onPointerMove(e);
    if (!p.axis) drop(e, true);
  };
  /** The click a browser makes of a swipe is not one on what lies under it. */
  const onClickCapture = (e: ReactMouseEvent) => {
    if (e.timeStamp >= noClickUntil.current) return;
    noClickUntil.current = 0;
    e.stopPropagation();
    e.preventDefault();
  };
  // The Revs have the finger: the browser and the host make no scroll or refresh of it.
  useEffect(() => {
    const box = col.current;
    if (!box) return;
    const onMove = (e: TouchEvent) => {
      if (press.current && e.cancelable) e.preventDefault();
    };
    box.addEventListener('touchmove', onMove, { passive: false });
    return () => box.removeEventListener('touchmove', onMove);
  }, []);

  // ------------------------------------------------ what is over the Rev

  const onHold = useCallback((what: string, on: boolean) => {
    setHolds((was) => {
      if (was.has(what) === on) return was;
      const now = new Set(was);
      if (on) now.add(what);
      else now.delete(what);
      return now;
    });
    // The host's window for an approval had the keyboard: the arrow keys turn the Revs again.
    if (!on && what === 'like' && !document.hidden) window.focus();
  }, []);

  /** Nothing over the Rev has the keys or takes the presses (a list that only shows does not). */
  const isFree = () =>
    isTop() || (peekNow.current !== null && !peekHeld.current);

  const onBlocked = useCallback(() => {
    setMuted(true);
    setBlocked(true);
  }, []);
  const setSound = (m: boolean) => {
    chooseMuted(m);
    setMuted(m);
    setBlocked(false);
  };
  const onFailed = useCallback(
    (id: string, failed: boolean) =>
      setCannot((was) => (failed ? id : was === id ? null : was)),
    []
  );

  const pick = (id: string) => {
    const known = placeOf(live.current.stories, id) !== null;
    gridHome.current = true;
    flushSync(() => {
      // Someone who was not playing: everyone's Revs go on after theirs.
      if (!known) joinAll();
      setGrid(false);
    });
    if (id === live.current.cur || !placeOf(live.current.stories, id))
      return again();
    cut(id, false);
  };
  /** The grid button: over the Revs page it is that page itself. */
  const openGrid = () => {
    if (routeNow().path === '/revs') {
      gridHome.current = false;
      close(() => undefined);
    } else setGrid(true);
  };

  /** For the listeners and timers set up once: what this render does. */
  const act = useRef({
    goOn,
    goBack,
    goPerson,
    moveTo,
    close,
    setSound,
    isFree,
    muted,
  });
  useLayoutEffect(() => {
    act.current = {
      goOn,
      goBack,
      goPerson,
      moveTo,
      close,
      setSound,
      isFree,
      muted,
    };
  });

  /** A link to a page of Q-Tube leads out of the Revs, also to the page that is under them already. */
  const onLink = (e: ReactMouseEvent) => {
    const a = (e.target as Element).closest('a');
    if (a && a.origin === location.origin && e.defaultPrevented)
      closeRevViewer();
  };
  const onHide = useCallback((name: string) => {
    // On to the next person first (hidden ones are stepped over from then on), or out. The channel's
    // own Revs can come next as well: another day of them, or older ones.
    const { stories: list, at: now, watched: was } = live.current;
    let to = now && nextPerson(list, now, was);
    while (to && list[to.story].name.toLowerCase() === name.toLowerCase())
      to = nextPerson(list, to, was);
    hideChannel(name);
    if (to) act.current.moveTo(to);
    else act.current.close(() => undefined);
  }, []);
  const onEnded = useCallback((id: string) => {
    if (id === live.current.cur && moving.current === undefined)
      act.current.goOn();
  }, []);

  // ------------------------------------------------ around it

  // A notification about a reply opens the Revs at its Rev with the replies open at that one. They
  // open once the Revs are there, so they are the top layer: Escape and Back close them first.
  useEffect(() => {
    const id = opened.list[opened.index]?.identifier;
    const ask = id ? revRepliesAsked(id) : null;
    if (!id || !ask) return forgetRevRepliesAsk();
    const raf = requestAnimationFrame(() => {
      forgetRevRepliesAsk();
      setSheet({ tab: 'replies', id, ...ask });
    });
    return () => cancelAnimationFrame(raf);
  }, [opened]);

  // One that cannot be shown is passed over after a moment (not out of sight: the next would start
  // unseen). Nothing to go on to: the Revs close, unless more are on their way.
  const stuck = rev !== null && cannot === rev.identifier && !covered;
  const canGoOn = nextId !== null;
  useEffect(() => {
    if (!stuck || (!canGoOn && more)) return;
    const timer = window.setTimeout(() => act.current.goOn(), SKIP_MS);
    return () => window.clearTimeout(timer);
  }, [stuck, canGoOn, more, cur]);

  // Seen, as on the row; not behind the grid, nor out of sight.
  const shown = !grid && onScreen;
  useEffect(() => {
    if (!cur || !shown) return;
    toMarkSeen.add(cur);
    let stop = () => {};
    const timer = window.setTimeout(() => {
      stop = whenIdle(markSeenNow, 1000);
    }, SEEN_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [cur, shown]);
  useEffect(() => markSeenNow, []);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(0), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  // While the Revs are open, the system's media controls are theirs (lib/mediaKeys.ts): the phone's
  // lock screen and notification, headset and Bluetooth buttons, a keyboard's media keys. On close
  // the player under them gets its own back. Claimed before the Rev on screen shows its card (its
  // effect runs after this one).
  const media = useRef<MediaClaim | null>(null);
  useLayoutEffect(() => {
    const claim = claimMediaKeys(1);
    media.current = claim;
    const player = () => {
      const id = live.current.cur;
      return id ? players.current.get(id) : undefined;
    };
    claim.handle({
      play: () => setStopped(false),
      pause: () => setStopped(true),
      seekbackward: (d) => player()?.seek(-(d.seekOffset || 5)),
      seekforward: (d) => player()?.seek(d.seekOffset || 5),
      seekto: (d) => {
        if (d.seekTime != null) player()?.seek(d.seekTime, true);
      },
      nexttrack: () => act.current.goOn(),
      previoustrack: () => act.current.goBack(),
    });
    return () => {
      media.current = null;
      claim.release();
    };
  }, []);

  // One thing plays at a time: whatever plays on the page (the Watch player, the mini player, a
  // preview) is paused while the Revs are open, and nothing outside starts until they close.
  // Only the Watch page's video is started again on close, if it is still the one on screen and
  // its channel was not hidden from a Rev meanwhile (it waits, paused, under the page's note).
  // A video in the host's floating window comes back to its player first: the window's buttons
  // go to the media controls, which are the Revs' while they are open.
  useEffect(() => {
    leavePip();
    const outside = (el: EventTarget | null) =>
      el instanceof HTMLMediaElement && !root.current?.contains(el);
    const held: HTMLMediaElement[] = [];
    document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((m) => {
      if (!m.paused && outside(m)) {
        m.pause();
        held.push(m);
      }
    });
    const onPlay = (e: Event) => {
      if (outside(e.target)) (e.target as HTMLMediaElement).pause();
    };
    document.addEventListener('play', onPlay, true);
    return () => {
      document.removeEventListener('play', onPlay, true);
      const watch = held.find((m) => m.closest('.qplayer'));
      const of = usePlayerHost.getState().session?.item.name;
      if (isHiddenName(hiddenKeys(hiddenNamesNow()), of)) return;
      if (watch?.isConnected && watch.paused && !document.hidden)
        void watch.play().catch(() => undefined);
    };
  }, []);

  // Likes and reactions given while watching are saved with one approval as the viewer closes.
  useEffect(() => () => void revViewerClosed(), []);
  // The replies read meanwhile are read again the next time: others may have answered.
  useEffect(
    () => () =>
      void qc.invalidateQueries({
        queryKey: ['rev-replies'],
        refetchType: 'none',
      }),
    [qc]
  );

  // Messages show at the top while the viewer is open (rev-viewer.css), clear of its buttons.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('revs-open');
    return () => html.classList.remove('revs-open');
  }, []);

  // In Qortal GO the Revs take the whole screen: GO keeps its bars and the status bar away while
  // they are open, so a Rev does not change size as the bars come and go. Whenever GO ends it, what
  // is on top closes (the replies, a menu or the Revs), since the phone's Back does that first;
  // while the Revs stay open they ask again. GO also ends it when Q-Tube's tab is left or closed.
  // Right after Q-Tube opened another tab (Open in Torq, a qortal:// link), or when GO ends the
  // Revs' second ask at once, nothing closes: the Rev pauses, and the Revs ask again at the next
  // touch or key in them, which only a tab on screen gets.
  useEffect(() => {
    if (!isGo() || !hasQortal()) return;
    const el = root.current;
    let held = false;
    let gone = false;
    /** When GO took the ask after a Back closed something over the Revs (0: none, or touched since). */
    let askedAgain = 0;
    /** To ask at the next touch or key in the viewer. */
    let later = false;
    const ask = (again: boolean) =>
      void qr({ action: 'SET_FULL_SCREEN', enabled: true }).then(
        () => {
          held = !gone;
          askedAgain = again ? performance.now() : 0;
        },
        () => undefined
      );
    const onHost = (e: MessageEvent) => {
      const d = e.data as {
        action?: string;
        payload?: { enabled?: unknown };
      } | null;
      if (
        !held ||
        d?.action !== 'FULL_SCREEN_CHANGED' ||
        d.payload?.enabled !== false
      )
        return;
      held = false;
      const again = askedAgain;
      askedAgain = 0;
      if ((again > 0 && performance.now() - again < 500) || tabOpenedLately()) {
        setStopped(true);
        later = true;
        return;
      }
      closeTopLayer();
      // Closed, or closing.
      if (closing.current || gone) return;
      // Something still over the Revs after the last Back, with nothing touched since (a window
      // that keeps typed text): they ask at the next touch, not at once again.
      if (again > 0) later = true;
      else ask(true);
    };
    const onUse = () => {
      askedAgain = 0;
      if (!later || gone) return;
      later = false;
      ask(false);
    };
    window.addEventListener('message', onHost);
    el?.addEventListener('pointerdown', onUse, true);
    el?.addEventListener('keydown', onUse, true);
    ask(false);
    return () => {
      gone = true;
      window.removeEventListener('message', onHost);
      el?.removeEventListener('pointerdown', onUse, true);
      el?.removeEventListener('keydown', onUse, true);
      void qr({ action: 'SET_FULL_SCREEN', enabled: false }).catch(
        () => undefined
      );
    };
  }, []);

  // Keys and the wheel act on the Revs only while nothing is open over them (the replies, a menu,
  // the grid) and no text is being typed. Then the keys go no further: the player and the page under
  // the viewer never see them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = act.current;
      if (isTextField(e.target) || !a.isFree()) return;
      // Escape closes the list beside a button first.
      if (e.key === 'Escape' && peekNow.current) return;
      e.stopImmediatePropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      // Tab goes round the viewer's own buttons, never to the page under it.
      if (k === 'Tab') {
        if (root.current) keepTabIn(e, root.current);
        return;
      }
      if (e.repeat && turn.current) {
        e.preventDefault();
        return;
      }
      if (k === 'Escape') a.close();
      else if (k === 'ArrowRight') a.goOn();
      else if (k === 'ArrowLeft') a.goBack();
      else if (k === 'ArrowDown' || k === 'PageDown')
        a.goPerson(1, { axis: 'y' });
      else if (k === 'ArrowUp' || k === 'PageUp') a.goPerson(-1, { axis: 'y' });
      else if (k === 'm' || k === 'M') a.setSound(!a.muted);
      else if (k === ' ' || k === 'Spacebar') {
        // Space presses a focused button or link; anywhere else it plays or pauses.
        if (pressable(e.target)) return;
        setStopped((s) => !s);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const steps = wheelSteps();
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !act.current.isFree()) return;
      // The list beside a button scrolls.
      if ((e.target as Element).closest('.rv-peek')) return;
      e.preventDefault();
      const dy =
        e.deltaMode === 1
          ? e.deltaY * 40
          : e.deltaMode === 2
            ? e.deltaY * el.clientHeight
            : e.deltaY;
      if (Math.abs(e.deltaX) > Math.abs(dy)) return;
      // The time it was made, not handled: a busy page hands over a gesture's events late.
      const dir = steps(dy, e.timeStamp);
      if (dir) act.current.goPerson(dir, { axis: 'y' });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // On computers, the Rev's poster blurred around it: the next one fades in over the last one as a
  // turn to it starts. A fade is never cut short: the ones under it go once it is done.
  const headingRev =
    slides.find((s) => s.rev.identifier === heading)?.rev ?? rev;
  const poster = useRevPoster(headingRev, false).src;
  const [backdrops, setBackdrops] = useState<string[]>(() =>
    poster ? [poster] : []
  );
  if (poster && backdrops[backdrops.length - 1] !== poster)
    setBackdrops(
      revReducedMotion()
        ? [poster]
        : [...backdrops.filter((b) => b !== poster).slice(-2), poster]
    );
  const faded = (b: string) =>
    setBackdrops((bs) => (bs.includes(b) ? bs.slice(bs.indexOf(b)) : bs));

  // ------------------------------------------------ what it draws

  const pauseSoundGrid = (
    <>
      <button
        key={stopped ? 'stopped' : 'playing'}
        type="button"
        className="rv-round"
        data-pop=""
        aria-label={stopped ? 'Play' : 'Pause'}
        data-tip={
          phone ? undefined : stopped ? 'Play (space)' : 'Pause (space)'
        }
        onClick={() => setStopped((s) => !s)}
      >
        {stopped ? (
          <Play className="rv-solid" />
        ) : (
          <Pause className="rv-solid" />
        )}
      </button>
      <button
        key={muted ? 'muted' : 'sound'}
        type="button"
        className="rv-round"
        data-pop=""
        aria-label={muted ? 'Sound on' : 'Sound off'}
        data-tip={phone ? undefined : muted ? 'Sound on (m)' : 'Sound off (m)'}
        onClick={() => setSound(!muted)}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
      <button
        type="button"
        className="rv-round"
        aria-label="All Revs"
        data-tip={phone ? undefined : 'All Revs'}
        onClick={openGrid}
      >
        <LayoutGrid />
      </button>
    </>
  );
  const closeButton = (
    <button
      type="button"
      className="rv-round"
      aria-label="Close"
      onClick={() => close()}
    >
      <X />
    </button>
  );
  const rail = (of: Rev, active: boolean) => (
    <RevRail
      rev={of}
      active={active}
      onSheet={openSheet}
      onHold={onHold}
      onPoint={!phone && active && canHover() ? onPoint : undefined}
      onHide={onHide}
    />
  );
  const canPrev = Boolean(at && previousPerson(at));
  const canNext = Boolean(at && nextPerson(stories, at, watched));
  const person = days ? 'day' : 'person';
  return createPortal(
    <div
      ref={root}
      className="rev-viewer rv"
      role="dialog"
      aria-modal="true"
      aria-label={rev ? `${rev.name}’s Revs` : 'Revs'}
      tabIndex={-1}
      data-layout={phone ? 'over' : 'beside'}
      data-sheet={sheetUp || undefined}
      onClick={onLink}
    >
      {/* A press around the Rev closes it (its replies first). */}
      <div
        ref={scrim}
        className="rv-scrim"
        onClick={() => {
          if (sheetOpen) closeSheet();
          else if (isFree()) close();
          else closePeek();
        }}
      >
        {!phone &&
          backdrops.map((b, i) => (
            <img
              key={b}
              className={i > 0 ? 'rv-backdrop rv-backdrop-in' : 'rv-backdrop'}
              src={b}
              alt=""
              aria-hidden
              draggable={false}
              onAnimationEnd={() => faded(b)}
            />
          ))}
      </div>
      <div
        ref={col}
        className="rv-col"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => drop(e, false)}
        onPointerCancel={(e) => drop(e, true)}
        onPointerLeave={onPointerLeave}
        onClickCapture={onClickCapture}
        onContextMenu={(e) => {
          if (!isTextField(e.target)) e.preventDefault();
        }}
        // The cursor in the reply box must not scroll the Rev out of its place.
        onScroll={(e) => {
          e.currentTarget.scrollTop = 0;
          e.currentTarget.scrollLeft = 0;
        }}
      >
        <div ref={stack} className="rv-stack">
          {slides.map((s) => {
            const id = s.rev.identifier;
            const on = s.role === 'on';
            return (
              <div
                key={id}
                ref={(el) => {
                  if (el) els.current.set(id, el);
                  else els.current.delete(id);
                }}
                className="rv-slide"
                data-id={id}
                data-role={s.role}
                inert={!on}
              >
                <RevSlide
                  rev={s.rev}
                  revs={stories[s.place.story].revs}
                  at={s.place.rev}
                  role={s.role}
                  mount={s.video}
                  light={!on && id !== nextId}
                  play={on && play}
                  clear={on && stopped}
                  muted={muted}
                  left={left}
                  moving={moving}
                  media={media}
                  register={register}
                  onLoad={onLoad}
                  onBlocked={onBlocked}
                  onEnded={onEnded}
                  onFailed={onFailed}
                  buttons={
                    phone ? (
                      <div className="rv-head-buttons">
                        {pauseSoundGrid}
                        {closeButton}
                      </div>
                    ) : null
                  }
                  rail={phone ? rail(s.rev, on) : null}
                />
              </div>
            );
          })}
        </div>
        {!rev && (
          <Nothing
            more={more}
            failed={unlisted}
            hiddenAll={hiddenAll}
            close={phone ? closeButton : null}
          />
        )}
        <RevHearts hearts={hearts} />
        {blocked && muted && rev && !sheetUp && (
          <button
            type="button"
            className="rv-unmute"
            onClick={() => setSound(false)}
          >
            <VolumeX /> Tap to unmute
          </button>
        )}
        {note > 0 && !sheetUp && (
          <div className="rv-more" role="status">
            More Revs are on their way
          </div>
        )}
        <div className="rv-dim" aria-hidden onClick={closeSheet} />
        {sheetOpen && sheet && rev && (
          <RevSheet
            key={rev.identifier}
            rev={rev}
            tab={sheet.tab}
            write={Boolean(sheet.write)}
            focus={sheet.focus}
            closing={Boolean(sheet.closing)}
            onTab={(tab) => setSheet((s) => s && { ...s, tab })}
            onClose={closeSheet}
            onClosed={() => setSheet(null)}
          />
        )}
      </div>
      {!phone && (
        <div ref={around} className="rv-around">
          <div className="rv-corner">
            {rev && pauseSoundGrid}
            {closeButton}
          </div>
          {(canPrev || canNext) && (
            <div className="rv-steps">
              <button
                type="button"
                className="rv-round"
                aria-label={`Previous ${person}`}
                data-tip={`Previous ${person} (↑)`}
                disabled={!canPrev}
                onClick={() => goPerson(-1, { axis: 'y' })}
              >
                <ChevronUp />
              </button>
              <button
                type="button"
                className="rv-round"
                aria-label={`Next ${person}`}
                data-tip={`Next ${person} (↓)`}
                disabled={!canNext}
                onClick={() => goPerson(1, { axis: 'y' })}
              >
                <ChevronDown />
              </button>
            </div>
          )}
          {rev && rail(rev, true)}
        </div>
      )}
      {peek && rev && !phone && (
        <RevPeek
          key={rev.identifier}
          rev={rev}
          at={peek}
          onEnter={() => {
            peekOn.current = true;
            window.clearTimeout(peekTimer.current);
          }}
          onLeave={() => onPoint(peek.tab, null)}
          onWriting={onWriting}
          onAll={() => openSheet(peek.tab, false)}
          onClose={closePeek}
        />
      )}
      {grid && (
        <Suspense fallback={<div className="rv-grid-wait" />}>
          <RevOverview
            rows={rows}
            days={days}
            current={cur}
            loading={rowsLoading}
            onMore={moreRows}
            onPick={pick}
            onClose={leaveGrid}
          />
        </Suspense>
      )}
    </div>,
    document.body
  );
}

/** No Rev to show (yet): they are on their way, did not load, or there are none. */
function Nothing({
  more,
  failed,
  hiddenAll,
  close,
}: {
  more: boolean;
  failed: boolean;
  hiddenAll: boolean;
  /** On a phone, the way out. */
  close: React.ReactNode;
}) {
  const [retrying, setRetrying] = useState(false);
  return (
    <div className="rv-nothing" role="status">
      {close}
      {failed ? (
        <>
          <Clapperboard />
          <h2>The Revs did not load</h2>
          <p>Your node did not answer. It may be busy.</p>
          <button
            type="button"
            className="btn"
            disabled={retrying}
            onClick={() => {
              forgetRevFailures();
              setRetrying(true);
              void refreshRevs(true).finally(() => setRetrying(false));
            }}
          >
            <RotateCcw /> Try again
          </button>
        </>
      ) : more ? (
        <>
          <span className="spinner lg" />
          <p>Getting the Revs ready…</p>
        </>
      ) : hiddenAll ? (
        <>
          <EyeOff />
          <h2>These Revs are hidden</h2>
          <p>They are from channels you hid. Show them again under Settings.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              closeRevViewer();
              navigate('/settings?show=hidden');
            }}
          >
            Open Settings
          </button>
        </>
      ) : (
        <>
          <Clapperboard />
          <h2>No Revs this week</h2>
          <p>Short videos posted from Torq or Q-Tube show here for a week.</p>
        </>
      )}
    </div>
  );
}
