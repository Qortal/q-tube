// A link to a page of this app (`qortal://APP/Q-Tube/video/…`) pasted into the search field
// opens that page instead of being searched for as words (components/SearchBox.tsx). Pure, so it
// can be tested on its own.

export type AppPage = 'video' | 'channel' | 'playlist' | 'title';

export interface AppLink {
  page: AppPage;
  /** The page's address in the app, its query kept (a video's t=, a title's episode). */
  path: string;
  /** The channel the page is of. */
  name: string;
  /** The video's listing, the playlist's or the title's identifier; '' for a channel. */
  id: string;
}

/** The services a title's page is for: App.tsx opens no other. */
export const TITLE_SERVICES: ReadonlySet<string> = new Set(['DOCUMENT', 'PLAYLIST', 'VIDEO']);

/**
 * How many parts of the path each page takes, fewest and most: video/<name>/<id>[/<comment>],
 * channel/<name>[/<tab>], playlist/<name>/<id>[/…], title/<service>/<name>/<id>.
 */
const PARTS: Record<AppPage, readonly [number, number]> = {
  video: [3, 4],
  channel: [2, 3],
  playlist: [3, Infinity],
  title: [4, 4],
};

/** A part the browser would read as a step up the path or as more than one part. */
const badPart = (p: string): boolean => p === '.' || p === '..' || /[/\\\t\n\r]/.test(p);

const LINK = /^qortal:\/\/APP\/([^/?#&]+)(\/[^?#]*)?(\?[^#]*)?(?:#.*)?$/i;

const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null; // a stray % in the link
  }
};

/**
 * The page a link opens when it is a link to this app (`apps`: the names the app is published
 * under, in any capitals) and to a video, a channel, a playlist or a title that the app's routes
 * open. Null for any other text or link, so it is searched for as words. A query typed after an '&' (`…/video/a/b&t=90`) is read as the query.
 */
export function appPathOf(link: string, apps: readonly (string | null | undefined)[]): AppLink | null {
  const m = LINK.exec(link.trim());
  if (!m) return null;
  const app = decode(m[1]);
  if (!app || !apps.some((a) => a && a.toLowerCase() === app.toLowerCase())) return null;
  let rest = m[2] ?? '';
  const query = new URLSearchParams(m[3]?.slice(1) ?? '');
  const amp = rest.indexOf('&');
  if (amp >= 0) {
    for (const [k, v] of new URLSearchParams(rest.slice(amp + 1))) if (!query.has(k)) query.set(k, v);
    rest = rest.slice(0, amp);
  }
  const parts = rest.split('/').filter(Boolean);
  const page = parts[0]?.toLowerCase() as AppPage | undefined;
  if (!page || !Object.prototype.hasOwnProperty.call(PARTS, page)) return null;
  const [fewest, most] = PARTS[page];
  if (parts.length < fewest || parts.length > most) return null;
  const read = parts.map(decode);
  if (read.some((p) => p === null || badPart(p))) return null;
  if (page === 'title' && !TITLE_SERVICES.has(read[1]!.toUpperCase())) return null;
  const at = page === 'title' ? 2 : 1;
  const name = read[at]!.trim();
  if (!name) return null;
  const qs = query.toString();
  return {
    page,
    path: `/${[page, ...parts.slice(1)].join('/')}${qs ? `?${qs}` : ''}`,
    name,
    id: page === 'channel' ? '' : read[at + 1]!,
  };
}
