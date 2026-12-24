import { flushSync } from 'react-dom';

// Smooth page changes with the browser's View Transitions: pages fade into each other, and the
// thumbnail you clicked grows into the player ("qt-active").

type DocWithVT = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> } };

const ACTIVE = 'qt-active';

type Keeps = (to: string, query: URLSearchParams) => boolean;
/** Called with the next page just before it shows: true when the player moves there by itself (lib/playerHost.ts), without a page fade. */
export let keepsPlayer: Keeps = () => false;
export const setKeepsPlayer = (fn: Keeps): void => {
  keepsPlayer = fn;
};

function clearActive(except?: Element | null): void {
  document.querySelectorAll<HTMLElement>('[data-vt]').forEach((el) => {
    if (el === except) return;
    el.style.removeProperty('view-transition-name');
    delete el.dataset.vt;
  });
}

/** No morph for this navigation (only pages with a player receive one). */
export function clearTransition(): void {
  clearActive();
}

/** The element that should morph into the next page's player (only one at a time). */
export function markTransition(el: Element | null): void {
  clearActive();
  if (el instanceof HTMLElement) {
    el.style.setProperty('view-transition-name', ACTIVE);
    el.dataset.vt = '1';
  }
}

/** Give the player the shared name once it is on screen (it receives the morph). */
export function claimTransition(el: HTMLElement | null): void {
  if (!el) return;
  clearActive(el);
  el.style.setProperty('view-transition-name', ACTIVE);
  el.dataset.vt = '1';
}

function reducedMotion(): boolean {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return true;
  }
}

/** Run a route change inside a view transition when the browser supports it. */
export function withTransition(update: () => void): void {
  const doc = document as DocWithVT;
  // In full screen (the next video swapping in under the full-screen player) the page changes at
  // once: a transition's snapshot would be drawn over the full-screen layer.
  if (!doc.startViewTransition || reducedMotion() || document.hidden || document.fullscreenElement) {
    update();
    return;
  }
  try {
    // A newer navigation skips the running transition; all three promises then reject.
    const vt = doc.startViewTransition(() => flushSync(update)) as ReturnType<NonNullable<DocWithVT['startViewTransition']>> & { skipTransition?: () => void };
    vt.finished.catch(() => undefined);
    vt.ready.catch(() => undefined);
    // A page that is not drawn (an app frame while GO is in the background still reports
    // "visible") never starts the transition, so the page would not change until it is shown
    // again. Skipping it still runs the update.
    const stuck = setTimeout(() => vt.skipTransition?.(), 300);
    vt.updateCallbackDone.catch(() => undefined).finally(() => clearTimeout(stuck));
  } catch {
    update();
  }
}
