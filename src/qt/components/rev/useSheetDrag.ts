// Dragging the sheet over a Rev down to put it away, as in Torq: under a finger the whole sheet
// comes along once its list is at its top, also partway through one drag; with a mouse, its head.
import {
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  EASE_OUT,
  playMotion,
  releaseSpeed,
  sheetGoes,
  sheetPlace,
  type MoveSample,
} from '../../lib/revMotion.ts';

/** A finger moves this far before it scrolls the list or moves the sheet (px). */
const SLOP = 6;

/** A finger on the sheet. */
interface Drag {
  id: number;
  x: number;
  y: number;
  /** Where the sheet took over. */
  base: number;
  lastY: number;
  /** The list, when it came down on it. */
  list: HTMLElement | null;
  mode: 'open' | 'list' | 'sheet';
  /** The sheet took over from the list on the way. */
  taken: boolean;
  offset: number;
  samples: MoveSample[];
}

/** `t`: when it was made, not handled (a busy page hands moves over late). */
const samplesWith = (
  samples: MoveSample[],
  y: number,
  t: number
): MoveSample[] => [...samples.slice(-10), { x: 0, y, t }];

const place = (el: HTMLElement, transform: string) => {
  el.style.transform = transform;
};

/**
 * `onAway` puts the sheet away from `offset` px below its place at the finger's speed (px a ms).
 * Gives what its head needs for the mouse.
 */
export function useSheetDrag(
  sheet: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  onAway: (offset: number, speed: number) => void
) {
  const away = useRef(onAway);
  useEffect(() => {
    away.current = onAway;
  });
  const touch = useRef<Drag | null>(null);
  const grip = useRef<{
    id: number;
    y: number;
    offset: number;
    samples: MoveSample[];
  } | null>(null);

  const moveTo = (offset: number) => {
    const el = sheet.current;
    if (!el) return;
    // The finger takes it from any motion under way.
    for (const a of el.getAnimations()) a.cancel();
    place(el, `translateY(${offset}px)`);
  };
  const back = (offset: number) => {
    const el = sheet.current;
    if (!el) return;
    place(el, '');
    void playMotion(
      el,
      [
        { transform: `translateY(${offset}px)` },
        { transform: 'translateY(0)' },
      ],
      { duration: 300, easing: EASE_OUT }
    );
  };
  const letGo = (offset: number, samples: MoveSample[], at: number) => {
    const { vy } = releaseSpeed(samples, at);
    if (sheetGoes(offset, vy)) away.current(offset, vy);
    else back(offset);
  };
  const act = useRef({ moveTo, back, letGo });
  useEffect(() => {
    act.current = { moveTo, back, letGo };
  });

  // Touch events, since only a touchmove can stop the list from scrolling.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    // The rest of a touch goes to what it began on, also once that has left the page (a sent
    // reply's row that was replaced): the drag listens there.
    let held: HTMLElement | SVGElement | null = null;
    const find = (touches: TouchList) =>
      Array.from(touches).find((t) => t.identifier === touch.current?.id);

    const onMove = (e: Event) => {
      const drag = touch.current;
      const at = find((e as TouchEvent).touches);
      if (!drag || !at) return;
      const down = at.clientY > drag.lastY;
      drag.lastY = at.clientY;
      if (drag.mode === 'open') {
        const dx = at.clientX - drag.x;
        const dy = at.clientY - drag.y;
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        // Sideways it is left to what is under it.
        if (Math.abs(dx) > Math.abs(dy)) return void release();
        // Up, or down while the list is not at its top, the list scrolls.
        drag.mode =
          drag.list && (dy < 0 || drag.list.scrollTop > 0) ? 'list' : 'sheet';
      } else if (drag.mode === 'list') {
        if (!down || !drag.list || drag.list.scrollTop > 0) return;
        // The list has come to its top: the sheet goes on from here.
        drag.mode = 'sheet';
        drag.taken = true;
        drag.base = at.clientY;
      }
      if (drag.mode !== 'sheet') return;
      const pulled = at.clientY - drag.base;
      if (drag.taken && drag.list) {
        if (pulled < 0) {
          // Back above where it took over: the list scrolls again.
          drag.mode = 'list';
          drag.taken = false;
          drag.samples = [];
          el.style.transform = '';
          return;
        }
        // The list's own scroll is still under way.
        drag.list.scrollTop = 0;
      }
      if (e.cancelable) e.preventDefault();
      drag.offset = sheetPlace(pulled);
      drag.samples = samplesWith(drag.samples, at.clientY, e.timeStamp);
      act.current.moveTo(drag.offset);
    };
    const onEnd = (e: Event) => {
      if (!find((e as TouchEvent).changedTouches)) return;
      const drag = release();
      if (drag?.mode === 'sheet')
        act.current.letGo(drag.offset, drag.samples, e.timeStamp);
    };
    const onCancel = (e: Event) => {
      if (find((e as TouchEvent).changedTouches)) drop();
    };
    const release = () => {
      const drag = touch.current;
      touch.current = null;
      held?.removeEventListener('touchmove', onMove);
      held?.removeEventListener('touchend', onEnd);
      held?.removeEventListener('touchcancel', onCancel);
      held = null;
      return drag;
    };
    const drop = () => {
      const drag = release();
      if (drag?.mode === 'sheet') act.current.back(drag.offset);
    };
    const onStart = (e: TouchEvent) => {
      grip.current = null;
      // A second finger puts it back.
      drop();
      const on = e.target;
      if (
        e.touches.length !== 1 ||
        !(on instanceof HTMLElement || on instanceof SVGElement) ||
        // In the box a drag selects words.
        on.closest('textarea')
      )
        return;
      const at = e.touches[0];
      touch.current = {
        id: at.identifier,
        x: at.clientX,
        y: at.clientY,
        base: at.clientY,
        lastY: at.clientY,
        list: list.current?.contains(on) ? list.current : null,
        mode: 'open',
        taken: false,
        offset: 0,
        samples: [],
      };
      held = on;
      held.addEventListener('touchmove', onMove, { passive: false });
      held.addEventListener('touchend', onEnd);
      held.addEventListener('touchcancel', onCancel);
    };
    // A browser lets a touchmove stop the scroll only when the touch began over a listener that
    // may: the sheet keeps one.
    const may = () => undefined;
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', may, { passive: false });
    return () => {
      release();
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', may);
    };
  }, [sheet, list]);

  const onGripUp = (e: ReactPointerEvent) => {
    const drag = grip.current;
    grip.current = null;
    if (drag?.id === e.pointerId)
      act.current.letGo(drag.offset, drag.samples, e.timeStamp);
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if ((e.target as Element).closest('button') || touch.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      grip.current = {
        id: e.pointerId,
        y: e.clientY,
        offset: 0,
        samples: samplesWith([], e.clientY, e.timeStamp),
      };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const drag = grip.current;
      if (drag?.id !== e.pointerId) return;
      drag.offset = sheetPlace(e.clientY - drag.y);
      drag.samples = samplesWith(drag.samples, e.clientY, e.timeStamp);
      act.current.moveTo(drag.offset);
    },
    onPointerUp: onGripUp,
    onPointerCancel: onGripUp,
  };
}
