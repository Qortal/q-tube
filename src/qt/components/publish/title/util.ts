// Small helpers shared by the Movie and TV Series forms (ported from Subscreen's PublishPage and
// publishDraft.ts, without the jotai form atom: the forms edit a PublishDraft directly).
import Compressor from 'compressorjs';
import type { EpisodeDraft, PublishDraft } from '../../../lib/subscreen/types/publish';
import type { VideoFrames } from '../../../lib/subscreen/utils/videoExtracts';
import type { TitlePort } from './port';

/** What the video pickers take (Subscreen's list; Hub may not play all of them, see PlaybackWarning). */
export const VIDEO_ACCEPT = 'video/*,.mp4,.m4v,.webm,.mov,.mkv';
const VIDEO_NAME = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|ts|m2ts|mts|mpg|mpeg|ogv|3gp)$/i;

export const isVideoFile = (f: File) => f.type.startsWith('video/') || VIDEO_NAME.test(f.name);

/** A playlist holds at most this many videos: readers list no more (parsePlaylistDocument). */
export const MAX_EPISODES = 1000;

/** The year field as typed, and whether a guessed year still waits for the publisher's word. */
export interface YearUi {
  text: string;
  /**
   * Filled in from the file name or the title, not confirmed yet: Review waits for it. The draft
   * gets the year on Confirm only, so a kept draft never holds a year nobody confirmed.
   */
  unconfirmed: boolean;
  /** Where a guessed year came from, for the Confirm line. */
  source?: 'file' | 'title';
  /** A year the publisher said is not the release year: not suggested again. */
  rejected?: number;
  /** The draft year this state belongs to; a draft changed from outside resets it. */
  forYear: number | undefined;
}

export const yearUiFor = (year: number | undefined): YearUi => ({ text: year ? String(year) : '', unconfirmed: false, forYear: year });

/** The year state with its `forYear` set, and the draft year it stands for (none while it is a guess). */
export function settleYear(p: TitlePort, ui: YearUi): { ui: YearUi; year: number | undefined } {
  const year = ui.unconfirmed ? undefined : p.years.validYear(ui.text);
  return { ui: { ...ui, forYear: year }, year };
}

/** The year state for this draft: the stored one while it still matches, else the draft's own year. */
export function currentYear(ui: YearUi, draft: PublishDraft): YearUi {
  return ui.forYear === draft.year ? ui : { ...yearUiFor(draft.year), rejected: ui.rejected };
}

// Where a release name's tags start: "Inception.2010.1080p.BluRay.x264-GROUP".
const RELEASE_TAG =
  /(?<![\p{L}\p{N}])(?:\d{3,4}p|[48]k|uhd|hdr|10bit|x26[45]|h ?26[45]|hevc|xvid|divx|blu-?ray|bdrip|brrip|remux|web-?dl|webrip|hdtv|hdrip|dvdrip)(?![\p{L}\p{N}])/iu;

/**
 * The title and release year in a video's file name (Subscreen publishDraft.ts). The year counts
 * when something follows it, it's in brackets or the name is dotted like a release:
 * "Inception (2010)", "Inception.2010.1080p". Otherwise a name ending in a number keeps it.
 */
export function titleFromFileName(p: TitlePort, name: string): { title: string; year?: number } {
  const stem = name.replace(/\.[^.\s]{2,4}$/, '');
  const dotted = !/\s/.test(stem) && /[._]/.test(stem);
  const text = stem
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^(?:www\.)?[\w-]+\.(?:com|net|org|to|mx|cc|lol)\s*-\s*/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tag = text.search(RELEASE_TAG);
  const head = p.media.stripQualityTokens(tag > 0 ? text.slice(0, tag).trim() : text);
  let found: RegExpMatchArray | undefined;
  for (const match of head.matchAll(/(?<![\p{L}\p{N}])\(?(\d{4})\)?(?![\p{L}\p{N}])/gu)) {
    if ((match.index ?? 0) > 0 && p.years.validYear(match[1])) found = match;
  }
  const tidy = (value: string) => value.replace(/[\s\-–(]+$/, '').trim();
  if (!found) return { title: tidy(head) };
  const end = (found.index ?? 0) + found[0].length;
  const confident = dotted || found[0].startsWith('(') || end < head.length || tag > 0;
  if (!confident) return { title: tidy(head) };
  return { title: tidy(head.slice(0, found.index)), year: Number(found[1]) };
}

/** A series' show name: "Silo" for "Silo - Season 01". */
export const showName = (p: TitlePort, title: string) => p.series.parseShowTitle(title).seriesTitle || title.trim();

export const titleKey = (title: string) => title.trim().toLowerCase();

/**
 * What a picked file suggests: the title while it is still empty, and a year while the field is
 * empty or holds a guess, if the file names this title (so also when the file of a kept draft is
 * added again). The year is only a guess: it waits for the publisher's Confirm.
 */
export function suggestFromFile(p: TitlePort, draft: PublishDraft, year: YearUi, fileName: string): { title?: string; year?: YearUi } {
  const named = titleFromFileName(p, fileName);
  const title = draft.kind === 'series' ? p.series.parseShowTitle(named.title).seriesTitle : named.title;
  const empty = !draft.title.trim();
  if (!title || (!empty && titleKey(title) !== titleKey(draft.title))) return {};
  const guess = !year.text.trim() || year.unconfirmed ? (named.year ?? p.years.yearFromTitle(title)) : undefined;
  return {
    title: empty ? title : undefined,
    year: guess && guess !== year.rejected ? { text: String(guess), unconfirmed: true, source: 'file', rejected: year.rejected, forYear: undefined } : undefined,
  };
}

/** Whether the title is only what this file's name gave. */
export function titledByFile(p: TitlePort, draft: PublishDraft, fileName: string): boolean {
  const named = titleFromFileName(p, fileName).title;
  const title = draft.kind === 'series' ? p.series.parseShowTitle(named).seriesTitle : named;
  return Boolean(title) && titleKey(title) === titleKey(draft.title);
}

/** The year without what a file's name suggested. */
export const yearWithoutFile = (year: YearUi): YearUi =>
  year.unconfirmed && year.source === 'file' ? { text: '', unconfirmed: false, rejected: year.rejected, forYear: undefined } : year;

/**
 * A year the typed title names, to be confirmed; only while the year is empty or a guess from
 * an earlier title. A guess from the file name stays until it is confirmed or rejected.
 */
export function yearFromTypedTitle(p: TitlePort, ui: YearUi, title: string): YearUi | null {
  if (ui.text.trim() && (!ui.unconfirmed || ui.source === 'file')) return null;
  const year = p.years.yearFromTitle(title);
  if (year && year !== ui.rejected) return { text: String(year), unconfirmed: true, source: 'title', rejected: ui.rejected, forYear: undefined };
  return ui.unconfirmed ? { text: '', unconfirmed: false, rejected: ui.rejected, forYear: undefined } : null;
}

/** "S01E03, S01E04 and 3 more" */
export function listCodes(codes: string[]) {
  const shown = codes.slice(0, 4);
  const more = codes.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0] || '';
}

/** Collections whose name starts the movie's title, such as "Iron Sky" for "Iron Sky 2". */
export function matchesCollection(collection: string, title: string) {
  const name = collection.trim().toLowerCase();
  return name.length >= 3 && title.trim().toLowerCase().startsWith(name);
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- hover snapshots

/** The next file whose snapshots are still to be read (movie file first, then episodes in order). */
export function nextToExtract(draft: PublishDraft, fileKey: (f: File) => string): { file: File; key: string } | null {
  if (draft.kind === 'movie') {
    const f = draft.file;
    return f && draft.movieFrames?.status !== 'done' ? { file: f, key: fileKey(f) } : null;
  }
  // A read that was stopped (the form closed) counts as not started.
  const row = draft.episodes.find((e) => e.frames?.status !== 'done');
  return row ? { file: row.file, key: fileKey(row.file) } : null;
}

export function withFrames(draft: PublishDraft, key: string, frames: VideoFrames, fileKey: (f: File) => string): PublishDraft {
  let next = draft;
  if (draft.file && fileKey(draft.file) === key) next = { ...next, movieFrames: frames };
  if (draft.episodes.some((e) => fileKey(e.file) === key)) {
    next = { ...next, episodes: draft.episodes.map((e): EpisodeDraft => (fileKey(e.file) === key ? { ...e, frames } : e)) };
  }
  return next;
}

/** The first snapshot read, shown faintly where no poster is chosen yet. */
export function firstSnapshot(frames?: VideoFrames) {
  return frames?.status === 'done' && frames.readable ? frames.extracts[0] : undefined;
}

// ---------------------------------------------------------------- images (Subscreen PosterPicker)

export const MAX_IMAGE_BYTES = 10 * 1024 ** 2;

/** Subscreen's poster compression: WebP, quality 0.6, at most 1200 px wide. */
export function compressImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    new Compressor(file, {
      quality: 0.6,
      maxWidth: 1200,
      mimeType: 'image/webp',
      success(result) {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Could not read image'));
        reader.readAsDataURL(result);
      },
      error: reject,
    });
  });
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read image'));
    image.src = src;
  });
}

/** A 2:3 slice of a landscape image, `offset` 0..100 from left to right (WebP, ≤ 800 px wide). */
export async function cropToPoster(src: string, offset: number) {
  const image = await loadImage(src);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const sliceWidth = Math.min(width, Math.round((height * 2) / 3));
  const sliceHeight = Math.min(height, Math.round((sliceWidth * 3) / 2));
  const x = Math.round(((width - sliceWidth) * offset) / 100);
  const y = Math.round((height - sliceHeight) / 2);
  const scale = Math.min(1, 800 / sliceWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sliceWidth * scale));
  canvas.height = Math.max(1, Math.round(sliceHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not crop image');
  context.drawImage(image, x, y, sliceWidth, sliceHeight, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.8);
}
