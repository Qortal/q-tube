// What every link to a person does besides linking: pointing at it for a moment, focusing it or
// pressing it starts loading their page, so it is there when it opens.
import { useEffect, type FocusEvent, type PointerEvent } from 'react';
import { isGo } from '../../lib/core';

interface Linked {
  displayName: string;
  ref?: { name: string; identifier: string } | null;
}

/** Long enough that a pointer passing over a row, or a finger starting to scroll it, loads nothing. */
const DWELL = 110;
const WARM_AFTER = 20_000;

let timer = 0;
let last = '';

function start(p: Linked): void {
  const key = `${p.ref?.identifier ?? ''}|${p.displayName}`;
  if (last === key) return;
  last = key;
  void import('./ScreenPersonPage').catch(() => undefined);
  void import('./personLoad').then(
    (m) => m.preloadPerson(p),
    () => undefined,
  );
}

export function personLinkProps(p: Linked) {
  const plan = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => start(p), DWELL);
  };
  const cancel = () => clearTimeout(timer);
  return {
    onPointerEnter: (e: PointerEvent) => e.pointerType === 'mouse' && plan(),
    onPointerDown: (e: PointerEvent) => (e.pointerType === 'mouse' ? start(p) : plan()),
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onFocus: (e: FocusEvent) => {
      if (e.currentTarget.matches(':focus-visible')) plan();
    },
    // Opened: whatever was planned starts now.
    onClick: () => {
      cancel();
      start(p);
    },
  };
}

/** Movies, TV Series and title pages: once one has been open for a while, the index of who is in what is brought up to date quietly (never on GO). */
export function useWarmPeople(): void {
  useEffect(() => {
    if (isGo()) return;
    const t = window.setTimeout(() => {
      void import('./peopleIndex').then((m) => m.warmPeople()).catch(() => undefined);
    }, WARM_AFTER);
    return () => clearTimeout(t);
  }, []);
}
