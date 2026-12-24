// The browse state of Movies and TV Series lives in the address (Subscreen's browse params:
// sort, q, genre, year, yearFrom, rating, quality, length, progress, publisher), next to `cat`,
// so Back, a reload and a shared link all show the same list.
import { useCallback, useMemo } from 'react';
import { setQuery, useRoute } from '../../lib/router';
import { DEFAULT_BROWSE, parseCatalogBrowse, writeCatalogBrowse, type CatalogBrowse, type CatalogKind } from '../../lib/subscreen/utils/catalogBrowse';

/** The params writeCatalogBrowse owns; everything else in the address (cat) stays as it is. */
const BROWSE_KEYS = ['sort', 'q', 'genre', 'year', 'yearFrom', 'rating', 'quality', 'length', 'progress', 'publisher'] as const;

/** Every filter off (the sort stays). */
export const FILTERS_OFF: Partial<CatalogBrowse> = {
  q: '',
  genres: [],
  year: '',
  yearFrom: '',
  minRating: '',
  minQuality: '',
  length: 'any',
  progress: 'any',
  publisher: '',
};

export function useBrowse(kind: CatalogKind) {
  const { query } = useRoute();
  // Only the browse params, as one string: the parsed value stays the same object until one changes.
  const own = new URLSearchParams();
  for (const k of BROWSE_KEYS) {
    const v = query.get(k);
    if (v != null) own.set(k, v);
  }
  const sig = own.toString();
  const browse = useMemo(() => parseCatalogBrowse(new URLSearchParams(sig), kind), [sig, kind]);

  /**
   * Changes the address in place (no new history entry per keystroke or filter). `push`: a new
   * entry, so the browser's Back undoes it (a row title opening the full list, and the list's own
   * Back). The app's own Back skips it: Hub keeps paths only, and its Back must still find the
   * page before Movies with that page's query.
   */
  const update = useCallback(
    (patch: Partial<CatalogBrowse>, opts?: { push?: boolean }) => {
      const next = new URLSearchParams();
      writeCatalogBrowse(next, { ...browse, ...patch });
      const out: Record<string, string | null> = {};
      for (const k of BROWSE_KEYS) out[k] = next.get(k);
      setQuery(out, opts?.push ? { replace: false, remember: false } : { replace: true });
    },
    [browse],
  );
  const resetFilters = useCallback(() => update(FILTERS_OFF), [update]);
  const resetAll = useCallback(() => update({ ...DEFAULT_BROWSE }), [update]);
  return { browse, update, resetFilters, resetAll };
}
