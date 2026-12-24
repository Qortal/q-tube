// Ported from Subscreen src/utils/seriesBundle.ts @ ee4455e; keep in step with it.
import {
  CATEGORY_MOVIES,
  CATEGORY_SERIES,
  QTUBE_PLAYLIST_BASE,
  QTUBE_VIDEO_BASE,
} from '../constants/qdn';
import type { TitleRef } from '../types/title';
import { sanitizeIdentifierPart } from './hash';
import { extractTextFromHtml, textToHtml } from './html';
import { titleYear } from './releaseYear';
import { playlistMetaDescription } from './titleEdit';

/** One of a publisher's videos that isn't in a playlist yet. */
export interface BundleCandidate {
  ref: TitleRef;
  title: string;
  description: string;
  category: number;
  created?: number;
}

/** One of the publisher's collections (a Movies playlist), to add movies to or take some out. */
export interface PublisherCollection {
  ref: TitleRef;
  title: string;
  subcategory?: number;
  genres?: number[];
  /** Its movies in order. A movie that isn't among the publisher's videos keeps its label. */
  movies: BundleCandidate[];
}

/** What the bundle dialog picks from. */
export interface BundleSources {
  /** Videos no playlist of the publisher holds: what a series is made of. */
  loose: BundleCandidate[];
  /** All the publisher's movies: one movie can be in several collections. */
  movies: BundleCandidate[];
  /** Videos filed under another Q-Tube category, so not on Subscreen. */
  elsewhere: BundleCandidate[];
  collections: PublisherCollection[];
}

/** What a chosen video's document adds to its playlist row. */
export interface BundleEpisodeDetails {
  code?: string;
  duration?: number;
  quality?: number;
  image?: string;
}

const SHARED_DESCRIPTION_LEN = 36;
const MIN_SUGGESTED = 2;

/** "First Wave (1998): Framed for murder…" names its show. */
function showNameFromDescription(description: string) {
  return /^([^:\n]{2,60}):\s/.exec(description.trim())?.[1]?.trim() || '';
}

/**
 * Videos that look like one show: they share the start of their description, which is
 * what a publisher repeats on every episode. Largest group first.
 */
export function suggestBundles(candidates: BundleCandidate[]) {
  const groups = new Map<string, BundleCandidate[]>();
  for (const candidate of candidates) {
    const key = candidate.description.trim().toLowerCase().slice(0, SHARED_DESCRIPTION_LEN);
    if (key.length < SHARED_DESCRIPTION_LEN) continue;
    groups.set(key, [...(groups.get(key) || []), candidate]);
  }
  return [...groups.values()]
    .filter((rows) => rows.length >= MIN_SUGGESTED)
    .sort((a, b) => b.length - a.length)
    .map((rows) => ({ name: showNameFromDescription(rows[0].description), rows }));
}

/** A collection starts in release order: a movie joins after those released before it. */
export function withMovie<T extends { title?: string; year?: number }>(rows: T[], row: T) {
  const year = titleYear(row);
  const at = year ? rows.findIndex((other) => (titleYear(other) || 0) > year) : -1;
  return at < 0 ? [...rows, row] : [...rows.slice(0, at), row, ...rows.slice(at)];
}

/** A collection's description lists its movies: true when its publisher wrote their own. */
export function hasOwnDescription(description: unknown, titles: string[]) {
  const text = typeof description === 'string' ? description.replace(/\s+/g, '') : '';
  return Boolean(text) && text !== titles.join('').replace(/\s+/g, '');
}

function searchWords(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Finds "Iron Sky 2 - The Coming Race." for "iron sky 2 coming race (2019)": every word
 * counts, in any order and without punctuation, except a year the title doesn't give.
 */
export function matchesTitleSearch(title: string, query: string) {
  const words = searchWords(title);
  const hasYear = words.some((word) => /^(?:19|20)\d{2}$/.test(word));
  return searchWords(query).every(
    (word) =>
      words.some((other) => other.startsWith(word)) ||
      (!hasYear && /^(?:19|20)\d{2}$/.test(word))
  );
}

/** A series groups episodes; a collection groups movies that stay in Movies. */
export type BundleKind = 'series' | 'collection';

/**
 * The same playlist Publish creates, so it reads the same on Subscreen and Q-Tube. A
 * collection is a Movies playlist without season or episode numbers.
 */
export function buildBundleResource(input: {
  kind?: BundleKind;
  publisher: string;
  uniqueId: string;
  title: string;
  description: string;
  subcategory?: number;
  year?: number;
  season?: number;
  episodes: { candidate: BundleCandidate; details: BundleEpisodeDetails }[];
  /** Kept as written instead of made from `description`. */
  htmlDescription?: string;
  /** A playlist published again: its identifier stays, and so do its other fields. */
  replace?: { identifier: string; document: Record<string, unknown> };
}) {
  const title = input.title.trim();
  const collection = input.kind === 'collection';
  const category = collection ? CATEGORY_MOVIES : CATEGORY_SERIES;
  const htmlDescription = input.htmlDescription || textToHtml(input.description.trim());
  // From the text, not the HTML: a <br /> between two movie titles would join them.
  const fullDescription = input.htmlDescription
    ? extractTextFromHtml(htmlDescription)
    : input.description.replace(/\s+/g, ' ').trim();
  const videos = input.episodes.map(({ candidate, details }, index) => ({
    // A Q-Tube playlist can hold another publisher's video: it keeps their name.
    name: candidate.ref.name || input.publisher,
    identifier: candidate.ref.identifier,
    service: 'DOCUMENT',
    ...(collection
      ? {}
      : {
          code: details.code,
          season: input.season ?? 1,
          episode: index + 1,
          episodeKind: 'episode',
          episodeTitle: candidate.title,
        }),
    label: candidate.title,
    order: index,
    duration: details.duration,
    quality: details.quality,
  }));
  const subcategory = input.subcategory ?? '';
  const kept = input.replace?.document;
  const document = {
    ...kept,
    title,
    version: 1,
    description: fullDescription,
    htmlDescription,
    image:
      (typeof kept?.image === 'string' && kept.image) ||
      input.episodes.find(({ details }) => details.image)?.details.image,
    videos,
    commentsId:
      (typeof kept?.commentsId === 'string' && kept.commentsId) ||
      `${QTUBE_PLAYLIST_BASE}_cm_${input.uniqueId}`,
    category,
    subcategory,
    ...(input.year ? { year: input.year } : {}),
  };
  return {
    document,
    resource: {
      name: input.publisher,
      service: 'PLAYLIST',
      identifier:
        input.replace?.identifier ||
        `${QTUBE_PLAYLIST_BASE}${sanitizeIdentifierPart(title) || input.kind || 'series'}_${input.uniqueId}`,
      title: title.slice(0, 50),
      description: playlistMetaDescription(category, subcategory, videos, fullDescription),
      filename: 'playlist.json',
      tag1: QTUBE_VIDEO_BASE,
    },
  };
}
