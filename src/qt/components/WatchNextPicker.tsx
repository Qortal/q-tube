// "Watch next": up to two videos (any channel's) that play after this one, chosen by its
// publisher. The publish forms and Edit video use it; the picks are saved as `watchNext` in the
// video's listing (metaDoc.ts).
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ListPlus, Search, X } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { search } from '../lib/core';
import { timeAgo } from '../lib/format';
import { WATCH_NEXT_MAX, type WatchNextRef } from '../lib/metaDoc';
import { useCard, useFeed } from '../lib/queries';
import { cardFromRow, prettyTitle, titleHint } from '../lib/service';
import type { VideoCard } from '../lib/types';
import { Button, IconButton, useDebounced } from './ui';
import { Thumb, useVisible } from './VideoCard';
import '../styles/watch-next.css';
import { useHiddenNames } from '../lib/hidden';

export interface WatchNextPickerProps {
  value: WatchNextRef[];
  onChange(v: WatchNextRef[]): void;
  /** The publisher: their newest videos are offered before anything is typed. */
  owner: string | null;
  /** The video being published or edited: never offered. */
  exclude?: { name: string; metadataId: string };
  /** The other videos of this publish (not on QDN yet): listed first, under "From this publish". */
  local?: WatchNextLocal[];
}

/** A video of the same publish, by its future listing key. */
export interface WatchNextLocal {
  ref: WatchNextRef;
  title: string;
  /** An image data URL. */
  poster?: string;
}

interface Option {
  ref: WatchNextRef;
  title: string;
  meta: string;
}

const FROM_THIS_PUBLISH = 'From this publish';

const same = (a: { name: string; metadataId?: string; identifier?: string }, name: string, metadataId: string) =>
  a.name.toLowerCase() === name.toLowerCase() && (a.metadataId ?? a.identifier) === metadataId;

export function WatchNextPicker({ value, onChange, owner, exclude, local }: WatchNextPickerProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hidden = useHiddenNames();
  const q = useDebounced(text.trim(), 300);
  const typing = q.length >= 2;
  const full = value.length >= WATCH_NEXT_MAX;

  const mine = useFeed({ names: owner ? [owner] : [], limit: 16 }, Boolean(owner) && open && !typing);
  const found = useQuery({
    queryKey: ['watch-next-search', q],
    queryFn: async () =>
      (await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', query: q, mode: 'ALL', includemetadata: true, reverse: true, limit: 20 }))
        .filter((r) => r.size > 64 && r.identifier.endsWith('_metadata'))
        .map(cardFromRow),
    enabled: open && typing,
    staleTime: 60_000,
  });

  const [options, localCount] = useMemo((): [Option[], number] => {
    const lowerHidden = hidden.map((h) => h.toLowerCase());
    const offered = (a: { name: string; metadataId?: string; identifier?: string }) =>
      !(exclude && same(a, exclude.name, exclude.metadataId)) && !value.some((p) => same(a, p.name, p.identifier));
    const words = typing ? q.toLowerCase().split(/\s+/) : [];
    const ours = (local ?? [])
      .filter((l) => l.ref.name && l.ref.identifier && offered(l.ref) && words.every((w) => l.title.toLowerCase().includes(w)))
      .map((l): Option => ({ ref: l.ref, title: l.title, meta: FROM_THIS_PUBLISH }));
    const list: VideoCard[] = typing ? (found.data ?? []) : mine.items;
    const theirs = list
      .filter((c) => !lowerHidden.includes(c.name.toLowerCase()) && offered(c) && !(local ?? []).some((l) => same(c, l.ref.name, l.ref.identifier)))
      .map((c): Option => ({ ref: { service: 'DOCUMENT', name: c.name, identifier: c.metadataId }, title: c.title, meta: `${c.name} · ${timeAgo(c.created)}` }));
    return [[...ours, ...theirs], ours.length];
  }, [typing, q, found.data, mine.items, hidden, exclude, value, local]);
  const loading = typing ? found.isFetching && !found.data : Boolean(owner) && mine.isLoading;
  // Nothing is highlighted until ↑/↓ or the pointer picks a row (list autocomplete without automatic selection).
  const cur = active >= 0 ? options[Math.min(active, options.length - 1)] : undefined;
  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-opt-${i}`;

  const add = (o: Option) => {
    if (full) {
      setNote(`Up to ${WATCH_NEXT_MAX} videos. Remove one to add another.`);
      return;
    }
    setNote(null);
    onChange([...value, o.ref]);
    setText('');
    setActive(-1);
    if (value.length + 1 >= WATCH_NEXT_MAX) setOpen(false);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  const othersLabel = typing ? 'Matching videos' : owner ? `${owner}’s newest videos` : 'Videos';
  const renderOption = (o: Option, i: number) => (
    <div
      key={`${o.ref.name}/${o.ref.identifier}`}
      id={optId(i)}
      role="option"
      aria-selected={cur === o}
      aria-disabled={full || undefined}
      className={clsx('watch-next-option', cur === o && 'active')}
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={() => cur !== o && setActive(i)}
      onClick={() => add(o)}
    >
      <ListPlus />
      <span className="grow">
        <span className="watch-next-title">{o.title}</span>
        <span className="watch-next-meta">{o.meta}</span>
      </span>
    </div>
  );

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (!options.length) return;
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(options.length - 1, i + 1) : Math.max(0, i - 1)));
    } else if (e.key === 'Enter') {
      if (!open || !cur) return;
      e.preventDefault();
      add(cur);
    } else if (e.key === 'Escape' && open) {
      // Closes the list only, not the dialog around it.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="watch-next">
      <div className="watch-next-head">
        <label htmlFor={`${id}-input`} className="watch-next-label">
          Watch next (optional)
        </label>
        {value.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => onChange([])}>
            Clear
          </Button>
        )}
      </div>
      <p className="watch-next-hint">Up to two videos that play after this one. Any channel’s videos.</p>

      <ol className="watch-next-slots">
        {Array.from({ length: WATCH_NEXT_MAX }, (_, i) => {
          const p = value[i];
          return p ? (
            <PickSlot key={`${p.name}/${p.identifier}`} n={i + 1} pick={p} local={local?.find((l) => same(l.ref, p.name, p.identifier))} first={i === 0} last={i === value.length - 1} onUp={() => move(i, -1)} onDown={() => move(i, 1)} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
          ) : (
            <li key={`empty-${i}`} className="watch-next-slot watch-next-slot-empty">
              <span className="watch-next-num">{i + 1}</span>
              <span className="faint">{i === value.length ? 'Choose a video below' : 'Empty'}</span>
            </li>
          );
        })}
      </ol>

      <div className={clsx('watch-next-combo', open && 'open')}>
        <Search />
        <input
          ref={inputRef}
          id={`${id}-input`}
          className="input"
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && cur ? optId(options.indexOf(cur)) : undefined}
          placeholder={full ? 'Two videos chosen' : owner ? `Search Q-Tube, or pick from ${owner}` : 'Search Q-Tube videos'}
          value={text}
          enterKeyHint="search"
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setText(e.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={onKey}
        />
        {open && (
          <div id={listId} role="listbox" aria-label={localCount > 0 ? 'Videos' : othersLabel} className="watch-next-list">
            {localCount > 0 && (
              <div role="group" aria-label={FROM_THIS_PUBLISH}>
                <div className="watch-next-group" aria-hidden="true">
                  {FROM_THIS_PUBLISH}
                </div>
                {options.slice(0, localCount).map((o, i) => renderOption(o, i))}
              </div>
            )}
            {loading ? (
              <div className="watch-next-empty">Searching…</div>
            ) : options.length === localCount ? (
              <div className="watch-next-empty">{typing ? `No videos match “${q}”.` : owner ? 'Type at least two letters to search Q-Tube.' : 'Type at least two letters to search.'}</div>
            ) : localCount > 0 ? (
              <div role="group" aria-label={othersLabel}>
                <div className="watch-next-group" aria-hidden="true">
                  {othersLabel}
                </div>
                {options.slice(localCount).map((o, i) => renderOption(o, localCount + i))}
              </div>
            ) : (
              options.map((o, i) => renderOption(o, i))
            )}
          </div>
        )}
      </div>
      {note && (
        <p className="watch-next-note" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

function PickSlot({ n, pick, local, first, last, onUp, onDown, onRemove }: { n: number; pick: WatchNextRef; local?: WatchNextLocal; first: boolean; last: boolean; onUp: () => void; onDown: () => void; onRemove: () => void }) {
  const [ref, visible] = useVisible<HTMLLIElement>('100px');
  // A video of this publish is not on QDN yet: nothing to look up.
  const { data: card } = useCard(pick.name, pick.identifier, visible && !local);
  const title = local?.title || card?.title || titleHint(pick.name, pick.identifier) || prettyTitle(pick.identifier);
  return (
    <li ref={ref} className="watch-next-slot">
      <span className="watch-next-num">{n}</span>
      <div className="watch-next-thumb">
        {local ? (
          <div className="vthumb">{local.poster && <img src={local.poster} alt="" />}</div>
        ) : (
          <Thumb name={pick.name} metadataId={pick.identifier} durationSec={card?.duration} visible={visible} hoverable={false} />
        )}
      </div>
      <span className="grow watch-next-text">
        <span className="watch-next-title">{title}</span>
        <span className="watch-next-meta">{local ? `${pick.name} · ${FROM_THIS_PUBLISH}` : pick.name}</span>
      </span>
      <span className="watch-next-actions">
        <IconButton label="Move up" size="sm" disabled={first} onClick={onUp}>
          <ArrowUp />
        </IconButton>
        <IconButton label="Move down" size="sm" disabled={last} onClick={onDown}>
          <ArrowDown />
        </IconButton>
        <IconButton label="Remove" size="sm" onClick={onRemove}>
          <X />
        </IconButton>
      </span>
    </li>
  );
}
