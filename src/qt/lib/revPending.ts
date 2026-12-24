// Double-tap likes and quick reactions on Revs wait on this device, per name, and are saved
// together with one approval when the Revs viewer closes (as Torq does with its own queue; this
// is Q-Tube's, under its own key). Declined or failed ones keep waiting until saved or
// discarded. Each reaction gets its identifier when it is queued, so saving it again (after a
// failure, or from another tab) publishes the same reply instead of a second one. What is kept
// is checked again when read: other apps on the same node share this storage, and only Rev likes
// and Torq's quick reactions to Revs may come out of it.
// Nothing here touches React or the node (scripts/test-revsocial.mjs tests it).
import {
  cleanReplyText,
  isRevId,
  isRevReplyIdOf,
  isTorqName,
  LIKED64,
  newRevReplyId,
  QUICK_REACTIONS,
  revLikeEmoji,
  revLikeId,
  revReplyResource,
  type RevRef,
} from './revSocialFormat.ts';
import { REV_PENDING_KEY } from './revPendingKey.ts';

export { REV_PENDING_KEY };

export interface PendingLike {
  revName: string;
  /** When it was tapped. */
  at: number;
  /** The Rev's own like emoji, for the summary. */
  emoji?: string;
}

export interface PendingReaction {
  /** This queue's own id. */
  id: string;
  /** The reply it publishes as. */
  identifier: string;
  revIdentifier: string;
  revName: string;
  emoji: string;
  /** When it was tapped: the reply's createdAt, even when it is saved later. */
  at: number;
}

export interface PendingSet {
  /** By Rev identifier. */
  likes: Record<string, PendingLike>;
  reactions: PendingReaction[];
}

type Store = Record<string, PendingSet>;

const EMPTY: PendingSet = Object.freeze({
  likes: Object.freeze({}),
  reactions: Object.freeze([]) as unknown as PendingReaction[],
}) as PendingSet;

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

const isQuick = (emoji: unknown) =>
  (QUICK_REACTIONS as readonly unknown[]).includes(emoji);

/**
 * A reaction `name` can publish: one of Torq's quick reactions, as a reply of that very Rev
 * (its identifier as Torq makes it), with names Torq shows.
 */
function reactionOk(
  name: string,
  r: Partial<PendingReaction> | null | undefined
): r is PendingReaction {
  return Boolean(
    r &&
    isTorqName(name) &&
    str(r.id) &&
    isRevId(r.revIdentifier) &&
    isRevReplyIdOf(r.identifier, r.revIdentifier) &&
    isTorqName(r.revName) &&
    isQuick(r.emoji) &&
    num(r.at)
  );
}

/** What was kept for `name`, with anything malformed or not a Rev like or reaction left out. */
function readSet(name: string, v: unknown): PendingSet | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const raw = v as { likes?: unknown; reactions?: unknown };
  const likes: Record<string, PendingLike> = {};
  if (raw.likes && typeof raw.likes === 'object' && !Array.isArray(raw.likes))
    for (const [id, l] of Object.entries(
      raw.likes as Record<string, unknown>
    )) {
      const x = l as Partial<PendingLike> | null;
      if (!isRevId(id) || !x || !str(x.revName) || !num(x.at)) continue;
      const emoji = revLikeEmoji(x.emoji);
      likes[id] = { revName: x.revName, at: x.at, ...(emoji ? { emoji } : {}) };
    }
  const reactions: PendingReaction[] = [];
  if (Array.isArray(raw.reactions))
    for (const r of raw.reactions as (Partial<PendingReaction> | null)[]) {
      if (reactionOk(name, r) && !reactions.some((o) => o.id === r.id))
        reactions.push({
          id: r.id,
          identifier: r.identifier,
          revIdentifier: r.revIdentifier,
          revName: r.revName,
          emoji: r.emoji,
          at: r.at,
        });
    }
  return Object.keys(likes).length || reactions.length
    ? { likes, reactions }
    : null;
}

const storage = (): Storage | null => {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
};

function readStore(): Store {
  try {
    const v = JSON.parse(storage()?.getItem(REV_PENDING_KEY) || '{}');
    const out: Store = {};
    if (v && typeof v === 'object' && !Array.isArray(v))
      for (const [name, set] of Object.entries(v)) {
        const s = str(name) ? readSet(name, set) : null;
        if (s) out[name] = s;
      }
    return out;
  } catch {
    return {};
  }
}

/** What is kept here, if storage is blocked (it then lasts until Q-Tube is reloaded). */
let fallback: Store | null = null;
let version = 0;
const subs = new Set<() => void>();
const views = new Map<string, { version: number; set: PendingSet }>();

function load(): Store {
  return fallback ?? readStore();
}

function save(next: Store): void {
  const s = storage();
  try {
    if (!s) throw new Error('no storage');
    if (Object.keys(next).length)
      s.setItem(REV_PENDING_KEY, JSON.stringify(next));
    else s.removeItem(REV_PENDING_KEY);
    fallback = null;
  } catch {
    fallback = next;
  }
  changed();
}

function changed(): void {
  version += 1;
  views.clear();
  subs.forEach((f) => f());
}

/** Told when anything waiting changes (here or in another tab). */
export function onRevPending(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}
export const revPendingVersion = () => version;

if (
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function'
)
  window.addEventListener('storage', (e) => {
    if (e.key === REV_PENDING_KEY || e.key === null) changed();
  });

/** What waits for one name (the same object until something changes). */
export function pendingOf(name: string | null | undefined): PendingSet {
  if (!name) return EMPTY;
  const hit = views.get(name);
  if (hit && hit.version === version) return hit.set;
  const set = load()[name] ?? EMPTY;
  views.set(name, { version, set });
  return set;
}

export const pendingCount = (set: PendingSet) =>
  Object.keys(set.likes).length + set.reactions.length;

/** The names something waits for. */
export const pendingNames = () => Object.keys(load());

function update(name: string, f: (set: PendingSet) => PendingSet): void {
  const all = load();
  const next = f(all[name] ?? { likes: {}, reactions: [] });
  const out = { ...all };
  if (pendingCount(next)) out[name] = next;
  else delete out[name];
  save(out);
}

/** Names that queued something since the viewer last asked (consumeQueued…). */
const queuedNow = new Set<string>();

/** Whether `name` queued something since the last call, and forget it. */
export function consumeQueuedThisVisit(
  name: string | null | undefined
): boolean {
  if (!name) return false;
  const had = queuedNow.delete(name);
  return had && pendingCount(pendingOf(name)) > 0;
}

/**
 * The names that queued something since the viewer last asked and still have something waiting
 * (the reply box can switch names while it is open), and forget them all.
 */
export function consumeQueuedNames(): string[] {
  const names = [...queuedNow].filter((n) => pendingCount(pendingOf(n)) > 0);
  queuedNow.clear();
  return names;
}

/** Queue a like; false when one already waits for this Rev (or it is not a Rev). */
export function queueRevLike(
  name: string,
  rev: RevRef & { likeEmoji?: string },
  now = Date.now()
): boolean {
  if (!isRevId(rev.identifier) || !str(rev.name)) return false;
  if (pendingOf(name).likes[rev.identifier]) return false;
  const emoji = revLikeEmoji(rev.likeEmoji);
  update(name, (s) => ({
    ...s,
    likes: {
      ...s.likes,
      [rev.identifier]: {
        revName: rev.name,
        at: now,
        ...(emoji ? { emoji } : {}),
      },
    },
  }));
  queuedNow.add(name);
  return true;
}

/** Take a waiting like back; false when none waited, or while a save runs (it is in it). */
export function unqueueRevLike(name: string, revIdentifier: string): boolean {
  if (revPendingSaving(name) || !pendingOf(name).likes[revIdentifier])
    return false;
  update(name, (s) => {
    const likes = { ...s.likes };
    delete likes[revIdentifier];
    return { ...s, likes };
  });
  return true;
}

let seq = 0;
/** Queue a quick reaction (one of QUICK_REACTIONS). */
export function queueRevReaction(
  name: string,
  rev: RevRef,
  emoji: string,
  now = Date.now()
): PendingReaction {
  seq += 1;
  const r: PendingReaction = {
    id: `${now}-${seq}`,
    identifier: isRevId(rev.identifier) ? newRevReplyId(rev.identifier) : '',
    revIdentifier: rev.identifier,
    revName: rev.name,
    emoji,
    at: now,
  };
  if (!isTorqName(name))
    throw new Error(`Replies from “${name}” cannot be shown in Torq.`);
  // As it would be checked when read back.
  if (!reactionOk(name, r) || !cleanReplyText(emoji))
    throw new Error('This reaction cannot be sent.');
  update(name, (s) => ({ ...s, reactions: [...s.reactions, r] }));
  queuedNow.add(name);
  return r;
}

/** Take a waiting reaction back; false when it does not wait, or while a save runs (it is in it). */
export function takeBackRevReaction(name: string, id: string): boolean {
  if (
    revPendingSaving(name) ||
    !pendingOf(name).reactions.some((r) => r.id === id)
  )
    return false;
  update(name, (s) => ({
    ...s,
    reactions: s.reactions.filter((r) => r.id !== id),
  }));
  return true;
}

/** Forget everything waiting for `name`; false while a save runs (it is all in it). */
export function discardRevPending(name: string): boolean {
  if (revPendingSaving(name)) return false;
  queuedNow.delete(name);
  update(name, () => ({ likes: {}, reactions: [] }));
  return true;
}

export interface PendingBatch {
  name: string;
  /** For one PUBLISH_MULTIPLE_QDN_RESOURCES: the likes first, then the reactions, in order. */
  resources: Record<string, unknown>[];
  likes: { revIdentifier: string; identifier: string; pending: PendingLike }[];
  reactions: {
    pending: PendingReaction;
    /** The reply as published (its text cleaned). */
    reply: ReturnType<typeof revReplyResource>['reply'];
  }[];
}

/**
 * Everything waiting for `name` as resources, as Torq's summary publishes them: Rev likes and
 * quick reactions to Revs only (anything else is left out).
 */
export function buildRevPendingBatch(
  name: string,
  set: PendingSet
): PendingBatch {
  const batch: PendingBatch = { name, resources: [], likes: [], reactions: [] };
  for (const [revIdentifier, pending] of Object.entries(set.likes)) {
    if (!isRevId(revIdentifier)) continue;
    const identifier = revLikeId(revIdentifier);
    batch.resources.push({
      name,
      service: 'DOCUMENT',
      identifier,
      data64: LIKED64,
    });
    batch.likes.push({ revIdentifier, identifier, pending });
  }
  for (const pending of set.reactions) {
    if (!reactionOk(name, pending)) continue;
    const r = revReplyResource(
      name,
      { name: pending.revName, identifier: pending.revIdentifier },
      pending.emoji,
      pending.identifier,
      pending.at
    );
    batch.resources.push(r.resource);
    batch.reactions.push({ pending, reply: r.reply });
  }
  return batch;
}

export type FlushResult = 'nothing' | 'saved' | 'declined' | 'failed';

export interface FlushDeps {
  /** Send the resources (one approval). */
  publish(resources: Record<string, unknown>[]): Promise<unknown>;
  /** The user said no. */
  isDecline(err: unknown): boolean;
  /** Told what was saved, before it leaves the queue. */
  onSaved?(batch: PendingBatch): void;
  timeoutMs?: number;
  timeoutMessage?: string;
}

/**
 * One save at a time per name; asking again while one runs joins it. While it runs, nothing
 * waiting can be taken back (it would be published anyway).
 */
const flushing = new Map<
  string,
  Promise<{ result: FlushResult; error?: unknown }>
>();

/**
 * Save everything waiting for `name` with one approval (5 minutes to answer). What was saved
 * leaves the queue; what changed or was added meanwhile stays.
 */
export function flushRevPending(
  name: string,
  deps: FlushDeps
): Promise<{ result: FlushResult; error?: unknown }> {
  const running = flushing.get(name);
  if (running) return running;
  const job = (async (): Promise<{ result: FlushResult; error?: unknown }> => {
    const snapshot = pendingOf(name);
    if (!pendingCount(snapshot)) return { result: 'nothing' };
    const batch = buildRevPendingBatch(name, snapshot);
    if (!batch.resources.length) return { result: 'nothing' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        deps.publish(batch.resources),
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  deps.timeoutMessage ?? 'No answer in time. Try again.'
                )
              ),
            deps.timeoutMs ?? 300_000
          );
        }),
      ]);
    } catch (error) {
      return { result: deps.isDecline(error) ? 'declined' : 'failed', error };
    } finally {
      clearTimeout(timer);
    }
    deps.onSaved?.(batch);
    update(name, (s) => {
      const likes = { ...s.likes };
      for (const { revIdentifier, pending } of batch.likes)
        if (likes[revIdentifier]?.at === pending.at)
          delete likes[revIdentifier];
      const saved = new Set(batch.reactions.map((r) => r.pending.id));
      return { likes, reactions: s.reactions.filter((r) => !saved.has(r.id)) };
    });
    return { result: 'saved' };
  })().finally(() => {
    flushing.delete(name);
    changed();
  });
  flushing.set(name, job);
  changed();
  return job;
}

/** A save is running for `name`. */
export function revPendingSaving(name: string | null | undefined): boolean {
  return Boolean(name && flushing.has(name));
}
