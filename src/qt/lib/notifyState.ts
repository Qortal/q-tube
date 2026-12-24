// Notifications: what is kept per account on this device, and what has been read. The part the
// app needs from the start (the bell's count); notifyRules.ts adds what a row means, which is
// loaded only with a check or the page.

export type NoteKind = 'like' | 'superlike' | 'comment' | 'reply' | 'mention';
export const NOTE_KINDS: NoteKind[] = [
  'like',
  'superlike',
  'comment',
  'reply',
  'mention',
];

/**
 * What a note is about: one of the account's videos (movies are videos), titles (PLAYLIST) or
 * Revs; for an answer or a mention, also someone else's.
 */
export interface Target {
  type: 'video' | 'title' | 'rev';
  service: 'DOCUMENT' | 'PLAYLIST';
  /** Its publisher, as the node lists the name. */
  name: string;
  identifier: string;
  created: number;
  /** Revs: a video Rev (true), a photo Rev (false), not known (undefined). */
  video?: boolean;
  durationMs?: number;
}

export interface Note {
  /** `service/name/identifier` of the row it is about. */
  key: string;
  kind: NoteKind;
  /** Who did it. */
  who: string;
  /** Which of the account's names it is for. */
  to: string;
  /** When it was published (the node's time). */
  at: number;
  /** When this device found it: unread while it is after what was read. */
  found: number;
  /** Null: it could not be told, or it is gone. */
  on: Target | null;
  /** A reply: what of the account's it answers. */
  parent?: 'comment' | 'superlike' | 'revReply';
  text?: string;
  qort?: number;
  /** The comment or Super Like to open the page at. */
  focus?: string;
  /** An older comment's key (`qc_v1_qtube_<hash>_`) whose video is looked up when it is shown. */
  older?: string;
  /** A comment or reply that also names the account with @: shown while Mentions is on too. */
  mention?: true;
}

export type SourceId = 'likes' | 'blog' | 'tqc1' | 'revLikes' | 'revReplies';

/** A search row as far as it is kept. */
export interface SlimRow {
  service: string;
  name: string;
  identifier: string;
  size: number;
  created: number;
  updated?: number;
  metadata?: { description?: string };
}

export const slimRow = (r: SlimRow): SlimRow => ({
  service: r.service,
  name: r.name,
  identifier: r.identifier,
  size: r.size,
  created: r.created,
  ...(r.updated ? { updated: r.updated } : {}),
  ...(r.metadata?.description
    ? { metadata: { description: r.metadata.description } }
    : {}),
});

export const rowKey = (r: {
  service: string;
  name: string;
  identifier: string;
}) => `${r.service}/${r.name}/${r.identifier}`;

const lower = (s: string) => s.toLowerCase();
const DAY = 24 * 3_600_000;
/** Rows can be listed this long after they were made. */
export const LATE = 15 * 60_000;

/**
 * A photo Rev: Q-Tube does not show them, so nothing about them is a note here (Torq shows them,
 * and tells about them). One whose description the node does not have yet does not say what it is
 * (no `video`): what is about it waits until it does.
 */
export const photoRev = (t: Target | null | undefined): boolean =>
  t?.type === 'rev' && t.video === false;

/** Which kinds are on in Settings. */
export type KindsOn = Record<NoteKind, boolean>;

// ---------------------------------------------------------------- what is kept

export interface Pending {
  source: SourceId;
  row: SlimRow;
  found: number;
  /** When it was first tried. */
  since: number;
}

/** Kept per account on this device. */
export interface NotifyState {
  v: 1;
  /** Newest first. */
  notes: Note[];
  /** Lower-case name → read up to (compared with Note.found). */
  readAt: Record<string, number>;
  /** Read one by one after readAt. */
  opened: string[];
  /** The newest row each source gave (the node's time). */
  cursor: Partial<Record<SourceId, number>>;
  /** Every row handled (noted or passed over) → when it was made. */
  done: Record<string, number>;
  /** Rows to try again next time (the node did not answer). */
  pending: Pending[];
  /** Lower-case names watched so far. */
  names: string[];
  /** MyKeys.newest of the last check. */
  targetsUpTo: number;
  lastCheck: number | null;
  /** The last check could not search. */
  failed?: boolean;
}

export const emptyState = (): NotifyState => ({
  v: 1,
  notes: [],
  readAt: {},
  opened: [],
  cursor: {},
  done: {},
  pending: [],
  names: [],
  targetsUpTo: 0,
  lastCheck: null,
});

export const NOTES_MAX = 300;
const NOTES_DAYS = 30 * DAY;
const DONE_DAYS = 8 * DAY;
const PENDING_FOR = DAY;
const PENDING_MAX = 50;

/**
 * After what was read. "Mark all read" covers everything made before it, also what a check finds
 * only afterwards (the first one of a visit ends well after the page shows, and brings what came
 * since the last visit). Only a row made just before it, and found after it, is still new: it was
 * not listed yet.
 */
const afterRead = (s: NotifyState, n: Note): boolean => {
  const read = s.readAt[lower(n.to)] ?? 0;
  return n.found > read && n.at > read - LATE;
};

export const isUnread = (s: NotifyState, n: Note): boolean =>
  afterRead(s, n) && !s.opened.includes(n.key);

/**
 * The notes a person sees: kinds that are on, not about a photo Rev, not from hidden channels, not
 * about anything of theirs (a hidden channel's videos, titles and Revs show nowhere: an answer to
 * you under one of them leaves too) and not about a video, Rev or title its publisher deleted
 * (`gone`), whatever the capitals of the names. `hidden` never holds your own names. An older
 * comment's note names its video only once it was looked up (`targetOf`).
 */
export const shownNotes = (
  s: NotifyState,
  on: KindsOn,
  hidden: readonly string[],
  gone?: (t: Target) => boolean,
  targetOf?: (n: Note) => Target | null | undefined
): Note[] => {
  const hide = new Set(hidden.map(lower));
  return s.notes.filter((n) => {
    const about = n.on ?? targetOf?.(n);
    return (
      (on[n.kind] || (n.mention && on.mention)) &&
      // Only what is about a Rev known to be a video.
      !(about?.type === 'rev' && !about.video) &&
      !hide.has(lower(n.who)) &&
      !(about && hide.has(lower(about.name))) &&
      !(about && gone?.(about))
    );
  });
};

export const unreadCount = (
  s: NotifyState,
  on: KindsOn,
  hidden: readonly string[],
  gone?: (t: Target) => boolean,
  targetOf?: (n: Note) => Target | null | undefined
): number =>
  shownNotes(s, on, hidden, gone, targetOf).filter((n) => isUnread(s, n))
    .length;

/** Everything read now, for every name. */
export function markAll(
  s: NotifyState,
  names: string[],
  now: number
): NotifyState {
  const readAt = { ...s.readAt };
  for (const n of [...names.map(lower), ...s.notes.map((x) => lower(x.to))])
    readAt[n] = Math.max(readAt[n] ?? 0, now);
  return { ...s, readAt, opened: [] };
}

/** A "Mark all read" made at `at` that this copy may not have: everything before it is read. */
export function readUpTo(s: NotifyState, at: number): NotifyState {
  const behind = Object.entries(s.readAt).filter(([, t]) => t < at);
  return behind.length
    ? {
        ...s,
        readAt: {
          ...s.readAt,
          ...Object.fromEntries(behind.map(([n]) => [n, at])),
        },
      }
    : s;
}

export function markOpened(s: NotifyState, keys: string[]): NotifyState {
  const add = keys.filter((k) => !s.opened.includes(k));
  return add.length ? { ...s, opened: [...s.opened, ...add] } : s;
}

/** Newest first, one per key, at most 300 and none older than 30 days. */
export function mergeNotes(a: Note[], b: Note[], now: number): Note[] {
  const by = new Map<string, Note>();
  for (const n of [...a, ...b]) {
    const had = by.get(n.key);
    // Another tab's copy of the same note: it counts from when it was found first.
    if (!had) by.set(n.key, n);
    else if (n.found < had.found) by.set(n.key, { ...had, found: n.found });
  }
  return [...by.values()]
    .filter((n) => now - n.at <= NOTES_DAYS)
    .sort((x, y) => y.at - x.at || (x.key < y.key ? -1 : 1))
    .slice(0, NOTES_MAX);
}

/** Drops what is no longer needed. */
export function prune(s: NotifyState, now: number): NotifyState {
  const notes = mergeNotes(s.notes, [], now);
  const done = Object.fromEntries(
    Object.entries(s.done).filter(([, at]) => now - at <= DONE_DAYS)
  );
  const keep = new Set(notes.map((n) => n.key));
  const pending = s.pending
    .filter((p) => now - p.since <= PENDING_FOR && !keep.has(rowKey(p.row)))
    .slice(-PENDING_MAX);
  // Given up: never tried again.
  for (const p of s.pending)
    if (now - p.since > PENDING_FOR) done[rowKey(p.row)] = p.row.created;
  const byKey = new Map(notes.map((n) => [n.key, n]));
  const opened = s.opened.filter((k) => {
    const n = byKey.get(k);
    return n && afterRead(s, n);
  });
  return { ...s, notes, done, pending, opened };
}

/** Two copies of the state (another tab saved meanwhile): nothing of either is lost. */
export function mergeStates(
  a: NotifyState,
  b: NotifyState,
  now: number
): NotifyState {
  const readAt = { ...a.readAt };
  for (const [n, t] of Object.entries(b.readAt))
    readAt[n] = Math.max(readAt[n] ?? 0, t);
  const cursor = { ...a.cursor };
  for (const [k, t] of Object.entries(b.cursor) as [SourceId, number][])
    cursor[k] = Math.max(cursor[k] ?? 0, t);
  const pending = new Map<string, Pending>();
  for (const p of [...a.pending, ...b.pending]) {
    const had = pending.get(rowKey(p.row));
    if (!had || p.since < had.since) pending.set(rowKey(p.row), p);
  }
  const done = { ...a.done, ...b.done };
  return prune(
    {
      v: 1,
      notes: mergeNotes(a.notes, b.notes, now),
      readAt,
      opened: [...new Set([...a.opened, ...b.opened])],
      cursor,
      done,
      pending: [...pending.values()].filter((p) => !(rowKey(p.row) in done)),
      names: [...new Set([...a.names, ...b.names])],
      targetsUpTo: Math.max(a.targetsUpTo, b.targetsUpTo),
      lastCheck: Math.max(a.lastCheck ?? 0, b.lastCheck ?? 0) || null,
      failed: (b.lastCheck ?? 0) >= (a.lastCheck ?? 0) ? b.failed : a.failed,
    },
    now
  );
}

/** What one check found. */
export interface CheckResult {
  notes: Note[];
  done: Record<string, number>;
  pending: Pending[];
  /** Rows of `pending` that were tried again and settled (noted or passed over). */
  settled: string[];
  cursor: Partial<Record<SourceId, number>>;
  names: string[];
  targetsUpTo: number;
  at: number;
  /** No search could be made. */
  failed: boolean;
  /** Every source was searched (false: a catch-up is done again next time). */
  complete?: boolean;
}

/**
 * Puts a check's findings into the state. Names watched for the first time count as read until a
 * day ago: their last day is new, the week before it is there but read. What the check found new
 * counts as found when it is put in (`now`), so a "Mark all read" made while it ran does not cover
 * what was made only just before it (`afterRead`).
 */
export function applyCheck(
  s: NotifyState,
  r: CheckResult,
  now = r.at
): NotifyState {
  const found = r.notes.map((n) =>
    n.found >= r.at && n.found < now ? { ...n, found: now } : n
  );
  const readAt = { ...s.readAt };
  for (const n of r.names.map(lower))
    if (!s.names.includes(n) && readAt[n] === undefined) readAt[n] = r.at - DAY;
  const cursor = { ...s.cursor };
  for (const [k, t] of Object.entries(r.cursor) as [SourceId, number][])
    cursor[k] = Math.max(cursor[k] ?? 0, t);
  const settled = new Set(r.settled);
  const pending = new Map(
    s.pending
      .filter((p) => !settled.has(rowKey(p.row)))
      .map((p) => [rowKey(p.row), p])
  );
  for (const p of r.pending)
    if (!pending.has(rowKey(p.row))) pending.set(rowKey(p.row), p);
  return prune(
    {
      ...s,
      notes: mergeNotes(s.notes, found, r.at),
      readAt,
      cursor,
      done: { ...s.done, ...r.done },
      pending: [...pending.values()],
      names:
        r.complete === false
          ? s.names
          : [...new Set([...s.names, ...r.names.map(lower)])],
      targetsUpTo: Math.max(s.targetsUpTo, r.targetsUpTo),
      lastCheck: r.at,
      failed: r.failed,
    },
    r.at
  );
}
