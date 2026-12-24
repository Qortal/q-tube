// Ported from Subscreen src/types/title.ts @ ee4455e; keep in step with it.
import type { Service } from 'qapp-core';
import type { WatchNextRef } from '../utils/qdnParse';

export interface TitleRef {
  name: string;
  identifier: string;
  service: Service;
}

export interface VideoRef {
  name: string;
  identifier: string;
  service: string;
  code?: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  episodeKind?: 'episode' | 'chapter' | 'part';
  quality?: number;
  order?: number;
  label?: string;
  duration?: number;
}

export type TitleKind = 'video' | 'playlist';

/** Every credit role Subscreen understands. Q-Tube never reads credits. */
export const CREDIT_ROLES = [
  'director',
  'actor',
  'writer',
  'producer',
  'composer',
  'cinematographer',
  'editor',
] as const;
export type CreditRole = (typeof CREDIT_ROLES)[number];
export type CrewRole = Exclude<CreditRole, 'actor'>;
export const CREW_ROLES: readonly CrewRole[] = CREDIT_ROLES.filter(
  (role): role is CrewRole => role !== 'actor'
);

export function isCreditRole(value: unknown): value is CreditRole {
  return typeof value === 'string' && (CREDIT_ROLES as readonly string[]).includes(value);
}

export interface CatalogItem {
  ref: TitleRef;
  kind: TitleKind;
  title: string;
  description: string;
  htmlDescription?: string;
  poster?: string;
  posterRef?: TitleRef;
  extracts?: string[];
  category: number;
  subcategory?: number;
  /** Q-Tube: its exact genres, the main one first (lib/genres.ts). */
  genres?: number[];
  created?: number;
  /** Release year set by the publisher (see titleYear for one in the title). */
  year?: number;
  duration?: number;
  /** What the card shows: worked out by resolveCatalogQuality. */
  quality?: number;
  /** The quality the listing itself states, measured by the app that published it. */
  listedQuality?: number;
  /** The listing's video codec ("av1", "h264"), when it names one. */
  videoCodec?: string;
  videoReference?: VideoRef;
  episodes?: VideoRef[];
  sources?: TitleRef[];
  /** The same show from other publishers, kept whole. The first is the one in lists. */
  versions?: SeriesVersion[];
  /** Publishers' copies of this movie the list combined into this card. */
  copyCount?: number;
  filename?: string;
  fileSize?: number;
  commentsId?: string;
  commentsName?: string;
  publishers?: string[];
  /** Set when the publisher replaced the metadata with a tombstone. */
  removed?: boolean;
  /**
   * Set when its owner just moved it from here to this Q-Tube category, outside
   * Subscreen (an edit patch): it stays on Q-Tube but leaves every Subscreen list.
   */
  movedTo?: number;
  /** Up to two listings the publisher picked to play next (B.5); never the item itself. */
  watchNext?: WatchNextRef[];
}

export interface VideoMetadataDocument {
  title: string;
  version?: number;
  fullDescription?: string;
  htmlDescription?: string;
  videoImage?: string;
  videoReference?: VideoRef;
  extracts?: string[];
  commentsId?: string;
  category: number;
  subcategory?: number;
  /** Q-Tube: its exact genres, the main one first (lib/genres.ts). */
  genres?: number[];
  /** Subscreen's own field: Q-Tube ignores it. */
  year?: number;
  code?: string;
  videoType?: string;
  filename?: string;
  fileSize?: number;
  duration?: number;
  quality?: number;
  videoWidth?: number;
  videoHeight?: number;
  width?: number;
  height?: number;
  resolution?: string;
  /** "av1", "h264", "hevc" or "vp9". */
  videoCodec?: string;
  /** Up to two listings the publisher picked to play next (B.5). */
  watchNext?: WatchNextRef[];
}

export interface PlaylistMetadataDocument {
  title: string;
  version?: number;
  description?: string;
  htmlDescription?: string;
  image?: string;
  videos?: VideoRef[];
  commentsId?: string;
  category: number;
  subcategory?: number;
  /** Q-Tube: its exact genres, the main one first (lib/genres.ts). */
  genres?: number[];
  /** Subscreen's own field: Q-Tube ignores it. */
  year?: number;
}

export interface SeriesVersion {
  ref: TitleRef;
  publisher: string;
  episodeCount: number;
  quality?: number;
  /** The version's own series, on the entry in lists only. */
  item?: CatalogItem;
}

export interface RatingDocument {
  titleRef: TitleRef;
  /** 1-10. 0 (or cleared/deleted flags) is a tombstone: the rating was withdrawn. */
  score: number;
  cleared?: boolean;
}

export interface TrailerDocument {
  titleRef: TitleRef;
  video: VideoRef;
  filename?: string;
  title?: string;
}

export interface PersonRef {
  name: string;
  identifier: string;
  service: Service;
}

export interface PersonDocument {
  displayName: string;
  bio?: string;
  photo?: string;
}

export interface PersonProfileDocument {
  displayName: string;
  bio: string;
}

export interface CreditEntry {
  personRef: PersonRef;
  role: CreditRole;
  character?: string;
  displayName: string;
  /** Publisher of the document that holds this entry (version 2 docs only; set on read from the search row). */
  addedBy?: string;
  /** ms timestamp when the entry was added (version 2 docs). */
  at?: number;
}

export interface CreditRemoval {
  personRef: PersonRef;
  role: CreditRole;
  character?: string;
  displayName?: string;
  /** Always the publisher of the document that holds the removal (taken from the search row on read). */
  by: string;
  at: number;
}

export interface CreditsDocument {
  titleRef: TitleRef;
  people: CreditEntry[];
  /** Version 2: credits this publisher hid. Owner removals hide a credit for everyone. */
  removed?: CreditRemoval[];
  /** 2 = the document holds only its publisher's own entries. Missing = legacy merged copy. */
  version?: number;
}

export interface RatingSummary {
  average: number;
  count: number;
  userScore?: number;
}

export interface MergedPerson {
  ref: PersonRef;
  displayName: string;
  bio?: string;
  photo?: string;
  created?: number;
  roles?: CreditRole[];
  titleCount?: number;
  movieCount?: number;
  seriesCount?: number;
}
