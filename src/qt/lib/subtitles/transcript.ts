// A video's transcript, made from one of its subtitle tracks: the lines with their times, the line
// playing at a moment, and the search in it (lower case, accents ignored). Plain values only, so
// it is tested on its own (scripts/test-transcript.mjs); the panel is components/Transcript.tsx.
import { cueText, parseCues, type Cue } from './cues.ts';
import { readBody } from './read.ts';

export interface Line {
  start: number;
  end: number;
  text: string;
}

/** A track's cues as transcript lines: each on one line, and a cue that repeats the one before joined to it. */
export function transcriptLines(cues: Cue[]): Line[] {
  const out: Line[] = [];
  for (const c of cues) {
    const text = cueText(c).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.text === text && c.start <= last.end + 0.05) {
      last.end = Math.max(last.end, c.end);
      continue;
    }
    out.push({ start: c.start, end: c.end, text });
  }
  return out;
}

/** The lines at the times they show with the player's subtitle timing (`offset` s, positive = later). */
export const shiftedLines = (lines: Line[], offset: number): Line[] => (offset ? lines.map((l) => ({ ...l, start: Math.max(0, l.start + offset), end: Math.max(0, l.end + offset) })) : lines);

/** A published subtitle body (Q-Tube's JSON, base64 or plain SRT / WebVTT / ASS) as transcript lines. */
export function transcriptFromBody(raw: string): Line[] {
  return transcriptLines(parseCues(readBody(raw).text));
}

/** The line playing at `t`: the last one that has started by then; -1 before the first. */
export function lineAt(lines: Line[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  // A seek lands a hair before the time asked for: a line counts from 50 ms before its start.
  const at = t + 0.05;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= at) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Text as searched: lower case, accents left out. */
export const foldText = (text: string): string => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

/** A search as typed: spaces collapsed, lower case, accents ignored. */
export const searchKey = (q: string): string => foldText(q.replace(/\s+/g, ' ').trim());

/** The lines folded for search, once per transcript (matchingLines reads these). */
export const searchIndex = (lines: Line[]): string[] => lines.map((l) => foldText(l.text));

/** The lines that have the search in them (their indexes); every line for an empty search. */
export function matchingLines(index: string[], query: string): number[] {
  const q = searchKey(query);
  if (!q) return index.map((_, i) => i);
  const out: number[] = [];
  index.forEach((s, i) => {
    if (s.includes(q)) out.push(i);
  });
  return out;
}

/** Where the search is in `text`: [start, end) in the text's own characters, in order; none for an empty search. */
export function matchRanges(text: string, query: string): [number, number][] {
  const q = searchKey(query);
  if (!q) return [];
  const out: [number, number][] = [];
  // Plain ASCII folds to its lower case, one character for one: no map needed (most lines).
  if (!/[\u0080-\uffff]/.test(text)) {
    const s = text.toLowerCase();
    for (let at = s.indexOf(q); at >= 0; at = s.indexOf(q, at + q.length)) out.push([at, at + q.length]);
    return out;
  }
  // Folded one character at a time, noting where each folded character came from.
  let s = '';
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = foldText(ch);
    // A separate accent mark belongs to the letter before it.
    if (!f && to.length) to[to.length - 1] = i + ch.length;
    for (let k = 0; k < f.length; k++) {
      from.push(i);
      to.push(i + ch.length);
    }
    s += f;
    i += ch.length;
  }
  for (let at = s.indexOf(q); at >= 0; at = s.indexOf(q, at + q.length)) out.push([from[at], to[at + q.length - 1]]);
  return out;
}
