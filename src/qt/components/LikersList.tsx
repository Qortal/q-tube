// The people who liked a video, or paid to Super Like it, each a link to their channel: as a card
// beside what was hovered or focused, and as a sheet from the bottom on phones. Loaded on first use
// (Likers.tsx).
import clsx from 'clsx';
import { ThumbsUp, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { plainMentions } from '../lib/appLinks.ts';
import { num, qortShort } from '../lib/format';
import { useHiddenKeys } from '../lib/hidden';
import { hostTop } from '../lib/hostBars';
import { isHiddenName } from '../lib/hiddenNames.ts';
import { swallowLift, useLikerRows, type Gift, type LikerRow, type LikersCardControl } from '../lib/likers';
import { useSession } from '../lib/queries';
import { channelPath, Link, useRoute } from '../lib/router';
import { useLayer } from '../lib/store';
import type { Liker } from '../lib/types';
import { Avatar, IconButton, Skeleton, useLayerRoot } from './ui';
import '../styles/likers-list.css';

/** Rows drawn at first, and added each time the end comes near. */
const STEP = 60;

/** Who is listed: the likes (undefined while they load), or the Super Likes (null while they load). */
export interface Who {
  likers?: Liker[];
  gifts?: Gift[] | null;
  /** In the heading, instead of the thumb. */
  icon?: ReactNode;
}

/** One row per person with all they sent: the most QORT first, then the newest. Not channels you hid. */
function useGiftRows(gifts: Who['gifts']): LikerRow[] {
  const session = useSession();
  const hide = useHiddenKeys();
  return useMemo(() => {
    const mine = new Set(session?.names.map((n) => n.toLowerCase()));
    const seen = new Set<string>();
    const people = new Map<string, LikerRow & { amount: number }>();
    for (const g of [...(gifts ?? [])].sort((a, b) => b.created - a.created)) {
      // Each payment counts once.
      if (!g.signature || seen.has(g.signature) || isHiddenName(hide, g.name)) continue;
      seen.add(g.signature);
      const key = g.name.toLowerCase();
      const p = people.get(key);
      const tip = g.kind === 'tip';
      const said = g.comment.replace(/\s+/g, ' ').trim();
      if (!p) people.set(key, { name: g.name, own: mine.has(key), amount: g.amount, said, tip: tip ? 'all' : undefined });
      else {
        p.amount += g.amount;
        p.said ||= said;
        if (tip !== (p.tip === 'all')) p.tip = 'some';
      }
    }
    // Sorting keeps the newest first among equal amounts.
    return [...people.values()].sort((a, b) => b.amount - a.amount);
  }, [gifts, session, hide]);
}

function useRows({ likers, gifts }: Who): LikerRow[] {
  const liked = useLikerRows(likers);
  const paid = useGiftRows(gifts);
  return gifts ? paid : liked;
}

function Head({ id, who, rows, children }: { id: string; who: Who; rows: LikerRow[]; children?: ReactNode }) {
  const { likers, gifts, icon } = who;
  return (
    <div className="likers-head">
      {icon ?? <ThumbsUp aria-hidden />}
      <h2 id={id}>
        {gifts === undefined ? 'Liked by' : rows.some((r) => r.tip) ? 'Supported by' : 'Super Liked by'}
        {(likers || gifts) && <span className="tabular"> {num(rows.length)}</span>}
        {gifts && <span className="tabular"> · {qortShort(rows.reduce((n, r) => n + r.amount!, 0))}</span>}
      </h2>
      {children}
    </div>
  );
}

function Rows({ rows, label, onPick }: { rows: LikerRow[]; label: string; onPick: () => void }) {
  const [max, setMax] = useState(STEP);
  return (
    <ul
      className="likers-list"
      aria-labelledby={label}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (max < rows.length && el.scrollHeight - el.scrollTop - el.clientHeight < 400) setMax(max + STEP);
      }}
    >
      {rows.slice(0, max).map((r) => (
        <li key={r.name}>
          <Link
            to={channelPath(r.name)}
            className="likers-row"
            onClick={(e) => {
              // With a modifier key it opens elsewhere, and the list stays.
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey) onPick();
            }}
          >
            <Avatar name={r.name} size={32} ring="tap" onPlay={onPick} />
            <span className="likers-who">
              <span className="likers-name">
                <span>{r.name}</span>
                {r.own && <span className="likers-you">You</span>}
                {r.tip && <span className="likers-tip">{r.tip === 'all' ? 'Tip' : '+ Tip'}</span>}
              </span>
              {r.said && <span className="likers-said">{plainMentions(r.said)}</span>}
            </span>
            {r.amount != null && (
              <span className="likers-amount tabular">
                {qortShort(r.amount).replace(' QORT', '')} <small>QORT</small>
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Arrow keys, Home and End move between the rows. Returns false at the top (ArrowUp on the first). */
function moveInRows(box: HTMLElement | null, e: React.KeyboardEvent): boolean {
  const all = Array.from(box?.querySelectorAll<HTMLElement>('.likers-row') ?? []);
  const i = all.indexOf(document.activeElement as HTMLElement);
  const to = e.key === 'ArrowDown' ? Math.min(i + 1, all.length - 1) : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
  if (to === null || !all.length) return true;
  e.preventDefault();
  if (to < 0) return false;
  all[to].focus();
  return true;
}

/** A page change closes it. */
function useCloseOnNav(close: () => void) {
  const { nav } = useRoute();
  const [at] = useState(nav);
  useEffect(() => {
    if (nav !== at) close();
  }, [nav, at, close]);
}

// ---------------------------------------------------------------- the card

const GAP = 8;
const EDGE = 8;
/** The height of a card with many people: while they load, the side is chosen for it. */
const FULL = 400;

// The card is drawn over the page but belongs, for React, to the video row it was opened from: a
// press on it is not one on the row.
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export interface LikersCardProps extends Who {
  card: LikersCardControl;
  /** A quiet last line; all there is when nobody likes the video. */
  note?: string;
}

export function LikersCard({ card, note, ...who }: LikersCardProps) {
  const root = useLayerRoot();
  const id = useId();
  const rows = useRows(who);
  const { anchor, home, box, close, dismiss, takeFocus } = card;
  const loading = !who.likers && !who.gifts;
  const empty = !loading && !rows.length;
  useCloseOnNav(close);
  useLayer(true, dismiss, dismiss, true);

  // Below the button, or above it where there is more room, from its left edge on, and below the
  // host's bar (GO's, over the top of the frame). It keeps its place while the names arrive (the
  // button grows by its number then), and is placed again when the window gets taller or shorter.
  const side = useRef<'above' | 'below' | null>(null);
  const [placed, setPlaced] = useState(0);
  useLayoutEffect(() => {
    const el = box();
    const a = anchor()?.getBoundingClientRect();
    if (!el || !a) return;
    const above = a.top - GAP - EDGE - hostTop();
    const below = window.innerHeight - a.bottom - GAP - EDGE;
    el.style.maxHeight = '';
    const need = loading ? FULL : el.offsetHeight;
    side.current ??= below >= need || below >= above ? 'below' : 'above';
    const up = side.current === 'above';
    el.dataset.side = side.current;
    el.style.maxHeight = `${Math.floor(up ? above : below)}px`;
    el.style.top = up ? '' : `${Math.round(a.bottom + GAP)}px`;
    el.style.bottom = up ? `${Math.round(window.innerHeight - a.top + GAP)}px` : '';
    el.style.left ||= `${Math.round(Math.max(EDGE, Math.min(a.left, window.innerWidth - el.offsetWidth - EDGE)))}px`;
  }, [anchor, box, loading, empty, rows.length, note, root, placed]);

  // Arrow Down on the button: into the list, as soon as there is one.
  useEffect(() => {
    if (rows.length && takeFocus()) box()?.querySelector<HTMLElement>('.likers-row')?.focus({ preventScroll: true });
  }, [rows.length, box, takeFocus]);

  // Before it is painted: a scroll that is going on closes it too.
  useLayoutEffect(() => {
    // Only what moves the button: not the list itself, nor a row that turns by itself elsewhere.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor())) close();
    };
    // In GO, its bars coming or going make the frame shorter or taller, and a finger dragging over
    // the list can bring them: the card follows the button. It closes once the button has left the
    // window, or the window's width changed (the phone turned).
    const width = window.innerWidth;
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = anchor()?.getBoundingClientRect();
        if (!a || window.innerWidth !== width || (!a.width && !a.height) || a.bottom < 0 || a.top > window.innerHeight) close();
        else setPlaced((n) => n + 1);
      });
    };
    const onBlur = () => {
      if (!box()?.contains(document.activeElement)) close();
    };
    // A press anywhere else closes it. One by a finger (which opened it by being held on the count)
    // only closes it: it does not also open what it landed on.
    const onPress = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Node && (box()?.contains(t) || anchor()?.contains(t))) return;
      close();
      if (e.pointerType !== 'mouse') swallowLift();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, [anchor, box, close]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return;
    e.stopPropagation();
    if (e.key === 'Tab') {
      // One stop for the whole list: back to the button, or on to what comes after it.
      home()?.focus({ preventScroll: true });
      if (e.shiftKey) e.preventDefault();
      else card.press();
    } else if (!moveInRows(box(), e)) home()?.focus({ preventScroll: true });
  };

  // It turned out that nobody likes it: what the button's own hint would have said.
  if (empty) return note ? createPortal(<div {...card.boxProps} className="tooltip" role="tooltip">{note}</div>, root) : null;
  return createPortal(
    <div
      {...card.boxProps}
      className={clsx('menu floating likers-card', who.gifts !== undefined && 'likers-gifts')}
      role="group"
      aria-labelledby={id}
      onKeyDown={onKeyDown}
      onClick={stop}
      onAuxClick={stop}
      onPointerDown={stop}
      onMouseDown={stop}
      onDragStart={stop}
      onContextMenu={stop}
    >
      <Head id={id} who={who} rows={rows} />
      {!loading ? (
        <Rows rows={rows} label={id} onPick={close} />
      ) : (
        <div className="likers-list" role="status" aria-label="Loading">
          {['58%', '74%', '46%'].map((w) => (
            <div key={w} className="likers-row">
              <Skeleton w={32} h={32} r={16} style={{ flex: 'none' }} />
              <Skeleton w={w} h={11} />
            </div>
          ))}
        </div>
      )}
      {!loading && note && <p className="likers-note">{note}</p>}
    </div>,
    root,
  );
}

// ---------------------------------------------------------------- the sheet

export interface LikersSheetProps extends Who {
  onClose: () => void;
}

export function LikersSheet({ onClose, ...who }: LikersSheetProps) {
  const root = useLayerRoot();
  const id = useId();
  const rows = useRows(who);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  const close = useCallback(() => latest.current(), []);
  useCloseOnNav(close);
  useLayer(true, close);

  // Nobody is left (you took the only like back on another device).
  const none = !rows.length;
  useEffect(() => {
    if (none) close();
  }, [none, close]);

  // The focus goes into the sheet, and back to where it was once it closes.
  useEffect(() => {
    const before = document.activeElement;
    const el = box.current;
    el?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected && !el?.contains(now)) return;
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return;
    e.stopPropagation();
    if (e.key !== 'Tab') return void moveInRows(box.current, e);
    const all = Array.from(box.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? []);
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i + 1) % all.length;
    e.preventDefault();
    all[to]?.focus();
  };

  if (none) return null;
  return createPortal(
    <div
      className="likers-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={box} className={clsx('likers-sheet', who.gifts !== undefined && 'likers-gifts')} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="likers-grip" aria-hidden="true" />
        <Head id={id} who={who} rows={rows}>
          <IconButton label="Close" onClick={onClose}>
            <X />
          </IconButton>
        </Head>
        <Rows rows={rows} label={id} onPick={onClose} />
      </div>
    </div>,
    root,
  );
}
