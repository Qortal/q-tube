// What a search of the node (/arbitrary/resources/search) finds, by the node's own rules (Core's
// HSQLDBCacheUtils.filterList). For the listings whose title and description its search does not
// have (missingDetails.ts): which of them it would have found with them, and where they stand in
// its answer. Pure: no node, no storage, no React (scripts/test-missing-details.mjs tests it).
import type { SearchRow } from './core';

/** What a search asks for. The words are in lower case, as the node compares them. */
export interface Wanted {
  service: string;
  identifier: string;
  /** In the name, the identifier, the title or the description. */
  query: string;
  title: string;
  description: string;
  /** One of them anywhere in the description is enough. */
  keywords: string[];
  names: string[];
  exactNames: boolean;
  /** A field starts with what is asked for; otherwise it holds it anywhere. */
  prefix: boolean;
  /** Created before and after these times, the times themselves left out. */
  before: number;
  after: number;
  newestFirst: boolean;
  offset: number;
  /** 0: all. */
  limit: number;
  /** The rows come with their title and description. */
  details: boolean;
}

/** What a search address asks for. Null for what only the node can say: one row per name, levels, its lists of names. */
export function wantedOf(url: string): Wanted | null {
  const p = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  const word = (key: string) => (p.get(key) ?? '').toLowerCase();
  const words = (key: string) =>
    p
      .getAll(key)
      .map((w) => w.toLowerCase())
      .filter(Boolean);
  const number = (key: string, none: number) => (p.get(key) ? Number(p.get(key)) : none);
  const yes = (key: string) => word(key) === 'true';
  const service = p.get('service');
  if (!service || word('mode') !== 'all' || ['default', 'followedonly', 'minlevel', 'namefilter'].some((key) => p.has(key))) return null;
  return {
    service,
    identifier: word('identifier'),
    query: word('query'),
    title: word('title'),
    description: word('description'),
    keywords: words('keywords'),
    names: words('name'),
    exactNames: yes('exactmatchnames'),
    prefix: yes('prefix'),
    before: number('before', Infinity),
    after: number('after', -Infinity),
    newestFirst: yes('reverse'),
    offset: number('offset', 0),
    limit: number('limit', 0),
    details: yes('includemetadata'),
  };
}

interface Texts {
  name: string;
  identifier: string;
  title?: string;
  description?: string;
}
const lowered = new WeakMap<SearchRow, Texts>();
function textsOf(r: SearchRow): Texts {
  let t = lowered.get(r);
  if (!t) lowered.set(r, (t = { name: r.name.toLowerCase(), identifier: r.identifier.toLowerCase(), title: r.metadata?.title?.toLowerCase(), description: r.metadata?.description?.toLowerCase() }));
  return t;
}

function finds(w: Wanted, r: SearchRow, t: Texts, title: string | undefined, description: string | undefined): boolean {
  const holds = (text: string | undefined, word: string) => text !== undefined && (w.prefix ? text.startsWith(word) : text.includes(word));
  return (
    r.service === w.service &&
    r.created < w.before &&
    r.created > w.after &&
    (!w.identifier || holds(t.identifier, w.identifier)) &&
    (!w.query || holds(t.name, w.query) || holds(t.identifier, w.query) || holds(title, w.query) || holds(description, w.query)) &&
    (!w.title || holds(title, w.title)) &&
    (!w.description || holds(description, w.description)) &&
    (!w.keywords.length || (description !== undefined && w.keywords.some((word) => description.includes(word)))) &&
    (!w.names.length || (w.exactNames ? w.names.includes(t.name) : w.names.some((word) => holds(t.name, word))))
  );
}

/** The search is after this listing, and a node that has no title and description of it does not find it. */
export function isLeftOut(w: Wanted, r: SearchRow): boolean {
  const t = textsOf(r);
  return finds(w, r, t, t.title, t.description) && !finds(w, r, t, undefined, undefined);
}

/** The address of the list that a page is of: all of its pages have the same. */
export function listOf(url: string): string {
  const p = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  p.delete('offset');
  p.delete('limit');
  return p.toString();
}

/** The same search for other rows of its answer (`limit` 0: all). */
export function pagedFrom(url: string, offset: number, limit: number): string {
  const at = url.indexOf('?') + 1;
  const p = new URLSearchParams(url.slice(at));
  p.set('offset', String(offset));
  if (limit) p.set('limit', String(limit));
  return url.slice(0, at) + p.toString();
}

/**
 * The page asked for, of the answer that has `added` too. `rows` are the node's own from its row
 * number `from` on: as many before the page as there are added ones, so that every place counts.
 * Both are in the order asked for. An added one that no longer `counts` keeps its place, so that
 * the page starts where the one before it ended, but is not in it.
 */
export function pageOf(w: Wanted, rows: readonly SearchRow[], added: readonly SearchRow[], from: number, counts: (r: SearchRow) => boolean): SearchRow[] {
  const all: (SearchRow | undefined)[] = [];
  let i = 0;
  const next = () => {
    const r = added[i++];
    all.push(counts(r) ? r : undefined);
  };
  for (const r of rows) {
    while (i < added.length && (w.newestFirst ? added[i].created > r.created : added[i].created < r.created)) next();
    all.push(r);
  }
  while (i < added.length) next();
  const page = all.slice(w.offset - from).filter((r) => r !== undefined);
  return w.limit ? page.slice(0, w.limit) : page;
}
