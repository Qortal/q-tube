// Choose which of your Qortal names to act as: a pill (publish surfaces) or a compact "as Name ▾"
// (the comment composer). Pure: the caller passes the names and what to do with the choice, so
// every surface can drive it. A popover on computers, a sheet from the bottom on phones; a search
// field above 8 names; the list scrolls inside a capped height however many names there are.
import clsx from 'clsx';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hostTop } from '../lib/hostBars';
import { useLayer } from '../lib/store';
import { Avatar, Modal, useLayerRoot } from './ui';
import '../styles/names.css';

export interface NameSwitchProps {
  value: string;
  onChange(name: string): void;
  names: string[];
  primary: string | null;
  variant?: 'pill' | 'compact';
  /** Above the list ("Publish as", "Comment as"). */
  heading?: string;
  disabled?: boolean;
  /** Names used last, newest first: listed under "Recent" (at most five). */
  recent?: string[];
  /** The compact trigger's first word: "as" (default) or "From". */
  prefix?: string;
  /** Under the list; defaults to what the choice changes. */
  footnote?: ReactNode;
}

const SEARCH_FROM = 9;
const PHONE = '(max-width: 760px)';

export function NameSwitch({ value, onChange, names, primary, variant = 'pill', heading = 'Publish as', disabled, recent, prefix = 'as', footnote }: NameSwitchProps) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const many = names.length > 1;
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  };
  const pick = (n: string) => {
    close();
    if (n !== value) onChange(n);
  };

  const label =
    variant === 'compact' ? (
      <>
        {prefix} <b className="truncate">{value}</b>
      </>
    ) : (
      <>
        <Avatar name={value} size={22} />
        <span className="truncate">{value}</span>
      </>
    );
  if (!many || disabled)
    return (
      <span className={clsx('nameswitch', `nameswitch-${variant}`, 'static', disabled && 'disabled')} title={value}>
        {label}
      </span>
    );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={clsx('nameswitch', `nameswitch-${variant}`, open && 'open')}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${heading}: ${value}. Change name`}
        onMouseDown={(e) => variant === 'compact' && e.preventDefault()}
        onClick={() => {
          setPhone(matchMedia(PHONE).matches);
          setOpen((o) => !o);
        }}
      >
        {label}
        <ChevronDown className="nameswitch-chev" />
      </button>
      {open &&
        (phone ? (
          <Modal open pickOnly onClose={() => close()} title={heading}>
            <NameList value={value} names={names} primary={primary} recent={recent} footnote={footnote} onPick={pick} onEscape={() => close()} sheet />
          </Modal>
        ) : (
          <NamePopover anchor={triggerRef} onClose={close}>
            <div className="nameswitch-heading">{heading}</div>
            <NameList value={value} names={names} primary={primary} recent={recent} footnote={footnote} onPick={pick} onEscape={() => close()} />
          </NamePopover>
        ))}
    </>
  );
}

/**
 * A floating panel under (or over) its button. It stays against the button when its height changes
 * (typing in the search) and when the page scrolls; a tap outside, Escape, a window resize or a
 * scroll that takes the button out of view closes it.
 */
export function NamePopover({ anchor, onClose, className, children }: { anchor: React.RefObject<HTMLButtonElement | null>; onClose: (refocus?: boolean) => void; className?: string; children: ReactNode }) {
  const root = useLayerRoot();
  const box = useRef<HTMLDivElement>(null);
  const place = useRef(() => {});
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayer(true, () => onClose());
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // The side is picked when it opens; a search that shrinks the list does not flip it.
    let side: 'up' | 'down' | null = null;
    place.current = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      // Layout size, not getBoundingClientRect: the pop-in animation scales the panel while it opens.
      const h = el.offsetHeight;
      const w = el.offsetWidth;
      const below = window.innerHeight - a.bottom - 8;
      side ??= below < h + 8 && a.top - 8 > below ? 'up' : 'down';
      const top = side === 'up' ? Math.max(8 + hostTop(), a.top - 8 - h) : Math.min(a.bottom + 6, window.innerHeight - h - 8);
      const left = Math.min(Math.max(8, a.left), window.innerWidth - w - 8);
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place.current();
    const ro = new ResizeObserver(() => place.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose(false);
    };
    const onResize = () => onClose(false);
    // Any scroller on the page (not the list inside the panel).
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return;
      const a = anchor.current?.getBoundingClientRect();
      if (!a || a.bottom <= 0 || a.top >= window.innerHeight) onClose(false);
      else place.current();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={box}
      className={clsx('nameswitch-pop', className)}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}
      onKeyDown={(e) => {
        // Not for the window under it too: that one would ask to close.
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {children}
    </div>,
    root,
  );
}

function NameList({ value, names, primary, recent, footnote, onPick, onEscape, sheet }: { value: string; names: string[]; primary: string | null; recent?: string[]; footnote?: ReactNode; onPick: (n: string) => void; onEscape: () => void; sheet?: boolean }) {
  const id = useId();
  const [q, setQ] = useState('');
  const searchable = names.length >= SEARCH_FROM;
  const lower = q.trim().toLowerCase();
  const sections = useMemo(() => {
    const all = lower ? names.filter((n) => n.toLowerCase().includes(lower)) : names;
    const rec = lower ? [] : (recent ?? []).filter((n) => names.includes(n)).slice(0, 5);
    const out: { title: string; items: string[] }[] = [];
    if (rec.length) out.push({ title: 'Recent', items: rec });
    out.push({ title: lower ? `Matching names (${all.length})` : `All names (${names.length})`, items: all });
    return out;
  }, [names, recent, lower]);
  const flat = useMemo(() => sections.flatMap((s, si) => s.items.map((n) => ({ n, key: `${si}:${n}` }))), [sections]);
  const [active, setActive] = useState(() => Math.max(0, flat.findIndex((o) => o.n === value)));
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [seen, setSeen] = useState<Set<string>>(() => new Set());

  // Typing starts at the first match.
  const [lastQ, setLastQ] = useState(lower);
  if (lastQ !== lower) {
    setLastQ(lower);
    setActive(0);
  }
  const current = flat[Math.min(active, flat.length - 1)];

  // Focus: the search field when there is one, else the list.
  useEffect(() => {
    const raf = requestAnimationFrame(() => (searchRef.current ?? listRef.current)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, []);
  // The active row stays in view.
  useEffect(() => {
    if (!current) return;
    listRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(current.key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  // Avatars load only for rows that have been in view (93 names do not mean 93 pictures).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const io = new IntersectionObserver(
      (entries) => {
        const add = entries.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.name || '');
        if (add.length) setSeen((s) => (add.every((n) => s.has(n)) ? s : new Set([...s, ...add])));
      },
      { root: list, rootMargin: '120px' },
    );
    list.querySelectorAll('[data-name]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [flat]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!flat.length) return;
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(flat.length - 1, i + 1) : Math.max(0, i - 1)));
    } else if (e.key === 'Home' && !searchable) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && !searchable) {
      e.preventDefault();
      setActive(flat.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (current) onPick(current.n);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onEscape();
    }
  };

  const optId = (key: string) => `${id}-${key.replace(/[^a-zA-Z0-9_-]/g, (c) => `_${c.charCodeAt(0)}`)}`;
  return (
    <div className={clsx('nameswitch-panel', sheet && 'sheet')} onKeyDown={onKey}>
      {searchable && (
        <label className="nameswitch-search">
          <Search />
          <input
            ref={searchRef}
            className="input"
            type="search"
            enterKeyHint="go"
            placeholder={`Search ${names.length} names`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={current ? optId(current.key) : undefined}
            aria-autocomplete="list"
            aria-label="Search your names"
          />
        </label>
      )}
      <div ref={listRef} id={`${id}-list`} className="nameswitch-list" role="listbox" aria-label="Your names" tabIndex={searchable ? -1 : 0} aria-activedescendant={!searchable && current ? optId(current.key) : undefined}>
        {sections.map((s, si) => (
          <div key={s.title} role="group" aria-label={s.title}>
            <div className="nameswitch-section">{s.title}</div>
            {s.items.length === 0 && <div className="nameswitch-empty">No names match “{q.trim()}”.</div>}
            {s.items.map((n) => {
              const key = `${si}:${n}`;
              return (
                <div
                  key={key}
                  id={optId(key)}
                  data-key={key}
                  data-name={n}
                  role="option"
                  aria-selected={n === value}
                  className={clsx('nameswitch-row', current?.key === key && 'active', n === value && 'current')}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => current?.key !== key && setActive(flat.findIndex((o) => o.key === key))}
                  onClick={() => onPick(n)}
                >
                  <Avatar name={n} size={28} src={seen.has(n) ? undefined : null} />
                  <span className="grow truncate">{n}</span>
                  {n === primary && <span className="nameswitch-badge">Primary</span>}
                  {n === value ? <Check className="nameswitch-check" /> : <span className="nameswitch-check" />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="nameswitch-note">{footnote ?? 'New videos, Revs, playlists, comments, likes and Super Likes use this name.'}</p>
    </div>
  );
}
