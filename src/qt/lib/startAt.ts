// A link's moment: `t=` on a video's address (t=90, t=90s, t=1:30, t=1m30s, t=1h2m3s), and the
// link that carries it. Plain values only, so they are tested on their own (scripts/test-start-at.mjs).

/** The longest start a link may ask for: a day. Anything past the video's end is held back by the player. */
const MAX_START = 86_400;

const CLOCK = /^(\d+)(?::(\d{1,2})){1,2}(?:\.\d+)?$/;
const UNITS = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s?)?$/;

/**
 * The second a `t=` value asks for: 90, 90s, 1:30, 1:02:03, 1m30s, 1m30, 2m, 1h2m3s, 1h. Null for
 * anything else (empty, negative, words), so a bad link simply starts where it would have.
 */
export function parseStart(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const s = String(raw).replace(/\s+/g, '').toLowerCase();
  if (!s) return null;
  let n: number;
  if (CLOCK.test(s)) {
    n = s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  } else {
    const m = UNITS.exec(s);
    if (!m || (m[1] == null && m[2] == null && m[3] == null)) return null;
    n = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  }
  return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_START) : null;
}

/** A moment as a link writes it: whole seconds (every Q-Tube that reads `t=` reads these). */
export const startParam = (seconds: number): string => String(Math.max(0, Math.floor(seconds)));

/** The link to a video (always Q-Tube's, so it opens for everyone), at `at` seconds when given (1 s or more). */
export function videoLink(name: string, metadataId: string, at?: number | null): string {
  const id = metadataId.endsWith('_metadata') ? metadataId : `${metadataId}_metadata`;
  const link = `qortal://APP/Q-Tube/video/${encodeURIComponent(name)}/${id}`;
  return at != null && at >= 1 ? `${link}?t=${startParam(at)}` : link;
}

// The keys of Q-Tube's own addresses that may be typed after a path with '&' instead of '?'.
const TAIL = /&(?=(?:t|i|play|episode|loop|shuffle)=)/i;

/**
 * A path with its query typed after an '&' (`/video/a/b&t=90`, as hand-made links often are): the
 * path and that query apart. A path that has a '?' is left as it is.
 */
export function splitTail(path: string): [path: string, query: string] {
  if (path.includes('?')) return [path, ''];
  const at = path.search(TAIL);
  return at < 0 ? [path, ''] : [path.slice(0, at), path.slice(at + 1)];
}

/**
 * An address (`/video/a/b&t=90`, `/video/a/b&t=90?x=1`) put right: the path, then one query.
 * Values already in the query win over the ones after the '&'.
 */
export function fixAddress(to: string): string {
  const q = to.indexOf('?');
  const [path, tail] = splitTail(q < 0 ? to : to.slice(0, q));
  if (!tail) return to;
  const query = new URLSearchParams(q < 0 ? '' : to.slice(q + 1));
  for (const [k, v] of new URLSearchParams(tail)) if (!query.has(k)) query.set(k, v);
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** The `t=` second of an address or query (null: none, or not a moment). */
export function startOf(query: string | URLSearchParams): number | null {
  const q = typeof query === 'string' ? new URLSearchParams(query.includes('?') ? query.slice(query.indexOf('?') + 1) : query) : query;
  return parseStart(q.get('t'));
}

const VIDEO_LINK = /^qortal:\/\/APP\/([^/?#]+)\/video\/([^/?#]+)\/([^/?#]+)(?:\/[^?#]*)?(\?[^#]*)?/i;

/**
 * A link to a video (`qortal://APP/<app>/video/<name>/<id>`, a comment after it allowed) and its
 * moment: `t=` after a '?' or typed after an '&'. Null for any other link.
 */
export function videoAt(link: string): { app: string; name: string; id: string; at: number | null } | null {
  const m = VIDEO_LINK.exec(link.trim());
  if (!m) return null;
  const [id, tail] = splitTail(`/${m[3]}`);
  try {
    const query = new URLSearchParams(m[4]?.slice(1) ?? '');
    for (const [k, v] of new URLSearchParams(tail)) if (!query.has(k)) query.set(k, v);
    return { app: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]), id: decodeURIComponent(id.slice(1)), at: startOf(query) };
  } catch {
    return null; // a stray % in the link
  }
}
