// Ported from Subscreen src/utils/qdnParse.ts @ ee4455e; keep in step with it.
import { cleanGenres, kindOf } from '../../genres';
import { validYear } from './releaseYear';
import type {
  PersonDocument,
  PlaylistMetadataDocument,
  VideoMetadataDocument,
  VideoRef,
} from '../types/title';
import { normalizeExtracts } from './videoExtracts';

export const PERSON_BIO_MAX = 2000;
export const PERSON_NAME_MAX = 80;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * QDN "delete" convention (guide 7.13): a body of "D" (published as data64 "RA=="),
 * or a JSON object flagged deleted/cleared.
 */
export function isTombstone(value: unknown): boolean {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === 'D' || trimmed === 'RA==';
  }
  if (isPlainObject(value)) return value.deleted === true || value.cleared === true;
  return false;
}

function text(value: unknown, max = 100_000): string | undefined {
  if (typeof value === 'string') return value.slice(0, max);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function finite(value: unknown): number | undefined {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean') {
    return undefined;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

const EPISODE_KINDS = new Set(['episode', 'chapter', 'part']);

export interface WatchNextRef { service: 'DOCUMENT'; name: string; identifier: string }
export const WATCH_NEXT_MAX = 2;
// Any characters: 12 of 54,121 live listing ids (2026-12-09) hold spaces or accents, e.g.
// 'qtube_vid_judging-freedom-aaron-maté-tr_782766_metadata'. None is over 64 chars.
const WATCH_NEXT_ID = /^qtube_vid_.+_metadata$/;
export function parseWatchNext(value: unknown, self?: { name: string; identifier: string }): WatchNextRef[] {
  if (!Array.isArray(value)) return [];
  const out: WatchNextRef[] = [];
  const seen = new Set<string>();
  if (self) seen.add(`${self.name.trim().toLowerCase()}/${self.identifier}`);
  for (const v of value) {
    if (!v || typeof v !== 'object') continue;
    const e = v as Record<string, unknown>;
    if (e.service !== undefined && e.service !== 'DOCUMENT') continue; // future refs (e.g. PLAYLIST) are skipped, not errors
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    const identifier = typeof e.identifier === 'string' ? e.identifier.trim() : '';
    if (!name || name.length > 40 || identifier.length > 64 || !WATCH_NEXT_ID.test(identifier)) continue;
    const key = `${name.toLowerCase()}/${identifier}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ service: 'DOCUMENT', name, identifier });
    if (out.length === WATCH_NEXT_MAX) break;
  }
  return out;
}

export function parseVideoRef(value: unknown, fallbackService = 'DOCUMENT'): VideoRef | null {
  if (!isPlainObject(value)) return null;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const identifier = typeof value.identifier === 'string' ? value.identifier.trim() : '';
  if (!name || !identifier) return null;
  const ref: VideoRef = {
    name,
    identifier,
    service: typeof value.service === 'string' && value.service ? value.service : fallbackService,
  };
  const code = text(value.code, 64);
  if (code) ref.code = code;
  const season = finite(value.season);
  if (season !== undefined) ref.season = season;
  const episode = finite(value.episode);
  if (episode !== undefined) ref.episode = episode;
  const episodeTitle = text(value.episodeTitle, 300);
  if (episodeTitle) ref.episodeTitle = episodeTitle;
  if (typeof value.episodeKind === 'string' && EPISODE_KINDS.has(value.episodeKind)) {
    ref.episodeKind = value.episodeKind as VideoRef['episodeKind'];
  }
  const quality = finite(value.quality);
  if (quality !== undefined) ref.quality = quality;
  const order = finite(value.order);
  if (order !== undefined) ref.order = order;
  const label = text(value.label, 300);
  if (label) ref.label = label;
  const duration = finite(value.duration);
  if (duration !== undefined) ref.duration = duration;
  return ref;
}

/** Normalised view of a Q-Tube video metadata document (DOCUMENT qtube_vid_..._metadata). */
export function parseVideoDocument(value: unknown): VideoMetadataDocument | null {
  if (!isPlainObject(value) || isTombstone(value)) return null;
  const doc: VideoMetadataDocument = {
    title: (text(value.title, 500) || '').trim(),
    category: finite(value.category) ?? 0,
  };
  const version = finite(value.version);
  if (version !== undefined) doc.version = version;
  doc.fullDescription = text(value.fullDescription);
  doc.htmlDescription = text(value.htmlDescription);
  doc.videoImage = typeof value.videoImage === 'string' ? value.videoImage : undefined;
  doc.videoReference = parseVideoRef(value.videoReference, 'VIDEO') ?? undefined;
  doc.extracts = normalizeExtracts(value.extracts);
  doc.commentsId = text(value.commentsId, 200);
  doc.subcategory = finite(value.subcategory);
  const genres = cleanGenres(value.genres, kindOf(doc.category));
  if (genres.length) doc.genres = genres;
  doc.year = validYear(value.year);
  doc.code = text(value.code, 64);
  doc.videoType = text(value.videoType, 100);
  doc.filename = text(value.filename, 300);
  doc.fileSize = finite(value.fileSize);
  doc.duration = finite(value.duration);
  doc.quality = finite(value.quality);
  doc.videoWidth = finite(value.videoWidth);
  doc.videoHeight = finite(value.videoHeight);
  doc.width = finite(value.width);
  doc.height = finite(value.height);
  doc.resolution = text(value.resolution, 50);
  doc.videoCodec = text(value.videoCodec, 50)?.trim().toLowerCase() || undefined;
  const wn = parseWatchNext(value.watchNext); if (wn.length) doc.watchNext = wn;
  return doc;
}

/** Normalised view of a Q-Tube playlist (PLAYLIST qtube_playlist_...). */
export function parsePlaylistDocument(value: unknown): PlaylistMetadataDocument | null {
  if (!isPlainObject(value) || isTombstone(value)) return null;
  const videos = Array.isArray(value.videos)
    ? value.videos
        .slice(0, 1000)
        .map((video) => parseVideoRef(video))
        .filter((video): video is VideoRef => Boolean(video))
    : undefined;
  const doc: PlaylistMetadataDocument = {
    title: (text(value.title, 500) || '').trim(),
    category: finite(value.category) ?? 0,
  };
  const version = finite(value.version);
  if (version !== undefined) doc.version = version;
  doc.description = text(value.description);
  doc.htmlDescription = text(value.htmlDescription);
  doc.image = typeof value.image === 'string' ? value.image : undefined;
  doc.videos = videos;
  doc.commentsId = text(value.commentsId, 200);
  doc.subcategory = finite(value.subcategory);
  const genres = cleanGenres(value.genres, kindOf(doc.category));
  if (genres.length) doc.genres = genres;
  doc.year = validYear(value.year);
  return doc;
}

export function parsePersonDocument(value: unknown): PersonDocument | null {
  if (!isPlainObject(value) || isTombstone(value)) return null;
  const displayName =
    typeof value.displayName === 'string'
      ? value.displayName.trim().slice(0, PERSON_NAME_MAX)
      : '';
  if (!displayName) return null;
  const doc: PersonDocument = { displayName };
  if (typeof value.bio === 'string' && value.bio.trim()) {
    doc.bio = value.bio.trim().slice(0, PERSON_BIO_MAX);
  }
  if (typeof value.photo === 'string' && value.photo) {
    const photo = value.photo.trim();
    if (photo.startsWith('data:image/') || /^[A-Za-z0-9+/=\s]+$/.test(photo.slice(0, 200))) {
      doc.photo = photo;
    }
  }
  return doc;
}
