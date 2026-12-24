// The bell's short list: a narrow panel under the bell with the downloads and the newest notes,
// and See all at its foot for the Notifications page. It is a layer, like the menus: the bell
// again, a tap or click beside it, Escape, Back (the host's, the phone's or the mouse's) and a page
// change close only it (the tap beside it does not also open what it lands on).
// Its rows come from NoteList.tsx, a file of its own that the Notifications page uses too, fetched
// when the app is idle or the first time the list opens.
import { CheckCheck, Settings as SettingsIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { markAllRead, NOTIFY_SETTINGS_PATH } from '../lib/notify';
import { Link, navigate } from '../lib/router';
import { useLayer } from '../lib/store';
import { lazyPage } from './lazyPage';
import { Waiting } from './NoteWait';
import { IconButton, useLayerRoot } from './ui';

/** While the list's file comes: three of the rows it shows while the notes are read. */
const ListWait = () => <Waiting rows={3} />;

const PanelNotes = lazyPage(() => import('./NoteList'), (m) => m.PanelNotes, ListWait);

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const WIDTH = 380;

/** The list's buttons and links that show, in order. */
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);

/**
 * A press beside the list only closes it: the click it ends in, or on a touch screen the tap, does
 * not reach what is under it (a video below the list on a phone). Taken off a moment after the
 * finger or button lifts, so a press that became a drag leaves nothing behind, and at the next
 * press when that lift never came (a press on a scrollbar).
 */
function swallowTap(): void {
  let timer = 0;
  const stop = (e: Event) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  };
  const onTouchEnd = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault();
  };
  const off = () => {
    window.clearTimeout(timer);
    window.removeEventListener('click', stop, true);
    window.removeEventListener('touchend', onTouchEnd, true);
    window.removeEventListener('pointerup', onLift, true);
    window.removeEventListener('pointercancel', onLift, true);
    window.removeEventListener('pointerdown', off, true);
  };
  const onLift = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(off, 300);
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
  window.addEventListener('pointerup', onLift, true);
  window.addEventListener('pointercancel', onLift, true);
  window.addEventListener('pointerdown', off, true);
}

/**
 * Places the panel under the bell, its right side in line with the bell's: 380 px wide, or the
 * window's width less a margin each side when that is less (a phone held upright). False when the
 * bell is not on screen. GO's bar: the top bar grows with --host-top, and the panel's top follows
 * it in notify.css.
 */
function placeBy(panel: HTMLElement, bell: HTMLElement): boolean {
  const a = bell.getBoundingClientRect();
  if ((!a.width && !a.height) || a.bottom < 0) return false;
  const root = document.documentElement;
  const host = root.hasAttribute('data-host-bars') ? parseFloat(getComputedStyle(root).getPropertyValue('--host-top')) || 0 : 0;
  const vw = window.innerWidth;
  const width = Math.min(WIDTH, vw - 16);
  const left = Math.min(Math.max(8, a.right - width), vw - width - 8);
  panel.style.left = `${Math.round(left)}px`;
  panel.style.width = `${Math.round(width)}px`;
  panel.style.setProperty('--pop-top', `${Math.round(a.bottom - host + 8)}px`);
  return true;
}

export function NotifyPanel({ id, bell, notes, unread, onClose }: { id: string; bell: RefObject<HTMLButtonElement | null>; notes: boolean; unread: number; onClose: () => void }) {
  const root = useLayerRoot();
  const box = useRef<HTMLDivElement>(null);
  const headId = useId();
  /** Closed by a tap or click beside it: the focus goes where that went. */
  const outside = useRef(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const isTop = useLayer(true, onClose);

  // Placed before it shows, then the focus goes in (screen readers say what it is).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !bell.current || !placeBy(el, bell.current)) return void close.current();
    el.focus({ preventScroll: true });
  }, [bell]);

  useEffect(() => {
    const b = bell.current;
    let raf = 0;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (box.current?.contains(t) || b?.contains(t)) return;
      outside.current = true;
      swallowTap();
      close.current();
    };
    // A turned phone or a resized window: placed again (closed once the bell is gone).
    const follow = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (box.current && b && !placeBy(box.current, b)) close.current();
      });
    };
    // A button that went away under the focus (a download taken off the list, a row that changed)
    // or turned off (Mark all read) leaves the focus on the page while the list stays open: a key
    // then brings it back into the list (Tab and the arrows to its first or last button) and does
    // not reach the page (the player's keys, / for the search, Tab to the top bar).
    const onKey = (e: globalThis.KeyboardEvent) => {
      const at = document.activeElement;
      const el = box.current;
      if (e.key === 'Escape' || (at && at !== document.body) || !el || !isTop()) return;
      e.stopImmediatePropagation();
      const all = focusables(el);
      const step = e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp';
      const last = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
      if (step || !(e.ctrlKey || e.metaKey || e.altKey)) e.preventDefault();
      (step && all.length ? all[last ? all.length - 1 : 0] : el).focus({ preventScroll: true });
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', follow);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', follow);
      // Back to the bell when the focus went with the list; not after a tap beside it, and not
      // when what a note opened has taken it (the Revs, a window).
      const at = document.activeElement;
      if (!outside.current && (!at || at === document.body)) b?.focus({ preventScroll: true });
    };
  }, [bell, isTop]);

  /** A note or the settings open (also with Settings on the page, which is no page change): the focus goes to the bell first, so what opens (the Revs) hands it back there. */
  const opened = () => {
    bell.current?.focus({ preventScroll: true });
    onClose();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Escape closes it (the layers' key).
    if (e.key === 'Escape') return;
    // The player's keys, / for the search and the like are not the page's while the list has the focus.
    e.stopPropagation();
    if (e.key !== 'Tab' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = box.current ? focusables(box.current) : [];
    if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Tab') {
      // Round and round in the list: Escape, Back or the bell close it.
      if (e.shiftKey ? i <= 0 : i === all.length - 1) {
        e.preventDefault();
        all[e.shiftKey ? all.length - 1 : 0].focus();
      }
      return;
    }
    e.preventDefault();
    all[e.key === 'ArrowDown' ? (i + 1) % all.length : (i <= 0 ? all.length : i) - 1].focus();
  };

  return createPortal(
    <div
      ref={box}
      id={id}
      className="menu floating notify-pop"
      role="dialog"
      aria-labelledby={headId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="notify-pop-head">
        <h2 id={headId}>Notifications</h2>
        {notes && (
          <>
            <IconButton size="sm" label="Mark all read" disabled={!unread} onClick={markAllRead}>
              <CheckCheck />
            </IconButton>
            <Link to={NOTIFY_SETTINGS_PATH} onClick={opened} className="icon-btn sm" aria-label="Notification settings" data-tip="Settings">
              <SettingsIcon />
            </Link>
          </>
        )}
      </div>
      <div className="notify-pop-list">
        <PanelNotes onOpen={opened} />
      </div>
      <button type="button" className="notify-pop-all" onClick={() => navigate('/notifications')}>
        See all
      </button>
    </div>,
    root,
  );
}
