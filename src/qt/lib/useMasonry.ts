import { useCallback } from 'react';
import { packMasonry } from './masonry';

/** How far a card's column may run below the shortest before a new packing moves the card. */
const SLACK = 40;

/**
 * A card's height as laid out, not as drawn: on a phone the drag down to minimize scales the page,
 * and heights taken then would stay once it springs back (nothing changes size then, so nothing
 * packs again). Not rounded either, so a long column does not drift by whole pixels.
 */
const heightOf = (c: HTMLElement) =>
  parseFloat(getComputedStyle(c).height) || c.offsetHeight;

/**
 * A ref for a list whose children are laid out in columns (lib/masonry.ts). The list gets
 * `is-packed`: its CSS then places the children absolutely and sets their width and the number of
 * columns (`--cols`, from the list's width); here each child gets its column and top, and the list
 * its height. Packed again before the next paint whenever a child changes size (a reply opens, a
 * font loads, the width changes the columns) or children come and go. While the user is in the
 * list (the mouse over it, or the focus in it, as while writing a reply) the cards keep their
 * columns and only close up, so nothing moves sideways under the eye; once they leave it is packed
 * afresh. Without ResizeObserver the list keeps its CSS grid.
 */
export function useMasonry<T extends HTMLElement>(): (
  el: T | null
) => (() => void) | undefined {
  return useCallback((list: T | null) => {
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const colOf = new WeakMap<Element, number>();
    let cols = 0;
    let hover = false;
    const place = () => {
      const cards = Array.from(list.children) as HTMLElement[];
      const cs = getComputedStyle(list);
      const n = Math.max(1, parseInt(cs.getPropertyValue('--cols'), 10) || 1);
      const gap = parseFloat(cs.columnGap) || 0;
      const width = (list.clientWidth - gap * (n - 1)) / n;
      const heights = cards.map(heightOf);
      const prev = n === cols ? cards.map((c) => colOf.get(c) ?? -1) : null;
      const held = hover || list.contains(document.activeElement);
      const { col, top, height } = packMasonry(
        heights,
        n,
        gap,
        prev,
        held ? Infinity : SLACK
      );
      cols = n;
      cards.forEach((c, i) => {
        colOf.set(c, col[i]);
        // Moving a card does not change its size, so this sets nothing off again.
        c.style.left = `${col[i] * (width + gap)}px`;
        c.style.top = `${top[i]}px`;
      });
      list.style.height = `${height}px`;
    };
    // Called after layout and before paint, so a card that grew never shows over the next one.
    const sizes = new ResizeObserver(place);
    const kids = new MutationObserver((changes) => {
      for (const ch of changes) {
        ch.addedNodes.forEach((x) => x instanceof Element && sizes.observe(x));
        ch.removedNodes.forEach(
          (x) => x instanceof Element && sizes.unobserve(x)
        );
      }
      place();
    });
    list.classList.add('is-packed');
    Array.from(list.children).forEach((c) => sizes.observe(c));
    kids.observe(list, { childList: true });
    place();
    const enter = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') hover = true;
    };
    const leave = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      hover = false;
      place();
    };
    // Focus has moved on by the next frame (a reply sent or closed, or the user tabbed away).
    const blur = () => requestAnimationFrame(() => list.isConnected && place());
    list.addEventListener('pointerenter', enter);
    list.addEventListener('pointerleave', leave);
    list.addEventListener('focusout', blur);
    return () => {
      sizes.disconnect();
      kids.disconnect();
      list.removeEventListener('pointerenter', enter);
      list.removeEventListener('pointerleave', leave);
      list.removeEventListener('focusout', blur);
      list.classList.remove('is-packed');
      list.style.height = '';
    };
  }, []);
}
