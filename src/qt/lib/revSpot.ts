// Where the Revs open from and close into: the Rev's card on the page, or its person's ringed
// avatar. Both say whose they are (`data-rev`: the Rev's identifier, `data-rev-of`: the name in
// small letters).

/** The middle of it on screen, and how wide it is (px). */
export interface RevSpot {
  x: number;
  y: number;
  width: number;
  /** An avatar: the Rev opens out of a circle. */
  round: boolean;
}

/** An element's place, when all of it that matters (its middle) is on screen. */
function spotOf(el: Element): RevSpot | null {
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  if (box.width < 8 || x < 0 || y < 0 || x > innerWidth || y > innerHeight)
    return null;
  return { x, y, width: box.width, round: el.hasAttribute('data-rev-of') };
}

/** What the Revs on screen were opened from. */
let pressed: Element | null = null;

/** The card or avatar that was just pressed: `el`, else the one that has the focus. */
export function pressedSpot(el?: Element | null): RevSpot | null {
  pressed =
    (el ?? document.activeElement)?.closest('[data-rev], [data-rev-of]') ??
    null;
  return pressed && spotOf(pressed);
}

/**
 * Where this Rev goes back to: its card, else its person's avatar, if one is on screen. Of several
 * the one that was pressed, when it is among them.
 */
export function closingSpot(rev: {
  name: string;
  identifier: string;
}): RevSpot | null {
  const from = pressed;
  pressed = null;
  for (const by of [
    `[data-rev="${CSS.escape(rev.identifier)}"]`,
    `[data-rev-of="${CSS.escape(rev.name.toLowerCase())}"]`,
  ]) {
    const all = [...document.querySelectorAll(by)];
    for (const el of from?.matches(by) ? [from, ...all] : all) {
      const spot = el.closest('.rv') ? null : spotOf(el);
      if (spot) return spot;
    }
  }
  // Out of sight on the Revs page: the page goes to where you are.
  const tile = document.querySelector(
    `.shell .rg-tile[data-rev="${CSS.escape(rev.identifier)}"]`
  );
  tile?.scrollIntoView({ block: 'center' });
  return tile && spotOf(tile);
}
