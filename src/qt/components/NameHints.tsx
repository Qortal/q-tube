// The names to pick from while an "@" is written, each as a person or as the Q-App or website it
// publishes: under the text box, or over it where a phone's
// keyboard or the end of the window leaves no room below.
import { AtSign, Blocks, Globe, LayoutGrid, UserRound } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { appKindLabel, type AppRef } from '../lib/appLinks.ts';
import { hostTop } from '../lib/hostBars';
import { useLayer } from '../lib/store';
import { Avatar, Spinner, useLayerRoot } from './ui';
import type { NameHintsState } from './useNameHints';
import '../styles/name-hints.css';

/** From the box, and from the window's edges (px). */
const GAP = 6;
const EDGE = 12;
/** With less room below the box it opens over it. */
const LOW = 220;
const TALLEST = 380;

/** The part of the name that was typed stands out. */
function Marked({ name, typed }: { name: string; typed: string }) {
  const at = typed ? name.toLowerCase().indexOf(typed.toLowerCase()) : -1;
  if (at < 0) return name;
  const end = at + typed.length;
  return (
    <>
      {name.slice(0, at)}
      <mark>{name.slice(at, end)}</mark>
      {name.slice(end)}
    </>
  );
}

const KIND_ICON = { APP: LayoutGrid, WEBSITE: Globe, WIDGET: Blocks };
/** A second widget of the same name is told apart by its title. */
const choiceLabel = (app: AppRef, all: AppRef[]): string =>
  app.kind === 'WIDGET' && all.filter((a) => a.kind === 'WIDGET').length > 1
    ? app.title
    : appKindLabel(app.kind);

export function NameHints({
  hints,
  field,
  id,
}: {
  hints: NameHintsState;
  field: RefObject<HTMLTextAreaElement | null>;
  /** The list's; its rows are `id-0`, `id-1` … */
  id: string;
}) {
  const {
    query,
    rows,
    index,
    choice,
    searching,
    failed,
    isFollowed,
    point,
    pick,
    withApps,
  } = hints;
  const root = useLayerRoot();
  const box = useRef<HTMLDivElement>(null);
  // The phone's Back closes the list, not what the box is in.
  useLayer(true, hints.close);

  // With the box, as wide: it is placed again as the box moves, grows or the keyboard comes.
  useLayoutEffect(() => {
    const el = box.current;
    const on = field.current?.closest<HTMLElement>('[data-hints]');
    if (!el || !on) return;
    const place = () => {
      const a = on.getBoundingClientRect();
      const view = window.visualViewport;
      const top = Math.max(view?.offsetTop ?? 0, hostTop()) + EDGE;
      const bottom =
        (view ? view.offsetTop + view.height : window.innerHeight) - EDGE;
      const below = bottom - a.bottom - GAP;
      const above = a.top - GAP - top;
      const over = below < LOW && above > below;
      const width = Math.min(Math.max(a.width, 240), window.innerWidth - 24);
      Object.assign(el.style, {
        left: `${Math.max(EDGE, Math.min(a.left, window.innerWidth - width - EDGE))}px`,
        width: `${width}px`,
        maxHeight: `${Math.max(96, Math.min(TALLEST, over ? above : below))}px`,
        top: over ? 'auto' : `${a.bottom + GAP}px`,
        bottom: over ? `${window.innerHeight - a.top + GAP}px` : 'auto',
      });
    };
    // Whatever moves the box moves the list: a scroll, the keyboard, or something above it that
    // arrives late.
    let frame = 0;
    let last = '';
    const follow = () => {
      const a = on.getBoundingClientRect();
      const view = window.visualViewport;
      const now = [
        a.left,
        a.top,
        a.width,
        a.height,
        window.innerWidth,
        view?.height ?? window.innerHeight,
        view?.offsetTop ?? 0,
      ].join();
      if (now !== last) {
        last = now;
        place();
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [field]);
  useEffect(() => {
    box.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [index, rows]);

  return createPortal(
    <div
      ref={box}
      className="menu floating name-hints"
      // The box keeps the cursor, and the phone its keyboard.
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="name-hints-head">
        <AtSign aria-hidden />
        <b>{withApps ? 'Name, Q-App or website' : 'Mention someone'}</b>
        <span role="status">
          {searching && !rows.length
            ? 'Searching…'
            : rows.length
              ? rows.length === 1
                ? '1 name'
                : `${rows.length} names`
              : ''}
        </span>
        {searching && <Spinner />}
      </div>
      {rows.length > 0 ? (
        <div
          id={id}
          role="listbox"
          aria-label="Names"
          className="name-hints-list"
        >
          {rows.map(({ name, apps }, i) => (
            <div
              key={name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === index}
              aria-label={isFollowed(name) ? `${name}, subscribed` : name}
              className="name-hint"
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') point(i);
              }}
              onClick={() => pick(name)}
            >
              <Avatar name={name} size={32} ring={false} />
              <span className="name-hint-who">
                <span className="truncate">
                  <Marked name={name} typed={query} />
                </span>
                {apps.length > 0 && (
                  <span
                    className="name-hint-as"
                    role="group"
                    aria-label={`Mention ${name} as`}
                  >
                    {[undefined, ...apps].map((app, n) => {
                      const Icon = app ? KIND_ICON[app.kind] : UserRound;
                      const label = app ? choiceLabel(app, apps) : 'Person';
                      return (
                        <button
                          key={
                            app
                              ? `${app.kind}:${app.identifier ?? ''}`
                              : 'person'
                          }
                          type="button"
                          tabIndex={-1}
                          aria-pressed={i === index && n === choice}
                          title={
                            app && app.title !== name ? app.title : undefined
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            pick(name, app);
                          }}
                        >
                          <Icon aria-hidden />
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </span>
                )}
              </span>
              {isFollowed(name) && <small>Subscribed</small>}
            </div>
          ))}
        </div>
      ) : (
        !searching && (
          <p className="name-hints-none">
            {failed
              ? 'The names could not be looked up. Type another letter to try again.'
              : query
                ? `No name with “${query}”`
                : 'Type a name. Channels you subscribe to show here first.'}
          </p>
        )
      )}
    </div>,
    root
  );
}
