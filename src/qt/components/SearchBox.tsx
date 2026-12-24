import { videoAttr } from '../lib/longPress';
import {
  ArrowLeft,
  ArrowUpLeft,
  History,
  Link2,
  PlaySquare,
  Search,
  TextSearch,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { create } from 'zustand';
import { appPathOf, type AppLink } from '../lib/appLink';
import { otherName, Q_TUBE } from '../lib/appName';
import { genreName, TOP_CATEGORIES } from '../lib/genres';
import { CategoryIcon } from './CategoryIcon';
import { qk, queryClient } from '../lib/queries';
import { channelPath, navigate, useRoute, watchPath } from '../lib/router';
import {
  cancelSuggest,
  forgetSearch,
  parseQuery,
  RECENT_KEEP,
  recentSearches,
  rememberSearch,
  setRecentSearches,
  useSuggestions,
  type Hits,
  type SuggestRow,
} from '../lib/search';
import { searchAddress } from '../lib/searchAddress';
import { isTextField, toast, useLayer } from '../lib/store';
import { Avatar, Spinner } from './ui';
import '../styles/search.css';

/** The phone layout: the field lives on its own search screen there. */
const PHONE = '(max-width: 760px)';

function subscribePhone(cb: () => void) {
  if (typeof matchMedia !== 'function') return () => {};
  const mq = matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
const isPhone = () =>
  typeof matchMedia === 'function' && matchMedia(PHONE).matches;

interface SearchPanel {
  /** The phone search screen is shown. */
  open: boolean;
  /** Text to put in the field when the screen opens (null: keep what is there). */
  seed: string | null;
  show: (text?: string) => void;
  hide: () => void;
}

/** The phone search screen. Anything can open it: `useSearchPanel.getState().show()`. */
// A store, not a component: it lives here so the screen and its buttons share one file.
// eslint-disable-next-line react-refresh/only-export-components
export const useSearchPanel = create<SearchPanel>()((set) => ({
  open: false,
  seed: null,
  show: (text) => set({ open: true, seed: text ?? null }),
  hide: () => set({ open: false, seed: null }),
}));

/** Phones: the magnifier in the top bar. Wide screens hide it (search.css). */
export function SearchOpenButton() {
  return (
    <button
      type="button"
      className="icon-btn search-open"
      aria-label="Search"
      onClick={() => useSearchPanel.getState().show()}
    >
      <Search />
    </button>
  );
}

/** Phones: closes the search screen. Shown only while it is open (search.css). */
export function SearchBackButton() {
  return (
    <button
      type="button"
      className="icon-btn search-back"
      aria-label="Close search"
      onClick={() => useSearchPanel.getState().hide()}
    >
      <ArrowLeft />
    </button>
  );
}

/**
 * The suggestion rows, then "Deep search for “…”" as the last one; for a pasted link to a page of
 * this app, "Open this video" (channel, playlist, title) alone.
 */
type Row =
  | SuggestRow
  | { kind: 'deep'; key: 'deep'; text: string }
  | { kind: 'link'; key: 'link'; link: AppLink };

/** The names this app answers to in links: Q-Tube, and its own when it is a copy under another name. */
const OWN_APPS = [Q_TUBE, otherName];

const LINK_WORDS: Record<AppLink['page'], string> = {
  video: 'Open this video',
  channel: 'Open this channel',
  playlist: 'Open this playlist',
  title: 'Open this title',
};

const shown = (el: Element | null | undefined): el is HTMLElement =>
  el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0;

/** Bold where the typed words start words; a match far along a long line is brought into view. */
function marked(text: string, hits: Hits): ReactNode {
  let from = 0;
  const first = hits[0]?.[0] ?? 0;
  if (first > 28) {
    from = first - 12;
    while (from < first && /\S/.test(text[from - 1] ?? ' ')) from++;
  }
  const out: ReactNode[] = from ? ['…'] : [];
  let at = from;
  for (const [s, e] of hits) {
    if (e <= at) continue;
    const start = Math.max(s, at);
    if (start > at) out.push(text.slice(at, start));
    out.push(
      <b key={start} className="sbox-hit">
        {text.slice(start, e)}
      </b>
    );
    at = e;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function Lead({ row, phone }: { row: Row; phone: boolean }) {
  switch (row.kind) {
    case 'deep':
      return <TextSearch />;
    case 'link':
      return <Link2 />;
    case 'query':
      return <Search />;
    case 'recent':
      return <History />;
    case 'channel':
      return <Avatar name={row.name} size={phone ? 32 : 28} />;
    case 'video': {
      // Only a poster some card already loaded: a suggestion never fetches one.
      const src = queryClient.getQueryData<string | null>(
        qk.poster(row.name, row.metadataId)
      );
      return typeof src === 'string' && src ? (
        <img className="sbox-poster" src={src} alt="" />
      ) : (
        <PlaySquare />
      );
    }
    case 'category':
      return <CategoryIcon id={row.id} />;
  }
}

function rowLabel(row: Row): { l1: ReactNode; l2?: string } {
  switch (row.kind) {
    case 'link': {
      const { page, name, id } = row.link;
      // A video's title only once some card read it: the row never asks the node.
      const title =
        page === 'video'
          ? queryClient.getQueryData<{ title?: string }>(qk.card(name, id))?.title
          : undefined;
      return { l1: LINK_WORDS[page], l2: title ? `${title} · ${name}` : name };
    }
    case 'deep':
      return {
        l1: `Deep search for “${row.text}”`,
        l2: 'Descriptions, comments, cast and more',
      };
    case 'query':
      return { l1: row.text };
    case 'recent':
      return { l1: marked(row.text, row.hits) };
    case 'channel':
      return { l1: marked(row.name, row.hits), l2: 'Channel' };
    case 'video':
      return {
        l1: marked(row.title, row.hits),
        l2: row.watched ? `${row.name} · watched` : row.name,
      };
    case 'category':
      return { l1: row.label, l2: 'Category' };
  }
}

/**
 * The search field with its suggestions. Wide screens: a field in the top bar with a dropdown.
 * Phones: hidden until the search screen opens (or the results page shows its query as a pill);
 * the screen then takes the bar and the page below it.
 */
export function SearchBox() {
  const { path, query, nav } = useRoute();
  const routeQ = path === '/search' ? (query.get('q') ?? '') : '';
  const routeKey = `${nav}\n${routeQ}`;
  const emptySearch = path === '/search' && !routeQ;
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  const panelOpen = useSearchPanel((s) => s.open);
  const seed = useSearchPanel((s) => s.seed);
  const [text, setText] = useState(routeQ);
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // A new page, or new words in the address: the field shows the page's words, nothing is lit.
  const [seenRoute, setSeenRoute] = useState(routeKey);
  if (seenRoute !== routeKey) {
    setSeenRoute(routeKey);
    setText(routeQ);
    setActiveKey(null);
    setOpen(false);
  }
  // The phone screen opened (with the words it was given) or closed (the pill shows the real query).
  const [seenPanel, setSeenPanel] = useState(panelOpen);
  if (seenPanel !== panelOpen) {
    setSeenPanel(panelOpen);
    setActiveKey(null);
    if (!panelOpen) setText(routeQ);
    else if (seed !== null) setText(seed);
  }

  const showing = phone ? panelOpen : open;
  // A link to a page of this app opens it: no search for its words.
  const link = appPathOf(text, OWN_APPS);
  const suggested = useSuggestions(text, showing && !link);
  const busy = suggested.busy && !link;
  const typed = parseQuery(text).text;
  const rows: Row[] = link
    ? [{ kind: 'link', key: 'link', link }]
    : typed
      ? [...suggested.rows, { kind: 'deep', key: 'deep', text: typed }]
      : suggested.rows;
  const listShown = showing && rows.length > 0;
  const active = rows.find((r) => r.key === activeKey) ?? null;
  const activeIndex = active ? rows.indexOf(active) : -1;
  const empty = !text;
  const screen = phone && panelOpen;

  // A page change closes everything; an empty search page opens the search (screen or field).
  useEffect(() => {
    useSearchPanel.getState().hide();
    cancelSuggest();
    if (!emptySearch) return;
    if (isPhone()) useSearchPanel.getState().show();
    else input.current?.focus();
  }, [routeKey, emptySearch]);

  // <html data-search>: "open" while the phone screen is up, "query" for the results pill.
  useEffect(() => {
    const root = document.documentElement;
    const mode = screen ? 'open' : phone && routeQ ? 'query' : null;
    if (mode) root.dataset.search = mode;
    else delete root.dataset.search;
    return () => {
      delete root.dataset.search;
    };
  }, [screen, phone, routeQ]);

  useLayer(screen, () => useSearchPanel.getState().hide());

  // While the screen is up nothing behind it can be tapped, tabbed to or read out.
  useEffect(() => {
    if (!screen) return;
    const behind = [
      ...document.querySelectorAll<HTMLElement>(
        '.shell > .main > .page-stack, .shell > .main > .bottom-nav, .mini-player'
      ),
    ].filter((el) => !el.inert);
    behind.forEach((el) => (el.inert = true));
    return () => behind.forEach((el) => (el.inert = false));
  }, [screen]);

  // Wide screens have no search screen: a request to open one focuses the field instead.
  useEffect(() => {
    if (phone || !panelOpen) return;
    useSearchPanel.getState().hide();
    input.current?.focus();
  }, [phone, panelOpen]);

  // Opening the screen focuses the field (caret at the end); closing it gives focus back to the bar.
  const wasScreen = useRef(false);
  const leaving = useRef(false);
  useEffect(() => {
    const el = input.current;
    if (screen) {
      wasScreen.current = true;
      leaving.current = false;
      if (!el) return;
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      return;
    }
    if (!wasScreen.current) return;
    wasScreen.current = false;
    // Closed to open a page: that page starts afresh, as after any other link. Closed by
    // widening the window: the field stays focused (it is in the bar now).
    if (leaving.current || !isPhone()) return;
    const at = document.activeElement;
    if (at && at !== document.body && at !== el && !at.closest('.topbar'))
      return;
    // The magnifier; on the results pill the bar's Back (focus on the field would bring the keyboard back).
    const target = [
      document.querySelector('.topbar .search-open'),
      document.querySelector('.topbar .topbar-back'),
    ].find(shown);
    if (target) target.focus({ preventScroll: true });
    else el?.blur();
  }, [screen]);

  // "/" (outside text fields) and Ctrl/Cmd+K go to the search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Autofill sends keydown events without a key.
      if (typeof e.key !== 'string') return;
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey;
      const cmdK =
        e.key.toLowerCase() === 'k' &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey;
      if (!slash && !cmdK) return;
      // Neither key reaches the field behind an open dialog.
      if (document.querySelector('[aria-modal="true"], .modal-backdrop'))
        return;
      if (slash) {
        const at = document.activeElement;
        if (
          e.defaultPrevented ||
          isTextField(at) ||
          (at instanceof HTMLElement && at.isContentEditable)
        )
          return;
      }
      e.preventDefault();
      const go = () => {
        if (isPhone()) {
          useSearchPanel.getState().show();
          return;
        }
        const el = input.current;
        if (!el) return;
        el.focus();
        el.select();
        setOpen(true);
      };
      // Full screen shows only the video: the search field is out of it.
      if (document.fullscreenElement) void document.exitFullscreen().then(go, go);
      else go();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keep the lit row in view in a long list.
  useEffect(() => {
    if (activeIndex >= 0)
      document
        .getElementById(`sbox-opt-${activeIndex}`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  /** Before opening a page: everything closes. */
  const close = () => {
    leaving.current = true;
    cancelSuggest();
    setOpen(false);
    setActiveKey(null);
    useSearchPanel.getState().hide();
    input.current?.blur();
  };

  /** Deep: the deep results. The results page keeps what is chosen on it, Deep too. */
  const submit = (raw: string, deep = false) => {
    const words = parseQuery(raw).text;
    if (!words) return;
    rememberSearch(words);
    close();
    navigate(searchAddress(words, path === '/search' ? query : null, deep));
  };

  const act = (row: Row) => {
    switch (row.kind) {
      case 'link':
        // Not kept in recent searches: it is a page, not words.
        close();
        return navigate(row.link.path);
      case 'deep':
        return submit(row.text, true);
      case 'query':
      case 'recent':
        return submit(row.text);
      case 'channel':
        close();
        return navigate(channelPath(row.name));
      case 'video':
        close();
        return navigate(watchPath(row.name, row.metadataId));
      case 'category':
        close();
        return navigate(`/?cat=${row.id}`);
    }
  };

  const clear = () => {
    setText('');
    setActiveKey(null);
    if (phone && !panelOpen) {
      useSearchPanel.getState().show('');
      return;
    }
    input.current?.focus();
    setOpen(true);
  };

  const clearHistory = () => {
    const saved = recentSearches(RECENT_KEEP);
    // The button goes with the list: focus returns to the field.
    if (panel.current?.contains(document.activeElement)) input.current?.focus();
    forgetSearch('all');
    toast.info('Search history cleared', undefined, {
      label: 'Undo',
      onClick: () => setRecentSearches(saved),
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!listShown) {
          if (phone) useSearchPanel.getState().show();
          else setOpen(true);
          return;
        }
        setActiveKey(
          activeIndex < rows.length - 1 ? rows[activeIndex + 1].key : null
        );
        return;
      case 'ArrowUp':
        if (!listShown) return;
        e.preventDefault();
        setActiveKey(
          activeIndex === -1
            ? rows[rows.length - 1].key
            : activeIndex === 0
              ? null
              : rows[activeIndex - 1].key
        );
        return;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        if (phone) {
          useSearchPanel.getState().hide();
          return;
        }
        if (listShown) {
          setOpen(false);
          setActiveKey(null);
        } else input.current?.blur();
        return;
      case 'Enter':
        // Shift+Enter: deep search for the typed words (or the lit recent search).
        if (!e.shiftKey) return;
        e.preventDefault();
        submit(
          active && (active.kind === 'recent' || active.kind === 'query')
            ? active.text
            : text,
          true
        );
        return;
      case 'Delete':
        if (e.shiftKey && listShown && active?.kind === 'recent') {
          e.preventDefault();
          forgetSearch(active.text);
        }
        return;
    }
  };

  const prevent = (e: React.MouseEvent) => e.preventDefault();

  return (
    <form
      className="sbox"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (listShown && active) act(active);
        else if (link) act({ kind: 'link', key: 'link', link });
        else submit(text);
      }}
    >
      <div className="sbox-field">
        <Search className="sbox-ico" aria-hidden />
        <input
          ref={input}
          id="sbox-input"
          className="sbox-input"
          type="search"
          role="combobox"
          aria-label="Search Q-Tube"
          aria-expanded={listShown}
          aria-controls="sbox-list"
          aria-autocomplete="list"
          aria-activedescendant={active ? `sbox-opt-${activeIndex}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Search Q-Tube"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActiveKey(null);
            setOpen(true);
          }}
          onFocus={() => {
            setOpen(true);
            setActiveKey(null);
            if (phone && !panelOpen) useSearchPanel.getState().show();
          }}
          onClick={() => {
            // The pill can keep focus after the screen closed: a tap opens it again.
            if (phone && !panelOpen) useSearchPanel.getState().show();
          }}
          onBlur={(e) => {
            // Tab to "Clear search history" keeps the list.
            if (phone || panel.current?.contains(e.relatedTarget as Node))
              return;
            setOpen(false);
            setActiveKey(null);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd className="sbox-kbd" aria-hidden>
          /
        </kbd>
        {busy && (
          <span className="sbox-busy" aria-hidden>
            <Spinner />
          </span>
        )}
        {text && (
          <button
            type="button"
            className="sbox-clear"
            aria-label="Clear search"
            onMouseDown={prevent}
            onClick={clear}
          >
            <X />
          </button>
        )}
      </div>
      {(screen || listShown) && (
        <div
          ref={panel}
          className="sbox-panel"
          data-phone={phone || undefined}
          onMouseDown={prevent}
          onMouseMove={() => activeKey !== null && setActiveKey(null)}
          onTouchMove={() => {
            // Scrolling the search screen drops the keyboard; the screen stays. The wide
            // dropdown lives only while the field has focus, so it scrolls with the keyboard up.
            if (screen && document.activeElement === input.current)
              input.current?.blur();
          }}
          onBlur={(e) => {
            // Focus left the panel, and not for the field: the dropdown closes.
            const to = e.relatedTarget as Node | null;
            if (phone || e.currentTarget.contains(to) || to === input.current)
              return;
            setOpen(false);
            setActiveKey(null);
          }}
          onClick={(e) => {
            if (phone && !(e.target as Element).closest('.sbox-row, button, a'))
              input.current?.blur();
          }}
        >
          <div
            id="sbox-list"
            className="sbox-list"
            role="listbox"
            aria-label="Search suggestions"
          >
            {rows.map((row, i) => {
              const { l1, l2 } = rowLabel(row);
              const on = row.key === activeKey;
              return (
                <div
                  key={row.key}
                  className="sbox-row"
                  role="presentation"
                  data-kind={row.kind}
                  data-active={on || undefined}
                >
                  <div
                    id={`sbox-opt-${i}`}
                    role="option"
                    aria-selected={on}
                    className="sbox-opt"
                    data-video={row.kind === 'video' ? videoAttr(row.name, row.metadataId) : undefined}
                    onClick={() => act(row)}
                  >
                    <span className="sbox-lead">
                      <Lead row={row} phone={phone} />
                    </span>
                    <span className="sbox-body">
                      <span className="sbox-l1">{l1}</span>
                      {l2 && <span className="sbox-l2">{l2}</span>}
                    </span>
                  </div>
                  {row.kind === 'recent' && (
                    <button
                      type="button"
                      tabIndex={-1}
                      className="sbox-act"
                      aria-label={`Remove “${row.text}” from recent searches`}
                      onClick={() => forgetSearch(row.text)}
                    >
                      <X />
                    </button>
                  )}
                  {row.kind === 'video' && (
                    <button
                      type="button"
                      tabIndex={-1}
                      className="sbox-act"
                      aria-label={`Fill in “${row.fill.trim()}”`}
                      onClick={() => {
                        setText(row.fill);
                        setActiveKey(null);
                        input.current?.focus();
                      }}
                    >
                      <ArrowUpLeft />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {empty && rows.length > 0 && (
            <div className="sbox-foot">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={clearHistory}
              >
                Clear search history
              </button>
            </div>
          )}
          {empty && rows.length === 0 && screen && (
            <div className="sbox-empty">
              <p>Search videos, channels and playlists</p>
              <p className="faint">
                Deep search also looks in descriptions, comments and cast:
                pick it at the end of the suggestions.
              </p>
              <div className="sbox-cats">
                {TOP_CATEGORIES.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    onClick={() => {
                      close();
                      navigate(`/?cat=${id}`);
                    }}
                  >
                    <CategoryIcon id={id} /> {genreName(id)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
