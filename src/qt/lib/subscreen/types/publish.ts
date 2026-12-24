// Ported from Subscreen src/hooks/usePublishTitle.ts @ ee4455e; keep in step with it.
// Types only: the exported interfaces and types of the hook, nothing that runs.
import type { CatalogItem, CreditRole, PersonRef, TitleRef } from './title';
import type { WatchNextRef } from '../utils/qdnParse';
import type { EpisodeKind } from '../utils/seriesGroup';
import type { VideoFrames } from '../utils/videoExtracts';

export interface EpisodeDraft {
  file: File;
  title: string;
  season?: number;
  episode?: number;
  episodeKind?: EpisodeKind;
  /** The title was generated (series title + code), not typed: it follows the series title. */
  autoTitle?: boolean;
  /** Hover snapshots taken while the form is filled in. */
  frames?: VideoFrames;
}

export interface CreditDraft {
  displayName: string;
  role: CreditRole;
  character?: string;
  personRef?: PersonRef;
}

export interface PublishDraft {
  kind: 'movie' | 'series';
  title: string;
  description: string;
  category: number;
  /** Its one genre from before, taken over from the series the episodes join. */
  subcategory?: number;
  /** What it is, the main genre first (lib/genres.ts). */
  genres?: number[];
  year?: number;
  coverImage?: string;
  file?: File;
  movieFrames?: VideoFrames;
  episodes: EpisodeDraft[];
  credits?: CreditDraft[];
  /** Published with the title, at the title's trailer identifier. */
  trailer?: File;
  /** A movie only: one of the publisher's collections it joins in the same batch. */
  collection?: { ref: TitleRef; title: string };
  /** A series only: one of the publisher's series the episodes are added to, at the end. */
  addTo?: { ref: TitleRef; title: string };
  /** A movie only: up to two listings to play next (B.5), written into the movie's listing. */
  watchNext?: WatchNextRef[];
}

export type PublishResult =
  | { status: 'published'; item: CatalogItem; local: boolean }
  | { status: 'partial'; item: CatalogItem; missing: number; total: number }
  /** Nothing landed (declined in Hub, closed, or failed): the form is kept, no toast. */
  | { status: 'stopped' }
  | { status: 'invalid' };

export interface PartialPublish {
  item: CatalogItem;
  missing: number;
  total: number;
  /** The video(s) and metadata/playlist landed: the title exists, only extras are missing. */
  titleExists: boolean;
  /** The trailer is among the missing parts. */
  trailerMissing: boolean;
  /** Cast & crew (people or the credits list) are among the missing parts. */
  creditsMissing: boolean;
  /** The collection the movie wasn't added to, by name. */
  collectionMissing?: string;
}

export interface PublishPlan {
  resources: number;
  /** Hub confirmations (batches of at most 20 resources). */
  batches: number;
  cost: number;
}
