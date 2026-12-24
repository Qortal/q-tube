// Publishing videos in Q-Tube's QDN format: each video file as a VIDEO resource
// (`qtube_vid_<slug>_<id>`) plus its metadata DOCUMENT (`…_metadata`), and optionally a
// playlist that lists them. The records match what the original Q-Tube editor writes (and what
// LinQ writes), so every Q-Tube version and the other apps that read this format show them.
//
// Publishing is one request (one confirmation) for up to 20 resources: each video's file, then its
// listing, then its subtitles, and the playlist last. Hub and GO send a request's resources one
// by one, in order, so a listing goes only once its file is on the node. They keep going after a
// failure, though: a listing can go through while its file did not. The publish window finds
// such a listing and sends just its file again, under the same identifier.
//
// On a public node with a file it may refuse, publishing takes two requests instead: the files,
// then the listings of the files that went through.
import { genreForWrite } from './categories';
import { genresKey, headerCodes, qdnDescription } from './genres';
import { getJson, getText, query, randomSuffix, search, toBase64, type SearchRow } from './core';
import { clearGone } from './gone';
import { forgetMissing } from './missingDetails';
import type { WatchNextRef } from './metaDoc';
import { withFooterLink } from './videoLinks';

export const VIDEO_BASE = 'qtube_vid_';
export const PLAYLIST_BASE = 'qtube_playlist_';
/** Hub and GO refuse a file over 2000 MiB, and the whole request with it, before they ask. */
export const MAX_VIDEO_BYTES = 2000 * 1024 * 1024;
/** Resources in one request: Core refuses an account's 26th unconfirmed transaction. */
export const PER_REQUEST = 20;
/** Bytes of files in one request: Hub refuses a request with more than 8 GiB. */
export const MAX_REQUEST_FILE_BYTES = 7 * 1024 ** 3;
export const TITLE_MAX = 180;
/** Hover frames, one from each quarter of the video. */
export const EXTRACT_COUNT = 4;
/**
 * The most a listing (metadata or playlist DOCUMENT) may weigh, as Hub sends it: base64 text in
 * one request. Public nodes refuse request bodies over 1 MiB; this leaves room to spare.
 */
export const DOCUMENT_BUDGET = 600_000;
/**
 * Public nodes refuse request bodies over 1 MiB, and Hub and GO send a file in parts of up to
 * 5 MiB, so a larger video does not get through one.
 */
export const PUBLIC_NODE_FILE_LIMIT = 1_000_000;
const QDN_TITLE_MAX = 50;
/** The QDN description's text, after its `**category:…**` header (the original editor's cut). */
const HEADER_DESCRIPTION_MAX = 150;
const PLAYLIST_DESCRIPTION_MAX = 120;
const ID_LENGTH = 6;
const CODE_LENGTH = 5;
const METADATA_FILENAME = 'video_metadata.json';
/** QDN's fee for one publish when the node cannot be asked (0.01 QORT). */
const DEFAULT_UNIT_FEE = 0.01;

// ---------------------------------------------------------------- text, as the original editor makes it

/** At most `max` UTF-16 units, without leaving half of a surrogate pair at the end. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const s = text.slice(0, max);
  const last = s.charCodeAt(s.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? s.slice(0, -1) : s;
}

/** Titles are one line: line breaks are dropped as they are typed. */
export const oneLine = (title: string) => title.replace(/[\r\n]+/g, '');

/** The slug in `qtube_vid_<slug>_<id>`: letters, digits and dashes, lower case, 30 at most. */
export function slugOf(title: string): string {
  return title
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim()
    .toLowerCase()
    .slice(0, 30);
}

/** A title from a file name: no extension, `_` as spaces, dotted names split into words. */
export function titleFromFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  let base = dot > 0 ? fileName.slice(0, dot) : fileName;
  if (!/\s/.test(base) && (base.match(/\./g) || []).length >= 2)
    base = base.replace(/\./g, ' ');
  return cut(
    oneLine(base).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim(),
    TITLE_MAX
  );
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** The description as typed, with `\n` line breaks and no trailing blank space. */
export function fullText(text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return clean.trim() ? clean : '';
}

/**
 * The description as the original editor's rich-text box stores it: one `<p>` per line, an
 * empty line as `<p><br></p>`, text escaped. No description is an empty string.
 */
export function descriptionHtml(text: string): string {
  const clean = fullText(text);
  if (!clean) return '';
  return clean
    .split('\n')
    .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`)
    .join('');
}

/**
 * A short one-line version of the description, whitespace collapsed (the editor's
 * `extractTextFromHTML`): for QDN's description field, which search results show.
 */
export function plainDescription(
  text: string,
  max = HEADER_DESCRIPTION_MAX
): string {
  return cut(text.replace(/\s+/g, ' ').trim(), max);
}

/** Characters that are not allowed in file names on the major systems. */
const fileNameSafe = (name: string) => name.replace(/[<>:"/\\|?*]/g, '');

function extensionOf(fileName: string): string {
  const parts = fileName.split('.');
  return (parts.length > 1 && parts.pop()) || 'mp4';
}

// ---------------------------------------------------------------- the records

/** A video's random parts. Kept for the whole publish window, so trying again updates the same video. */
export interface VideoKeys {
  /** `qtube_vid_<slug>_<id>`. */
  identifier: string;
  id: string;
  code: string;
}

/** A new playlist's random parts, kept the same way. */
export interface PlaylistKeys {
  identifier: string;
  id: string;
}

export function newVideoKeys(
  title: string,
  randomId: () => string = () => randomSuffix(ID_LENGTH),
  randomCode: () => string = () => randomSuffix(CODE_LENGTH)
): VideoKeys {
  const id = randomId();
  const code = randomCode();
  return {
    identifier: `${VIDEO_BASE}${slugOf(oneLine(title).trim())}_${id}`,
    id,
    code,
  };
}

export function newPlaylistKeys(
  title: string,
  randomId: () => string = () => randomSuffix(ID_LENGTH)
): PlaylistKeys {
  const id = randomId();
  return {
    identifier: `${PLAYLIST_BASE}${slugOf(oneLine(title).trim())}_${id}`,
    id,
  };
}

export interface VideoInput {
  file: File;
  title: string;
  /** Plain text; each line becomes a paragraph. */
  description: string;
  /** The thumbnail, an image data URL. */
  cover: string;
  /** Hover frames, image data URLs. */
  extracts: string[];
  /** Seconds. */
  duration: number;
  /** From an earlier try in this window; new ones are drawn when missing. */
  keys?: VideoKeys;
  /** Up to two listings that play next (B.5); written only when there are any. */
  watchNext?: WatchNextRef[];
  /** A checked link (lib/videoLinks), written as the description's last line. */
  link?: string | null;
}

/** The metadata DOCUMENT's JSON, keys in the original editor's order. */
export interface VideoMetadata {
  title: string;
  version: 1;
  /** The whole description as plain text, line breaks kept (as LinQ writes it). */
  fullDescription: string;
  htmlDescription: string;
  videoImage: string;
  videoReference: { name: string; identifier: string; service: 'VIDEO' };
  extracts: string[];
  commentsId: string;
  category: number;
  subcategory: number | '';
  /** What it is, exactly (lib/genres.ts); the two above are how older apps file it. */
  genres?: number[];
  code: string;
  videoType: string;
  filename: string;
  fileSize: number;
  duration: number;
  /** Up to two listings that play next, chosen by the publisher (absent when none). */
  watchNext?: WatchNextRef[];
}

export interface PublishResource {
  action: 'PUBLISH_QDN_RESOURCE';
  name: string;
  service: 'VIDEO' | 'DOCUMENT' | 'PLAYLIST' | 'FILE';
  identifier: string;
  title: string;
  description: string;
  tag1: string;
  filename?: string;
  data64?: string;
  file?: File;
  code?: string;
}

/**
 * The empty replacement that deletes a resource: a subtitle track, or a video's listing and file.
 * Never with a title: classic Q-Tube would list it.
 */
export interface Tombstone {
  action: 'PUBLISH_QDN_RESOURCE';
  name: string;
  service: 'FILE' | 'DOCUMENT' | 'VIDEO';
  identifier: string;
  data64: 'RA==';
}

/** The empty replacement of a subtitle track. */
export type FileTombstone = Tombstone & { service: 'FILE' };

export type PlaylistChoice =
  | { kind: 'none' }
  | {
      kind: 'new';
      title: string;
      description: string;
      cover: string;
      /** From an earlier try in this window; new ones are drawn when missing. */
      keys?: PlaylistKeys;
    }
  /** `doc` is the playlist's current JSON, read just before publishing. */
  | { kind: 'existing'; identifier: string; doc: Record<string, unknown> };

export interface PlannedVideo {
  title: string;
  identifier: string;
  metadataId: string;
  keys: VideoKeys;
  code: string;
  metadata: VideoMetadata;
  /** The file. */
  video: PublishResource;
  /** The listing: right after the file (in two steps, once the file went through). */
  document: PublishResource;
  /** Its subtitle tracks, sent after the listing. */
  subtitles: PublishResource[];
}

type PlaylistVideo = {
  identifier: string;
  service: string;
  name: string;
  code?: string;
  /** Subscreen series and collections number and name their entries. */
  order?: number;
  label?: string;
  season?: number;
  episode?: number;
};

export interface PlannedPlaylist {
  kind: 'new' | 'existing';
  identifier: string;
  title: string;
  /** A new playlist's random parts. */
  keys: PlaylistKeys | null;
  /** The playlist's JSON before this publish adds its videos. */
  doc: Record<string, unknown>;
  /** The videos it lists already. */
  before: PlaylistVideo[];
  /** Header values: how the playlist is filed, and its short description. */
  category: unknown;
  subcategory: unknown;
  genres: unknown;
  text: string;
}

export interface PublishPlan {
  name: string;
  videos: PlannedVideo[];
  /** Published last, listing the videos of this publish that went through. */
  playlist: PlannedPlaylist | null;
}

export interface PlanInput {
  name: string;
  videos: VideoInput[];
  category: number;
  subcategory: number | null;
  genres?: readonly number[] | null;
  playlist: PlaylistChoice;
  /** Random parts; replaceable so a plan can be compared with another editor's output. */
  randomId?: () => string;
  randomCode?: () => string;
}

/** A playlist's QDN header lists the codes of its first ten entries (the original editor's cut). */
const PLAYLIST_HEADER_CODES = 10;
/** An entry code: letters and digits, 12 at most. */
const CODE_START = /^[A-Za-z0-9]{1,12}/;

/**
 * An entry's code as a playlist lists it: the leading letters and digits (12 at most) of the
 * first candidate that has any, else ''. The original playlist editor left text after the code
 * (`abc12**more…`), and Subscreen's collection entries have no code at all.
 */
export function cleanCode(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c !== 'string' && typeof c !== 'number') continue;
    const m = CODE_START.exec(String(c).trim());
    if (m) return m[0];
  }
  return '';
}

/** The `code:` value of a video's QDN description header (`**category:1;subcategory:;code:abc12**…`), or ''. */
export function codeFromHeader(description: unknown): string {
  if (typeof description !== 'string') return '';
  const head = /^\*\*([\s\S]*?)(?:\*\*|$)/.exec(description)?.[1] ?? '';
  return cleanCode(/(?:^|;)code:([A-Za-z0-9]+)/.exec(head)?.[1]);
}

/**
 * A playlist's QDN description, as the original editor writes it:
 * `**category:C;subcategory:S;c:<code>;…**` with the codes of the first ten entries (after the
 * exact genres, when it has any), then the description as one line, 120 characters at most. An
 * entry without a usable code is listed as `c:;`, never as `c:undefined;` or with text left after
 * its code.
 */
export function playlistHeader(p: {
  category: unknown;
  subcategory: unknown;
  genres?: unknown;
  /** The entries in play order. */
  videos: readonly { code?: unknown }[];
  /** The playlist's description. */
  text: string;
}): string {
  const codes = p.videos
    .slice(0, PLAYLIST_HEADER_CODES)
    .map((v) => `c:${cleanCode(v.code)};`)
    .join('');
  return qdnDescription(headerCodes(p) + codes, plainDescription(p.text, PLAYLIST_DESCRIPTION_MAX));
}

/** Builds every request the publish sends, without sending anything. */
export function buildPlan(input: PlanInput): PublishPlan {
  const name = input.name.trim();
  if (!name) throw new Error('Your account needs a Qortal name to publish.');
  if (!input.videos.length) throw new Error('Add a video first.');
  const randomId = input.randomId ?? (() => randomSuffix(ID_LENGTH));
  const randomCode = input.randomCode ?? (() => randomSuffix(CODE_LENGTH));
  const category = input.category;
  // Subscreen's "Other" genres (116 / 216) are written as classic Q-Tube's 199 / 299.
  const subcategory: number | '' = genreForWrite(input.subcategory) ?? '';
  const filed = { category, subcategory, ...genresKey(input.genres) };

  const videos = input.videos.map((v): PlannedVideo => {
    const title = oneLine(v.title).trim();
    if (!title) throw new Error('Every video needs a title.');
    if (!v.cover) throw new Error(`Choose a thumbnail for “${title}”.`);
    const keys = v.keys ?? newVideoKeys(title, randomId, randomCode);
    const { identifier, id, code } = keys;
    // The link goes only into the description viewers read: QDN's short description (for search)
    // keeps the user's own words.
    const text = v.link ? withFooterLink(v.description, v.link) : v.description;
    const metadata: VideoMetadata = {
      title,
      version: 1,
      fullDescription: fullText(text),
      htmlDescription: descriptionHtml(text),
      videoImage: v.cover,
      videoReference: { name, identifier, service: 'VIDEO' },
      extracts: v.extracts,
      commentsId: `${VIDEO_BASE}_cm_${id}`,
      ...filed,
      code,
      videoType: v.file.type || 'video/mp4',
      filename: `${fileNameSafe(title).trim()}.${extensionOf(v.file.name)}`,
      fileSize: v.file.size,
      duration: v.duration,
      ...(v.watchNext?.length ? { watchNext: v.watchNext.slice(0, 2).map((p) => ({ service: 'DOCUMENT' as const, name: p.name, identifier: p.identifier })) } : {}),
    };
    const description = qdnDescription(`${headerCodes(filed)}code:${code}`, plainDescription(v.description));
    const qdnTitle = cut(title, QDN_TITLE_MAX);
    const document: PublishResource = {
      action: 'PUBLISH_QDN_RESOURCE',
      name,
      service: 'DOCUMENT',
      data64: toBase64(JSON.stringify(metadata)),
      title: qdnTitle,
      description,
      identifier: `${identifier}_metadata`,
      tag1: VIDEO_BASE,
      filename: METADATA_FILENAME,
      code,
    };
    const video: PublishResource = {
      action: 'PUBLISH_QDN_RESOURCE',
      name,
      service: 'VIDEO',
      file: v.file,
      title: qdnTitle,
      description,
      identifier,
      filename: v.file.name,
      tag1: VIDEO_BASE,
    };
    return {
      title,
      identifier,
      metadataId: `${identifier}_metadata`,
      keys,
      code,
      metadata,
      video,
      document,
      subtitles: [],
    };
  });

  let playlist: PlannedPlaylist | null = null;
  const choice = input.playlist;
  if (choice.kind === 'new') {
    const title = oneLine(choice.title).trim();
    if (!title) throw new Error('Give the new playlist a name.');
    const text = plainDescription(choice.description);
    const keys = choice.keys ?? newPlaylistKeys(title, randomId);
    playlist = {
      kind: 'new',
      identifier: keys.identifier,
      title,
      keys,
      // `videos` is filled in when the listings are sent; the keys stay in this order.
      doc: {
        title,
        version: 1,
        description: text,
        htmlDescription: descriptionHtml(choice.description),
        image: choice.cover,
        videos: [],
        commentsId: `${PLAYLIST_BASE}_cm_${keys.id}`,
        ...filed,
      },
      before: [],
      category,
      subcategory,
      genres: filed.genres,
      text,
    };
  } else if (choice.kind === 'existing') {
    playlist = {
      kind: 'existing',
      identifier: choice.identifier,
      title: String(choice.doc.title ?? ''),
      keys: null,
      doc: choice.doc,
      before: Array.isArray(choice.doc.videos)
        ? (choice.doc.videos as PlaylistVideo[])
        : [],
      category: choice.doc.category,
      subcategory: choice.doc.subcategory,
      genres: choice.doc.genres,
      text: String(choice.doc.description ?? ''),
    };
  }
  return { name, videos, playlist };
}

/** The playlist's resource key (the same however many videos it lists). */
export const playlistKey = (plan: PublishPlan) =>
  plan.playlist
    ? resourceKey({
        service: 'PLAYLIST',
        name: plan.name,
        identifier: plan.playlist.identifier,
      })
    : '';

/**
 * The video's listing without the watch-next picks in `gone` (`name/identifier`, name lower-cased):
 * picks of videos of this publish whose file did not go through. The same resource when none is.
 */
export function listingWithout(v: PlannedVideo, gone: Set<string>): PublishResource {
  const picks = v.metadata.watchNext ?? [];
  const kept = picks.filter((p) => !gone.has(`${p.name.toLowerCase()}/${p.identifier}`));
  if (kept.length === picks.length) return v.document;
  const { watchNext: _all, ...rest } = v.metadata;
  void _all;
  const metadata: VideoMetadata = kept.length ? { ...rest, watchNext: kept } : rest;
  return { ...v.document, data64: toBase64(JSON.stringify(metadata)) };
}

/** `S01E02`, `s1 e2` in a title: a series entry's season and episode. */
const SEASON_EPISODE = /\bS(\d{1,3})\s*E(\d{1,4})\b/i;

/** The playlist's JSON as published: what it listed before, then `listed` (in plan order). */
export function playlistBody(
  plan: PublishPlan,
  listed: PlannedVideo[]
): Record<string, unknown> & { videos: PlaylistVideo[] } {
  const pl = plan.playlist;
  if (!pl) throw new Error('This publish has no playlist.');
  // A Subscreen series or collection numbers and names its entries: new ones follow suit, when
  // the entries it has carry these fields. Its entries are never changed.
  const before = pl.before;
  const has = (f: (b: PlaylistVideo) => boolean) => pl.kind === 'existing' && before.some((b) => b && typeof b === 'object' && f(b));
  const ordered = has((b) => Number.isFinite(Number(b.order)) && b.order != null);
  const labelled = has((b) => typeof b.label === 'string');
  const numbered = has((b) => b.season != null && b.episode != null);
  let next = Math.max(
    before.length,
    ...before.map((b) => (b && Number.isFinite(Number(b.order)) && b.order != null ? Number(b.order) + 1 : 0))
  );
  const added: PlaylistVideo[] = listed.map((v) => {
    const entry: PlaylistVideo = {
      identifier: v.metadataId,
      service: 'DOCUMENT',
      name: plan.name,
      code: v.code,
    };
    if (numbered) {
      const se = SEASON_EPISODE.exec(v.title);
      if (se) {
        entry.season = Number(se[1]);
        entry.episode = Number(se[2]);
      }
    }
    if (labelled) entry.label = v.title;
    if (ordered) entry.order = next++;
    return entry;
  });
  return { ...pl.doc, videos: [...before, ...added] };
}

/** The playlist as published (playlistBody). */
export function playlistResource(
  plan: PublishPlan,
  listed: PlannedVideo[]
): PublishResource {
  const pl = plan.playlist;
  if (!pl) throw new Error('This publish has no playlist.');
  const body = playlistBody(plan, listed);
  return {
    action: 'PUBLISH_QDN_RESOURCE',
    name: plan.name,
    service: 'PLAYLIST',
    data64: toBase64(JSON.stringify(body)),
    title: cut(pl.title, QDN_TITLE_MAX),
    description: playlistHeader({
      category: pl.category,
      subcategory: pl.subcategory,
      genres: pl.genres,
      videos: body.videos,
      text: pl.text,
    }),
    identifier: pl.identifier,
    tag1: VIDEO_BASE,
  };
}

/**
 * Puts a playlist's JSON read just now into the plan (`doc` null: deleted). The videos of this
 * publish it may list already, from an earlier try, are added again by playlistBody.
 */
export function refreshPlaylist(
  plan: PublishPlan,
  doc: Record<string, unknown> | null
): void {
  const pl = plan.playlist;
  if (!pl || pl.kind !== 'existing') return;
  if (!doc || !Array.isArray(doc.videos))
    throw new Error('Could not read that playlist. Try again in a moment.');
  const own = new Set(plan.videos.map((v) => v.metadataId));
  pl.doc = doc;
  pl.before = (doc.videos as PlaylistVideo[]).filter(
    (b) =>
      !(
        own.has(b?.identifier) &&
        String(b?.name).toLowerCase() === plan.name.toLowerCase()
      )
  );
  pl.title = String(doc.title ?? '');
  pl.category = doc.category;
  pl.subcategory = doc.subcategory;
  pl.genres = doc.genres;
  pl.text = String(doc.description ?? '');
}

// ---------------------------------------------------------------- requests

/**
 * What is still to publish (`up`: already on QDN, by resourceKey), per video: its file, then its
 * listing, then its subtitles. A group goes whole into one request; subtitles past `size` go in
 * groups of their own after it.
 */
export function videoGroups(
  plan: PublishPlan,
  up: (key: string) => boolean,
  size = PER_REQUEST
): PublishResource[][] {
  return plan.videos.flatMap((v) => {
    const todo = [v.video, v.document, ...v.subtitles].filter(
      (r) => !up(resourceKey(r))
    );
    const groups: PublishResource[][] = [];
    for (let i = 0; i < todo.length; i += size) groups.push(todo.slice(i, i + size));
    return groups;
  });
}

/**
 * Packs groups, in order, into requests of at most `size` resources and `maxBytes` of files,
 * without splitting a group: the last group goes in the last request. A group over either limit
 * goes alone.
 */
export function packRequests<T extends { file?: Blob }>(
  groups: T[][],
  size = PER_REQUEST,
  maxBytes = MAX_REQUEST_FILE_BYTES
): T[][] {
  const out: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const group of groups) {
    if (!group.length) continue;
    const add = group.reduce((n, r) => n + (r.file?.size ?? 0), 0);
    if (
      current.length &&
      (current.length + group.length > size || bytes + add > maxBytes)
    ) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current = [...current, ...group];
    bytes += add;
  }
  if (current.length) out.push(current);
  return out;
}

/** QDN's fee for one publish, in QORT. */
export async function unitFee(): Promise<number> {
  const t = await getText('/transactions/unitfee?txType=ARBITRARY', 8000).catch(
    () => null
  );
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n / 1e8 : DEFAULT_UNIT_FEE;
}

// ---------------------------------------------------------------- sending

export interface ResourceStatus {
  chunks: number;
  totalChunks: number;
  /** The resource is signed and on the node. */
  processed: boolean;
  retry: boolean;
}

export const resourceKey = (r: {
  service: string;
  name: string;
  identifier: string;
}) => `${r.service}/${r.name}/${r.identifier}`;

export type PublishOutcome =
  | { ok: true }
  | {
      ok: false;
      /** The user said no in Hub, or the publish was stopped (GO then removes what it sent). */
      cancelled: boolean;
      /** No answer in time: Hub may still be publishing. */
      timedOut: boolean;
      message: string;
      /** Resources that did not go through, by resourceKey; empty when the whole request failed. */
      failed: Record<string, string>;
    };

type Requester = (
  req: Record<string, unknown>,
  timeoutMs: number
) => Promise<unknown>;

/** Hub's q-apps.js declares these as global bindings (not `window` properties). */
function requester(): Requester | null {
  if (typeof qortalRequestWithTimeout === 'function')
    return (req, ms) => qortalRequestWithTimeout(req as never, ms);
  if (typeof qortalRequest === 'function')
    return (req) => qortalRequest(req as never);
  const w = window as unknown as {
    qortalRequest?: (r: unknown) => Promise<unknown>;
  };
  return typeof w.qortalRequest === 'function'
    ? (req) => w.qortalRequest!(req)
    : null;
}

/** Progress messages come only from the windows that host the app. */
function fromHost(e: MessageEvent): boolean {
  // The development preview runs on its own, without a host: its test messages come from itself.
  if (import.meta.env.DEV && window.top === window) return e.source === window;
  let w: Window = window;
  while (w !== window.top) {
    w = w.parent;
    if (e.source === w) return true;
  }
  return false;
}

const decode = (v: unknown) => {
  if (typeof v !== 'string') return '';
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

const DECLINED =
  /declin|cancel|rechaz|refusé|ablehn|abgelehnt|отклон|拒否|拒绝|kieltäyt|keeldus|rifiut|recus|رفض/i;
const TIMED_OUT = /timed? ?out/i;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  const e = err as { message?: unknown; error?: unknown } | null;
  if (typeof e?.message === 'string' && e.message) return e.message;
  if (typeof e?.error === 'string' && e.error) return e.error;
  return 'Publishing failed.';
}

/** Hub's answer to a request that did not fully go through, matched to the resources sent. */
function outcomeOf(err: unknown, resources: (PublishResource | Tombstone)[]): PublishOutcome {
  const e = err as {
    error?: { cancelled?: unknown; unsuccessfulPublishes?: unknown };
  } | null;
  const inner =
    e && typeof e === 'object' && e.error && typeof e.error === 'object'
      ? e.error
      : null;
  const failed: Record<string, string> = {};
  if (inner && Array.isArray(inner.unsuccessfulPublishes)) {
    for (const f of inner.unsuccessfulPublishes as {
      service?: string;
      name?: string;
      identifier?: string;
      reason?: string;
    }[]) {
      if (!f?.service || !f?.identifier) continue;
      // Older Hub versions leave the name out; QDN compares names without case.
      const r = resources.find(
        (x) =>
          x.service === f.service &&
          x.identifier === f.identifier &&
          (!f.name || x.name.toLowerCase() === f.name.toLowerCase())
      );
      if (r) failed[resourceKey(r)] = f.reason || 'Not published';
    }
  }
  const message = errorMessage(err);
  const cancelled =
    Boolean(inner?.cancelled) ||
    (!Object.keys(failed).length && DECLINED.test(message));
  const timedOut =
    !cancelled && !Object.keys(failed).length && TIMED_OUT.test(message);
  return { ok: false, cancelled, timedOut, message, failed };
}

/**
 * How long to wait for Hub: twenty minutes per resource and an hour at least, or longer for big
 * files on a slow connection (100 kB/s, plus five minutes for each resource).
 */
function timeoutFor(resources: (PublishResource | Tombstone)[]): number {
  const bytes = resources.reduce(
    (n, r) => n + (('file' in r ? r.file?.size : undefined) ?? r.data64?.length ?? 0),
    0
  );
  const minutes = Math.max(
    60,
    resources.length * 20,
    Math.ceil(bytes / 100_000 / 60) + resources.length * 5
  );
  return minutes * 60_000;
}

/**
 * Sends the resources in one PUBLISH_MULTIPLE_QDN_RESOURCES request (Hub asks to confirm once)
 * and reports each one's progress as Hub sends it.
 */
export async function publishResources(
  resources: (PublishResource | Tombstone)[],
  onStatus: (key: string, s: ResourceStatus) => void
): Promise<PublishOutcome> {
  const send = requester();
  if (!send)
    return {
      ok: false,
      cancelled: false,
      timedOut: false,
      message: 'Open Q-Tube in Qortal Hub or Qortal GO to publish.',
      failed: {},
    };
  const known = new Set(resources.map(resourceKey));
  // Names are matched without case, as QDN does.
  const byLower = new Map(
    resources.map((r) => [
      resourceKey({ ...r, name: r.name.toLowerCase() }),
      resourceKey(r),
    ])
  );
  const last = new Map<string, ResourceStatus>();
  const onMessage = (e: MessageEvent) => {
    const d = e.data as {
      action?: string;
      publishLocation?: Record<string, unknown>;
      chunks?: unknown;
      totalChunks?: unknown;
      processed?: unknown;
      retry?: unknown;
    } | null;
    if (d?.action !== 'PUBLISH_STATUS' || !d.publishLocation || !fromHost(e))
      return;
    const loc = {
      service: decode(d.publishLocation.service),
      name: decode(d.publishLocation.name),
      identifier: decode(d.publishLocation.identifier),
    };
    let key = resourceKey(loc);
    if (!known.has(key))
      key =
        byLower.get(resourceKey({ ...loc, name: loc.name.toLowerCase() })) ??
        '';
    if (!key) return;
    const prev = last.get(key) ?? {
      chunks: 0,
      totalChunks: 0,
      processed: false,
      retry: false,
    };
    const chunks = Number(d.chunks);
    const total = Number(d.totalChunks);
    const next: ResourceStatus = {
      chunks: Number.isFinite(chunks) && chunks >= 0 ? chunks : prev.chunks,
      totalChunks:
        Number.isFinite(total) && total > 0 ? total : prev.totalChunks,
      processed: d.processed === true || prev.processed,
      retry: d.retry === true,
    };
    last.set(key, next);
    onStatus(key, next);
  };
  window.addEventListener('message', onMessage);
  try {
    const r = (await send(
      { action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources },
      timeoutFor(resources)
    )) as { error?: unknown } | null;
    if (r && typeof r === 'object' && 'error' in r && r.error)
      return outcomeOf(r, resources);
    // A listing published again over one this device knew deleted shows again.
    for (const x of resources)
      if (x.data64 !== 'RA==' && (x.service === 'DOCUMENT' || x.service === 'PLAYLIST'))
        clearGone(x.name, x.identifier);
    for (const x of resources) forgetMissing(x);
    return { ok: true };
  } catch (err) {
    return outcomeOf(err, resources);
  } finally {
    window.removeEventListener('message', onMessage);
  }
}

/**
 * Of a request that was stopped in GO (a cancelled answer), the resources that went through
 * before the Stop: Hub reported them done, or they come before one it names as not sent and it
 * does not name them. GO deletes their data from the node, but their transactions stay: a listing
 * among them shows on Q-Tube and does not open until it is sent again.
 */
export function sentBeforeStop(
  keys: string[],
  failed: Record<string, string>,
  reported: (key: string) => boolean
): string[] {
  const lastNamed = keys.reduce((at, k, i) => (failed[k] ? i : at), -1);
  return keys.filter((k, i) => !failed[k] && (reported(k) || i < lastNamed));
}

/**
 * When the version QDN lists of a resource was published, by the node's clock (it stamps the
 * transaction): 0 when it lists none, null when it cannot say. Always asks (the app's own search
 * shares an answer for a few seconds, which "Check again" would get back).
 */
export async function listedAt(r: {
  service: string;
  name: string;
  identifier: string;
}): Promise<number | null> {
  const v = await listedVersion(r);
  return v ? v.at : null;
}

/** As listedAt, with that version's size in bytes (an empty placeholder is a few bytes). */
export async function listedVersion(r: {
  service: string;
  name: string;
  identifier: string;
}): Promise<{ at: number; size: number } | null> {
  const rows = await getJson<SearchRow[]>(
    '/arbitrary/resources/search' +
      query({
        mode: 'ALL',
        service: r.service,
        name: r.name,
        identifier: r.identifier,
        exactmatchnames: true,
        limit: 20,
      }),
    25_000
  ).catch(() => null);
  if (!Array.isArray(rows)) return null;
  const hit = rows.find(
    (x) =>
      x.identifier === r.identifier &&
      x.name.toLowerCase() === r.name.toLowerCase()
  );
  return hit
    ? { at: hit.updated || hit.created || 1, size: hit.size }
    : { at: 0, size: 0 };
}

/**
 * Which of these resources the node already lists (`found`, by resourceKey), for resources Hub
 * did not answer for in time, so they are not sent (and paid for) twice; and which it could not be
 * asked about (`unknown`): sending those again could publish them twice too.
 * `after`: by resourceKey, a time (ms, the node's clock) QDN's row must be newer than to count,
 * for identifiers that something else (a placeholder, a stopped publish) was published under before.
 */
export async function alreadyOnQdn(
  resources: PublishResource[],
  after: Record<string, number> = {}
): Promise<{ found: Set<string>; unknown: string[] }> {
  const found = new Set<string>();
  const unknown: string[] = [];
  await Promise.all(
    resources.map(async (r) => {
      const rows = await search({
        service: r.service,
        name: r.name,
        identifier: r.identifier,
        exactmatchnames: true,
        limit: 20,
      }).catch(() => null);
      if (!rows) {
        unknown.push(resourceKey(r));
        return;
      }
      const since = after[resourceKey(r)] ?? 0;
      if (
        rows.some(
          (x) =>
            x.identifier === r.identifier &&
            x.name.toLowerCase() === r.name.toLowerCase() &&
            (!since || (x.updated || x.created || 0) > since)
        )
      )
        found.add(resourceKey(r));
    })
  );
  return { found, unknown };
}

/**
 * Whether Hub or GO publishes through a public node (true), its own node (false), or cannot
 * tell (null: an older Hub, or no Hub at all).
 */
export async function usesPublicNode(): Promise<boolean | null> {
  const send = requester();
  if (!send) return null;
  try {
    const r = await Promise.race([
      send({ action: 'IS_USING_PUBLIC_NODE' }, 15_000),
      new Promise((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    return typeof r === 'boolean' ? r : null;
  } catch {
    return null;
  }
}
