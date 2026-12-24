// The statistics of a channel: its videos, and the likes, Super Likes and comments it gets and gives.
// Every channel is counted from the same four lists of the whole network (reactions, Super Likes,
// comments, playlists), each kept on this device and read again after 20 minutes, and from the
// channel's own videos; the reactions and the comments are the lists the counts in video rows come
// from (likeIndex.ts, commentIndex.ts). Reactions, short comments and payments are then read one by
// one, once each.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { allComments } from './commentIndex';
import { idb, isGo, limiter, search, type SearchRow } from './core';
import { allReactions, picturesLoaded, reactionsBy, reactionsTo, reactionType, readReaction, type Row } from './likeIndex';
import { queryClient } from './queries';
import { currentSession, isMine, likeIdentifier, LIKE_PREFIX, ownerForCheck, PLAYLIST_PREFIX, rowText, SUPERLIKE_HASH_SINCE, SUPERLIKE_PREFIX, superlikeFacts, superlikePaid, VIDEO_PREFIX, type SuperlikeFacts } from './service';
import { COMMENT_BASE, LEGACY_COMMENT_BASE, threadFor, threadPrefixes, videoThread, type CommentThread } from './threads';
import { isDeletedRow, parseCommentIdentifier, subjectsOf, threadKey, threadPrefix, TQC1_PREFIX, TQC1_SERVICE } from './tqc1.ts';
import type { LikeType } from './types';
import { hiddenNamesNow, useHiddenNames } from './hidden';
import { isHiddenName } from './hiddenNames.ts';

/** A number as far as it is known: `reading` while it can still grow, `least` when not all of it could be read. */
export interface Count {
  n: number;
  /** Super Likes: the QORT they came to. */
  qort?: number;
  more?: 'reading' | 'least';
}
/** Undefined: not counted yet. Null: it could not be counted. */
type Counted = Count | null | undefined;
export interface ChannelStats {
  videos?: Counted;
  likes?: Counted;
  superlikes?: Counted;
  comments?: Counted;
  given?: Counted;
  liked?: Counted;
  wrote?: Counted;
  playlists?: Counted;
  /** When its first and its newest video were published. */
  first?: number | null;
  last?: number | null;
}
type Metric = Exclude<keyof ChannelStats, 'first' | 'last'>;
/** What a channel's card shows; its page has all of them. */
const CARD: Metric[] = ['videos', 'likes', 'superlikes', 'comments'];
const PAGE: Metric[] = [...CARD, 'given', 'liked', 'wrote', 'playlists'];
export type StatsFor = 'card' | 'page';

// ================================================================ counting (no reading here, so it can be tested on its own)

const lower = (s: string) => s.toLowerCase();
const same = (a: string, b: string) => lower(a) === lower(b);
const sigOf = (r: SearchRow) => String((r as { latestSignature?: string }).latestSignature ?? `${r.identifier}/${r.name}/${r.updated ?? r.created}`).slice(0, 16);

/** A listed video, or a playlist, with the identifiers its reactions, Super Likes and comments have. */
export interface Keyed {
  id: string;
  created: number;
  like?: string;
  superlikes: string[];
  threads: string[];
}
/** The videos its Videos tab lists, as `feed` in service.ts picks them. */
export const isListed = (r: SearchRow) => r.size > 64 && r.identifier.endsWith('_metadata');
/** Every key its comments have: the shared thread's, and the older ones'. */
const commentKeys = async (t: CommentThread, older = threadPrefixes(t)) => [...(await older).map((p) => p.prefix), threadPrefix(threadKey(t.subject))];
export async function videoKeys(r: SearchRow): Promise<Keyed> {
  const v = { name: r.name, metadataId: r.identifier, created: r.created };
  const thread = videoThread(v);
  const [like, threads] = await Promise.all([likeIdentifier(v), commentKeys(thread)]);
  const superlikes = [`${SUPERLIKE_PREFIX}${threads[0].slice(COMMENT_BASE.length, -1)}`];
  if (r.created < SUPERLIKE_HASH_SINCE) superlikes.push(`${SUPERLIKE_PREFIX}${r.identifier.slice(0, 39)}`);
  return { id: r.identifier, created: r.created, like, superlikes, threads };
}
export async function playlistKeys(r: SearchRow): Promise<Keyed> {
  const thread = threadFor({ ref: { service: 'PLAYLIST', name: r.name, identifier: r.identifier } });
  return { id: r.identifier, created: r.created, superlikes: [], threads: thread ? await commentKeys(thread) : [] };
}

/** Rows by the video or playlist they are for, and by who sent them. */
export interface Sent {
  to: Map<string, SearchRow[]>;
  by: Map<string, SearchRow[]>;
}
function sorted(rows: SearchRow[], keyOf: (r: SearchRow) => string | null): Sent {
  const out: Sent = { to: new Map(), by: new Map() };
  const add = (map: Map<string, SearchRow[]>, key: string, r: SearchRow) => {
    const of = map.get(key);
    if (of) of.push(r);
    else map.set(key, [r]);
  };
  for (const r of rows) {
    const key = keyOf(r);
    if (!key) continue;
    add(out.to, key, r);
    add(out.by, lower(r.name), r);
  }
  return out;
}
/** `tqc1-<key>-…`, and the older `qc_v1_qtube_<key>_base_…` and `…_reply_…`. */
export const sortComments = (rows: SearchRow[]) =>
  sorted(rows, (r) => {
    const shared = parseCommentIdentifier(r.identifier);
    return shared ? threadPrefix(shared.S) : (/^(qc_v1_qtube_.+?_|qcomment_v1_qtube_.+?_)(?:base|reply)_/.exec(r.identifier)?.[1] ?? null);
  });
/** A comment's row, with the subject of its thread where that is known. */
export type CommentRow = SearchRow & { elsewhere?: true; about?: string };
/** Comments that are still there, each marked when its thread is not about something on Q-Tube: other apps share these. */
export function sharedComments(rows: SearchRow[]): CommentRow[] {
  const subjects = subjectsOf(rows);
  return rows.flatMap((r) => {
    const id = parseCommentIdentifier(r.identifier);
    if (!id || isDeletedRow(r)) return [];
    const about = subjects.get(id.S);
    return [/^((DOCUMENT|PLAYLIST):[^\n]+\nqtube_(vid|playlist)_|app:subscreen:)/.test(about ?? '') ? { ...r, about } : { ...r, elsewhere: true as const }];
  });
}
/** `qtube_superlike_<key>_…`; one its sender removed is tiny. */
export const sortSuperlikes = (rows: SearchRow[]) => sorted(rows, (r) => (r.size > 64 && r.identifier.startsWith(SUPERLIKE_PREFIX) ? r.identifier.slice(0, r.identifier.lastIndexOf('_')) : null));

export interface Lists {
  /** Undefined: not here yet. Null: the node could not give it. */
  videos?: Keyed[] | null;
  playlists?: Keyed[] | null;
  reactions?: { to: (id: string) => Row[]; by: (name: string) => [id: string, row: Row][] } | null;
  superlikes?: Sent | null;
  comments?: Sent | null;
}
/** What has been read so far; undefined where it has not. */
export interface Known {
  reaction: (row: Row) => LikeType | undefined;
  /** Whether a comment is there (its author may have deleted it). */
  comment: (r: SearchRow) => boolean | undefined;
  superlike: (r: SearchRow) => SuperlikeFacts | null | undefined;
  owner: (name: string) => string | null | undefined;
}
export type Missing = { what: 'reaction'; id: string; row: Row } | { what: 'comment' | 'superlike'; row: SearchRow };

/** One of those a number counts. */
export interface Found {
  read: Missing;
  qort?: number;
}

/** The channel a comment's subject names (`DOCUMENT:<name>\n<identifier>`), if it names one. */
const subjectName = (about?: string) => /^(?:DOCUMENT|PLAYLIST):([^\n]+)\n/.exec(about ?? '')?.[1];
const NOBODY: ReadonlySet<string> = new Set();

/**
 * One channel's numbers from what is known, and what is still to be read for them. `found` gets
 * what they count. `hidden` (lower case, never your own names): what channels you hid sent, and
 * what was sent to their videos, is not counted (a like of one of their videos only shows as such
 * once its video is found: statLists.ts leaves it out of the list).
 */
export function countChannel(name: string, lists: Lists, known: Known, metrics: Metric[], found?: Found[], hidden: ReadonlySet<string> = NOBODY): { stats: ChannelStats; missing: Missing[] } {
  const gone = (who: string | null | undefined) => isHiddenName(hidden, who);
  const stats: ChannelStats = {};
  const missing: Missing[] = [];
  const { videos, playlists, reactions, superlikes, comments } = lists;
  const want = (m: Metric, needs: unknown[]) => {
    if (!metrics.includes(m)) return false;
    if (needs.includes(null)) stats[m] = null;
    return !needs.includes(null) && !needs.includes(undefined);
  };
  /** Counts the rows that pass; those that cannot be told yet go to `missing`. */
  const tally = (m: Metric, rows: Iterable<{ ok: boolean | undefined; qort?: number; read: Missing }>) => {
    const c: Count = { n: 0 };
    for (const r of rows) {
      if (r.ok === undefined) {
        c.more = 'reading';
        missing.push(r.read);
      } else if (r.ok) {
        c.n++;
        if (r.qort !== undefined) c.qort = (c.qort ?? 0) + r.qort;
        found?.push({ read: r.read, qort: r.qort });
      }
    }
    stats[m] = c;
  };

  if (want('videos', [videos])) {
    stats.videos = { n: videos!.length };
    const dates = videos!.map((v) => v.created);
    stats.first = dates.length ? dates.reduce((a, b) => Math.min(a, b)) : null;
    stats.last = dates.length ? dates.reduce((a, b) => Math.max(a, b)) : null;
  }
  if (want('playlists', [playlists])) stats.playlists = { n: playlists!.length };

  const isLike = ([id, row]: [string, Row]) => {
    const type = known.reaction(row);
    return { ok: type && type === 'LIKE', read: { what: 'reaction' as const, id, row } };
  };
  if (want('likes', [videos, reactions])) {
    // Older videos with a name that starts the same share their reactions: each counts once.
    const ids = new Set(videos!.map((v) => v.like!));
    tally('likes', [...ids].flatMap((id) => reactions!.to(id).flatMap((row) => (gone(row[0]) ? [] : [isLike([id, row])]))));
  }

  const isThere = (r: SearchRow) => ({ ok: known.comment(r), read: { what: 'comment' as const, row: r } });
  if (want('comments', [videos, playlists, comments])) {
    const rows = new Set<SearchRow>();
    for (const v of [...videos!, ...playlists!])
      for (const t of v.threads)
        for (const r of comments!.to.get(t) ?? []) {
          // The oldest comments have only three characters of the video's id: one from before the video is another's.
          if (!same(r.name, name) && !gone(r.name) && (!t.startsWith(LEGACY_COMMENT_BASE) || r.created >= v.created)) rows.add(r);
        }
    tally('comments', [...rows].map(isThere));
  }
  if (want('wrote', [comments])) tally('wrote', (comments!.by.get(lower(name)) ?? []).filter((r) => !('elsewhere' in r) && !gone(subjectName((r as CommentRow).about))).map(isThere));

  /** A Super Like whose payment went to that channel's owner. Each payment counts once. */
  const paid = (rows: SearchRow[], channelOf: (f: SuperlikeFacts, r: SearchRow) => string | null) => {
    const payments = new Set<string>();
    return rows.map((r) => {
      const read = { what: 'superlike' as const, row: r };
      const f = known.superlike(r);
      const to = f && channelOf(f, r);
      if (f === undefined) return { ok: undefined, read };
      if (!f || !to || payments.has(f.sig)) return { ok: false, read };
      const owner = known.owner(to);
      if (owner === undefined) return { ok: undefined, read };
      const ok = superlikePaid(f, owner, r.created);
      if (ok) payments.add(f.sig);
      return { ok, qort: f.amount, read };
    });
  };
  if (want('superlikes', [videos, superlikes])) {
    const ids = new Map<string, Set<string>>();
    for (const v of videos!) for (const k of v.superlikes) ids.set(k, (ids.get(k) ?? new Set()).add(v.id));
    const rows = [...ids.keys()].flatMap((k) => superlikes!.to.get(k) ?? []).filter((r) => !gone(r.name));
    tally(
      'superlikes',
      paid(rows, (f, r) => {
        // An old identifier fits every video whose name starts the same.
        if (f.video && !ids.get(r.identifier.slice(0, r.identifier.lastIndexOf('_')))?.has(f.video)) return null;
        return !f.to || same(f.to, name) ? name : null;
      }),
    );
  }
  if (want('given', [superlikes])) tally('given', paid(superlikes!.by.get(lower(name)) ?? [], (f) => (gone(f.to) ? null : f.to)));
  // Last: it can be thousands, and phones read only so many. The same service has other things than reactions to videos.
  if (want('liked', [reactions])) tally('liked', reactions!.by(name).filter(([id]) => id.startsWith(LIKE_PREFIX) || /^[\w.~]{20}$/.test(id)).map(isLike));
  return { stats, missing };
}

// ================================================================ the lists

const TTL = 20 * 60_000;

/**
 * A list of the whole network, kept on this device. It is a query of the app's own cache, so that
 * publishing or deleting something (which makes 'feed' and 'playlists' old) reads it again.
 */
function shared(kind: string, key: string, read: () => Promise<SearchRow[]>): () => Promise<SearchRow[]> {
  const queryKey = [kind, 'every', key];
  let restoring: Promise<void> | null = null;
  return async () => {
    await (restoring ??= idb.get<{ at: number; rows: SearchRow[] }>(key).then((kept) => void (kept && queryClient.setQueryData(queryKey, kept.rows, { updatedAt: kept.at }))));
    try {
      return await queryClient.fetchQuery({
        queryKey,
        queryFn: async () => {
          const rows = await read();
          // A node that does not have the list yet: not zero, and asked again next time.
          if (!rows.length) throw new Error('The node has no list.');
          void idb.set(key, { at: Date.now(), rows });
          return rows;
        },
        staleTime: TTL,
        gcTime: Infinity,
        retry: false,
      });
    } catch (e) {
      const old = queryClient.getQueryData<SearchRow[]>(queryKey);
      if (old) return old;
      throw e;
    }
  };
}
/** Only what is needed of a row. */
const slim = (r: SearchRow) => {
  const { name, service, identifier, size, created, updated } = r;
  return { name, service, identifier, size, created, updated, latestSignature: sigOf(r) };
};
const everySuperlike = shared('channel-stats', 'cs-superlikes-v1', async () =>
  (await search({ service: 'BLOG_COMMENT', query: SUPERLIKE_PREFIX, limit: 0, includemetadata: true })).map((r) => ({ ...slim(r), metadata: r.metadata && { description: r.metadata.description } })),
);
/** Every comment, from the lists the comment counts in video rows come from (commentIndex.ts): read and kept once for both. */
async function everyComment(fresh = false): Promise<SearchRow[]> {
  const rows = await allComments(fresh);
  const now = rows.filter((r) => r.service === TQC1_SERVICE);
  const older = rows.filter((r) => r.service !== TQC1_SERVICE);
  return [...sharedComments(now).map((r) => ({ ...slim(r), ...(r.about && { about: r.about }), ...(r.elsewhere && { elsewhere: r.elsewhere }) })), ...older.map(slim)];
}
export const everyPlaylist = shared('playlists', 'cs-playlists-v1', async () => (await search({ service: 'PLAYLIST', identifier: PLAYLIST_PREFIX, limit: 0 })).map(slim));

const videosKey = (name: string) => ['feed', 'every', lower(name)];
queryClient.setQueryDefaults(['feed', 'every'], { gcTime: TTL });
/** Every listed video of these names, by name: one search for up to 20 of them. A name that could not be read is null. */
export async function videosOf(names: string[]): Promise<Map<string, Keyed[] | null>> {
  const old = names.filter((n) => {
    const s = queryClient.getQueryState(videosKey(n));
    return !s?.data || s.isInvalidated || Date.now() - s.dataUpdatedAt >= TTL;
  });
  const readChunk = async (chunk: string[]) => {
    const rows = await search({ service: 'DOCUMENT', identifier: VIDEO_PREFIX, name: chunk, exactmatchnames: true, limit: 0 }).catch(() => null);
    if (!rows) return;
    const listed = rows.filter(isListed);
    const keys = await Promise.all(listed.map(videoKeys));
    const by = new Map<string, Keyed[]>(chunk.map((n) => [lower(n), []]));
    keys.forEach((k, j) => by.get(lower(listed[j].name))?.push(k));
    by.forEach((of, n) => queryClient.setQueryData(videosKey(n), of));
  };
  await Promise.all(Array.from({ length: Math.ceil(old.length / 20) }, (_, i) => readChunk(old.slice(i * 20, i * 20 + 20))));
  const out = new Map(names.map((n) => [lower(n), queryClient.getQueryData<Keyed[]>(videosKey(n)) ?? null]));
  noteVideoCounts(out);
  return out;
}

// ================================================================ reading

/** What the bodies and payments said, by the row's signature: they never change, so each is read once. */
const there = new Map<string, boolean>();
const facts = new Map<string, SuperlikeFacts>();
const unpaid = new Set<string>();
const owners = new Map<string, string | null>();
const slot = limiter(4);
/** On phones: at most this many are read per visit. */
const GO_READS = 300;

export const known: Known = {
  reaction: reactionType,
  // Only a short body can say that the comment was deleted ("D", or nothing).
  comment: (r) => (r.size > 32 || r.identifier.startsWith(TQC1_PREFIX) ? true : there.get(sigOf(r))),
  superlike: (r) => facts.get(sigOf(r)) ?? (unpaid.has(sigOf(r)) ? null : undefined),
  owner: (name) => owners.get(lower(name)),
};

async function readOwner(name: string): Promise<void> {
  if (isMine(name)) owners.set(lower(name), currentSession()!.address);
  else if (!owners.has(lower(name))) owners.set(lower(name), await ownerForCheck(name));
}
const keyOf = (m: Missing) => (m.what === 'reaction' ? m.row[1] : sigOf(m.row));
async function readOne(m: Missing, signal: AbortSignal): Promise<void> {
  if (m.what === 'reaction') return readReaction(m.id, m.row, signal);
  const sig = sigOf(m.row);
  if (m.what === 'comment') {
    const text = (await rowText('BLOG_COMMENT', m.row))?.trim();
    if (text !== undefined) there.set(sig, Boolean(text) && text !== 'D');
    return;
  }
  const f = facts.get(sig) ?? (await superlikeFacts(m.row));
  if (f) {
    facts.set(sig, f);
    if (f.to) await readOwner(f.to);
  } else if (f === null) unpaid.add(sig);
}

// ================================================================ the numbers shown

const STATS_KEY = 'channel-stats-v1';
const READ_KEY = 'channel-stats-read-v1';
/** As last counted, by channel: shown at once while they are counted again. */
let shown = new Map<string, ChannelStats>();
const subs = new Set<() => void>();
const onStats = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
const NOTHING: ChannelStats = {};
const show = (next: Map<string, ChannelStats>) => {
  shown = next;
  subs.forEach((cb) => cb());
};

let restoring: Promise<void> | null = null;
const restored = () =>
  (restoring ??= Promise.all([idb.get<Map<string, ChannelStats>>(STATS_KEY), idb.get<{ there: typeof there; facts: typeof facts }>(READ_KEY)]).then(([stats, read]) => {
    read?.there.forEach((v, k) => there.set(k, v));
    read?.facts.forEach((v, k) => facts.set(k, v));
    if (stats) show(new Map([...stats, ...shown]));
  }));
/** The channels counted last; more than anyone has names. */
const KEPT = 400;

/** Counts these channels, showing each number as it becomes known. Stops when `signal` is aborted. */
async function countChannels(names: string[], what: StatsFor, signal: AbortSignal, fresh = false): Promise<void> {
  await restored();
  const metrics = what === 'page' ? PAGE : CARD;
  const before = shown;
  const hidden = new Set(hiddenNamesNow().map(lower));
  let videos: Map<string, Keyed[] | null> | undefined;
  const lists: Omit<Lists, 'videos'> = {};
  if (fresh) await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === 'every', refetchType: 'none' });
  let playlists: Map<string, Keyed[]> | undefined | null;

  const count = (done: boolean): Missing[] => {
    const next = new Map(shown);
    const missing: Missing[] = [];
    let changed = false;
    for (const name of names) {
      const key = lower(name);
      // A hidden channel lists no videos.
      const own: Lists = { ...lists, videos: hidden.has(key) ? [] : videos?.get(key), playlists: playlists && (playlists.get(key) ?? []) };
      const c = countChannel(name, own, known, metrics, undefined, hidden);
      missing.push(...c.missing);
      const had = before.get(key);
      for (const m of PAGE) {
        const now = c.stats[m];
        // The number from last time stays until the new one is complete.
        const last = had?.[m]?.more === 'reading' ? undefined : had?.[m];
        if (now === undefined || (last && (now === null || (now.more && !done)))) c.stats[m] = last ?? now;
        else if (now?.more && done) now.more = 'least';
      }
      if (c.stats.first === undefined) Object.assign(c.stats, { first: had?.first, last: had?.last });
      // The same object while nothing changed, so only the cards that did are drawn again.
      const old = shown.get(key);
      const stays = old && JSON.stringify(old) === JSON.stringify(c.stats);
      changed ||= !stays;
      next.delete(key);
      next.set(key, stays ? old : c.stats);
    }
    if (changed || done) show(next);
    return missing;
  };
  const arrived = async (list: Promise<unknown>) => {
    await list;
    if (!signal.aborted) count(false);
  };
  await Promise.all([
    arrived(videosOf(names).then((v) => void (videos = v))),
    arrived(
      allReactions(fresh).then(
        (ok) => void (lists.reactions = ok ? { to: reactionsTo, by: reactionsBy } : null),
        () => void (lists.reactions = null),
      ),
    ),
    arrived(
      Promise.all([everySuperlike(), ...names.map(readOwner)]).then(
        ([rows]) => void (lists.superlikes = sortSuperlikes(rows)),
        () => void (lists.superlikes = null),
      ),
    ),
    arrived(
      everyComment(fresh).then(
        (rows) => void (lists.comments = sortComments(rows)),
        () => void (lists.comments = null),
      ),
    ),
    arrived(
      everyPlaylist()
        .then(async (rows) => {
          const mine = new Set(names.map(lower));
          const of = rows.filter((r) => r.size > 64 && mine.has(lower(r.name)));
          const keys = await Promise.all(of.map(playlistKeys));
          playlists = new Map();
          of.forEach((r, i) => playlists!.set(lower(r.name), [...(playlists!.get(lower(r.name)) ?? []), keys[i]]));
        })
        .catch(() => void (playlists = null)),
    ),
  ]);

  // A row two numbers need, or two channels, is read once.
  const jobs = new Map(count(false).map((m) => [keyOf(m), m]));
  const tick = window.setInterval(() => !signal.aborted && count(false), 500);
  await Promise.all(
    [...jobs.values()].slice(0, isGo() ? GO_READS : undefined).map((m) =>
      slot(async () => {
        if (!signal.aborted) await readOne(m, signal).catch(() => undefined);
      }),
    ),
  );
  clearInterval(tick);
  if (jobs.size) void idb.set(READ_KEY, { there, facts });
  if (signal.aborted) return;
  count(true);
  void idb.set(STATS_KEY, new Map([...shown].slice(-KEPT)));
}

/**
 * The statistics of these channels. They are counted when the page opens, and again by `refresh`;
 * the ones from last time are shown meanwhile.
 */
export function useChannelStats(names: string[], what: StatsFor): { statsOf: (name: string) => ChannelStats; refresh: () => Promise<void> } {
  const key = names.join('\n');
  const hidden = useHiddenNames();
  const now = useSyncExternalStore(onStats, () => shown);
  const going = useRef<AbortController | null>(null);
  const run = useCallback(
    (fresh: boolean) => {
      going.current?.abort();
      const c = (going.current = new AbortController());
      return key ? countChannels(key.split('\n'), what, c.signal, fresh) : Promise.resolve();
    },
    [key, what],
  );
  useEffect(() => {
    void run(false);
    return () => going.current?.abort();
  }, [run, hidden]);
  return { statsOf: (name) => now.get(lower(name)) ?? NOTHING, refresh: () => run(true) };
}

/** One channel's statistics, as far as they are counted. */
export function useCounted(name: string): ChannelStats {
  return useSyncExternalStore(onStats, () => shown.get(lower(name)) ?? NOTHING);
}

/** The lists one of its numbers is counted from (they were read for the number: from memory). */
export async function listsFor(name: string, metric: Metric): Promise<Lists> {
  const hidden = hiddenNamesNow().some((h) => same(h, name));
  const videos = async () => (hidden ? [] : (await videosOf([name])).get(lower(name)));
  const lists: Lists = {};
  const reads: Partial<Record<keyof Lists, () => Promise<void>>> = {
    videos: async () => void (lists.videos = await videos()),
    playlists: async () => void (lists.playlists = await Promise.all((await everyPlaylist()).filter((r) => r.size > 64 && same(r.name, name)).map(playlistKeys))),
    reactions: async () => void (lists.reactions = (await allReactions()) ? { to: reactionsTo, by: reactionsBy } : null),
    superlikes: async () => void (lists.superlikes = sortSuperlikes((await Promise.all([everySuperlike(), readOwner(name)]))[0])),
    comments: async () => void (lists.comments = sortComments(await everyComment())),
  };
  const needs: Partial<Record<Metric, (keyof Lists)[]>> = {
    likes: ['videos', 'reactions'],
    superlikes: ['videos', 'superlikes'],
    comments: ['videos', 'playlists', 'comments'],
    given: ['superlikes'],
    liked: ['reactions'],
    wrote: ['comments'],
  };
  await Promise.all([restored(), ...(needs[metric] ?? []).map((l) => reads[l]!())]);
  return lists;
}

// ================================================================ the order of your names

/** How many videos each of your names has, and when that was counted: kept on this device for the side bar. */
type VideoCounts = Record<string, [n: number, at: number]>;
const COUNTS_KEY = 'qt.videoCounts';
const COUNTS_TTL = 24 * 60 * 60_000;
let counts: VideoCounts | null = null;
function videoCounts(): VideoCounts {
  if (!counts)
    try {
      counts = (JSON.parse(localStorage.getItem(COUNTS_KEY) || '{}') as VideoCounts) ?? {};
    } catch {
      counts = {};
    }
  return counts;
}
function noteVideoCounts(of: Map<string, Keyed[] | null>): void {
  const news: VideoCounts = {};
  of.forEach((v, name) => v && isMine(name) && (news[name] = [v.length, Date.now()]));
  if (!Object.keys(news).length) return;
  counts = { ...videoCounts(), ...news };
  try {
    localStorage.setItem(COUNTS_KEY, JSON.stringify(counts));
  } catch {
    /* storage unavailable: until Q-Tube is reloaded */
  }
  subs.forEach((cb) => cb());
}

/**
 * The videos of each of your names, for their order: undefined while not known. What was counted last
 * is used at once; once a day it is counted again, when the page has nothing else to do.
 */
export function useVideoCounts(names: string[], on = true): (name: string) => number | undefined {
  const now = useSyncExternalStore(onStats, videoCounts);
  const key = names.join('\n');
  useEffect(() => {
    const due = key.split('\n').some((n) => Date.now() - (videoCounts()[lower(n)]?.[1] ?? 0) > COUNTS_TTL);
    if (on && key && due) void picturesLoaded().then(() => videosOf(key.split('\n')));
  }, [key, on]);
  return (name) => now[lower(name)]?.[0];
}

/** Your names with the most videos first; the same number, or none: in the order given. */
export const byVideos = (names: string[], count: (name: string) => number | undefined): string[] => [...names].sort((a, b) => (count(b) ?? 0) - (count(a) ?? 0));

