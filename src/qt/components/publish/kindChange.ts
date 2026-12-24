// A publish window that becomes another kind (Video, Movie, TV Series) takes along what was picked
// and typed: the files, title, description, genres and picture, and between a movie and a series
// also the year, trailer and cast & crew. What only the kind left behind has (a playlist, the
// episodes' numbers, a collection) waits here and is back when that kind is chosen again.
// Pure (no page, no node), so scripts/test-publish-kinds.mjs tests it on its own.
import {
  filedAs,
  filedAsKind,
  kindOf,
  pickedGenres,
  type Filed,
} from '../../lib/genres.ts';
import type { PublishDraft } from '../../lib/subscreen/types/publish';
import type { Item } from './items';

export type PublishKind = 'video' | 'movie' | 'series';

/** A picked video as every kind of window knows it. */
export interface CarriedVideo {
  file: File;
  title: string;
  description: string;
  cover: string | null;
  /** The title is only the file's name, the picture only a moment of the video: nobody chose them. */
  made?: { title: boolean; cover: boolean };
}

/** What only the Video window has. */
export interface VideoForm {
  items: Item[];
  filed: Filed;
  /** "Add to a playlist": none, new, or one of `owner`'s by its identifier. */
  playlist: string;
  owner: string | null;
  plTitle: string;
  plDesc: string;
}

/** The Movie or TV Series window's form. */
export interface TitleForm {
  draft: PublishDraft;
  /** The draft kept from an earlier visit was continued or dropped (or there was none). */
  answered: boolean;
  /** Whose draft that was: another name has one of its own. */
  owner?: string | null;
  /** The title is a file's name, nobody typed it: a season and episode in it can go. */
  fileTitle?: boolean;
}

/** What a window opens with after a change of kind. */
export interface PublishForms {
  /** The name to publish as. */
  name: string | null;
  /** The kind was chosen among the genres: their list opens again. */
  openGenres: boolean;
  videos: CarriedVideo[];
  video?: VideoForm;
  movie?: TitleForm;
  series?: TitleForm;
}

/** What the window says when it is left. */
export type LeftForm = Pick<PublishForms, 'name' | 'openGenres'> &
  (
    | { kind: 'video'; videos: CarriedVideo[]; form: VideoForm }
    | {
        kind: 'movie' | 'series';
        form: TitleForm;
        /** The videos it was opened with are not episodes yet: they are not taken out, only not in. */
        waiting?: boolean;
      }
    /** Nothing goes along: it was published, or given up. */
    | { kind: null }
  );

export const emptyDraft = (kind: 'movie' | 'series'): PublishDraft => ({
  kind,
  title: '',
  description: '',
  category: kind === 'movie' ? 1 : 2,
  episodes: [],
  credits: [],
});

const draftFiled = (d: PublishDraft): Filed =>
  d.genres?.length
    ? filedAs(d.kind, d.genres)
    : { category: d.kind === 'movie' ? 1 : 2, subcategory: d.subcategory };

const sameGenres = (a: Filed, b: Filed) =>
  pickedGenres(a).join() === pickedGenres(b).join();

/**
 * The genres for another kind. The ones it had before are back while the kind in between did not
 * change them: a video's "Qortal" is no movie genre, and is not lost on the way there and back.
 */
export function filedOn(kind: PublishKind, left: Filed, before?: Filed): Filed {
  if (before && sameGenres(filedAsKind(before, kindOf(left.category)), left))
    return before;
  const next = filedAsKind(left, kind);
  // None of the new ones exists here: the ones chosen here stay, rather than nothing.
  const lost = pickedGenres(left).length > 0 && !pickedGenres(next).length;
  return before && lost ? before : next;
}

const plainTitle = (file: File) => file.name.replace(/\.[^.\s]{2,4}$/, '');

/** The picked videos after a movie or a series was edited, with what was said about each before. */
function videosOf(d: PublishDraft, before: CarriedVideo[]): CarriedVideo[] {
  const known = (file: File) =>
    before.find((v) => v.file === file) ?? {
      file,
      title: plainTitle(file),
      description: '',
      cover: null,
    };
  if (d.kind === 'series') {
    // In the order they were picked, not the episodes'; those added since come last.
    const at = (file: File) => before.findIndex((v) => v.file === file) >>> 0;
    return d.episodes
      .map((e) => known(e.file))
      .sort((a, b) => at(a.file) - at(b.file));
  }
  // A movie is one video; the others that were picked wait for another kind.
  const others = before.slice(1).filter((v) => v.file !== d.file);
  if (!d.file) return others;
  const first = known(d.file);
  return [
    {
      ...first,
      title: d.title.trim() || first.title,
      description: d.description,
      ...(first.made && d.title.trim() && d.title.trim() !== first.title
        ? { made: { ...first.made, title: false } }
        : {}),
    },
    ...others,
  ];
}

function draftOn(
  kind: 'movie' | 'series',
  kept: PublishDraft | undefined,
  left: PublishDraft | null,
  filed: Filed,
  videos: CarriedVideo[],
  before: CarriedVideo[]
): PublishDraft {
  const base = kept ?? emptyDraft(kind);
  const first = videos[0];
  // Episodes that join a series on QDN take its details over: those belong to that series alone.
  const apart = Boolean(base.addTo || left?.addTo);
  const frames = (file: File) =>
    [left, kept]
      .map((d) =>
        d?.file === file
          ? d.movieFrames
          : d?.episodes.find((e) => e.file === file)?.frames
      )
      .find((f) => f?.status === 'done');
  const next: PublishDraft = { ...base };
  if (!base.addTo) {
    const genres = pickedGenres(filed);
    next.genres = genres.length ? genres : undefined;
    next.subcategory = undefined;
  }
  if (left && !apart) {
    next.description = left.description;
    next.year = left.year;
    next.coverImage = left.coverImage;
    next.credits = left.credits;
    next.trailer = left.trailer;
  }
  if (kind === 'series') {
    if (!apart) next.title = base.title || left?.title || '';
    if (!left && !base.addTo && videos.length === 1)
      next.description = first.description || base.description;
    next.episodes = base.episodes.filter((e) =>
      videos.some((v) => v.file === e.file)
    );
    return next;
  }
  next.title = first?.title || (left && !apart ? left.title : '') || base.title;
  if (!left && first) {
    next.description = first.description;
    // A poster chosen for the movie stays; the video's own picture follows the video.
    const was = before.find((v) => v.file === first.file)?.cover;
    if (!base.coverImage || base.coverImage === was)
      next.coverImage = first.cover ?? undefined;
  }
  next.file = first?.file;
  next.movieFrames = first && frames(first.file);
  return next;
}

/** What the window of kind `to` opens with. */
export function changeKind(
  before: PublishForms | null,
  left: LeftForm,
  to: PublishKind
): PublishForms {
  const next: PublishForms = {
    name: left.name,
    openGenres: left.openGenres,
    videos: [],
  };
  if (left.kind === null) return next;
  const known = before?.videos ?? [];
  Object.assign(next, {
    video: before?.video,
    movie: before?.movie,
    series: before?.series,
  });
  if (left.kind === 'video') {
    next.video = left.form;
    next.videos = left.videos;
  } else {
    next[left.kind] = { ...left.form, owner: left.name };
    const now = videosOf(left.form.draft, known);
    next.videos = left.waiting
      ? [...known, ...now.filter((v) => !known.some((k) => k.file === v.file))]
      : now;
  }
  const filed =
    left.kind === 'video' ? left.form.filed : draftFiled(left.form.draft);
  if (to === 'video') {
    const v = next.video;
    // A playlist belongs to one name.
    const same = v && (v.playlist === 'new' || v.owner === left.name);
    next.video = {
      items: v?.items ?? [],
      filed: filedOn('video', filed, v?.filed),
      playlist: same ? v.playlist : 'none',
      owner: left.name,
      plTitle: v?.plTitle ?? '',
      plDesc: v?.plDesc ?? '',
    };
  } else {
    const kept = before?.[to];
    const leftDraft = left.kind === 'video' ? null : left.form.draft;
    next[to] = {
      draft: draftOn(
        to,
        kept?.draft,
        leftDraft,
        filedOn(to, filed, kept && draftFiled(kept.draft)),
        next.videos,
        known
      ),
      answered: Boolean(kept?.answered && kept.owner === left.name),
      owner: left.name,
      fileTitle:
        to === 'series' &&
        !kept?.draft.title &&
        left.kind === 'movie' &&
        Boolean(left.form.fileTitle),
    };
  }
  return next;
}

/** The form without what the app put in it by itself: a title from a file's name, a video's own picture. */
export function typedOnly(
  d: PublishDraft,
  videos: CarriedVideo[],
  namedByFile: (d: PublishDraft, file: File) => boolean
): PublishDraft {
  const files = [d.file, ...d.episodes.map((e) => e.file)];
  const title =
    files.some((f) => f && namedByFile(d, f)) ||
    videos.some((v) => v.made?.title && v.title === d.title);
  const cover = videos.some((v) => v.made?.cover && v.cover === d.coverImage);
  return {
    ...d,
    title: title ? '' : d.title,
    coverImage: cover ? undefined : d.coverImage,
  };
}

/** Something typed that the other kinds of window do not take along: worth a draft on this device. */
export const hasOwnDetails = (
  d: PublishDraft,
  videos: CarriedVideo[],
  /** The kind it becomes: a video takes the texts of a movie with a file, not of a series. */
  to?: PublishKind,
  /** The draft without what the app put in it (typedOnly). */
  typed = d
): boolean =>
  Boolean(
    (to === 'video' &&
      (d.kind === 'series' || !d.file) &&
      (typed.title.trim() ||
        (d.description.trim() &&
          !videos.some((v) => v.description === d.description)))) ||
    d.year ||
    d.addTo ||
    d.collection ||
    (d.credits ?? []).some((c) => c.displayName.trim()) ||
    (d.coverImage && !videos.some((v) => v.cover === d.coverImage))
  );
