// One card per movie: copies of the same movie from several publishers show once (the copy you
// are watching first, else the best quality). Listing rows have no runtime or quality, so the few
// rows that may be copies are read in the background, in the cards' read slots. Based on Subscreen
// src/hooks/useMovieCopies.ts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CatalogItem } from '../../lib/subscreen/types/title';
import { resolveCatalogQuality } from '../../lib/subscreen/utils/media';
import { combineMovieCopies, mayBeCopies, movieCopyKey } from '../../lib/subscreen/utils/movieCopies';
import { hydrateCatalogItem } from '../../lib/subscreen/utils/qdn';
import { queued } from '../shared';

type Details = Pick<CatalogItem, 'duration' | 'quality'>;

const itemKey = (item: CatalogItem) => `${item.ref.name}:${item.ref.identifier}`;

/**
 * `cards`: the items with copies joined. `join` does the same to another list of the same titles,
 * with what has been read. `near`: only copies of the first so many items are read (a long list
 * that is drawn step by step).
 */
export function useMovieCopies(items: CatalogItem[], prefer?: (item: CatalogItem) => boolean, near = Infinity) {
  const [details, setDetails] = useState<ReadonlyMap<string, Details>>(new Map());
  const addDetails = useCallback(
    (list: CatalogItem[]) =>
      details.size === 0
        ? list
        : list.map((item) => {
            const read = details.get(itemKey(item));
            return read ? { ...item, duration: item.duration || read.duration, quality: read.quality || item.quality } : item;
          }),
    [details],
  );
  const withDetails = useMemo(() => addDetails(items), [addDetails, items]);

  useEffect(() => {
    const byKey = new Map<string, CatalogItem[]>();
    withDetails.forEach((item, at) => {
      const key = item.episodes?.length ? '' : movieCopyKey(item);
      const rows = key && byKey.get(key);
      if (rows) rows.push(item);
      else if (key && at < near) byKey.set(key, [item]);
    });
    const needed = new Map<string, CatalogItem>();
    for (const rows of byKey.values()) {
      rows.forEach((row, index) => {
        for (const other of rows.slice(index + 1)) {
          if (!mayBeCopies(row, other)) continue;
          needed.set(itemKey(row), row);
          needed.set(itemKey(other), other);
        }
      });
    }
    const missing = [...needed.values()].filter((item) => !details.has(itemKey(item)));
    if (missing.length === 0) return;
    const ctrl = new AbortController();
    void Promise.all(
      missing.map(async (item) => {
        const full = await queued(() => hydrateCatalogItem(item), ctrl.signal).catch(() => null);
        const read: Details = {
          duration: full?.duration,
          quality: full ? resolveCatalogQuality(full, { duration: full.duration, fileSize: full.fileSize }) : undefined,
        };
        return [itemKey(item), read] as const;
      }),
    ).then((rows) => {
      if (ctrl.signal.aborted) return;
      setDetails((current) => new Map([...current, ...rows]));
    });
    return () => ctrl.abort();
  }, [details, near, withDetails]);

  const cards = useMemo(() => combineMovieCopies(withDetails, prefer), [prefer, withDetails]);
  const join = useCallback((list: CatalogItem[]) => combineMovieCopies(addDetails(list)), [addDetails]);
  return { cards, join };
}
