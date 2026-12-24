// Ported from Subscreen src/utils/publishers.ts @ ee4455e; keep in step with it.
import { GROUPED_SERIES_NAME } from '../constants/qdn';
import type { CatalogItem } from '../types/title';
import { isGroupedSeriesRef } from './seriesGroup';

function usableName(name?: string) {
  const trimmed = name?.trim();
  if (!trimmed || trimmed === GROUPED_SERIES_NAME) return '';
  return trimmed;
}

export function publisherNames(item: CatalogItem): string[] {
  if (item.publishers?.length) {
    return [...new Set(item.publishers.map(usableName).filter(Boolean))];
  }
  const names = new Set<string>();
  const fromRef = usableName(item.ref.name);
  if (fromRef && !isGroupedSeriesRef(item.ref)) names.add(fromRef);
  const fromPoster = usableName(item.posterRef?.name);
  if (fromPoster) names.add(fromPoster);
  const fromComments = usableName(item.commentsName);
  if (fromComments) names.add(fromComments);
  for (const episode of item.episodes || []) {
    const fromEpisode = usableName(episode.name);
    if (fromEpisode) names.add(fromEpisode);
  }
  return [...names];
}

export function samePublisher(left?: string, right?: string) {
  return Boolean(left && right && left.trim().toLowerCase() === right.trim().toLowerCase());
}

