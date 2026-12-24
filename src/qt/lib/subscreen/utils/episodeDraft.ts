// Ported from Subscreen src/utils/episodeDraft.ts @ ee4455e; keep in step with it.
import type { EpisodeDraft } from '../types/publish';
import { formatFileSize } from './media';
import { formatEpisodeCode, parseShowTitle } from './seriesGroup';

export { formatFileSize };

/** Stable per-file key (same file picked twice is ignored). */
export function fileKey(file: File) {
  return `${file.name}:${file.size}`;
}

function baseName(file: File) {
  return file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[._]+/g, ' ')
    .trim();
}

/** "Series S01E02" (or the code, or the filename) for rows whose title was not typed. */
export function autoEpisodeTitle(
  episode: Pick<EpisodeDraft, 'file' | 'season' | 'episode' | 'episodeKind'>,
  seriesTitle?: string
) {
  const code = formatEpisodeCode(episode.season, episode.episode, episode.episodeKind);
  const series = seriesTitle?.trim() || '';
  return (code ? `${series} ${code}`.trim() : '') || baseName(episode.file);
}

export function draftFromEpisodeFile(file: File, seriesTitle?: string): EpisodeDraft {
  const parsed = parseShowTitle(baseName(file));
  const draft: EpisodeDraft = {
    file,
    title: '',
    season: parsed.season,
    episode: parsed.episode,
    episodeKind: parsed.episodeKind,
  };
  if (parsed.episodeTitle) {
    draft.title = parsed.episodeTitle;
  } else {
    draft.title = autoEpisodeTitle(draft, seriesTitle);
    draft.autoTitle = true;
  }
  return draft;
}

/** Re-titles the rows the user has not renamed, after the series title changed. */
export function retitleEpisodeDrafts(drafts: EpisodeDraft[], seriesTitle: string) {
  let changed = false;
  const next = drafts.map((draft) => {
    if (!draft.autoTitle) return draft;
    const title = autoEpisodeTitle(draft, seriesTitle);
    if (title === draft.title) return draft;
    changed = true;
    return { ...draft, title };
  });
  return changed ? next : drafts;
}

export function sortEpisodeDrafts(drafts: EpisodeDraft[]) {
  return [...drafts].sort((left, right) => {
    const season = (left.season ?? 9999) - (right.season ?? 9999);
    if (season) return season;
    const episode = (left.episode ?? 9999) - (right.episode ?? 9999);
    if (episode) return episode;
    return left.file.name.localeCompare(right.file.name, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

function numbered(draft: EpisodeDraft) {
  return draft.season != null && draft.episode != null;
}

/**
 * Adds new files (duplicates skipped). The new batch is sorted and appended so a
 * manual order is kept; when every row has season + episode numbers, all rows are
 * sorted together.
 */
export function addEpisodeFiles(current: EpisodeDraft[], files: File[], seriesTitle?: string) {
  const seen = new Set(current.map((draft) => fileKey(draft.file)));
  const added: EpisodeDraft[] = [];
  for (const file of files) {
    const key = fileKey(file);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(draftFromEpisodeFile(file, seriesTitle));
  }
  if (!added.length) return current;
  const all = [...current, ...added];
  if (all.every(numbered)) return sortEpisodeDrafts(all);
  return [...current, ...sortEpisodeDrafts(added)];
}

export function moveEpisodeDraft(drafts: EpisodeDraft[], index: number, offset: number) {
  const next = index + offset;
  if (next < 0 || next >= drafts.length) return drafts;
  const copy = [...drafts];
  const [row] = copy.splice(index, 1);
  copy.splice(next, 0, row);
  return copy;
}

/** Episode codes (S01E02, E03, Part 2…) used by more than one row. */
export function duplicateEpisodeCodes(drafts: EpisodeDraft[]) {
  const counts = new Map<string, number>();
  for (const draft of drafts) {
    const code = formatEpisodeCode(draft.season, draft.episode, draft.episodeKind);
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([code]) => code));
}

/** Title published for an episode: the typed title, else "Series S01E02", else "Series — Episode N". */
export function publishedEpisodeTitle(episode: EpisodeDraft, index: number, seriesTitle: string) {
  const typed = episode.title.trim();
  if (typed) return typed;
  const code = formatEpisodeCode(episode.season, episode.episode, episode.episodeKind);
  const series = seriesTitle.trim();
  if (code) return `${series} ${code}`.trim();
  return `${series} — Episode ${index + 1}`;
}
