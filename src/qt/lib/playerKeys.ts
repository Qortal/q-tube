// The player's keys and gestures (components/QPlayer.tsx) worked out without the page: speeds, a
// frame step, chapters, the finer seeking of a drag pulled up above the seek bar, the time left on
// the clock and the mouse wheel on the volume. Plain values only, so they are tested on their own
// (scripts/test-player-keys.mjs).

/** The slowest and fastest speeds: the menu, the < > keys and the slider stay within them. */
export const RATE_MIN = 0.25;
export const RATE_MAX = 4;
/** The < and > keys go up or down to the next multiple of this. */
export const RATE_STEP = 0.25;
/** The speed menu's choices. Above 4× browsers commonly mute the sound and phones drop frames. */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];

const clampRate = (r: number) => Math.min(RATE_MAX, Math.max(RATE_MIN, r));

/** A saved or chosen speed in the slider's 0.05 steps, within 0.25×–4×; null for anything that is not a number. */
export function cleanRate(r: unknown): number | null {
  if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) return null;
  return Math.round(clampRate(r) * 20) / 20;
}

/** The < (dir -1) and > (dir 1) keys: the next multiple of 0.25 below or above, from any speed. */
export function stepRate(rate: number, dir: -1 | 1): number {
  const q = rate / RATE_STEP;
  const n = dir > 0 ? Math.floor(q + 1e-6) + 1 : Math.ceil(q - 1e-6) - 1;
  return clampRate(n * RATE_STEP);
}

/** "1.35×", "2×". */
export const rateText = (r: number): string => `${Number(r.toFixed(2))}×`;

// ------------------------------------------------------------------ frames

/** Frame rates videos are made at; a measured rate this close to one of them is that one. */
const KNOWN_FPS = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 90, 100, 120];
/** The step when a video's frame rate is not known yet. */
export const FALLBACK_FPS = 30;

/**
 * The frame rate from the media times of frames shown one after another (requestVideoFrameCallback).
 * The shortest gap is one frame: a busy device skips frames, never shows one twice. Null when the
 * times say nothing.
 */
export function frameRate(times: number[]): number | null {
  let gap = Infinity;
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0.002 && d < gap) gap = d;
  }
  if (!Number.isFinite(gap)) return null;
  const fps = 1 / gap;
  const off = (f: number) => Math.abs(f - fps) / f;
  const known = KNOWN_FPS.reduce((a, b) => (off(b) < off(a) ? b : a));
  if (off(known) < 0.025) return known;
  return fps >= 8 && fps <= 240 ? fps : null;
}

/**
 * One frame back (dir -1) or forward (dir 1) from `t`: the middle of that frame, so the browser
 * shows that one whatever its rounding. Never before the start, and never the very end (that would
 * end the video).
 */
export function frameStep(t: number, dir: -1 | 1, fps: number | null, duration: number): number {
  const f = fps && fps > 0 ? fps : FALLBACK_FPS;
  const n = Math.floor(t * f + 1e-6);
  const to = (n + dir + 0.5) / f;
  const last = Number.isFinite(duration) && duration > 0 ? Math.max(0, duration - 0.25 / f) : Infinity;
  return Math.max(0, Math.min(to, last));
}

/** A moment to the hundredth of a second: "1:02.36", "1:02:03.50". */
export function fineClock(t: number): string {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor(cs / 6000) % 60;
  const s = Math.floor(cs / 100) % 60;
  const rest = `${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

/** A moment to the tenth of a second, for finer seeking: "1:02.3". */
export function tenthsClock(t: number): string {
  return fineClock(Math.floor(Math.max(0, t) * 10) / 10).slice(0, -1);
}

// ------------------------------------------------------------------ chapters and jumps

/**
 * Ctrl+← (dir -1) and Ctrl+→ (dir 1): the chapter to go to from `t`, by its place in the list, or
 * null when there is none that way. Back goes to the start of the chapter playing when it is more
 * than 3 s in, else to the one before.
 */
export function chapterJump(chapters: readonly { start: number }[], t: number, dir: -1 | 1): number | null {
  if (chapters.length < 2) return null;
  let i = -1;
  for (let k = 0; k < chapters.length; k++) if (chapters[k].start <= t + 0.05) i = k;
  if (dir > 0) return i + 1 < chapters.length ? i + 1 : null;
  if (i < 0) return null;
  if (t - chapters[i].start > 3) return i;
  return i > 0 ? i - 1 : 0;
}

/** The 0-9 keys: that tenth of the video. */
export const percentJump = (digit: number, duration: number): number => (duration * digit) / 10;

// ------------------------------------------------------------------ finer seeking

/** Pixels above where a drag on the seek bar went down at which each finer band starts. */
export const FINE_AT = [40, 100, 180];
/** A finger's bands: these parts of the room above the bar, so all three start over the video. */
const FINE_PART = [0.25, 0.55, 0.85];
/** Never closer to the bar than this: a finger that wobbles stays in the band it is in. */
const FINE_LEAST = [24, 48, 72];

/** The bands for a finger with `room` px between the seek bar and the top of the video: no higher than FINE_AT. */
export function fineSteps(room: number): number[] {
  return FINE_AT.map((at, i) => Math.round(Math.max(FINE_LEAST[i], Math.min(at, room * FINE_PART[i]))));
}
/** How much of a sideways move counts in each band: the whole move, then a half, a quarter, a tenth. */
export const FINE_FACTOR = [1, 1 / 2, 1 / 4, 1 / 10];
/** Back down, a band ends this much lower than it began: a hand that drifts as it lets go keeps its place. */
const FINE_SLACK = 16;

/** The band for a pointer `up` px above where it went down, coming from `band`. `steps`: where the bands start. */
export function fineBand(up: number, band: number, steps: readonly number[] = FINE_AT): number {
  const count = (less: number) => steps.filter((at) => up >= at - less).length;
  const b = count(0);
  return b >= band ? b : Math.max(b, Math.min(band, count(FINE_SLACK)));
}

/** A drag along the seek bar: its band, and the point (`x`, `frac`) its finer moves count from. */
export interface Scrub {
  band: number;
  x: number;
  frac: number;
  /** Where it points now (0…1). */
  at: number;
}

/**
 * A move of a drag along the seek bar to `x`, `up` px above where it went down. `abs` is the point
 * of the bar under the pointer: in the first band the drag points there. Higher up a move counts
 * for less, from where the drag pointed when it reached that band, so nothing jumps.
 */
export function scrubMove(s: Scrub, x: number, up: number, width: number, abs: number, steps: readonly number[] = FINE_AT): Scrub {
  const band = fineBand(up, s.band, steps);
  if (band === 0) return { band, x, frac: abs, at: abs };
  if (band !== s.band) return { band, x, frac: s.at, at: s.at };
  const at = Math.min(1, Math.max(0, s.frac + ((x - s.x) / (width || 1)) * FINE_FACTOR[band]));
  return { ...s, at };
}

/** "½", "¼", "⅒": the part of a move that counts in a band. */
export const fineText = (band: number): string => ['', '½', '¼', '⅒'][band] ?? '';

// ------------------------------------------------------------------ the clock

/** The time left, in video time (the seek bar's and the chapters' scale): never below 0. */
export const timeLeft = (duration: number, t: number): number => Math.max(0, duration - t);

/**
 * When the video ends if it plays on from `t` at `rate`, from `now` (ms), to the minute: the words
 * that say it change at most once a minute.
 */
export function endsAt(now: number, duration: number, t: number, rate: number): number {
  if (!Number.isFinite(duration) || !Number.isFinite(t)) return NaN;
  const left = timeLeft(duration, t) / (Number.isFinite(rate) && rate > 0 ? rate : 1);
  return Math.round((now + left * 1000) / 60_000) * 60_000;
}

/** The clock's tip: "Ends at 21:47", and the speed when it is not 1× ("Ends at 21:47 at 1.5×"). */
export const endsText = (clockTime: string, rate: number): string => `Ends at ${clockTime}${rate !== 1 ? ` at ${rateText(rate)}` : ''}`;

// ------------------------------------------------------------------ the mouse wheel on the volume

/** Pixels of wheel turned for one more volume step while the wheel keeps turning the same way. */
export const WHEEL_STEP_PX = 50;
/** A wheel that rests this long starts counting again from nothing. */
const WHEEL_REST_MS = 400;
/** One volume step of the wheel. */
export const WHEEL_VOLUME = 0.05;

/** The wheel's turning so far: `px` not yet worth a step (up is negative), `dir` the way it last turned (-1 up, 1 down, 0 not yet), at `at` ms. */
export interface WheelRun {
  px: number;
  dir: number;
  at: number;
}

/** A wheel that has not turned yet. */
export const WHEEL_IDLE: WheelRun = { px: 0, dir: 0, at: -Infinity };

/**
 * A wheel move over the volume of `deltaY` (in `deltaMode`: 0 pixels, 1 lines, 2 pages), at `at`
 * ms: the step it makes (1 up and louder, -1 down, 0 none yet) and the turning so far.
 * - The first move after a rest, or the other way, is a step whatever its size: a mouse's notch
 *   can be a few pixels (a slow turn on a Mac, one line a notch on Windows, a zoomed page).
 * - A move in lines or pages is a notch: always a step.
 * - Moves in pixels that follow quickly the same way make a step every 50 px, so a trackpad
 *   does not race. One event makes one step at most.
 */
export function wheelStep(run: WheelRun, deltaY: number, deltaMode: number, at: number): { step: -1 | 0 | 1; run: WheelRun } {
  const px = deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
  if (!px || !Number.isFinite(px)) return { step: 0, run };
  const dir = px < 0 ? -1 : 1;
  const step = px < 0 ? 1 : -1;
  const fresh = !(at - run.at <= WHEEL_REST_MS) || run.dir !== dir;
  if (fresh || deltaMode !== 0) return { step, run: { px: 0, dir, at } };
  const sum = run.px + px;
  if (Math.abs(sum) < WHEEL_STEP_PX) return { step: 0, run: { px: sum, dir, at } };
  return { step, run: { px: 0, dir, at } };
}

// ------------------------------------------------------------------ chapters on the seek bar

/**
 * The chapter at `t` and where it ends: the next one's start, or the end of the video, whichever
 * comes first (a description can list a start past the real end); null with no chapters.
 */
export function chapterSpan<C extends { start: number }>(chapters: readonly C[], t: number, duration: number): { chapter: C; end: number } | null {
  let i = -1;
  for (let k = 0; k < chapters.length; k++) if (chapters[k].start <= t) i = k;
  if (i < 0) return null;
  const start = chapters[i].start;
  const next = i + 1 < chapters.length ? chapters[i + 1].start : Infinity;
  return { chapter: chapters[i], end: Math.max(start, Math.min(duration, next)) };
}

// ------------------------------------------------------------------ full screen on a phone: swipe down, pinch

/** A drag down released this far (px, the finger's own way) leaves full screen... */
export const SWIPE_LEAVE_PX = 80;
/** ...or this part of the screen's height, when that is less (a phone held sideways). */
export const SWIPE_LEAVE_PART = 0.15;
/** A flick down (px per ms over the last moments) leaves full screen after a short way too. */
export const SWIPE_FLING = 0.45;
/** The shortest flick that counts (px). */
export const SWIPE_FLING_PX = 30;

/**
 * Whether a drag down on the full-screen video, let go `dy` px below where it started at `vy`
 * px/ms (down is positive) on a screen `height` px tall, leaves full screen. A flick back up never does.
 */
export function swipeLeaves(dy: number, vy: number, height: number): boolean {
  const far = Math.min(SWIPE_LEAVE_PX, height > 0 ? height * SWIPE_LEAVE_PART : SWIPE_LEAVE_PX);
  return (dy >= far && vy > -SWIPE_FLING) || (vy >= SWIPE_FLING && dy >= SWIPE_FLING_PX);
}

/** How far the video follows a drag down of `dy` px: half the finger's way, never up. */
export const swipeFollow = (dy: number): number => Math.max(0, dy) / 2;

/** The video's opacity while it follows (`y`: how far it moved, `height`: the screen's): it fades a little. */
export const swipeFade = (y: number, height: number): number => Math.max(0.6, 1 - (height > 0 ? y / height : 0) * 0.8);

/** Two fingers move apart or together by this much (px)... */
export const PINCH_PX = 40;
/** ...or by this part of the distance they started from, when that is more (fingers far apart): the picture fills the screen or shows whole. */
export const PINCH_PART = 0.15;

/**
 * Two fingers on the full-screen video. `fill`: the picture fills the screen; `from`: the distance
 * between the fingers that a change is measured from (the widest since it filled, the narrowest
 * since it showed whole).
 */
export interface Pinch {
  fill: boolean;
  from: number;
}

/** Where a pinch is once the fingers are `d` px apart: spread far enough it fills, pinched far enough it shows whole. */
export function pinchStep(p: Pinch, d: number): Pinch {
  if (!(d > 0)) return p;
  const enough = (from: number) => Math.max(PINCH_PX, from * PINCH_PART);
  if (!p.fill) {
    if (d - p.from >= enough(p.from)) return { fill: true, from: d };
    return d < p.from ? { fill: false, from: d } : p;
  }
  if (p.from - d >= enough(p.from)) return { fill: false, from: d };
  return d > p.from ? { fill: true, from: d } : p;
}
