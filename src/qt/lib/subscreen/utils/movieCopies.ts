// Ported from Subscreen src/utils/movieCopies.ts @ ee4455e; keep in step with it.
import type { CatalogItem } from '../types/title';
import { normalizeDuration } from './media';
import { samePublisher } from './publishers';
import { titleYear } from './releaseYear';

type Copy = Pick<CatalogItem, 'title' | 'year' | 'duration' | 'ref'>;

const LABELS = /\b(?:19|20)\d{2}\b|\b(?:480|720|1080|2160)p\b|\bfull movie\b|\bhd\b|\b4k\b/g;
const MIN_KEY = 3;
// Cuts and encodes of one film differ by a few minutes; other films rarely come this close.
const RUNTIME_TOLERANCE = 0.05;
const STRICT_RUNTIME_TOLERANCE = 0.02;

function titleKey(title: string) {
  return title
    .toLowerCase()
    .replace(LABELS, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The title before any tagline: "Train Dreams (2025) | Full Movie" is "Train Dreams". */
function nameKey(title: string) {
  return titleKey(title.split(/\s[|–—-]\s|\s\|/)[0] || title);
}

/** Copies that could be one movie share this. Empty: too short a name to go by. */
export function movieCopyKey(item: Pick<Copy, 'title'>) {
  const key = nameKey(item.title);
  return key.length >= MIN_KEY ? key : '';
}

function runtimeOf(item: Pick<Copy, 'duration'>) {
  return normalizeDuration(item.duration) || 0;
}

function closeRuntimes(left: number, right: number, tolerance: number) {
  return Math.abs(left - right) <= Math.max(left, right) * tolerance;
}

/**
 * Whether two publishers' videos are one movie. A shared name isn't enough, as remakes share
 * them: different years or runtimes rule it out, and with neither to compare it doesn't count.
 * When only the name before a tagline matches, year and runtime must both agree.
 */
export function isSameMovie(left: Copy, right: Copy) {
  const key = movieCopyKey(left);
  if (!key || key !== movieCopyKey(right) || samePublisher(left.ref.name, right.ref.name)) {
    return false;
  }
  const [leftYear, rightYear] = [titleYear(left), titleYear(right)];
  if (leftYear && rightYear && leftYear !== rightYear) return false;
  const sameYear = Boolean(leftYear && leftYear === rightYear);
  const [leftRuntime, rightRuntime] = [runtimeOf(left), runtimeOf(right)];
  const bothRuntimes = leftRuntime > 0 && rightRuntime > 0;
  if (titleKey(left.title) !== titleKey(right.title)) {
    return sameYear && bothRuntimes && closeRuntimes(leftRuntime, rightRuntime, STRICT_RUNTIME_TOLERANCE);
  }
  return bothRuntimes ? closeRuntimes(leftRuntime, rightRuntime, RUNTIME_TOLERANCE) : sameYear;
}

/**
 * Whether a video about to be published may already be on QDN, from anyone (its publisher
 * too). Only a different year or runtime rules it out: asking costs a tap, a duplicate a fee.
 */
export function mayBePublishedCopy(
  draft: Pick<Copy, 'title' | 'year' | 'duration'>,
  published: Pick<Copy, 'title' | 'year' | 'duration'>
) {
  const key = movieCopyKey(draft);
  if (!key || key !== movieCopyKey(published)) return false;
  const [draftYear, publishedYear] = [titleYear(draft), titleYear(published)];
  if (draftYear && publishedYear && draftYear !== publishedYear) return false;
  const [left, right] = [runtimeOf(draft), runtimeOf(published)];
  return !(left > 0 && right > 0 && !closeRuntimes(left, right, RUNTIME_TOLERANCE));
}

/** Whether these could be copies from two publishers, so which one leads the card matters. */
export function mayBeCopies(left: Copy, right: Copy) {
  const [leftYear, rightYear] = [titleYear(left), titleYear(right)];
  return !samePublisher(left.ref.name, right.ref.name) && !(leftYear && rightYear && leftYear !== rightYear);
}

/**
 * One card per movie: the copy `prefer` picks (the one the viewer is watching) stands for the
 * others, then the best quality, then the first in the list. Series and videos without a copy
 * are left as they are.
 */
export function combineMovieCopies(
  items: CatalogItem[],
  prefer?: (item: CatalogItem) => boolean
): CatalogItem[] {
  const groups: CatalogItem[][] = [];
  const byKey = new Map<string, CatalogItem[][]>();
  const placed = new Map<CatalogItem, CatalogItem[]>();
  for (const item of items) {
    const key = item.episodes?.length ? '' : movieCopyKey(item);
    if (!key) continue;
    const candidates = byKey.get(key) || [];
    const group = candidates.find((rows) => rows.every((row) => isSameMovie(row, item)));
    if (group) {
      group.push(item);
      placed.set(item, group);
    } else {
      const rows = [item];
      candidates.push(rows);
      groups.push(rows);
      byKey.set(key, candidates);
      placed.set(item, rows);
    }
  }
  const seen = new Set<CatalogItem[]>();
  return items.flatMap((item) => {
    const group = placed.get(item);
    if (!group || group.length < 2) return [item];
    if (seen.has(group)) return [];
    seen.add(group);
    const best = group.reduce((top, row) =>
      (row.quality || 0) > (top.quality || 0) ? row : top
    );
    const lead = group.find((row) => prefer?.(row)) || best;
    return [{ ...lead, copyCount: group.length }];
  });
}
