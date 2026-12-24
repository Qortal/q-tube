// One step per mouse-wheel gesture, for the Rev viewer (components/rev/RevViewer.tsx). Pure
// (scripts/test-rev-stories.mjs tests it).

export interface WheelSteps {
  /**
   * A wheel event's vertical move (pixels) and when it was made (the event's timeStamp; now when
   * not given): 1 or -1 for a step, 0 when it is part of one taken.
   */
  (deltaY: number, at?: number): -1 | 0 | 1;
}

/**
 * One step per wheel gesture, however many events it sends: a mouse wheel turned on, or a touch
 * pad's swipe with its long tail of slowing events, moves on once. The step comes once the
 * gesture has moved `minMove` pixels (a gentle touch pad sends small moves). A gesture ends after
 * `gapMs` without an event; a new push during the tail (a clearly larger move, `minMs` after the
 * step) starts another one.
 */
export function wheelSteps(
  o: {
    now?: () => number;
    gapMs?: number;
    minMs?: number;
    minMove?: number;
  } = {}
): WheelSteps {
  const now = o.now ?? (() => performance.now());
  const gapMs = o.gapMs ?? 200;
  const minMs = o.minMs ?? 400;
  const minMove = o.minMove ?? 25;
  let last = -Infinity;
  let lastAbs = 0;
  let stepAt = -Infinity;
  let moved = 0;
  let stepped = false;
  return (deltaY: number, at?: number) => {
    const t = at ?? now();
    const abs = Math.abs(deltaY);
    const quiet = t - last > gapMs;
    const push =
      stepped && t - stepAt > minMs && abs > lastAbs * 1.5 && abs >= 20;
    last = t;
    lastAbs = abs;
    if (quiet || push) {
      moved = 0;
      stepped = false;
    }
    if (stepped) return 0;
    moved += deltaY;
    if (Math.abs(moved) < minMove) return 0;
    const dir = moved > 0 ? 1 : -1;
    stepped = true;
    stepAt = t;
    moved = 0;
    return dir;
  };
}
