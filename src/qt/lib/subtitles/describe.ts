// What a subtitle row is (language, kind, publisher) from what the node says about it, without
// its body; the QDN title and machine description new tracks carry; dedupe, grouping and order.
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e; changed: read from search and
// /arbitrary/metadata instead of every body, v2 description, kinds, dedupe and groups.
import type { MetaEntry } from './body';
import type { SubKind, SubRow } from './find';
import { baseName, baseOf, canonicalTag, trackName } from './languages';
import { parseName } from './parseName';

export type AutoKind = 'transcribed' | 'translated';

export interface Track {
  /** `${name}/${identifier}` */
  id: string;
  name: string;
  identifier: string;
  tag: string | null;
  kind: SubKind;
  auto?: AutoKind;
  from?: string;
  label?: string;
  cues?: number;
  end?: number;
  /** 0: from the search row; 1: from /arbitrary/metadata. */
  level: 0 | 1;
  /** Written by Q-Tube v2 (the machine description). */
  v2: boolean;
  mine: boolean;
  fromChannel: boolean;
  updated?: number;
  created: number;
  size: number;
  latestSignature?: string;
  /** The published file name (level 1). */
  file?: string;
  /** The script found in the body (level 2), for a bare zh or sr row. */
  script?: string;
  /** The level-0 fields are missing or may be old: refine it first. */
  unsure: boolean;
}

/** What the node knows about a resource: search metadata, or the /arbitrary/metadata answer. */
export interface Meta {
  title?: string;
  description?: string;
  tags?: string[];
  files?: string[];
}

export interface V2Fields {
  tag: string;
  kind: SubKind;
  auto?: AutoKind;
  from?: string;
  cues?: number;
  end?: number;
  video?: { name: string; identifier: string };
  label?: string;
}

const KINDS: SubKind[] = ['subtitles', 'sdh', 'forced', 'commentary'];

// ---------------------------------------------------------------- labels, titles, descriptions

/** A label as it is stored: one line, no control characters, at most 40 characters. */
export function cleanLabel(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
}

export const KIND_WORD: Record<SubKind, string> = { subtitles: '', sdh: 'CC', forced: 'Forced', commentary: 'Commentary' };
export const AUTO_WORD: Record<AutoKind, string> = { transcribed: 'Auto', translated: 'Translated' };

const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…');

/** The QDN title: "English (India) · CC", "English · Commentary · Director" (≤ 50, never empty). */
export function qdnTitle(f: { tag: string | null; kind: SubKind; auto?: AutoKind; label?: string }): string {
  const parts = [trackName(f.tag).title, KIND_WORD[f.kind], f.auto ? AUTO_WORD[f.auto] : '', cleanLabel(f.label)].filter(Boolean);
  return cut(parts.join(' · '), 50) || 'Subtitles';
}

/** The one-line machine description (≤ 240): `sub v:2 lang:en-IN kind:sdh cues:1725 …`. */
export function buildDescription(f: V2Fields): string {
  const head = [`sub v:2 lang:${f.tag} kind:${f.kind}`];
  if (f.auto) head.push(`auto:${f.auto}`);
  if (f.from) head.push(`from:${f.from}`);
  if (f.cues != null) head.push(`cues:${f.cues}`);
  if (f.end != null) head.push(`end:${Math.round(f.end * 10) / 10}`);
  const video = f.video ? `video:${encodeURIComponent(f.video.name)}/${encodeURIComponent(f.video.identifier)}` : '';
  const label = cleanLabel(f.label);
  const line = (v: string, l: string) => [...head, v, l ? `label:${l}` : ''].filter(Boolean).join(' ');
  let out = line(video, label);
  if (out.length <= 240) return out;
  // Too long: the label is cut first, then the video reference goes.
  const room = 240 - line(video, '').length - ' label:'.length;
  if (room > 0 && label) return line(video, label.slice(0, room).trim());
  out = line('', label);
  if (out.length <= 240) return out;
  return line('', label.slice(0, Math.max(0, 240 - line('', '').length - ' label:'.length)).trim()).slice(0, 240);
}

/** The fields of a v2 description, or null for anything else (v1 titles, free text). */
export function parseDescription(desc: string | null | undefined): V2Fields | null {
  const line = String(desc ?? '').split(/\r?\n/)[0].trim();
  if (!/^sub(\s|$)/.test(line)) return null;
  const rest = line.slice(3).trim();
  const li = rest.search(/(^|\s)label:/);
  const head = li >= 0 ? rest.slice(0, li) : rest;
  const label = li >= 0 ? rest.slice(li).replace(/^\s*label:/, '') : '';
  const kv: Record<string, string> = {};
  for (const tok of head.split(/\s+/)) {
    const i = tok.indexOf(':');
    if (i > 0) kv[tok.slice(0, i)] = tok.slice(i + 1);
  }
  const v = Number(kv.v);
  if (!Number.isFinite(v) || v < 2) return null;
  const tag = canonicalTag(kv.lang);
  if (!tag) return null;
  const kind = (KINDS as string[]).includes(kv.kind) ? (kv.kind as SubKind) : 'subtitles';
  const out: V2Fields = { tag, kind };
  if (kv.auto === 'transcribed' || kv.auto === 'translated') out.auto = kv.auto;
  const from = canonicalTag(kv.from);
  if (from) out.from = from;
  const cues = Number(kv.cues);
  if (kv.cues && Number.isFinite(cues) && cues >= 0) out.cues = Math.floor(cues);
  const end = Number(kv.end);
  if (kv.end && Number.isFinite(end) && end >= 0) out.end = end;
  if (kv.video) {
    const [n, id] = kv.video.split('/');
    try {
      if (n && id) out.video = { name: decodeURIComponent(n), identifier: decodeURIComponent(id) };
    } catch {
      /* a broken reference is left out */
    }
  }
  const l = cleanLabel(label);
  if (l) out.label = l;
  return out;
}

// ---------------------------------------------------------------- rows → tracks

export interface DescribeCtx {
  /** The video's channel name. */
  channel: string;
  /** The viewer's names (lower case is fine). */
  me?: string[];
}

/** Tag and kind from a v1 title and, at level 1, the file name. */
function fromMeta(m: Meta | undefined, file?: string): Pick<Track, 'tag' | 'kind' | 'auto' | 'from' | 'label' | 'cues' | 'end' | 'v2'> {
  const v2 = parseDescription(m?.description);
  if (v2) return { tag: v2.tag, kind: v2.kind, auto: v2.auto, from: v2.from, label: v2.label, cues: v2.cues, end: v2.end, v2: true };
  let tag = canonicalTag(m?.title);
  let kind: SubKind = 'subtitles';
  if (file) {
    // The name only sharpens what the title says (fr → fr-CA), never changes the language.
    const n = parseName(file);
    const same = !n.tag || !tag || baseOf(n.tag) === baseOf(tag);
    if (same) {
      if (n.tag && (!tag || n.tag.split('-').length > tag.split('-').length)) tag = n.tag;
      if (n.kind) kind = n.kind;
    }
  }
  return { tag, kind, v2: false };
}

/**
 * A row as a track. `meta` is the /arbitrary/metadata answer (level 1); without it the search
 * row's own metadata is used (level 0), which may be missing or old.
 */
export function describeRow(row: SubRow, ctx: DescribeCtx, meta?: Meta | null): Track {
  const id = `${row.name}/${row.identifier}`;
  const level: 0 | 1 = meta ? 1 : 0;
  const m = meta ?? row.metadata;
  const file = meta?.files?.[0];
  const f = fromMeta(m, file);
  const me = (ctx.me ?? []).map((n) => n.toLowerCase());
  const known = Boolean(m && (m.title || m.description));
  return {
    id,
    name: row.name,
    identifier: row.identifier,
    ...f,
    level,
    mine: me.includes(row.name.toLowerCase()),
    fromChannel: row.name.toLowerCase() === ctx.channel.toLowerCase(),
    updated: row.updated,
    created: row.created,
    size: row.size,
    latestSignature: row.latestSignature,
    file,
    unsure: level === 0 && (!known || !f.tag || Boolean(row.updated)),
  };
}

/** The rows as tracks, with what the node said about them so far (by `${name}/${identifier}`); deleted ones are left out. */
export function describeRows(rows: SubRow[], ctx: DescribeCtx, meta: Record<string, MetaEntry>): Track[] {
  return rows.flatMap((r) => {
    const e = meta[`${r.name}/${r.identifier}`];
    if (e?.gone) return [];
    const t = describeRow(r, ctx, e?.meta ?? undefined);
    if (e?.script && (t.tag === 'zh' || t.tag === 'sr')) {
      t.tag = `${t.tag}-${e.script}`;
      t.script = e.script;
    }
    return [t];
  });
}

/** Its metadata says more than the search row: old titles have no kind, and an edited row may be out of date. */
export const needsMeta = (t: Track): boolean => t.level === 0 && (!t.v2 || t.unsure);

// ---------------------------------------------------------------- dedupe, groups, order

const stamp = (t: Track) => t.updated ?? t.created ?? 0;

/** Copies of one track keep only the newest; the rest are "older versions". */
export function dedupe(tracks: Track[]): { kept: Track[]; older: Track[] } {
  const byNew = [...tracks].sort((a, b) => stamp(b) - stamp(a));
  const kept: Track[] = [];
  const older: Track[] = [];
  for (const t of byNew) {
    const dup = kept.find((k) => {
      if (k.name.toLowerCase() !== t.name.toLowerCase() || k.tag !== t.tag || k.kind !== t.kind || (k.auto ?? '') !== (t.auto ?? '')) return false;
      if (k.v2 && t.v2) return (k.label ?? '') === (t.label ?? '') && (k.cues ?? -1) === (t.cues ?? -1);
      if (k.v2 || t.v2 || k.level < 1 || t.level < 1 || !t.tag) return false;
      // Old tracks: a re-publish differs only by the file name inside the body (a few bytes).
      return (k.file && k.file === t.file) || Math.abs(k.size - t.size) <= 160;
    });
    (dup ? older : kept).push(t);
  }
  return { kept, older };
}

const KIND_ORDER: Record<SubKind, number> = { subtitles: 0, sdh: 1, forced: 2, commentary: 3 };
const kindRank = (t: Track) => (t.auto ? 4 : KIND_ORDER[t.kind]);

export interface Groups {
  channel: Track[];
  community: Track[];
  /** Community tracks in a language the channel has too ("More from the community"). */
  folded: Track[];
  older: Track[];
  /** More than 12 rows: offer a filter. */
  filter: boolean;
  /** Tracks that read the same as another after dedupe: show their date. */
  sameLooking: Set<string>;
}

/** The viewer's languages, most wanted first: the remembered tag, then the browser's. */
export function viewerLanguages(remembered?: string | null): string[] {
  const list: string[] = [];
  const add = (t: string | null | undefined) => {
    const b = baseOf(canonicalTag(t ?? ''));
    if (b && !list.includes(b)) list.push(b);
  };
  add(remembered);
  const nav = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
  nav.forEach(add);
  return list;
}

/** Menu order: the viewer's languages, then A–Z; base tag before variants; Normal, CC, Forced, Commentary, Auto. */
export function compareTracks(viewer: string[], failed?: Set<string>) {
  return (a: Track, b: Track): number => {
    const fa = failed?.has(a.id) ? 1 : 0;
    const fb = failed?.has(b.id) ? 1 : 0;
    if (fa !== fb) return fa - fb;
    const ua = a.tag ? 0 : 1;
    const ub = b.tag ? 0 : 1;
    if (ua !== ub) return ua - ub;
    const va = viewer.indexOf(baseOf(a.tag) ?? '');
    const vb = viewer.indexOf(baseOf(b.tag) ?? '');
    const ra = va < 0 ? 999 : va;
    const rb = vb < 0 ? 999 : vb;
    if (ra !== rb) return ra - rb;
    const n = baseName(a.tag).localeCompare(baseName(b.tag));
    if (n) return n;
    const xa = a.tag && a.tag !== baseOf(a.tag) ? 1 : 0;
    const xb = b.tag && b.tag !== baseOf(b.tag) ? 1 : 0;
    if (xa !== xb) return xa - xb;
    const tn = trackName(a.tag).name.localeCompare(trackName(b.tag).name);
    if (tn) return tn;
    const k = kindRank(a) - kindRank(b);
    if (k) return k;
    return stamp(b) - stamp(a);
  };
}

export function groupTracks(tracks: Track[], opts: { viewer: string[]; failed?: Set<string> }): Groups {
  const { kept, older } = dedupe(tracks);
  const cmp = compareTracks(opts.viewer, opts.failed);
  const channel = kept.filter((t) => t.fromChannel).sort(cmp);
  const others = kept.filter((t) => !t.fromChannel).sort(cmp);
  const channelBases = new Set(channel.map((t) => baseOf(t.tag)).filter(Boolean));
  const folded = others.filter((t) => t.tag && channelBases.has(baseOf(t.tag)));
  const community = others.filter((t) => !folded.includes(t));
  const look = (t: Track) => {
    const n = trackName(t.tag);
    return [n.name, n.pills.join(' '), t.kind, t.auto ?? '', t.label ?? '', t.name.toLowerCase()].join('|');
  };
  const counts = new Map<string, number>();
  kept.forEach((t) => counts.set(look(t), (counts.get(look(t)) ?? 0) + 1));
  const sameLooking = new Set(kept.filter((t) => (counts.get(look(t)) ?? 0) > 1).map((t) => t.id));
  return { channel, community, folded, older, filter: kept.length > 12, sameLooking };
}

/**
 * The names of the languages a video has subtitles in, from the search rows alone: the viewer's
 * first, then A–Z. A language's variants (English (India) beside English) come after every language.
 */
export function trackLanguages(rows: SubRow[], viewer: string[]): string[] {
  const tracks = rows.map((r) => describeRow(r, { channel: '' })).filter((t) => t.tag).sort(compareTracks(viewer));
  const first = tracks.filter((t, i) => tracks.findIndex((x) => baseOf(x.tag) === baseOf(t.tag)) === i);
  return Array.from(new Set([...first, ...tracks].map((t) => trackName(t.tag).name)));
}
