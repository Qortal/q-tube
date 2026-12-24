// Keyboard focus stays in the form when a change takes away what had it: a chosen file replaces
// its button, a removed person or episode goes, a button turns off. The browser would drop it to
// the page, where Escape and Tab no longer reach the publish window.
import { useEffect, type RefObject } from 'react';

/** Controls focus may go to by itself; not text fields, which would open a phone's keyboard. */
const CONTROLS = 'button:not(:disabled), select:not(:disabled), a[href], [role="button"][tabindex="0"]';

const usable = (el?: Element | null): el is HTMLElement => Boolean(el?.matches(CONTROLS)) && (el as HTMLElement).checkVisibility?.() !== false;
const firstControl = (el?: Element) => (el ? [el, ...el.querySelectorAll(CONTROLS)].find(usable) : undefined);

/** Where an element is: its ancestors up to the form, and its place in each. */
type Place = { parent: Element; index: number }[];

function placeOf(el: Element, root: Element): Place {
  const place: Place = [];
  for (let at = el; at !== root && at.parentElement; at = at.parentElement) place.push({ parent: at.parentElement, index: [...at.parentElement.children].indexOf(at) });
  return place;
}

/** The same control in what now stands there (the next person's Remove), else the nearest one around it. */
function successor(place: Place, root: HTMLElement): HTMLElement {
  for (let i = 0; i < place.length; i++) {
    const { parent, index } = place[i];
    if (!root.contains(parent)) continue;
    const here = parent.children[Math.min(index, parent.children.length - 1)];
    let twin: Element | undefined = here;
    for (let j = i - 1; j >= 0 && twin; j--) twin = twin.children[place[j].index];
    const next = (usable(twin) ? twin : undefined) ?? firstControl(here) ?? firstControl(parent);
    if (next) return next;
  }
  return root;
}

/** `root` needs tabIndex -1: it takes the focus when no control is left. */
export function useKeepFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    let last: { el: HTMLElement; place: Place } | null = null;
    const there = (el: HTMLElement) => el.isConnected && !el.matches(':disabled');
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      last = el === box ? null : { el, place: placeOf(el, box) };
    };
    const onFocusOut = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (e.relatedTarget) last = null;
      // A tap beside the controls: what was left is still there, so nothing is to be followed up.
      else
        window.setTimeout(() => {
          if (last?.el === el && there(el) && document.activeElement !== el) last = null;
        });
    };
    const changes = new MutationObserver(() => {
      if (!last) return;
      if (there(last.el)) {
        last.place = placeOf(last.el, box);
        return;
      }
      const now = document.activeElement;
      const lost = !now || now === document.body || now === last.el;
      const { place } = last;
      last = null;
      if (lost) successor(place, box).focus({ preventScroll: true });
    });
    box.addEventListener('focusin', onFocusIn);
    box.addEventListener('focusout', onFocusOut);
    changes.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      changes.disconnect();
      box.removeEventListener('focusin', onFocusIn);
      box.removeEventListener('focusout', onFocusOut);
    };
  }, [root]);
}
