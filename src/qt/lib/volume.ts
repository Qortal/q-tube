// The volume that Unmute brings back once the sound was turned all the way down. Plain values
// only, so it is tested on its own (scripts/test-volume.mjs).

/** Below this there is as good as nothing to hear. */
const HEARD_LEAST = 0.1;
/** Changes closer together than this are one move: the slider pulled down, the wheel, a key held. */
const ONE_MOVE_MS = 1000;

export interface HeardVolume {
  /** The volume to bring back. */
  heard: number;
  /** When the volume last changed (ms). */
  at: number;
}

export const heardStart = (saved: unknown): HeardVolume => ({ heard: typeof saved === 'number' && saved >= HEARD_LEAST && saved <= 1 ? saved : 0.5, at: -Infinity });

/** The volume changes now, from `from`: the one a move began at counts, not those it passes on its way down. */
export const heardNext = (h: HeardVolume, from: number, now: number): HeardVolume => ({ heard: now - h.at > ONE_MOVE_MS && from >= HEARD_LEAST ? from : h.heard, at: now });
