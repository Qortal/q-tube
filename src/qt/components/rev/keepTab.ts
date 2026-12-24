// Tab inside the Rev viewer and the sheet over it (RevViewer.tsx, RevSheet.tsx): it goes round
// their own buttons and fields, never to the page under them.
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/** Tab and Shift+Tab go round the buttons and fields shown in `box`, and never leave it. */
export function keepTabIn(
  e: KeyboardEvent | ReactKeyboardEvent,
  box: HTMLElement
): void {
  const list = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      el.getClientRects().length > 0 &&
      !el.closest('[aria-hidden="true"], [inert]')
  );
  e.preventDefault();
  if (!list.length) return;
  const at = list.indexOf(document.activeElement as HTMLElement);
  const to = e.shiftKey
    ? at <= 0
      ? list.length - 1
      : at - 1
    : at < 0 || at === list.length - 1
      ? 0
      : at + 1;
  list[to].focus();
}
