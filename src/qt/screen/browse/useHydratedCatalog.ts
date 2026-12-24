// Reads the listings of catalogue rows that have no runtime (or quality) yet, so length and
// quality filters and runtime, episode and quality sorts see real values. At most 4 reads at a
// time, shared with the poster cards. Based on Subscreen src/hooks/useHydratedCatalog.ts.
import { useEffect, useMemo, useState } from 'react';
import type { CatalogItem } from '../../lib/subscreen/types/title';
import { catalogQuality, resolveBrowseQuality, type BrowseItem } from '../../lib/subscreen/utils/catalogBrowse';
import { normalizeDuration, normalizeFileSize } from '../../lib/subscreen/utils/media';
import { hydrateCatalogItem } from '../../lib/subscreen/utils/qdn';
import { HYDRATE_PARALLEL, queued } from '../shared';

const itemKey = (item: CatalogItem) => `${item.ref.service}:${item.ref.name}:${item.ref.identifier}`;

type Extra = Pick<
  CatalogItem,
  'duration' | 'fileSize' | 'episodes' | 'subcategory' | 'genres' | 'year' | 'removed' | 'quality' | 'listedQuality' | 'videoCodec' | 'filename' | 'videoReference'
> & { resolvedQuality?: number };

/** One read; `extra` is unset when it failed. */
interface Attempt {
  extra?: Extra;
  /** Runtime or episodes final: not asked again. */
  done: boolean;
  /** Quality final: known, or size and runtime both read. */
  qualityDone: boolean;
}

function needsRead(item: CatalogItem, attempt: Attempt | undefined, quality: boolean) {
  if (!attempt?.done && !normalizeDuration(item.duration)) return true;
  if (!quality || attempt?.qualityDone) return false;
  const measurable = normalizeDuration(item.duration) && normalizeFileSize(item.fileSize);
  return !catalogQuality(item) || !measurable;
}

/**
 * The rows with what their listings say (runtime, size, episodes, quality). Disabled, the rows as
 * given. Removed titles are dropped. `pending`: some row in scope was never read yet (the first
 * pass, not the background retries).
 */
export function useHydratedCatalog(items: CatalogItem[], enabled: boolean, quality = false, scope?: (item: CatalogItem) => boolean) {
  const [attempts, setAttempts] = useState<Record<string, Attempt>>({});
  const [loading, setLoading] = useState(false);
  // Bumped on a capped backoff to read again rows whose listing was not readable yet.
  const [retry, setRetry] = useState(0);
  const [retryFor, setRetryFor] = useState({ items, enabled, quality });
  if (retryFor.items !== items || retryFor.enabled !== enabled || retryFor.quality !== quality) {
    setRetryFor({ items, enabled, quality });
    setRetry(0);
  }

  useEffect(() => {
    if (!enabled) return;
    const missing = items.filter((item) => (!scope || scope(item)) && needsRead(item, attempts[itemKey(item)], quality));
    if (missing.length === 0) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let anyPending = false;
    void (async () => {
      setLoading(true);
      for (let index = 0; index < missing.length; index += HYDRATE_PARALLEL) {
        if (ctrl.signal.aborted) return;
        const batch = missing.slice(index, index + HYDRATE_PARALLEL);
        const rows = await Promise.all(
          batch.map(async (item) => {
            try {
              const full = await queued(() => hydrateCatalogItem(item), ctrl.signal);
              const extra: Extra = {
                duration: full.duration,
                fileSize: full.fileSize,
                episodes: full.episodes,
                subcategory: full.subcategory ?? item.subcategory,
                genres: full.genres ?? item.genres,
                year: full.year,
                removed: full.removed,
                quality: full.quality,
                listedQuality: full.listedQuality,
                videoCodec: full.videoCodec,
                filename: full.filename,
                videoReference: full.videoReference,
                resolvedQuality: resolveBrowseQuality(full),
              };
              return [itemKey(item), extra] as const;
            } catch {
              return [itemKey(item), undefined] as const;
            }
          }),
        );
        if (ctrl.signal.aborted) return;
        // Only a final answer is done: a failed or incomplete read is asked again later, or a length
        // filter would hide that title for the life of the page.
        const next: Record<string, Attempt> = {};
        for (const [key, extra] of rows) {
          const done = !!extra && (!!extra.removed || (normalizeDuration(extra.duration) ?? 0) > 0 || (extra.episodes?.length ?? 0) > 0);
          const qualityDone = !!extra && (!!extra.removed || !!extra.resolvedQuality || (!!normalizeFileSize(extra.fileSize) && !!normalizeDuration(extra.duration)));
          if (!done || (quality && !qualityDone)) anyPending = true;
          next[key] = { extra, done, qualityDone };
        }
        setAttempts((current) => {
          const merged = { ...current };
          // A failed retry keeps what an earlier read found.
          for (const [key, attempt] of Object.entries(next)) merged[key] = attempt.extra ? attempt : { ...attempt, extra: current[key]?.extra };
          return merged;
        });
      }
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (anyPending && retry < 4) timer = setTimeout(() => setRetry((n) => n + 1), 15000 * 2 ** retry);
    })();
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
      setLoading(false);
    };
    // Attempts are read as of each pass; adding them would restart every batch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, items, quality, retry, scope]);

  // Worked out during render, so the first frame after a filter change already counts.
  const pending = useMemo(
    () => enabled && items.some((item) => (!scope || scope(item)) && !attempts[itemKey(item)] && needsRead(item, undefined, quality)),
    [attempts, enabled, items, quality, scope],
  );

  const merged = useMemo<BrowseItem[]>(() => {
    if (!enabled) return items;
    return items
      .map((item) => {
        const extra = attempts[itemKey(item)]?.extra;
        if (!extra) return item;
        return {
          ...item,
          duration: normalizeDuration(item.duration) || extra.duration,
          fileSize: item.fileSize || extra.fileSize,
          episodes: item.episodes?.length ? item.episodes : extra.episodes,
          subcategory: item.subcategory ?? extra.subcategory,
          genres: item.genres ?? extra.genres,
          year: item.year ?? extra.year,
          removed: item.removed || extra.removed,
          quality: item.quality || extra.quality,
          listedQuality: item.listedQuality || extra.listedQuality,
          videoCodec: item.videoCodec || extra.videoCodec,
          filename: item.filename || extra.filename,
          videoReference: item.videoReference || extra.videoReference,
          resolvedQuality: extra.resolvedQuality,
        };
      })
      .filter((item) => !item.removed);
  }, [attempts, enabled, items]);

  return { items: merged, loading: enabled && (loading || pending), pending };
}
