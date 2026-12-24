// TV Series on a phone (GO): the first screen comes from one search of the published series
// playlists, rows only (no bodies). The full grouping of every series video follows later and
// reads the same first page from the search cache, so this costs no extra request.
import { QTUBE_PLAYLIST_BASE, CATEGORY_SERIES } from '../../lib/subscreen/constants/qdn';
import { filedFromHeader } from '../../lib/genres';
import type { CatalogItem } from '../../lib/subscreen/types/title';
import { deriveCommentsId, isTombstoneHit, searchResources, WHOLE_LIST_PAGE, type QdnSearchHit } from '../../lib/subscreen/utils/qdn';

/** Shown of it, the newest: enough for the first screen. */
const FIRST_SHOWN = 40;

const describe = (hit: QdnSearchHit) => hit.metadata?.description || hit.description || '';

function parseCategory(description: string) {
  const category = description.match(/(?:^|[^\w])category:(\d+)(?!\d)/);
  const subcategory = description.match(/subcategory:(\d+)(?!\d)/);
  return { category: category ? Number(category[1]) : 0, subcategory: subcategory ? Number(subcategory[1]) : undefined, genres: filedFromHeader(description).genres };
}

/** "qtube_playlist_the-prisoner_Ab12Cd" → "The Prisoner" (as the grouping names an untitled row). */
function titleFromIdentifier(identifier: string) {
  const slug = identifier
    .replace(/^qtube_playlist_/i, '')
    .replace(/_[a-zA-Z0-9]{4,10}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return slug ? slug.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : 'Untitled';
}

function seriesRow(hit: QdnSearchHit): CatalogItem | null {
  if (isTombstoneHit(hit) || !hit.name || !hit.identifier) return null;
  const description = describe(hit);
  const parsed = parseCategory(description);
  const category = Number(hit.metadata?.category) || parsed.category;
  if (category && category !== CATEGORY_SERIES) return null;
  const title = hit.metadata?.title?.trim() || titleFromIdentifier(hit.identifier);
  return {
    ref: { service: 'PLAYLIST', name: hit.name, identifier: hit.identifier },
    kind: 'playlist',
    title,
    description: description.replace(/^\*\*category:[^*]+\*\*/, '').trim(),
    category: CATEGORY_SERIES,
    subcategory: parsed.subcategory,
    genres: parsed.genres,
    created: hit.created,
    commentsId: deriveCommentsId(hit.identifier, 'playlist'),
    commentsName: hit.name,
  };
}

/** The newest published TV series playlists, from one search (no playlist bodies): the first page the full grouping asks for too. */
export async function publishedSeriesPage(): Promise<CatalogItem[]> {
  const hits = await searchResources({
    service: 'PLAYLIST',
    identifier: QTUBE_PLAYLIST_BASE,
    description: `category:${CATEGORY_SERIES};`,
    limit: WHOLE_LIST_PAGE,
    offset: 0,
    includeMetadata: true,
  });
  const seen = new Set<string>();
  const out: CatalogItem[] = [];
  for (const hit of hits.slice(0, FIRST_SHOWN)) {
    const item = seriesRow(hit);
    if (!item) continue;
    const key = `${item.ref.name.toLowerCase()}/${item.ref.identifier}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.sort((a, b) => (b.created || 0) - (a.created || 0));
}
