// Who liked or Super Liked a video: opening the list (components/Likers.tsx, drawn by
// components/LikersList.tsx). With a mouse or the keyboard it is a card beside the button, the count
// or the amount; a finger held on the Like button opens it as a sheet.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHiddenKeys } from './hidden';
import { isHiddenName } from './hiddenNames.ts';
import { useSession } from './queries';
import type { Liker } from './types';

/** The list's own code, loaded on the way to its first opening. */
export const loadLikersList = () => import('../components/LikersList');
const warm = () => void loadLikersList().catch(() => undefined);

/** A Super Like, or a Subscreen tip for the same title. */
export interface Gift {
  kind?: 'superlike' | 'tip';
  name: string;
  amount: number;
  comment: string;
  created: number;
  signature: string;
}

export interface LikerRow {
  name: string;
  /** One of your own names. */
  own: boolean;
  /** Super Likes: the QORT they sent in all, and their newest message. */
  amount?: number;
  said?: string;
  /** Some of it, or all of it, came as Subscreen tips. */
  tip?: 'some' | 'all';
}

/** Your own names first, then the others, the newest like first; not channels you hid. */
export function useLikerRows(likers: Liker[] | undefined): LikerRow[] {
  const session = useSession();
  const hide = useHiddenKeys();
  return useMemo(() => {
    const mine = new Set(session?.names.map((n) => n.toLowerCase()));
    const rows = (likers ?? []).filter(({ name }) => !isHiddenName(hide, name)).map(({ name }) => ({ name, own: mine.has(name.toLowerCase()) }));
    return [...rows.filter((r) => r.own), ...rows.filter((r) => !r.own)];
  }, [likers, session, hide]);
}

// ---------------------------------------------------------------- the card: mouse and keyboard

/** How long the pointer rests on the button before the card opens, and may be away before it closes. */
const DELAY = 200;
/** What takes the focus first in the card. */
const FIRST = 'a[href]:not([tabindex="-1"])';

/**
 * Opens and closes the card beside a button. `on`: there is (or may be) someone to show. `wait`: how
 * long the pointer or the focus rests on the button before it opens; `load`: the card's own code,
 * fetched on the way (the likers list's by default).
 */
export function useLikersCard(on: boolean, { wait = DELAY, load = warm }: { wait?: number; load?: () => void } = {}) {
  const [open, setOpen] = useState(false);
  const st = useRef({
    on,
    open,
    wait,
    load,
    anchor: null as HTMLElement | null,
    box: null as HTMLElement | null,
    timer: 0,
    /** The pointer is on the button or the card. */
    over: false,
    /** Pressed, or closed with Escape: it stays closed until the pointer or the focus has left. */
    quiet: false,
    /** Once the rows are there, the first one takes the focus. */
    enter: false,
  });
  useEffect(() => {
    st.current.on = on;
    st.current.open = open;
  }, [on, open]);
  useEffect(() => {
    const s = st.current;
    return () => clearTimeout(s.timer);
  }, []);

  const control = useMemo(() => {
    const set = (to: boolean) => {
      clearTimeout(st.current.timer);
      if (!to) st.current.enter = false;
      setOpen(to);
    };
    const focused = () => {
      const at = document.activeElement;
      return Boolean(at && (st.current.box?.contains(at) || (at === st.current.anchor && at.matches(':focus-visible'))));
    };
    const later = (to: boolean) => {
      clearTimeout(st.current.timer);
      st.current.timer = window.setTimeout(() => (to || !focused()) && set(to), to ? st.current.wait : DELAY);
    };
    const wanted = () => {
      if (!st.current.on || st.current.quiet) return;
      st.current.load();
      later(true);
    };
    const leave = (e: React.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      st.current.over = st.current.quiet = false;
      later(false);
    };
    const blur = (e: React.FocusEvent) => {
      const to = e.relatedTarget;
      if (to instanceof Node && (st.current.box?.contains(to) || st.current.anchor?.contains(to))) return;
      if (st.current.over) return;
      st.current.quiet = false;
      later(false);
    };
    /** What has the focus when the card is closed: the button, the count itself (one that takes the focus in a row), or the link the anchor is in. */
    const home = () => st.current.anchor?.closest<HTMLElement>('a[href], button, [tabindex="0"]') ?? null;
    /** Opens the card, and its first link takes the focus (once it is there). */
    const enter = () => {
      // (Not a link kept out of the keyboard's way, as a comment's picture beside its name.)
      const first = st.current.box?.querySelector<HTMLElement>(FIRST);
      if (first) return first.focus({ preventScroll: true });
      st.current.load();
      set(true);
      st.current.enter = true;
    };
    return {
      /** The button, and the card while it is drawn. */
      anchor: () => st.current.anchor,
      home,
      box: () => st.current.box,
      close: () => set(false),
      /** At once, beside the button (a finger held on it). */
      show: () => {
        if (!st.current.on) return;
        st.current.quiet = false;
        st.current.load();
        set(true);
      },
      /** The button was pressed. */
      press: () => {
        st.current.quiet = true;
        set(false);
      },
      /** Escape: the focus goes back to the button. */
      dismiss: () => {
        st.current.quiet = true;
        if (st.current.box?.contains(document.activeElement)) home()?.focus({ preventScroll: true });
        set(false);
      },
      enter: () => st.current.on && enter(),
      /** Whether the rows should take the focus now (asked once). */
      takeFocus: () => {
        const { enter } = st.current;
        st.current.enter = false;
        return enter;
      },
      /** For the button. More than one element can have them: the card opens beside the one the pointer is on. */
      anchorProps: {
        ref: (el: HTMLElement | null) => void (st.current.anchor = el),
        onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
          if (e.pointerType === 'touch') return;
          if (st.current.anchor !== e.currentTarget) {
            set(false);
            st.current.anchor = e.currentTarget;
          }
          if (!st.current.over) st.current.quiet = false;
          st.current.over = true;
          wanted();
        },
        onPointerLeave: leave,
        // A press does what the button, or the link it is in, is for (with the right button, its menu).
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType !== 'mouse') return;
          st.current.quiet = true;
          set(false);
        },
        onFocus: (e: React.FocusEvent) => e.currentTarget.matches(':focus-visible') && wanted(),
        onBlur: blur,
        onKeyDown: (e: React.KeyboardEvent) => {
          if (!st.current.on || !(e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey && st.current.open))) return;
          // Still loading: Tab goes on to the next button.
          if (e.key === 'Tab' && !st.current.box?.querySelector(FIRST)) return;
          e.preventDefault();
          enter();
        },
      },
      boxProps: {
        ref: (el: HTMLElement | null) => void (st.current.box = el),
        onPointerEnter: (e: React.PointerEvent) => {
          if (e.pointerType === 'touch') return;
          st.current.over = true;
          clearTimeout(st.current.timer);
        },
        onPointerLeave: leave,
        onBlur: blur,
      },
    };
  }, []);
  return { ...control, on, open };
}
export type LikersCardControl = ReturnType<typeof useLikersCard>;

/**
 * For a count inside a video row's link that opens a card (the like and comment counts): Enter,
 * Space, or a click no pointer made (a screen reader's) open the card and go into it, instead of
 * scrolling the page or opening the video. A click by a mouse or a finger still opens the video.
 */
export function countPress(card: LikersCardControl) {
  return {
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!card.on || (e.key !== 'Enter' && e.key !== ' ')) return card.anchorProps.onKeyDown(e);
      e.preventDefault();
      e.stopPropagation();
      card.enter();
    },
    onClick: (e: React.MouseEvent) => {
      if (!card.on || e.detail !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      card.enter();
    },
  };
}

// ---------------------------------------------------------------- the sheet: a finger held on the button

/** As long as the press that opens a video's menu (longPress.ts). */
const HOLD_MS = 480;
const SLOP = 10;

/** The finger is still down on what it opened: lifting it is neither a press of the button nor a tap beside the sheet. */
export function swallowLift(): void {
  const stop = (e: Event) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  };
  const onTouchEnd = (e: TouchEvent) => e.cancelable && e.preventDefault();
  const onLift = () => {
    window.removeEventListener('pointerup', onLift, true);
    window.removeEventListener('pointercancel', onLift, true);
    setTimeout(() => {
      window.removeEventListener('click', stop, true);
      window.removeEventListener('touchend', onTouchEnd, true);
    }, 300);
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
  window.addEventListener('pointerup', onLift, true);
  window.addEventListener('pointercancel', onLift, true);
}

/** Props for a button that does something else when a finger is held on it (only while `on`). `load`: what it opens, fetched as the finger comes down. */
export function useHold(on: boolean, run: () => void, load = warm) {
  const st = useRef({ timer: 0, x: 0, y: 0 });
  const end = () => {
    clearTimeout(st.current.timer);
    st.current.timer = 0;
  };
  useEffect(() => {
    const s = st.current;
    return () => clearTimeout(s.timer);
  }, []);
  const fire = () => {
    end();
    swallowLift();
    try {
      navigator.vibrate?.(10);
    } catch {
      // Not allowed here.
    }
    run();
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      end();
      if (!on || e.pointerType === 'mouse' || !e.isPrimary) return;
      load();
      st.current = { timer: window.setTimeout(fire, HOLD_MS), x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (st.current.timer && Math.hypot(e.clientX - st.current.x, e.clientY - st.current.y) > SLOP) end();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (e: React.MouseEvent) => {
      // The browser's own long press: the same sheet, not a menu.
      if (!on || !/^(touch|pen)$/.test((e.nativeEvent as PointerEvent).pointerType)) return;
      e.preventDefault();
      if (st.current.timer) fire();
    },
  };
}
