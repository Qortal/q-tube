import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether the element's text runs past `lines` lines at its width now: measured, not counted in
 * characters, so it follows the width (rotation, the GO frame, the side bar), the look's font and
 * the text's own line breaks. The element may be folded with -webkit-line-clamp meanwhile:
 * scrollHeight still holds every line, so folding and opening do not change the answer. `key` is
 * the text: a new text is measured again (false until it is).
 */
export function useRunsPast(ref: RefObject<HTMLElement | null>, lines: number, key: unknown): boolean {
  const [past, setPast] = useState<{ key: unknown; value: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const check = () => {
      if (!live) return;
      const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
      // Half a line of slack: an emoji or a fallback font can make a line a pixel or two taller.
      const value = el.scrollHeight > line * (lines + 0.5);
      setPast((p) => (p && p.key === key && p.value === value ? p : { key, value }));
    };
    // Measured now, before the first paint (a state change in a layout effect renders again at
    // once), so a long text never shows unfolded first.
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // The look's web font can wrap the text again once it has loaded.
    void document.fonts?.ready.then(check);
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [ref, lines, key]);
  return past !== null && past.key === key ? past.value : false;
}
