import clsx from 'clsx';
import { Bot, Captions, ChevronLeft, CirclePlus, ChevronRight, Ear, HelpCircle, Languages, Loader2, MessageSquareQuote, MicVocal, Palette, Timer } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Groups, Track } from '../../lib/subtitles/describe';
import { trackName } from '../../lib/subtitles/languages';
import type { SubsBg, SubsColor, SubsPrefs, SubsSize } from '../../lib/subtitles/prefs';
import '../../styles/subtitles-menu.css';
import { TrackLabel, trackAria } from './TrackLabel';

type Page = 'list' | 'timing' | 'style' | 'help';

export interface SubsMenuProps {
  channel: string;
  groups: Groups;
  /** The track showing now (null: Off). */
  currentId: string | null;
  loadingId: string | null;
  /** Notes on rows for this session ("Looks like Traditional Chinese", "Couldn't load…"). */
  notes: Record<string, string>;
  /** Rows whose body could not be read: at the end, "Couldn't read". */
  failed: Set<string>;
  onPick: (t: Track | null) => void;
  offset: number;
  onOffset: (seconds: number) => void;
  prefs: SubsPrefs;
  onPrefs: (p: Partial<SubsPrefs>) => void;
  onClose: () => void;
  /** Opens the window to add and manage subtitles. */
  onManage: () => void;
  maxHeight?: number;
}

const ITEMS = '[role="menuitem"],[role="menuitemradio"]';

function move(box: HTMLElement | null, where: 'next' | 'prev' | 'first' | 'last') {
  if (!box) return;
  const items = Array.from(box.querySelectorAll<HTMLElement>(ITEMS)).filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const k = where === 'first' ? 0 : where === 'last' ? items.length - 1 : where === 'next' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
  items[k].focus({ preventScroll: false });
}

const HELP: { icon?: ReactNode; marks?: string[]; text: string }[] = [
  { icon: <Captions aria-hidden="true" />, text: 'Subtitles: what is said' },
  { icon: <Ear aria-hidden="true" />, marks: ['CC'], text: 'For deaf and hard of hearing: includes sounds and who is speaking' },
  { icon: <MessageSquareQuote aria-hidden="true" />, marks: ['Forced'], text: 'Only signs and lines in other languages' },
  { icon: <MicVocal aria-hidden="true" />, marks: ['Commentary'], text: 'Someone talking about the video' },
  { icon: <Bot aria-hidden="true" />, marks: ['Auto'], text: 'Made by a program; may have mistakes' },
  { icon: <Languages aria-hidden="true" />, marks: ['Translated'], text: 'Translated by a program' },
  { marks: ['简'], text: 'Simplified Chinese characters' },
  { marks: ['繁'], text: 'Traditional Chinese characters' },
  { marks: ['Abc'], text: 'Latin letters' },
  { marks: ['Абв'], text: 'Cyrillic letters' },
  { marks: ['IN', 'BR', 'TW'], text: 'The country or region (India, Brazil, Taiwan)' },
  { marks: ['LatAm'], text: 'Latin America' },
  { marks: ['by …'], text: 'Added by someone other than the channel' },
];

const fmtOffset = (s: number) => `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s).toFixed(1)} s`;

export function SubsMenu(p: SubsMenuProps) {
  const [page, setPage] = useState<Page>('list');
  const [filter, setFilter] = useState('');
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { groups } = p;

  // Focus goes to the checked row on open and on each page.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const checked = b.querySelector<HTMLElement>('[aria-checked="true"]');
    (checked ?? b.querySelector<HTMLElement>(ITEMS))?.focus({ preventScroll: true });
    checked?.scrollIntoView?.({ block: 'nearest' });
  }, [page]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const inField = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (page !== 'list') setPage('list');
      else p.onClose();
      return;
    }
    if (e.key === 'ArrowDown') move(box.current, 'next');
    else if (e.key === 'ArrowUp') move(box.current, 'prev');
    else if (e.key === 'Home' && !inField) move(box.current, 'first');
    else if (e.key === 'End' && !inField) move(box.current, 'last');
    else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && !inField && page !== 'list') setPage('list');
    else return;
    e.preventDefault();
  };

  const q = filter.trim().toLowerCase();
  const match = (t: Track) => {
    if (!q) return true;
    const n = trackName(t.tag);
    return [n.name, n.title, n.autonym ?? '', t.tag ?? '', t.name, t.label ?? ''].some((x) => x.toLowerCase().includes(q));
  };

  const row = (t: Track, community: boolean) => {
    const checked = p.currentId === t.id;
    const note = p.failed.has(t.id) ? 'Couldn’t read' : p.notes[t.id];
    return (
      <button
        key={t.id}
        type="button"
        role="menuitemradio"
        aria-checked={checked}
        tabIndex={checked ? 0 : -1}
        aria-label={[trackAria(t, { community }), note].filter(Boolean).join('. ')}
        className={clsx('qp-subs-row', p.failed.has(t.id) && 'qp-subs-failed')}
        onClick={() => p.onPick(t)}
      >
        <TrackLabel track={t} community={community} showDate={groups.sameLooking.has(t.id)} />
        {p.loadingId === t.id && <Loader2 className="qp-subs-spin" aria-hidden="true" />}
        {note && <span className="qp-subs-note">{note}</span>}
      </button>
    );
  };

  const channel = groups.channel.filter(match);
  const community = groups.community.filter(match);
  const folded = groups.folded.filter(match);
  const filtering = Boolean(q);

  const back = (title: string) => (
    <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-row qp-subs-back" onClick={() => setPage('list')}>
      <ChevronLeft aria-hidden="true" /> {title}
    </button>
  );
  const link = (icon: ReactNode, text: string, to: Page, value?: string) => (
    <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-row qp-subs-link" onClick={() => setPage(to)}>
      {icon}
      <span className="qp-subs-grow">{text}</span>
      {value && <span className="qp-subs-value">{value}</span>}
      <ChevronRight aria-hidden="true" />
    </button>
  );
  const radio = <T extends string>(label: string, value: T, options: { value: T; label: string }[], set: (v: T) => void) => (
    <div className="qp-subs-choice" role="group" aria-label={label}>
      <span className="qp-subs-choice-label">{label}</span>
      <span className="qp-subs-choice-row">
        {options.map((o) => (
          <button key={o.value} type="button" role="menuitemradio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} className="qp-subs-opt" onClick={() => set(o.value)}>
            {o.label}
          </button>
        ))}
      </span>
    </div>
  );

  let body: ReactNode;
  if (page === 'timing') {
    const step = (d: number) => p.onOffset(Math.round((p.offset + d) * 10) / 10);
    body = (
      <div role="menu" aria-label="Subtitle timing" className="qp-subs-page">
        {back('Timing')}
        <div className="qp-subs-timing" role="group" aria-label="Move the subtitles">
          <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-opt" onClick={() => step(-0.5)} aria-label="0.5 seconds earlier">
            −0.5
          </button>
          <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-opt" onClick={() => step(-0.1)} aria-label="0.1 seconds earlier">
            −0.1
          </button>
          <span className="qp-subs-offset" aria-live="polite">
            {fmtOffset(p.offset)}
          </span>
          <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-opt" onClick={() => step(0.1)} aria-label="0.1 seconds later">
            +0.1
          </button>
          <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-opt" onClick={() => step(0.5)} aria-label="0.5 seconds later">
            +0.5
          </button>
        </div>
        <p className="qp-subs-hint">{p.offset === 0 ? 'Subtitles appear on time.' : `Subtitles appear ${Math.abs(p.offset).toFixed(1)} s ${p.offset > 0 ? 'later' : 'earlier'}.`}</p>
        <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-row" disabled={p.offset === 0} onClick={() => p.onOffset(0)}>
          Reset
        </button>
      </div>
    );
  } else if (page === 'style') {
    body = (
      <div role="menu" aria-label="Subtitle style" className="qp-subs-page">
        {back('Style')}
        {radio<SubsSize>('Size', p.prefs.size, [{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }, { value: 'XL', label: 'XL' }], (size) => p.onPrefs({ size }))}
        {radio<SubsBg>('Background', p.prefs.bg, [{ value: 'box', label: 'Box' }, { value: 'outline', label: 'Outline' }, { value: 'solid', label: 'Solid' }], (bg) => p.onPrefs({ bg }))}
        {radio<SubsColor>('Colour', p.prefs.color, [{ value: 'white', label: 'White' }, { value: 'yellow', label: 'Yellow' }], (color) => p.onPrefs({ color }))}
        <SubsSample prefs={p.prefs} />
      </div>
    );
  } else if (page === 'help') {
    body = (
      <div role="menu" aria-label="What the icons mean" className="qp-subs-page">
        {back('What do the icons mean?')}
        <dl className="qp-subs-help">
          {HELP.map(({ icon, marks, text }) => (
            <Fragment key={text}>
              <dt>
                {icon}
                {marks?.map((m) => (
                  <b key={m} className="qp-subs-pill">
                    {m}
                  </b>
                ))}
              </dt>
              <dd>{text}</dd>
            </Fragment>
          ))}
        </dl>
      </div>
    );
  } else {
    body = (
      <>
        {groups.filter && (
          <input className="qp-subs-filter" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a language" aria-label="Find a language" />
        )}
        <div role="menu" aria-label="Subtitles" className="qp-subs-page">
          <button type="button" role="menuitemradio" aria-checked={p.currentId === null} tabIndex={p.currentId === null ? 0 : -1} className="qp-subs-row" onClick={() => p.onPick(null)}>
            <span className="qp-subs-label">
              <span className="qp-subs-l1">
                <span className="qp-subs-kind qp-subs-none" aria-hidden="true" />
                <span className="qp-subs-name">Off</span>
              </span>
            </span>
          </button>
          {channel.length > 0 && (
            <div role="group" aria-label={`From ${p.channel}`}>
              <div className="qp-subs-head" aria-hidden="true">
                From {p.channel}
              </div>
              {channel.map((t) => row(t, false))}
            </div>
          )}
          {(community.length > 0 || folded.length > 0) && (
            <div role="group" aria-label="From the community">
              <div className="qp-subs-head" aria-hidden="true">
                From the community
              </div>
              {community.map((t) => row(t, true))}
              {folded.length > 0 &&
                (more || filtering || folded.some((t) => t.id === p.currentId) ? (
                  folded.map((t) => row(t, true))
                ) : (
                  <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-row qp-subs-more" onClick={() => setMore(true)}>
                    More from the community ({folded.length})
                  </button>
                ))}
            </div>
          )}
          {filtering && !channel.length && !community.length && !folded.length && <p className="qp-subs-hint">No language matches “{filter.trim()}”.</p>}
          <div className="qp-subs-sep" role="separator" />
          {link(<Timer aria-hidden="true" />, 'Timing', 'timing', p.offset ? fmtOffset(p.offset) : undefined)}
          {link(<Palette aria-hidden="true" />, 'Style', 'style', p.prefs.size)}
          {link(<HelpCircle aria-hidden="true" />, 'What do the icons mean?', 'help')}
          <button type="button" role="menuitem" tabIndex={-1} className="qp-subs-row qp-subs-link" onClick={p.onManage}>
            <CirclePlus aria-hidden="true" />
            <span className="qp-subs-grow">Add or change subtitles…</span>
          </button>
        </div>
      </>
    );
  }

  return (
    <div ref={box} className="qp-subs-menu-body" onKeyDown={onKey} style={p.maxHeight ? { maxHeight: p.maxHeight } : undefined}>
      {body}
    </div>
  );
}

/** A line in the chosen style, for Style and Settings. */
export function SubsSample({ prefs }: { prefs: Pick<SubsPrefs, 'size' | 'bg' | 'color'> }) {
  return (
    <div className="qp-subs-samplebox" aria-hidden="true">
      <span className={clsx('qp-subs qp-subs-sample', `qp-subs-bg-${prefs.bg}`, prefs.color === 'yellow' && 'qp-subs-yellow')} style={{ ['--qp-subs-scale' as string]: { S: '0.8', M: '1', L: '1.25', XL: '1.5' }[prefs.size] }}>
        <span className="qp-subs-cue">
          <span className="qp-subs-text">
            <span className="qp-subs-line">This is how subtitles look.</span>
          </span>
        </span>
      </span>
    </div>
  );
}

/** Close on full screen starting or ending (Escape there leaves full screen and never reaches the menu). */
export function useCloseOnFullscreen(open: boolean, close: () => void) {
  const ref = useRef(close);
  useEffect(() => {
    ref.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const on = () => ref.current();
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, [open]);
}
