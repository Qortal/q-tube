// The browse filters: genres (with counts), year or "from year", minimum rating and quality,
// length, progress and publisher. Phones get a sheet from the bottom, computers a popover under
// the Filters button. Based on Subscreen src/components/FilterSheet.tsx and CatalogToolbar.tsx.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Modal, useLayerRoot } from '../../components/ui';
import { useLayer } from '../../lib/store';
import {
  LENGTHS,
  MIN_QUALITIES,
  MIN_RATINGS,
  PROGRESS,
  parseYearFilter,
  qualityFilterOption,
  yearFilterText,
  yearFromChoices,
  type CatalogBrowse,
  type CatalogKind,
} from '../../lib/subscreen/utils/catalogBrowse';
import { genreName } from '../../lib/genres';
import { genreLabel, lengthText, progressText, type GenreChoice } from './labels';

/** A year typed or picked: "1999" or "2020+" (and newer). Only a whole, valid year filters. */
function YearField({ browse, years, onChange }: { browse: CatalogBrowse; years: number[]; onChange: (patch: Pick<CatalogBrowse, 'year' | 'yearFrom'>) => void }) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? yearFilterText(browse);
  const invalid = /^\d{4}\+?$/.test(text) && !parseYearFilter(text);
  const commit = (value: string) => {
    const next = value.replace(/[^\d+]/g, '').slice(0, 5);
    const parsed = parseYearFilter(next);
    if (parsed) {
      setTyped(null);
      onChange(parsed);
    } else setTyped(next);
  };
  return (
    <div className="scr-filter-field">
      <label htmlFor={id}>Year</label>
      <input
        id={id}
        className="input"
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        maxLength={5}
        placeholder="Any year, or 2020+"
        list={`${id}-years`}
        value={text}
        aria-invalid={invalid || undefined}
        onChange={(e) => commit(e.target.value)}
        onBlur={() => setTyped(null)}
      />
      <datalist id={`${id}-years`}>
        {yearFromChoices(years).map((y) => (
          <option key={`${y}+`} value={`${y}+`} />
        ))}
        {years.map((y) => (
          <option key={y} value={String(y)} />
        ))}
      </datalist>
      {invalid && <span className="scr-filter-error">Enter a year from 1888 on, such as 1999 or 2020+.</span>}
    </div>
  );
}

function SelectField<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="scr-filter-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * One genre, and as soon as one is chosen a field for the next: only genres that titles have
 * together with it, so that no choice leads to an empty list.
 */
function GenreFields({ kind, chosen, genres, along, onChange }: { kind: CatalogKind; chosen: number[]; genres: GenreChoice[]; along: (ids: number[]) => GenreChoice[]; onChange: (genres: number[]) => void }) {
  const option = (g: GenreChoice) => ({ value: String(g.id), label: genreLabel(g, kind) });
  const first = genres.map(option);
  // A link from before ("Fantasy & Science Fiction") names a genre that is not in the list.
  if (chosen.length && !genres.some((g) => g.id === chosen[0])) first.unshift({ value: String(chosen[0]), label: genreName(chosen[0]) });
  const further = [...chosen.slice(1), null];
  return (
    <>
      <SelectField label="Genre" value={chosen.length ? String(chosen[0]) : ''} options={[{ value: '', label: 'All genres' }, ...first]} onChange={(v) => onChange(v === '' ? [] : [Number(v)])} />
      {chosen.length > 0 &&
        further.map((id, i) => {
          const others = chosen.filter((x) => x !== id);
          const choices = along(others);
          if (id === null && !choices.length) return null;
          const options = choices.map(option);
          if (id !== null && !choices.some((g) => g.id === id)) options.unshift({ value: String(id), label: genreName(id) });
          return (
            <SelectField
              key={i}
              label="And also"
              value={id === null ? '' : String(id)}
              options={[{ value: '', label: id === null ? 'Any' : 'Any (take it off)' }, ...options]}
              onChange={(v) => onChange(id === null ? [...chosen, Number(v)] : v === '' ? others : chosen.map((x) => (x === id ? Number(v) : x)))}
            />
          );
        })}
    </>
  );
}

export function FilterFields({
  kind,
  browse,
  genres,
  along,
  publishers,
  years,
  onChange,
}: {
  kind: CatalogKind;
  browse: CatalogBrowse;
  genres: GenreChoice[];
  along: (ids: number[]) => GenreChoice[];
  publishers: { name: string; count: number }[];
  years: number[];
  onChange: (patch: Partial<CatalogBrowse>) => void;
}) {
  const publisherOptions = [{ value: '', label: 'All publishers' }, ...publishers.map((p) => ({ value: p.name, label: `${p.name} (${p.count})` }))];
  if (browse.publisher && !publishers.some((p) => p.name === browse.publisher)) publisherOptions.splice(1, 0, { value: browse.publisher, label: browse.publisher });
  return (
    <div className="scr-filter-fields">
      <GenreFields kind={kind} chosen={browse.genres} genres={genres} along={along} onChange={(next) => onChange({ genres: next })} />
      <YearField browse={browse} years={years} onChange={onChange} />
      <SelectField
        label="Rating"
        value={browse.minRating === '' ? '' : String(browse.minRating)}
        options={[{ value: '', label: 'Any rating' }, ...MIN_RATINGS.map((r) => ({ value: String(r), label: `${r}+` }))]}
        onChange={(v) => onChange({ minRating: v === '' ? '' : Number(v) })}
      />
      <SelectField
        label="Quality"
        value={browse.minQuality === '' ? '' : String(browse.minQuality)}
        options={[{ value: '', label: 'Any quality' }, ...MIN_QUALITIES.map((q) => ({ value: String(q), label: qualityFilterOption(q) }))]}
        onChange={(v) => onChange({ minQuality: v === '' ? '' : Number(v) })}
      />
      <SelectField label={kind === 'movies' ? 'Length' : 'Episodes'} value={browse.length} options={LENGTHS.map((v) => ({ value: v, label: lengthText(kind, v) }))} onChange={(v) => onChange({ length: v })} />
      <SelectField label="Progress" value={browse.progress} options={PROGRESS.map((v) => ({ value: v, label: progressText(v) }))} onChange={(v) => onChange({ progress: v })} />
      {(publishers.length > 1 || browse.publisher) && <SelectField label="Publisher" value={browse.publisher} options={publisherOptions} onChange={(v) => onChange({ publisher: v })} />}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]';

type Place = { left: number; top: number; maxHeight: number };

/** Under the button, right edges in line; with too little room there the panel covers the button. */
function placeUnder(anchor: HTMLElement | null, panel: HTMLElement | null): Place | null {
  const a = anchor?.getBoundingClientRect();
  if (!a || !panel) return null;
  const w = panel.offsetWidth;
  const top = Math.max(8, Math.min(a.bottom + 8, window.innerHeight - 320));
  return { left: Math.min(Math.max(8, a.right - w), window.innerWidth - w - 8), top, maxHeight: window.innerHeight - top - 12 };
}

/**
 * A panel under its button, which gets the focus back when the panel closes from the keyboard. A tap
 * outside, Escape or a turned screen closes it; a window that only gets lower (an on-screen keyboard)
 * moves it.
 */
function Popover({ anchor, onClose, labelledBy, children, footer }: { anchor: React.RefObject<HTMLElement | null>; onClose: () => void; labelledBy: string; children: ReactNode; footer?: ReactNode }) {
  const root = useLayerRoot();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Place | null>(null);
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useLayer(true, () => {
    anchor.current?.focus({ preventScroll: true });
    onClose();
  });
  useLayoutEffect(() => {
    setPos(placeUnder(anchor.current, box.current));
  }, [anchor]);
  // Focus goes into the panel once; a tap outside (not on its button) closes it.
  useEffect(() => {
    const width = window.innerWidth;
    const raf = requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true }));
    const close = () => latest.current();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) close();
    };
    const onResize = () => (window.innerWidth === width ? setPos(placeUnder(anchor.current, box.current)) : close());
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor]);
  /** Tab goes round inside the panel. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (!all.length || document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0]).focus();
  };
  return createPortal(
    <div
      ref={box}
      className="scr-filter-pop"
      role="dialog"
      aria-labelledby={labelledBy}
      onKeyDown={onKeyDown}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { left: -9999, top: 0, visibility: 'hidden' }}
    >
      <div className="scr-filter-pop-body">{children}</div>
      {footer && <div className="scr-filter-pop-foot">{footer}</div>}
    </div>,
    root,
  );
}

/**
 * The filters in a sheet (`sheet`: phones, touch screens, low windows) or a popover under `anchor`
 * (computers). The footer clears the filters and shows how many titles match.
 */
export function FilterSheet({
  open,
  sheet,
  anchor,
  onClose,
  resultCount,
  more,
  canClear,
  onClear,
  children,
}: {
  open: boolean;
  sheet: boolean;
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  resultCount: number;
  /** Older titles are not read yet: the count is not the last word. */
  more?: boolean;
  canClear: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  if (!open) return null;
  const footer = (
    <>
      <Button variant="ghost" disabled={!canClear} onClick={onClear}>
        Clear
      </Button>
      <Button
        variant="primary"
        onClick={() => {
          anchor.current?.focus({ preventScroll: true });
          onClose();
        }}
      >
        {more && !resultCount ? 'Show titles' : `Show ${resultCount}${more ? '+' : ''} ${resultCount === 1 && !more ? 'title' : 'titles'}`}
      </Button>
    </>
  );
  if (sheet)
    return (
      <Modal open onClose={onClose} title="Filters" footer={footer}>
        {children}
      </Modal>
    );
  return (
    <Popover anchor={anchor} onClose={onClose} labelledBy={titleId} footer={footer}>
      <h2 id={titleId} className="scr-filter-pop-title">
        Filters
      </h2>
      {children}
    </Popover>
  );
}
