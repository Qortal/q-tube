// A Q-App or a Qortal website named in a text, by Torq's rules: written as its qortal:// address,
// shown by name. `qortal://APP/{name}`, `qortal://WEBSITE/{name}`; a home screen widget is an app's
// address with its identifier.

export type AppKind = 'APP' | 'WEBSITE' | 'WIDGET';

export interface AppRef {
  name: string;
  kind: AppKind;
  title: string;
  /** The widget's. */
  identifier?: string;
}

const ORDER: AppKind[] = ['APP', 'WEBSITE', 'WIDGET'];
/** As many are kept of a search. */
const SHOWN = 24;

export const appKindLabel = (kind: AppKind): string =>
  kind === 'WEBSITE' ? 'Website' : kind === 'WIDGET' ? 'Widget' : 'Q-App';

/** In an address: also `'`, `(` and `)`, and dots at the end, which a text would not count to it. */
export function encoded(part: string): string {
  const all = encodeURIComponent(part).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return all.replace(/\.+$/, (dots) => '%2E'.repeat(dots.length));
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** What a picked app or website puts into the text. */
export function appAddress(
  ref: Pick<AppRef, 'name' | 'kind' | 'identifier'>
): string {
  const name = encoded(ref.name.trim());
  return ref.kind === 'WIDGET'
    ? `qortal://APP/${name}?identifier=${encoded(ref.identifier ?? '')}`
    : `qortal://${ref.kind}/${name}`;
}

/** The app or website an address is of (null: it leads to something in it, or elsewhere). */
export function appOfAddress(
  url: string
): Pick<AppRef, 'name' | 'kind' | 'identifier'> | null {
  const m =
    /^qortal:\/\/(APP|WEBSITE)\/([^/?#\s]+)\/?(?:\?identifier=([^&#\s]+))?$/i.exec(
      url
    );
  if (!m) return null;
  const name = decoded(m[2]).trim();
  const app = m[1].toUpperCase() === 'APP';
  const identifier = m[3] ? decoded(m[3]).trim() : '';
  if (!name || (identifier && (!app || identifier === 'default'))) return null;
  return identifier
    ? { name, kind: 'WIDGET', identifier }
    : { name, kind: app ? 'APP' : 'WEBSITE' };
}

/** One row of the node's resource search. */
interface Row {
  name?: string;
  identifier?: string;
  metadata?: { title?: string; tags?: string[] };
}

/** The apps, websites or widgets in the node's answer about one service. */
export function appsIn(rows: unknown, service: 'APP' | 'WEBSITE'): AppRef[] {
  if (!Array.isArray(rows)) return [];
  return (rows as Row[]).flatMap((r): AppRef[] => {
    const name = typeof r?.name === 'string' ? r.name.trim() : '';
    if (!name) return [];
    const said = r.metadata?.title;
    const title = (typeof said === 'string' && said.trim()) || name;
    const identifier = typeof r.identifier === 'string' ? r.identifier : '';
    if (!identifier || identifier === 'default')
      return [{ name, kind: service, title }];
    const widget =
      service === 'APP' &&
      Array.isArray(r.metadata?.tags) &&
      r.metadata.tags.some(
        (t) => typeof t === 'string' && t.trim().toLowerCase() === 'go-widget'
      );
    return widget ? [{ name, kind: 'WIDGET', title, identifier }] : [];
  });
}

const keyOf = (a: AppRef) =>
  `${a.kind}:${a.name.toLowerCase()}:${a.identifier ?? ''}`;

/** Best first: the very name or title, those that start with what was typed, those with it inside. */
export function rankApps(apps: readonly AppRef[], query: string): AppRef[] {
  const typed = query.trim().toLowerCase();
  const seen = new Set<string>();
  const score = (a: AppRef) => {
    const words = [a.name.toLowerCase(), a.title.toLowerCase()];
    if (words.includes(typed)) return 3;
    if (words.some((w) => w.startsWith(typed))) return 2;
    return words.some((w) => w.includes(typed)) ? 1 : 0;
  };
  return apps
    .filter((a) => !seen.has(keyOf(a)) && seen.add(keyOf(a)))
    .map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s > 0)
    .sort(
      (x, y) =>
        y.s - x.s ||
        x.a.name.length - y.a.name.length ||
        ORDER.indexOf(x.a.kind) - ORDER.indexOf(y.a.kind) ||
        x.a.name.localeCompare(y.a.name)
    )
    .slice(0, SHOWN)
    .map((x) => x.a);
}

/** A name to pick, with what it publishes. */
export interface HintRow {
  name: string;
  apps: AppRef[];
}

/** The names with their apps and websites, then those found only by the title of one. */
export function withApps(
  names: readonly string[],
  apps: readonly AppRef[]
): HintRow[] {
  const by = new Map<string, HintRow>();
  for (const name of names) by.set(name.toLowerCase(), { name, apps: [] });
  for (const a of apps) {
    const key = a.name.toLowerCase();
    if (!by.has(key)) by.set(key, { name: a.name, apps: [] });
    by.get(key)!.apps.push(a);
  }
  const rows = [...by.values()];
  for (const r of rows)
    r.apps.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return rows;
}

/**
 * A text on one line of a list, where nothing in it can be opened: `@{My Name}` as @My Name, the
 * address of an app or website as its name.
 */
export const plainMentions = (text: string): string =>
  text
    .replace(/@\{([^{}\n]{1,40})\}/g, (_, name: string) => `@${name.trim()}`)
    .replace(/qortal:\/\/[^\s<>"']+/gi, (found) => {
      const end = /[.,;:!?)\]…]+$/.exec(found)?.[0] ?? '';
      const app = appOfAddress(found.slice(0, found.length - end.length));
      return app ? app.name + end : found;
    });
