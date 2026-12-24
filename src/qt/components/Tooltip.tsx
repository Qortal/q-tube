import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayerRoot } from './ui';

// One tooltip layer for the whole app: any element with data-tip="…" gets a tooltip rendered in a
// fixed-position portal, so it is never clipped by scrolling lists or cards. It prefers the side given
// by data-tip-pos (default "top") and flips when there is not enough room. In full screen it goes
// into the full-screen element, the only thing shown then (useLayerRoot in ui.tsx).

type Pos = 'top' | 'bottom' | 'right';
interface Tip {
  text: string;
  rect: DOMRect;
  pos: Pos;
}

const GAP = 8;
const MARGIN = 8;

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [style, setStyle] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const root = useLayerRoot();

  useEffect(() => {
    let current: Element | null = null;
    let timer = 0;
    // A tip whose words change while it shows (a button that says what it has just done, and keeps
    // the focus) shows the new words.
    const words = new MutationObserver(() => {
      const text = current?.getAttribute('data-tip');
      if (!text) return hide();
      setTip((t) => (t && t.text !== text ? { ...t, text } : t));
    });
    const hide = () => {
      current = null;
      words.disconnect();
      window.clearTimeout(timer);
      setTip(null);
    };
    const show = (el: Element, delay: number) => {
      const text = el.getAttribute('data-tip');
      if (!text) return hide();
      current = el;
      words.disconnect();
      words.observe(el, { attributes: true, attributeFilter: ['data-tip'] });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (current !== el || !el.isConnected) return;
        setStyle(null);
        // The words as they are by now: the element may have changed them as the pointer came.
        setTip({ text: el.getAttribute('data-tip') || text, rect: el.getBoundingClientRect(), pos: (el.getAttribute('data-tip-pos') as Pos) || 'top' });
      }, delay);
    };
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
      if (el === current) return;
      if (el) show(el, current ? 60 : 380);
      else hide();
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      const el = t?.closest?.('[data-tip]');
      if (el && t?.matches(':focus-visible')) show(el, 0);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    // Only what moves the element: a row elsewhere may turn by itself.
    const onScroll = (e: Event) => {
      if (current && e.target instanceof Node && !e.target.contains(current)) return;
      hide();
    };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    // The hovered element can disappear (menu closed, route change) without a pointer event.
    const watch = window.setInterval(() => current && !current.isConnected && hide(), 400);
    return () => {
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
      window.clearInterval(watch);
      window.clearTimeout(timer);
      words.disconnect();
    };
  }, []);

  // Measure, then place: preferred side first, flip if it would leave the window, clamp to the edges.
  useLayoutEffect(() => {
    if (!tip || !box.current) return;
    const { width: w, height: h } = box.current.getBoundingClientRect();
    const r = tip.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (tip.pos === 'right') {
      left = r.right + GAP + 2;
      if (left + w > vw - MARGIN) left = r.left - GAP - 2 - w;
      top = r.top + r.height / 2 - h / 2;
    } else {
      left = r.left + r.width / 2 - w / 2;
      const above = r.top - GAP - h;
      const below = r.bottom + GAP;
      const preferBelow = tip.pos === 'bottom';
      top = preferBelow ? (below + h <= vh - MARGIN ? below : above) : above >= MARGIN ? above : below;
    }
    left = Math.max(MARGIN, Math.min(left, vw - w - MARGIN));
    top = Math.max(MARGIN, Math.min(top, vh - h - MARGIN));
    setStyle({ left, top });
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={box} className="tooltip" role="tooltip" style={style ? { left: style.left, top: style.top } : { left: -9999, top: -9999, visibility: 'hidden' }}>
      {tip.text}
    </div>,
    root,
  );
}
