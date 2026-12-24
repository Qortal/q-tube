// The way back after a jump on the timeline (QPlayer.tsx): remembers where the video was playing
// when the viewer jumps away, often by accident, for 30 s of playback. Plain state, no DOM, no
// clocks: time is counted in seconds the video really played, so pausing, waiting for data and
// the playback speed need no special care.
//
// Two places are kept apart. `place` is the marked one, shown on the timeline: the last place
// that had settled (played for 3 s). `saved()` is the one worth saving as "resume here": it stays
// at the old place until the new one has settled, so a slip never overwrites it.

/** Seconds of playing after which a place counts as "where you were". */
export const SETTLE = 3;
/** Seconds of playing the marker stays. */
export const LIFE = 30;
/** Jumping on from a new place that played for less than this is still looking for the right spot. */
export const HUNT = 10;
/** A jump counts from this many seconds on. */
export const FAR = 5;
/** Small moves (arrow keys, double taps) count once they add up to this many seconds. */
export const STEPS_FAR = 30;
/** Back at the old place: this many seconds around it. */
export const NEAR = 2;
/** Going back starts this many seconds before the old place. */
export const LEAD = 1;

export interface ReturnPoint {
  /** The marked place, or null. */
  readonly place: number | null;
  /** Where the video was last known to be. */
  readonly at: number;
  /** The video plays and has come to `t` (call it on every time update). */
  tick(t: number, rate?: number): void;
  /**
   * The viewer holds the timeline. `live`: the video follows the pointer (a mouse), so time
   * updates mean nothing until it lets go. Otherwise the video plays on meanwhile (a finger).
   */
  hold(live: boolean): void;
  /** Let go without a jump. */
  release(): void;
  /** The place a jump from here would leave marked: shown while the viewer still drags. */
  origin(): number | null;
  /** The viewer jumped to `to`. `step`: one of the small moves that only count together. */
  jump(to: number, step?: boolean): void;
  /** The video moved without the viewer jumping: resuming, starting over, the player recovering. */
  moved(to: number): void;
  /** Where going back leads, or null: the marked place, or after a slip the last place saved. */
  way(): number | null;
  /** Go back: the place to play from, or null. The marker is used up. */
  back(): number | null;
  /** The place to save when the video is at `t`. */
  saved(t: number): number;
  /** The video ended. True when the viewer only just jumped there: a slip, not a video watched. */
  ended(): boolean;
  /** Another video: forget everything. */
  reset(): void;
}

export function createReturnPoint(): ReturnPoint {
  let at = 0;
  // Seconds played since the last jump, and whether that (or going back) settled the place.
  let played = 0;
  let settled = false;
  let mark: { place: number; left: number } | null = null;
  // The last place worth saving, while the viewer is at a new one that has not settled.
  let keep: number | null = null;
  // Small moves in a row: where the first one started, and the seconds played since the last one.
  let steps: { from: number; settled: boolean; calm: number } | null = null;
  let held: { live: boolean } | null = null;

  const near = (t: number) => mark != null && Math.abs(t - mark.place) <= NEAR;
  /** Still looking for the right spot: the marked place stays the one to go back to. */
  const hunting = () => mark != null && (!settled || played < HUNT);
  /** Back where the viewer was: that place had settled already. */
  const home = () => {
    mark = null;
    keep = null;
    steps = null;
    settled = true;
    played = SETTLE;
  };

  return {
    get place() {
      return mark ? mark.place : null;
    },
    get at() {
      return at;
    },
    tick(t, rate = 1) {
      if (held?.live) return;
      const was = at;
      at = t;
      if (t <= was) return;
      const s = (t - was) / (rate > 0 ? rate : 1);
      played += s;
      if (steps && (steps.calm += s) >= SETTLE) steps = null;
      if (!settled && played >= SETTLE) {
        settled = true;
        keep = null;
      }
      if (!mark) return;
      if (near(t) || (was < mark.place && t > mark.place)) return home();
      if (!held && (mark.left -= s) <= 0) mark = null;
    },
    hold(live) {
      held = { live };
    },
    release() {
      held = null;
    },
    origin() {
      if (mark && hunting()) return mark.place;
      return settled ? at : null;
    },
    jump(to, step = false) {
      held = null;
      const from = at;
      at = to;
      if (near(to)) return home();
      let origin = from;
      let known = settled;
      if (step || Math.abs(to - from) < FAR) {
        steps ??= { from, settled, calm: 0 };
        steps.calm = 0;
        origin = steps.from;
        known = steps.settled;
        if (Math.abs(to - origin) < STEPS_FAR) {
          if (!settled) played = 0;
          return;
        }
      } else steps = null;
      if (mark && hunting()) mark.left = LIFE;
      else mark = known ? { place: origin, left: LIFE } : null;
      keep ??= origin;
      settled = false;
      played = 0;
    },
    moved(to) {
      held = null;
      at = to;
      if (near(to)) return home();
      steps = null;
      settled = false;
      played = 0;
    },
    way() {
      return mark ? mark.place : keep != null && keep >= FAR ? keep : null;
    },
    back() {
      const place = this.way();
      if (place == null) return null;
      home();
      at = Math.max(0, place - LEAD);
      return at;
    },
    saved(t) {
      return keep ?? (held?.live ? at : t);
    },
    ended() {
      held = null;
      if (keep != null) return true;
      mark = null;
      steps = null;
      settled = false;
      played = 0;
      return false;
    },
    reset() {
      at = 0;
      played = 0;
      settled = false;
      mark = keep = steps = held = null;
    },
  };
}

// ------------------------------------------------------------------ the pointer on the seek bar

/** How close to the old place (in pixels) a drag catches on it, and how far it must have been. */
export const CATCH = { finger: 10, mouse: 6 };
export const LEAVE = { finger: 24, mouse: 16 };

/**
 * What a finger that went down on the seek bar is doing, from how far it has moved: a page scroll
 * (mostly up or down), a scrub along the bar, or not clear yet. Once it scrubs it stays a scrub.
 */
export function fingerIntent(dx: number, dy: number): 'scroll' | 'scrub' | null {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (y > 12 && y >= 2 * x) return 'scroll';
  return x >= 8 ? 'scrub' : null;
}
