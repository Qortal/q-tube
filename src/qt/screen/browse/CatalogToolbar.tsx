// Above the Movies / TV Series list: a search inside the list, the sort, the Filters button (a sheet
// on touch screens, a popover on computers), the chips of the filters that are on, the genre chips with
// their counts, and how many titles show. Based on Subscreen src/components/CatalogToolbar.tsx.
import clsx from 'clsx';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { CategoryIcon } from '../../components/CategoryIcon';
import { Spinner } from '../../components/ui';
import { genreName } from '../../lib/genres';
import type { CatalogItem } from '../../lib/subscreen/types/title';
import {
  DEFAULT_BROWSE,
  browseIsFiltered,
  presentGenres,
  presentPublishers,
  presentYears,
  qualityFilterLabel,
  sortsForKind,
  yearFilterText,
  type CatalogBrowse,
  type CatalogKind,
  type CatalogSort,
} from '../../lib/subscreen/utils/catalogBrowse';
import { FilterFields, FilterSheet } from './FilterSheet';
import { ALONG_MAX, genreLabel, lengthText, progressText, type GenreChoice } from './labels';
import { FILTERS_OFF } from './useBrowse';
import { useShowChosen } from '../../lib/useShowChosen';

/** Where the filters open as a sheet: a popover under its button has no room next to an on-screen keyboard. */
const SHEET = '(max-width: 599.95px), (max-height: 480px), (pointer: coarse)';

/** The text field: the address follows 300 ms after the last key; Escape clears it. */
function SearchField({ value, kind, onChange }: { value: string; kind: CatalogKind; onChange: (q: string) => void }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  const [sent, setSent] = useState(value);
  // The address changed from elsewhere (a chip, Back): the field follows. What this field sent
  // itself never overwrites what was typed since.
  if (shown !== value) {
    setShown(value);
    if (value !== sent) setText(value);
  }
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  const send = (t: string) => {
    setSent(t);
    latest.current(t);
  };
  useEffect(() => {
    if (text === value) return;
    const t = window.setTimeout(() => {
      setSent(text);
      latest.current(text);
    }, 300);
    return () => clearTimeout(t);
  }, [text, value]);
  return (
    <label className="scr-search">
      <Search aria-hidden="true" />
      <input
        className="input"
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={kind === 'movies' ? 'Search movies, cast and crew' : 'Search series, cast and crew'}
        aria-label={kind === 'movies' ? 'Search movies' : 'Search TV series'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send(text);
          else if (e.key === 'Escape' && text) {
            e.preventDefault();
            e.stopPropagation();
            setText('');
            send('');
          }
        }}
      />
    </label>
  );
}

/** The genres as chips. A tap shows that genre alone, a tap on a chosen one takes it off. */
function GenreChips({ kind, genres, chosen, onChange }: { kind: CatalogKind; genres: GenreChoice[]; chosen: number[]; onChange: (genres: number[]) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useShowChosen(row, `${chosen.join()}/${genres.length}`);
  return (
    <div ref={row} className="chips scr-genres" role="group" aria-label={kind === 'movies' ? 'Movie genres' : 'Series genres'}>
      <button type="button" className="chip" aria-pressed={chosen.length === 0} onClick={() => onChange([])}>
        All
      </button>
      {genres.map((g) => {
        const on = chosen.includes(g.id);
        return (
          <button key={g.id} type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? chosen.filter((id) => id !== g.id) : [g.id])}>
            {g.id !== 0 && <CategoryIcon id={g.id} />} {genreLabel(g, kind)}
          </button>
        );
      })}
    </div>
  );
}

export function CatalogToolbar({
  kind,
  category,
  items,
  genreItems,
  browse,
  resultCount,
  total,
  ratingsLoading,
  checkingLabel,
  hiddenWithoutQuality = 0,
  moreAvailable,
  genreTotals,
  exactCounts,
  along,
  knownYears,
  hiddenCount = 0,
  onChange,
  onClearFilters,
}: {
  kind: CatalogKind;
  category: number;
  items: CatalogItem[];
  genreItems: CatalogItem[];
  browse: CatalogBrowse;
  resultCount: number;
  /** The cards there would be without the filters. */
  total: number;
  ratingsLoading?: boolean;
  checkingLabel?: string;
  hiddenWithoutQuality?: number;
  moreAvailable?: boolean;
  genreTotals?: ReadonlyMap<number, number>;
  exactCounts?: ReadonlyMap<number, number>;
  /** The genres that go with some others (useCatalogData). */
  along: (ids: number[]) => GenreChoice[];
  knownYears?: readonly number[];
  hiddenCount?: number;
  onChange: (patch: Partial<CatalogBrowse>) => void;
  onClearFilters: () => void;
}) {
  const sortId = useId();
  const [sheetOpen, setSheetOpen] = useState(false);
  // Decided when it opens: a keyboard that makes the window lower must not swap it while you type.
  const [asSheet, setAsSheet] = useState(false);
  const filtersButton = useRef<HTMLButtonElement>(null);
  const allGenres = presentGenres(genreItems, category, genreTotals, exactCounts);
  // A genre with nothing to show gets no chip, unless it is one of those chosen.
  const genres = allGenres.filter((g) => browse.genres.includes(g.id) || g.count > 0);
  const publishers = presentPublishers(items);
  const years = presentYears(items, knownYears);
  const also = along(browse.genres).slice(0, ALONG_MAX);
  const filtered = browseIsFiltered(browse);
  const year = yearFilterText(browse);

  // The filters that are on, each with a way to take it off (the text and genre have their own).
  const active: { key: string; label: string; off: Partial<CatalogBrowse> }[] = [];
  if (year) active.push({ key: 'year', label: year.endsWith('+') ? `From ${year.slice(0, -1)}` : year, off: { year: '', yearFrom: '' } });
  if (browse.minRating !== '') active.push({ key: 'rating', label: `Rated ${browse.minRating}+`, off: { minRating: '' } });
  if (browse.minQuality !== '') active.push({ key: 'quality', label: qualityFilterLabel(browse.minQuality), off: { minQuality: '' } });
  if (browse.length !== 'any') active.push({ key: 'length', label: lengthText(kind, browse.length), off: { length: 'any' } });
  if (browse.progress !== 'any') active.push({ key: 'progress', label: progressText(browse.progress), off: { progress: 'any' } });
  if (browse.publisher) active.push({ key: 'publisher', label: browse.publisher, off: { publisher: '' } });
  const sheetCount = active.length;
  active.unshift(
    ...browse.genres.map((id) => ({
      key: `genre-${id}`,
      label: allGenres.find((g) => g.id === id)?.name ?? genreName(id),
      off: { genres: browse.genres.filter((x) => x !== id) },
    })),
  );
  if (browse.q.trim()) active.unshift({ key: 'q', label: `“${browse.q.trim()}”`, off: { q: '' } });

  const countLabel =
    total === 0
      ? ''
      : filtered
        ? `${resultCount} of ${total}${moreAvailable ? ' loaded' : ''} ${total === 1 ? 'title' : 'titles'}`
        : `${resultCount}${moreAvailable ? '+' : ''} ${resultCount === 1 && !moreAvailable ? 'title' : 'titles'}`;

  return (
    <div className="scr-toolbar">
      <div className="scr-toolbar-row">
        <SearchField value={browse.q} kind={kind} onChange={(q) => onChange({ q })} />
        <div className="scr-toolbar-controls">
          <label className="scr-sort">
            <span id={sortId} className="sr-only">
              Sort
            </span>
            <select className="select" aria-labelledby={sortId} value={browse.sort} onChange={(e) => onChange({ sort: e.target.value as CatalogSort })}>
              {/* Continue watching lists the title watched last first by default (useCatalogData). */}
              {sortsForKind(kind).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value === DEFAULT_BROWSE.sort && browse.progress === 'continue' ? 'Last watched' : o.label}
                </option>
              ))}
            </select>
          </label>
          <button
            ref={filtersButton}
            type="button"
            className={clsx('btn btn-secondary scr-filters-btn', sheetOpen && 'open')}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => {
              setAsSheet(matchMedia(SHEET).matches);
              setSheetOpen((o) => !o);
            }}
          >
            <SlidersHorizontal />
            <span>Filters</span>
            {sheetCount > 0 && <span className="scr-filters-count">{sheetCount}</span>}
          </button>
        </div>
      </div>
      <FilterSheet
        open={sheetOpen}
        sheet={asSheet}
        anchor={filtersButton}
        onClose={() => setSheetOpen(false)}
        resultCount={resultCount}
        more={moreAvailable}
        canClear={sheetCount > 0 || browse.genres.length > 0}
        onClear={() => onChange({ ...FILTERS_OFF, q: browse.q })}
      >
        <FilterFields kind={kind} browse={browse} genres={genres} along={along} publishers={publishers} years={years} onChange={onChange} />
      </FilterSheet>

      <GenreChips kind={kind} genres={genres} chosen={browse.genres} onChange={(next) => onChange({ genres: next })} />

      <div className="scr-toolbar-status">
        {active.length > 0 && (
          <div className="scr-active" aria-label="Filters on">
            {active.map((f) => (
              <button key={f.key} type="button" className="scr-active-chip" onClick={() => onChange(f.off)} aria-label={`Remove filter ${f.label}`}>
                <span className="truncate">{f.label}</span>
                <X aria-hidden="true" />
              </button>
            ))}
            {/* What goes with the chosen genre: "+ Comedy" shows the titles that are both. */}
            {also.length > 0 && (
              <div className="scr-also" role="group" aria-label="Add a genre">
                {also.map((g) => (
                  <button key={g.id} type="button" className="chip" aria-label={`Also ${genreLabel(g, kind)}`} onClick={() => onChange({ genres: [...browse.genres, g.id] })}>
                    <Plus aria-hidden="true" /> {genreLabel(g, kind)}
                  </button>
                ))}
              </div>
            )}
            {active.length > 1 && (
              <button type="button" className="scr-clear" onClick={onClearFilters}>
                Clear all
              </button>
            )}
          </div>
        )}
        <span className="scr-count" role="status">
          {countLabel}
          {hiddenCount > 0 && <span> · {hiddenCount} hidden</span>}
          {ratingsLoading && (
            <span className="scr-checking">
              <Spinner /> Loading ratings
            </span>
          )}
          {checkingLabel && (
            <span className="scr-checking">
              <Spinner /> {checkingLabel}
            </span>
          )}
          {!checkingLabel && hiddenWithoutQuality > 0 && <span> · {hiddenWithoutQuality} without quality info hidden</span>}
        </span>
      </div>
    </div>
  );
}
