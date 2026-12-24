// Hold the left mouse button on a sideways row (shelves, Revs, Super Likes, chips, …) and drag to
// scroll it. One set of listeners on `window` serves every row, including rows that mount later,
// so no component needs its own handler. Touch and pen are left alone: they scroll natively.

/** Pixels the mouse must move sideways before a press becomes a drag (a smaller move stays a click). */
const THRESHOLD = 6;
const CLS = 'qt-dragging';
/** A press inside these never starts a drag: text fields keep selecting, the player keeps seeking. */
const EXCLUDED = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="slider"], .qplayer, .qp-bar, .qp-controls, [data-no-drag]';

/**
 * The innermost element around `target` that scrolls sideways, or null. An element that also
 * scrolls up and down (a dialog body) is not a row, so it gives null as well.
 */
function sidewaysRow(target: EventTarget | null): HTMLElement | null {
  // A drag of selected text starts on the text node itself.
  const start = target instanceof Text ? target.parentElement : target;
  if (!(start instanceof Element) || start.closest(EXCLUDED)) return null;
  for (let el: Element | null = start; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (!(el instanceof HTMLElement) || el.scrollWidth <= el.clientWidth + 1) continue;
    const cs = getComputedStyle(el);
    if (cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') continue;
    const vertical = el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== 'hidden' && cs.overflowY !== 'clip';
    return vertical ? null : el;
  }
  return null;
}

type Press = { el: HTMLElement; id: number; x0: number; y0: number; left0: number; dragging: boolean; snap: string; behavior: string };

/** Installs mouse drag scrolling for the whole page. Returns the function that removes it. */
export function installDragScroll(): () => void {
  let press: Press | null = null;
  // The last press was the left mouse button: only then is a native link drag blocked.
  let mousePress = false;
  // Puts back a row's own snap and scroll behaviour (pending until the next frame).
  let restore: (() => void) | null = null;
  let restoreFrame = 0;

  const restoreNow = () => {
    cancelAnimationFrame(restoreFrame);
    restore?.();
    restore = null;
  };

  // The click that follows a drag must not open the card or press the button under the mouse.
  const swallowClick = () => {
    const stop = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
  };

  const end = (swallow: boolean) => {
    const p = press;
    press = null;
    if (!p?.dragging) return;
    try {
      if (p.el.hasPointerCapture(p.id)) p.el.releasePointerCapture(p.id);
    } catch {
      // The pointer is already gone.
    }
    document.documentElement.classList.remove(CLS);
    // One frame later, so the browser then snaps the row to the nearest item.
    restore = () => {
      p.el.style.scrollSnapType = p.snap;
      p.el.style.scrollBehavior = p.behavior;
    };
    restoreFrame = requestAnimationFrame(restoreNow);
    if (swallow) swallowClick();
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') {
      mousePress = false;
      return;
    }
    // A new press while one is still open: its release happened outside the page.
    if (press) end(false);
    mousePress = e.button === 0;
    if (!mousePress) return;
    const el = sidewaysRow(e.target);
    // No capture and no preventDefault yet: focus and a plain click keep working.
    if (el) press = { el, id: e.pointerId, x0: e.clientX, y0: e.clientY, left0: el.scrollLeft, dragging: false, snap: '', behavior: '' };
  };

  const onMove = (e: PointerEvent) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    // The button came up outside the page before the drag started.
    if (!(e.buttons & 1)) return end(false);
    const dx = e.clientX - p.x0;
    if (!p.dragging) {
      if (Math.abs(dx) < THRESHOLD) return;
      // Mostly up or down: the user means something else (select text, scroll the page).
      if (Math.abs(e.clientY - p.y0) > Math.abs(dx)) {
        press = null;
        return;
      }
      restoreNow();
      p.dragging = true;
      try {
        p.el.setPointerCapture(p.id);
      } catch {
        // Not capturable (the pointer already ended); the window listeners still follow it.
      }
      p.snap = p.el.style.scrollSnapType;
      p.behavior = p.el.style.scrollBehavior;
      p.el.style.scrollSnapType = 'none';
      p.el.style.scrollBehavior = 'auto';
      document.documentElement.classList.add(CLS);
      // A text selection may have started before the threshold.
      getSelection()?.removeAllRanges();
    }
    p.el.scrollLeft = p.left0 - dx;
    e.preventDefault();
  };

  const onUp = (e: PointerEvent) => {
    if (press && e.pointerId === press.id) end(true);
  };

  // Links in a row would otherwise start a native link drag and stop the scroll.
  const onDragStart = (e: DragEvent) => {
    if (mousePress && sidewaysRow(e.target)) e.preventDefault();
  };

  const opts = { capture: true };
  window.addEventListener('pointerdown', onDown, opts);
  window.addEventListener('pointermove', onMove, opts);
  window.addEventListener('pointerup', onUp, opts);
  window.addEventListener('pointercancel', onUp, opts);
  window.addEventListener('dragstart', onDragStart, opts);
  return () => {
    end(false);
    restoreNow();
    window.removeEventListener('pointerdown', onDown, opts);
    window.removeEventListener('pointermove', onMove, opts);
    window.removeEventListener('pointerup', onUp, opts);
    window.removeEventListener('pointercancel', onUp, opts);
    window.removeEventListener('dragstart', onDragStart, opts);
  };
}
