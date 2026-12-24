// Ported from Subscreen src/utils/titleOwnership.ts @ ee4455e; keep in step with it.
import { CATEGORY_MOVIES, GROUPED_SERIES_NAME } from '../constants/qdn';
import type { CatalogItem, TitleRef, VideoRef } from '../types/title';
import { samePublisher } from './publishers';
import { editableDocumentRef } from './qdn';
import { formatEpisodeCode, isGroupedSeriesRef } from './seriesGroup';

/** A document the viewer may republish from the title page. */
export interface EditTarget {
  /** The metadata document itself: DOCUMENT `qtube_vid_…_metadata` or PLAYLIST `qtube_playlist_…`. */
  ref: TitleRef;
  kind: 'video' | 'playlist';
  /** Menu label, e.g. "Series details" or "Episode S01E02". */
  label: string;
  /** The publisher name exactly as on QDN. */
  owner: string;
  /** True when `owner` is the active name, so it can publish right now. */
  active: boolean;
  /** 'title': the page's own document (or a playlist of a grouped series); 'episode': one episode's video document. */
  scope: 'title' | 'episode';
  /** Removal is offered for the page's own documents only, never for one episode. */
  removable: boolean;
  /**
   * Episodes only: the series on this page comes (at least partly) from a playlist, which
   * may keep listing this episode after it is moved to another Q-Tube category.
   */
  inPlaylist?: boolean;
  /** The page route this target was offered on (set by the title page), so a late result can tell. */
  routeKey?: string;
}

/** Case-insensitive name match against the viewer's names; never the virtual grouped-series name. */
export function ownsName(publisher: string | undefined, names: Array<string | null | undefined>) {
  const name = publisher?.trim();
  if (!name || name.toLowerCase() === GROUPED_SERIES_NAME) return false;
  return names.some((owned) => samePublisher(owned || undefined, name));
}

export function documentKey(ref: TitleRef) {
  const doc = editableDocumentRef(ref) || ref;
  return `${doc.service}:${doc.name.trim().toLowerCase()}:${doc.identifier}`;
}

/** True when both refs point at the same metadata document (VIDEO vs DOCUMENT _metadata twins match). */
export function sameDocument(a?: TitleRef | null, b?: TitleRef | null) {
  return Boolean(a && b && documentKey(a) === documentKey(b));
}

export function episodeRef(episode: VideoRef): TitleRef | null {
  const service = episode.service || 'VIDEO';
  if (service !== 'VIDEO' && service !== 'DOCUMENT') return null;
  if (!episode.name?.trim() || !episode.identifier?.trim()) return null;
  return {
    service: service as TitleRef['service'],
    name: episode.name.trim(),
    identifier: episode.identifier.trim(),
  };
}

/**
 * Everything on this page the viewer owns and could edit, page document first.
 * `item.ref` can be a grouped series ('subscreen') even for the viewer's own playlist
 * route, so the route ref and every playlist source are checked too. The selected
 * episode's own video document is offered last.
 */
export function editableTargets(
  item: CatalogItem,
  routeRef: TitleRef | null,
  activeName: string | null,
  names: string[],
  episodeIndex?: number
): EditTarget[] {
  const owned = [activeName, ...names];
  const targets: EditTarget[] = [];
  const seen = new Set<string>();
  const add = (
    ref: TitleRef,
    kind: EditTarget['kind'],
    label: string,
    scope: EditTarget['scope'],
    inPlaylist?: boolean
  ) => {
    if (isGroupedSeriesRef(ref) || !ownsName(ref.name, owned)) return;
    const doc = editableDocumentRef(ref);
    if (!doc) return;
    const key = documentKey(doc);
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({
      ref: doc,
      kind,
      label,
      owner: ref.name.trim(),
      active: samePublisher(ref.name, activeName || undefined),
      scope,
      removable: scope === 'title',
      ...(inPlaylist ? { inPlaylist } : {}),
    });
  };

  const series = item.kind === 'playlist' || Boolean(item.episodes?.length);
  const collection = item.kind === 'playlist' && item.category === CATEGORY_MOVIES;
  add(
    item.ref,
    item.ref.service === 'PLAYLIST' ? 'playlist' : 'video',
    collection ? 'Collection details' : series ? 'Series details' : 'Title details',
    'title'
  );
  if (routeRef) {
    add(
      routeRef,
      routeRef.service === 'PLAYLIST' ? 'playlist' : 'video',
      routeRef.service === 'PLAYLIST' ? 'Series playlist' : 'Title details',
      'title'
    );
  }
  const sources = (item.sources || []).filter((source) => source.service === 'PLAYLIST');
  for (const source of sources) {
    add(source, 'playlist', sources.length > 1 ? `Playlist by ${source.name}` : 'Series playlist', 'title');
  }
  const episode = episodeIndex != null ? item.episodes?.[episodeIndex] : undefined;
  const ref = episode ? episodeRef(episode) : null;
  if (episode && ref) {
    const code = formatEpisodeCode(episode.season, episode.episode, episode.episodeKind);
    const inPlaylist =
      item.ref.service === 'PLAYLIST' || (item.sources || []).some((row) => row.service === 'PLAYLIST');
    const label = collection
      ? episode.label || `Movie ${(episodeIndex ?? 0) + 1}`
      : `Episode ${code || (episodeIndex ?? 0) + 1}`;
    add(ref, 'video', label, 'episode', inPlaylist);
  }
  return targets;
}
