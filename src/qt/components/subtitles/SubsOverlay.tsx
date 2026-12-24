import clsx from 'clsx';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { Cue } from '../../lib/subtitles/cues';
import { SIZE_SCALE, type SubsBg, type SubsColor, type SubsSize } from '../../lib/subtitles/prefs';

export interface OverlayHandle {
  /** Show these cues now (an empty list clears the lines). */
  show(cues: Cue[]): void;
}

const MAX_LINES = 3;

/**
 * Lines of text built with createElement only: text nodes, span, i, b, u and br. No markup from a
 * subtitle file ever reaches the page as HTML.
 */
function fill(el: HTMLElement | null, cues: Cue[]): void {
  if (!el) return;
  el.replaceChildren();
  let lines = 0;
  for (const c of cues) {
    if (lines >= MAX_LINES) break;
    const block = document.createElement('span');
    block.className = 'qp-subs-cue';
    const text = document.createElement('span');
    text.className = 'qp-subs-text';
    if (c.align) block.classList.add(`qp-subs-${c.align}`);
    c.lines.forEach((line) => {
      if (lines >= MAX_LINES) return;
      if (text.childNodes.length) text.appendChild(document.createElement('br'));
      const ln = document.createElement('span');
      ln.className = 'qp-subs-line';
      for (const s of line) {
        let node: Node = document.createTextNode(s.text);
        for (const tag of ['u', 'b', 'i'] as const) {
          if (!s[tag]) continue;
          const wrap = document.createElement(tag);
          wrap.appendChild(node);
          node = wrap;
        }
        ln.appendChild(node);
      }
      text.appendChild(ln);
      lines++;
    });
    block.appendChild(text);
    el.appendChild(block);
  }
}

/** The subtitle lines over the video: at the bottom (above the controls while they show) and, for top cues, at the top. */
export const SubsOverlay = forwardRef<OverlayHandle, { lang?: string; dir: 'ltr' | 'rtl'; size: SubsSize; bg: SubsBg; color: SubsColor; hidden?: boolean }>(function SubsOverlay(p, ref) {
  const bottom = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      show(cues: Cue[]) {
        fill(
          bottom.current,
          cues.filter((c) => !c.top),
        );
        fill(
          top.current,
          cues.filter((c) => c.top),
        );
      },
    }),
    [],
  );
  const cls = clsx('qp-subs', `qp-subs-bg-${p.bg}`, p.color === 'yellow' && 'qp-subs-yellow', p.hidden && 'qp-subs-hidden');
  const style = { ['--qp-subs-scale' as string]: String(SIZE_SCALE[p.size]) };
  return (
    <>
      <div ref={bottom} className={cls} lang={p.lang} dir={p.dir} style={style} />
      <div ref={top} className={clsx(cls, 'qp-subs-at-top')} lang={p.lang} dir={p.dir} style={style} />
    </>
  );
});
