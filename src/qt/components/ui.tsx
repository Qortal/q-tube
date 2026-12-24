import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cloneElement, forwardRef, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { avatarFailed, useAvatarAddress, watchAvatar } from '../lib/avatars';
import { hostTop } from '../lib/hostBars';
import { initials, nameShade } from '../lib/format';
import { openUserRevs, useRevRing } from '../lib/rev';
import { useRoute } from '../lib/router';
import { isTextField, useLayer, useUi } from '../lib/store';
import '../styles/avatars.css';

// ---------------------------------------------------------------- Button

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'solid-danger' | 'brand' | 'success';

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode; block?: boolean }>(
  function Button({ variant = 'secondary', size = 'md', loading, icon, block, className, children, disabled, type = 'button', ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        className={clsx('btn', variant !== 'secondary' && `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block', className)}
        disabled={disabled || loading}
        {...rest}
      >
        {loading ? <span className="spinner" /> : icon}
        {children}
      </button>
    );
  },
);

export function IconButton({ label, className, children, active, size, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: 'sm' }) {
  return (
    <button type={type} aria-label={label} data-tip={label} className={clsx('icon-btn', active && 'active', size, className)} {...rest}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- form

export function Field({ label, hint, children, error }: { label?: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  const autoId = useId();
  // Associate the label with a single form control child (inputs, selects, textareas).
  const child = isValidElement<{ id?: string }>(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type) ? children : null;
  const id = child?.props.id || autoId;
  return (
    <div className="field">
      {label && <label htmlFor={child ? id : undefined}>{label}</label>}
      {child ? cloneElement(child, { id }) : children}
      {error ? <div className="hint" style={{ color: 'var(--danger)' }}>{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} className="switch" onClick={() => onChange(!checked)} />;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; icon?: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- display

export function Badge({ tone, children, icon, title }: { tone?: 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'yt' | 'outline'; children: ReactNode; icon?: ReactNode; title?: string }) {
  return (
    <span className={clsx('badge', tone)} title={title}>
      {icon}
      {children}
    </span>
  );
}

export function Skeleton({ w, h = 12, r, className, style }: { w?: number | string; h?: number | string; r?: number; className?: string; style?: React.CSSProperties }) {
  return <div className={clsx('skeleton', className)} style={{ width: w ?? '100%', height: h, borderRadius: r, ...style }} />;
}

export function Spinner({ large }: { large?: boolean }) {
  return <span className={clsx('spinner', large && 'lg')} />;
}

export function Progress({ value, brand }: { value: number | null; brand?: boolean }) {
  const indeterminate = value == null;
  return (
    <div className={clsx('progress', indeterminate && 'indeterminate', brand && 'progress-brand')}>
      <span style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
    </div>
  );
}

export function Ring({ value, size = 76, stroke = 6, label }: { value: number; size?: number; stroke?: number; label?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#ringGrad)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))}
          style={{ transition: 'stroke-dashoffset .4s cubic-bezier(.2,.8,.2,1)' }}
        />
        <defs>
          <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff3b5c" />
            <stop offset="1" stopColor="#3d7bff" />
          </linearGradient>
        </defs>
      </svg>
      <span className="ring-label">{label ?? `${Math.round(value * 100)}%`}</span>
    </div>
  );
}

/** A given picture, or the name's initials when it does not load. */
function GivenPicture({ name, src }: { name: string; src: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? initials(name || '?') : <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

/**
 * The name's own picture (QDN qortal_avatar). One that does not load shows the initials, and takes
 * their place when it comes after all (lib/avatars.ts); `box` is the avatar around it.
 */
function NamePicture({ name, box }: { name: string; box: React.RefObject<HTMLSpanElement | null> }) {
  const src = useAvatarAddress(name);
  // Initials were here first: the picture fades in.
  const [late, setLate] = useState(src === null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => (src === null && box.current ? watchAvatar(name, box.current) : undefined), [src, name, box]);
  if (src === null) return initials(name);
  return (
    <>
      {!late && !loaded && <span className="avatar-wait">{initials(name)}</span>}
      <img
        key={src}
        src={src}
        alt=""
        className={late ? 'avatar-late' : undefined}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLate(true);
          avatarFailed(name, src);
        }}
      />
    </>
  );
}

/** Up to this size (px) a ring goes inside the picture's own place: no row moves for it, and no edge cuts it. */
const RING_INSIDE = 40;

/** How wide a ring is, and its gap to the picture (px). */
const ringSize = (size: number) =>
  size <= RING_INSIDE ? { wide: 2, gap: size < 26 ? 1 : 2 } : { wide: Math.max(2, Math.round(size / 22)), gap: Math.max(2, Math.round(size / 26)) };

/**
 * Qortal name avatar (QDN qortal_avatar), falling back to initials on a shade of the look's accent.
 * `src` overrides the picture; `null` means initials only. A picture being published shows right
 * away, with a spinner.
 * Someone who posted a video Rev has a ring around their picture wherever it shows. `ring` says
 * what a press on the ringed picture does:
 * - 'mark': nothing of its own, it is part of the row, button or menu around it;
 * - 'play': it plays their Revs (as in Torq) instead of following the link around it;
 * - 'tap': the same for a mouse or finger only, on cards and in lists: each row has its Tab stop
 *   already, and its link is not to be named after the picture;
 * - false: no ring (on the Revs themselves, and for people who are no Qortal names).
 * `onPlay`: called with it, by a list or card that closes for the Revs.
 */
export function Avatar({ name, size = 36, src, ring = 'mark', onPlay }: {
  name: string;
  size?: number;
  src?: string | null;
  ring?: 'mark' | 'play' | 'tap' | false;
  onPlay?: () => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const revs = useRevRing(ring ? name : undefined);
  const plays = Boolean(revs) && ring !== 'mark';
  const inside = Boolean(revs) && size <= RING_INSIDE;
  const { wide, gap } = ringSize(size);
  const face = inside ? size - 2 * (wide + gap) : size;
  const playRevs = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // First the Revs: they open out of the picture's place.
    void openUserRevs(name, box.current);
    onPlay?.();
  };
  return (
    <span
      ref={box}
      className={clsx('avatar', revs && 'rev-ring', revs === 'seen' && 'rev-seen', inside && 'rev-inside')}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(inside ? 8 : 10, face * 0.38),
        ...nameShade(name || '?'),
        ...(revs ? { '--rev-w': `${wide}px`, '--rev-gap': `${gap}px` } : {}),
      } as React.CSSProperties}
      aria-hidden={plays && ring === 'play' ? undefined : true}
      {...(plays ? { 'data-rev-of': name.toLowerCase(), 'data-tip': 'Watch Revs', onClick: playRevs } : {})}
      {...(plays && ring === 'play'
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-label': `Watch ${name}’s Revs`,
            onKeyDown: (e: React.KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && playRevs(e),
          }
        : {})}
    >
      {typeof src === 'string' ? <GivenPicture key={src} name={name} src={src} /> : src === null || !name ? initials(name || '?') : <NamePicture key={name.toLowerCase()} name={name} box={box} />}
    </span>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div className="mt-8">{action}</div>}
    </div>
  );
}

export function Banner({ tone, children, icon, action }: { tone: 'warning' | 'danger' | 'info' | 'success'; children: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : tone === 'danger' ? XCircle : AlertTriangle;
  return (
    <div className={clsx('banner', tone)}>
      {icon ?? <Icon />}
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- floating layers

// Dialogs, menus, toasts and tooltips float in portals. In full screen only the full-screen
// element shows (the Shell's .page, see QPlayer.tsx), so they go into it while there is one and
// back to the body when full screen ends.
const onFullChange = (cb: () => void) => {
  document.addEventListener('fullscreenchange', cb);
  return () => document.removeEventListener('fullscreenchange', cb);
};
const layerRoot = (): HTMLElement => {
  const fs = document.fullscreenElement;
  // A video, frame or picture in full screen shows no children of its own.
  const shows = fs instanceof HTMLElement && !(fs instanceof HTMLMediaElement || fs instanceof HTMLIFrameElement || fs instanceof HTMLCanvasElement || fs instanceof HTMLImageElement);
  return shows ? fs : document.body;
};
/** Where floating layers are portalled: the full-screen element while there is one, else the body. */
export function useLayerRoot(): HTMLElement {
  return useSyncExternalStore(onFullChange, layerRoot);
}

// ---------------------------------------------------------------- modal

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where focus came from, per element: a dialog whose button takes focus itself (autoFocus) can still hand it back. */
const cameFrom = new WeakMap<Element, Element>();
document.addEventListener('focusin', (e) => {
  if (e.target instanceof Element && e.relatedTarget instanceof Element) cameFrom.set(e.target, e.relatedTarget);
});

/**
 * Typed text (not a word to search for), a running action (a button's spinner) or an action already
 * started (Send pressed).
 */
function holdsWork(box: HTMLElement | null, typed: boolean, acted: boolean): boolean {
  if (!box) return false;
  if (acted || box.querySelector('.btn .spinner, [aria-busy="true"]')) return true;
  return typed && Array.from(box.querySelectorAll('input:not([type="search"]), textarea')).some((f) => isTextField(f) && f.value.trim() !== '');
}

/** May a tap beside a dialog, or the phone's Back, close it? */
const mayLeave = (o: { closeOnBackdrop: boolean; dirty?: boolean; pickOnly?: boolean }, box: HTMLElement | null, typed: boolean, acted: boolean) =>
  o.closeOnBackdrop && (Boolean(o.pickOnly) || (!o.dirty && !holdsWork(box, typed, acted)));

/**
 * A dialog. Escape, the X and the caller's own Cancel close it. A tap beside it, or a page change,
 * closes it only while it holds no work: no typed text, no running action and no action the user
 * already started. `dirty` tells it about other work it can't see; `pickOnly` that there is none: a
 * list to pick from.
 */
export function Modal({ open, onClose, title, icon, tone, children, footer, wide, closeOnBackdrop = true, dirty, pickOnly }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  icon?: ReactNode;
  tone?: 'danger';
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closeOnBackdrop?: boolean;
  dirty?: boolean;
  pickOnly?: boolean;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const typed = useRef(false);
  const acted = useRef(false);
  const latest = useRef({ onClose, closeOnBackdrop, dirty, pickOnly });
  useEffect(() => {
    latest.current = { onClose, closeOnBackdrop, dirty, pickOnly };
  });
  // Modals can stack (a confirm over a form): Escape closes only the top one.
  const mayDismiss = () => mayLeave(latest.current, box.current, typed.current, acted.current);
  const isTop = useLayer(open, onClose, () => {
    if (mayDismiss()) onClose();
  });

  // Focus goes into the dialog (screen readers announce its title; no keyboard pops up on a
  // phone) and back to where it was once the dialog closes.
  useEffect(() => {
    if (!open) return;
    typed.current = false;
    acted.current = false;
    const active = document.activeElement;
    const before = active && box.current?.contains(active) ? cameFrom.get(active) : active;
    const raf = requestAnimationFrame(() => {
      const b = box.current;
      if (b && !b.contains(document.activeElement)) b.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      const now = document.activeElement;
      if (!(before instanceof HTMLElement) || before === document.body || !before.isConnected) return;
      if (now && now !== document.body && now.isConnected) return;
      // A text field would bring the phone's keyboard back up.
      if (isTextField(before) && matchMedia('(pointer: coarse)').matches) return;
      before.focus({ preventScroll: true });
    };
  }, [open]);

  // Full screen starting or ending moves an open dialog (useLayerRoot). It does not fade in a
  // second time, and gets back the focus the move took away.
  const root = useLayerRoot();
  const [placed, setPlaced] = useState({ root, open, moved: false });
  if (placed.root !== root || placed.open !== open) setPlaced({ root, open, moved: open && placed.open && placed.root !== root });
  const still = placed.moved ? { animation: 'none' } : undefined;
  const shownIn = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const was = shownIn.current;
    shownIn.current = open ? root : null;
    const b = box.current;
    if (!was || was === root || !b || b.contains(document.activeElement)) return;
    b.focus({ preventScroll: true });
  }, [open, root]);

  // A page change (a link in the dialog, the host's back) closes it, unless it holds work.
  const { nav } = useRoute();
  const navAt = useRef<number | null>(null);
  useEffect(() => {
    if (!open) {
      navAt.current = null;
      return;
    }
    if (navAt.current === null || navAt.current === nav) {
      navAt.current = nav;
      return;
    }
    navAt.current = nav;
    if (mayLeave(latest.current, box.current, typed.current, acted.current)) latest.current.onClose();
  }, [open, nav]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Tab stays in the top dialog (hidden file inputs and the like are skipped).
    if (e.key !== 'Tab' || !box.current || !isTop()) return;
    const list = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!list.length) return e.preventDefault();
    const first = list[0];
    const last = list[list.length - 1];
    const a = document.activeElement;
    if (e.shiftKey && (a === first || a === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && a === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!open) return null;
  return createPortal(
    <div
      className="modal-backdrop"
      style={still}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && mayDismiss()) onClose();
      }}
    >
      <div
        ref={box}
        className={clsx('modal', wide && 'wide')}
        style={still}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onInput={(e) => {
          if (isTextField(e.target)) typed.current = true;
        }}
        onClick={(e) => {
          // Send, Post, Pay…: once pressed, a stray tap beside the dialog must not throw away what it did.
          const b = (e.target as Element).closest('button');
          if (b && !b.disabled && b.closest('.modal-foot') && !b.classList.contains('btn-ghost')) acted.current = true;
        }}
      >
        <div className="modal-head">
          {icon && <div className={clsx('modal-icon', tone)}>{icon}</div>}
          <h2 id={titleId}>{title}</h2>
          <IconButton label="Close" size="sm" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        {children && <div className="modal-body">{children}</div>}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    root,
  );
}

export function ConfirmHost() {
  const c = useUi((s) => s.confirm);
  const [checked, setChecked] = useState(false);
  const [shown, setShown] = useState(c);
  if (c !== shown) {
    setShown(c);
    setChecked(false);
  }
  if (!c) return null;
  return (
    <Modal
      open
      onClose={() => c.resolve({ ok: false, checked })}
      title={c.title}
      tone={c.tone === 'danger' ? 'danger' : undefined}
      icon={c.tone === 'danger' ? <AlertTriangle /> : <Info />}
      footer={
        // A prompt to delete or discard opens on Cancel: a second Enter changes nothing.
        <>
          <Button autoFocus={c.tone === 'danger'} variant="ghost" onClick={() => c.resolve({ ok: false, checked })}>
            Cancel
          </Button>
          <Button autoFocus={c.tone !== 'danger'} variant={c.tone === 'danger' ? 'solid-danger' : 'primary'} onClick={() => c.resolve({ ok: true, checked })}>
            {c.confirmLabel || 'Continue'}
          </Button>
        </>
      }
    >
      {c.body && <div className="muted">{c.body}</div>}
      {c.checkbox && (
        <label className="row mt-16" style={{ cursor: 'pointer' }}>
          <input type="checkbox" className="check" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>{c.checkbox}</span>
        </label>
      )}
    </Modal>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismiss);
  const root = useLayerRoot();
  // Full screen starting or ending mounts the toasts again in their new place: the ones already
  // up do not slide in a second time.
  const [placed, setPlaced] = useState({ root, up: [] as number[] });
  if (placed.root !== root) setPlaced({ root, up: toasts.map((t) => t.id) });
  return createPortal(
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={clsx('toast', t.kind, t.brief && 'brief')} style={placed.up.includes(t.id) ? { animation: 'none' } : undefined}>
          {t.kind === 'success' ? <CheckCircle2 /> : t.kind === 'error' ? <XCircle /> : <Info />}
          <div className="grow">
            <div className="toast-title">{t.title}</div>
            {t.message && <div className="toast-msg">{t.message}</div>}
            {t.action && (
              <button
                className="btn btn-sm mt-8"
                onClick={() => {
                  t.action!.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
          <IconButton label="Dismiss" size="sm" onClick={() => dismiss(t.id)}>
            <X />
          </IconButton>
        </div>
      ))}
    </div>,
    root,
  );
}

// ---------------------------------------------------------------- menu

const TRIGGER = 'button, [role="button"], a[href]';

export function Menu({
  trigger,
  children,
  align = 'right',
  up,
  beside,
  className,
  label,
  onOpenChange,
}: {
  trigger: (open: () => void, isOpen: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right' | 'center';
  up?: boolean;
  /** At the button's left, level with it (where there is room), instead of below or above it. */
  beside?: boolean;
  className?: string;
  label?: string;
  /** Told as it opens and closes. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [tick, setTick] = useState(0);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const root = useLayerRoot();

  // A page change closes it.
  const { nav } = useRoute();
  const [navSeen, setNavSeen] = useState(nav);
  if (nav !== navSeen) {
    setNavSeen(nav);
    if (open) setOpen(false);
  }

  // By id, not the ref: the close function is handed to the items while rendering.
  const anchorId = useId();
  const triggerEl = () => document.getElementById(anchorId)?.querySelector<HTMLElement>(TRIGGER);
  /** Closing from the menu itself: focus goes back to its button first, so a dialog an item opens returns there. */
  const closeBack = () => {
    triggerEl()?.focus({ preventScroll: true });
    setOpen(false);
  };
  useLayer(open, closeBack);

  const told = useRef(onOpenChange);
  useEffect(() => {
    told.current = onOpenChange;
  });
  useEffect(() => {
    if (!open) return;
    told.current?.(true);
    return () => told.current?.(false);
  }, [open]);

  // The menu floats above everything (lists and cards clip their overflow): measure, then place
  // it below the trigger, or above when there is more room there. `tick` places it again.
  useLayoutEffect(() => {
    if (!open) return;
    const a = anchorRef.current?.getBoundingClientRect();
    const m = menuRef.current?.getBoundingClientRect();
    if (!a || !m) return;
    // Not under the host's bar (GO's, over the top of the frame).
    const edge = 8 + hostTop();
    if (beside && a.left - 8 - m.width >= 8) {
      const middle = (a.top + a.bottom - m.height) / 2;
      setPos({ left: a.left - 8 - m.width, top: Math.max(edge, Math.min(middle, window.innerHeight - m.height - 8)) });
      return;
    }
    const below = window.innerHeight - a.bottom - 8;
    const above = a.top - edge;
    const goUp = up ? above >= m.height || above > below : below < m.height + 8 && above > below;
    const top = goUp ? Math.max(edge, a.top - 8 - m.height) : Math.min(a.bottom + 8, window.innerHeight - m.height - 8);
    const at = align === 'right' ? a.right - m.width : align === 'center' ? (a.left + a.right - m.width) / 2 : a.left;
    const left = Math.min(Math.max(8, at), window.innerWidth - m.width - 8);
    setPos({ left, top });
  }, [open, align, up, beside, tick]);

  useEffect(() => {
    if (!open) return;
    const width = window.innerWidth;
    let raf = 0;
    const inside = (t: EventTarget | null) => anchorRef.current?.contains(t as Node) || menuRef.current?.contains(t as Node);
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) setOpen(false);
    };
    // The phone keyboard hiding resizes the frame (and can scroll the page): follow the button,
    // and close only once it has left the screen or the screen turned. Full screen starting or
    // ending is checked the same way (a button the full-screen view hides closes its menu).
    const follow = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = anchorRef.current?.getBoundingClientRect();
        if (!a || window.innerWidth !== width || (!a.width && !a.height) || a.bottom < 0 || a.top > window.innerHeight) setOpen(false);
        else setTick((n) => n + 1);
      });
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    document.addEventListener('fullscreenchange', follow);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      document.removeEventListener('fullscreenchange', follow);
    };
  }, [open]);

  // Once placed, focus the first item (screen readers and keys start in the menu). No scroll:
  // a scroll would move the menu.
  useEffect(() => {
    if (!open) {
      focused.current = false;
      return;
    }
    if (!pos || focused.current) return;
    focused.current = true;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, pos]);

  // Every trigger tells screen readers it opens a menu, and whether it is open.
  useEffect(() => {
    const t = anchorRef.current?.querySelector(TRIGGER);
    t?.setAttribute('aria-haspopup', 'menu');
    t?.setAttribute('aria-expanded', String(open));
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') return closeBack(); // Tab then moves on from the button
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i <= 0 ? items.length : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    items[next].focus({ preventScroll: true });
  };

  return (
    <div ref={anchorRef} id={anchorId} style={{ position: 'relative', display: 'inline-flex' }}>
      {trigger(() => {
        setPos(null);
        setOpen((v) => !v);
      }, open)}
      {open &&
        createPortal(
          <div ref={menuRef} className={clsx('menu floating', className)} role="menu" aria-label={label} onKeyDown={onMenuKey} style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}>
            {children(closeBack)}
          </div>,
          root,
        )}
    </div>
  );
}

export function MenuItem({ icon, children, danger, onClick }: { icon?: ReactNode; children: ReactNode; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" tabIndex={-1} className={clsx('menu-item', danger && 'danger')} onClick={onClick}>
      {icon}
      <span className="grow">{children}</span>
    </button>
  );
}

// ---------------------------------------------------------------- misc

export function StatusPill({ state, label }: { state: 'running' | 'scanning' | 'stopped' | 'error' | 'unknown' | 'warning'; label?: string }) {
  const text = label ?? { running: 'Running', scanning: 'Scanning', stopped: 'Stopped', error: 'Failed', unknown: 'Unknown', warning: 'Attention' }[state];
  return (
    <span className={clsx('status-pill', state)}>
      <span className="status-dot" />
      {text}
    </span>
  );
}

export function Sparkbars({ data, height = 64 }: { data: { day: string; count: number }[]; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="sparkbars" style={{ height }}>
      {data.map((d, i) => (
        <i key={d.day} className={i === data.length - 1 ? 'today' : undefined} style={{ height: `${Math.max(4, (d.count / max) * 100)}%` }} title={`${d.day}: ${d.count} published`} />
      ))}
    </div>
  );
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Re-render every `ms` (for countdowns and relative times). */
export function useTick(ms = 30_000): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}
