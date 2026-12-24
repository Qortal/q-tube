import type { CSSProperties } from 'react';

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const nf = new Intl.NumberFormat('en');

export function timeAgo(input: string | number | null | undefined): string {
  if (input == null || input === '') return '—';
  const t = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(t)) return '—';
  const diff = (t - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return diff < 0 ? 'just now' : 'in a moment';
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['minute', 60],
    ['hour', 3600],
    ['day', 86400],
    ['week', 604800],
    ['month', 2629800],
    ['year', 31557600],
  ];
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  let div = 60;
  for (const [u, s] of units) {
    if (abs >= s) {
      unit = u;
      div = s;
    }
  }
  return rtf.format(Math.round(diff / div), unit);
}

export function countdown(input: string | null | undefined): string {
  if (!input) return '—';
  const ms = Date.parse(input) - Date.now();
  if (!Number.isFinite(ms)) return '—';
  if (ms <= 0) return 'any moment';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function duration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function num(n: number | null | undefined): string {
  return n == null ? '—' : nf.format(n);
}

const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export function compact(n: number | null | undefined): string {
  if (n == null) return '—';
  return short.format(n);
}

export function qort(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits })} QORT`;
}

/** "5 QORT", "7.50 QORT". */
export const qortShort = (n: number) => qort(n, Math.abs(n - Math.round(n)) < 0.005 ? 0 : 2);

/**
 * "22 Super Likes · 533 QORT to creators since Nov 9": the Super Likes of `groups` (one per video),
 * from the oldest of them on, so a list that reads further back says so.
 */
export function superlikeSummary(groups: readonly { total: number; likes: readonly { created: number }[] }[]): string {
  const count = groups.reduce((sum, g) => sum + g.likes.length, 0);
  const total = groups.reduce((sum, g) => sum + g.total, 0);
  const times = groups.flatMap((g) => g.likes.map((l) => l.created)).filter((t) => Number.isFinite(t) && t > 0);
  let since = 'lately';
  if (times.length) {
    const oldest = new Date(Math.min(...times));
    since = `since ${oldest.toLocaleDateString('en', { month: 'short', day: 'numeric', year: oldest.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}`;
  }
  return `${count} ${count === 1 ? 'Super Like' : 'Super Likes'} · ${qort(total, 0)} to creators ${since}`;
}
/** "199 QORT", "7.50 QORT"; no cents from a thousand up. */
export const qortText = (n: number) => (n >= 1000 ? `${num(Math.round(n))} QORT` : qortShort(n));

export function bytes(n: number | null | undefined): string {
  if (!n) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

export function shortAddress(a: string | null | undefined): string {
  if (!a) return '';
  return a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-5)}` : a;
}

export function dateTime(input: string | number | null | undefined): string {
  if (input == null || input === '') return '—';
  const d = new Date(typeof input === 'number' ? input : Date.parse(input));
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function nameHash(name: string): number {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * A stable shade per name for initials avatars: how much of the look's accent goes into the
 * background and the gradient's angle (`.avatar` in components.css). The colours stay the look's
 * own, so neighbours differ a little without turning into a rainbow.
 */
export function nameShade(name: string): CSSProperties {
  const h = nameHash(name);
  return { '--av-mix': `${22 + 4 * (h % 6)}%`, '--av-angle': `${110 + 25 * ((h >>> 3) % 4)}deg` } as CSSProperties;
}

/** The same idea for a channel's banner (`.channel-banner`). */
export function nameBanner(name: string): CSSProperties {
  return { '--bn-mix': `${18 + 5 * (nameHash(name) % 5)}%` } as CSSProperties;
}

export function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

/** "1:23" / "01:02:03" → seconds. */
export function parseClock(t: string): number {
  return t.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
}

// Any case: people write Qortal:// and QORTAL:// too. "www." is a link without its https://.
const URL_RE = /((?:https?|qortal):\/\/[^\s<>"'\]]+|(?<![\p{L}\p{N}_@./{-])www\.[^\s<>"'\]]+\.[^\s<>"'\]]+)/giu;
/** What a sentence puts after a link: not part of it. A ")" is, when the link has its "(". */
function linkEnd(url: string): number {
  let end = url.length;
  for (;;) {
    const c = url[end - 1];
    const extra = c === ')' ? url.slice(0, end).split(')').length > url.slice(0, end).split('(').length : /[.,;:!?…*]/.test(c);
    if (!extra || /^\w+:\/\/.$/.test(url.slice(0, end))) return end;
    end--;
  }
}
// m:ss or h:mm:ss, not part of a longer number, time range or ratio.
const TIME_RE = /(?<![\w:.])((?:\d{1,2}:)?\d{1,2}:[0-5]\d)(?![\w:])/g;

/** Split text into plain, link and timestamp segments (descriptions are rendered as text, never HTML). */
export function linkify(text: string): { text: string; href?: string; seconds?: number }[] {
  const out: { text: string; href?: string; seconds?: number }[] = [];
  const plain = (t: string) => {
    let last = 0;
    for (const m of t.matchAll(TIME_RE)) {
      const i = m.index ?? 0;
      if (i > last) out.push({ text: t.slice(last, i) });
      out.push({ text: m[1], seconds: parseClock(m[1]) });
      last = i + m[1].length;
    }
    if (last < t.length) out.push({ text: t.slice(last) });
  };
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    const url = m[1].slice(0, linkEnd(m[1]));
    if (/:\/\/$/.test(url)) continue;
    if (i > last) plain(text.slice(last, i));
    out.push({ text: url, href: /^www\./i.test(url) ? `https://${url}` : url });
    last = i + url.length;
  }
  if (last < text.length) plain(text.slice(last));
  return out;
}

export interface Chapter {
  start: number;
  title: string;
}

/** Chapters written in a description the usual way: three or more lines "0:00 Intro", the first at 0:00, in order. */
export function parseChapters(text: string, total?: number | null): Chapter[] {
  const out: Chapter[] = [];
  for (const line of text.split(/\r?\n/)) {
    let stamp: string;
    let title: string;
    const lead = line.match(/^\s*[-•*▶►]?\s*[[(]?((?:\d{1,2}:)?\d{1,2}:[0-5]\d)[\])]?\s*[-–—:|.]?\s*(\S.{0,99}?)\s*$/);
    const tail = lead ? null : line.match(/^\s*[-•*]?\s*(\S.{0,99}?)\s*[-–—:|]?\s*[[(]?((?:\d{1,2}:)?\d{1,2}:[0-5]\d)[\])]?\s*$/);
    if (lead) [, stamp, title] = lead;
    else if (tail) [, title, stamp] = tail;
    else continue;
    const start = parseClock(stamp);
    if (total && start >= total) continue;
    if (out.length && start <= out[out.length - 1].start) return [];
    out.push({ start, title: title.trim() });
  }
  return out.length >= 3 && out[0].start === 0 ? out : [];
}
