// What every publish window shares (Video, Movie, TV Series, trailer): focus stays inside, the
// page behind does not scroll, Tab goes round, Escape asks to close, and focus goes back where it
// was. A close question holds back anything about to be sent until it is answered.
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { confirmDialog, useUi } from '../../lib/store';

export const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * While mounted: locks the page's scroll, moves focus to `first` (or the dialog), keeps focus in
 * the dialog (the app's own confirm dialogs, menus and messages excepted) and gives it back on close.
 */
export function useDialogFocus(dialog: RefObject<HTMLElement | null>, first?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (first?.current ?? dialog.current)?.focus({ preventScroll: true });
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      const box = dialog.current;
      if (!box || !el || box.contains(el) || el.closest('[aria-modal="true"], [role="dialog"], [role="listbox"], .nameswitch-pop, .toasts')) return;
      box.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
    // Once per window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Tab goes round inside the dialog; Escape asks to close it. */
export function dialogKeyDown(e: KeyboardEvent<HTMLElement>, dialog: HTMLElement | null, requestClose: () => void): void {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    requestClose();
    return;
  }
  if (e.key !== 'Tab' || !dialog) return;
  const list = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/** One of the app's confirm dialogs is open (Escape and clicks outside then belong to it). */
export const confirmOpen = () => Boolean(useUi.getState().confirm);

/**
 * Close questions: `ask` shows one and remembers it while open; `mayGoOn` waits for an open one and
 * says whether the window is still there (false once it is closing or closed).
 */
export function useCloseGuard(dialog: RefObject<HTMLElement | null>) {
  const pending = useRef<Promise<boolean> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return {
    alive,
    async ask(q: Parameters<typeof confirmDialog>[0]): Promise<boolean> {
      const answer = confirmDialog(q).then((r) => r.ok);
      pending.current = answer;
      const ok = await answer;
      if (pending.current === answer) pending.current = null;
      if (!ok) dialog.current?.focus();
      return ok;
    },
    async mayGoOn(): Promise<boolean> {
      const open = pending.current;
      if (open && (await open)) return false;
      return alive.current;
    },
  };
}
