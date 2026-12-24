import clsx from 'clsx';
import { Undo2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { duration as fmt } from '../lib/format';
import '../styles/return-marker.css';

// What shows of the way back after a jump (lib/returnPoint.ts, QPlayer.tsx): a thin mark on the
// timeline at the old place and a small button above it, and on the end screen a button.

/** On a touch screen: how far from the middle of the picture a tap still means play or pause, and
 *  how far the button's tap area reaches past its sides (return-marker.css). In pixels. */
const MIDDLE = 52;
const SIDE = 6;

const clock = (s: number) => fmt(Math.max(0, Math.floor(s))) || '0:00';

/** The last value that was not null, so a mark keeps its place while it fades out. */
function useLast(value: number | null): number | null {
  const [last, setLast] = useState(value);
  if (value != null && value !== last) setLast(value);
  return value ?? last;
}

/** The mark on the timeline. Goes into the seek bar. */
export function ReturnTick({ at, dur }: { at: number | null; dur: number }) {
  const place = useLast(at);
  if (place == null || !dur) return null;
  return <i className={clsx('qp-was', at != null && 'on')} style={{ left: `${Math.min(100, (place / dur) * 100)}%` }} />;
}

/**
 * The button above the mark. Goes right after the seek bar. `away`: hidden for now (a drag, an
 * open menu, the end screen). `preview`: the seek preview on show, its middle and half its width
 * in pixels along the bar: the button steps aside for it.
 */
export function ReturnButton({ at, dur, away, preview, onBack }: { at: number | null; dur: number; away: boolean; preview: { x: number; half: number } | null; onBack: () => void }) {
  const place = useLast(at);
  const line = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ x: 0, half: 0 });

  // Above the mark, inside the player. On a touch screen a tap in the middle of the picture plays
  // and pauses, which on a phone held upright reaches down to here: the button goes beside it.
  useLayoutEffect(() => {
    const l = line.current;
    const b = btn.current;
    if (!l || !b || place == null || !dur) return;
    const put = () => {
      const w = l.clientWidth;
      const half = b.offsetWidth / 2;
      const within = (n: number) => Math.min(Math.max(n, half), Math.max(half, w - half));
      let x = within((place / dur) * w);
      const player = l.closest('.qplayer')?.getBoundingClientRect();
      if (player && window.matchMedia('(hover: none), (pointer: coarse)').matches) {
        const r = b.getBoundingClientRect();
        const mid = player.left + player.width / 2 - l.getBoundingClientRect().left;
        const clear = MIDDLE + SIDE + half;
        if (r.top < player.top + player.height / 2 + MIDDLE && Math.abs(x - mid) < clear) x = within(x < mid ? mid - clear : mid + clear);
      }
      setPos((p) => (p.x === x && p.half === half ? p : { x, half }));
    };
    put();
    const ro = new ResizeObserver(put);
    ro.observe(l);
    return () => ro.disconnect();
  }, [place, dur]);

  if (place == null || !dur) return null;
  const on = at != null && !away && !(preview && Math.abs(preview.x - pos.x) < preview.half + pos.half + 4);
  return (
    <div ref={line} className={clsx('qp-way', on && 'on')}>
      <button ref={btn} type="button" className="qp-back" style={{ left: pos.x }} onClick={onBack} aria-label={`Go back to ${clock(place)}`} aria-keyshortcuts="Control+Z Meta+Z" data-tip="Back to where you were (Ctrl+Z)">
        <Undo2 />
        {clock(place)}
      </button>
    </div>
  );
}

/** On the end screen, when the viewer slipped to the end: the way back comes first. */
export function BackTo({ at, onBack }: { at: number; onBack: () => void }) {
  return (
    <button type="button" className={clsx('qp-chip primary qp-backto', at >= 3600 && 'long')} onClick={onBack}>
      <Undo2 /> Back to {clock(at)}
    </button>
  );
}
