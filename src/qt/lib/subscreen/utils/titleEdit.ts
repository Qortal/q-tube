// Ported from Subscreen src/utils/titleEdit.ts @ ee4455e; keep in step with it.
import { objectToBase64 } from '../qapp';
import { isQtubeCategory, isSubscreenCategory } from '../constants/categories';
import { QTUBE_VIDEO_BASE } from '../constants/qdn';
import type {
  CatalogItem,
  PlaylistMetadataDocument,
  TitleRef,
  VideoMetadataDocument,
  VideoRef,
} from '../types/title';
import { processFilename } from './hash';
import { extractTextFromHtml, htmlToText, textToHtml } from './html';
import { listingQuality } from './media';
import type { CatalogItemPatch, TitleEditSource } from './qdn';
import { isPlainObject, parsePlaylistDocument, parseVideoRef } from './qdnParse';
import type { EpisodeKind } from './seriesGroup';
import { asImageDataUrl, fallbackExtracts, normalizeExtracts } from './videoExtracts';
import { validYear } from './releaseYear';

// Edits rebuild Q-Tube documents on top of the freshly read raw JSON, so fields this
// app does not know (code, videoReference, extracts, version, ...) survive untouched.

export interface EpisodeEdit {
  identifier: string;
  name: string;
  episodeTitle: string;
  season?: number;
  episode?: number;
  episodeKind?: EpisodeKind;
}

export interface TitleEditDraft {
  title: string;
  /** Plain text; paragraphs separated by a blank line. */
  description: string;
  /**
   * Video documents only: a Q-Tube category id. Movies (1) and Series (2) stay on
   * Subscreen; any other one moves the video out of Subscreen (see movedOutTo).
   */
  category?: number;
  subcategory?: number;
  year?: number;
  /** New cover (data URL or base64); undefined keeps the current one. */
  coverImage?: string;
  /** Playlist documents only. */
  episodes?: EpisodeEdit[];
}

export type EditedVideoDocument = VideoMetadataDocument & Record<string, unknown>;
export type EditedPlaylistDocument = PlaylistMetadataDocument & Record<string, unknown>;

/** Same as usePublishTitle: `**category:N;subcategory:M;code:C**` + first 150 chars. */
export function videoMetaDescription(
  category: number,
  subcategory: number | '' | undefined,
  code: string | undefined,
  fullDescription: string
) {
  return (
    `**category:${category};subcategory:${subcategory ?? ''};code:${code ?? ''}**` +
    fullDescription.slice(0, 150)
  );
}

/** Same as usePublishTitle: `**category:N;subcategory:M;c:CODE;...**` (10 codes max) + 120 chars. */
export function playlistMetaDescription(
  category: number,
  subcategory: number | '' | undefined,
  videos: Array<Pick<VideoRef, 'code'>>,
  fullDescription: string
) {
  const codes = videos
    .map((video) => `c:${video.code ?? ''};`)
    .slice(0, 10)
    .join('');
  return (
    `**category:${category};subcategory:${subcategory ?? ''};${codes}**` +
    fullDescription.slice(0, 120)
  );
}

function finiteOrUndefined(value: unknown) {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function rawText(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function editableDescription(text: unknown, html: unknown) {
  const fromHtml = typeof html === 'string' && html.trim() ? htmlToText(html) : '';
  return fromHtml || rawText(text).trim();
}

/** The draft as it is now, for the edit form and to diff against on save. */
export function draftFromSource(source: TitleEditSource): TitleEditDraft {
  const raw = source.raw;
  const draft: TitleEditDraft = {
    title: rawText(raw.title).trim(),
    description: editableDescription(
      source.kind === 'video' ? raw.fullDescription : raw.description,
      raw.htmlDescription
    ),
    category: finiteOrUndefined(raw.category),
    subcategory: finiteOrUndefined(raw.subcategory),
    year: validYear(raw.year),
  };
  if (source.kind === 'playlist') {
    draft.episodes = (parsePlaylistDocument(raw)?.videos || []).map((video) => ({
      identifier: video.identifier,
      name: video.name,
      episodeTitle: video.episodeTitle || video.label || '',
      season: video.season,
      episode: video.episode,
      episodeKind: video.episodeKind,
    }));
  }
  return draft;
}

function applyCommon<T extends Record<string, unknown>>(
  next: T,
  draft: TitleEditDraft,
  original: TitleEditDraft,
  descriptionField: 'fullDescription' | 'description',
  imageField: 'videoImage' | 'image'
) {
  const title = draft.title.trim();
  if (title && title !== original.title.trim()) Object.assign(next, { title });
  if (draft.description.trim() !== original.description.trim()) {
    const html = textToHtml(draft.description.trim());
    Object.assign(next, { htmlDescription: html, [descriptionField]: extractTextFromHtml(html) });
  }
  if (draft.subcategory !== original.subcategory) {
    Object.assign(next, { subcategory: draft.subcategory ?? '' });
  }
  if (draft.year !== original.year) {
    if (draft.year) Object.assign(next, { year: draft.year });
    else delete (next as { year?: unknown }).year;
  }
  if (draft.coverImage && draft.coverImage !== original.coverImage) {
    const image = asImageDataUrl(draft.coverImage);
    if (image) Object.assign(next, { [imageField]: image });
  }
}

/** Applies only the changed fields of `draft` (vs `original`) on top of the raw video document. */
export function buildEditedVideoDocument(
  raw: EditedVideoDocument,
  draft: TitleEditDraft,
  original: TitleEditDraft
): EditedVideoDocument {
  const next: EditedVideoDocument = { ...raw };
  applyCommon(next, draft, original, 'fullDescription', 'videoImage');
  if (draft.category && draft.category !== original.category && isQtubeCategory(draft.category)) {
    next.category = draft.category;
    // Subcategory ids are per category (1xx movies, 2xx series, 4xx education, 24xx
    // anime): never keep a mismatched one.
    const genre = finiteOrUndefined(next.subcategory);
    if (genre && Math.floor(genre / 100) !== draft.category) Object.assign(next, { subcategory: '' });
  }
  return next;
}

/**
 * The Q-Tube category this edit moves a video document to when that takes it out of
 * Subscreen (anything but Movies/Series), or undefined. Only a change counts: a video
 * already filed elsewhere on Q-Tube (e.g. listed in a movie playlist) is not "moved".
 */
export function movedOutTo(draft: TitleEditDraft, original: TitleEditDraft) {
  const category = draft.category;
  if (!category || category === original.category) return undefined;
  if (!isQtubeCategory(category) || isSubscreenCategory(category)) return undefined;
  return category;
}

/**
 * Applies the changed fields on top of the raw playlist. Episodes are matched by
 * position among the rows parsePlaylistDocument keeps (the same rule as changedFields
 * and draftFromSource), with an identifier + name check so a playlist reordered on
 * another device is never patched onto the wrong episode. Only episodeTitle/label,
 * season, episode and episodeKind change; order and every other field are kept.
 */
export function buildEditedPlaylistDocument(
  raw: EditedPlaylistDocument,
  draft: TitleEditDraft,
  original: TitleEditDraft
): EditedPlaylistDocument {
  const next: EditedPlaylistDocument = { ...raw };
  applyCommon(next, draft, original, 'description', 'image');
  if (draft.episodes && Array.isArray(raw.videos)) {
    const key = (row: { identifier: string; name: string }) =>
      `${row.identifier.trim()}:${row.name.trim().toLowerCase()}`;
    const episodes = draft.episodes;
    const before = original.episodes || [];
    let parsedIndex = 0;
    next.videos = (raw.videos as unknown[]).map((video, rawIndex) => {
      // Same filter as parsePlaylistDocument: first 1000 rows, valid refs only.
      const ref = rawIndex < 1000 ? parseVideoRef(video) : null;
      if (!ref || !isPlainObject(video)) return video;
      const index = parsedIndex++;
      const edit = episodes[index];
      const was = before[index];
      // Skip rows that no longer line up (the playlist changed on another device).
      if (!edit || !was || key(edit) !== key(ref) || key(was) !== key(ref)) return video;
      const patched: Record<string, unknown> = { ...video };
      const episodeTitle = edit.episodeTitle.trim();
      if (episodeTitle && episodeTitle !== was.episodeTitle.trim()) {
        patched.episodeTitle = episodeTitle;
        patched.label = episodeTitle;
      }
      if (edit.season !== was.season) patched.season = edit.season;
      if (edit.episode !== was.episode) patched.episode = edit.episode;
      if (edit.episodeKind !== was.episodeKind) patched.episodeKind = edit.episodeKind;
      return patched;
    }) as VideoRef[];
  }
  return next;
}

/**
 * The single resource that republishes an edited document under the same
 * (service, name, identifier), with the same metadescription prefix Q-Tube searches
 * on and the original QDN tags (tag `qtube_vid_` when none are known).
 */
export async function buildTitleEditResource(
  source: TitleEditSource,
  next: EditedVideoDocument | EditedPlaylistDocument
) {
  const tags = source.meta?.metadata?.tags?.filter(
    (tag) => typeof tag === 'string' && tag.length > 0 && tag.length <= 20
  );
  const base = {
    name: source.ref.name,
    service: source.ref.service,
    identifier: source.ref.identifier,
    data64: await objectToBase64(next),
    title: rawText(next.title).slice(0, 50),
    tags: tags?.length ? tags.slice(0, 5) : [QTUBE_VIDEO_BASE],
  };
  const category = Number(next.category) || 0;
  const subcategory = finiteOrUndefined(next.subcategory) ?? '';
  if (source.kind === 'playlist') {
    const doc = next as EditedPlaylistDocument;
    return {
      ...base,
      description: playlistMetaDescription(
        category,
        subcategory,
        Array.isArray(doc.videos) ? doc.videos : [],
        rawText(doc.description)
      ),
      filename: 'playlist.json',
    };
  }
  const doc = next as EditedVideoDocument;
  return {
    ...base,
    description: videoMetaDescription(
      category,
      subcategory,
      typeof doc.code === 'string' ? doc.code : undefined,
      rawText(doc.fullDescription)
    ),
    filename: 'video_metadata.json',
  };
}

// ---------------------------------------------------------------------------
// Replacing a video's file

/** A newly chosen video file and what the browser read from it (extractVideoHoverFrames). */
export interface VideoFileReplacement {
  file: File;
  duration: number;
  quality?: number;
  /** New hover frames; empty when none could be read (the cover is used, like a fresh publish). */
  extracts: string[];
  readable: boolean;
}

export type VideoFileTarget = { ok: true; ref: TitleRef } | { ok: false; message: string };

const VIDEO_IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The VIDEO resource a video document points at, when its file may be republished
 * from here: service VIDEO, published by the document's own name, which is the active
 * name. Anything else (someone else's file, a broken reference) is refused.
 */
export function videoFileTarget(
  raw: EditedVideoDocument,
  docRef: TitleRef,
  activeName: string | null | undefined
): VideoFileTarget {
  const reference = raw.videoReference as unknown;
  if (!isPlainObject(reference)) {
    return { ok: false, message: 'These details don’t say which video file they use.' };
  }
  const name = typeof reference.name === 'string' ? reference.name.trim() : '';
  const identifier = typeof reference.identifier === 'string' ? reference.identifier.trim() : '';
  if (!name || !VIDEO_IDENTIFIER.test(identifier)) {
    return { ok: false, message: 'These details point at a video file that can’t be read.' };
  }
  if (reference.service !== 'VIDEO') {
    return {
      ok: false,
      message: 'These details point at something other than a video file, so it can’t be replaced here.',
    };
  }
  if (name.toLowerCase() !== docRef.name.trim().toLowerCase()) {
    return {
      ok: false,
      message: `The video file was published by ${name}, not ${docRef.name}, so it can’t be replaced from these details.`,
    };
  }
  if (!activeName || name.toLowerCase() !== activeName.trim().toLowerCase()) {
    return { ok: false, message: `Switch to ${name} to replace the video file.` };
  }
  return { ok: true, ref: { service: 'VIDEO', name, identifier } };
}

function fileExtension(file: File) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(file.name);
  return match ? match[1].toLowerCase() : 'mp4';
}

/**
 * The edited document with the file fields of `replacement`, like a fresh publish
 * writes them (videoType, filename, fileSize, duration, quality, extracts). Everything
 * else in `edited` is kept. The cover stays unless it was the old first hover frame
 * (an automatic cover) and the user did not pick a new one in this edit. With no
 * readable frames the old file's snapshots are dropped for copies of the cover (as a
 * fresh publish does), and the runtime is unknown (0).
 */
export function withReplacedVideoFile(
  raw: EditedVideoDocument,
  edited: EditedVideoDocument,
  replacement: VideoFileReplacement,
  coverChanged: boolean
): EditedVideoDocument {
  const next: EditedVideoDocument = { ...edited };
  const { file } = replacement;
  next.videoType = file.type || 'video/mp4';
  next.filename = `${processFilename(rawText(next.title))}.${fileExtension(file)}`;
  next.fileSize = file.size;
  next.duration = replacement.duration > 0 ? replacement.duration : 0;
  if (replacement.quality) next.quality = replacement.quality;
  else delete next.quality;
  const frames = replacement.extracts.filter((frame) => typeof frame === 'string' && frame);
  if (frames.length) {
    next.extracts = frames;
    const oldFirst = Array.isArray(raw.extracts) ? raw.extracts[0] : undefined;
    const oldCover = typeof raw.videoImage === 'string' ? raw.videoImage : undefined;
    if (
      !coverChanged &&
      typeof oldFirst === 'string' &&
      oldCover &&
      asImageDataUrl(oldCover) === asImageDataUrl(oldFirst)
    ) {
      next.videoImage = frames[0];
    }
  } else {
    const cover = typeof next.videoImage === 'string' ? next.videoImage : undefined;
    const fallback = fallbackExtracts(cover);
    if (fallback.length) next.extracts = fallback;
    else delete next.extracts;
  }
  return next;
}

/**
 * Applies to `fresh` (a just re-read document) every top-level field that differs
 * between `from` and `to`, so `fresh` ends up with `to`'s values there and keeps
 * everything else (edits from another device). Used to repair a half-landed file
 * replacement: forward (old → new details) or back (new → old file fields).
 */
export function withFieldChanges(
  fresh: EditedVideoDocument,
  from: EditedVideoDocument,
  to: EditedVideoDocument
): EditedVideoDocument {
  const next: Record<string, unknown> = { ...fresh };
  const source = from as Record<string, unknown>;
  const target = to as Record<string, unknown>;
  for (const key of new Set([...Object.keys(source), ...Object.keys(target)])) {
    if (JSON.stringify(source[key]) === JSON.stringify(target[key])) continue;
    if (target[key] === undefined) delete next[key];
    else next[key] = target[key];
  }
  return next as EditedVideoDocument;
}

/**
 * The VIDEO resource that republishes the file under the same (service, name,
 * identifier), with the same metadescription and tag a fresh publish writes.
 */
export function buildVideoFileResource(
  ref: TitleRef,
  file: File,
  next: EditedVideoDocument
) {
  return {
    name: ref.name,
    service: 'VIDEO' as const,
    identifier: ref.identifier,
    file,
    title: rawText(next.title).slice(0, 50),
    description: videoMetaDescription(
      Number(next.category) || 0,
      finiteOrUndefined(next.subcategory) ?? '',
      typeof next.code === 'string' ? next.code : undefined,
      rawText(next.fullDescription)
    ),
    filename: file.name,
    tag1: QTUBE_VIDEO_BASE,
  };
}

/** The file fields the page should show after a replaced file was saved. */
export function filePatchFromDocument(next: EditedVideoDocument): CatalogItemPatch {
  const extracts = normalizeExtracts(next.extracts);
  return {
    filename: rawText(next.filename) || undefined,
    fileSize: finiteOrUndefined(next.fileSize),
    duration: finiteOrUndefined(next.duration),
    quality: finiteOrUndefined(next.quality),
    listedQuality: listingQuality(next),
    videoCodec: rawText(next.videoCodec).trim().toLowerCase() || undefined,
    ...(extracts.length ? { extracts } : {}),
  };
}

/** What the page should show after the save (same mapping as the catalog readers). */
export function patchFromDocument(
  kind: TitleEditSource['kind'],
  next: EditedVideoDocument | EditedPlaylistDocument
): CatalogItemPatch {
  const html = rawText(next.htmlDescription) || undefined;
  const patch: CatalogItemPatch = {
    title: rawText(next.title),
    htmlDescription: html,
    category: Number(next.category) || undefined,
    subcategory: finiteOrUndefined(next.subcategory),
    year: validYear(next.year),
  };
  if (kind === 'playlist') {
    const parsed = parsePlaylistDocument(next);
    patch.description = rawText((next as EditedPlaylistDocument).description);
    const image = rawText((next as EditedPlaylistDocument).image);
    if (image) patch.poster = image;
    if (parsed?.videos) patch.episodes = parsed.videos;
  } else {
    patch.description = rawText((next as EditedVideoDocument).fullDescription);
    const image = rawText((next as EditedVideoDocument).videoImage);
    if (image) patch.poster = image;
  }
  if (!patch.category) delete patch.category;
  return patch;
}

/** Labels of what changed, for the save summary ("Title, Cover"). Empty = nothing to save. */
export function changedFields(draft: TitleEditDraft, original: TitleEditDraft): string[] {
  const fields: string[] = [];
  if (draft.title.trim() && draft.title.trim() !== original.title.trim()) fields.push('Title');
  if (draft.description.trim() !== original.description.trim()) fields.push('Description');
  if (draft.category !== original.category) fields.push('Category');
  if (draft.subcategory !== original.subcategory) {
    fields.push(
      draft.category == null || isSubscreenCategory(draft.category) ? 'Genre' : 'Subcategory'
    );
  }
  if (draft.year !== original.year) fields.push('Year');
  if (draft.coverImage && draft.coverImage !== original.coverImage) fields.push('Cover');
  const before = original.episodes || [];
  const episodesChanged = (draft.episodes || []).some((row, index) => {
    const was = before[index];
    return (
      !was ||
      row.episodeTitle.trim() !== was.episodeTitle.trim() ||
      row.season !== was.season ||
      row.episode !== was.episode ||
      row.episodeKind !== was.episodeKind
    );
  });
  if (episodesChanged) fields.push('Episodes');
  return fields;
}

function episodeKey(row: { identifier: string; name: string }) {
  return `${row.identifier}:${row.name.trim().toLowerCase()}`;
}

/**
 * Copies edited episode labels (title, season, episode, kind) onto the page's episode
 * list, matched by identifier + name, keeping its order and every other field.
 */
export function mergeEpisodeEdits(current: VideoRef[] | undefined, edited: VideoRef[]) {
  if (!current?.length) return current;
  const byKey = new Map(edited.map((row) => [episodeKey(row), row]));
  return current.map((row) => {
    const edit = byKey.get(episodeKey(row));
    if (!edit) return row;
    return {
      ...row,
      episodeTitle: edit.episodeTitle,
      label: edit.label,
      season: edit.season,
      episode: edit.episode,
      episodeKind: edit.episodeKind,
    };
  });
}

/**
 * The title page's item after saving `patch` to document `docRef`: the page's own
 * document takes every field; a grouped series takes the text of its only playlist and
 * the episode labels of any of its playlists.
 */
export function applyPatchToItem(
  item: CatalogItem,
  docRef: TitleRef,
  patch: CatalogItemPatch,
  sameDocument: (a: TitleRef, b: TitleRef) => boolean
): CatalogItem {
  const { episodes, removed: _removed, movedTo: _movedTo, ...fields } = patch;
  const nextEpisodes = episodes ? mergeEpisodeEdits(item.episodes, episodes) : item.episodes;
  if (sameDocument(item.ref, docRef)) {
    return { ...item, ...fields, episodes: nextEpisodes, ref: item.ref };
  }
  const sources = item.sources || [];
  if (!sources.some((source) => sameDocument(source, docRef))) return item;
  if (sources.length === 1) {
    const { category: _category, ...shared } = fields;
    return { ...item, ...shared, episodes: nextEpisodes, ref: item.ref };
  }
  return { ...item, episodes: nextEpisodes };
}
