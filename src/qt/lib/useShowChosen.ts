import { useLayoutEffect, type RefObject } from 'react';

/** Keeps the chosen chip of a row that scrolls sideways in view (a link can open the last of them). */
export function useShowChosen(
  row: RefObject<HTMLElement | null>,
  chosen: string
): void {
  useLayoutEffect(() => {
    const el = row.current;
    const on = el?.querySelector('[aria-pressed="true"]');
    if (!el || !on) return;
    const [a, b] = [el.getBoundingClientRect(), on.getBoundingClientRect()];
    if (b.left < a.left || b.right > a.right)
      el.scrollTo({
        left: el.scrollLeft + b.left - a.left - (a.width - b.width) / 2,
      });
  }, [row, chosen]);
}
