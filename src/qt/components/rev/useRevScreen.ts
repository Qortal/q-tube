// What the Rev viewer knows of the screen: whether it shows at all, and how tall it is without a
// phone's keyboard.
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether Q-Tube is on screen: not while the app or the window is in the background, nor while
 * `el` has no place on screen. Hub puts a tab that is not in front away with display:none, and the
 * page in it is not told: only an IntersectionObserver notices. What is drawn over `el` does not
 * count, so it goes by something that never moves.
 */
export function useShownNow(el: Element | null): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  // Taken as in view until told otherwise.
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const onChange = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  useEffect(() => {
    if (!el || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver((all) => {
      const last = all[all.length - 1];
      if (last) setInView(last.isIntersecting);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      setInView(true);
    };
  }, [el]);
  return !hidden && inView;
}

/** How long a phone's keyboard takes to go once nothing is typed any more. */
const KEYBOARD_MS = 800;
const typing = () => {
  const el = document.activeElement;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
};

/**
 * A phone's window shrinks while its keyboard is up. This keeps an element (placed over all of its
 * parent) as tall as the parent was before, so the Rev under the replies does not shrink and grow
 * back. A real change, as the phone being turned, still changes it.
 */
export function useSteadyHeight(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    let width = box.clientWidth;
    let height = box.clientHeight;
    let steady = height;
    let timer = 0;
    const apply = () => {
      el.style.bottom = 'auto';
      el.style.height = `${steady}px`;
    };
    const measure = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (w !== width || h >= steady || (h < height && !typing())) steady = h;
      width = w;
      height = h;
      apply();
    };
    // The keyboard is on its way down, and the window grows back. If it has not by then, it is
    // smaller for good.
    const onOut = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (typing()) return;
        height = box.clientHeight;
        width = box.clientWidth;
        if (height >= steady) return;
        steady = height;
        apply();
      }, KEYBOARD_MS);
    };
    apply();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    document.addEventListener('focusout', onOut);
    return () => {
      watch.disconnect();
      document.removeEventListener('focusout', onOut);
      window.clearTimeout(timer);
      el.style.bottom = '';
      el.style.height = '';
    };
  }, [ref]);
}
