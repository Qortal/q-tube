// Subtitle choices kept on this device: on or off and the language and kind last chosen, the look
// of the lines, and per video the track and timing. Every key starts with `qt.subtitles`.
import { useSyncExternalStore } from 'react';
import type { Track } from './describe';
import type { SubKind } from './find';
import { baseOf, canonicalTag } from './languages';
import type { SavedPick } from './saveNames';

export type SubsSize = 'S' | 'M' | 'L' | 'XL';
export type SubsBg = 'box' | 'outline' | 'solid';
export type SubsColor = 'white' | 'yellow';

export interface SubsPrefs {
  /** Subtitles were on when last changed (they come on by themselves on the next video). */
  on: boolean;
  tag: string | null;
  kind: SubKind | null;
  /** The remembered choice was a track made by a program. */
  auto: boolean;
  publisher: string | null;
  preferCC: boolean;
  showForced: boolean;
  size: SubsSize;
  bg: SubsBg;
  color: SubsColor;
}

export const SIZE_SCALE: Record<SubsSize, number> = { S: 0.8, M: 1, L: 1.25, XL: 1.5 };
const SIZES: SubsSize[] = ['S', 'M', 'L', 'XL'];
export const nextSize = (s: SubsSize, d: 1 | -1): SubsSize => SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(s) + d))];

const KEY = 'qt.subtitles';
const VIDEO_KEY = 'qt.subtitles.video';
const RECENT_KEY = 'qt.subtitles.recent';
const SAVED_KEY = 'qt.subtitles.saved';
/** Subscreen's choice (shared origin in Hub and GO): read as a starting value, never written. */
const SUBSCREEN_KEY = 'subscreen.subtitlePref.v1';

const DEFAULTS: SubsPrefs = { on: false, tag: null, kind: null, auto: false, publisher: null, preferCC: false, showForced: true, size: 'M', bg: 'box', color: 'white' };

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, v: unknown): void {
  try {
    if (v == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or blocked: not remembered */
  }
}

function load(): SubsPrefs {
  const saved = read<Partial<SubsPrefs>>(KEY);
  if (saved && typeof saved === 'object') {
    const p = { ...DEFAULTS, ...saved };
    if (!SIZES.includes(p.size)) p.size = 'M';
    if (!['box', 'outline', 'solid'].includes(p.bg)) p.bg = 'box';
    if (!['white', 'yellow'].includes(p.color)) p.color = 'white';
    p.tag = canonicalTag(p.tag);
    return p;
  }
  const ss = read<{ lang?: unknown; publisher?: unknown }>(SUBSCREEN_KEY);
  if (ss && typeof ss.lang === 'string' && ss.lang && ss.lang !== 'off') {
    const tag = canonicalTag(ss.lang);
    if (tag) return { ...DEFAULTS, on: true, tag, publisher: typeof ss.publisher === 'string' ? ss.publisher : null };
  }
  return { ...DEFAULTS };
}

let current: SubsPrefs | null = null;
const listeners = new Set<() => void>();
export function subsPrefs(): SubsPrefs {
  current ??= load();
  return current;
}
export function setSubsPrefs(patch: Partial<SubsPrefs>): void {
  current = { ...subsPrefs(), ...patch };
  write(KEY, current);
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
export function useSubsPrefs(): SubsPrefs {
  return useSyncExternalStore(subscribe, subsPrefs, subsPrefs);
}

// ---------------------------------------------------------------- per video

export interface VideoChoice {
  /** `${name}/${identifier}` of the track, or 'off'. */
  id: string;
  /** Seconds; positive = later. */
  offset: number;
}
const VIDEO_MAX = 300;
export const videoKey = (v: { name: string; identifier: string }) => `${v.name}/${v.identifier}`;

export function videoChoice(key: string): VideoChoice | null {
  const all = read<Record<string, VideoChoice>>(VIDEO_KEY);
  const c = all?.[key];
  return c && typeof c.id === 'string' ? { id: c.id, offset: Number(c.offset) || 0 } : null;
}
const choiceListeners = new Set<() => void>();
const onVideoChoice = (f: () => void) => {
  choiceListeners.add(f);
  return () => choiceListeners.delete(f);
};
/** How far this track of the video is moved in the player (seconds; positive = later), as it changes. */
export function useTrackOffset(key: string, id: string | undefined): number {
  return useSyncExternalStore(onVideoChoice, () => {
    const c = id ? videoChoice(key) : null;
    return c && c.id === id ? c.offset : 0;
  });
}
export function setVideoChoice(key: string, patch: Partial<VideoChoice>): void {
  const all = read<Record<string, VideoChoice>>(VIDEO_KEY) ?? {};
  const before = all[key] ?? { id: 'off', offset: 0 };
  delete all[key];
  all[key] = { ...before, ...patch };
  const keys = Object.keys(all);
  for (let i = 0; i < keys.length - VIDEO_MAX; i++) delete all[keys[i]];
  write(VIDEO_KEY, all);
  choiceListeners.forEach((f) => f());
}
export function forgetVideoChoices(): void {
  write(VIDEO_KEY, null);
  choiceListeners.forEach((f) => f());
}

export function recentTags(): string[] {
  const r = read<unknown>(RECENT_KEY);
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
}
export function addRecentTag(tag: string): void {
  write(RECENT_KEY, [tag, ...recentTags().filter((t) => t !== tag)].slice(0, 6));
}

/** The languages and kinds last saved with a video; null when none was asked about yet. */
export function savedPicks(): SavedPick[] | null {
  const r = read<unknown>(SAVED_KEY);
  return Array.isArray(r) ? r.filter((x): x is SavedPick => typeof x?.tag === 'string' && typeof x?.kind === 'string') : null;
}
export const keepSavedPicks = (picks: SavedPick[]): void => write(SAVED_KEY, picks);

// ---------------------------------------------------------------- choosing on load

const stamp = (t: Track) => t.updated ?? t.created ?? 0;

function scriptOfTag(tag: string): string | undefined {
  try {
    const l = new Intl.Locale(tag);
    if (l.script) return l.script;
    return l.region ? new Intl.Locale(`${l.language}-${l.region}`).maximize().script : undefined;
  } catch {
    return undefined;
  }
}

/** The track that fits the remembered language best, or null. Commentary is never chosen by itself. */
export function bestMatch(tracks: Track[], p: SubsPrefs): Track | null {
  if (!p.tag) return null;
  const want = p.tag;
  const base = baseOf(want);
  const wantScript = scriptOfTag(want);
  let list = tracks.filter((t) => t.tag && baseOf(t.tag) === base && t.kind !== 'commentary');
  // Tracks made by a program only for a viewer who chose one, or when nothing else fits.
  if (!p.auto) {
    const human = list.filter((t) => !t.auto);
    if (human.length) list = human;
  }
  if (!list.length) return null;
  const tier = (t: Track) => (t.tag === want ? 0 : wantScript && (t.script ?? scriptOfTag(t.tag!)) === wantScript ? 1 : 2);
  const wantKind: SubKind = p.preferCC ? 'sdh' : (p.kind ?? 'subtitles');
  const kindScore = (t: Track) => (t.kind === wantKind ? 0 : t.kind === 'subtitles' ? 1 : t.kind === 'sdh' ? 2 : 3);
  const pub = (p.publisher ?? '').toLowerCase();
  return (
    [...list].sort(
      (a, b) =>
        tier(a) - tier(b) ||
        (tier(a) === 2 ? Number(a.tag !== base) - Number(b.tag !== base) : 0) ||
        kindScore(a) - kindScore(b) ||
        Number(!a.fromChannel) - Number(!b.fromChannel) ||
        Number(a.name.toLowerCase() !== pub) - Number(b.name.toLowerCase() !== pub) ||
        stamp(b) - stamp(a),
    )[0] ?? null
  );
}

/** A forced track in one of the viewer's languages (shown while subtitles are off). */
export function forcedMatch(tracks: Track[], viewer: string[]): Track | null {
  const list = tracks.filter((t) => t.kind === 'forced' && t.tag && viewer.includes(baseOf(t.tag) ?? ''));
  return [...list].sort((a, b) => viewer.indexOf(baseOf(a.tag) ?? '') - viewer.indexOf(baseOf(b.tag) ?? '') || Number(!a.fromChannel) - Number(!b.fromChannel) || stamp(b) - stamp(a))[0] ?? null;
}
