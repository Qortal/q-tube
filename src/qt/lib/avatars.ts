// Channel pictures (QDN THUMBNAIL "qortal_avatar"). They are asked for with ?async=true: for a
// picture the node does not have ready, it answers 404 at once and fetches or builds it in the
// background. A name without a picture gets the same 404. So when a picture fails to load, the
// node is asked which of the two it is: a name without one is remembered for a day, and any other
// picture is asked for again until it comes. All of this only for avatars on screen.
import { useSyncExternalStore } from 'react';
import { enc, request } from './core';
import { nodeFetch } from './nodeFetch.ts';
import { isMine, onSessionChange } from './service';

const avatarUrl = (name: string) => `/arbitrary/THUMBNAIL/${enc(name)}/qortal_avatar?async=true`;
const keyOf = (name: string) => name.toLowerCase();

// ---------------------------------------------------------------- names without a picture

const NONE_KEY = 'qt.noAvatar';
const NONE_FOR = 24 * 3600_000;
const NONE_MAX = 500;

/** The names kept on this device, each with the time it is asked about again. */
function readNone(): [string, number][] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(NONE_KEY) || '{}');
    const now = Date.now();
    // A time further away than we ever set comes from a clock that was wrong.
    return Object.entries(v && typeof v === 'object' ? v : {}).filter(([, t]) => typeof t === 'number' && t > now && t <= now + NONE_FOR);
  } catch {
    return [];
  }
}
/** Kept from before this start. Not used for your own names, so a picture you just published shows. */
const kept = new Map<string, number>(readNone());
/** Learned since this start. */
const none = new Map<string, number>();
const isNone = (key: string) => (none.get(key) ?? 0) > Date.now() || ((kept.get(key) ?? 0) > Date.now() && !isMine(key));

let saving = 0;
function rememberNone(key: string): void {
  none.set(key, Date.now() + NONE_FOR);
  saving ||= window.setTimeout(() => {
    saving = 0;
    // Read again first: Q-Tube can be open in another tab too.
    const now = Date.now();
    const all = [...new Map([...readNone(), ...none])].filter(([k, t]) => t > now && !isMine(k));
    all.sort((a, b) => b[1] - a[1]);
    try {
      localStorage.setItem(NONE_KEY, JSON.stringify(Object.fromEntries(all.slice(0, NONE_MAX))));
    } catch {
      /* storage is full or blocked: remembered for this session only */
    }
  }, 500);
}

// ---------------------------------------------------------------- pictures that did not load at once

/** The pauses between the tries, for about 5 minutes in all; the quick tries below come on top. */
const PAUSES = [3000, 3000, 5000, 8000, 15_000, 30_000, 60_000, 60_000, 60_000];
/**
 * The node does not put a picture together when its data arrives: the next request starts that, and
 * is still answered 404. So a try that gets a 404 is followed by two more soon (a second is mostly
 * enough, a busy node takes up to about 5).
 */
const SOON = [1000, 3000];
/** The node has the data and only puts the file together: that takes a moment. */
const BUILD_PAUSE = 700;
const AT_ONCE = 3;
/** Of those, questions about the status: a busy node takes seconds to answer one, a 404 is quick. */
const QUESTIONS = 2;
/** How long the node may take to answer, */
const TIMEOUT = 20_000;
/** and then to send the picture: a big one takes its time on a weak connection. */
const FILE_TIMEOUT = 120_000;
/** The pause before a question it did not answer is put again. */
const ASK_AGAIN = 30_000;

interface Late {
  name: string;
  /** The picture, once it came (a blob: address). */
  url: string | null;
  /** The node says the picture exists. */
  exists: boolean;
  /** The file is not a picture, or the node blocks the name: more tries do not help. */
  useless: boolean;
  /** Pauses used up in this round. */
  fails: number;
  /** Quick tries made since the last pause. */
  soon: number;
  /** When it is its turn again; Infinity = not before another page is opened. */
  at: number;
  /** When the node is asked about it; Infinity = it is being asked, or has answered. */
  askAt: number;
  /** When it was last tried. */
  last: number;
  busy: boolean;
}
const late = new Map<string, Late>();
/** The avatars showing initials because of it, and those of them on screen. */
const keys = new WeakMap<Element, string>();
const onScreen = new Set<Element>();

const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

let seen: IntersectionObserver | null = null;
let timer = 0;
let active = 0;
let questions = 0;
let page = '';

/** The first picture that fails turns all this on. */
function start(): IntersectionObserver {
  if (seen) return seen;
  page = location.pathname;
  document.addEventListener('visibilitychange', pump);
  window.addEventListener('online', () => again(0));
  return (seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting && keys.has(e.target)) onScreen.add(e.target);
        else onScreen.delete(e.target);
      }
      pump();
    },
    { rootMargin: '150px' },
  ));
}

/** Give the pictures that were given up on (longer than `ms` ago) another round. */
function again(ms: number): void {
  const now = Date.now();
  for (const a of late.values()) {
    if (a.url || a.busy || (ms && a.at !== Infinity) || now - a.last < ms * (a.useless ? 10 : 1)) continue;
    // One more try and question for a useless one: the file or the block may have changed.
    if (a.useless) a.useless = a.exists = false;
    if (!a.exists) a.askAt = now;
    a.fails = a.soon = a.at = 0;
  }
  pump();
}

/** Start what is due, on screen and not more than a few at once; wake up for the next one. */
function pump(): void {
  clearTimeout(timer);
  if (document.hidden) return;
  const now = Date.now();
  let next = Infinity;
  for (const key of new Set(Array.from(onScreen, (el) => keys.get(el) ?? ''))) {
    const a = late.get(key);
    if (!a || a.url || a.at === Infinity) continue;
    // Both at their own pace: a question that takes long (or is never answered) holds up no picture.
    if (a.askAt > now) next = Math.min(next, a.askAt);
    else if (active < AT_ONCE && questions < QUESTIONS) void question(key, a);
    if (a.busy) continue;
    if (a.at > now) next = Math.min(next, a.at);
    else if (active < AT_ONCE) void picture(key, a);
  }
  if (next < Infinity) timer = window.setTimeout(pump, next - now);
}

async function question(key: string, a: Late): Promise<void> {
  active++;
  questions++;
  a.askAt = Infinity;
  const status = await ask(a.name);
  active--;
  questions--;
  if (!status) a.askAt = Date.now() + ASK_AGAIN;
  else if (status !== 'NOT_PUBLISHED') {
    a.exists = true;
    if (status === 'BLOCKED' || status === 'UNSUPPORTED') {
      a.useless = true;
      a.at = Infinity;
    } else if (!a.useless && /^(READY|BUILDING|DOWNLOADED)$/.test(status)) a.at = Math.min(a.at, a.last + BUILD_PAUSE);
  } else if (!a.url) {
    late.delete(key);
    rememberNone(key);
  }
  pump();
}

async function picture(key: string, a: Late): Promise<void> {
  active++;
  a.busy = true;
  // Another address each time, so no cache on the way can answer with the old 404.
  const got = await load(`${avatarUrl(a.name)}&try=${Date.now().toString(36)}`);
  active--;
  a.busy = false;
  if (typeof got === 'string') {
    a.url = got;
    // It is there, whatever the node said about it in the meantime.
    none.delete(key);
    late.set(key, a);
    changed();
  } else {
    a.useless ||= got === NO_PICTURE;
    failed(a, got === NOT_READY);
  }
  pump();
}

/** A try failed. `soon`: the node may be about to have it. */
function failed(a: Late, soon: boolean): void {
  a.last = Date.now();
  if (soon && a.exists && a.soon < SOON.length) a.at = a.last + SOON[a.soon++];
  else {
    a.soon = 0;
    a.at = a.useless || a.fails >= PAUSES.length ? Infinity : a.last + PAUSES[a.fails++];
  }
}

/** The node's status of a name's picture; null when it did not say (no answer, a server error). */
async function ask(name: string): Promise<string | null> {
  try {
    const res = await request(`/arbitrary/resource/status/THUMBNAIL/${enc(name)}/qortal_avatar`, TIMEOUT);
    // A node that does not take the question may still have the picture: keep trying to load it.
    if (!res.ok) return res.status >= 500 || res.status === 429 ? null : 'UNKNOWN';
    const status = ((await res.json()) as { status?: unknown } | null)?.status;
    return typeof status === 'string' ? status : null;
  } catch {
    return null;
  }
}

const NOT_READY = 1;
const NO_PICTURE = 2;
const NO_ANSWER = 3;

/** The picture as a blob: address, or why there is none. With fetch, because an <img> does not say why it failed. */
async function load(url: string): Promise<string | number> {
  const ctrl = new AbortController();
  let t = window.setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await nodeFetch(url, { signal: ctrl.signal, priority: 'low' });
    if (!res.ok) return res.status === 404 ? NOT_READY : NO_ANSWER;
    clearTimeout(t);
    t = window.setTimeout(() => ctrl.abort(), FILE_TIMEOUT);
    const src = URL.createObjectURL(await res.blob());
    if (await isPicture(src)) return src;
    URL.revokeObjectURL(src);
    return NO_PICTURE;
  } catch {
    return NO_ANSWER;
  } finally {
    clearTimeout(t);
  }
}

const isPicture = (src: string) =>
  new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });

// ---------------------------------------------------------------- for the Avatar component

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  // Once you are signed in, your own names are looked up again (isNone).
  const off = onSessionChange(cb);
  if (seen && page !== location.pathname) {
    page = location.pathname;
    again(60_000);
  }
  return () => {
    subs.delete(cb);
    off();
  };
}

function addressOf(name: string): string | null {
  const key = keyOf(name);
  if (isNone(key)) return null;
  const a = late.get(key);
  return a ? a.url : avatarUrl(name);
}

/** The address of a name's picture; null while there is none to show (initials). Changes only then. */
export const useAvatarAddress = (name: string): string | null => useSyncExternalStore(subscribe, () => addressOf(name));

/** A picture did not load from `url`, the address useAvatarAddress gave. */
export function avatarFailed(name: string, url: string): void {
  const key = keyOf(name);
  if (addressOf(name) !== url) return;
  const now = Date.now();
  const a = late.get(key);
  if (a) {
    // It worked before: the browser may have dropped it since.
    URL.revokeObjectURL(url);
    a.url = null;
    failed(a, false);
  } else late.set(key, { name, url: null, exists: false, useless: false, fails: 1, soon: 0, at: now + PAUSES[0], askAt: now, last: now, busy: false });
  changed();
}

/** `el` shows initials for `name`: while it is on screen, find out why and bring the picture. */
export function watchAvatar(name: string, el: Element): () => void {
  if (!late.has(keyOf(name))) return () => undefined;
  const io = start();
  keys.set(el, keyOf(name));
  io.observe(el);
  return () => {
    io.unobserve(el);
    keys.delete(el);
    onScreen.delete(el);
  };
}
