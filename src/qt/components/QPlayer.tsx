import clsx from 'clsx';
import { Captions, ChevronDown, Expand, FastForward, Gauge, Loader2, Maximize, Minimize, Minus, Pause, PictureInPicture2, Play, Plus, RectangleHorizontal, RefreshCcw, Repeat, RotateCcw, RotateCw, Shrink, SkipBack, SkipForward, StepBack, StepForward, Undo2, Volume1, Volume2, VolumeX, X } from 'lucide-react';
import { forwardRef, lazy, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { hostSaving } from '../lib/core';
import { duration as fmt, type Chapter } from '../lib/format';
import { useLetGo } from '../lib/letGo';
import { holdOnPlayer } from '../lib/longPress';
import { claimMediaKeys, type MediaClaim, type MediaHandlers } from '../lib/mediaKeys';
import { attachFullSwipe, leaveWatch } from '../lib/minimize';
import { carryPip, keepInBar } from '../lib/playerHost';
import { chapterJump, chapterSpan, cleanRate, endsAt, endsText, FINE_AT, fineBand, fineClock, fineSteps, fineText, frameRate, frameStep, percentJump, type Pinch, pinchStep, RATE_MAX, RATE_MIN, rateText, type Scrub, scrubMove, SPEEDS, stepRate, tenthsClock, timeLeft, WHEEL_IDLE, WHEEL_VOLUME, type WheelRun, wheelStep } from '../lib/playerKeys';
import { usePoster } from '../lib/queries';
import { CATCH, createReturnPoint, FAR, fingerIntent, LEAVE } from '../lib/returnPoint';
import { useRevViewer } from '../lib/rev';
import '../styles/player-taps.css';
import '../styles/player-skip.css';
import '../styles/player-keys.css';
import { href } from '../lib/router';
import { layerOpen, useLayer, useUi, writingOnPage } from '../lib/store';
import { heardNext, heardStart, type HeardVolume } from '../lib/volume.ts';
import { openSubtitles, subtitlesWanted, useSubtitleRows } from '../lib/subtitles/find';
import { useSubtitleTarget } from '../lib/subtitles/target';
import '../styles/subtitles.css';
import { QdnLoader } from './QdnLoader';
import { BackTo, ReturnButton, ReturnTick } from './ReturnMarker';
import type { PlayerMenuAt } from './PlayerMenu';
import type { SubsCommand } from './subtitles/SubsLayer';

// The subtitle player (overlay, timing, menu) loads only when a video has subtitles to show.
const SubsLayer = lazy(() => import('./subtitles/SubsLayer'));
// The list of keys and gestures (Shift+?), loaded the first time it opens.
const PlayerKeys = lazy(() => import('./PlayerKeys'));
// The right-click menu, loaded the first time it opens (phones never do).
const PlayerMenu = lazy(() => import('./PlayerMenu'));
type Menu = 'speed' | 'subs' | 'chapters' | null;

const PREFS_KEY = 'qt.player';
/** A press held this long on the picture plays at 2× until it lets go; moving this far first makes it no hold. */
const HOLD_MS = 500;
const HOLD_SLOP = 8;
/** Space presses these when the keyboard reached them; anywhere else it plays or pauses (a link is not pressed by Space). */
const PRESSABLE = 'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], summary';

// Whether the focus came with the keyboard (Tab) or with a click. :focus-visible cannot tell in a
// key's own event: Chromium turns it on for any key pressed. Three listeners for the whole app.
let keyed = false;
let focusByKey = false;
let focusWatched = false;
function watchFocus(): void {
  if (focusWatched) return;
  focusWatched = true;
  const opts = { capture: true, passive: true };
  window.addEventListener('keydown', () => (keyed = true), opts);
  window.addEventListener(
    'pointerdown',
    (e) => {
      keyed = false;
      // A click on what has the focus: Space is no longer its key.
      if (e.target instanceof Node && document.activeElement?.contains(e.target)) focusByKey = false;
    },
    opts,
  );
  window.addEventListener('focusin', () => (focusByKey = keyed), opts);
}

// Full screen goes on the page host (the Shell's .page), not on this player: the host stays
// mounted while autoplay next, Next and playlists swap one player for the next, so full screen
// (and the phone's landscape full-screen view in GO) carries on. Only the player shows in it
// (.page:fullscreen in qtube.css). Without that host the player itself goes full screen.
const FULL_HOST = '.page';
const onFullChange = (cb: () => void) => {
  document.addEventListener('fullscreenchange', cb);
  return () => document.removeEventListener('fullscreenchange', cb);
};
const fullElement = () => document.fullscreenElement;
const noFullElement = () => null;
/** The address is a video, playlist or title page (read straight from the address, mid-commit). */
function onWatchRoute(): boolean {
  const base = href('/').replace(/\/$/, '');
  let path = location.pathname;
  if (base && path.startsWith(base)) path = path.slice(base.length);
  return /^\/(video|playlist|title)\//.test(path);
}

/** `remaining`: the clock shows the time left instead of the time played. */
/** `fill`: in full screen on a phone the picture fills the screen (a pinch chose it). */
/** `heard`: the volume to bring back after it was turned down to 0 (lib/volume.ts). */
type Prefs = { volume: number; muted: boolean; heard: number; rate: number; remaining: boolean; fill: boolean };
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { volume: typeof p.volume === 'number' ? p.volume : 1, muted: Boolean(p.muted), heard: heardStart(p.heard).heard, rate: cleanRate(p.rate) ?? 1, remaining: p.remaining === true, fill: p.fill === true };
  } catch {
    return { volume: 1, muted: false, heard: heardStart(null).heard, rate: 1, remaining: false, fill: false };
  }
}
function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}

/** Time as m:ss (or h:mm:ss); 0:00 for nothing. */
const clock = (s: number) => fmt(Math.max(0, Math.floor(s))) || '0:00';
/** A time of day as the system's clock shows it ("21:47" or "9:47 PM"), the last one kept; '' for no time. */
let dayFmt: Intl.DateTimeFormat | null = null;
let dayLast = { at: NaN, text: '' };
const dayClock = (at: number) => {
  if (!Number.isFinite(at)) return '';
  if (at !== dayLast.at) dayLast = { at, text: (dayFmt ??= new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })).format(at) };
  return dayLast.text;
};

export interface QPlayerHandle {
  video: HTMLVideoElement | null;
  /** Jump to this moment and play (starts the player first when needed). */
  seek: (seconds: number) => void;
  /** After an error: try the stream again, from where it stopped. */
  retry: () => void;
  /** Back (negative) or forward by this many seconds, playing or paused as it was (the j and l keys). */
  skipBy: (seconds: number) => void;
}

export interface QPlayerProps {
  /** Stream address; the player waits on the poster until the node has the video. */
  src: string | null;
  poster: string;
  ready: boolean;
  /** What the node is doing while the video is not ready yet. */
  status?: ReactNode;
  /** Network download progress 0…1 while not ready. */
  progress?: number | null;
  failed?: boolean;
  /** Preview frames for the seek bar (spread over the video). */
  frames?: string[];
  /** Where to start: the place saved last time, used from 5 s in and not in the last 10 s. */
  startAt?: number;
  /** `startAt` is a link's moment (t=): used whatever it is, up to the end. */
  startExact?: boolean;
  /** `startAt` may still change: the place saved last time was not read yet. Once it was, the video goes there, unless the viewer has moved it. */
  startUnread?: boolean;
  autoPlay?: boolean;
  theater: boolean;
  onTheater: () => void;
  /**
   * The place to save, as it plays and when it pauses. After a jump it stays at the old place
   * until the new one has played for 3 s (lib/returnPoint.ts), so a slip does not overwrite it.
   */
  onTime?: (time: number, duration: number) => void;
  onPause?: (time: number, duration: number) => void;
  /** Watched to the end. Not when the viewer only just jumped there. */
  onEnded?: () => void;
  /**
   * What plays next. With `name` and `metadataId` the end card shows its poster; `label` goes
   * on its own line above the title (for example "Picked by Alice"), on a phone's player in
   * place of the "Up next in N" line. With `page` as well (the address that plays it), the mini
   * player's Next plays it there.
   */
  upNext?: { title: string; play: () => void; name?: string; metadataId?: string; label?: string; page?: string } | null;
  /** What played before (a playlist): a Previous button beside Next and the media key. */
  previous?: { title: string; play: () => void; name?: string; metadataId?: string; page?: string } | null;
  /** The video being played, for features that need to know it (subtitles). */
  video?: { name: string; metadataId: string; mine: boolean } | null;
  autoplayNext?: boolean;
  /** From the description: marks on the seek bar and the current one by the time. */
  chapters?: Chapter[];
  /** For the system's media controls (lock screen, notification, headset buttons). */
  meta?: { title: string; artist: string; artwork?: string | null };
  /** Seconds for double-tap, j / l and the media keys. */
  seekStep?: number;
  /** In the mini player: only the picture shows, and the keyboard belongs to the page. */
  mini?: boolean;
}

/** Sets these of the system's media controls (lock screen, notification, headset) through `claim`; returns what takes them away again. */
function mediaKeys(claim: MediaClaim | null, handlers: MediaHandlers): () => void {
  claim?.handle(handlers);
  return () => claim?.handle(Object.fromEntries(Object.keys(handlers).map((a) => [a, null])));
}

/**
 * Plays the next or previous video, however it was asked for (the buttons, Shift+N / Shift+P, the
 * end card, Up next's countdown, the media keys): a video in the host's floating window goes on
 * there with the next one (lib/playerHost.ts).
 */
function playStep(step: { play: () => void } | null | undefined): void {
  if (!step) return;
  carryPip();
  step.play();
}

/** A short sign over the picture. `long`: its text may be long (a chapter's title), cut to one line. */
type Flash = { icon: ReactNode; text?: string; key: number; long?: boolean } | null;

/**
 * A drag on the seek bar: where it went down, and for a finger where it points (`frac`; the mouse
 * seeks as it moves). `scrub`: it goes along the bar, not up or down the page. `back`: the place it
 * caught on, the marked one or the one it came from, and `away`, whether it has been clear of each.
 * `end`: the video ended meanwhile. `fine`: pulled up above where it went down, a move counts for
 * less (lib/playerKeys.ts scrubMove); `steps`: how far up each finer band starts.
 */
type Drag = { on: boolean; frac: number | null; x: number; y: number; scrub: boolean; back: number | null; away: [boolean, boolean]; end: boolean; fine: Scrub; steps: readonly number[] };
/**
 * Where the seek preview shows while a finger seeks finer: at the top of the player on the side
 * away from the finger (it would be under it above the bar), without the frame in a short player.
 */
type Pin = { top: number; left: number; short: boolean };
/** The player's own menu (PlayerMenu.tsx) and the video it was opened on. */
type Ctx = PlayerMenuAt & { src: string | null };
/** A press held on the picture: where it went down, and whether 2× has begun (`on`). `end` lets it go. */
type Hold = { id: number; x: number; y: number; on: boolean; touch: boolean; timer: number; end: () => void };
const NO_DRAG: Drag = { on: false, frac: null, x: 0, y: 0, scrub: false, back: null, away: [false, false], end: false, fine: { band: 0, x: 0, frac: 0, at: 0 }, steps: FINE_AT };

export const QPlayer = forwardRef<QPlayerHandle, QPlayerProps>(function QPlayer(p, ref) {
  const box = useRef<HTMLDivElement | null>(null);
  // The same element as state, so full screen can be worked out while rendering.
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);
  const setBox = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    setBoxEl(el);
  }, []);
  const v = useRef<HTMLVideoElement>(null);
  // The same element as state, for the subtitles' timing track (a new source is a new element).
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const setVideo = useCallback((el: HTMLVideoElement | null) => {
    v.current = el;
    setVideoEl(el);
  }, []);
  useLetGo(videoEl);
  const bar = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | null>(null);
  const prefs = useRef(loadPrefs());
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(prefs.current.volume);
  const [muted, setMuted] = useState(prefs.current.muted);
  const [rate, setRate] = useState(prefs.current.rate);
  // The clock shows the time left (saved). `clockSeen` makes its tip fresh when the mouse or the
  // keyboard comes to it while the video is paused (playing, each timeupdate does).
  const [remaining, setRemaining] = useState(prefs.current.remaining);
  const [, clockSeen] = useState(0);
  // Full screen while this player is inside the full-screen element. A player that mounts while
  // the host is already full screen (the next video) gets no fullscreenchange event, so this is
  // read from the document rather than kept from the events.
  const fullEl = useSyncExternalStore(onFullChange, fullElement, noFullElement);
  const full = Boolean(fullEl && boxEl && fullEl.contains(boxEl));
  const [controls, setControls] = useState(true);
  // One menu at a time: speed or subtitles. Followed by the hide timer: on a touch screen an open
  // menu keeps the controls up until a choice is made. With a mouse it closes with them.
  const [openMenu, setOpenMenu] = useState<Menu>(null);
  const menuRef = useRef<Menu>(null);
  const speedOpen = openMenu === 'speed';
  const speedBox = useRef<HTMLDivElement>(null);
  // The list of chapters, opened from the chapter's name in the control row.
  const chapOpen = openMenu === 'chapters';
  const chapBox = useRef<HTMLDivElement>(null);
  const chapBtn = useRef<HTMLButtonElement>(null);
  const chapMenu = useRef<HTMLDivElement>(null);
  const [chapW, setChapW] = useState<number | undefined>(undefined);
  // Opened with the keyboard: the focus goes to the chapter playing, and the arrows move it.
  const chapByKey = useRef(false);
  // Subtitles: the popover sits in the row button's box; the sheet goes over the page.
  const [subsMode, setSubsMode] = useState<'popover' | 'sheet'>('popover');
  const subsModeRef = useRef<'popover' | 'sheet'>('popover');
  const ccBox = useRef<HTMLDivElement | null>(null);
  const [ccSlot, setCcSlotEl] = useState<HTMLDivElement | null>(null);
  const setCcSlot = useCallback((el: HTMLDivElement | null) => {
    ccBox.current = el;
    setCcSlotEl(el);
  }, []);
  const ccOpener = useRef<HTMLElement | null>(null);
  const [subsAsked, setSubsAsked] = useState(false);
  const [subsOn, setSubsOn] = useState(false);
  const [subsCmd, setSubsCmd] = useState<SubsCommand | null>(null);
  const [subsMax, setSubsMax] = useState<number | undefined>(undefined);
  const lastPointer = useRef('mouse');
  const [menuMax, setMenuMax] = useState<number | undefined>(undefined);
  const [hover, setHover] = useState<{ x: number; t: number; back?: boolean; pin?: Pin } | null>(null);
  const [dragging, setDragging] = useState(false);
  // The seek bar's drag is pulled up: its finer band (0: none).
  const [fine, setFine] = useState(0);
  // A press held on the picture plays at 2× (not saved: the chosen speed comes back on release).
  // `on`: it has begun. `rateNow`: the chosen speed, also while a hold has it at 2×.
  const [held, setHeld] = useState(false);
  const hold = useRef<Hold | null>(null);
  const rateNow = useRef(prefs.current.rate);
  // When a hold that sped the video up let go: the click it leaves is not a click.
  const holdEnd = useRef(-Infinity);
  const [keysOpen, setKeysOpen] = useState(false);
  // The right-click menu, and where it ended up once measured (inside the player). It is for the
  // video it was opened on, in the page player: another video or the mini player closes it.
  const [ctxOf, setCtx] = useState<Ctx | null>(null);
  const ctx = ctxOf && ctxOf.src === p.src && !p.mini ? ctxOf : null;
  const ctxBox = useRef<HTMLDivElement>(null);
  // When a press beside the menu closed it: the click that follows on the video does not pause.
  const ctxClosedAt = useRef(-Infinity);
  // Loop: this video starts again at its end, until turned off. It is this video's only: the next
  // one (another address) plays without it.
  const [loopSrc, setLoopSrc] = useState<string | null>(null);
  const looping = loopSrc != null && loopSrc === p.src;
  const [flash, setFlash] = useState<Flash>(null);
  const [resumed, setResumed] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState(false);
  const step = p.seekStep ?? 10;
  // The way back after a jump (lib/returnPoint.ts): the marked place, the one shown while a drag
  // is still on, and what the end screen offers when the viewer slipped to the end.
  const [trip] = useState(createReturnPoint);
  const [mark, setMark] = useState<number | null>(null);
  const [dragMark, setDragMark] = useState<number | null>(null);
  const [slip, setSlip] = useState<{ back: number | null } | null>(null);
  // After a jump the controls stay up longer, until this moment.
  const longer = useRef(0);

  const showFlash = (icon: ReactNode, text?: string, long = false) => setFlash({ icon, text, key: Date.now(), long });
  const persist = (patch: Partial<Prefs>) => {
    prefs.current = { ...prefs.current, ...patch };
    savePrefs(prefs.current);
  };

  // ------------------------------------------------------------ controls visibility

  const setMenu = useCallback((m: Menu) => {
    menuRef.current = m;
    setOpenMenu(m);
  }, []);
  const showSpeed = useCallback((open: boolean) => setMenu(open ? 'speed' : menuRef.current === 'speed' ? null : menuRef.current), [setMenu]);

  // A mouse resting on the controls keeps them: on the seek bar or the buttons' row (not the fade
  // above the bar), or in full screen on what the title strip shows. The strip's words let the
  // mouse through, so where the mouse last moved is measured against them.
  const mouseAt = useRef<{ x: number; y: number } | null>(null);
  const mouseRests = useCallback(() => {
    const root = box.current;
    if (!root || lastPointer.current !== 'mouse') return false;
    if (root.querySelector('.qp-controls.show :is(.qp-bar, .qp-row):hover')) return true;
    const at = mouseAt.current;
    if (!at || !root.classList.contains('full')) return false;
    return Array.from(root.querySelectorAll('.qp-top.show > :not(.qp-top-hit)')).some((el) => {
      const r = el.getBoundingClientRect();
      return at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
    });
  }, []);

  const poke = useCallback(() => {
    setControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    const hide = () => {
      if (!v.current || v.current.paused) return;
      if (mouseRests()) {
        hideTimer.current = window.setTimeout(hide, 2600);
        return;
      }
      if (menuRef.current) {
        // The keyboard moving along an open menu keeps it, and the controls, up.
        if (box.current?.querySelector('.qp-menu')?.contains(document.activeElement)) {
          hideTimer.current = window.setTimeout(hide, 2600);
          return;
        }
        // On a phone nothing moves the mouse to keep an open menu alive: it stays until closed.
        // A mouse resting on the menu keeps it too, and the subtitle sheet stays until closed.
        if (lastPointer.current !== 'mouse' || speedBox.current?.matches(':hover') || ccBox.current?.matches(':hover')) return;
        if (menuRef.current === 'subs' && subsModeRef.current === 'sheet') return;
        setMenu(null);
      }
      setControls(false);
    };
    hideTimer.current = window.setTimeout(hide, Math.max(2600, longer.current - Date.now()));
  }, [setMenu, mouseRests]);
  useEffect(() => () => void (hideTimer.current && clearTimeout(hideTimer.current)), []);

  // ------------------------------------------------------------ subtitles

  const subsTarget = useSubtitleTarget(p.video);
  const { rows: subRows, loading: subRowsLoading } = useSubtitleRows(subsTarget);
  // Read once per player: whether a remembered choice or a forced track may show by itself.
  const [subsAuto] = useState(subtitlesWanted);
  const ccShown = Boolean(subsTarget) && !subRowsLoading && subRows.length > 0;
  const subsMounted = ccShown && (subsAuto || subsAsked);

  const openSubs = useCallback(
    (mode: 'popover' | 'sheet', btn: HTMLElement) => {
      if (menuRef.current === 'subs') {
        setMenu(null);
        return;
      }
      ccOpener.current = btn;
      subsModeRef.current = mode;
      setSubsMode(mode);
      if (mode === 'popover') {
        // Room above the button inside the player; the rest scrolls inside the menu.
        const b = box.current?.getBoundingClientRect();
        const r = btn.getBoundingClientRect();
        setSubsMax(b ? Math.max(120, Math.floor(r.top - b.top - 16)) : undefined);
      }
      setSubsAsked(true);
      setMenu('subs');
      poke();
    },
    [setMenu, poke],
  );
  const closeSubs = useCallback(() => {
    if (menuRef.current === 'subs') setMenu(null);
  }, [setMenu]);
  // The next video starts with the menu closed (this player stays, its subtitles are new).
  const listing = p.video ? `${p.video.name}/${p.video.metadataId}` : '';
  useEffect(() => closeSubs, [listing, closeSubs]);
  const onSubsCommandDone = useCallback((n: number) => setSubsCmd((c) => (c && c.n === n ? null : c)), []);
  const onSubsFlash = useCallback((text: string) => setFlash({ icon: <Captions />, text, key: Date.now() }), []);
  const ccButton = (mode: 'popover' | 'sheet') => (
    <button
      className={clsx('qp-btn qp-cc-btn', subsOn && 'on')}
      onClick={(e) => openSubs(mode, e.currentTarget)}
      aria-label="Subtitles"
      aria-pressed={subsOn}
      aria-haspopup="menu"
      aria-expanded={openMenu === 'subs' && subsMode === mode}
      data-tip="Subtitles (c)"
      data-tip-pos={mode === 'sheet' ? 'bottom' : undefined}
    >
      <Captions />
    </button>
  );

  // ------------------------------------------------------------ actions

  const start = useCallback(() => {
    setStarted(true);
    setEnded(false);
    setCancelled(false);
  }, []);

  const toggle = useCallback(() => {
    const el = v.current;
    if (!p.ready) return;
    if (!el) return start();
    if (el.paused || el.ended) {
      // At the end, playing starts again from the beginning.
      showFlash(el.ended ? <RefreshCcw /> : <Play fill="currentColor" />);
      void el.play().catch(() => undefined);
    } else {
      el.pause();
      showFlash(<Pause fill="currentColor" />);
    }
    poke();
  }, [p.ready, poke, start]);

  // ------------------------------------------------------------ the way back after a jump

  // It started before the place saved last time could be read, and the viewer has not moved it since.
  const early = useRef(false);
  // Whether the video was playing before the jump, and whether leaving the end plays on.
  const wasPlaying = useRef(false);
  const playOn = useRef(false);
  /** The video has jumped. `small`: one of several small moves, which only count together. */
  const landed = useCallback(
    (small = false) => {
      const el = v.current;
      if (!el) return;
      early.current = false;
      trip.jump(el.currentTime, small);
      setMark(trip.place);
      if (!el.ended) {
        // Away from the end: its screen goes, and after a slip there the video plays on.
        setEnded(false);
        if (playOn.current) void el.play().catch(() => undefined);
        playOn.current = false;
      }
      if (trip.place == null) return;
      longer.current = Date.now() + 5000;
      setResumed(null);
      poke();
    },
    [trip, poke],
  );
  /** The viewer jumps to this moment. */
  const jump = useCallback(
    (to: number, small = false) => {
      const el = v.current;
      if (!el) return;
      trip.tick(el.currentTime, el.playbackRate);
      if (!el.ended) wasPlaying.current = !el.paused;
      el.currentTime = to;
      landed(small);
    },
    [trip, landed],
  );
  // Another video: nothing of the last one's.
  useEffect(
    () => () => {
      trip.reset();
      setMark(null);
      setSlip(null);
    },
    [p.src, trip],
  );
  const goBack = () => {
    const el = v.current;
    const to = el && trip.back();
    if (!el || to == null) return;
    el.currentTime = to;
    setTime(to);
    setMark(null);
    setEnded(false);
    if (playOn.current) void el.play().catch(() => undefined);
    playOn.current = false;
    longer.current = 0;
    // The button goes: the keyboard carries on from the controls.
    if (document.activeElement?.closest('.qp-way, .qp-upnext')) box.current?.querySelector<HTMLElement>('.qp-row .qp-btn')?.focus({ preventScroll: true });
    poke();
  };
  // The video ended. After a slip to the end it was not watched and nothing plays next by itself.
  const finish = () => {
    const slipped = trip.ended();
    playOn.current = slipped && wasPlaying.current;
    setMark(trip.place);
    setSlip(slipped ? { back: trip.way() } : null);
    setEnded(true);
    setPlaying(false);
    setControls(true);
    if (!slipped) p.onEnded?.();
  };

  const pendingSeek = useRef<number | null>(null);
  /** seekBy, for the handle (made before it). */
  const skipRef = useRef<(seconds: number) => void>(() => undefined);
  /** Where this video stopped with an error. */
  const failedAt = useRef<{ src: string | null; time: number } | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      get video() {
        return v.current;
      },
      seek(seconds: number) {
        const el = v.current;
        setResumed(null);
        if (el && el.readyState >= 1) {
          jump(Math.max(0, Math.min(seconds, Number.isFinite(el.duration) ? el.duration - 0.25 : seconds)));
          setTime(el.currentTime);
          void el.play().catch(() => undefined);
          poke();
        } else {
          pendingSeek.current = seconds;
          if (p.ready) start();
        }
      },
      retry: () => setError(false),
      skipBy: (seconds: number) => skipRef.current(seconds),
    }),
    [p.ready, poke, start, jump],
  );

  /** On from the place saved last time, and it says so. Not from the first or the last seconds. */
  const resumeAt = useCallback((el: HTMLVideoElement, at: number) => {
    if (!(at > 5 && el.duration && at < el.duration - 10)) return;
    el.currentTime = at;
    setResumed(at);
    window.setTimeout(() => setResumed(null), 6000);
  }, []);
  // The saved place came after the video had started.
  useEffect(() => {
    const el = v.current;
    if (p.startUnread || !early.current || !el) return;
    early.current = false;
    const at = p.startAt ?? 0;
    if (el.ended || at <= el.currentTime) return;
    resumeAt(el, at);
    trip.moved(el.currentTime);
  }, [p.startUnread, p.startAt, resumeAt, trip]);

  const seekBy = useCallback(
    (d: number, label?: string) => {
      const el = v.current;
      if (!el || !Number.isFinite(el.duration)) return;
      jump(Math.min(el.duration, Math.max(0, el.currentTime + d)), true);
      showFlash(d < 0 ? <RotateCcw /> : <RotateCw />, label ?? `${d > 0 ? '+' : ''}${d} s`);
      poke();
    },
    [poke, jump],
  );
  skipRef.current = seekBy;

  const heard = useRef<HeardVolume | null>(null);
  /** `say`: show the new volume over the picture (the keys; the slider shows it itself). */
  const setVol = useCallback(
    (x: number, say = false) => {
      const el = v.current;
      heard.current = heardNext(heard.current ?? heardStart(prefs.current.heard), prefs.current.volume, performance.now());
      const vol = Math.min(1, Math.max(0, Math.round(x * 100) / 100));
      setVolume(vol);
      setMuted(vol === 0);
      if (el) {
        el.volume = vol;
        el.muted = vol === 0;
      }
      persist({ volume: vol, muted: vol === 0, heard: heard.current.heard });
      if (say) showFlash(vol === 0 ? <VolumeX /> : vol < 0.5 ? <Volume1 /> : <Volume2 />, `${Math.round(vol * 100)}%`);
      poke();
    },
    [poke],
  );

  // The mouse wheel over the speaker or the slider turns the volume, 5 % a notch, and the page does
  // not scroll there. Ctrl+wheel stays the page's zoom; sideways moves are not the volume's. A
  // native listener: React's wheel events cannot keep the page from scrolling.
  const wheelRun = useRef<WheelRun>(WHEEL_IDLE);
  const volWheel = useRef<(e: WheelEvent) => void>(() => undefined);
  volWheel.current = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    const { step, run } = wheelStep(wheelRun.current, e.deltaY, e.deltaMode, e.timeStamp);
    wheelRun.current = run;
    if (!step) return;
    const el = v.current;
    // Muted, turning up brings the sound back (as ↑ does); turning down leaves it muted.
    if (step < 0 && (el ? el.muted : muted)) {
      showFlash(<VolumeX />);
      poke();
      return;
    }
    setVol((el?.volume ?? volume) + step * WHEEL_VOLUME, true);
  };
  const onVolWheel = useCallback((e: WheelEvent) => volWheel.current(e), []);
  const volBox = useRef<HTMLDivElement | null>(null);
  const setVolBox = useCallback(
    (el: HTMLDivElement | null) => {
      volBox.current?.removeEventListener('wheel', onVolWheel);
      volBox.current = el;
      el?.addEventListener('wheel', onVolWheel, { passive: false });
    },
    [onVolWheel],
  );

  const toggleRemaining = () => {
    const on = !remaining;
    setRemaining(on);
    persist({ remaining: on });
    poke();
  };

  const toggleMute = useCallback(() => {
    const el = v.current;
    // Turned down to 0: the last volume there was to hear comes back.
    if (prefs.current.volume === 0) return setVol(prefs.current.heard, true);
    const m = !muted;
    setMuted(m);
    if (el) el.muted = m;
    persist({ muted: m });
    showFlash(m ? <VolumeX /> : <Volume2 />);
    poke();
  }, [muted, poke, setVol]);

  /** A new speed, saved for the next videos. A press held on the picture keeps 2× until it lets go. */
  const applyRate = useCallback((x: number) => {
    const r = cleanRate(x);
    if (r == null) return null;
    rateNow.current = r;
    setRate(r);
    if (v.current && !hold.current?.on) v.current.playbackRate = r;
    persist({ rate: r });
    return r;
  }, []);
  /** The Custom row's − and + on a touch screen: one 0.05 step. */
  const nudgeRate = (dir: -1 | 1) => {
    applyRate(rateNow.current + dir * 0.05);
    poke();
  };
  const setSpeed = useCallback(
    (x: number) => {
      const r = applyRate(x);
      if (r == null) return;
      showSpeed(false);
      showFlash(<Gauge />, rateText(r));
      // The menu held the controls up; hide them again in a moment.
      poke();
    },
    [applyRate, showSpeed, poke],
  );

  /** The chapter's name pressed: the list of chapters, above it inside the player. */
  const openChapters = (byKey: boolean) => {
    if (menuRef.current === 'chapters') {
      setMenu(null);
      poke();
      return;
    }
    // The list sits in the name's box, or (a narrow player's line above the seek bar) in the row's.
    const wrap = chapBox.current;
    const at = wrap && (wrap.getClientRects().length ? wrap : wrap.parentElement);
    const b = box.current?.getBoundingClientRect();
    const r = at?.getBoundingClientRect();
    setMenuMax(b && r ? Math.max(96, Math.floor(r.bottom - 54 - b.top)) : undefined);
    setChapW(b && r ? Math.max(160, Math.min(360, Math.floor(b.right - r.left - 8))) : undefined);
    chapByKey.current = byKey;
    setMenu('chapters');
    poke();
  };
  const pickChapter = (c: Chapter) => {
    const el = v.current;
    setMenu(null);
    if (el && el.readyState >= 1) {
      jump(c.start);
      setTime(el.currentTime);
    }
    poke();
  };
  /** ↑ ↓ Home End move along the list (not the player's keys while it is open). */
  const onChapKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? (i < 0 ? items.length - 1 : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
    poke();
  };

  // Where the page was scrolled when this player went full screen.
  const fullScroll = useRef<{ el: HTMLElement; top: number; path: string } | null>(null);
  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    const el = box.current;
    const host = el?.closest<HTMLElement>(FULL_HOST) ?? el;
    if (!host) return;
    const scroller = host.closest<HTMLElement>('.page-scroll') ?? (document.scrollingElement as HTMLElement | null);
    fullScroll.current = scroller ? { el: scroller, top: scroller.scrollTop, path: location.pathname } : null;
    void host.requestFullscreen().catch(() => {
      fullScroll.current = null;
    });
  }, []);

  // In full screen the page's content leaves its scroller, which then sits at the top. On the way
  // out the viewer gets back to where they were (in the comments, say). Only this player's own
  // full screen: the next video's page starts at the top.
  useEffect(
    () =>
      onFullChange(() => {
        const s = fullScroll.current;
        if (!s || document.fullscreenElement) return;
        fullScroll.current = null;
        if (s.path !== location.pathname) return; // another page shows: the video went to the mini player
        const back = () => {
          if (s.el.isConnected && s.el.scrollTop !== s.top) s.el.scrollTo({ top: s.top, behavior: 'instant' });
        };
        back();
        requestAnimationFrame(back);
      }),
    [],
  );

  // An open menu closes on a press anywhere else. A press on the video is left to the video's
  // tap, which closes the menu without pausing. The subtitle sheet has its own backdrop.
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      const box = openMenu === 'speed' ? speedBox.current : openMenu === 'chapters' ? chapBox.current : ccBox.current;
      if (t && (box?.contains(t) || t === v.current)) return;
      if (t instanceof Element && t.closest('.qp-subs-sheet, .qp-subs-backdrop')) return;
      setMenu(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [openMenu, setMenu]);
  // The phone's Back and the mouse's Back close the speed menu and the list of chapters, as they
  // close the app's other menus, before they leave full screen or the page (the subtitle menu is
  // a layer of its own). Escape is the player's key for them.
  useLayer(openMenu === 'speed' || openMenu === 'chapters', () => {
    setMenu(null);
    poke();
  });
  // Full screen left without the player (GO's own Back in its full screen, a browser's Escape),
  // which never reaches them: they close with it, as the subtitle and right-click menus do,
  // instead of staying open over the page's player.
  useEffect(
    () =>
      onFullChange(() => {
        if (!document.fullscreenElement && (menuRef.current === 'speed' || menuRef.current === 'chapters')) setMenu(null);
      }),
    [setMenu],
  );
  // The mini player has no menus: one left open on the page would lie over the next one.
  useEffect(() => {
    if (p.mini) setMenu(null);
  }, [p.mini, setMenu]);
  // Focus goes back to the subtitles button when its menu closes.
  const subsWasOpen = useRef(false);
  useEffect(() => {
    const open = openMenu === 'subs';
    if (subsWasOpen.current && !open) {
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) ccOpener.current?.focus({ preventScroll: true });
    }
    subsWasOpen.current = open;
  }, [openMenu]);
  // And to the chapter's name when the list of chapters closes with the focus in it.
  const chapWasOpen = useRef(false);
  useEffect(() => {
    const open = openMenu === 'chapters';
    if (chapWasOpen.current && !open) {
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) chapBtn.current?.focus({ preventScroll: true });
    }
    chapWasOpen.current = open;
  }, [openMenu]);
  // Another video, or one without chapters: the list goes.
  const chapterCount = p.chapters?.length ?? 0;
  useEffect(() => {
    if (menuRef.current === 'chapters') setMenu(null);
  }, [p.src, chapterCount, setMenu]);
  // Open, it shows the chapter playing, in the middle of the list when the list scrolls.
  useLayoutEffect(() => {
    const m = chapMenu.current;
    const on = m?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!chapOpen || !m || !on) return;
    m.scrollTop = on.offsetTop - (m.clientHeight - on.offsetHeight) / 2;
    if (chapByKey.current) on.focus({ preventScroll: true });
  }, [chapOpen]);

  // This player is going away. On the next video its player mounts in the same commit and full
  // screen carries on. When the route left the watch pages (back, Home, a link from Hub), leave
  // full screen at once instead of showing that page in it: the address has already changed when
  // this runs, during the route's commit. A watch route that ends up with no player (a playlist
  // that failed to load) is caught once the commit is done.
  useLayoutEffect(
    () => () => {
      const fs = document.fullscreenElement;
      if (!fs || !fs.matches(FULL_HOST)) return;
      if (!onWatchRoute()) {
        void document.exitFullscreen().catch(() => undefined);
        return;
      }
      window.setTimeout(() => {
        const now = document.fullscreenElement;
        if (now && now.matches(FULL_HOST) && !now.querySelector('.watch-player, .scr-title-stage')) void document.exitFullscreen().catch(() => undefined);
      }, 0);
    },
    [],
  );

  const togglePip = useCallback(async () => {
    const el = v.current;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await el.requestPictureInPicture();
    } catch {
      /* not allowed right now */
    }
  }, []);

  const togglePipVoid = useCallback(() => void togglePip(), [togglePip]);

  // ------------------------------------------------------------ the right-click menu and Loop

  /** Loop on or off; turned on at the end, the video plays again from the start. */
  const toggleLoop = () => {
    const el = v.current;
    const on = !looping;
    setLoopSrc(on ? p.src : null);
    if (on && el?.ended) {
      el.currentTime = 0;
      void el.play().catch(() => undefined);
    }
    showFlash(<Repeat />, on ? 'Loop on' : 'Loop off');
    poke();
  };

  /** Closes the menu; `back`: the keyboard goes on from the player (Escape, a choice made). */
  const closeCtx = useCallback((back = false) => {
    setCtx(null);
    if (back && box.current?.contains(document.activeElement)) box.current.focus({ preventScroll: true });
  }, []);
  // Escape and the phone's Back close it, like the app's other menus.
  useLayer(ctx != null, () => closeCtx(true));
  // Gone to the mini player or on to another video: closed for good, so it does not come back with the page.
  useEffect(() => {
    if (ctxOf && (p.mini || ctxOf.src !== p.src)) setCtx(null);
  }, [p.mini, p.src, ctxOf]);

  /**
   * The page player's own menu: a mouse's right-click, the keyboard's menu key or Shift+F10 with
   * the player focused. A finger's long press stays 2× (and the mini player keeps its video menu,
   * lib/longPress.ts). A second right-click, or one with Shift, is the browser's own menu.
   */
  const onContextMenu = (e: React.MouseEvent) => {
    // Android's long press menu does not come over a press held at 2×.
    if (hold.current?.touch) return e.preventDefault();
    if (p.mini) return;
    const kind = (e.nativeEvent as PointerEvent).pointerType;
    if (!keyed && (kind === 'touch' || kind === 'pen' || lastPointer.current !== 'mouse')) return;
    // On the menu itself: nothing (not the browser's menu over it either).
    if (ctxBox.current?.contains(e.target as Node)) return e.preventDefault();
    if (!keyed && (ctx || e.shiftKey)) return closeCtx();
    const b = box.current?.getBoundingClientRect();
    if (!b) return;
    e.preventDefault();
    setMenu(null);
    const el = v.current;
    setCtx({ x: e.clientX - b.left, y: e.clientY - b.top, keyboard: keyed, at: el && el.readyState >= 1 ? el.currentTime : 0, src: p.src });
    poke();
  };
  // A press beside the menu on the picture closes it without pausing or playing.
  const onPicture = useCallback((t: Node) => t === v.current || Boolean(centre.current?.contains(t)), []);
  const closedOnPicture = useCallback(() => void (ctxClosedAt.current = performance.now()), []);
  const openKeys = useCallback(() => setKeysOpen(true), []);

  // ------------------------------------------------------------ frames

  // The video's frame rate, for , and . (one frame back or forward). Nothing says it, so it is
  // measured once per video from the first frames it shows after it starts playing; till then a
  // frame is 1/30 s. A measure that a pause stopped short starts again when the video plays on.
  const fps = useRef<{ src: string | null; fps: number | null; run: object | null; at: number }>({ src: null, fps: null, run: null, at: 0 });
  const measureFps = (el: HTMLVideoElement) => {
    const now = fps.current;
    if (!('requestVideoFrameCallback' in el) || (now.src === p.src && (now.fps != null || (now.run && performance.now() - now.at < 2000)))) return;
    const src = p.src;
    const run = {};
    const times: number[] = [];
    fps.current = { src, fps: null, run, at: performance.now() };
    const onFrame = (_at: number, frame: VideoFrameCallbackMetadata) => {
      if (fps.current.run !== run) return;
      times.push(frame.mediaTime);
      if (times.length < 12 && el.isConnected) el.requestVideoFrameCallback(onFrame);
      else fps.current = { src, fps: frameRate(times), run: null, at: 0 };
    };
    el.requestVideoFrameCallback(onFrame);
  };
  const fpsNow = () => (fps.current.src === p.src ? fps.current.fps : null);

  // ------------------------------------------------------------ keyboard

  /** At least half of the player shows (or it is full screen): Home and End are its keys, not the page's. */
  const inView = () => {
    if (full) return true;
    const r = box.current?.getBoundingClientRect();
    if (!r || !r.height) return false;
    return Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= r.height / 2;
  };
  /** `t` sits in a box of its own that scrolls (the transcript's lines), outside the player: Home and End are that box's. */
  const inOwnScroller = (t: HTMLElement | null) => {
    for (let n = t; n && n !== document.body; n = n.parentElement) {
      if (n === box.current || n.classList.contains('page-scroll')) return false;
      if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return true;
    }
    return false;
  };

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    // Autofill sends keydown events without a key.
    if (typeof e.key !== 'string') return;
    const t = e.target as HTMLElement | null;
    const k = e.key.toLowerCase();
    // Ctrl+Z (Cmd+Z) undoes a jump while its marker is there.
    const undo = mark != null && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'z';
    // Ctrl+← / → go by chapters. Not Cmd: Cmd+← is Back in some browsers on a Mac.
    const byChapter = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (k === 'arrowleft' || k === 'arrowright');
    if (e.defaultPrevented || ((e.ctrlKey || e.metaKey || e.altKey) && !undo && !byChapter)) return;
    // Typing: the keys are the field's. A slider (speed, volume) keeps its arrows, Home and End.
    if (t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t instanceof HTMLInputElement && t.type !== 'range'))) return;
    if (t instanceof HTMLInputElement && /^(arrow|home$|end$|page)/.test(k)) return;
    // Not under a dialog (a window, a sheet, the Revs) or the player's own menu: their keys are their own.
    if (p.mini || ctx || document.querySelector('.modal-backdrop, [aria-modal="true"]')) return;
    // The subtitle menu has its own keys.
    if (t?.closest?.('.qp-subs-menu, .qp-subs-sheet')) return;
    // Space presses a button reached with the keyboard; after a click it plays or pauses.
    if (k === ' ' && focusByKey && t?.closest?.(PRESSABLE)) return;
    const el = v.current;
    const known = Boolean(el && Number.isFinite(el.duration) && el.readyState >= 1);
    const handled = (() => {
      switch (k) {
        case 'escape':
          if (!menuRef.current) return false;
          setMenu(null);
          poke();
          return true;
        case 'c':
          if (!subsTarget) return false;
          if (e.shiftKey) {
            // The menu of whichever subtitles button shows (the CSS decides which).
            const btn = Array.from(box.current?.querySelectorAll<HTMLElement>('.qp-cc-btn') ?? []).find((b) => b.getClientRects().length > 0);
            if (!btn) return false;
            openSubs(btn.closest('.qp-cc-top') ? 'sheet' : 'popover', btn);
            return true;
          }
          if (!subRows.length) {
            showFlash(<Captions />, subRowsLoading ? 'Looking for subtitles…' : 'No subtitles for this video');
            return true;
          }
          setSubsAsked(true);
          setSubsCmd({ n: Date.now(), kind: 'toggle' });
          poke();
          return true;
        case '+':
        case '=':
        case '-':
          if (!subsOn) return false;
          setSubsCmd({ n: Date.now(), kind: k === '-' ? 'smaller' : 'bigger' });
          return true;
        case ' ':
        case 'k':
          toggle();
          return true;
        case 'j':
          seekBy(-step);
          return true;
        case 'l':
          seekBy(step);
          return true;
        case 'arrowleft':
        case 'arrowright': {
          const dir = k === 'arrowleft' ? -1 : 1;
          if (!byChapter) {
            seekBy(dir * 5);
            return true;
          }
          const list = p.chapters ?? [];
          const i = el && known ? chapterJump(list, el.currentTime, dir) : null;
          if (i == null || !el) return false;
          jump(list[i].start);
          setTime(el.currentTime);
          showFlash(dir < 0 ? <SkipBack fill="currentColor" /> : <SkipForward fill="currentColor" />, list[i].title, true);
          poke();
          return true;
        }
        case 'arrowup':
        case 'arrowdown':
          // Only once the player was clicked (or full screen): elsewhere the arrows scroll the page.
          if (!full && !box.current?.contains(document.activeElement)) return false;
          setVol((el?.volume ?? volume) + (k === 'arrowup' ? 0.05 : -0.05), true);
          return true;
        case 'home':
        case 'end':
          if (!el || !known || !inView() || inOwnScroller(t)) return false;
          // The end is a slip there (lib/returnPoint.ts): not watched, and nothing plays next by itself.
          jump(k === 'home' ? 0 : el.duration);
          setTime(el.currentTime);
          poke();
          return true;
        case ',':
        case '.': {
          if (!el || !known) return false;
          const dir = k === ',' ? -1 : 1;
          if (!el.paused) el.pause();
          // It stays paused, also when it leaves the end screen of a slip there (which would play on).
          playOn.current = false;
          wasPlaying.current = false;
          const to = frameStep(el.currentTime, dir, fpsNow(), el.duration);
          jump(to, true);
          setTime(to);
          showFlash(dir < 0 ? <StepBack /> : <StepForward />, fineClock(to));
          poke();
          return true;
        }
        case 'm':
          toggleMute();
          return true;
        case 'f':
          toggleFull();
          return true;
        case 't':
          p.onTheater();
          return true;
        case 'i':
          // The mini player (i there opens the video again: MiniPlayer.tsx).
          if (e.repeat) return true;
          keepInBar(leaveWatch);
          return true;
        case 'n':
        case 'p': {
          if (!e.shiftKey) return false;
          const go = k === 'n' ? p.upNext : p.previous;
          if (!go) return false;
          playStep(go);
          return true;
        }
        case '?':
          setKeysOpen(true);
          return true;
        case 'z':
          if (!undo) return false;
          goBack();
          showFlash(<Undo2 />, clock(el?.currentTime ?? 0));
          return true;
        case '>':
        case '<':
          setSpeed(stepRate(rateNow.current, k === '>' ? 1 : -1));
          return true;
        default:
          if (/^[0-9]$/.test(k) && el && known) {
            jump(percentJump(Number(k), el.duration));
            poke();
            return true;
          }
          return false;
      }
    })();
    if (handled) e.preventDefault();
  };
  useEffect(() => {
    watchFocus();
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ------------------------------------------------------------ autoplay and up next

  useEffect(() => {
    if (p.ready && p.autoPlay && !started) start();
  }, [p.ready, p.autoPlay, started, start]);

  // The page hands a new up-next object whenever its lists refresh (Revs opening fetch more):
  // that neither restarts the count nor brings back a cancelled one. play() is the latest.
  const hasNext = Boolean(p.upNext);
  // The end card's poster: usually cached already, by the Up next list on the page.
  const nextName = p.upNext?.name ?? '';
  const nextId = p.upNext?.metadataId ?? '';
  const nextPoster = usePoster(nextName, nextId, Boolean(ended && nextName && nextId));
  const nextThumb = Boolean(nextName && nextId) && !(nextPoster.isFetched && !nextPoster.data);
  useEffect(() => {
    if (!ended || slip || !hasNext || !p.autoplayNext || cancelled) return setCountdown(null);
    setCountdown(8);
  }, [ended, slip, hasNext, p.autoplayNext, cancelled]);
  // Revs opened over the page hold the count: the next video would change the page under the
  // viewer and close it. The count starts again from the top once the viewer closes.
  const revOpen = useRevViewer((s) => s.open);
  const counting = countdown != null;
  const wrote = useRef(false);
  useEffect(() => {
    if (!counting || revOpen) return;
    const t = window.setInterval(() => {
      // A comment being written holds the count too: the next page would put the next video's
      // comments in its place. Once it is posted or left, the next video waits for Play now: the
      // writer may want to see the comment, or the replies.
      if (writingOnPage()) {
        wrote.current = true;
        setCountdown((c) => (c == null ? null : 8));
      } else if (wrote.current) {
        wrote.current = false;
        setCancelled(true);
        setCountdown(null);
      }
      // The same for an open window or menu (subtitles, saving, a Super Like): the next page would close it.
      // And while a save asked on this page waits for the host: its question may be open over the page.
      else setCountdown((c) => (c == null ? null : layerOpen() || useUi.getState().studio || hostSaving() ? 8 : c - 1));
    }, 1000);
    return () => {
      clearInterval(t);
      wrote.current = false;
    };
  }, [counting, revOpen]);
  useEffect(
    () =>
      useRevViewer.subscribe((s, before) => {
        if (s.open && !before.open) setCountdown((c) => (c == null ? null : 8));
      }),
    [],
  );
  useEffect(() => {
    if (countdown === 0) playStep(p.upNext);
  }, [countdown, p.upNext]);

  // ------------------------------------------------------------ seek bar

  const fracAt = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0;
  };
  /** Where the preview sits for this point of the bar: whole, at the edges too. */
  const previewX = (x: number) => Math.min(Math.max(x, 70), (bar.current?.clientWidth ?? 0) - 70);
  /** The preview's place for a finger seeking finer at `clientX` (Pin), in the bar's own terms. */
  const pinFor = (clientX: number): Pin | undefined => {
    const b = bar.current?.getBoundingClientRect();
    const pl = box.current?.getBoundingClientRect();
    if (!b || !pl) return undefined;
    // Below the title strip when it shows (full screen, a phone held sideways).
    const strip = box.current?.querySelector<HTMLElement>('.qp-top')?.offsetHeight ?? 0;
    const left = clientX - b.left > b.width / 2 ? 78 : Math.max(78, b.width - 78);
    return { top: Math.round(pl.top - b.top + strip + 8), left, short: pl.height < 260 };
  };
  const seekTo = (frac: number) => {
    const el = v.current;
    if (el && Number.isFinite(el.duration)) {
      el.currentTime = frac * el.duration;
      setTime(el.currentTime);
    }
  };
  // A finger scrubs the time and the preview, and the video seeks once on release (one seek
  // instead of one per move on a slow phone). The mouse keeps seeking as it moves.
  const drag = useRef<Drag>(NO_DRAG);
  const pxFrom = (frac: number, place: number) => Math.abs(frac - place / dur) * (bar.current?.clientWidth ?? 0);
  const grab = (e: React.PointerEvent) => {
    const el = v.current;
    const mouse = e.pointerType === 'mouse';
    drag.current = { ...NO_DRAG, on: true, x: e.clientX, y: e.clientY, scrub: mouse };
    if (!el) return;
    trip.tick(el.currentTime, el.playbackRate);
    if (!el.ended) wasPlaying.current = !el.paused;
    trip.hold(mouse);
    // The video itself has left the marked place: a press on the mark catches at once.
    drag.current.away = [trip.place != null && pxFrom(el.currentTime / dur, trip.place) >= LEAVE[mouse ? 'mouse' : 'finger'], false];
  };
  // Where the drag points (0…1). It catches on the old place when it comes back near it.
  const scrubAt = (e: React.PointerEvent): number => {
    const f = fracAt(e.clientX);
    const el = v.current;
    const g = drag.current;
    g.back = null;
    if (!el || !dur) return f;
    const kind = e.pointerType === 'mouse' ? 'mouse' : 'finger';
    if (kind === 'finger') trip.tick(el.currentTime, el.playbackRate);
    const from = trip.origin();
    const away = [trip.place, from].map((place, i) => {
      if (place == null) return false;
      const gap = pxFrom(f, place);
      const left = g.away[i] || gap >= LEAVE[kind];
      if (left && gap <= CATCH[kind]) g.back = place;
      return left;
    });
    g.away = [away[0], away[1]];
    // The mark shows while still dragging, so the viewer sees where they came from.
    if (from != null && Math.abs(f * dur - from) >= FAR) setDragMark(from);
    return g.back != null ? g.back / dur : f;
  };
  const endDrag = (e: React.PointerEvent, commit: boolean) => {
    if (!drag.current.on) return;
    const { frac: f, back, end } = drag.current;
    drag.current = NO_DRAG;
    const el = v.current;
    if (e.pointerType === 'mouse') landed();
    // Let go on the place it came from, where the video still is: nothing to do.
    else if (commit && f != null && el && Number.isFinite(el.duration) && (back == null || back === trip.place)) {
      jump(f * el.duration);
      setTime(el.currentTime);
    } else {
      trip.release();
      if (el) setTime(el.currentTime);
    }
    if (end && el) {
      if (el.ended) finish();
      else if (wasPlaying.current) void el.play().catch(() => undefined);
    }
    setDragMark(null);
    setDragging(false);
    setFine(0);
    if (e.pointerType !== 'mouse') setHover(null);
    // Restart the hide timer: a long scrub must not hide the controls the moment it ends.
    poke();
  };

  // ------------------------------------------------------------ touch: a tap shows or hides the controls, one in the middle pauses or plays, double-tap seeks

  // The player is used with a finger or a pen: the button in the middle shows (player-taps.css).
  const [byTouch, setByTouch] = useState(() => matchMedia('(hover: none), (pointer: coarse)').matches);
  const centre = useRef<HTMLButtonElement>(null);
  // `first`: a tap that may become a double tap. `settle` is what it does once no second one came,
  // `undo` takes back what it did already. `place`: its side of the video, 0 for the middle. The
  // times are the events' own: a busy phone handles them late.
  type FirstTap = { at: number; x: number; y: number; mid: boolean; place: -1 | 0 | 1; settle?: () => void; undo?: () => void };
  // `shown`: whether the controls showed when it was pressed. `pressed`: the last press on the
  // player. `shownAt`: when a tap beside the middle last brought the controls up.
  const tap = useRef<{ touchAt: number; shown: boolean; pressed: number; shownAt: number; first?: FirstTap; timer?: number; streak?: { side: -1 | 1; until: number; total: number } }>({ touchAt: 0, shown: true, pressed: 0, shownAt: 0 });
  // A tap hid the controls while the video is paused (playing, the hide timer's state does it).
  const [tapHidden, setTapHidden] = useState(false);
  // A tap in the middle is about to pause: the button shows it at once.
  const [pausing, setPausing] = useState(false);
  // The address that could play already. Before that the video is about to start by itself: the
  // middle shows the spinner, not a button that says Play.
  const [able, setAble] = useState<string | null>(null);
  const starting = byTouch && !playing && able !== p.src;
  const settleTap = () => {
    const f = tap.current.first;
    window.clearTimeout(tap.current.timer);
    const run = f?.settle;
    if (f) f.settle = undefined;
    run?.();
  };
  const onPress = (e: React.PointerEvent) => {
    startHold(e);
    // A press on the player gives it the keyboard (↑ / ↓ are its volume then), unless a control takes it.
    const b = box.current;
    if (b && e.target instanceof Element && b.contains(e.target) && document.activeElement !== b && !e.target.closest('button, a[href], input, select, textarea, [tabindex]:not(.qplayer)')) b.focus({ preventScroll: true });
    lastPointer.current = e.pointerType;
    setByTouch(e.pointerType !== 'mouse');
    const t = tap.current;
    t.pressed = e.timeStamp;
    t.shown = showControls;
    const first = t.first;
    if (!first?.settle) return;
    const on = e.target as Node;
    const again = on === v.current || Boolean(centre.current?.contains(on));
    if (again && e.timeStamp - first.at < 280) {
      // A second press is a double tap in the making: the first tap waits for it, longer than a
      // press can last and still be a tap.
      window.clearTimeout(t.timer);
      t.timer = window.setTimeout(settleTap, 600);
    } else if (again || first.mid) {
      // Too late for one (the page was busy), or a press on a control: the first tap counts now.
      settleTap();
      if (!first.mid) t.shown = !t.shown;
    } else {
      window.clearTimeout(t.timer);
      t.first = undefined;
    }
  };
  // The title strip came up under a finger that was tapping the video: not a tap on the strip.
  const tooSoon = () => tap.current.pressed - tap.current.shownAt < 200;
  // The middle: a round area around the button there, larger than it (--reach, player-taps.css).
  const inMiddle = (e: React.MouseEvent) => {
    const c = centre.current;
    const r = c?.getBoundingClientRect();
    if (!c || !r?.width) return false;
    return Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) <= parseFloat(getComputedStyle(c).getPropertyValue('--reach')) / 2;
  };
  const onTap = (e: React.MouseEvent) => {
    const el = v.current;
    const t = tap.current;
    const now = Date.now();
    t.touchAt = now;
    // A long press is no tap (some browsers send a click after one), nor is the end of a hold at 2×.
    if (!el || (e.detail && e.timeStamp - t.pressed > 500) || holdJustEnded()) return;
    const r = el.getBoundingClientRect();
    const fx = (e.clientX - r.left) / (r.width || 1);
    const side: -1 | 0 | 1 = fx < 0.4 ? -1 : fx > 0.6 ? 1 : 0;
    // More taps on the same side right after a double-tap seek keep skipping (tap-tap-tap).
    const s = t.streak;
    if (s && side === s.side && now < s.until) {
      s.until = now + 700;
      s.total += step;
      seekBy(side * step, `${side > 0 ? '+' : '-'}${s.total} s`);
      return;
    }
    t.streak = undefined;
    const mid = inMiddle(e);
    const place = mid ? 0 : side;
    const first = t.first;
    const gap = first ? t.pressed - first.at : -1;
    if (first && (first.settle || (gap >= 0 && gap < 250))) {
      // The second of two taps, in the same place or close by: a double tap. Full screen leaves the
      // video playing or paused as it was.
      if (first.place === place || Math.hypot(e.clientX - first.x, e.clientY - first.y) < 48) {
        window.clearTimeout(t.timer);
        t.first = undefined;
        first.undo?.();
        if (first.place) {
          seekBy(first.place * step);
          t.streak = { side: first.place, until: now + 700, total: step };
        } else toggleFull();
        return;
      }
      if (first.mid) settleTap();
    }
    window.clearTimeout(t.timer);
    t.first = { at: e.timeStamp, x: e.clientX, y: e.clientY, mid, place };
    if (mid) {
      // One tap in the middle: the controls and the button are up at once. Pausing waits for the
      // double tap that may follow, playing does not.
      setTapHidden(false);
      setFlash(null);
      poke();
      if (el.paused) {
        void el.play().catch(() => undefined);
        t.first.undo = () => el.pause();
        return;
      }
      setPausing(true);
      t.first.settle = () => {
        setPausing(false);
        el.pause();
      };
      t.first.undo = () => {
        setPausing(false);
        if (el.paused) void el.play().catch(() => undefined);
      };
      t.timer = window.setTimeout(settleTap, 250);
      return;
    }
    // One tap anywhere else: hide the controls if they showed, show them if not.
    const shown = t.shown;
    t.first.settle = () => {
      setTapHidden(shown);
      if (shown) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        setControls(false);
      } else {
        t.shownAt = performance.now();
        poke();
      }
    };
    t.timer = window.setTimeout(settleTap, 280);
  };
  // A mouse click plays or pauses only once a double click can no longer follow: the double click
  // toggles full screen alone, without a pause and play flash in between.
  const clickTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clickTimer.current), []);
  const onVideoClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    // The end of a press held at 2× is no click, nor is the press that closed the right-click menu.
    if (holdJustEnded() || performance.now() - ctxClosedAt.current < 600) return;
    // A tap beside an open menu closes it rather than pausing.
    const mouse = ((e.nativeEvent as PointerEvent).pointerType || lastPointer.current) === 'mouse';
    if (menuRef.current) {
      setMenu(null);
      poke();
      // The second click of a double click does not pause either.
      if (mouse) clickTimer.current = window.setTimeout(() => (clickTimer.current = undefined), 500);
      return;
    }
    // Fingers and pens tap; a mouse clicks. (Where a click carries no pointer type, the press tells.)
    if (mouse) {
      if (clickTimer.current !== undefined) {
        // The second click of a double click: onDoubleClick takes it.
        window.clearTimeout(clickTimer.current);
        clickTimer.current = undefined;
        return;
      }
      clickTimer.current = window.setTimeout(() => {
        clickTimer.current = undefined;
        toggle();
      }, 230);
      return;
    }
    onTap(e);
  };

  // ------------------------------------------------------------ press and hold: 2× until let go

  const holdJustEnded = () => performance.now() - holdEnd.current < 400;
  /**
   * A press on the picture (or the middle button) of the page's player while it plays: held for
   * HOLD_MS without moving, the video plays at 2× until the press ends. Never in the mini player
   * (its long press is the video's actions), on the controls, while a first tap waits for a second
   * one, or with a menu open. The drag down to the mini player and the side panel's swipe stand
   * down while it holds (lib/longPress.ts).
   */
  const startHold = (e: React.PointerEvent) => {
    const el = v.current;
    const on = e.target as Node;
    if (p.mini || hold.current || !e.isPrimary || e.button !== 0 || !el || el.paused || el.ended || rateNow.current >= 2) return;
    if ((on !== el && !centre.current?.contains(on)) || menuRef.current || ctx || tap.current.first?.settle || clickTimer.current !== undefined) return;
    const h: Hold = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, touch: e.pointerType !== 'mouse', timer: 0, end: () => undefined };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === h.id && !h.on && Math.hypot(ev.clientX - h.x, ev.clientY - h.y) > HOLD_SLOP) end();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === h.id) end();
    };
    const hidden = () => document.hidden && end();
    function end() {
      if (hold.current !== h) return;
      hold.current = null;
      window.clearTimeout(h.timer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', end);
      document.removeEventListener('visibilitychange', hidden);
      if (!h.on) return;
      holdEnd.current = performance.now();
      if (v.current) v.current.playbackRate = rateNow.current;
      setHeld(false);
      // After the other listeners of this event have seen it (they stand down for this press).
      window.setTimeout(() => holdOnPlayer(false), 0);
    }
    h.end = end;
    h.timer = window.setTimeout(() => {
      const now = v.current;
      if (hold.current !== h || !now || now.paused || now.ended) return end();
      h.on = true;
      now.playbackRate = 2;
      holdOnPlayer(true);
      setHeld(true);
      if (h.touch) {
        try {
          navigator.vibrate?.(10);
        } catch {
          // Not allowed here.
        }
      }
    }, HOLD_MS);
    hold.current = h;
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', end);
    document.addEventListener('visibilitychange', hidden);
  };
  // Gone to the mini player, or gone: the speed comes back.
  useEffect(() => {
    if (p.mini) hold.current?.end();
  }, [p.mini]);
  useEffect(() => () => hold.current?.end(), []);

  // ------------------------------------------------------------ full screen on a phone: swipe down, pinch

  // A drag down on the picture leaves full screen (lib/minimize.ts).
  useEffect(() => {
    if (!full || p.mini || !boxEl) return;
    return attachFullSwipe(boxEl);
  }, [full, p.mini, boxEl]);
  // Two fingers spread on the picture: it fills the screen (no black bars beside a 16:9 video on a
  // long phone; a little is cut at the top and bottom). Pinched: the whole picture again. Kept for
  // later videos. Only while two fingers are down, and only in full screen.
  const [fill, setFill] = useState(prefs.current.fill);
  const fillRef = useRef(fill);
  fillRef.current = fill;
  useEffect(() => {
    if (!full || p.mini || !boxEl) return;
    const fingers = new Map<number, { x: number; y: number }>();
    let pinch: Pinch | null = null;
    const apart = () => {
      const [a, b] = Array.from(fingers.values());
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size !== 2) return;
      pinch = { fill: fillRef.current, from: apart() };
      // Two fingers are no hold at 2×, and no tap: a first tap that waited for a second one counts
      // as one now.
      hold.current?.end();
      settleTap();
      tap.current.first = undefined;
    };
    const move = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      f.x = e.clientX;
      f.y = e.clientY;
      if (!pinch || fingers.size !== 2) return;
      const next = pinchStep(pinch, apart());
      if (next.fill !== pinch.fill) {
        setFill(next.fill);
        persist({ fill: next.fill });
        showFlash(next.fill ? <Expand /> : <Shrink />, next.fill ? 'Zoomed to fill' : 'Original');
      }
      pinch = next;
    };
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      if (fingers.size < 2) pinch = null;
    };
    boxEl.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      boxEl.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [full, p.mini, boxEl]);

  // ------------------------------------------------------------ system media controls

  const meta = p.meta;
  const upNext = useRef(p.upNext);
  upNext.current = p.upNext;
  const previous = useRef(p.previous);
  previous.current = p.previous;
  const hasPrevious = Boolean(p.previous);
  // By value: a page that opens again makes new objects, and the system's card must not blink.
  const hasMeta = Boolean(meta);
  const metaTitle = meta?.title ?? '';
  const metaArtist = meta?.artist ?? '';
  const metaArt = meta?.artwork ?? '';
  // The player's claim on them (lib/mediaKeys.ts): what opens over it (the Revs) takes them for a
  // while and gives them back as they were. Made before the effects below that use it.
  const keys = useRef<MediaClaim | null>(null);
  useEffect(() => {
    const claim = claimMediaKeys(0);
    keys.current = claim;
    return () => {
      keys.current = null;
      claim.release();
    };
  }, []);
  // The card is cleared only once the player closes (its claim lets go).
  useEffect(() => {
    if (!hasMeta || !started) return;
    keys.current?.card({ title: metaTitle, artist: metaArtist, album: 'Q-Tube', artwork: metaArt || null, artSize: '512x288' });
  }, [hasMeta, metaTitle, metaArtist, metaArt, started]);
  useEffect(() => {
    if (!hasMeta || !started) return;
    return mediaKeys(keys.current, {
      play: () => void v.current?.play().catch(() => undefined),
      pause: () => v.current?.pause(),
      seekbackward: (d) => seekBy(-(d.seekOffset || step)),
      seekforward: (d) => seekBy(d.seekOffset || step),
      seekto: (d) => {
        if (d.seekTime != null) jump(d.seekTime);
      },
    });
  }, [hasMeta, started, step, seekBy, jump]);
  // On their own: they come and go with what the page (or the mini player) has to play next.
  // Pressed in the floating window, the next video goes on there.
  useEffect(() => {
    if (!hasMeta || !started) return;
    return mediaKeys(keys.current, {
      nexttrack: hasNext ? () => playStep(upNext.current) : null,
      previoustrack: hasPrevious ? () => playStep(previous.current) : null,
    });
  }, [hasMeta, started, hasNext, hasPrevious]);

  const chapters = p.chapters ?? [];
  const chapterAt = (t: number) => {
    let c: Chapter | null = null;
    for (const x of chapters) if (x.start <= t) c = x;
    return c;
  };
  const chapter = chapterAt(time);

  // Subtitle lines sit just above the controls while they show: the player's bottom up to the
  // top of the highest control that shows (the seek bar, or a narrow player's chapter line).
  // offsetTop leaves out the controls' slide-in transform.
  const chapterTitle = chapter?.title ?? '';
  const controlsUp = started && p.ready && !error;
  useEffect(() => {
    const root = box.current;
    const barEl = bar.current;
    const ctl = barEl?.parentElement;
    if (!subsMounted || !controlsUp || !root || !barEl || !ctl) return;
    const topIn = (el: HTMLElement) => {
      let y = 0;
      for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
      return y;
    };
    const measure = () => {
      let top = topIn(barEl);
      const ch = ctl.querySelector<HTMLElement>('.qp-chapter');
      if (ch && ch.offsetParent && getComputedStyle(ch).visibility !== 'hidden') top = Math.min(top, topIn(ch));
      root.style.setProperty('--qp-ctl-h', `${Math.max(0, root.clientHeight - top)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    ro.observe(ctl);
    return () => ro.disconnect();
  }, [subsMounted, controlsUp, chapterTitle]);

  const pct = dur ? (time / dur) * 100 : 0;
  // The chapter under the pointer on the seek bar stands out (only while it hovers there).
  // A length the file does not give (a recording's WebM) is Infinity: no end to count to.
  const known = Number.isFinite(dur) && dur > 0;
  const hoverChap = hover && known ? chapterSpan(chapters, hover.t, dur) : null;
  const bufPct = dur ? (buffered / dur) * 100 : 0;
  const silent = muted || volume === 0;
  const VolIcon = silent ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const menuOpen = openMenu !== null;
  const showControls = controls || (!playing && !tapHidden) || dragging || menuOpen || ctx != null;
  const showCentre = showControls && !menuOpen && !starting;
  // The controls wait for an open menu; once a finger has closed it, wherever it did, they go
  // again after their usual time.
  const menuWas = useRef(false);
  useEffect(() => {
    if (menuWas.current && !menuOpen && lastPointer.current !== 'mouse') poke();
    menuWas.current = menuOpen;
  }, [menuOpen, poke]);
  // Not playable yet: the look's own loading screen over the poster.
  const fetching = !error && !p.failed && !p.ready;

  return (
    <div
      ref={setBox}
      className={clsx('qplayer', p.theater && 'theater', full && 'full', full && fill && 'fill', !showControls && 'idle', byTouch && 'by-touch')}
      // The mouse moving over the player shows the controls. A finger's tap sends a mouse move too:
      // that one is left out, the tap decides (onTap). The middle button (a finger's) goes at once,
      // so that a click right after the move reaches the video, not that button.
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return;
        if (byTouch) flushSync(() => setByTouch(false));
        mouseAt.current = { x: e.clientX, y: e.clientY };
        poke();
      }}
      onPointerDownCapture={onPress}
      onContextMenu={onContextMenu}
      // Clicked, the player has the keyboard: ↑ / ↓ are its volume (the box itself is not a Tab stop).
      tabIndex={-1}
      onMouseLeave={() => {
        // The subtitle sheet lies outside the player: the mouse leaves it to get there.
        if (lastPointer.current === 'mouse' && !(menuRef.current === 'subs' && subsModeRef.current === 'sheet')) setMenu(null);
        if (playing && Date.now() > longer.current) setControls(false);
      }}
    >
      {started && p.ready && p.src && !error ? (
        <video
          ref={setVideo}
          key={p.src}
          src={p.src}
          poster={p.poster}
          autoPlay
          playsInline
          loop={looping}
          onClick={onVideoClick}
          onDoubleClick={() => Date.now() - tap.current.touchAt > 700 && toggleFull()}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            el.volume = volume;
            el.muted = muted;
            el.playbackRate = rate;
            setDur(el.duration || 0);
            const stopped = failedAt.current;
            const pend = pendingSeek.current ?? (stopped && stopped.src === p.src && stopped.time > 1 ? stopped.time : null);
            pendingSeek.current = failedAt.current = null;
            early.current = Boolean(p.startUnread) && pend == null;
            const at = p.startAt ?? 0;
            if (pend != null && el.duration) {
              el.currentTime = Math.min(pend, el.duration - 0.25);
            } else if (p.startExact && at > 0 && el.duration) {
              el.currentTime = Math.min(at, el.duration - 0.25);
            } else resumeAt(el, at);
            trip.moved(el.currentTime);
            setMark(trip.place);
          }}
          // Moved without a jump of the viewer's (those are noted at once): played again from the end.
          onSeeking={(e) => {
            if (drag.current.on || Math.abs(e.currentTarget.currentTime - trip.at) < 1) return;
            early.current = false; // (the mini player's seek bar)
            trip.moved(e.currentTarget.currentTime);
            setMark(trip.place);
          }}
          onPlay={() => {
            playOn.current = false;
            setPlaying(true);
            setEnded(false);
            setCancelled(false);
            poke();
          }}
          onPause={(e) => {
            hold.current?.end();
            setPlaying(false);
            setControls(true);
            p.onPause?.(trip.saved(e.currentTarget.currentTime), e.currentTarget.duration || 0);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (!dragging) setTime(el.currentTime);
            trip.tick(el.currentTime, el.playbackRate);
            setMark(trip.place);
            p.onTime?.(trip.saved(el.currentTime), el.duration || 0);
          }}
          onProgress={(e) => {
            const el = e.currentTarget;
            const b = el.buffered;
            for (let i = 0; i < b.length; i++) {
              if (b.start(i) <= el.currentTime + 0.5) setBuffered(b.end(i));
            }
          }}
          onDurationChange={(e) => setDur(e.currentTarget.duration || 0)}
          onWaiting={() => setWaiting(true)}
          onPlaying={(e) => {
            setWaiting(false);
            measureFps(e.currentTarget);
          }}
          onCanPlay={() => {
            setWaiting(false);
            setAble(p.src);
          }}
          onEnded={() => {
            // A drag that passes the end is not over yet.
            if (drag.current.on) drag.current.end = true;
            else finish();
          }}
          onError={(e) => {
            // "Try again" goes on from here, not from where this visit started.
            failedAt.current = { src: p.src, time: e.currentTarget.currentTime };
            setError(true);
          }}
        />
      ) : (
        <div className={clsx('qp-cover', fetching && 'qp-cover-loading')} style={{ backgroundImage: `url("${p.poster}")` }}>
          {fetching ? (
            <QdnLoader status={p.status} progress={p.progress} />
          ) : (
            <div className="qp-cover-inner">
              {error || p.failed ? (
                <>
                  <X className="qp-cover-icon" />
                  <div className="qp-cover-text">{error ? 'Your node could not play this video.' : p.status}</div>
                  {error && (
                    <button className="qp-chip" onClick={() => setError(false)}>
                      <RotateCw /> Try again
                    </button>
                  )}
                </>
              ) : (
                <button className="qp-bigplay" onClick={start} aria-label="Play">
                  <Play fill="currentColor" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full screen (and a phone's landscape view, styles/player-touch.css): what is playing, and
          a way out that also shows over the loading and error screens. */}
      {(full || p.meta || ccShown) && (
        <div className={clsx('qp-top', ccShown && 'qp-has-cc', (showControls || error || p.failed || !p.ready || !started) && 'show')}>
          {full && (
            <>
              {/* On a touch screen the whole strip leaves full screen (player-taps.css), and a tap on
                  it never reaches the video. The chevron is the same way out, for every pointer. */}
              <div
                className="qp-top-hit"
                aria-hidden="true"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!tooSoon() && document.fullscreenElement) toggleFull();
                }}
              />
              <button className="qp-btn" onClick={toggleFull} aria-label="Exit full screen" aria-keyshortcuts="f">
                <ChevronDown />
              </button>
            </>
          )}
          {p.meta && (
            <div className="qp-top-text">
              <b className="qp-top-title truncate">{p.meta.title}</b>
              <span className="qp-top-sub truncate">{p.meta.artist}</span>
            </div>
          )}
          {ccShown && <div className="qp-cc-top">{ccButton('sheet')}</div>}
        </div>
      )}

      {subsTarget && subsMounted && (
        <Suspense fallback={null}>
          <SubsLayer
            key={`${subsTarget.name}/${subsTarget.identifier}`}
            target={subsTarget}
            channel={p.video!.name}
            rows={subRows}
            video={videoEl}
            playing={playing}
            menu={openMenu === 'subs' ? subsMode : null}
            menuSlot={ccSlot}
            menuMax={subsMax}
            onCloseMenu={closeSubs}
            onManage={() => openSubtitles({ name: p.video!.name, metadataId: p.video!.metadataId, title: p.meta?.title })}
            command={subsCmd}
            onCommandDone={onSubsCommandDone}
            onFlash={onSubsFlash}
            onShowing={setSubsOn}
          />
        </Suspense>
      )}

      {started && p.ready && !error && (
        <>
          {/* Waiting for data, it shows only once the wait is longer than a moment (qtube.css), so a
              seek within what is loaded does not flash it. Before a finger's first play it stands
              in for the middle button at once. */}
          {(waiting || starting) && (
            <div className={clsx('qp-spinner', !starting && 'late')}>
              <Loader2 />
            </div>
          )}
          {/* Used with a finger: play and pause in the middle, with the controls (player-taps.css).
              Its taps count as the video's (onTap), so a double tap is full screen here too. It makes
              room for an open menu and for the end card. */}
          {!(ended && p.upNext) && (
            <button
              ref={centre}
              className={clsx('qp-center', showCentre && 'show')}
              onClick={(e) => (e.detail ? onTap(e) : toggle())}
              aria-label={playing && !pausing ? 'Pause' : ended ? 'Replay' : 'Play'}
            >
              {playing && !pausing ? <Pause fill="currentColor" /> : ended ? <RefreshCcw /> : <Play fill="currentColor" className="qp-nudge" />}
            </button>
          )}
          {/* Back and forward by the j and l keys' step, small, with the middle button: used with a
              finger only (player-skip.css places them clear of the middle button, and hides them with
              a mouse and in a player too small for them). */}
          {!(ended && p.upNext) &&
            ([-1, 1] as const).map((d) => (
              <button
                key={d}
                className={clsx('qp-skip', d < 0 ? 'back' : 'ahead', showCentre && 'show')}
                onClick={(e) => {
                  e.stopPropagation();
                  // Finger taps here join the double-tap seek's run (tap-tap-tap): the flash keeps the
                  // running total, and taps on the picture beside it carry the run on.
                  const t = tap.current;
                  const now = Date.now();
                  if (e.detail && lastPointer.current !== 'mouse') {
                    t.touchAt = now;
                    const s = t.streak;
                    if (s && s.side === d && now < s.until) {
                      s.until = now + 700;
                      s.total += step;
                      seekBy(d * step, `${d > 0 ? '+' : '-'}${s.total} s`);
                      return;
                    }
                    t.streak = { side: d, until: now + 700, total: step };
                  }
                  seekBy(d * step);
                }}
                onFocus={poke}
                aria-label={d < 0 ? `Back ${step} seconds` : `Forward ${step} seconds`}
                aria-keyshortcuts={d < 0 ? 'j' : 'l'}
                data-tip={d < 0 ? `Back ${step} s (j)` : `Forward ${step} s (l)`}
              >
                {d < 0 ? <RotateCcw /> : <RotateCw />}
                <span aria-hidden="true">{step}</span>
              </button>
            ))}
          {held && (
            <div className="qp-hold" role="status">
              <b>2×</b>
              <FastForward fill="currentColor" />
            </div>
          )}
          {flash && (
            <div key={flash.key} className={clsx('qp-flash', flash.text?.startsWith('-') && 'back', flash.text?.startsWith('+') && 'ahead', flash.long && 'long')}>
              {flash.icon}
              {flash.text && <span>{flash.text}</span>}
            </div>
          )}
          {/* (Not under the preview of a finger seeking finer, which sits at the top then.) */}
          {resumed != null && !hover?.pin && (
            <div className="qp-resume">
              Resumed at {clock(resumed)}
              <button
                onClick={() => {
                  if (v.current) v.current.currentTime = 0;
                  trip.moved(0);
                  setResumed(null);
                }}
              >
                Start over
              </button>
            </div>
          )}
          {ended && !p.upNext && slip?.back != null && (
            <div className="qp-upnext qp-upnext-back">
              <BackTo at={slip.back} onBack={goBack} />
            </div>
          )}
          {ended && p.upNext && (
            <div className={clsx('qp-upnext', nextThumb && 'has-thumb', p.upNext.label && 'has-label')}>
              {nextThumb && (
                <button className="qp-upnext-thumb" onClick={() => playStep(p.upNext)} tabIndex={-1} aria-hidden="true">
                  {nextPoster.data && <img src={nextPoster.data} alt="" draggable={false} />}
                </button>
              )}
              <div className="qp-upnext-body">
                <div className="qp-upnext-head truncate">
                  <span className="faint">Up next{countdown != null && countdown > 0 ? ` in ${countdown}` : ''}</span>
                </div>
                {/* Who picked the video, on its own line. A phone's player has no height for it:
                    there it takes the line above and the count shows in Play now (qtube.css). */}
                {p.upNext.label && <div className="qp-upnext-label truncate">{p.upNext.label}</div>}
                <div className="qp-upnext-title clamp-2">{p.upNext.title}</div>
                <div className="row gap-8">
                  {slip?.back != null && <BackTo at={slip.back} onBack={goBack} />}
                  <button className={clsx('qp-chip', slip?.back == null && 'primary')} onClick={() => playStep(p.upNext)}>
                    <SkipForward /> Play now
                    {p.upNext.label && countdown != null && countdown > 0 && (
                      <span className="qp-upnext-count">· {countdown}</span>
                    )}
                  </button>
                  {countdown != null && (
                    <button
                      className="qp-chip"
                      onClick={() => {
                        setCancelled(true);
                        setCountdown(null);
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            className={clsx('qp-controls', showControls && 'show')}
            onClick={(e) => {
              e.stopPropagation();
              // Pressing a control keeps them up a moment longer (a mouse does so as it moves).
              if (lastPointer.current !== 'mouse') poke();
            }}
          >
            <div
              ref={bar}
              // A drag that starts at its left end is not the swipe that opens the side panel (touchGestures.ts).
              data-no-swipe
              className={clsx('qp-bar', dragging && 'dragging', hover && dur > 0 && 'peek', fine > 0 && 'fine')}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                const mouse = e.pointerType === 'mouse';
                grab(e);
                // A finger's finer bands fit the room above the bar, so each starts over the video.
                const b = bar.current?.getBoundingClientRect();
                const pl = box.current?.getBoundingClientRect();
                if (!mouse && b && pl) drag.current.steps = fineSteps(b.top - pl.top);
                const f = scrubAt(e);
                drag.current.fine = { band: 0, x: e.clientX, frac: f, at: f };
                if (!mouse) drag.current.frac = f;
                setDragging(true);
                setTime(f * dur);
                setHover({ x: f * (bar.current?.getBoundingClientRect().width ?? 0), t: f * dur, back: drag.current.back != null });
                if (mouse) seekTo(f);
                poke();
              }}
              onPointerMove={(e) => {
                const g = drag.current;
                // A finger that scrolls the page (below) is done with the bar.
                if (!g.on && e.buttons && e.pointerType !== 'mouse') return;
                // Going up or down it scrolls the page: no seek.
                if (g.on && !g.scrub) {
                  const way = fingerIntent(e.clientX - g.x, e.clientY - g.y);
                  if (way === 'scroll') return endDrag(e, false);
                  g.scrub = way === 'scrub';
                }
                const width = bar.current?.getBoundingClientRect().width ?? 0;
                let f = fracAt(e.clientX);
                if (g.on) {
                  // Pulled up above where it went down (once it goes along the bar), a move counts for
                  // less: finer seeking (lib/playerKeys.ts). The old place does not catch it then.
                  const up = g.scrub ? g.y - e.clientY : 0;
                  const abs = fineBand(up, g.fine.band, g.steps) === 0 ? scrubAt(e) : ((g.back = null), f);
                  g.fine = scrubMove(g.fine, e.clientX, up, width, abs, g.steps);
                  f = g.fine.at;
                  setFine(g.fine.band);
                }
                const pin = g.on && g.fine.band > 0 && e.pointerType !== 'mouse' ? pinFor(e.clientX) : undefined;
                setHover({ x: f * width, t: f * dur, back: g.back != null, pin });
                if (!g.on) return;
                setTime(f * dur);
                if (e.pointerType === 'mouse') seekTo(f);
                else g.frac = f;
              }}
              onPointerUp={(e) => endDrag(e, true)}
              // The system took the touch (a call, the back gesture, the notification shade).
              onPointerCancel={(e) => endDrag(e, false)}
              onLostPointerCapture={(e) => endDrag(e, true)}
              onPointerLeave={() => !drag.current.on && setHover(null)}
            >
              {/* Behind the track, which shows brighter there. */}
              {hoverChap && <i className="qp-chap-on" style={{ left: `${(hoverChap.chapter.start / dur) * 100}%`, width: `${((hoverChap.end - hoverChap.chapter.start) / dur) * 100}%` }} />}
              <div className="qp-track">
                <div className="qp-buffer" style={{ width: `${bufPct}%` }} />
                <div className="qp-played" style={{ width: `${pct}%` }} />
                {hover && <div className="qp-hoverfill" style={{ width: `${(hover.t / (dur || 1)) * 100}%` }} />}
                {dur > 0 && chapters.slice(1).map((c) => <i key={c.start} className="qp-chap" style={{ left: `${(c.start / dur) * 100}%` }} />)}
              </div>
              <ReturnTick at={dragMark ?? mark} dur={dur} />
              <div className="qp-handle" style={{ left: `${pct}%` }} />
              {hover && dur > 0 && (
                <div className={clsx('qp-preview', hover.pin && 'pinned')} style={hover.pin ? { left: hover.pin.left, top: hover.pin.top, bottom: 'auto' } : { left: previewX(hover.x) }}>
                  {p.frames && p.frames.length > 0 && !hover.pin?.short && <img src={p.frames[Math.min(p.frames.length - 1, Math.floor((hover.t / dur) * p.frames.length))]} alt="" />}
                  {chapters.length > 0 && <b className="qp-preview-chap truncate">{chapterAt(hover.t)?.title}</b>}
                  {fine > 0 && <b className="qp-preview-fine">Precise · {fineText(fine)}</b>}
                  <span>
                    {hover.back && <Undo2 />}
                    {fine > 0 ? tenthsClock(hover.t) : clock(hover.t)}
                  </span>
                </div>
              )}
            </div>
            <ReturnButton
              at={mark}
              dur={dur}
              away={dragging || openMenu !== null || (ended && slip?.back != null)}
              preview={hover && dur > 0 ? { x: previewX(hover.x), half: p.frames?.length || chapters.length ? 72 : 30 } : null}
              onBack={goBack}
            />
            <div className="qp-row">
              {/* At the end it plays the video again from the start (toggle does), and says so. */}
              <button className="qp-btn" onClick={toggle} aria-label={playing ? 'Pause (k)' : ended ? 'Replay (k)' : 'Play (k)'} data-tip={playing ? 'Pause (k)' : ended ? 'Replay (k)' : 'Play (k)'}>
                {playing ? <Pause fill="currentColor" /> : ended ? <RefreshCcw /> : <Play fill="currentColor" />}
              </button>
              {p.previous && (
                <button className="qp-btn" onClick={() => playStep(p.previous)} aria-label="Previous video" aria-keyshortcuts="Shift+P" data-tip={`Previous (Shift+P): ${p.previous.title}`}>
                  <SkipBack fill="currentColor" />
                </button>
              )}
              {p.upNext && (
                <button className="qp-btn" onClick={() => playStep(p.upNext)} aria-label="Next video" aria-keyshortcuts="Shift+N" data-tip={`Next (Shift+N): ${p.upNext.title}`}>
                  <SkipForward fill="currentColor" />
                </button>
              )}
              <div className="qp-volume" ref={setVolBox}>
                <button className="qp-btn" onClick={toggleMute} aria-label={silent ? 'Unmute (m)' : 'Mute (m)'} data-tip={silent ? 'Unmute (m)' : 'Mute (m)'}>
                  <VolIcon />
                </button>
                <input type="range" min={0} max={1} step={0.02} value={muted ? 0 : volume} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume" style={{ ['--v' as string]: `${(muted ? 0 : volume) * 100}%` }} />
              </div>
              {/* Played and the length, or the time left; the tip says when the video ends at this speed. */}
              <button
                className={clsx('qp-time', dur >= 3600 && 'long')}
                onClick={toggleRemaining}
                onPointerEnter={() => clockSeen(Date.now())}
                onFocus={() => clockSeen(Date.now())}
                aria-label={remaining && known ? `${clock(timeLeft(dur, time))} left` : known ? `${clock(time)} of ${clock(dur)}` : clock(time)}
                aria-description="Switches between the time played and the time left"
                aria-pressed={remaining}
                data-tip={known ? endsText(dayClock(endsAt(Date.now(), dur, time, rate)), rate) : undefined}
              >
                {remaining && known ? (
                  `-${clock(timeLeft(dur, time))}`
                ) : (
                  <>
                    {clock(time)} <span className="faint">/ {clock(dur)}</span>
                  </>
                )}
              </button>
              {/* The chapter playing; pressed, the list of all of them. */}
              {chapter && (
                <div className="qp-chapters" ref={chapBox}>
                  <button ref={chapBtn} className="qp-chapter truncate" onClick={(e) => openChapters(e.detail === 0)} aria-haspopup="menu" aria-expanded={chapOpen} data-tip="Chapters">
                    {chapter.title}
                  </button>
                  {chapOpen && (
                    <div ref={chapMenu} className="qp-menu qp-chap-menu" role="menu" aria-label="Chapters" style={{ maxHeight: menuMax, maxWidth: chapW }} onKeyDown={onChapKey}>
                      {chapters.map((c) => (
                        <button key={c.start} role="menuitemradio" aria-checked={c === chapter} onClick={() => pickChapter(c)}>
                          <span className="qp-chap-at">{clock(c.start)}</span>
                          <span className="truncate">{c.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <span className="grow" />
              {/* Loop is turned on in the right-click menu: while on, it shows here, and a press turns it off. */}
              {looping && (
                <button className="qp-btn on qp-loop" onClick={toggleLoop} aria-label="Loop" aria-pressed="true" data-tip="Loop is on · press to turn it off">
                  <Repeat />
                </button>
              )}
              {ccShown && (
                <div className="qp-cc-row" ref={setCcSlot}>
                  {ccButton('popover')}
                </div>
              )}
              <div className="qp-speed" ref={speedBox}>
                <button
                  className={clsx('qp-btn', rate !== 1 && 'on')}
                  onClick={(e) => {
                    if (!speedOpen) {
                      // Room above the button inside the player (the menu opens upward and the
                      // player clips it); a short player scrolls the menu instead of cutting it.
                      const b = box.current?.getBoundingClientRect();
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenuMax(b ? Math.max(96, Math.floor(r.bottom - 54 - b.top)) : undefined);
                    }
                    showSpeed(!speedOpen);
                    poke();
                  }}
                  aria-label="Playback speed"
                  aria-expanded={speedOpen}
                  data-tip="Speed (< >)"
                >
                  {rate !== 1 ? <b className="qp-rate">{rateText(rate)}</b> : <Gauge />}
                </button>
                {speedOpen && (
                  <div className="qp-menu qp-speed-menu" role="menu" aria-label="Playback speed" style={{ maxHeight: menuMax }}>
                    {SPEEDS.map((s) => (
                      <button key={s} role="menuitemradio" aria-checked={s === rate} onClick={() => setSpeed(s)}>
                        {s === 1 ? 'Normal' : rateText(s)}
                      </button>
                    ))}
                    {/* Any speed in 0.05 steps, saved like the others; it changes as the slider moves.
                        A finger lifting off moves the slider a step or two: on a touch screen − and +
                        go one step, with the speed between them. */}
                    <label className={clsx('qp-speed-custom', !SPEEDS.includes(rate) && 'on', byTouch && 'stepper')}>
                      {byTouch ? (
                        <>
                          <button type="button" className="qp-speed-nudge" onClick={() => nudgeRate(-1)} disabled={rate <= RATE_MIN} aria-label="Slower by 0.05">
                            <Minus />
                          </button>
                          <b>{rateText(rate)}</b>
                          <button type="button" className="qp-speed-nudge" onClick={() => nudgeRate(1)} disabled={rate >= RATE_MAX} aria-label="Faster by 0.05">
                            <Plus />
                          </button>
                        </>
                      ) : (
                        <span>
                          Custom <b>{rateText(rate)}</b>
                        </span>
                      )}
                      <input
                        type="range"
                        min={RATE_MIN}
                        max={RATE_MAX}
                        step={0.05}
                        value={rate}
                        onChange={(e) => {
                          applyRate(Number(e.target.value));
                          poke();
                        }}
                        aria-label="Custom speed"
                        aria-valuetext={rateText(rate)}
                        style={{ ['--v' as string]: `${((rate - RATE_MIN) / (RATE_MAX - RATE_MIN)) * 100}%` }}
                      />
                    </label>
                  </div>
                )}
              </div>
              {document.pictureInPictureEnabled && (
                <button className="qp-btn qp-wide-only" onClick={() => void togglePip()} aria-label="Picture in picture" data-tip="Picture in picture">
                  <PictureInPicture2 />
                </button>
              )}
              {!full && (
                <button className={clsx('qp-btn qp-wide-only qp-theater', p.theater && 'on')} onClick={p.onTheater} aria-label="Theater mode (t)" data-tip="Theater mode (t)">
                  <RectangleHorizontal />
                </button>
              )}
              <button className="qp-btn" onClick={toggleFull} aria-label="Full screen (f)" data-tip="Full screen (f)">
                {full ? <Minimize /> : <Maximize />}
              </button>
            </div>
          </div>
        </>
      )}
      {ctx && (
        <Suspense fallback={null}>
          <PlayerMenu
            at={ctx}
            box={box}
            menuRef={ctxBox}
            isPicture={onPicture}
            video={p.video ?? null}
            canLoop={Boolean(videoEl && started && !error)}
            looping={looping}
            canPip={Boolean(videoEl && document.pictureInPictureEnabled)}
            onLoop={toggleLoop}
            onPip={togglePipVoid}
            onKeys={openKeys}
            onClose={closeCtx}
            onClosedOnPicture={closedOnPicture}
          />
        </Suspense>
      )}
      {keysOpen && (
        <Suspense fallback={null}>
          <PlayerKeys step={step} onClose={() => setKeysOpen(false)} />
        </Suspense>
      )}
    </div>
  );
});
