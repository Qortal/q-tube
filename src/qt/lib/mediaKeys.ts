// The system's media controls (the phone's lock screen and notification, headset and Bluetooth
// buttons, a keyboard's media keys) belong to one thing at a time: the video player, or the Revs
// while they are open over it. Each claims them; only the latest claim of the highest rank is
// applied, and when it lets go the one under it is applied again as it was, without a remount.
// Plain values and a session given from outside, so it is tested on its own (scripts/test-media-keys.mjs).

/** An action of the system's controls. */
export type MediaAction = MediaSessionAction;

/** The actions a claim can take; the ones it leaves out are taken away while it is on top. */
export const MEDIA_ACTIONS: readonly MediaAction[] = ['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'seekto', 'nexttrack', 'previoustrack'];

/** What the system's card shows. */
export interface MediaCard {
  title: string;
  artist: string;
  album: string;
  /** A picture's address, and its size when known ('512x288'). */
  artwork?: string | null;
  artSize?: string;
}

export type MediaHandlers = Partial<Record<MediaAction, MediaSessionActionHandler | null>>;

export interface MediaClaim {
  /** What the card shows while this claim is on top (null: nothing). */
  card(c: MediaCard | null): void;
  /** Sets these actions (null takes one away); the others stay as they were. */
  handle(h: MediaHandlers): void;
  /** Lets go: the claim under it is applied again. Nothing more happens through this claim. */
  release(): void;
}

/** The part of `navigator.mediaSession` used here. */
export interface MediaSessionLike {
  metadata: unknown;
  setActionHandler(action: MediaAction, handler: MediaSessionActionHandler | null): void;
}

/**
 * Claims on `session` (read at each change: null where there is none). `toMetadata` makes what the
 * session takes as its card. Returns claim(rank): a higher rank stays on top of later claims of a
 * lower one.
 */
export function mediaKeysOn(session: () => MediaSessionLike | null | undefined, toMetadata: (c: MediaCard) => unknown): (rank?: number) => MediaClaim {
  type Owner = { rank: number; seq: number; card: MediaCard | null; handlers: MediaHandlers };
  const owners: Owner[] = [];
  let seq = 0;
  /** The card applied last, by value: the same card again does not make the system's card blink. */
  let shownCard: string | null = null;
  const top = (): Owner | null => {
    let t: Owner | null = null;
    for (const o of owners) if (!t || o.rank > t.rank || (o.rank === t.rank && o.seq > t.seq)) t = o;
    return t;
  };
  const applyCard = (c: MediaCard | null) => {
    const s = session();
    if (!s) return;
    const key = c ? JSON.stringify(c) : null;
    if (key === shownCard && (c || s.metadata == null)) return;
    try {
      s.metadata = c ? toMetadata(c) : null;
      shownCard = key;
    } catch {
      /* not supported here */
    }
  };
  const applyHandler = (a: MediaAction, fn: MediaSessionActionHandler | null | undefined) => {
    try {
      session()?.setActionHandler(a, fn ?? null);
    } catch {
      /* this action is not supported */
    }
  };
  const applyAll = (o: Owner | null) => {
    applyCard(o?.card ?? null);
    for (const a of MEDIA_ACTIONS) applyHandler(a, o?.handlers[a]);
  };
  return (rank = 0) => {
    const o: Owner = { rank, seq: ++seq, card: null, handlers: {} };
    owners.push(o);
    if (top() === o) applyAll(o);
    return {
      card(c) {
        o.card = c;
        if (top() === o) applyCard(c);
      },
      handle(h) {
        if (!owners.includes(o)) return;
        Object.assign(o.handlers, h);
        if (top() !== o) return;
        for (const a of Object.keys(h) as MediaAction[]) applyHandler(a, h[a]);
      },
      release() {
        const i = owners.indexOf(o);
        if (i < 0) return;
        const was = top() === o;
        owners.splice(i, 1);
        if (was) applyAll(top());
      },
    };
  };
}

const browserSession = (): MediaSessionLike | null => (typeof navigator !== 'undefined' && navigator.mediaSession ? (navigator.mediaSession as MediaSessionLike) : null);
const browserMetadata = (c: MediaCard) =>
  new MediaMetadata({ title: c.title, artist: c.artist, album: c.album, artwork: c.artwork ? [{ src: c.artwork, ...(c.artSize ? { sizes: c.artSize } : {}) }] : [] });

/** Claims the system's media controls of this page: rank 0 for the player, 1 for what opens over it (the Revs). */
export const claimMediaKeys = mediaKeysOn(browserSession, browserMetadata);
