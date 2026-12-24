// Finding a video's subtitle tracks: one search per video, shared by the player and the title
// page. Kept small and static; everything else about subtitles loads on demand (loadSubtitles).
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e; changed: one search with
// metadata (no bodies), limit 100 plus a channel-only search, tombstones and hidden names dropped.
import { useQuery } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { qtubeHash, search, type SearchRow } from '../core';
import { hiddenNamesNow, useHiddenNames } from '../hidden';
import { queryClient } from '../queries';

/** qapp-core's hashWordWithoutPublicSalt('ENTITY_SUBTITLE', 6). */
export const SUBTITLE_ENTITY = 'GYDXhZ';
/** The VIDEO resource a subtitle belongs to (VideoDetail.videoRef). */
export const subtitleParent = (v: { name: string; identifier: string }) => `VIDEO-${v.name}-${v.identifier}`;
/** Every subtitle identifier of a video starts with this. */
export async function subtitlePrefix(v: { name: string; identifier: string }): Promise<string> {
  return `${SUBTITLE_ENTITY}-${await qtubeHash(subtitleParent(v), 14)}-`;
}
/** What Q-Tube writes: prefix + 15 letters and digits + '-v1'. */
export const NEW_SUBTITLE_ID = /^GYDXhZ-[A-Za-z0-9.~]{14}-[A-Za-z0-9]{15}-v1$/;

export type SubRow = SearchRow & { latestSignature?: string };
export type SubKind = 'subtitles' | 'sdh' | 'forced' | 'commentary';

/** Never under 'subs': ['subs'] is the subscriptions prefix, refreshed on every account change. */
export const subtitlesKey = (v: { name: string; identifier: string }) => ['subtitles', v.name, v.identifier] as const;

/** A row this small is an empty replacement (a deleted track). */
export const TOMBSTONE_MAX = 64;

// What was just published here, shown until the node lists it (its index can lag by minutes).
const SENT_FOR = 10 * 60_000;
const sent = new Map<string, SubRow>();
/** Remembers published (or deleted) tracks as rows; they replace the node's older ones for ten minutes. */
export function rememberSent(rows: SubRow[]): void {
  for (const r of rows) sent.set(`${r.name}/${r.identifier}`, r);
}
function withSent(prefix: string, rows: SubRow[]): SubRow[] {
  const mine = [...sent.values()].filter((r) => r.identifier.startsWith(prefix));
  if (!mine.length) return rows;
  let out = rows;
  for (const r of mine) {
    const key = `${r.name}/${r.identifier}`;
    const listed = rows.find((x) => `${x.name}/${x.identifier}` === key);
    if (Date.now() - r.created > SENT_FOR || (listed && (listed.updated ?? listed.created) > r.created - 60_000)) sent.delete(key);
    else out = [r, ...out.filter((x) => `${x.name}/${x.identifier}` !== key)];
  }
  return out;
}

async function findRows(v: { name: string; identifier: string }): Promise<SubRow[]> {
  return withSent(await subtitlePrefix(v), await listRows(v));
}

async function listRows(v: { name: string; identifier: string }): Promise<SubRow[]> {
  const prefix = await subtitlePrefix(v);
  const base = { service: 'FILE', identifier: prefix, prefix: true, includemetadata: true, limit: 100, reverse: true };
  const mine = (rows: SubRow[]) => rows.filter((r) => typeof r.identifier === 'string' && r.identifier.startsWith(prefix));
  const first = mine((await search(base)) as SubRow[]);
  if (first.length < 100) return first;
  // 100 newer community rows must not push the channel's own tracks out of the menu.
  const own = mine((await search({ ...base, name: v.name, exactmatchnames: true }).catch(() => [])) as SubRow[]);
  const seen = new Set(first.map((r) => `${r.name}/${r.identifier}`));
  return first.concat(own.filter((r) => !seen.has(`${r.name}/${r.identifier}`)));
}

const rowsQuery = (v: { name: string; identifier: string }) => ({ queryKey: subtitlesKey(v), queryFn: () => findRows(v), staleTime: 2 * 60_000, gcTime: 10 * 60_000, retry: 1 });

function shownRows(rows: SubRow[], hidden: readonly string[]): SubRow[] {
  const hide = new Set(hidden.map((n) => n.toLowerCase()));
  return rows.filter((r) => r.size > TOMBSTONE_MAX && !hide.has(String(r.name).toLowerCase()));
}

/** The subtitle rows of a video (its VIDEO resource), newest first; deleted ones and hidden names left out. */
export function useSubtitleRows(v: { name: string; identifier: string } | null): { rows: SubRow[]; loading: boolean } {
  const hidden = useHiddenNames();
  const q = useQuery({ ...rowsQuery(v ?? { name: '', identifier: '' }), enabled: Boolean(v && v.name && v.identifier) });
  const data = q.data;
  const rows = useMemo(() => (data ? shownRows(data, hidden) : []), [data, hidden]);
  return { rows, loading: q.isLoading };
}

/** The same rows outside React: those read already, else read now. */
export const subtitleRows = async (v: { name: string; identifier: string }): Promise<SubRow[]> => shownRows(await queryClient.ensureQueryData(rowsQuery(v)), hiddenNamesNow());

const PREFS_KEY = 'qt.subtitles';
/** Whether the player should get the subtitle layer ready at once: subtitles were on, or forced ones may show. */
export function subtitlesWanted(): boolean {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return true;
    const p = JSON.parse(raw) as { on?: boolean; showForced?: boolean };
    return Boolean(p.on) || p.showForced !== false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------- "Subtitles for …" (SubsManager)

export interface SubsFor {
  name: string;
  metadataId: string;
  title?: string;
}
let managing: SubsFor | null = null;
const watchers = new Set<() => void>();
function manage(v: SubsFor | null) {
  managing = v;
  watchers.forEach((w) => w());
}
/** Opens the window to add and manage a video's subtitles (shown by App; full screen ends first). */
export function openSubtitles(v: SubsFor): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined).then(() => manage(v));
  else manage(v);
}
export const closeSubtitles = () => manage(null);
export const useManagedSubtitles = () =>
  useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => void watchers.delete(w);
    },
    () => managing,
  );

/** The rest of the subtitle code, loaded on demand. */
export const loadSubtitles = () => import('./index');
