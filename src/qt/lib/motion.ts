// Reduce motion: Q-Tube's own setting (Settings) or the system's. Scrolls made by the app jump
// instead of gliding then.

export const reducedMotion = (): boolean => document.documentElement.dataset.motion === 'reduced' || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** How a scroll made by the app moves: a glide, or a jump with Reduce motion on. */
export const scrollMotion = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth');

/** How long the glide back to the top takes. */
const GLIDE_MS = 280;

/** The glide under way: stopped by the next one, or as soon as you scroll, tap or press a key. */
let stopGlide: (() => void) | null = null;

/**
 * Back to the top of a page: a jump to about a screen from the top, then a short glide for the
 * rest (a glide across hundreds of cards stutters on phones). The glide is timed, not left to the
 * browser, so it ends on time on a busy phone too. With Reduce motion, one jump.
 */
export function scrollToTop(el: HTMLElement): void {
  stopGlide?.();
  const from = Math.min(el.scrollTop, el.clientHeight);
  el.scrollTo({ top: reducedMotion() ? 0 : from, behavior: 'instant' });
  if (reducedMotion() || from <= 0) return;
  const start = performance.now();
  let frame = 0;
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const e of events) window.removeEventListener(e, stop, true);
    if (stopGlide === stop) stopGlide = null;
  };
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / GLIDE_MS);
    // Fast first, slowing down at the top.
    el.scrollTo({ top: Math.round(from * (1 - t) ** 3), behavior: 'instant' });
    if (t < 1) frame = requestAnimationFrame(step);
    else stop();
  };
  for (const e of events) window.addEventListener(e, stop, { capture: true, passive: true });
  stopGlide = stop;
  frame = requestAnimationFrame(step);
}
