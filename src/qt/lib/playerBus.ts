// The watch page's player, for things elsewhere on the page: timestamps in the description and
// comments, and "insert current time" in the comment box.

interface ActivePlayer {
  seek: (seconds: number) => void;
  /** Null while no video is up. */
  time: () => number | null;
}

let active: ActivePlayer | null = null;

export function setActivePlayer(p: ActivePlayer): () => void {
  active = p;
  return () => {
    if (active === p) active = null;
  };
}

/** Jump the open video to this moment and play; false when no video is open. */
export function seekActive(seconds: number): boolean {
  if (!active) return false;
  active.seek(seconds);
  return true;
}

export const activeTime = (): number | null => (active ? active.time() : null);
