// Revs: the short vertical photo and video posts of Torq (qortal://APP/Torq). Q-Tube shows the
// video ones and can post one. Everything here follows Torq's own format, so a Rev posted from
// Q-Tube shows in Torq (its heads, viewer and profile) and Torq's Revs show here.
//
// A video Rev is three QDN resources of one name under one identifier:
//   DOCUMENT <id>     rev.json: media, poster, frame, text layers, mentions
//   VIDEO    <id>_m   the video as chosen (MP4 or WebM, up to 3 minutes and 100 MB)
//   IMAGE    <id>_p   a 360x640 poster
// The DOCUMENT's metadata description starts "rv1;v;<ms>" ("rv1;i;" for a photo Rev), so one
// node search returns only the video Revs of everyone.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  getText,
  idb,
  Lru,
  qr,
  randomSuffix,
  resourceUrl,
  search,
  toBase64,
  type Lane,
  type SearchRow,
} from './core';
import { goneReady, isGone, markGone, onGone, useKeep } from './gone';
import { isGoneText } from './goneRules';
import { isRevId, revLikeEmoji, torqHash } from './torqKeys.ts';
import { dropHidden, hiddenKeys, isHiddenName } from './hiddenNames.ts';
import { useChannelHidden, useHiddenNames } from './hidden';
import {
  clock,
  REV_HARD_MAX_MS,
  REV_MAX_BYTES,
  REV_MAX_MS,
  revLengthAllowed,
  revVideoProblem,
} from './revLimits.ts';
import { ringsOf, withSeen, type RevRing } from './revRings.ts';
import { pressedSpot, type RevSpot } from './revSpot';
import { currentSession, noNameText, status, waitForResource } from './service';
import { errorText, useSettings } from './store';
import { withWebmLength } from './webmLength.ts';

// ---------------------------------------------------------------- format constants

/** hash("quitter", 14) - hash("REV", 6) - hash("ROOT", 14) - : every Rev identifier starts so. */
export const REV_PREFIX = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-';
/** Torq keeps Revs in its heads for a week; the home row does the same. */
export const REV_WINDOW = 7 * 86_400_000;
/** How long (3 minutes) and how big (100 MB) a video Rev may be: lib/revLimits.ts. */
export { clock, REV_MAX_BYTES, REV_MAX_MS };
const STAGE = { width: 1080, height: 1920 };
const POSTER = { width: 360, height: 640 };
/** What Torq's file picker takes. */
export const REV_ACCEPT =
  'video/mp4,video/webm,video/quicktime,video/x-m4v,video/3gpp,.mp4,.m4v,.mov,.qt,.webm,.3gp';

export const revLink = (name: string, identifier: string) =>
  `qortal://APP/Torq/rev/${encodeURIComponent(name)}/${encodeURIComponent(identifier)}`;

// ---------------------------------------------------------------- types

/** A Rev as the node's search lists it (no download needed). */
export interface Rev {
  name: string;
  identifier: string;
  created: number;
  /** When it was last edited, if ever. */
  updated?: number;
  durationMs: number;
  batchId?: string;
  batchIndex?: number;
}

export interface RevFrame {
  background: string;
  media: { x: number; y: number; scale: number; rotation: number };
}

export interface RevTextLayer {
  id: string;
  z: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  type: 'text';
  text: string;
  style: 'classic' | 'strong' | 'serif' | 'mono' | 'neon';
  color: string;
  background: 'none' | 'solid' | 'soft';
  backgroundColor?: string;
  align: 'left' | 'center' | 'right';
  size: number;
}

/** Layers Q-Tube draws; Torq has more (links, GIFs, polls, photos) which are left out here. */
export type RevLayer =
  | RevTextLayer
  | {
      id: string;
      z: number;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      type: 'emoji';
      emoji: string;
    }
  | {
      id: string;
      z: number;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      type: 'mention';
      name: string;
    };

/** rev.json, as far as a video Rev needs it. */
export interface RevDoc {
  name: string;
  createdAt: number;
  media: {
    identifier: string;
    mimeType: string;
    width: number;
    height: number;
    durationMs: number;
  };
  poster: { identifier: string; width: number; height: number };
  frame: RevFrame;
  drawing?: { identifier: string };
  layers: RevLayer[];
  /** The emoji its author chose for likes (shown on the heart, the burst and the Likes list). */
  likeEmoji?: string;
}

// ---------------------------------------------------------------- reading the search rows

/** "rv1;v;10000;mxepg2pq.3,~@hash~,~#tag~" -> kind, length, place in a set. */
export function parseRevDescription(desc: string | undefined): {
  video: boolean;
  durationMs: number;
  batchId?: string;
  batchIndex?: number;
} | null {
  if (typeof desc !== 'string') return null;
  const [tag, kind, ms, batch] = desc.split(',')[0].split(';');
  if (tag !== 'rv1' || (kind !== 'v' && kind !== 'i')) return null;
  const n = Number(ms);
  const m = /^([0-9a-z]{1,11})\.(\d{1,2})$/.exec(batch ?? '');
  return {
    video: kind === 'v',
    durationMs: Number.isFinite(n) && n > 0 ? n : 0,
    ...(m ? { batchId: m[1], batchIndex: Number(m[2]) } : {}),
  };
}

export function rowToRev(r: SearchRow): Rev | null {
  if (!r?.name || !isRevId(r.identifier) || !Number.isFinite(r.created))
    return null;
  // A deleted Rev is a tiny placeholder, which the node still finds by its old description
  // (the same 64-byte rule as deleted videos and playlists).
  if (r.size <= 64) return null;
  const d = parseRevDescription(r.metadata?.description);
  if (!d?.video || !revLengthAllowed(d.durationMs)) return null;
  return {
    name: r.name,
    identifier: r.identifier,
    created: r.created,
    ...(r.updated ? { updated: r.updated } : {}),
    durationMs: d.durationMs,
    ...(d.batchId ? { batchId: d.batchId, batchIndex: d.batchIndex } : {}),
  };
}

/**
 * Torq's order: a set posted together stays together (in its own order) and sorts by when the
 * set started; `newest` lists the latest first.
 */
export function orderRevs(list: Rev[], dir: 'oldest' | 'newest'): Rev[] {
  const key = (r: Rev) => (r.batchId ? `${r.name}\n${r.batchId}` : '');
  const start = new Map<string, number>();
  for (const r of list) {
    const k = key(r);
    if (k && !(start.get(k)! <= r.created)) start.set(k, r.created);
  }
  const rows = list
    .map((r) => {
      const k = key(r);
      return {
        r,
        k,
        at: k ? start.get(k)! : r.created,
        place: k ? (r.batchIndex ?? 0) : 0,
      };
    })
    .sort(
      (a, b) =>
        a.at - b.at ||
        (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) ||
        a.place - b.place ||
        a.r.created - b.r.created ||
        (a.r.identifier < b.r.identifier ? -1 : 1)
    )
    .map((x) => x.r);
  return dir === 'oldest' ? rows : rows.reverse();
}

// ---------------------------------------------------------------- the shared list (one search)

const SEEN_KEY = 'qt.revs.seen';
// v2: lists saved before deleted Revs were left out are not shown again.
const SNAPSHOT_KEY = 'revs:recent:v2';
const LIMIT = 200;
const TTL = 90_000;
// The Revs from before the week, for the rings only: the newest PAST_LIMIT of them, read again once
// an hour. They reach a little into the week, so that nobody is without a ring from the moment
// their Rev turns a week old until the next reading.
const PAST_KEY = 'revs:past:v1';
const PAST_LIMIT = 300;
const PAST_TTL = 3_600_000;
const PAST_REACH = 2 * PAST_TTL;
let pastAt = 0;

interface RevState {
  /** Video Revs of the last week, newest first (a set in its own order). */
  revs: Rev[];
  /** The ones from before it: whoever posted one has a ring too. */
  past: Rev[];
  loadedAt: number;
  /** The last search failed (a busy node): what it said, until a search answers again. */
  loadError: unknown;
  /** The search hit its limit: someone's older Revs may be missing. */
  cut: boolean;
  /** identifier -> when it was watched here. */
  seen: Record<string, number>;
  /** Goes up with each refresh the user asks for (pull to refresh): posters that gave up try again. */
  round: number;
}

function readSeen(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export const useRevs = create<RevState>(() => ({
  revs: [],
  past: [],
  loadedAt: 0,
  loadError: null,
  cut: false,
  seen: readSeen(),
  round: 0,
}));

/** Published from here this session: shown at once, before the node lists them. */
const posted = new Map<string, Rev>();
/** Posted from here this session: shown at once, even before its poster loads. */
export const revPostedHere = (identifier: string) => posted.has(identifier);
/** The week's Revs past the newest LIMIT, read by the Revs feed when the list was cut. */
const older = new Map<string, Rev>();

// A Rev found deleted anywhere leaves the row, the rings and the feed (they filter it out at once),
// and what is kept of it goes.
onGone((marks) => {
  const ids = new Set(marks.filter((m) => m.kind === 'rev').map((m) => m.id));
  if (!ids.size) return;
  for (const m of marks) {
    if (m.kind !== 'rev') continue;
    older.delete(m.id);
    posted.delete(m.id);
    docs.delete(m.id);
    docsNow.delete(m.id);
    void idb.del(`rev:${m.name}/${m.id}`);
  }
  const s = useRevs.getState();
  const kept = (r: Rev) => !ids.has(r.identifier);
  if (!s.revs.every(kept) || !s.past.every(kept))
    useRevs.setState({ revs: s.revs.filter(kept), past: s.past.filter(kept) });
});

const notGone = (r: Rev) => !isGone(r.name, r.identifier);

function merge(found: Rev[]): Rev[] {
  const since = Date.now() - REV_WINDOW;
  const all = new Map<string, Rev>();
  for (const r of [...posted.values(), ...found, ...older.values()])
    if (
      r.created >= since &&
      r.created <= Date.now() + 60_000 &&
      notGone(r) &&
      !((all.get(r.identifier)?.updated ?? 0) > (r.updated ?? 0))
    )
      all.set(r.identifier, r);
  return newestSetsFirst([...all.values()]);
}

/** Newest first, but a set posted together keeps its own order (its first Rev first). */
export function newestSetsFirst(list: Rev[]): Rev[] {
  const sets: Rev[][] = [];
  for (const r of orderRevs(list, 'oldest')) {
    const last = sets[sets.length - 1]?.[0];
    if (last && r.batchId && last.batchId === r.batchId && last.name === r.name)
      sets[sets.length - 1].push(r);
    else sets.push([r]);
  }
  return sets.reverse().flat();
}

let inflight: Promise<void> | null = null;
let snapshotRead = false;

/** Load (or refresh, when older than 90 s) the recent video Revs of everyone: one search. */
export function refreshRevs(force = false): Promise<void> {
  if (force) useRevs.setState((s) => ({ round: s.round + 1 }));
  const s = useRevs.getState();
  if (!force && s.loadedAt && Date.now() - s.loadedAt < TTL)
    return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async () => {
    if (!snapshotRead) {
      snapshotRead = true;
      void idb.del('revs:recent:v1');
      // (Revs found deleted on an earlier visit are left out of it.)
      const [snap, before] = await Promise.all([
        idb.get<{ at: number; revs: Rev[] }>(SNAPSHOT_KEY),
        idb.get<{ at: number; revs: Rev[] }>(PAST_KEY),
        goneReady,
      ]);
      if (snap?.revs?.length && !useRevs.getState().loadedAt)
        useRevs.setState({ revs: merge(snap.revs) });
      if (before?.revs && before.at <= Date.now()) {
        useRevs.setState({ past: before.revs.filter(notGone) });
        pastAt = before.at;
      }
    }
    try {
      const rows = await search({
        service: 'DOCUMENT',
        identifier: REV_PREFIX,
        prefix: true,
        description: 'rv1;v;',
        after: Math.floor(Date.now() - REV_WINDOW),
        includemetadata: true,
        reverse: true,
        limit: LIMIT,
      });
      const revs = rows.map(rowToRev).filter((r): r is Rev => Boolean(r));
      if (older.size && !olderInflight) await readOlderAgain(revs);
      useRevs.setState({
        revs: merge(revs),
        loadedAt: Date.now(),
        loadError: null,
        cut: rows.length >= LIMIT,
      });
      void idb.set(SNAPSHOT_KEY, { at: Date.now(), revs });
      void refreshPast();
    } catch (e) {
      // Keep what is shown; try again on the next use.
      useRevs.setState({
        loadedAt: Date.now() - TTL + 15_000,
        loadError: e ?? new Error('The search failed.'),
      });
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** The Revs from before the week, when they were last read an hour ago or more. */
async function refreshPast(): Promise<void> {
  const now = Date.now();
  if (now - pastAt < PAST_TTL) return;
  pastAt = now;
  try {
    const rows = await search({
      service: 'DOCUMENT',
      identifier: REV_PREFIX,
      prefix: true,
      description: 'rv1;v;',
      before: Math.floor(now - REV_WINDOW + PAST_REACH),
      includemetadata: true,
      reverse: true,
      limit: PAST_LIMIT,
    });
    const revs = rows
      .map(rowToRev)
      .filter((r): r is Rev => r !== null && notGone(r));
    useRevs.setState({ past: revs });
    void idb.set(PAST_KEY, { at: now, revs });
  } catch {
    // What is known stays; asked again with one of the next refreshes, in a minute at the soonest.
    pastAt = now - PAST_TTL + 60_000;
  }
}

/**
 * The older Revs the feed read, read again with the list (as many pages as before, older than
 * the newest LIMIT): one deleted since leaves the list. Kept as they were when the node does not
 * answer.
 */
async function readOlderAgain(found: Rev[]): Promise<void> {
  const before = found.reduce((t, r) => Math.min(t, r.created), Date.now());
  try {
    const rows = await search({
      service: 'DOCUMENT',
      identifier: REV_PREFIX,
      prefix: true,
      description: 'rv1;v;',
      after: Math.floor(Date.now() - REV_WINDOW),
      before,
      includemetadata: true,
      reverse: true,
      limit: Math.ceil(older.size / LIMIT) * LIMIT,
    });
    older.clear();
    for (const r of rows.map(rowToRev)) if (r) older.set(r.identifier, r);
  } catch {
    /* the next refresh tries again */
  }
}

let olderInflight: Promise<boolean> | null = null;

/**
 * The next LIMIT of the week's Revs, older than those listed (only needed when the list was cut
 * by its limit). True when there may be more still.
 */
export function loadOlderRevs(): Promise<boolean> {
  if (olderInflight) return olderInflight;
  olderInflight = (async () => {
    const list = useRevs.getState().revs;
    const oldest = list.reduce((t, r) => Math.min(t, r.created), Date.now());
    const rows = await search({
      service: 'DOCUMENT',
      identifier: REV_PREFIX,
      prefix: true,
      description: 'rv1;v;',
      after: Math.floor(Date.now() - REV_WINDOW),
      before: oldest,
      includemetadata: true,
      reverse: true,
      limit: LIMIT,
    });
    for (const r of rows.map(rowToRev)) if (r) older.set(r.identifier, r);
    useRevs.setState((s) => ({ revs: merge(s.revs) }));
    return rows.length >= LIMIT;
  })().finally(() => {
    olderInflight = null;
  });
  return olderInflight;
}

/** Revs older than the week read at a time by the Revs feed. */
const PAST_PAGE = 20;

/**
 * Video Revs made before `before`, newest first, a page at a time: once the week's Revs are
 * watched, the Revs feed goes on with older ones. `next`: where the next page starts (null: the
 * node has nothing older).
 */
export async function searchPastRevs(
  before: number
): Promise<{ revs: Rev[]; next: number | null }> {
  const rows = await search({
    service: 'DOCUMENT',
    identifier: REV_PREFIX,
    prefix: true,
    description: 'rv1;v;',
    before: Math.floor(before),
    includemetadata: true,
    reverse: true,
    limit: PAST_PAGE,
  });
  const oldest = rows.reduce((t, r) => Math.min(t, r.created), before);
  return {
    revs: newestSetsFirst(
      rows.map(rowToRev).filter((r): r is Rev => Boolean(r))
    ),
    next: rows.length >= PAST_PAGE && oldest < before ? oldest : null,
  };
}

/**
 * The recent video Revs, newest first, without those of channels hidden in Settings; loads them
 * on first use. `error`: the last search failed (null once one answers), so an empty list is not
 * known to be empty.
 */
export function useRecentRevs(): {
  revs: Rev[];
  loaded: boolean;
  error: unknown;
} {
  const listed = useRevs((s) => s.revs);
  // Follows the account too: your own names never count as hidden.
  const hidden = useHiddenNames();
  // (A Rev found deleted leaves at once; the list itself lets go of it a moment later.)
  const keep = useKeep();
  const revs = useMemo(() => {
    const shown = withoutHidden(listed, hidden);
    return shown.every((r) => keep(r.name, r.identifier)) ? shown : shown.filter((r) => keep(r.name, r.identifier));
  }, [listed, hidden, keep]);
  const loaded = useRevs((s) => s.loadedAt > 0);
  const error = useRevs((s) => s.loadError);
  useEffect(() => {
    void refreshRevs();
    const t = window.setInterval(() => {
      if (!document.hidden) void refreshRevs();
    }, TTL);
    return () => window.clearInterval(t);
  }, []);
  return { revs, loaded, error };
}

const lower = (s: string) => s.toLowerCase();

// ---------------------------------------------------------------- hidden channels

/**
 * Without the Revs of channels hidden with "Hide this channel" (Settings), whatever the capitals
 * of their names; your own Revs always stay (lib/hiddenNames.ts). Unhiding a channel brings its
 * Revs back.
 */
export function withoutHidden<T extends { name: string }>(
  list: T[],
  hidden: readonly string[]
): T[] {
  if (!hidden.length) return list;
  return dropHidden(list, hiddenKeys(hidden, ownNames()), (r) => r.name);
}

/** The channel is hidden in Settings: its Revs show nowhere (never one of your own names). */
export const revChannelHidden = (
  name: string,
  hidden: readonly string[] = useSettings.getState().hidden
) => hidden.length > 0 && isHiddenName(hiddenKeys(hidden, ownNames()), name);

const ownNames = (): readonly string[] => currentSession()?.names ?? [];

/** Of one person's Revs the ones that play: the newest 10, oldest first, as in Torq. */
const playsOf = (theirs: Rev[]) => orderRevs(theirs, 'oldest').slice(-10);

/** One person's Revs of the last week that play (or those of another list). */
export function revsOf(name: string, list = useRevs.getState().revs): Rev[] {
  const n = lower(name);
  return playsOf(list.filter((r) => lower(r.name) === n));
}

const personCache = new Lru<string, Promise<Rev[]>>(100);
/** Someone's Revs when the shared list was cut by its limit. */
function searchRevsOf(name: string): Promise<Rev[]> {
  const k = lower(name);
  let p = personCache.get(k);
  if (!p) {
    p = search({
      service: 'DOCUMENT',
      identifier: REV_PREFIX,
      prefix: true,
      description: 'rv1;v;',
      name,
      exactmatchnames: true,
      after: Math.floor(Date.now() - REV_WINDOW),
      includemetadata: true,
      reverse: true,
      limit: 10,
    })
      .then((rows) =>
        rows
          .map(rowToRev)
          .filter((r): r is Rev => Boolean(r) && lower(r!.name) === k)
      )
      .catch(() => {
        personCache.delete(k);
        return [];
      });
    personCache.set(k, p);
  }
  return p;
}

/** All of a channel's video Revs, newest first, also from before the last week. */
export async function searchChannelRevs(name: string): Promise<Rev[]> {
  const rows = await search({
    service: 'DOCUMENT',
    identifier: REV_PREFIX,
    prefix: true,
    description: 'rv1;v;',
    name,
    exactmatchnames: true,
    includemetadata: true,
    reverse: true,
    limit: 0,
  });
  return rows
    .map(rowToRev)
    .filter((r): r is Rev => r !== null && lower(r.name) === lower(name));
}

let rings: { of: RevState; by: Map<string, RevRing> } | null = null;

/** Everyone's ring, worked out once each time the Revs or the watched ones change. */
function everyonesRings(s: RevState): Map<string, RevRing> {
  const was = rings?.of;
  if (was?.revs !== s.revs || was.past !== s.past || was.seen !== s.seen)
    rings = { of: s, by: ringsOf(s, playsOf) };
  return rings!.by;
}

/**
 * The ring around someone's picture: "new" when one of their Revs is unwatched, "seen" when all are
 * watched, none without Revs (or without a name).
 */
export function useRevRing(name: string | undefined): RevRing | undefined {
  const hidden = useChannelHidden(name);
  const who = hidden ? '' : lower(name ?? '');
  const ring = useRevs((s) => (who ? everyonesRings(s).get(who) : undefined));
  useEffect(() => {
    if (who) void refreshRevs();
  }, [who]);
  return ring;
}

export function markRevSeen(identifier: string): void {
  const { seen, revs, past } = useRevs.getState();
  if (seen[identifier]) return;
  const next = withSeen(seen, identifier, [...revs, ...past], Date.now());
  useRevs.setState({ seen: next });
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

// ---------------------------------------------------------------- viewer and composer state

interface ViewerState {
  open: boolean;
  /** The Revs it opens with. */
  list: Rev[];
  /** Where in `list` it opens. */
  index: number;
  /**
   * The Revs of everyone: person by person in the list's order, more people joining at the end as
   * their Revs are made ready. Else only the Revs of `list`, all by one channel.
   */
  feed: boolean;
  /** One channel's Revs from any time: each day's together, on to the newest. */
  days: boolean;
  /** Opens on the overview of all its Revs. */
  grid: boolean;
  /** What was pressed to open it: it grows from there. */
  from: RevSpot | null;
  /** A new number each time it opens. */
  seq: number;
}
const CLOSED = {
  open: false,
  list: [],
  index: 0,
  feed: false,
  days: false,
  grid: false,
  from: null,
};
export const useRevViewer = create<ViewerState>(() => ({ ...CLOSED, seq: 0 }));

const openViewer = (
  list: Rev[],
  index: number,
  {
    from,
    ...how
  }: Partial<Pick<ViewerState, 'feed' | 'days' | 'grid'>> & {
    from?: Element | null;
  }
) =>
  useRevViewer.setState((s) => ({
    ...CLOSED,
    ...how,
    open: true,
    list,
    index: Math.max(0, Math.min(index, list.length - 1)),
    from: pressedSpot(from),
    seq: s.seq + 1,
  }));

/**
 * These Revs only, from `index` (someone's Revs). `days`: Revs from any time, a day at a time.
 * `grid`: on the overview of them. `from`: what was pressed, when it does not take the focus.
 */
export function openRevViewer(
  list: Rev[],
  index = 0,
  how: { days?: boolean; grid?: boolean; from?: Element | null } = {}
): void {
  if (list.length) openViewer(list, index, how);
}

/**
 * Everyone's Revs, at `list[index]` (the Revs ready to watch now, in the row's order; empty: the
 * first one as soon as it is ready). More people join at the end as their Revs are made ready.
 */
export function openRevFeed(list: Rev[] = [], index = 0): void {
  openViewer(list, index, { feed: true });
}

export function closeRevViewer(): void {
  repliesAsked = null;
  useRevViewer.setState(CLOSED);
}

/** A Rev to show with its replies open, at one of them (a notification opened it). */
let repliesAsked: {
  identifier: string;
  focus?: string;
  write?: boolean;
  at: number;
} | null = null;
/** How long a request waits for its Rev to show. */
const ASK_KEEP = 60_000;

/**
 * Show this Rev's replies as it shows in the Revs (asked before they open), at `focus` (a reply's
 * identifier) when given, or with the cursor in the box (`write`).
 */
export function askRevReplies(
  revIdentifier: string,
  focus?: string,
  write = false
): void {
  repliesAsked = {
    identifier: revIdentifier,
    ...(focus ? { focus } : {}),
    ...(write ? { write } : {}),
    at: Date.now(),
  };
}

/** For the Revs as they open at this Rev: whether to show its replies (and at which one). */
export function revRepliesAsked(
  revIdentifier: string
): { focus?: string; write?: boolean } | null {
  const a = repliesAsked;
  if (!a || a.identifier !== revIdentifier || Date.now() - a.at >= ASK_KEEP)
    return null;
  return { focus: a.focus, write: a.write };
}

/** Once the Revs have opened: the same Rev opened again later plays without its replies. */
export function forgetRevRepliesAsk(): void {
  repliesAsked = null;
}

/**
 * Play someone's Revs from the first one not watched yet: this week's, or without any their latest
 * ones from before it, a day at a time. False when they have none. `from`: the picture pressed.
 */
export async function openUserRevs(
  name: string,
  from?: Element | null
): Promise<boolean> {
  if (revChannelHidden(name)) return false;
  const { cut, past } = useRevs.getState();
  let list = revsOf(name);
  const before = list.length ? [] : revsOf(name, past);
  // The week's list may lack some of theirs.
  if (cut || !(list.length || before.length)) {
    const more = await searchRevsOf(name);
    list = revsOf(name, [
      ...new Map(
        [...list, ...more].map((r) => [r.identifier, r] as const)
      ).values(),
    ]);
  }
  const days = !list.length;
  if (days) list = before;
  if (!list.length) return false;
  const seen = useRevs.getState().seen;
  const first = list.findIndex((r) => !seen[r.identifier]);
  openRevViewer(list, first < 0 ? 0 : first, { days, from });
  return true;
}

/** The composer; `posting` while a Rev is on its way (it must not be closed then). */
export const useQuickRev = create<{
  open: boolean;
  posting: boolean;
  /** It holds a video or words that are kept nowhere else: another page does not close it. */
  holding: boolean;
  /** Opened with a video picked in the publish window. */
  start: { file: File; caption: string } | null;
}>(() => ({
  open: false,
  posting: false,
  holding: false,
  start: null,
}));
export const openQuickRev = (start?: { file: File; caption: string }) =>
  useQuickRev.setState({ open: true, start: start ?? null });
export const closeQuickRev = () =>
  useQuickRev.setState({
    open: false,
    posting: false,
    holding: false,
    start: null,
  });

/** The OS or Q-Tube's own setting asks for less motion. */
export const revReducedMotion = () =>
  document.documentElement.dataset.motion === 'reduced' ||
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

// ---------------------------------------------------------------- files on the node

export const revPosterId = (r: { identifier: string }) => `${r.identifier}_p`;
export const revVideoId = (r: { identifier: string }) => `${r.identifier}_m`;

/**
 * Posters and drawings are asked for with ?async=true: the node answers 404 at once while it
 * fetches the file, so a picture is tried again a little later (never holding a connection
 * open). The address that worked is kept for later views, and every card or slide showing the
 * same picture hears about it at once.
 */
const imageUrls = new Map<string, string>();
const imageSubs = new Set<() => void>();
export function revImageSrc(
  name: string,
  identifier: string,
  attempt = 0
): string {
  const base = resourceUrl('IMAGE', name, identifier, { async: true });
  return attempt ? `${base}&try=${attempt}` : base;
}
export const revImageKnown = (identifier: string) =>
  imageUrls.get(identifier) ?? null;
export function revImageLoaded(identifier: string, url: string): void {
  if (imageUrls.get(identifier) === url) return;
  imageUrls.set(identifier, url);
  imageSubs.forEach((f) => f());
}
function forgetRevImage(identifier: string): void {
  if (imageUrls.delete(identifier)) imageSubs.forEach((f) => f());
}
export function onRevImages(cb: () => void): () => void {
  imageSubs.add(cb);
  return () => imageSubs.delete(cb);
}

const num = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, v))
    : d;
const isHex = (v: unknown): v is string =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isId = (v: unknown): v is string =>
  typeof v === 'string' && /^[\w.~!-]{1,64}$/.test(v);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T =>
  all.includes(v as T) ? (v as T) : d;

function readPlace(v: Record<string, unknown>) {
  return {
    x: num(v.x, -1080, 2160, 540),
    y: num(v.y, -1920, 3840, 960),
    scale: num(v.scale, 0.2, 8, 1),
    rotation: num(v.rotation, -180, 180, 0),
  };
}

function readLayers(v: unknown): RevLayer[] {
  if (!Array.isArray(v)) return [];
  const out: RevLayer[] = [];
  v.slice(0, 40).forEach((raw, i) => {
    const l = obj(raw);
    if (!l) return;
    const base = {
      id: typeof l.id === 'string' ? l.id : `layer-${i}`,
      z: Math.round(num(l.z, -1000, 1000, i)),
      ...readPlace(l),
    };
    if (l.type === 'text' && typeof l.text === 'string' && l.text.trim()) {
      out.push({
        ...base,
        type: 'text',
        text: l.text.slice(0, 500),
        style: oneOf(
          l.style,
          ['classic', 'strong', 'serif', 'mono', 'neon'] as const,
          'classic'
        ),
        color: isHex(l.color) ? l.color : '#ffffff',
        background: oneOf(
          l.background,
          ['none', 'solid', 'soft'] as const,
          'none'
        ),
        ...(isHex(l.backgroundColor)
          ? { backgroundColor: l.backgroundColor }
          : {}),
        align: oneOf(l.align, ['left', 'center', 'right'] as const, 'center'),
        size: num(l.size, 28, 200, 72),
      });
    } else if (
      l.type === 'emoji' &&
      typeof l.emoji === 'string' &&
      l.emoji.length <= 16
    ) {
      out.push({ ...base, type: 'emoji', emoji: l.emoji });
    } else if (
      l.type === 'mention' &&
      typeof l.name === 'string' &&
      l.name.length <= 40
    ) {
      out.push({ ...base, type: 'mention', name: l.name });
    }
  });
  return out.sort((a, b) => a.z - b.z);
}

/** Check a rev.json the way Torq does (only video Revs pass). */
export function readRevDoc(raw: unknown, name: string): RevDoc | null {
  const d = obj(raw);
  if (!d || d.version !== 1 || d.name !== name) return null;
  const m = obj(d.media);
  const p = obj(d.poster);
  if (!m || m.type !== 'video' || m.service !== 'VIDEO' || !isId(m.identifier))
    return null;
  if (!p || p.service !== 'IMAGE' || !isId(p.identifier)) return null;
  const w = num(m.width, 0, 20000, 0);
  const h = num(m.height, 0, 20000, 0);
  const ms = num(m.durationMs, 0, Infinity, 0);
  if (!w || !h || !ms || ms > REV_HARD_MAX_MS) return null;
  const f = obj(d.frame) ?? {};
  const drawing = obj(d.drawing);
  return {
    name,
    createdAt: num(d.createdAt, 0, Infinity, 0),
    media: {
      identifier: m.identifier,
      mimeType:
        typeof m.mimeType === 'string' && m.mimeType.startsWith('video/')
          ? m.mimeType
          : 'video/mp4',
      width: w,
      height: h,
      durationMs: Math.round(ms),
    },
    poster: {
      identifier: p.identifier,
      width: num(p.width, 1, 20000, POSTER.width),
      height: num(p.height, 1, 20000, POSTER.height),
    },
    frame: {
      background:
        f.background === 'blur' || isHex(f.background) ? f.background : 'blur',
      media: readPlace(obj(f.media) ?? {}),
    },
    ...(drawing?.service === 'IMAGE' && isId(drawing.identifier)
      ? { drawing: { identifier: drawing.identifier } }
      : {}),
    layers: readLayers(d.layers),
    ...(revLikeEmoji(d.likeEmoji) ? { likeEmoji: d.likeEmoji as string } : {}),
  };
}

/** What is kept of a Rev was read at or after this change of it (0: it was never edited). */
interface Kept<T> {
  value: T;
  updated: number;
}
const docs = new Lru<string, Kept<Promise<RevDoc | null>>>(200);
/** The ones read already, at hand without waiting for a promise. */
const docsNow = new Lru<string, Kept<RevDoc>>(200);
type RevKey = Pick<Rev, 'identifier' | 'updated'>;
/** A copy from before the Rev was edited is out of date. */
const current = <T>(kept: Kept<T> | undefined, r: RevKey): T | undefined =>
  kept && kept.updated >= (r.updated ?? 0) ? kept.value : undefined;
export const peekRevDoc = (r: RevKey): RevDoc | undefined =>
  current(docsNow.get(r.identifier), r);
/**
 * The Rev's rev.json (small; kept in memory and on this device until the Rev is edited).
 * `background`: read in the background lane (lib/core.ts), for Revs being made ready that
 * nobody is looking at yet.
 */
export function loadRevDoc(
  r: Rev,
  lane: Lane = 'page'
): Promise<RevDoc | null> {
  const kept = current(docs.get(r.identifier), r);
  if (kept) return kept;
  const updated = r.updated ?? 0;
  const p = (async () => {
    const key = `rev:${r.name}/${r.identifier}`;
    const stored = await idb.get<{ __updated?: number }>(key);
    const doc = stored ? readRevDoc(stored, r.name) : null;
    const storedAt = stored?.__updated ?? 0;
    if (doc && storedAt >= updated) {
      docsNow.set(r.identifier, { value: doc, updated: storedAt });
      return doc;
    }
    try {
      const text = await getText(
        resourceUrl('DOCUMENT', r.name, r.identifier),
        60_000,
        lane
      );
      if (text == null) throw new Error('The node does not have it.');
      // Deleted by its author (Torq publishes a one-byte placeholder over each of its files).
      if (isGoneText(text)) {
        markGone(r.name, r.identifier, Date.now(), 'rev');
        return null;
      }
      const raw = JSON.parse(text) as Record<string, unknown>;
      const fresh = readRevDoc(raw, r.name);
      if (fresh) {
        docsNow.set(r.identifier, { value: fresh, updated });
        void idb.set(key, { ...raw, __updated: updated });
        // An edit can bring another poster under the same name.
        if (updated) forgetRevImage(revPosterId(r));
      }
      return fresh;
    } catch (e) {
      // The edited one cannot be had right now: the one from before it still plays.
      if (!doc) throw e;
      docs.delete(r.identifier);
      return doc;
    }
  })().catch(() => {
    docs.delete(r.identifier);
    return null;
  });
  docs.set(r.identifier, { value: p, updated });
  return p;
}

/**
 * Have the node fetch the Rev's video; resolves true once it can be played. Reports progress
 * (0-100) while the node downloads it.
 */
export function waitForRevVideo(
  r: Rev,
  opts: { onProgress?: (pct: number) => void; signal?: AbortSignal } = {}
): Promise<boolean> {
  return waitForResource('VIDEO', r.name, revVideoId(r), {
    timeoutMs: 300_000,
    ...opts,
  });
}

const readyCache = new Lru<string, { at: number; ok: boolean }>(300);
/** Whether the node already has the video (for muted previews: never starts a download). */
export async function revVideoReady(r: Rev): Promise<boolean> {
  const hit = readyCache.get(r.identifier);
  if (hit && (hit.ok || Date.now() - hit.at < 60_000)) return hit.ok;
  const ok = await status('VIDEO', r.name, revVideoId(r), false)
    .then((s) => s.status === 'READY')
    .catch(() => false);
  readyCache.set(r.identifier, { at: Date.now(), ok });
  return ok;
}

export const revVideoSrc = (r: Rev) =>
  resourceUrl('VIDEO', r.name, revVideoId(r));

// ---------------------------------------------------------------- preparing a video

export interface PreparedRev {
  /**
   * The Rev's identifier, made once per chosen video: posting again after a failed or partly
   * failed post goes to the same Rev, so it is finished instead of posted twice.
   */
  identifier: string;
  /** The file as it will be published (renamed rev.mp4 / rev.webm). */
  file: File;
  mimeType: string;
  width: number;
  height: number;
  durationMs: number;
  frame: RevFrame;
  poster: Blob;
  posterUrl: string;
  videoUrl: string;
}

const CONTAINERS: Record<string, string> = {
  mkv: 'MKV',
  avi: 'AVI',
  wmv: 'WMV',
  asf: 'ASF',
  flv: 'FLV',
  mpg: 'MPEG',
  mpeg: 'MPEG',
  ts: 'MPEG-TS',
  m2ts: 'MPEG-TS',
  ogv: 'OGV',
  ogg: 'Ogg',
};

/** Torq's MIME rule: QuickTime, M4V and 3GP files publish as video/mp4. */
export function revMimeType(file: { type: string; name: string }): string {
  const t = file.type.split(';')[0].trim().toLowerCase();
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (t === 'video/webm') return 'video/webm';
  if (
    [
      'video/mp4',
      'video/quicktime',
      'video/x-quicktime',
      'video/x-m4v',
      'video/m4v',
      'video/3gpp',
    ].includes(t)
  )
    return 'video/mp4';
  if (ext === 'webm') return 'video/webm';
  if (['mp4', 'm4v', 'mov', 'qt', '3gp'].includes(ext)) return 'video/mp4';
  return t.startsWith('video/') ? t : 'video/mp4';
}

type Track = { '@type'?: string; Format?: string };
let mediaInfo: Promise<{
  analyze(file: File): Promise<Track[]>;
} | null> | null = null;
function loadMediaInfo() {
  if (!mediaInfo) {
    mediaInfo = import('mediainfo.js')
      .then(({ default: factory }) =>
        factory({
          format: 'object',
          locateFile: () => `${import.meta.env.BASE_URL}MediaInfoModule.wasm`,
        })
      )
      .then((mi) => ({
        analyze: async (file: File) => {
          const r = (await mi.analyzeData(
            file.size,
            async (size: number, offset: number) =>
              new Uint8Array(
                await file.slice(offset, offset + size).arrayBuffer()
              )
          )) as { media?: { track?: Track[] } } | null;
          return r?.media?.track ?? [];
        },
      }))
      .catch(() => null);
  }
  return mediaInfo;
}

/** Torq's codec rules: MP4 with H.264/VP9/AV1 and AAC/MP3/Opus/FLAC, or WebM with VP8/VP9/AV1. */
async function codecProblem(file: File): Promise<string | null> {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (CONTAINERS[ext])
    return `${CONTAINERS[ext]} files can't play in Qortal Hub. Save it as MP4 or WebM.`;
  const mi = await loadMediaInfo();
  if (!mi) return null;
  let tracks: Track[];
  try {
    tracks = await mi.analyze(file);
  } catch {
    return null;
  }
  const f = (t?: Track) => (t?.Format ?? '').trim().toLowerCase();
  const general = f(tracks.find((t) => t['@type'] === 'General'));
  const video = f(tracks.find((t) => t['@type'] === 'Video'));
  const audio = f(tracks.find((t) => t['@type'] === 'Audio'));
  if (!general && !video) return null;
  const box = ['mpeg-4', 'quicktime', '3gpp', 'dash'].includes(general)
    ? 'mp4'
    : general === 'webm'
      ? 'webm'
      : general
        ? 'other'
        : 'mp4';
  if (box === 'other')
    return `The ${general.toUpperCase()} container can't play in Qortal Hub. Save it as MP4 or WebM.`;
  if (!video) return 'This file has no video Qortal Hub can play.';
  if (/hevc|h\.?265/.test(video))
    return 'This video uses HEVC (H.265), which Qortal Hub cannot play. Export it as H.264 and try again.';
  const okVideo =
    box === 'webm' ? ['vp8', 'vp9', 'av1'] : ['avc', 'vp9', 'av1'];
  if (!okVideo.includes(video))
    return `This video's picture (${video.toUpperCase()}) can't play in Qortal Hub. Re-encode it as ${box === 'webm' ? 'VP9' : 'H.264'}.`;
  if (audio) {
    const a = /(^|[\s-])aac($|[\s-])/.test(audio)
      ? 'aac'
      : audio === 'mpeg audio'
        ? 'mp3'
        : audio.startsWith('opus')
          ? 'opus'
          : audio.startsWith('flac')
            ? 'flac'
            : audio.startsWith('vorbis')
              ? 'vorbis'
              : audio;
    const okAudio =
      box === 'webm' ? ['vorbis', 'opus'] : ['aac', 'mp3', 'opus', 'flac'];
    if (!okAudio.includes(a))
      return `This video's sound (${audio.toUpperCase()}) can't play in Qortal Hub. Re-encode it as ${box === 'webm' ? 'Opus' : 'AAC'}.`;
  }
  return null;
}

/**
 * Length and size of a video. A recorded WebM has no length in its header (`inHeader` false): it
 * reports one once asked for its end.
 */
function readVideo(url: string): Promise<{
  durationMs: number;
  width: number;
  height: number;
  inHeader: boolean;
}> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    let done = false;
    let inHeader = true;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const out = {
        durationMs: v.duration * 1000,
        width: v.videoWidth,
        height: v.videoHeight,
        inHeader,
      };
      v.removeAttribute('src');
      v.load();
      if (err) reject(err);
      else resolve(out);
    };
    const timer = window.setTimeout(
      () =>
        finish(new Error("This video couldn't be read. Try another video.")),
      15_000
    );
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.onerror = () =>
      finish(new Error("This video couldn't be read. Try another video."));
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) return finish();
      inHeader = false;
      v.ondurationchange = () => {
        if (Number.isFinite(v.duration)) finish();
      };
      v.currentTime = Number.MAX_SAFE_INTEGER;
    };
    v.src = url;
  });
}

/** A frame half a second in (or halfway, for very short clips), at most 1080 px. */
function captureStill(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    let done = false;
    const fail = () => new Error("This video's picture couldn't be read.");
    const finish = (err: Error | null, c?: HTMLCanvasElement) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      if (c) resolve(c);
      else reject(err ?? fail());
    };
    const timer = window.setTimeout(() => finish(fail()), 15_000);
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.onerror = () => finish(fail());
    v.onloadeddata = () => {
      v.onseeked = () => {
        try {
          const k = Math.min(
            1,
            1080 / (Math.max(v.videoWidth, v.videoHeight) || 1)
          );
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(v.videoWidth * k));
          c.height = Math.max(1, Math.round(v.videoHeight * k));
          const ctx = c.getContext('2d');
          if (!ctx) return finish(fail());
          ctx.drawImage(v, 0, 0, c.width, c.height);
          finish(null, c);
        } catch {
          finish(fail());
        }
      };
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.max(0.01, Math.min(0.5, d / 2));
    };
    v.src = url;
  });
}

const fit = (
  m: { width: number; height: number },
  box: { width: number; height: number },
  cover: boolean
) => {
  if (m.width <= 0 || m.height <= 0) return { ...box };
  const k = (cover ? Math.max : Math.min)(
    box.width / m.width,
    box.height / m.height
  );
  return { width: m.width * k, height: m.height * k };
};

/** Where the media starts on the 1080x1920 stage: centred, filling it when that crops little. */
export function defaultFrame(m: { width: number; height: number }): RevFrame {
  const contain = fit(m, STAGE, false);
  const cover = fit(m, STAGE, true);
  const k = contain.width > 0 ? cover.width / contain.width : 1;
  return {
    background: 'blur',
    media: { x: 540, y: 960, scale: k <= 1.25 ? k : 1, rotation: 0 },
  };
}

/** The media's box on the 1080x1920 stage before the frame's scale. */
export const stageBox = (m: { width: number; height: number }) =>
  fit(m, STAGE, false);

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const as = (type: string) =>
    new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
  return as('image/webp').then(async (b) => {
    if (b && b.type === 'image/webp') return b;
    const j = await as('image/jpeg');
    if (!j) throw new Error("The Rev's picture couldn't be made.");
    return j;
  });
}

/** Torq's poster: the blurred picture behind, the framed picture on top, 360x640. */
async function makePoster(
  still: HTMLCanvasElement,
  media: { width: number; height: number },
  frame: RevFrame
): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = POSTER.width;
  c.height = POSTER.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error("The Rev's picture couldn't be made.");
  if (frame.background === 'blur') {
    const tiny = document.createElement('canvas');
    tiny.width = 9;
    tiny.height = 16;
    const t = tiny.getContext('2d');
    if (t) {
      const box = { width: 9, height: 16 };
      const f = fit(media, box, true);
      t.drawImage(
        still,
        (box.width - f.width) / 2,
        (box.height - f.height) / 2,
        f.width,
        f.height
      );
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, 0, 0, c.width, c.height);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.fillRect(0, 0, c.width, c.height);
    }
  } else {
    ctx.fillStyle = frame.background;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  const k = POSTER.width / STAGE.width;
  const box = stageBox(media);
  const { x, y, scale, rotation } = frame.media;
  ctx.save();
  ctx.translate(x * k, y * k);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(scale, scale);
  const w = box.width * k;
  const h = box.height * k;
  ctx.drawImage(still, -w / 2, -h / 2, w, h);
  ctx.restore();
  return toBlob(c, 0.78);
}

/**
 * A WebM recorded in a browser, with the length measured here written into its header, so every
 * player (Torq's too) knows it from the start. Null: it could not be done (the video is posted as
 * it was). The result is read back first: the same length, now from the header, and a picture.
 */
async function withLengthInHeader(
  file: File,
  durationMs: number
): Promise<{ file: File; url: string } | null> {
  const out = await withWebmLength(file, durationMs).catch(() => null);
  if (!out || out.size > REV_MAX_BYTES) return null;
  const url = URL.createObjectURL(out);
  try {
    const m = await readVideo(url);
    if (
      m.inHeader &&
      Math.abs(m.durationMs - durationMs) < 1000 &&
      m.width > 0 &&
      m.height > 0
    )
      return { file: out, url };
  } catch {
    /* it could not be read back: the video goes as it was */
  }
  URL.revokeObjectURL(url);
  return null;
}

/** Check a picked or recorded video and make its poster; throws a readable error. */
export async function prepareRevVideo(input: File): Promise<PreparedRev> {
  if (!input.size) throw new Error('This file is empty.');
  if (input.type && !input.type.startsWith('video/'))
    throw new Error('This is not a video file.');
  const problem = await codecProblem(input);
  if (problem) throw new Error(problem);
  const mimeType = revMimeType(input);
  const ext = mimeType === 'video/webm' ? 'webm' : 'mp4';
  let file =
    input.name === `rev.${ext}` && input.type === mimeType
      ? input
      : new File([input], `rev.${ext}`, {
          type: mimeType,
          lastModified: input.lastModified,
        });
  let videoUrl = URL.createObjectURL(file);
  try {
    const meta = await readVideo(videoUrl);
    const tooMuch = revVideoProblem({
      durationMs: meta.durationMs,
      size: file.size,
    });
    if (tooMuch) throw new Error(tooMuch);
    if (!meta.width || !meta.height)
      throw new Error("This video's picture couldn't be read.");
    if (mimeType === 'video/webm' && !meta.inHeader) {
      const known = await withLengthInHeader(file, meta.durationMs);
      if (known) {
        URL.revokeObjectURL(videoUrl);
        file = known.file;
        videoUrl = known.url;
      }
    }
    const media = { width: meta.width, height: meta.height };
    const frame = defaultFrame(media);
    const still = await captureStill(videoUrl);
    const poster = await makePoster(still, media, frame);
    return {
      identifier: newRevId(),
      file,
      mimeType,
      ...media,
      durationMs: Math.round(meta.durationMs),
      frame,
      poster,
      posterUrl: URL.createObjectURL(poster),
      videoUrl,
    };
  } catch (e) {
    URL.revokeObjectURL(videoUrl);
    throw e;
  }
}

export function releasePrepared(p: PreparedRev | null | undefined): void {
  if (!p) return;
  URL.revokeObjectURL(p.videoUrl);
  URL.revokeObjectURL(p.posterUrl);
}

/** "5 min", "3 h", "2 d": short enough for a narrow card. */
export function revAgo(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

// ---------------------------------------------------------------- publishing

let layerSeq = 0;
/** A caption as Torq's text layer: lower third, on a soft dark band so any video keeps it readable. */
export function captionLayer(text: string, id?: string): RevTextLayer | null {
  const t = Array.from(text.replace(/\r\n?/g, '\n'))
    .filter((c) => {
      const n = c.codePointAt(0)!;
      return (
        c === '\n' ||
        !(
          n < 32 ||
          n === 127 ||
          (n >= 8234 && n <= 8238) ||
          (n >= 8294 && n <= 8297)
        )
      );
    })
    .slice(0, 500)
    .join('')
    .trim();
  if (!t) return null;
  if (!id) layerSeq += 1;
  return {
    id: id ?? `t${Date.now().toString(36)}${layerSeq}`,
    z: 1,
    x: 540,
    y: 1380,
    scale: 1,
    rotation: 0,
    type: 'text',
    text: t,
    style: 'classic',
    color: '#ffffff',
    background: 'soft',
    align: 'center',
    size: 64,
  };
}

const validName = (n: string) =>
  n.trim().length > 0 &&
  n.length <= 40 &&
  n === n.trim() &&
  !Array.from(n).some((c) => {
    const x = c.codePointAt(0)!;
    return (
      x < 32 ||
      x === 127 ||
      (x >= 8234 && x <= 8238) ||
      (x >= 8294 && x <= 8297) ||
      c === '<' ||
      c === '>'
    );
  });

/** @name and @{name} in the text layers, as Torq collects them (at most 20). */
export function revMentions(layers: RevLayer[]): string[] {
  const found: string[] = [];
  const re = /@\{([^}]+)\}|(?:^|\s)@([a-zA-Z0-9_-]+)(?=\s|$)/g;
  for (const l of layers) {
    if (l.type === 'mention') found.push(l.name);
    else if (l.type === 'text')
      for (const m of l.text.matchAll(re)) {
        const n = (m[1] ?? m[2] ?? '').trim();
        if (n) found.push(n);
      }
  }
  const out: string[] = [];
  for (const n of found)
    if (validName(n) && !out.some((o) => lower(o) === lower(n))) {
      out.push(n);
      if (out.length >= 20) break;
    }
  return out;
}

/** #tags in the text layers, first spelling kept. */
export function revHashtags(layers: RevLayer[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of layers)
    if (l.type === 'text')
      for (const m of l.text.matchAll(/(?:^|\s)(#\w+)/g)) {
        const k = m[1].toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          out.push(m[1]);
        }
      }
  return out;
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

/** The metadata description Torq searches by: "rv1;v;<ms>", mention hashes, then tags (240 bytes). */
export async function revDescription(
  durationMs: number,
  mentions: string[],
  tags: string[]
): Promise<string> {
  let head = ['rv1', 'v', Math.max(0, Math.round(durationMs))].join(';');
  for (const n of mentions) {
    const next = `${head},~@${torqHash(n, 14)}~`;
    if (bytesOf(next) > 240) break;
    head = next;
  }
  const kept: string[] = [];
  const keys = new Set<string>();
  for (const raw of tags) {
    const t = raw.trim().slice(0, 70);
    if (!t || keys.has(t.toLowerCase())) continue;
    const list = [...kept, t]
      .map((x) => `~${x.trim().toLowerCase()}~`)
      .join(',');
    if (bytesOf(`${list},${head}`) > 240) break;
    keys.add(t.toLowerCase());
    kept.push(t);
  }
  const tagPart = kept.map((x) => `~${x.trim().toLowerCase()}~`).join(',');
  return tagPart ? `${head},${tagPart}` : head;
}

/** A new Rev identifier, as Torq makes them. */
export const newRevId = () => `${REV_PREFIX}${randomSuffix(15)}-v1`;

export interface RevPublish {
  name: string;
  identifier: string;
  document: Record<string, unknown>;
  description: string;
  resources: Record<string, unknown>[];
}

/**
 * Everything one Rev publishes, in Torq's order: video, poster, then the rev.json. The prepared
 * video's identifier is used, so a second try fills in the same Rev.
 */
export async function buildRev(
  name: string,
  prepared: PreparedRev,
  caption = '',
  now = Date.now()
): Promise<RevPublish> {
  const identifier = isRevId(prepared.identifier)
    ? prepared.identifier
    : newRevId();
  const layer = captionLayer(caption);
  const layers: RevLayer[] = layer ? [layer] : [];
  const mentions = revMentions(layers);
  const document = {
    version: 1,
    name,
    createdAt: now,
    media: {
      type: 'video',
      service: 'VIDEO',
      identifier: revVideoId({ identifier }),
      mimeType: prepared.mimeType,
      width: Math.round(prepared.width),
      height: Math.round(prepared.height),
      durationMs: prepared.durationMs,
    },
    poster: {
      service: 'IMAGE',
      identifier: revPosterId({ identifier }),
      width: POSTER.width,
      height: POSTER.height,
    },
    frame: prepared.frame,
    durationMs: prepared.durationMs,
    layers,
    mentions,
  };
  const description = await revDescription(
    prepared.durationMs,
    mentions,
    revHashtags(layers)
  );
  const posterName = `rev-poster.${prepared.poster.type === 'image/webp' ? 'webp' : 'jpg'}`;
  const posterType = prepared.poster.type || 'image/jpeg';
  const resources = [
    {
      name,
      service: 'VIDEO',
      identifier: revVideoId({ identifier }),
      file: prepared.file,
      title: 'Rev',
      filename: prepared.file.name,
    },
    {
      name,
      service: 'IMAGE',
      identifier: revPosterId({ identifier }),
      file: new File([prepared.poster], posterName, { type: posterType }),
      title: 'Rev',
      filename: posterName,
    },
    {
      name,
      service: 'DOCUMENT',
      identifier,
      base64: toBase64(JSON.stringify(document)),
      title: 'Rev',
      description,
      filename: 'rev.json',
    },
  ];
  return { name, identifier, document, description, resources };
}

/** The name Revs are posted under: the account's primary name, as in Torq. */
export function revAuthor(): string | null {
  const s = currentSession();
  return s?.primaryName || s?.names[0] || null;
}

/**
 * Whether a failed request may have sent some of its files: the answer names fewer failed ones
 * than there were, or no answer came in time.
 */
export function partlySent(err: unknown, files: number): boolean {
  const failed = (
    err as { error?: { unsuccessfulPublishes?: unknown } | null } | null
  )?.error?.unsuccessfulPublishes;
  if (Array.isArray(failed)) return failed.length > 0 && failed.length < files;
  return /timed? ?out/i.test(errorText(err));
}

/**
 * Publish a video Rev exactly as Torq does (one request, approved once in Qortal Hub or GO).
 * It shows in Torq's Revs and on Q-Tube's home at once. Qortal Hub and GO go on with the other
 * files when one fails and then report the failure; posting the same PreparedRev again sends
 * all of it under the same identifier, which completes that Rev rather than adding a second.
 */
export async function publishRev(
  file: File | PreparedRev,
  caption = '',
  /** One of the account's names; the primary name when left out. */
  as?: string
): Promise<{ name: string; identifier: string }> {
  const s = currentSession();
  if (as && !s?.names.includes(as))
    throw new Error(`“${as}” is not one of your names.`);
  const name = as || revAuthor();
  if (!name) throw new Error(noNameText('Your account needs a Qortal name to post a Rev.'));
  const prepared = file instanceof File ? await prepareRevVideo(file) : file;
  const rev = await buildRev(name, prepared, caption);
  try {
    await qr({
      action: 'PUBLISH_MULTIPLE_QDN_RESOURCES',
      resources: rev.resources,
    });
  } catch (e) {
    // Some of it may be on the network now: the composer says that posting again finishes it.
    if (e && typeof e === 'object' && partlySent(e, rev.resources.length))
      (e as { revSent?: boolean }).revSent = true;
    throw e;
  }
  const row: Rev = {
    name,
    identifier: rev.identifier,
    created: Date.now(),
    durationMs: prepared.durationMs,
  };
  posted.set(row.identifier, row);
  forgetRevImage(revPosterId(row));
  const doc = readRevDoc(rev.document, name);
  docs.set(row.identifier, { value: Promise.resolve(doc), updated: 0 });
  if (doc) docsNow.set(row.identifier, { value: doc, updated: 0 });
  void idb.set(`rev:${name}/${row.identifier}`, rev.document);
  useRevs.setState((s) => ({ revs: merge(s.revs) }));
  if (file instanceof File) releasePrepared(prepared);
  return { name, identifier: rev.identifier };
}
