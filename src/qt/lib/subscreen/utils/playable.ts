// Ported from Subscreen src/utils/playable.ts @ ee4455e; keep in step with it.
import type { CatalogItem, VideoRef } from '../types/title';

export function isPlayableVideoRef(
  ref?: Pick<VideoRef, 'name' | 'identifier'> | null
) {
  return Boolean(
    typeof ref?.name === 'string' &&
      ref.name.trim() &&
      typeof ref.identifier === 'string' &&
      ref.identifier.trim()
  );
}

export function resolvePlayableVideo(item?: CatalogItem | null): VideoRef | undefined {
  if (!item) return undefined;
  if (isPlayableVideoRef(item.videoReference)) return item.videoReference;
  if (item.ref.service === 'VIDEO' && isPlayableVideoRef(item.ref)) {
    return {
      name: item.ref.name,
      identifier: item.ref.identifier,
      service: 'VIDEO',
    };
  }
  return undefined;
}

export function isListableTitle(item: CatalogItem) {
  if (item.removed) return false;
  if (item.episodes?.length) return item.episodes.some(isPlayableVideoRef);
  return Boolean(resolvePlayableVideo(item));
}

export function isCatalogCandidate(item: CatalogItem) {
  if (item.removed) return false;
  if (isListableTitle(item)) return true;
  const identifier = item.ref.identifier || '';
  return (
    identifier.startsWith('qtube_vid_') ||
    identifier.startsWith('qtube_playlist_') ||
    identifier.startsWith('subscreen_series_')
  );
}
