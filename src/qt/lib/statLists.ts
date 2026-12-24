// What is behind the numbers of a channel (channelStats.ts): who liked, paid or wrote, when, and for
// which video. A like, or a comment in the older format, has only a hash of its video: those are
// looked up in the list of all videos, newest first, and kept on this device once found.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { countChannel, everyPlaylist, isListed, known, listsFor, playlistKeys, useCounted, type CommentRow, type Found, type Keyed, type Lists } from './channelStats';
import { idb, isGo, search, type Lane, type SearchRow } from './core';
import { likeIdentifier, LIKE_PREFIX, PLAYLIST_PREFIX, rowText, SUPERLIKE_PREFIX, superlikeMessage, VIDEO_PREFIX } from './service';
import { COMMENT_BASE, threadPrefixes, videoThread } from './threads';
import { parseBody, parseCommentIdentifier, threadPrefix, TQC1_PREFIX } from './tqc1.ts';
import { useHiddenKeys, useHiddenNames } from './hidden';
import { isHiddenName } from './hiddenNames.ts';

export type ListKind = 'likes' | 'superlikes' | 'comments' | 'given' | 'liked' | 'wrote';
export const isListKind = (s: string | null): s is ListKind => ['likes', 'superlikes', 'comments', 'given', 'liked', 'wrote'].includes(s ?? '');

/** A video's listing, or a playlist. */
export interface About {
  service: 'DOCUMENT' | 'PLAYLIST';
  name: string;
  identifier: string;
}
/** One like, Super Like or comment. */
export interface StatItem {
  key: string;
  who: string;
  at: number;
  qort?: number;
  /** The comment or the Super Like. */
  row?: CommentRow;
  /** What it is for. Null: it cannot be told any more. Undefined: not looked up yet, or its row tells (useSaid). */
  about?: About | null;
}

const lower = (s: string) => s.toLowerCase();

// ---------------------------------------------------------------- finding a video by its hash

interface Need {
  /** What the video's likes or older comments have in their identifier. */
  id: string;
  /** When it was sent: the video was there by then. */
  at: number;
}
/** Older likes have the start of the video's identifier, which others can share: the newest one by then is meant. */
const placeKey = ({ id, at }: Need) => (id.startsWith(LIKE_PREFIX) ? `${id}|${at}` : id);

const PLACES_KEY = 'cs-places-v1';
/** Where each was found; null for one that is in no list. */
const places = new Map<string, About | null>();
const subs = new Set<() => void>();
let version = 0;
const onPlaces = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
const tell = () => {
  version++;
  subs.forEach((cb) => cb());
};
let restoring: Promise<void> | null = null;
const restored = () =>
  (restoring ??= idb.get<[string, About | null][]>(PLACES_KEY).then((kept) => {
    kept?.forEach(([k, v]) => places.has(k) || places.set(k, v));
    if (kept?.length) tell();
  }));

const breath = () => new Promise<void>((r) => setTimeout(r));

async function findVideos(needs: Need[], signal: AbortSignal): Promise<void> {
  await restored();
  const open = new Map<string, Need[]>();
  for (const n of needs) if (!places.has(placeKey(n))) open.set(n.id, [...(open.get(n.id) ?? []), n]);
  if (!open.size) return;
  const found = (id: string, created: number, about: About) => {
    const left = (open.get(id) ?? []).filter((n) => {
      if (n.at + 60_000 < created) return true;
      places.set(placeKey(n), about);
      return false;
    });
    if (left.length) open.set(id, left);
    else open.delete(id);
  };
  const comments = [...open.keys()].some((id) => id.startsWith(COMMENT_BASE));
  const likes = [...open.keys()].some((id) => !id.startsWith(COMMENT_BASE));
  if (comments)
    for (const r of await everyPlaylist())
      if (r.size > 64) for (const t of (await playlistKeys(r)).threads) if (open.has(t)) found(t, 0, { service: 'PLAYLIST', name: r.name, identifier: r.identifier });

  const limit = isGo() ? 2500 : 5000;
  let before = Infinity;
  let seen = 0;
  while (open.size && !signal.aborted) {
    // None can be newer than what is still looked for.
    const newest = [...open.values()].flat().reduce((max, n) => Math.max(max, n.at), 0) + 60_000;
    before = Math.min(before, newest);
    const rows = await search({ service: 'DOCUMENT', identifier: VIDEO_PREFIX, prefix: true, reverse: true, before, limit });
    seen += rows.length;
    for (let i = 0; i < rows.length && open.size; i++) {
      if (i % 400 === 399) await breath();
      if (signal.aborted) break;
      const r = rows[i];
      if (!isListed(r)) continue;
      const v = { name: r.name, metadataId: r.identifier, created: r.created };
      const about: About = { service: 'DOCUMENT', name: r.name, identifier: r.identifier };
      if (likes) {
        const id = await likeIdentifier(v);
        if (open.has(id)) found(id, r.created, about);
      }
      if (comments) for (const { prefix } of await threadPrefixes(videoThread(v))) if (open.has(prefix)) found(prefix, r.created, about);
    }
    if (signal.aborted) break;
    if (rows.length < limit) {
      // The whole list was seen: these videos were removed.
      if (seen) open.forEach((of) => of.forEach((n) => places.set(placeKey(n), null)));
      break;
    }
    tell();
    const last = rows[rows.length - 1].created;
    before = last + 1 < before ? last + 1 : last;
  }
  tell();
  void idb.set(PLACES_KEY, [...places]);
}

/** The video or playlist an older comment's key (`qc_v1_qtube_<hash>_`) is for, as it was at `at`; null when there is none. */
export async function olderVideo(id: string, at: number, signal: AbortSignal): Promise<About | null> {
  const need = { id, at };
  await findVideos([need], signal);
  return places.get(placeKey(need)) ?? null;
}

// ---------------------------------------------------------------- the list

/** The video or playlist of this channel with that key, the newest there was by then. */
function ownAbout(name: string, of: Keyed[], at: number, id?: string | null): About | null {
  const there = of.filter((v) => !id || v.id === id).sort((a, b) => b.created - a.created);
  const v = there.find((x) => x.created <= at) ?? there[there.length - 1];
  return v ? { service: v.id.startsWith(PLAYLIST_PREFIX) ? 'PLAYLIST' : 'DOCUMENT', name, identifier: v.id } : null;
}

/** The key of an older comment's thread, as countChannel sorts them. */
const olderThread = (identifier: string) => /^(qc_v1_qtube_.+?_)(?:base|reply)_/.exec(identifier)?.[1];

/** What the rows of a list need looked up, and the rows; `places` fills in the rest. */
function itemsOf(kind: ListKind, name: string, lists: Lists, found: Found[]): { item: StatItem; need?: Need }[] {
  const own = [...(lists.videos ?? []), ...(lists.playlists ?? [])];
  const by = new Map<string, Keyed[]>();
  const add = (key: string, v: Keyed) => by.set(key, [...(by.get(key) ?? []), v]);
  for (const v of own) {
    if (kind === 'likes' && v.like) add(v.like, v);
    else if (kind === 'superlikes') v.superlikes.forEach((k) => add(k, v));
    else if (kind === 'comments') v.threads.forEach((k) => add(k, v));
  }
  return found
    .map(({ read, qort }): { item: StatItem; need?: Need } => {
      if (read.what === 'reaction') {
        const [who, sig, at] = read.row;
        const item: StatItem = { key: `${read.id}/${sig}/${who}`, who, at };
        if (kind === 'likes') return { item: { ...item, about: ownAbout(name, by.get(read.id) ?? [], at) } };
        return { item, need: { id: read.id, at } };
      }
      const row: CommentRow = read.row;
      const item: StatItem = { key: `${row.name}/${row.identifier}`, who: row.name, at: row.created, qort, row };
      if (kind === 'superlikes') return { item: { ...item, about: ownAbout(name, by.get(row.identifier.slice(0, row.identifier.lastIndexOf('_'))) ?? [], row.created, known.superlike(row)?.video) } };
      if (kind === 'comments') {
        const shared = parseCommentIdentifier(row.identifier);
        const key = shared ? threadPrefix(shared.S) : /^(q[a-z]+_v1_qtube_.+?_)(?:base|reply)_/.exec(row.identifier)?.[1];
        return { item: { ...item, about: ownAbout(name, by.get(key ?? '') ?? [], row.created) } };
      }
      if (kind === 'given' || row.about) return { item };
      const id = olderThread(row.identifier);
      // The oldest comments have three characters of the video's id: too few to tell.
      return id ? { item, need: { id, at: row.created } } : { item: { ...item, about: null } };
    })
    .sort((a, b) => b.item.at - a.item.at);
}

export interface StatList {
  /** Undefined while they load; null when the node could not give them. */
  items: StatItem[] | null | undefined;
  /** More of them are being read, or their videos looked up. */
  reading: boolean;
  /** Liked videos that were removed since. */
  removed: number;
  /** Counted, but for videos of channels you hid (found only once their video was): not listed. */
  hidden: number;
}

/** What one of a channel's numbers counts, the newest first. It grows with the number while that is being counted. */
export function useStatList(name: string, kind: ListKind): StatList {
  const hidden = useHiddenNames();
  // What channels you hid sent, or what was for their videos, is left out (channelStats.ts counts it so too).
  const hide = useHiddenKeys();
  const counted = useCounted(name)[kind];
  const [lists, setLists] = useState<{ of: string; lists: Lists | null } | null>(null);
  const of = `${kind}/${name}`;
  useEffect(() => {
    let here = true;
    void listsFor(name, kind).then(
      (l) => here && setLists({ of, lists: l }),
      () => here && setLists({ of, lists: null }),
    );
    return () => {
      here = false;
    };
  }, [name, kind, of, hidden]);
  const ready = lists?.of === of ? lists.lists : undefined;
  const rows = useMemo(() => {
    void counted;
    if (!ready) return ready;
    const found: Found[] = [];
    if (countChannel(name, ready, known, [kind], found, hide).stats[kind] === null) return null;
    return itemsOf(kind, name, ready, found);
  }, [name, kind, ready, counted, hide]);

  const at = useSyncExternalStore(onPlaces, () => version);
  const needs = useMemo(() => rows?.flatMap((r) => r.need ?? []) ?? [], [rows]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!needs.length) return;
    const c = new AbortController();
    // The rows come in as they are read: one search for what came in together.
    const t = window.setTimeout(() => {
      setFailed(false);
      findVideos(needs, c.signal).catch(() => !c.signal.aborted && setFailed(true));
    }, 250);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [needs]);

  return useMemo(() => {
    void at;
    const counting = counted === undefined || counted?.more === 'reading';
    if (!rows) return { items: rows, reading: rows === undefined, removed: 0, hidden: 0 };
    const items = rows.map(({ item, need }) => (need ? { ...item, about: places.get(placeKey(need)) ?? (places.has(placeKey(need)) || failed ? null : undefined) } : item));
    const listed = kind === 'liked' ? items.filter((i) => i.about !== null) : items;
    const shown = listed.filter((i) => !isHiddenName(hide, i.about?.name));
    return { items: shown, reading: counting || (!failed && items.some((i, n) => i.about === undefined && rows[n].need)), removed: items.length - listed.length, hidden: listed.length - shown.length };
  }, [rows, at, kind, counted, failed, hide]);
}

// ---------------------------------------------------------------- a row

const asAbout = (ref?: { name: string; metadataId: string }): About | null => (ref ? { service: 'DOCUMENT', name: ref.name, identifier: ref.metadataId } : null);

/** `DOCUMENT:simon james`, a line break and the identifier: the name there is in small letters, the list has it right. */
export async function aboutSubject(subject: string, lane?: Lane): Promise<About | null> {
  const [, service, name, identifier] = /^(DOCUMENT|PLAYLIST):([^\n]+)\n(.+)$/.exec(subject) ?? [];
  if (!identifier) return null;
  const rows = await search({ service, identifier, limit: 10 }, { lane });
  const r = rows.find((x) => x.identifier === identifier && lower(x.name) === name && x.size > 64);
  return r ? { service: service as About['service'], name: r.name, identifier } : null;
}

export interface Said {
  text: string;
  media?: boolean;
  about?: About | null;
}
async function read(row: CommentRow): Promise<Said> {
  if (row.identifier.startsWith(SUPERLIKE_PREFIX)) {
    const m = await superlikeMessage(row);
    return { text: m.comment.trim(), about: asAbout(m.video) };
  }
  const [raw, about] = await Promise.all([rowText(row.service, row), row.about ? aboutSubject(row.about).catch(() => null) : undefined]);
  if (raw === null) throw new Error('Not on your node yet.');
  if (!row.identifier.startsWith(TQC1_PREFIX)) return { text: raw.trim(), about };
  const body = parseBody(raw);
  return { text: body?.text.trim() ?? '', media: Boolean(body?.media?.length), about };
}
/** What a comment or a Super Like says, and what it is for where its row tells. */
export function useSaid(row: CommentRow | undefined, visible: boolean) {
  return useQuery({ queryKey: ['stat-said', row?.name, row?.identifier, row?.updated ?? row?.created], queryFn: () => read(row!), enabled: Boolean(row) && visible, staleTime: Infinity, retry: 1 });
}

/** A playlist's title. */
export function usePlaylistTitle(about: About | null | undefined, visible: boolean) {
  const on = about?.service === 'PLAYLIST';
  return useQuery({
    queryKey: ['stat-playlist', about?.name, about?.identifier],
    queryFn: async () => {
      const rows: SearchRow[] = await search({ service: 'PLAYLIST', name: about!.name, identifier: about!.identifier, exactmatchnames: true, includemetadata: true, limit: 5 });
      return rows.find((r) => r.identifier === about!.identifier)?.metadata?.title?.trim() || 'Playlist';
    },
    enabled: on && visible,
    staleTime: Infinity,
  }).data;
}
