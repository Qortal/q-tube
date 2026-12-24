// Subtitle files picked in a publish window (or in "Subtitles for …") and what was chosen for
// each: language, type, label. Kept outside React, so Video → Movie or TV Series keeps them with
// the video files they belong to. The window clears them when it closes.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { randomSuffix } from '../core';
import { NO_CUES, parseCues, toPublishText, type Cue, type SubFormat } from './cues';
import { decodeSubtitleFile } from './decode';
import type { AutoKind } from './describe';
import type { SubKind } from './find';
import { chineseScript } from './hints';
import { parseName } from './parseName';

/** What a file belongs to: the picked video's File, or the open manager's own token. */
export type SubTarget = object;

export interface SubDraft {
  id: string;
  /** The random part of its identifier, drawn once: sending it again updates the same track. */
  rand: string;
  sourceName: string;
  bytes: Uint8Array;
  text: string;
  format: SubFormat;
  cues: Cue[];
  encoding: string;
  /** Encodings worth offering when the text was not UTF-8. */
  candidates: string[];
  tag: string | null;
  /** 'name': read from the file name, so only a guess until someone looks. */
  tagFrom: 'name' | 'user';
  kind: SubKind;
  auto?: AutoKind;
  from?: string;
  label: string;
  removeAds: boolean;
  target: SubTarget | null;
  /** Why it cannot be published. */
  problem?: string;
}

/** A video that files can be matched to. */
export interface SubVideo {
  target: SubTarget;
  /** Its file name or title. */
  name: string;
  season?: number;
  episode?: number;
}

export const SUBTITLE_ACCEPT = '.srt,.vtt,.ass,.ssa';
/** Classic Q-Tube's limit for a subtitle file. */
export const SUBTITLE_MAX = 2_000_000;
export const isSubtitleFile = (f: { name: string }) => /\.(srt|vtt|ass|ssa)$/i.test(f.name);

// ---------------------------------------------------------------- the list

let drafts: readonly SubDraft[] = [];
const watchers = new Set<() => void>();
function set(next: readonly SubDraft[]) {
  drafts = next;
  watchers.forEach((w) => w());
}
const subscribe = (w: () => void) => {
  watchers.add(w);
  return () => void watchers.delete(w);
};
export const subDrafts = () => drafts;
export const useSubDrafts = () => useSyncExternalStore(subscribe, subDrafts);
export const draftsFor = (target: SubTarget, all: readonly SubDraft[] = drafts) => all.filter((d) => d.target === target);
export const updateDraft = (id: string, patch: Partial<SubDraft>) => set(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
export const removeDraft = (id: string) => set(drafts.filter((d) => d.id !== id));
/** Of one video, or all of them. */
export const clearDrafts = (target?: SubTarget) => set(target ? drafts.filter((d) => d.target !== target) : []);

// ---------------------------------------------------------------- reading a file

const labelOf = (enc: string) => enc.toLowerCase();

/** The fields that follow from the text (again after another encoding is chosen). */
function readText(text: string): Pick<SubDraft, 'text' | 'format' | 'cues' | 'problem'> {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  try {
    const cues = parseCues(t);
    return { text: t, format: toPublishText(t).format, cues, problem: cues.length ? undefined : NO_CUES };
  } catch (e) {
    return { text: t, format: 'srt', cues: [], problem: e instanceof Error ? e.message : NO_CUES };
  }
}

async function readFile(file: File, target: SubTarget | null): Promise<SubDraft> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const named = parseName(file.name);
  const d = decodeSubtitleFile(bytes, named.tag);
  const read = readText(d.text);
  let tag = named.tag;
  // "zh" says nothing about the script, and the lines do.
  if (tag === 'zh') tag = chineseScript(read.text) === 'Hant' ? 'zh-Hant' : chineseScript(read.text) === 'Hans' ? 'zh-Hans' : tag;
  return {
    id: randomSuffix(10),
    rand: randomSuffix(15),
    sourceName: file.name,
    bytes,
    encoding: labelOf(d.encoding),
    candidates: labelOf(d.encoding) === 'utf-8' && d.confident ? [] : [...new Set([labelOf(d.encoding), ...d.candidates.map(labelOf)])],
    ...read,
    tag,
    tagFrom: 'name',
    kind: named.kind ?? 'subtitles',
    label: '',
    removeAds: false,
    target,
  };
}

/** Adds subtitle files; the returned lines say which were refused and why. */
export async function addSubtitleFiles(files: readonly File[], target: SubTarget | null = null): Promise<string[]> {
  const refused: string[] = [];
  const made: SubDraft[] = [];
  for (const f of files) {
    if (!isSubtitleFile(f)) refused.push(`${f.name}: not a subtitle file (.srt, .vtt, .ass)`);
    else if (f.size > SUBTITLE_MAX) refused.push(`${f.name}: too large (max 2 MB)`);
    else
      try {
        made.push(await readFile(f, target));
      } catch {
        refused.push(`${f.name}: could not be read`);
      }
  }
  if (made.length) set([...drafts, ...made]);
  return refused;
}

/** Reads the file again in another encoding. */
export function setEncoding(d: SubDraft, encoding: string): void {
  try {
    updateDraft(d.id, { encoding, ...readText(new TextDecoder(encoding).decode(d.bytes)) });
  } catch {
    /* an encoding this browser does not know: nothing changes */
  }
}

// ---------------------------------------------------------------- matching files to videos

const plain = (name: string) =>
  name
    .replace(/\.[A-Za-z0-9]{2,4}$/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Season and episode in a file name: S01E02, 1x02. */
function codeOf(name: string): string | null {
  const m = /\bs(\d{1,2})[ ._-]*e(\d{1,4})(?!\d)/i.exec(name) ?? /(?<![\dx])(\d{1,2})x(\d{2,3})(?!\d)/i.exec(name);
  return m ? `${Number(m[1])}x${Number(m[2])}` : null;
}

/** Which video a subtitle file belongs to by its name; null when that is not clear. */
export function matchVideo(fileName: string, videos: readonly SubVideo[]): SubTarget | null {
  const only = <T extends SubVideo>(list: T[]) => (list.length === 1 ? list[0].target : null);
  const sub = plain(fileName);
  const named = videos
    .map((v) => ({ ...v, base: plain(v.name) }))
    .filter((v) => v.base && (sub === v.base || sub.startsWith(`${v.base} `)));
  if (named.length) {
    const longest = Math.max(...named.map((v) => v.base.length));
    const hit = only(named.filter((v) => v.base.length === longest));
    if (hit) return hit;
  }
  const code = codeOf(fileName);
  if (code) {
    const hit = only(videos.filter((v) => (v.season != null && v.episode != null ? `${v.season}x${v.episode}` : codeOf(v.name)) === code));
    if (hit) return hit;
  }
  return videos.length === 1 ? videos[0].target : null;
}

/**
 * Keeps files with their videos: one that has none yet goes to the video its name fits, and the
 * files of a removed video go with it.
 */
export function useMatchedDrafts(videos: readonly SubVideo[]): readonly SubDraft[] {
  const all = useSubDrafts();
  const before = useRef<ReadonlySet<SubTarget>>(new Set());
  useEffect(() => {
    const now = new Set(videos.map((v) => v.target));
    const gone = [...before.current].filter((t) => !now.has(t));
    before.current = now;
    let next = drafts.filter((d) => !d.target || !gone.includes(d.target));
    let changed = next.length !== drafts.length;
    next = next.map((d) => {
      const target = d.target ? null : matchVideo(d.sourceName, videos);
      if (!target) return d;
      changed = true;
      return { ...d, target };
    });
    if (changed) set(next);
  }, [videos, all]);
  return all;
}

/** What still has to be done before these can be published, in words; null when nothing is. */
export function draftsNeed(list: readonly SubDraft[]): string | null {
  const loose = list.filter((d) => !d.target).length;
  if (loose) return loose === 1 ? 'Choose a video for the subtitle file.' : `Choose a video for ${loose} subtitle files.`;
  const bad = list.find((d) => d.problem);
  if (bad) return `${bad.sourceName} can’t be published: ${bad.problem}. Remove it or choose another file.`;
  const unnamed = list.filter((d) => !d.tag).length;
  if (unnamed) return unnamed === 1 ? 'Choose the language of the subtitles.' : `Choose the language of ${unnamed} subtitle files.`;
  return null;
}
