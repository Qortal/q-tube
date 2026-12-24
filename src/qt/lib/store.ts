import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  title: string;
  message?: string;
  action?: { label: string; onClick: () => void };
  /** How long it shows (default 4.2 s, 7 s for an error). */
  ms?: number;
  /** One line of message: a short note that the rest is elsewhere. */
  brief?: boolean;
}

export interface ConfirmRequest {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  checkbox?: string;
  resolve: (r: { ok: boolean; checked: boolean }) => void;
}

export const LS = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  },
};

/** What the Publish menu opens: a video, a movie, a TV series, or a trailer for a title. */
export type PublishType = 'video' | 'movie' | 'series' | 'trailer';

/**
 * The playlist editor: a new playlist (published as `name` when given, else the active name;
 * `addVideo` is listed first) or the playlist `identifier` of `name` to edit.
 */
export interface PlaylistStudio {
  kind: 'playlist';
  mode: 'new' | 'edit';
  name?: string;
  identifier?: string;
  addVideo?: { name: string; metadataId: string };
}

interface UiState {
  railCollapsed: boolean;
  drawer: boolean;
  toasts: Toast[];
  confirm: ConfirmRequest | null;
  /** The publish / edit window (loaded on demand). For a publish: `type` (a video when absent), the `name` to publish as, and the title a trailer belongs to. */
  studio:
    | { kind: 'upload'; type?: PublishType; name?: string; titleRef?: { service: string; name: string; identifier: string } }
    | { kind: 'edit'; video: Record<string, unknown> }
    | PlaylistStudio
    | null;
  setRailCollapsed(v: boolean): void;
  setDrawer(v: boolean): void;
  push(t: Omit<Toast, 'id'>): void;
  dismiss(id: number): void;
  setConfirm(c: ConfirmRequest | null): void;
  openStudio(s: UiState['studio']): void;
}

let nextId = 1;
export const useUi = create<UiState>((set, get) => ({
  railCollapsed: LS.get('qt.rail') === 'collapsed',
  drawer: false,
  toasts: [],
  confirm: null,
  studio: null,
  setRailCollapsed(v) {
    LS.set('qt.rail', v ? 'collapsed' : 'open');
    set({ railCollapsed: v });
  },
  setDrawer(v) {
    set({ drawer: v });
  },
  push(t) {
    const id = nextId++;
    set({ toasts: [...get().toasts.slice(-3), { ...t, id }] });
    setTimeout(() => get().dismiss(id), t.ms ?? (t.kind === 'error' ? 7000 : 4200));
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
  setConfirm(c) {
    set({ confirm: c });
  },
  openStudio(s) {
    set({ studio: s });
  },
}));

// ---------------------------------------------------------------- layers
// Menus, dialogs, the phone drawer and the phone search sit over the page. Escape closes only
// the one opened last (a menu inside a dialog first, then the dialog).

interface Layer {
  close: () => void;
  back: () => void;
  /** A card that shows beside what the pointer rests on (or the focus is on), and goes when they move on. */
  passing: boolean;
}
const layers: Layer[] = [];

function onLayerKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || !layers.length) return;
  e.preventDefault();
  layers[layers.length - 1].close();
}

/** A field that brings up the on-screen keyboard (not a checkbox, button or file picker). */
export const isTextField = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(checkbox|radio|range|button|submit|reset|file|color|image|hidden)$/.test(el.type));

/** A menu or window is open over the page. */
export const layerOpen = (): boolean => layers.length > 0;

/**
 * A comment, reply or Super Like message is being written: typed text in a box, or the cursor in a
 * comment box. The next video would replace the page and its comments under the writer.
 */
export function writingOnPage(): boolean {
  const active = document.activeElement;
  if (isTextField(active) && active.closest('.comments, .superlikes')) return true;
  // Only comment boxes: a window's text (the playlist editor, a Super Like) holds the count while
  // the window is open (layerOpen) and lets it run on once closed.
  return [...document.querySelectorAll<HTMLTextAreaElement>('.comments textarea, .superlikes textarea')].some((t) => t.value.trim() !== '');
}

/**
 * The host's Back: closes the top layer (a window that holds typed work stays open). False when
 * there is none. `pastPassing` (a mouse's Back, pressed where the pointer rests): a passing card
 * closes on the way and does not count.
 */
export function closeTopLayer(pastPassing = false): boolean {
  for (let i = layers.length - 1; i >= 0; i--) {
    if (pastPassing && layers[i].passing) {
      layers[i].close();
      continue;
    }
    layers[i].back();
    return true;
  }
  return false;
}

/**
 * Puts a layer on the stack while `open`. Returns a check: is it the top one now? Escape runs
 * `close`, the phone's Back runs `back` (the same unless given). `passing`: see Layer.
 */
export function useLayer(open: boolean, close: () => void, back: () => void = close, passing = false): () => boolean {
  const closeRef = useRef(close);
  const backRef = useRef(back);
  const mine = useRef<Layer | null>(null);
  useEffect(() => {
    closeRef.current = close;
    backRef.current = back;
  });
  useEffect(() => {
    if (!open) return;
    const layer: Layer = { close: () => closeRef.current(), back: () => backRef.current(), passing };
    mine.current = layer;
    if (!layers.length) window.addEventListener('keydown', onLayerKey);
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      if (!layers.length) window.removeEventListener('keydown', onLayerKey);
      if (mine.current === layer) mine.current = null;
    };
  }, [open, passing]);
  return useCallback(() => mine.current !== null && layers[layers.length - 1] === mine.current, []);
}

export const toast = {
  success: (title: string, message?: string, action?: Toast['action']) => useUi.getState().push({ kind: 'success', title, message, action }),
  error: (title: string, message?: string) => useUi.getState().push({ kind: 'error', title, message }),
  /** An error toast, unless the user simply declined in Hub. */
  fail: (title: string, err: unknown) => {
    if (!isHubDecline(err)) useUi.getState().push({ kind: 'error', title, message: errorText(err) });
  },
  info: (title: string, message?: string, action?: Toast['action']) => useUi.getState().push({ kind: 'info', title, message, action }),
  /** A short note (2.5 s, its message on one line) that what goes on is followed elsewhere. */
  brief: (title: string, message?: string) => useUi.getState().push({ kind: 'info', title, message, ms: 2500, brief: true }),
};

export function confirmDialog(opts: Omit<ConfirmRequest, 'resolve'>): Promise<{ ok: boolean; checked: boolean }> {
  return new Promise((resolve) => {
    useUi.getState().setConfirm({
      ...opts,
      resolve: (r) => {
        useUi.getState().setConfirm(null);
        resolve(r);
      },
    });
  });
}

/**
 * qortalRequest rejects with different shapes: Core `{ error: number, message }`, Hub
 * `{ error: string, message }`, SAVE_FILE a bare string, a publish Cancel
 * `{ error: { cancelled: true } }`, a publish of several files
 * `{ error: { unsuccessfulPublishes: [{ reason }] }, message }`.
 */
export function errorText(err: unknown): string {
  return publishReason(err) ?? hostText(err);
}

/** Why the first of several files did not go through. */
function publishReason(err: unknown): string | undefined {
  const left = (err as { error?: { unsuccessfulPublishes?: unknown } | null } | null)?.error?.unsuccessfulPublishes;
  if (!Array.isArray(left)) return undefined;
  return left.map((f: { reason?: unknown } | null) => f?.reason).find((r): r is string => typeof r === 'string' && r !== '');
}

function hostText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  const e = err as { error?: unknown; message?: unknown } | null;
  if (typeof e?.error === 'string' && e.error) return e.error;
  if (typeof e?.message === 'string' && e.message) return e.message;
  const inner = (e?.error as { message?: unknown } | null | undefined)?.message;
  if (typeof inner === 'string' && inner) return inner;
  if (typeof e?.error === 'number') return String(e.error);
  return e && typeof e === 'object' ? 'It did not go through.' : String(err);
}

// Hub's user_declined_* strings in its twelve languages share these roots, plus "cancel".
const DECLINE = /declin|cancel|rechaz|refusé|ablehn|abgelehnt|отклон|拒否|拒绝|kieltäyt|keeldus|rifiut|recus|رفض/i;

/** The user said no in a Hub dialog: not an error, so stay quiet. */
export function isHubDecline(err: unknown): boolean {
  const e = err as { error?: { cancelled?: unknown } } | null;
  if (e && typeof e === 'object' && e.error && typeof e.error === 'object' && e.error.cancelled) return true;
  return DECLINE.test(hostText(err));
}

// ---------------------------------------------------------------- settings (this device)

export type ThemePref = 'auto' | 'dark' | 'light';
export type Accent = 'theme' | 'red' | 'violet' | 'blue' | 'teal' | 'amber';
/** The look: Q-Tube Lite (id 'lite': plain, list-first; default), Q-Tube Premium (Hub 3.0 style), Q-Tube Classic, Black, White. */
export type UiTheme = 'lite' | 'hub30' | 'hub20' | 'black' | 'white';
/** Video lists: rows (thumbnail beside the text) or a grid of cards; auto = rows on phones in the Lite look. */
export type ListMode = 'auto' | 'list' | 'grid';
/** What the Download button saves. */
export type DownloadKind = 'ask' | 'video' | 'audio';

export interface Settings {
  ui: UiTheme;
  theme: ThemePref;
  accent: Accent;
  autoplay: boolean;
  autoplayNext: boolean;
  theater: boolean;
  reduceMotion: boolean;
  /** Hide videos from these names everywhere (on top of the node's block list). */
  hidden: string[];
  /** Seconds for double-tap, j / l and the media keys. */
  seekStep: number;
  /** Start videos where you stopped last time. */
  resume: boolean;
  /** Keep a watch history on this device. */
  keepHistory: boolean;
  /** Use that history to order For you and Up next (worked out on this device only). */
  personalRecs: boolean;
  showComments: boolean;
  showUpNext: boolean;
  /** The Revs row at the top of Home. */
  homeRevs: boolean;
  /** Open descriptions in full. */
  expandDescription: boolean;
  listMode: ListMode;
  download: DownloadKind;
  /** Notifications for the account's names: each kind on or off. */
  notifyLikes: boolean;
  notifySuperLikes: boolean;
  notifyComments: boolean;
  notifyReplies: boolean;
  /** Comments in any app that name one of the account's names (`~@:`). */
  notifyMentions: boolean;
  /** Also let Qortal Hub or GO show comments, replies, mentions and Super Likes while Q-Tube is closed. */
  notifyHub: boolean;
  /** Settings format: 2 = the Lite look ('lite') became the default. */
  v: number;
}

const DEFAULTS: Settings = {
  ui: 'lite',
  theme: 'auto',
  accent: 'theme',
  autoplay: true,
  autoplayNext: true,
  theater: false,
  reduceMotion: false,
  hidden: [],
  seekStep: 10,
  resume: true,
  keepHistory: true,
  personalRecs: true,
  showComments: true,
  showUpNext: true,
  homeRevs: true,
  expandDescription: false,
  listMode: 'auto',
  download: 'ask',
  notifyLikes: true,
  notifySuperLikes: true,
  notifyComments: true,
  notifyReplies: true,
  notifyMentions: true,
  notifyHub: false,
  v: 2,
};

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(LS.get('qt.settings') || '{}') as Partial<Settings>;
    // Before version 2 the Hub look was the default, not a choice: move to the new default.
    if ((saved.v ?? 1) < 2 && (!saved.ui || saved.ui === 'hub30')) saved.ui = 'lite';
    return { ...DEFAULTS, ...saved, v: 2 };
  } catch {
    return DEFAULTS;
  }
}

export const useSettings = create<Settings & { update(p: Partial<Settings>): void }>((set, get) => ({
  ...loadSettings(),
  update(p) {
    set(p);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { update: _u, ...rest } = { ...get(), ...p };
    LS.set('qt.settings', JSON.stringify(rest));
  },
}));

/** Theme the hosting app reports (Hub / GO), used when the setting is "auto". */
export const useHostTheme = create<{ theme: 'dark' | 'light' }>(() => ({
  // The boot script in index.html worked this out (URL, then remembered, then Core's).
  theme: document.documentElement.dataset.hostTheme === 'light' ? 'light' : 'dark',
}));

/** Remember Hub's light/dark: a reload after in-app navigation has no ?theme. */
export function setHostTheme(theme: 'dark' | 'light') {
  LS.set('qt.hubMode', theme);
  document.documentElement.dataset.hostTheme = theme;
  useHostTheme.setState({ theme });
}

/** The light/dark mode actually shown for a look and preference. */
export function shownMode(ui: UiTheme, pref: ThemePref, host: 'dark' | 'light'): 'dark' | 'light' {
  if (!['lite', 'hub30', 'hub20', 'black', 'white'].includes(ui)) ui = 'lite';
  if (ui === 'black') return 'dark';
  if (ui === 'white') return 'light';
  return pref === 'auto' ? host : pref;
}
