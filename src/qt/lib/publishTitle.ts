// Publishing a movie, a TV series or a trailer in Subscreen's QDN format: each VIDEO file right
// before its listing, one confirmation per request of up to 20; people, credits, the series or
// collection playlist and the subtitles last. In two steps (below), per window of episodes. Loaded
// only by the title publish window and its forms.
//
// Based on Subscreen src/hooks/usePublishTitle.ts @ ee4455e (planPublish, draftKey,
// collectionWithMovie, seriesWithEpisodes, prepare, markLanded, run), without jotai or qapp-core:
// the app passes who publishes and how one request is sent (TitleIO). The listing JSON and every
// identifier are written exactly as Subscreen writes them, with two exceptions: `watchNext` when
// set, and genres through genreForWrite (116 → 199, 216 → 299).
//
// Subscreen sends each VIDEO with its listing in one batch, and so does this. Hub and GO send a
// request's resources in order, so a listing goes once its file is on the node; they go on after
// one fails, though, so a listing can go through without its file. Trying again then sends just
// the file. On a public node with a file it may refuse, the files go first and the listings of
// those that landed follow in later requests (two steps).
import ShortUniqueId from 'short-unique-id';
import { shrinkPicture } from '../components/publish/media';
import { genreForWrite } from './categories';
import { filedUnder, genresKey, headerCodes, qdnDescription } from './genres';
import { HOST, isGo, toBase64 } from './core';
import type { WatchNextRef } from './metaDoc';
import {
  DOCUMENT_BUDGET,
  listedAt,
  MAX_VIDEO_BYTES,
  packRequests,
  PUBLIC_NODE_FILE_LIMIT,
  playlistHeader,
  resourceKey,
  sentBeforeStop,
  unitFee,
  usesPublicNode,
  type PublishOutcome,
  type PublishResource,
  type ResourceStatus,
} from './publishVideo';
import { CATEGORY_MOVIES, CATEGORY_SERIES, QTUBE_PLAYLIST_BASE, QTUBE_VIDEO_BASE } from './subscreen/constants/qdn';
import { playlistBodyNow, rememberPlaylist } from './service';
import type { CreditDraft, EpisodeDraft, PublishDraft } from './subscreen/types/publish';
import type { CreditEntry, PersonRef, TitleRef, VideoRef } from './subscreen/types/title';
import { processFilename, safeFilename, sanitizeIdentifierPart } from './subscreen/utils/hash';
import type { HoverFrames, VideoFrames } from './subscreen/utils/videoExtracts';

export type TitleKind = 'movie' | 'series' | 'trailer';

/** What the engine needs from the app: who publishes, and how one request is sent. */
export interface TitleIO {
  name: string;
  publicKey: string | null;
  /** Hub or GO publishes through a public node. */
  publicNode: boolean;
  /**
   * One PUBLISH_MULTIPLE_QDN_RESOURCES request (publishVideo.publishResources); `onProcessed` with
   * each resourceKey Hub reports done while it sends.
   */
  send(batch: PublishResource[], onProcessed?: (key: string) => void): Promise<PublishOutcome>;
  onStatus?(key: string, s: ResourceStatus): void;
  signal?: AbortSignal;
  /** Where the run is: called before each request, and when it waits for earlier transactions. */
  onStep?(s: TitleStep): void;
  /** Asked right before each request; false stops the run (the window is closing). */
  mayGoOn?(): Promise<boolean>;
  /** resourceKeys of everything that went through so far, after each request. */
  onLanded?(landed: Set<string>): void;
  /** True while QDN is asked for what Hub did not answer for, before anything is sent again. */
  onChecking?(on: boolean): void;
}

/** One request of a run, for the progress view. */
export interface TitleStep {
  /** Each file goes with its listing (and, in the last window, people, credits and the playlist). */
  oneRequest: boolean;
  /** In two steps: 1 sends video files, 2 the listings (and, in the last window, the rest). */
  step: 1 | 2;
  /** 0-based window of episodes, and how many there are. */
  window: number;
  windows: number;
  /** 0-based request within this window (in two steps, within this step), and how many there are. */
  request: number;
  requests: number;
  /** resourceKeys in this request. */
  keys: string[];
  /** Waiting for earlier transactions to confirm before this request (no Hub dialog yet). */
  waiting: boolean;
}

export interface TitlePlan {
  titleRef: TitleRef;
  kind: TitleKind;
  /**
   * Per window of episodes. `groups`: each episode's file then its listing, and the trailer in the
   * first window; picks of videos whose listing is in `failed` (did not go through in an earlier
   * request) are left out. At once, every window's groups are packed together. In two steps,
   * window by window: the `files` batches, then the `listings` of the files that landed.
   */
  windows: {
    groups(failed: Set<string>): PublishResource[][];
    files: PublishResource[][];
    listings(landed: Set<string>): PublishResource[][];
  }[];
  /**
   * People, credits, then the playlist (videos[] = episodes that count) or the collection, as
   * groups: each group goes whole into one request, the last group (credits, playlist,
   * collection) last. Sent after the last window's listings. An episode counts when its file is
   * in `landed` and its listing is not in `missing` (resourceKeys of listings that did not go
   * through in an earlier request). Empty when the movie, or every episode, does not count.
   */
  final(landed: Set<string>, missing?: Set<string>): PublishResource[][];
  resourceCount: number;
  /** Hub confirmations to expect (one per request). */
  confirmations: number;
  feeQort: number;
  /** Listings or files over their limit, as text for the Review. */
  tooBig: string[];
  /** Files a public node will refuse (over PUBLIC_NODE_FILE_LIMIT). */
  publicNodeWarnings: string[];
  /** Files first and their listings in later requests, as a public node may refuse a file. */
  twoSteps: boolean;
  /** Of `confirmations`, in two steps: requests that send video files (step 1), and the rest. */
  fileRequests?: number;
  listingRequests?: number;
  /**
   * Every resource of the plan once everything lands, in sending order. Listings and playlists
   * carry no `data64` here (bodySize tells its length): it is made when their request is sent.
   */
  resources?: PublishResource[];
  /** By resourceKey: what a resource is, in words ("Video file", "S01E02 listing", "Cast & crew"). */
  labels?: Record<string, string>;
  /** Things the publish leaves out, said before it starts (a collection that could not be read). */
  notices?: string[];
  /** The ids this plan drew, by file (fileKey): pass them back as TitlePlanOptions.keys to keep them. */
  keys?: Map<string, TitleVideoKeys>;
  /** The new series playlist's id, to keep it on a later plan. */
  playlistId?: string;
  /** draftKey(draft, name) of the draft this plan was made from. */
  draftKey?: string;
  /** The window size used (episodes per window). */
  windowSize?: number;
}

export interface TitleRunResult {
  ok: boolean;
  /** resourceKeys of everything that went through (earlier runs included). */
  landed: Set<string>;
  /** By resourceKey: why it did not go through. */
  failed: Record<string, string>;
  /** resourceKeys not sent because what they list did not land. */
  skipped: string[];
  cancelled: boolean;
  /** resourceKeys Hub did not answer for in time: it may still publish them. Pass them to the next run. */
  unsure: string[];
  /**
   * resourceKeys that went through, then a Stop in GO deleted their data from the node: their
   * transactions stay, so a listing among them shows on Q-Tube and does not open until sent again.
   */
  takenBack: string[];
}

/** The props of the Movie and TV Series forms (default exports of publish/title/MovieForm.tsx and SeriesForm.tsx). */
export interface TitleFormProps {
  kind: 'movie' | 'series';
  name: string;
  onNameChange(n: string): void;
  draft: PublishDraft;
  onDraft(d: PublishDraft): void;
  onReview(): void;
  busy: boolean;
  publicNode: boolean;
  /** Listing keys drawn when files are added; offered as "From this publish". */
  newVideoKeys: WatchNextRef[];
  /** Another kind chosen above the genres: that window opens. */
  onKind?(kind: 'video' | 'movie' | 'series'): void;
  /** The kind was chosen there: the genres are open from the start. */
  openGenres?: boolean;
}

/** A video's random parts, drawn when its file is added and kept while the window is open. */
export interface TitleVideoKeys {
  id: string;
  code: string;
  /** Fixed once a publish was sent with it, so trying again updates the same video. */
  identifier?: string;
}

export interface TitlePlanOptions {
  /** 'trailer': a plan with only the trailer VIDEO of `trailerFor`. Else the draft's kind. */
  kind?: TitleKind;
  trailerFor?: TitleRef;
  /** By fileKey: ids drawn earlier (TitlePublish draws them when files are added). */
  keys?: Map<string, TitleVideoKeys>;
  /** The new series playlist's id from an earlier plan. */
  playlistId?: string;
  /** Hover frames and posters being made: a line of text and how far, 0..1. */
  onProgress?(text: string, fraction: number): void;
  signal?: AbortSignal;
}

// ---------------------------------------------------------------- the ported helpers, loaded once

type Tools = Awaited<ReturnType<typeof loadTools>>;
let toolsPromise: Promise<Tools> | null = null;

async function loadTools() {
  const [html, extracts, episodes, credits, people, personName, publishers, media, titleEdit, trailer, parse, seriesGroup, seriesBundle, qdn, batches] =
    await Promise.all([
      import('./subscreen/utils/html'),
      import('./subscreen/utils/videoExtracts'),
      import('./subscreen/utils/episodeDraft'),
      import('./subscreen/utils/credits'),
      import('./subscreen/utils/creditPeople'),
      import('./subscreen/utils/personName'),
      import('./subscreen/utils/publishers'),
      import('./subscreen/utils/media'),
      import('./subscreen/utils/titleEdit'),
      import('./subscreen/utils/trailer'),
      import('./subscreen/utils/qdnParse'),
      import('./subscreen/utils/seriesGroup'),
      import('./subscreen/utils/seriesBundle'),
      import('./subscreen/utils/qdn'),
      import('./subscreen/utils/publishBatches'),
    ]);
  return { html, extracts, episodes, credits, people, personName, publishers, media, titleEdit, trailer, parse, seriesGroup, seriesBundle, qdn, batches };
}

/** Loads the ported Subscreen modules the engine uses (once). */
export function loadTitleTools(): Promise<Tools> {
  toolsPromise ??= loadTools().catch((e) => {
    toolsPromise = null;
    throw e;
  });
  return toolsPromise;
}

// ---------------------------------------------------------------- small helpers

const uid = new ShortUniqueId();
const shortUid = new ShortUniqueId({ length: 5 });

/** Episodes per window in two steps: fewer on GO and on public nodes, which take smaller bursts. */
export const WINDOW_DESKTOP = 50;
export const WINDOW_SMALL = 12;

/** Same as Subscreen's episodeDraft.fileKey: the same file picked twice is one file. */
export const fileKey = (file: File) => `${file.name}:${file.size}`;

const keyOf = (r: Pick<PublishResource, 'service' | 'name' | 'identifier'>) => resourceKey(r);

export function drawVideoKeys(): TitleVideoKeys {
  return { id: uid.rnd(), code: shortUid.rnd() };
}

function videoIdentifier(title: string, keys: TitleVideoKeys) {
  return keys.identifier ?? `${QTUBE_VIDEO_BASE}${sanitizeIdentifierPart(title) || 'video'}_${keys.id}`;
}

function cleanCredits(credits?: CreditDraft[]) {
  return (credits || []).filter((credit) => credit.displayName.trim());
}

/** Identifies what a draft would publish (files, text, credits; not hover frames). Subscreen's draftKey. */
export function draftKey(draft: PublishDraft, publisher: string) {
  const cover = draft.coverImage || '';
  return JSON.stringify([
    publisher.toLowerCase(),
    draft.kind,
    draft.title.trim(),
    draft.description.trim(),
    draft.subcategory ?? '',
    draft.genres?.join('.') ?? '',
    draft.year ?? '',
    cover.length,
    cover.slice(-48),
    draft.kind === 'movie' && draft.file ? fileKey(draft.file) : '',
    draft.kind === 'movie' ? (draft.movieFrames?.quality ?? '') : '',
    draft.kind === 'series'
      ? draft.episodes.map((row) => [fileKey(row.file), row.title.trim(), row.season, row.episode, row.episodeKind, row.frames?.quality ?? ''])
      : [],
    cleanCredits(draft.credits).map((row) => [row.displayName.trim().toLowerCase(), row.role, row.character?.trim() || '', row.personRef?.identifier || '']),
    draft.trailer ? fileKey(draft.trailer) : '',
    draft.kind === 'movie' ? draft.collection?.ref.identifier || '' : '',
    draft.kind === 'series' ? draft.addTo?.ref.identifier || '' : '',
    (draft.watchNext ?? []).map((p) => `${p.name}/${p.identifier}`),
  ]);
}

/** The listing keys the draft's videos will have (in draft order), for "From this publish". */
export async function draftVideoKeys(draft: PublishDraft, name: string, keys: Map<string, TitleVideoKeys>): Promise<WatchNextRef[]> {
  const t = await loadTitleTools();
  const title = draft.title.trim();
  const rows: { file: File; title: string }[] =
    draft.kind === 'movie'
      ? draft.file
        ? [{ file: draft.file, title }]
        : []
      : draft.episodes.map((e, i) => ({ file: e.file, title: t.episodes.publishedEpisodeTitle(e, i, title) }));
  return rows.flatMap((r) => {
    const k = keys.get(fileKey(r.file));
    return k ? [{ service: 'DOCUMENT' as const, name, identifier: `${videoIdentifier(r.title, k)}_metadata` }] : [];
  });
}

const b64 = (doc: unknown) => toBase64(JSON.stringify(doc));
const asResource = (r: Record<string, unknown>) => ({ action: 'PUBLISH_QDN_RESOURCE', ...r }) as unknown as PublishResource;

/**
 * The JSON of listings and playlists, encoded only when their request is sent: the listings of a
 * long series would hold hundreds of megabytes of base64, and take seconds to encode at once.
 */
const bodies = new WeakMap<PublishResource, { doc: unknown; size?: number }>();
const utf8 = new TextEncoder();

/** How long a document's `data64` will be, without encoding it. */
const encodedSize = (doc: unknown) => 4 * Math.ceil(utf8.encode(JSON.stringify(doc)).length / 3);

function docResource(fields: Record<string, unknown>, doc: unknown, size?: number): PublishResource {
  const r = asResource(fields);
  bodies.set(r, { doc, size });
  return r;
}

/** What a resource sends: the file's bytes, or the length of its `data64`. */
export function bodySize(r: PublishResource): number {
  if (r.file) return r.file.size;
  const body = bodies.get(r);
  if (!body) return r.data64?.length ?? 0;
  return (body.size ??= encodedSize(body.doc));
}

/** The page gets a turn (Back works, the bar moves) when the last one was a while ago. */
let lastTurn = 0;
async function giveTurn(): Promise<void> {
  if (performance.now() - lastTurn < 40) return;
  await new Promise<void>((resolve) => setTimeout(resolve));
  lastTurn = performance.now();
}

/** A request as Hub gets it, with every document encoded. */
async function encoded(batch: PublishResource[]): Promise<PublishResource[]> {
  const out: PublishResource[] = [];
  for (const r of batch) {
    const body = bodies.get(r);
    if (body) await giveTurn();
    out.push(body ? { ...r, data64: b64(body.doc) } : r);
  }
  return out;
}

/** When a resource's current version was published. */
const publishedAt = (hit?: { created?: number; updated?: number } | null) => hit?.updated || hit?.created || 0;

/**
 * The playlist just read, or what was published over it from here a moment ago when the node still
 * has the one before (the last episode added, a video ticked in "Save to…"). `at`: when it was published, at the latest.
 */
async function playlistNow(read: { ref: TitleRef; raw: Record<string, unknown>; meta?: { created?: number; updated?: number } }): Promise<{ raw: Record<string, unknown>; at: number } | null> {
  const { doc } = await playlistBodyNow(read.ref.name, read.ref.identifier);
  if (!doc || !Array.isArray(doc.videos)) return null;
  return { raw: doc, at: JSON.stringify(doc) === JSON.stringify(read.raw) ? publishedAt(read.meta) : Date.now() };
}

/** Hover frames read at a Review, by file, kept for the next Review of the same window. */
const framesRead = new WeakMap<File, { cover: string; frames: HoverFrames }>();

/** A series playlist sent while some of its episodes had not landed: sent again on the next try. */
const partialPlaylists = new WeakSet<PublishResource>();
/**
 * Their resourceKeys once sent: what QDN lists for them then is not the whole series. With what
 * that version held (empty when unknown: Hub did not answer for it), so the same is not sent again.
 */
const partialSent = new Map<string, string>();
/** What a resource publishes, to tell whether a playlist rebuilt for a retry is the one sent. */
const sentAs = (r: PublishResource) => JSON.stringify([r.title, r.description, bodies.get(r)?.doc ?? r.data64]);

/** The poster as a listing carries it when the listing is too large: 600 px wide, quality 0.7. */
const SMALL_POSTER = { maxWidth: 600, maxHeight: 900, quality: 0.7 };

// ---------------------------------------------------------------- the plan

interface PlannedTitleVideo {
  file: File;
  title: string;
  keys: TitleVideoKeys;
  identifier: string;
  metadataId: string;
  code: string;
  /** The listing JSON (watchNext included when set). */
  doc: Record<string, unknown>;
  video: PublishResource;
  /** The listing resource; `drop` removes watchNext picks (by `name/identifier`, name lower-cased). */
  listing(drop?: Set<string>): PublishResource;
  /** Series only. */
  ref?: VideoRef;
  label: string;
}

/**
 * Builds every request a title publish sends, without sending anything. Reads what it must
 * (existing people, the series or collection being added to) fresh from QDN, and takes hover
 * frames for videos that have none yet.
 */
export async function planTitlePublish(draft: PublishDraft, io: Pick<TitleIO, 'name' | 'publicNode'>, o: TitlePlanOptions = {}): Promise<TitlePlan> {
  const t = await loadTitleTools();
  const name = io.name.trim();
  if (!name) throw new Error('Your account needs a Qortal name to publish.');
  const kind: TitleKind = o.kind ?? draft.kind;
  const title = draft.title.trim();
  const fee = await unitFee();
  const windowSize = isGo() || io.publicNode ? WINDOW_SMALL : WINDOW_DESKTOP;
  const tooBig: string[] = [];
  const publicNodeWarnings: string[] = [];
  const labels: Record<string, string> = {};
  const notices: string[] = [];
  const keys = new Map(o.keys ?? []);
  const checkFile = (file: File) => {
    if (file.size > MAX_VIDEO_BYTES) tooBig.push(`${file.name} is over 2 GB, the most QDN takes.`);
    if (io.publicNode && file.size > PUBLIC_NODE_FILE_LIMIT) publicNodeWarnings.push(file.name);
  };

  // A trailer for a title already on QDN: one VIDEO.
  if (kind === 'trailer') {
    const ref = o.trailerFor;
    if (!ref) throw new Error('This trailer has no title to belong to.');
    if (!draft.trailer) throw new Error('Choose a trailer file.');
    checkFile(draft.trailer);
    const trailer = trailerResource(t, name, ref, title, draft.trailer);
    labels[keyOf(trailer)] = 'Trailer';
    // A title has one trailer per publisher, under a fixed identifier: the one it has now does not
    // count as this one. When QDN cannot say, only one published from now on does.
    const replaced = new Map([[keyOf(trailer), (await listedAt(trailer)) ?? Date.now()]]);
    return finishPlan({
      titleRef: ref,
      kind,
      windows: [{ groups: () => [[trailer]], files: [[trailer]], listings: () => [] }],
      final: () => [],
      fee,
      tooBig,
      publicNodeWarnings,
      labels,
      notices,
      keys,
      windowSize,
      draft,
      name,
      replaced,
    });
  }

  if (!title) throw new Error('Enter a title.');
  if (kind === 'movie' && !draft.file) throw new Error('Choose a video file.');
  if (kind === 'series' && draft.episodes.length === 0) throw new Error('Add at least one episode.');

  const category = kind === 'movie' ? CATEGORY_MOVIES : CATEGORY_SERIES;
  // The genres picked, and the one older apps file it under.
  const genres = genresKey(draft.genres);
  const subcategory: number | '' = (genres.genres ? filedUnder(genres.genres)?.subcategory : genreForWrite(draft.subcategory ?? null)) || '';
  const codes = headerCodes({ category, subcategory, ...genres });
  const htmlDescription = t.html.textToHtml(draft.description.trim());
  const fullDescription = t.html.extractTextFromHtml(htmlDescription);
  const cover = t.extracts.asImageDataUrl(draft.coverImage);
  // Only a series of the name publishing now (the form keeps a choice made before switching
  // names). Its own title, poster and cast & crew stay as they are.
  const joining = kind === 'series' && draft.addTo && t.publishers.samePublisher(draft.addTo.ref.name, name) ? draft.addTo : undefined;

  const sources: { file: File; title: string; frames?: VideoFrames; episode?: EpisodeDraft; index: number }[] =
    kind === 'movie'
      ? [{ file: draft.file!, title, frames: draft.movieFrames, index: 0 }]
      : draft.episodes.map((episode, index) => ({
          file: episode.file,
          title: t.episodes.publishedEpisodeTitle(episode, index, title),
          frames: episode.frames,
          episode,
          index,
        }));
  // Hover frames are taken only for videos that have none yet.
  const toRead = sources.filter((s) => s.frames?.status !== 'done').length;
  let read = 0;

  const framesFor = async (s: (typeof sources)[number]): Promise<HoverFrames> => {
    if (s.frames?.status === 'done') return s.frames;
    // Read once per file while the window is open: a second Review does not read it again.
    const known = framesRead.get(s.file);
    if (known && known.cover === (draft.coverImage ?? '')) return known.frames;
    o.onProgress?.(toRead > 1 ? `Creating hover snapshots (${read + 1}/${toRead})…` : 'Creating hover snapshots…', read / Math.max(1, toRead));
    const result = await t.extracts.extractVideoHoverFrames(s.file, draft.coverImage, undefined, o.signal).catch((): HoverFrames => ({ duration: 0, extracts: [], readable: false }));
    read += 1;
    if (!o.signal?.aborted) framesRead.set(s.file, { cover: draft.coverImage ?? '', frames: result });
    return result;
  };

  // watchNext (a movie only): copied exactly, never the movie itself, two at most.
  const picks = (draft.watchNext ?? []).filter((p) => p && p.name && p.identifier).slice(0, 2);

  // Episodes without a picture of their own share the poster: it is made smaller once.
  const smaller = new Map<string, Promise<string>>();
  const shrink = (picture: string) => {
    let p = smaller.get(picture);
    if (!p) smaller.set(picture, (p = shrinkPicture(picture, SMALL_POSTER).catch(() => picture)));
    return p;
  };

  const videos: PlannedTitleVideo[] = [];
  for (const s of sources) {
    if (sources.length > 1 && s.frames?.status === 'done') o.onProgress?.(`Getting the details ready (${s.index + 1}/${sources.length})…`, s.index / sources.length);
    await giveTurn();
    if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    checkFile(s.file);
    const { duration, quality, extracts: frames } = await framesFor(s);
    let k = keys.get(fileKey(s.file));
    if (!k) {
      k = drawVideoKeys();
      keys.set(fileKey(s.file), k);
    }
    const identifier = videoIdentifier(s.title, k);
    const metadataId = `${identifier}_metadata`;
    const code = k.code;
    const extension = s.file.name.split('.').pop() || 'mp4';
    const ownPicks = picks.filter((p) => !(p.name.toLowerCase() === name.toLowerCase() && p.identifier === metadataId));
    const build = (extracts: string[], videoImage: string | undefined, watchNext: WatchNextRef[]) => ({
      title: s.title,
      version: 1,
      fullDescription,
      htmlDescription,
      videoImage,
      videoReference: { name, identifier, service: 'VIDEO' },
      extracts,
      commentsId: `${QTUBE_VIDEO_BASE}_cm_${k.id}`,
      category,
      subcategory,
      ...genres,
      ...(kind === 'movie' && draft.year ? { year: draft.year } : {}),
      code,
      videoType: s.file.type || 'video/mp4',
      filename: `${processFilename(s.title)}.${extension}`,
      fileSize: s.file.size,
      duration,
      quality,
      ...(kind === 'movie' && watchNext.length ? { watchNext: watchNext.map((p) => ({ service: 'DOCUMENT', name: p.name, identifier: p.identifier })) } : {}),
    });
    const taken = frames.length ? frames : t.extracts.fallbackExtracts(draft.coverImage);
    let extracts = taken;
    let videoImage = cover || extracts[0];
    let doc: Record<string, unknown> = build(extracts, videoImage, ownPicks);
    let size = encodedSize(doc);
    // Every listing fits a public node's request: drop the hover frames, then a smaller poster.
    if (size > DOCUMENT_BUDGET) {
      extracts = [];
      doc = build(extracts, videoImage, ownPicks);
      size = encodedSize(doc);
    }
    if (size > DOCUMENT_BUDGET && videoImage) {
      videoImage = await shrink(videoImage);
      // The poster alone was too big (a series' own can be): the hover frames may fit now.
      for (extracts of [taken, []]) {
        doc = build(extracts, videoImage, ownPicks);
        size = encodedSize(doc);
        if (size <= DOCUMENT_BUDGET) break;
      }
    }
    if (size > DOCUMENT_BUDGET) tooBig.push(`The details of “${s.title}” are too large to publish. Choose a smaller poster.`);
    const metadescription = qdnDescription(`${codes}code:${code}`, fullDescription.slice(0, 150));
    const video = asResource({
      name,
      service: 'VIDEO',
      identifier,
      file: s.file,
      title: s.title.slice(0, 50),
      description: metadescription,
      filename: safeFilename(s.file.name),
      tag1: QTUBE_VIDEO_BASE,
    });
    const finalImage = videoImage;
    const finalExtracts = extracts;
    const finalSize = size;
    const listing = (drop?: Set<string>) => {
      const kept = drop?.size ? ownPicks.filter((p) => !drop.has(`${p.name.toLowerCase()}/${p.identifier}`)) : ownPicks;
      const whole = kept.length === ownPicks.length;
      return docResource(
        {
          name,
          service: 'DOCUMENT',
          identifier: metadataId,
          title: s.title.slice(0, 50),
          description: metadescription,
          filename: 'video_metadata.json',
          tag1: QTUBE_VIDEO_BASE,
          code,
        },
        whole ? doc : build(finalExtracts, finalImage, kept),
        whole ? finalSize : undefined
      );
    };
    const episodeCode = s.episode ? t.seriesGroup.formatEpisodeCode(s.episode.season, s.episode.episode, s.episode.episodeKind) : '';
    const label = kind === 'movie' ? 'Movie' : episodeCode || `Episode ${s.index + 1}`;
    labels[keyOf(video)] = `${label} file`;
    labels[keyOf({ service: 'DOCUMENT', name, identifier: metadataId })] = `${label} listing`;
    videos.push({
      file: s.file,
      title: s.title,
      keys: k,
      identifier,
      metadataId,
      code,
      doc,
      video,
      listing,
      label,
      ref: s.episode
        ? {
            name,
            identifier: metadataId,
            service: 'DOCUMENT',
            code,
            season: s.episode.season,
            episode: s.episode.episode,
            episodeKind: s.episode.episodeKind,
            episodeTitle: s.title,
            label: s.title,
            order: s.index,
            duration,
            quality,
          }
        : undefined,
    });
  }
  o.onProgress?.('Getting the details ready…', 1);

  // The title's own ref: the movie's listing, a new series playlist, or the series joined.
  let titleRef: TitleRef;
  let playlistId = o.playlistId;
  let seriesFinal: ((landed: PlannedTitleVideo[]) => PublishResource) | null = null;
  let collectionFinal: ((movie: PlannedTitleVideo) => PublishResource) | null = null;
  const replaced = new Map<string, number>();

  if (kind === 'movie') {
    titleRef = { service: 'DOCUMENT', name, identifier: videos[0].metadataId };
  } else if (joining) {
    // Read fresh just before publishing over it, so nothing changed since is lost.
    const current = await t.qdn.loadTitleForEdit(joining.ref);
    const now = current?.kind === 'playlist' ? await playlistNow(current) : null;
    if (current?.kind !== 'playlist' || !now) throw new Error(`Couldn’t read “${joining.title}”. Try again in a moment.`);
    titleRef = current.ref;
    const key = keyOf({ service: 'PLAYLIST', name: current.ref.name, identifier: current.ref.identifier });
    replaced.set(key, now.at);
    labels[key] = `Series “${joining.title}”`;
    seriesFinal = (landed) => {
      const r = seriesWithEpisodes(current.ref, now.raw, landed.map((v) => v.ref!));
      if (landed.length < videos.length) partialPlaylists.add(r);
      return r;
    };
  } else {
    playlistId ??= uid.rnd();
    const slug = sanitizeIdentifierPart(title) || 'series';
    const identifier = `${QTUBE_PLAYLIST_BASE}${slug}_${playlistId}`;
    titleRef = { service: 'PLAYLIST', name, identifier };
    labels[keyOf({ service: 'PLAYLIST', name, identifier })] = 'Series';
    const image = cover || (videos[0]?.doc.videoImage as string | undefined);
    let smallImage: string | undefined;
    const buildPlaylist = (listed: PlannedTitleVideo[], img: string | undefined) => {
      const refs = listed.map((v, order) => ({ ...v.ref!, order }));
      const playlistObject = {
        title,
        version: 1,
        description: fullDescription,
        htmlDescription,
        image: img,
        videos: refs,
        commentsId: `${QTUBE_PLAYLIST_BASE}_cm_${playlistId}`,
        category,
        subcategory,
        ...genres,
        ...(draft.year ? { year: draft.year } : {}),
      };
      return docResource(
        {
          name,
          service: 'PLAYLIST',
          identifier,
          title: title.slice(0, 50),
          description: playlistHeader({ category, subcategory, ...genres, videos: refs, text: fullDescription }),
          filename: 'playlist.json',
          tag1: QTUBE_VIDEO_BASE,
        },
        playlistObject
      );
    };
    if (image && bodySize(buildPlaylist(videos, image)) > DOCUMENT_BUDGET) smallImage = await shrink(image);
    if (bodySize(buildPlaylist(videos, smallImage ?? image)) > DOCUMENT_BUDGET) tooBig.push(`The series “${title}” is too large to publish in one listing. Choose a smaller poster or fewer episodes.`);
    seriesFinal = (landed) => {
      const r = buildPlaylist(landed, smallImage ?? image);
      if (landed.length < videos.length) partialPlaylists.add(r);
      return r;
    };
  }

  // Cast & crew. A series being added to keeps its own cast & crew and trailer.
  const peopleResources: PublishResource[] = [];
  let creditsResource: PublishResource | null = null;
  const creditDrafts = joining ? [] : cleanCredits(draft.credits);
  if (creditDrafts.length > 0) {
    o.onProgress?.('Looking up cast & crew…', 1);
    const people: CreditEntry[] = [];
    const createdPeople = new Map<string, PersonRef>();
    for (const credit of creditDrafts) {
      const displayName = credit.displayName.trim();
      const key = t.personName.personNameKey(displayName) || displayName.toLowerCase();
      // Reuse an existing person with exactly this name rather than publishing a duplicate.
      let personRef = credit.personRef || createdPeople.get(key) || (await t.people.findPersonByName(displayName))?.ref;
      if (!personRef) {
        const person = await t.people.buildPersonResource(name, displayName);
        personRef = person.ref;
        const r = asResource({ ...person.resource });
        labels[keyOf(r)] = `Person: ${person.document.displayName}`;
        peopleResources.push(r);
      }
      createdPeople.set(key, personRef);
      people.push({ personRef, role: credit.role, character: credit.character?.trim() || undefined, displayName });
    }
    const document = t.credits.buildOwnCreditsDocument({ titleRef, publisher: name, current: null, add: people });
    creditsResource = asResource({
      name,
      service: 'DOCUMENT',
      identifier: t.credits.creditsIdentifier(titleRef),
      data64: b64(document),
      title: t.credits.creditsTitle(titleRef),
      description: t.credits.creditsDescription(document.people),
      filename: 'credits.json',
    });
    labels[keyOf(creditsResource)] = 'Cast & crew';
  }

  // The movie joins one of the publisher's collections (only one of the name publishing now).
  if (kind === 'movie' && draft.collection && t.publishers.samePublisher(draft.collection.ref.name, name)) {
    const wanted = draft.collection;
    const current = await t.qdn.loadTitleForEdit(wanted.ref).catch(() => null);
    const now = current?.kind === 'playlist' ? await playlistNow(current).catch(() => null) : null;
    const movieRef = titleRef;
    const already =
      now != null &&
      (Array.isArray(now.raw.videos) ? (now.raw.videos as unknown[]) : []).some((row) => {
        const ref = t.parse.parseVideoRef(row);
        return ref ? t.seriesGroup.episodeIdentity(ref) === t.seriesGroup.episodeIdentity(movieRef) : false;
      });
    if (current?.kind === 'playlist' && now && !already) {
      const key = keyOf({ service: 'PLAYLIST', name: current.ref.name, identifier: current.ref.identifier });
      replaced.set(key, now.at);
      labels[key] = `Collection “${wanted.title}”`;
      collectionFinal = (movie) => collectionWithMovie(t, current.ref, now.raw, movie);
    } else if (!already) {
      notices.push(`Couldn’t read “${wanted.title}”, so the movie won’t be added to it now. Add it later from the collection’s page.`);
    }
  }

  // After the title: a trailer of a title that never landed would point at nothing.
  let trailer: PublishResource | null = null;
  if (draft.trailer && !joining) {
    checkFile(draft.trailer);
    trailer = trailerResource(t, name, titleRef, title, draft.trailer);
    labels[keyOf(trailer)] = 'Trailer';
  }

  // Windows of episodes: each file with its listing (the trailer after them in the first). In two
  // steps: their files (the trailer with the first), then their listings.
  const windows: TitlePlan['windows'] = [];
  const pickOf = (v: PlannedTitleVideo) => `${name.toLowerCase()}/${v.metadataId}`;
  for (let at = 0; at < videos.length; at += windowSize) {
    const part = videos.slice(at, at + windowSize);
    const files = part.map((v) => v.video);
    if (at === 0 && trailer) files.push(trailer);
    windows.push({
      groups: (failed) => {
        // Picks point at listings: those that did not go through in an earlier request are removed.
        const drop = new Set(videos.filter((v) => failed.has(keyOf({ service: 'DOCUMENT', name, identifier: v.metadataId }))).map(pickOf));
        return [...part.map((v) => [v.video, v.listing(drop)]), ...(at === 0 && trailer ? [[trailer]] : [])];
      },
      files: packRequests(files.map((f) => [f])),
      listings: (landed) => {
        // Picks of videos of this publish whose file did not land are removed first.
        const drop = new Set(videos.filter((v) => !landed.has(keyOf(v.video))).map(pickOf));
        return packRequests(part.filter((v) => landed.has(keyOf(v.video))).map((v) => [v.listing(drop)]));
      },
    });
  }

  const final = (landed: Set<string>, missing?: Set<string>): PublishResource[][] => {
    const up = videos.filter((v) => landed.has(keyOf(v.video)) && !missing?.has(keyOf({ service: 'DOCUMENT', name, identifier: v.metadataId })));
    // A movie whose file did not land publishes no listing, credits or collection entry.
    if (!up.length) return [];
    const groups: PublishResource[][] = peopleResources.map((r) => [r]);
    const last: PublishResource[] = [];
    if (seriesFinal) last.push(seriesFinal(up));
    if (creditsResource) last.push(creditsResource);
    if (collectionFinal) last.push(collectionFinal(up[0]));
    if (last.length) groups.push(last);
    return groups;
  };

  return finishPlan({ titleRef, kind, windows, final, fee, tooBig, publicNodeWarnings, labels, notices, keys, windowSize, draft, name, playlistId, replaced });
}

function trailerResource(t: Tools, name: string, titleRef: TitleRef, title: string, file: File) {
  const filename = safeFilename(file.name);
  return asResource({
    name,
    service: 'VIDEO',
    identifier: t.trailer.trailerVideoId(titleRef),
    file,
    title: `${title || 'Title'} trailer`.slice(0, 80),
    description: `trailer:${titleRef.name}:${titleRef.identifier}`,
    filename,
  });
}

/** Resources published over an earlier version, with when that version was published. */
const replacedBy = new WeakMap<TitlePlan, Map<string, number>>();

function finishPlan(p: {
  titleRef: TitleRef;
  kind: TitleKind;
  windows: TitlePlan['windows'];
  final: TitlePlan['final'];
  fee: number;
  tooBig: string[];
  publicNodeWarnings: string[];
  labels: Record<string, string>;
  notices: string[];
  keys: Map<string, TitleVideoKeys>;
  windowSize: number;
  draft: PublishDraft;
  name: string;
  playlistId?: string;
  replaced?: Map<string, number>;
}): TitlePlan {
  // Two steps only when a public node may refuse one of the files.
  const twoSteps = p.publicNodeWarnings.length > 0;
  // Counted as if everything lands.
  const { requests, files } = plannedRequests({ windows: p.windows, final: p.final, twoSteps });
  const resources = requests.flat();
  const resourceCount = resources.length;
  const plan: TitlePlan = {
    titleRef: p.titleRef,
    kind: p.kind,
    windows: p.windows,
    final: p.final,
    resourceCount,
    confirmations: requests.length,
    feeQort: Math.round(resourceCount * p.fee * 1e8) / 1e8,
    tooBig: p.tooBig,
    publicNodeWarnings: p.publicNodeWarnings,
    twoSteps,
    ...(twoSteps ? { fileRequests: files, listingRequests: requests.length - files } : {}),
    resources,
    labels: p.labels,
    notices: p.notices,
    keys: p.keys,
    playlistId: p.playlistId,
    draftKey: draftKey(p.draft, p.name),
    windowSize: p.windowSize,
  };
  replacedBy.set(plan, p.replaced ?? new Map());
  return plan;
}

/**
 * Adds to `tooBig` what a public node does not take in one request: the series or collection added
 * to, whose picture stays as it is however big (listings and a new series were made to fit, or
 * refused, as they were built). A node of one's own takes any size.
 *
 * For each Review, after addSubtitles has put the plan back to its first state: the node can be
 * another one by then. Hub is asked only when something is that big; when it cannot say,
 * `publicNode` counts.
 */
export async function checkForNode(plan: TitlePlan, publicNode: boolean): Promise<void> {
  const addedTo = replacedBy.get(plan);
  const big = (plan.resources ?? []).filter(
    (r) => (r.service === 'PLAYLIST' ? addedTo?.has(keyOf(r)) : r.service === 'DOCUMENT' && !r.identifier.endsWith('_metadata')) && bodySize(r) > DOCUMENT_BUDGET
  );
  if (!big.length || !((await usesPublicNode()) ?? publicNode)) return;
  const refused = big.map((r) => {
    const smaller = r.service === 'PLAYLIST' ? ', or give it a smaller picture first' : '';
    return `${plan.labels?.[keyOf(r)] ?? r.identifier} is too big for a public node to take. Publish it through your own Qortal node${smaller}.`;
  });
  plan.tooBig = [...plan.tooBig, ...refused];
}

/** Step 2 of a window: its listings, then (last window) people, credits and the playlist, ≤ 20 per request. */
function stepTwo(listings: PublishResource[][], finalGroups: PublishResource[][]) {
  return packRequests([...listings.flat().map((r) => [r]), ...finalGroups]);
}

/**
 * Every request of a run in which everything lands, in sending order. `files`: how many of them
 * send only video files (two steps).
 */
export function plannedRequests(plan: Pick<TitlePlan, 'windows' | 'final' | 'twoSteps'>): { requests: PublishResource[][]; files: number } {
  const all = new Set(plan.windows.flatMap((w) => w.files.flat().map(keyOf)));
  // Windows only keep files from going far ahead of their listings (two steps): at once, every
  // window's pairs are packed together.
  if (!plan.twoSteps) return { requests: packRequests([...plan.windows.flatMap((w) => w.groups(new Set())), ...plan.final(all)]), files: 0 };
  const requests: PublishResource[][] = [];
  let files = 0;
  plan.windows.forEach((w, i) => {
    const finals = i === plan.windows.length - 1 ? plan.final(all) : [];
    requests.push(...w.files);
    files += w.files.length;
    requests.push(...stepTwo(w.listings(all), finals));
  });
  return { requests, files };
}

/** The listing of a video file (an episode's or the movie's; a trailer has none). */
const listingKeyOf = (video: Pick<PublishResource, 'name' | 'identifier'>) => keyOf({ service: 'DOCUMENT', name: video.name, identifier: `${video.identifier}_metadata` });

/** Listings that went through while their file did not: they show on Q-Tube and do not play. */
export function orphanListings(plan: TitlePlan, landed: Set<string>): PublishResource[] {
  const byKey = new Map((plan.resources ?? []).map((r) => [keyOf(r), r]));
  return (plan.resources ?? []).flatMap((r) => {
    if (r.service !== 'VIDEO' || landed.has(keyOf(r))) return [];
    const listing = byKey.get(listingKeyOf(r));
    return listing && landed.has(keyOf(listing)) ? [listing] : [];
  });
}

/**
 * One of the publisher's series with `added` appended, at its own identifier. Every existing
 * entry and field stays as written; the new entries take the next `order` values.
 */
function seriesWithEpisodes(ref: TitleRef, raw: Record<string, unknown>, added: VideoRef[]): PublishResource {
  const rows: unknown[] = Array.isArray(raw.videos) ? [...(raw.videos as unknown[])] : [];
  let next = nextOrder(rows);
  const videos = [...rows, ...added.map((v) => ({ ...v, order: next++ }))];
  const title = (typeof raw.title === 'string' && raw.title.trim()) || ref.identifier;
  const description = typeof raw.description === 'string' ? raw.description : '';
  return docResource(
    {
      name: ref.name,
      service: 'PLAYLIST',
      identifier: ref.identifier,
      title: title.slice(0, 50),
      description: playlistHeader({ category: CATEGORY_SERIES, subcategory: raw.subcategory, genres: raw.genres, videos: videos as { code?: unknown }[], text: description }),
      filename: 'playlist.json',
      tag1: QTUBE_VIDEO_BASE,
    },
    { ...raw, videos }
  );
}

/** The `order` after a playlist's last entry: past the highest written, and never below the count. */
function nextOrder(rows: unknown[]) {
  let max = -1;
  for (const row of rows) {
    const o = row && typeof row === 'object' ? Number((row as { order?: unknown }).order) : NaN;
    if (Number.isFinite(o) && o > max) max = o;
  }
  return Math.max(max + 1, rows.length);
}

/**
 * One of the publisher's collections with the movie appended, at its own identifier. Every
 * existing entry and field stays as written; a description that only lists the movies (not the
 * publisher's own) lists the new one too, as Subscreen keeps it.
 */
function collectionWithMovie(t: Tools, ref: TitleRef, raw: Record<string, unknown>, movie: PlannedTitleVideo): PublishResource {
  const rows: unknown[] = Array.isArray(raw.videos) ? [...(raw.videos as unknown[])] : [];
  const entry = {
    name: movie.video.name,
    identifier: movie.metadataId,
    service: 'DOCUMENT',
    label: movie.title,
    order: nextOrder(rows),
    duration: movie.doc.duration,
    quality: movie.doc.quality,
  };
  const videos = [...rows, entry];
  const titles = rows.map((row) => {
    const v = t.parse.parseVideoRef(row);
    return v?.label || v?.episodeTitle || v?.identifier || '';
  });
  const own = t.seriesBundle.hasOwnDescription(raw.description, titles);
  const doc: Record<string, unknown> = { ...raw, videos };
  if (!own) {
    const list = [...titles, movie.title].join('\n');
    doc.description = list.replace(/\s+/g, ' ').trim();
    doc.htmlDescription = t.html.textToHtml(list.trim());
  }
  const title = (typeof raw.title === 'string' && raw.title.trim()) || ref.identifier;
  return docResource(
    {
      name: ref.name,
      service: 'PLAYLIST',
      identifier: ref.identifier,
      title: title.slice(0, 50),
      description: playlistHeader({ category: raw.category ?? CATEGORY_MOVIES, subcategory: raw.subcategory, genres: raw.genres, videos: videos as { code?: unknown }[], text: String(doc.description ?? '') }),
      filename: 'playlist.json',
      tag1: QTUBE_VIDEO_BASE,
    },
    doc
  );
}

// ---------------------------------------------------------------- running it

/**
 * Which of these resources QDN lists now (one published over an earlier version must be newer),
 * and which it could not be asked about.
 */
async function foundOnQdn(resources: PublishResource[], replaced: Map<string, number>): Promise<{ found: Set<string>; unknown: string[] }> {
  const found = new Set<string>();
  const unknown: string[] = [];
  await Promise.all(
    resources.map(async (r) => {
      const at = await listedAt(r);
      if (at == null) unknown.push(keyOf(r));
      else if (at > (replaced.get(keyOf(r)) ?? 0)) found.add(keyOf(r));
    })
  );
  return { found, unknown };
}

const DECLINED = 'Cancelled';
const PARTIAL = 'Sent without the episodes that did not go through.';

/**
 * Runs the plan; resources in `done` already landed and are not sent again. `unsure` (from the run
 * before) are looked up on QDN first: what Hub published after all is not sent, or paid for, twice.
 */
export async function runTitlePlan(plan: TitlePlan, io: TitleIO, done: Set<string>, unsure: Iterable<string> = []): Promise<TitleRunResult> {
  const t = await loadTitleTools();
  const landed = new Set(done);
  const open = new Set(unsure);
  const failed: Record<string, string> = {};
  const replaced = replacedBy.get(plan) ?? new Map<string, number>();
  const flag = {
    get cancelled() {
      return Boolean(io.signal?.aborted);
    },
  };
  let cancelled = false;
  const takenBack = new Set<string>();

  const result = (): TitleRunResult => {
    const all = (plan.resources ?? []).map(keyOf);
    const missing = all.filter((k) => !landed.has(k));
    for (const k of Object.keys(failed)) if (landed.has(k)) delete failed[k];
    return {
      ok: missing.length === 0 && !cancelled,
      landed,
      failed,
      skipped: missing.filter((k) => !failed[k]),
      cancelled,
      unsure: missing.filter((k) => open.has(k)),
      takenBack: [...takenBack].filter((k) => !landed.has(k)),
    };
  };
  const stop = () => {
    cancelled = true;
    return false;
  };
  /** A series playlist that lists only some of its episodes is published, but sent again on the next try. */
  const through = (r: PublishResource) => {
    const k = keyOf(r);
    open.delete(k);
    const body = bodies.get(r)?.doc as Record<string, unknown> | undefined;
    if (r.service === 'PLAYLIST' && body) rememberPlaylist(r.name, r.identifier, body, { title: r.title ?? '', description: r.description ?? '' });
    if (partialPlaylists.has(r)) {
      partialSent.set(k, sentAs(r));
      failed[k] = PARTIAL;
    } else {
      partialSent.delete(k);
      landed.add(k);
    }
  };

  // Two steps only while a public node may refuse a file still to send: in one request, its
  // listing would go through without it.
  const twoSteps = io.publicNode && (plan.resources ?? []).some((r) => r.service === 'VIDEO' && (r.file?.size ?? 0) > PUBLIC_NODE_FILE_LIMIT && !landed.has(keyOf(r)));

  /**
   * Sends the batches of a window (in two steps, of one step; at once, of all `windows`); false
   * when the run stops. `renew` brings a batch up to date before it is sent.
   */
  const sendAll = async (batches: PublishResource[][], step: 1 | 2, w: number, renew?: (batch: PublishResource[]) => PublishResource[], windows = plan.windows.length): Promise<boolean> => {
    const todo = packRequests(batches.map((b) => b.filter((r) => !landed.has(keyOf(r)))));
    for (const [i, planned] of todo.entries()) {
      // A partial series playlist the same as the one sent before (no other episode landed since)
      // is not sent again: that would be one more confirmation and fee for the same thing.
      const batch = (renew ? renew(planned) : planned).filter((r) => {
        const same = partialPlaylists.has(r) && partialSent.get(keyOf(r)) === sentAs(r);
        if (same) failed[keyOf(r)] = PARTIAL;
        return !same;
      });
      if (!batch.length) continue;
      const keys = batch.map(keyOf);
      const info: TitleStep = { oneRequest: !twoSteps, step, window: w, windows, request: i, requests: todo.length, keys, waiting: false };
      if (flag.cancelled) return stop();
      if (io.publicKey) {
        const ok = await t.batches.waitForRoom(io.publicKey, batch.length, { signal: flag, onWait: () => io.onStep?.({ ...info, waiting: true }) });
        if (!ok) {
          if (flag.cancelled) return stop();
          for (const k of keys) failed[k] = 'The network is busy confirming earlier transactions. Try again in a few minutes.';
          return false;
        }
      }
      // What QDN lists now under an identifier published over before (a partial playlist, what a
      // Stop took back, the series or collection joined) is not this publish. Its time comes from
      // the node's clock, as this publish's will: the device's clock can be behind. Never lowered.
      for (const r of batch) {
        const k = keyOf(r);
        if (!replaced.has(k) && !partialSent.has(k)) continue;
        const at = (await listedAt(r)) ?? (partialSent.has(k) ? Date.now() : 0);
        replaced.set(k, Math.max(replaced.get(k) ?? 0, at));
      }
      const request = await encoded(batch);
      // An open close question holds the request back; a stopped run never opens Hub.
      if (io.mayGoOn && !(await io.mayGoOn())) return stop();
      if (flag.cancelled) return stop();
      io.onStep?.(info);
      const reported = new Set<string>();
      const out = await io.send(request, (k) => reported.add(k));
      if (out.ok) {
        batch.forEach(through);
        io.onLanded?.(new Set(landed));
        continue;
      }
      if (out.cancelled) {
        // Declined in Hub (nothing sent), or stopped in GO, which deletes the data of what it had
        // sent. Their transactions stay: those are sent again, and what QDN lists for them until
        // now is not this publish.
        const now = Date.now();
        for (const k of keys) failed[k] = DECLINED;
        for (const k of sentBeforeStop(keys, out.failed, (k) => reported.has(k))) {
          takenBack.add(k);
          replaced.set(k, now);
          // Not unsure any more: what an earlier request may have published is under this one.
          open.delete(k);
        }
        return stop();
      }
      const failedKeys = Object.keys(out.failed);
      if (failedKeys.length) {
        // Hub sent each resource on its own: the others went through.
        for (const r of batch) {
          const k = keyOf(r);
          if (out.failed[k]) {
            failed[k] = out.failed[k];
            open.delete(k);
          } else through(r);
        }
        io.onLanded?.(new Set(landed));
        continue;
      }
      // No answer for each resource: what QDN lists went through (after a timeout Hub may still be sending).
      const { found } = await foundOnQdn(batch, replaced);
      for (const r of batch) {
        const k = keyOf(r);
        if (found.has(k)) {
          through(r);
          continue;
        }
        failed[k] = out.timedOut ? `No answer from ${HOST} yet: it may still be publishing.` : out.message;
        if (!out.timedOut) continue;
        if (partialPlaylists.has(r)) partialSent.set(k, '');
        else open.add(k);
      }
      io.onLanded?.(new Set(landed));
      if (found.size < batch.length) return false;
    }
    return true;
  };

  if (open.size) {
    io.onChecking?.(true);
    const { found, unknown } = await foundOnQdn((plan.resources ?? []).filter((r) => open.has(keyOf(r)) && !landed.has(keyOf(r))), replaced);
    for (const k of found) {
      landed.add(k);
      open.delete(k);
    }
    io.onChecking?.(false);
    io.onLanded?.(new Set(landed));
    if (unknown.length) {
      // Sending it now could publish (and charge for) it a second time.
      for (const k of unknown) failed[k] = 'Your node could not say whether it went through. Check again in a moment.';
      return result();
    }
  }

  if (!twoSteps) {
    // Windows only keep files from going far ahead of their listings (two steps): at once, every
    // window's pairs go together, then people, credits and the playlist.
    const failedNow = () => new Set(Object.keys(failed));
    const pairs = () => plan.windows.flatMap((w) => w.groups(failedNow()));
    // The playlist counts every episode but those whose listing did not go through in an earlier
    // request: a listing that went through without its file counts, as trying again sends just
    // the file. `extra`: files in flight.
    const counted = (extra: string[]) =>
      new Set([...landed, ...extra, ...(plan.resources ?? []).filter((r) => r.service === 'VIDEO' && landed.has(listingKeyOf(r))).map(keyOf)]);
    const finals = (extra: string[]) => plan.final(counted(extra), failedNow());
    const planned = finals(plan.windows.flatMap((w) => w.files.flat().map(keyOf)));
    const finalKeys = new Set(planned.flat().map(keyOf));
    // Listings, then people, credits and the playlist, are made again right before their request,
    // from what went through by then.
    const renew = (batch: PublishResource[]) => {
      const keys = batch.map(keyOf);
      const now = new Map(
        [...pairs(), ...(keys.some((k) => finalKeys.has(k)) ? finals(keys) : [])].flatMap((group) => group.map((r) => [keyOf(r), r] as const))
      );
      return batch.flatMap((r) => now.get(keyOf(r)) ?? []);
    };
    await sendAll([...pairs(), ...planned], 1, 0, renew, 1);
    return result();
  }

  for (const [w, win] of plan.windows.entries()) {
    const last = w === plan.windows.length - 1;
    if (!(await sendAll(win.files, 1, w))) return result();
    const listings = win.listings(landed);
    const listingKeys = new Set(listings.flat().map(keyOf));
    const finals = () => (last ? plan.final(landed, new Set(Object.keys(failed))) : []);
    // People, credits and the playlist are made again right before their request: an episode whose
    // listing did not go through in an earlier one is left out of the playlist.
    const renew = (batch: PublishResource[]) => {
      if (batch.every((r) => listingKeys.has(keyOf(r)))) return batch;
      const now = new Map(finals().flatMap((group) => group.map((r) => [keyOf(r), r] as const)));
      return batch.flatMap((r) => (listingKeys.has(keyOf(r)) ? [r] : (now.get(keyOf(r)) ?? [])));
    };
    if (!(await sendAll(stepTwo(listings, finals()), 2, w, renew))) return result();
  }
  return result();
}

/** Clears the caches that could show the title without what was just published. */
export async function afterTitlePublish(plan: TitlePlan, landed: Set<string>, name: string): Promise<void> {
  const t = await loadTitleTools();
  try {
    t.qdn.invalidateQdnSearches();
    const creditsKey = keyOf({ service: 'DOCUMENT', name, identifier: t.credits.creditsIdentifier(plan.titleRef) });
    if (landed.has(creditsKey)) t.qdn.invalidateCredits(plan.titleRef, name);
    for (const r of plan.resources ?? []) {
      if (r.service !== 'PLAYLIST' || !landed.has(keyOf(r))) continue;
      const ref: TitleRef = { service: 'PLAYLIST', name: r.name, identifier: r.identifier };
      if (plan.kind === 'series') t.qdn.markSeriesPublished(ref);
      else t.qdn.markCollectionPublished(ref);
    }
  } catch {
    // Caches only: never fail a publish over them.
  }
}
