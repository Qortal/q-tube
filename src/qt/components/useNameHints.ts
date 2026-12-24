// While an "@" is written in a text box: the names to pick from, with the Q-Apps and websites they
// publish, and what the keys do with them (NameHints.tsx shows them).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  appAddress,
  appsIn,
  rankApps,
  withApps,
  type AppRef,
  type HintRow,
} from '../lib/appLinks.ts';
import { getJson } from '../lib/core';
import { useHiddenKeys } from '../lib/hidden';
import { dropHidden } from '../lib/hiddenNames.ts';
import {
  afterPicked,
  nameAtCaret,
  nameToken,
  rankNames,
  withAt,
  withName,
} from '../lib/nameHints.ts';
import { useFeedNames } from '../lib/queries';
import { toast } from '../lib/store';
import { useDebounced } from './ui';

const enc = encodeURIComponent;

/** Registered names that start with `q`, and those with it inside. */
async function namesLike(q: string): Promise<string[]> {
  const ask = (prefix: boolean, limit: number) =>
    getJson<{ name?: string }[]>(
      `/names/search?query=${enc(q)}&prefix=${prefix}&limit=${limit}`,
      8000
    );
  const [first, inside] = await Promise.allSettled([
    ask(true, 40),
    ask(false, 80),
  ]);
  if (first.status === 'rejected' && inside.status === 'rejected')
    throw first.reason;
  return [first, inside].flatMap((r) =>
    r.status === 'fulfilled' ? r.value.flatMap((n) => n.name ?? []) : []
  );
}

/** Q-Apps and Qortal websites with `q` in their name. */
async function appsLike(q: string): Promise<AppRef[]> {
  const ask = async (service: 'APP' | 'WEBSITE') =>
    appsIn(
      await getJson<unknown>(
        `/arbitrary/resources/search?service=${service}&name=${enc(q)}&includemetadata=true&mode=ALL&limit=${service === 'APP' ? 40 : '12&default=true'}`,
        8000
      ),
      service
    );
  const found = await Promise.allSettled([ask('APP'), ask('WEBSITE')]);
  if (found.every((r) => r.status === 'rejected'))
    throw new Error('The apps could not be looked up.');
  return rankApps(
    found.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    q
  );
}

/** A name shorter than this is looked up without its apps: too many have it. */
const APPS_FROM = 2;
const NO_APPS: AppRef[] = [];

export interface NameHintsState {
  open: boolean;
  /** What is looked up. */
  query: string;
  rows: HintRow[];
  /** The one Enter picks. */
  index: number;
  /** What it is picked as: 0 the person, then its apps and websites. */
  choice: number;
  /** The node is still asked. */
  searching: boolean;
  /** The node gave no answer: whether there are such names is not known. */
  failed: boolean;
  isFollowed: (name: string) => boolean;
  /** Q-Apps and websites can be picked too. */
  withApps: boolean;
  /** After a change of the text or the caret: opens, follows or closes the list. */
  follow: () => void;
  /** Before the box's own keys: true when the list took it. */
  onKey: (e: KeyboardEvent) => boolean;
  point: (index: number, choice?: number) => void;
  pick: (name: string, app?: AppRef) => void;
  /** Writes the "@" itself, and opens the list. */
  begin: () => void;
  close: () => void;
}

export function useNameHints(
  field: RefObject<HTMLTextAreaElement | null>,
  type: (text: string) => void,
  /** The most characters the box takes. */
  max: number,
  /** Also the Q-Apps and websites. */
  withTheirApps = true,
  /** How long a text counts as (as the box itself counts it). */
  size: (text: string) => number = (text) => text.length
): NameHintsState {
  const { names: followed } = useFeedNames();
  const hidden = useHiddenKeys();
  const [query, setQuery] = useState<string | null>(null);
  const typed = (query ?? '').trim().toLowerCase();
  const asked = useDebounced(typed, 220);
  const found = useQuery({
    queryKey: ['names-like', asked],
    queryFn: () => namesLike(asked),
    enabled: query !== null && asked !== '',
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const wantsApps = withTheirApps && query !== null;
  const foundApps = useQuery({
    queryKey: ['apps-like', asked],
    queryFn: () => appsLike(asked),
    enabled: wantsApps && asked.length >= APPS_FROM,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const apps =
    wantsApps && typed.length >= APPS_FROM
      ? (foundApps.data ?? NO_APPS)
      : NO_APPS;
  const rows = useMemo(
    () =>
      query === null
        ? []
        : withApps(
            rankNames(
              dropHidden(
                query.trim() ? [...followed, ...(found.data ?? [])] : followed,
                hidden,
                (n) => n
              ),
              query,
              followed
            ),
            dropHidden(rankApps(apps, query), hidden, (a) => a.name)
          ),
    [query, followed, found.data, apps, hidden]
  );
  const searching =
    typed !== '' &&
    (asked !== typed || found.isFetching || foundApps.isFetching);
  // Other names start again at the first one.
  const [on, setOn] = useState({ name: '', query, choice: 0 });
  const at =
    on.query === query ? rows.findIndex((r) => r.name === on.name) : -1;
  const index = Math.max(at, 0);
  const choice =
    at < 0 ? 0 : Math.min(on.choice, rows[index]?.apps.length ?? 0);
  const point = (i: number, what = 0) =>
    setOn({ name: rows[i]?.name ?? '', query, choice: what });
  // Words after a name nobody has are just words.
  const open =
    query !== null && (rows.length > 0 || !/\s/.test(query.trimStart()));

  /** Where Escape closed it: it stays closed there until the text or the caret moves. */
  const left = useRef<{ text: string; caret: number } | null>(null);
  const picked = useRef(new Set<string>());
  const caretTo = useRef<number | null>(null);
  const begun = useRef(false);

  const close = () => setQuery(null);
  const follow = () => {
    const el = field.current;
    if (!el) return;
    const caret = el.selectionStart;
    if (left.current?.text === el.value && left.current.caret === caret) return;
    left.current = null;
    const now =
      el.selectionEnd === caret && !afterPicked(el.value, caret, picked.current)
        ? nameAtCaret(el.value, caret)
        : null;
    setQuery(now ? now.query : null);
  };
  const pick = (name: string, app?: AppRef) => {
    const el = field.current;
    const now = el && nameAtCaret(el.value, el.selectionStart);
    close();
    if (!now) return;
    const next = withName(el.value, now, name, app && appAddress(app));
    if (size(next.text) > max) {
      toast.info('No room for it', 'Shorten the text first.');
      return;
    }
    if (!app) picked.current.add(nameToken(name));
    caretTo.current = next.caret;
    type(next.text);
  };
  const begin = () => {
    const el = field.current;
    if (!el) return;
    left.current = null;
    // A name already being written: its list again.
    if (
      document.activeElement === el &&
      nameAtCaret(el.value, el.selectionStart) &&
      !afterPicked(el.value, el.selectionStart, picked.current)
    ) {
      follow();
      return;
    }
    // A box nobody was in yet: at the end of its text, not in front of it.
    const untouched =
      document.activeElement !== el &&
      el.selectionStart === 0 &&
      el.selectionEnd === 0;
    const next = untouched
      ? withAt(el.value, el.value.length, el.value.length)
      : withAt(el.value, el.selectionStart, el.selectionEnd);
    if (size(next.text) > max) return;
    begun.current = true;
    caretTo.current = next.caret;
    type(next.text);
  };
  // After a pick the caret stands after the name, not at the end.
  useLayoutEffect(() => {
    const el = field.current;
    const caret = caretTo.current;
    if (caret === null || !el) return;
    caretTo.current = null;
    el.focus({ preventScroll: true });
    el.setSelectionRange(caret, caret);
    if (begun.current) {
      begun.current = false;
      follow();
    }
  });

  const onKey = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === 'Escape') {
      const el = field.current;
      if (el) left.current = { text: el.value, caret: el.selectionStart };
      close();
    } else if (!rows.length || e.shiftKey) return false;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const to = index + (e.key === 'ArrowDown' ? 1 : -1);
      point(Math.max(0, Math.min(to, rows.length - 1)));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const to = choice + (e.key === 'ArrowRight' ? 1 : -1);
      if (to < 0 || to > rows[index].apps.length) return false;
      point(index, to);
    } else if (e.key === 'Enter' || e.key === 'Tab')
      pick(rows[index].name, rows[index].apps[choice - 1]);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };

  return {
    open,
    query: (query ?? '').trim(),
    rows,
    index,
    choice,
    searching,
    failed: typed !== '' && !searching && found.isError,
    withApps: withTheirApps,
    isFollowed: (name) =>
      followed.some((n) => n.toLowerCase() === name.toLowerCase()),
    follow,
    onKey,
    point,
    pick,
    begin,
    close,
  };
}
