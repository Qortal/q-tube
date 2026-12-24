// How the Revs move: Torq's easings and distances. Only transforms and opacity move, so a phone
// keeps the work off the page.

/** Settles quickly without overshoot: things coming in. */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Gathers speed: things leaving. */
export const EASE_IN = 'cubic-bezier(0.55, 0, 0.75, 0.2)';
/** A gentle overshoot, for large surfaces coming back to rest. */
export const SOFT_SPRING = 'cubic-bezier(0.2, 1.2, 0.35, 1)';
/** One turn from a person to the next (a button or a key; a swipe goes at its own speed). */
export const TURN: MoveTiming = {
  duration: 340,
  easing: 'cubic-bezier(0.32, 0.08, 0.16, 1)',
};

/** A press this long holds the Rev (ms). */
export const HOLD_MS = 220;
/** Two taps this close (ms and px) are a double tap. */
export const DOUBLE_MS = 300;
export const DOUBLE_PX = 40;
/** A finger that moved less than this tapped (px). */
export const TAP_SLOP = 12;
/** Past this a finger moves the Rev: sideways, or up and down (px). */
export const AXIS_SLOP = 10;
/** A sideways swipe this far across (part of the width) goes to the next person. */
export const TURN_FRACTION = 0.25;
/** Pulled down this far the Revs close; pulled up this far the replies open (px). */
export const CLOSE_PX = 110;
export const REPLIES_PX = 70;
/** A flick goes on however short it was (px a ms, from this far). */
export const FLICK_SPEED = 0.45;
export const FLICK_PX = 24;
/** How far the side of a person's Revs turns as it leaves, like a cube (degrees). */
export const TURN_DEGREES = 38;
/** How dark a side is once it has turned away. */
export const TURN_SHADE = 0.55;
/** A tap on this part at the left goes back, at the right forward; between them it pauses. */
export const BACK_PART = 0.3;
export const FORWARD_PART = 0.35;

export interface MoveTiming {
  duration: number;
  easing: string;
}

/** Where a finger was, and when (ms). */
export interface MoveSample {
  x: number;
  y: number;
  t: number;
}

/** The moves of a finger's last moment say how fast it went (ms). */
const SPEED_OVER = 100;
/** With fewer of them than this (ms) the one before counts too: a busy page hands them over merged. */
const SPEED_SPAN = 30;
/** A finger that stood still this long before it lifted has no speed (ms). */
const STILL_MS = 60;

/** How fast a finger went over its last moment (px a ms). `now`: when it lifted. */
export function releaseSpeed(
  samples: readonly MoveSample[],
  now: number
): { vx: number; vy: number } {
  const last = samples[samples.length - 1];
  if (!last || now - last.t > STILL_MS) return { vx: 0, vy: 0 };
  let k = samples.findIndex((s) => last.t - s.t <= SPEED_OVER);
  if (k > 0 && last.t - samples[k].t < SPEED_SPAN) k -= 1;
  const span = last.t - samples[k].t;
  if (span <= 0) return { vx: 0, vy: 0 };
  return {
    vx: (last.x - samples[k].x) / span,
    vy: (last.y - samples[k].y) / span,
  };
}

/** Gives way less and less the further it is pulled, up to `limit` (px). */
export const rubberBand = (distance: number, limit: number): number =>
  distance <= 0 ? 0 : limit * (1 - 1 / (distance / limit + 1));

/** A sheet dragged down this far goes away (px), or sooner by a flick (from px, px a ms). */
const SHEET_PX = 72;
const SHEET_FLICK_PX = 24;
const SHEET_FLICK_SPEED = 0.5;

/**
 * Whether a sheet let go of `down` px below its place goes away: far enough and not pushed back up
 * as it was let go of, or by a quick flick down (`speed`: px a ms, down is more).
 */
export const sheetGoes = (down: number, speed: number): boolean =>
  down >= SHEET_PX
    ? speed > -SHEET_FLICK_SPEED
    : down >= SHEET_FLICK_PX && speed >= SHEET_FLICK_SPEED;

/** Where a sheet pulled this far is (px): down it follows the finger, up it gives a little. */
export const sheetPlace = (pulled: number): number =>
  pulled < 0 ? pulled / 6 : pulled;

/** What a tap does by where it came down across the Rev (0 to 1). */
export const tapZone = (across: number): 'back' | 'forward' | 'middle' =>
  across < BACK_PART
    ? 'back'
    : across > 1 - FORWARD_PART
      ? 'forward'
      : 'middle';

/**
 * How something let go of goes on for the `left` px it still has to go: at the finger's speed
 * (px a ms, positive that way) and slowing to a stop, so nothing waits or jumps as the finger
 * lifts. A finger that stood still or turned back starts it from rest.
 */
export function releaseTiming(
  left: number,
  speed: number,
  { min = 140, max = 260 } = {}
): MoveTiming {
  const distance = Math.abs(left);
  const pace = Math.max(0, speed);
  const ideal = pace > 0 ? (3 * distance) / pace : max;
  const duration = Math.round(Math.min(max, Math.max(min, ideal)));
  const lift =
    distance > 0 ? Math.min(1, (pace * duration * 0.2) / distance) : 0;
  return {
    duration,
    easing: `cubic-bezier(0.2, ${Number(lift.toFixed(3))}, 0.35, 1)`,
  };
}

/** One of a person's sides in a turn: how it is moved and how dark it is. */
export interface TurnFace {
  transform: string;
  /** The edge it turns about: the one it shares with the side beside it. */
  origin: string;
  shade: number;
}

/**
 * Where a side is, `off` of its size from its place (-1: gone to the left or the top, 0: in place,
 * 1: waiting at the right or the bottom), as one of a cube's: it turns about the edge it shares
 * with the side beside it, so there is never a gap between the two. `size`: its width, or its
 * height when it turns up and down.
 */
export function turnFace(
  off: number,
  size: number,
  axis: 'x' | 'y' = 'x'
): TurnFace {
  const at = Math.max(-1, Math.min(1, off));
  const shift = Math.round(at * size * 100) / 100;
  const turn = Math.round(at * TURN_DEGREES * 100) / 100;
  if (axis === 'x')
    return {
      transform: `translate3d(${shift}px, 0, 0) rotateY(${turn}deg)`,
      origin: at < 0 ? '100% 50%' : '0% 50%',
      shade: Math.abs(at) * TURN_SHADE,
    };
  return {
    transform: `translate3d(0, ${shift}px, 0) rotateX(${turn ? -turn : 0}deg)`,
    origin: at < 0 ? '50% 100%' : '50% 0%',
    shade: Math.abs(at) * TURN_SHADE,
  };
}

/** Whether the page can move it at all (and motion is welcome). */
export const canMove = (
  el: Element | null | undefined,
  still: boolean
): el is HTMLElement =>
  Boolean(el) && !still && typeof (el as HTMLElement).animate === 'function';

/**
 * Moves an element and resolves once it is there (false: another motion took over, or it left the
 * page). Its last frame stays as its style with `keep`; else its own style shows again.
 */
export async function playMotion(
  el: HTMLElement,
  frames: Keyframe[],
  { keep = false, ...timing }: MoveTiming & { keep?: boolean }
): Promise<boolean> {
  const run = el.animate(frames, { fill: 'forwards', ...timing });
  try {
    await run.finished;
  } catch {
    return false;
  }
  if (keep) {
    const last = frames[frames.length - 1];
    for (const [key, value] of Object.entries(last)) {
      if (key === 'offset' || key === 'easing' || key === 'composite') continue;
      (el.style as unknown as Record<string, string>)[key] = String(value);
    }
  }
  run.cancel();
  return true;
}
