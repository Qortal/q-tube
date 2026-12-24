// Comment threads: what a video's or a title's comments are about (its subject in the Torq
// Standard, see tqc1.ts), which is where every new comment goes, and the BLOG_COMMENT keys its
// older comments have. Those are Q-Tube's and Subscreen's from before the standard: only read.
import { qtubeHash } from './core';
import { qdnSubject } from './tqc1.ts';

const hash20 = (text: string) => qtubeHash(text, 20);

export interface CommentThread {
  /** What it is about: a video's or film's listing (DOCUMENT), a series' or collection's PLAYLIST, or
   *  `app:subscreen:{id}` for a series put together from several publications. */
  subject: string;
  /** The channel that published it ('' for a series put together: it has no publisher). */
  publisher: string;
  /** Other threads about the same series, shown with it: an answer stays in the thread of what it answers. */
  also?: { subject: string; publisher: string }[];
  /** Older comments are under hash20(primary). Primary is:
   *  - a video: its listing id 'qtube_vid_…_metadata' (Q-Tube's metadataId; what upstream q-tube and LinQ use);
   *  - a published series or collection (PLAYLIST): its commentsId (document value, else
   *    deriveCommentsId(identifier,'playlist')), the only key Subscreen 1.1.6 wrote and read
   *    and classic q-tube playlists store `commentsId` too;
   *  - '' for a series put together: nothing was written about one before. */
  primary: string;
  /** The listing's commentsId (document value, else deriveCommentsId); also read when it differs from primary. */
  commentsId?: string | null;
  /** Extra keys (hash20 of each): a published PLAYLIST adds its own identifier here. */
  extra?: string[];
  /** The resource's QDN `created` (ms). null, undefined or ≤ 0 = unknown: no legacy key then. */
  created?: number | null;
}
export const COMMENT_BASE = 'qc_v1_qtube_';
export const LEGACY_COMMENT_BASE = 'qcomment_v1_qtube_';
export const LEGACY_COMMENTS_UNTIL = 1751328000000; // 2025-07-01T00:00:00Z; the last legacy row is 2025-06-17

export function deriveCommentsId(identifier: string, kind: 'video' | 'playlist'): string | undefined {
  const cleaned = identifier.replace(/_metadata$/i, '');
  const id = cleaned.split('_').pop();
  if (!id) return undefined;
  return `${kind === 'playlist' ? 'qtube_playlist_' : 'qtube_vid_'}_cm_${id}`; // note the double underscore, as Subscreen's
}

export type ThreadRole = 'primary' | 'commentsId' | 'extra' | 'legacy';
export interface ThreadPrefix { prefix: string; role: ThreadRole } // prefix ends with '_' (then 'base_' / 'reply_')

export async function threadPrefixes(t: CommentThread): Promise<ThreadPrefix[]> {
  if (!t.primary) return [];
  const out: ThreadPrefix[] = [{ prefix: `${COMMENT_BASE}${await hash20(t.primary)}_`, role: 'primary' }];
  if (t.commentsId && t.commentsId !== t.primary) {
    const p = `${COMMENT_BASE}${await hash20(t.commentsId)}_`;
    if (p !== out[0].prefix) out.push({ prefix: p, role: 'commentsId' });
  }
  for (const key of t.extra ?? []) {
    const p = `${COMMENT_BASE}${await hash20(key)}_`;
    if (!out.some((o) => o.prefix === p)) out.push({ prefix: p, role: 'extra' });
  }
  // created ≤ 0 is "unknown" (Subscreen's loadTitleResult/loadEpisodeTracked set created: 0), never "old".
  if (/^qtube_vid_.+_metadata$/.test(t.primary) && typeof t.created === 'number' && t.created > 0 && t.created < LEGACY_COMMENTS_UNTIL)
    out.push({ prefix: `${LEGACY_COMMENT_BASE}${t.primary.slice(-12)}_`, role: 'legacy' });
  return out;
}

/** Structural: a CatalogItem, an episode item or a Q-Tube VideoDetail all fit. */
export interface ThreadSource {
  ref: ThreadRef;
  commentsId?: string | null;
  created?: number | null;
  /** A series put together from several publications: its playlists. */
  sources?: ThreadRef[];
}
interface ThreadRef { service: string; name: string; identifier: string }

const GROUPED_SERIES = 'subscreen_series_'; // as SUBSCREEN_SERIES_BASE
/** The subject of a series put together from several publications, by its id (made from its name alone). */
export const groupedSeriesSubject = (id: string) => `app:subscreen:${id}`;

/** Subscreen keeps VIDEO refs ('qtube_vid_x_y'): thread and hash the listing id instead. */
export function listingRef<R extends { service: string; identifier: string }>(ref: R): R {
  return /^qtube_vid_/.test(ref.identifier) && !/_metadata$/.test(ref.identifier)
    ? { ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` }
    : ref;
}
/**
 * The thread of a title: a film's is its video's; a series or collection that is a PLAYLIST has one
 * of its own, whatever plays. A series put together from several publications is no resource, so
 * its subject is its id, which is made from its name: the conversation stays whatever is added to
 * the series or leaves it. What was written about one of its playlists shows there too; and with
 * `groupId` (the id a PLAYLIST series has once it is put together) the other way round.
 */
export function threadFor(item: ThreadSource, playing?: ThreadSource | null, groupId?: string | null): CommentThread | null {
  if (item.ref.identifier.startsWith(GROUPED_SERIES)) {
    const also = new Map((item.sources ?? []).filter((r) => r.service === 'PLAYLIST' && !r.identifier.startsWith(GROUPED_SERIES)).map((r) => [qdnSubject(r.service, r.name, r.identifier), r.name]));
    return {
      subject: groupedSeriesSubject(item.ref.identifier),
      publisher: '',
      primary: '',
      also: [...also].sort(([a], [b]) => (a < b ? -1 : 1)).map(([subject, publisher]) => ({ subject, publisher })),
      created: null,
    };
  }
  if (item.ref.service === 'PLAYLIST') {
    const { name, identifier } = item.ref;
    const published = /^qtube_playlist_.+/.test(identifier);
    const commentsId = item.commentsId || (published ? deriveCommentsId(identifier, 'playlist') : undefined);
    return {
      subject: qdnSubject('PLAYLIST', name, identifier),
      publisher: name,
      primary: commentsId || identifier,
      commentsId,
      extra: published ? [identifier] : [],
      also: groupId ? [{ subject: groupedSeriesSubject(groupId), publisher: '' }] : [],
      created: null,
    };
  }
  const source = playing ?? item;
  const ref = listingRef(source.ref);
  if (!/^qtube_vid_.+_metadata$/.test(ref.identifier)) return null;
  return {
    subject: qdnSubject('DOCUMENT', ref.name, ref.identifier),
    publisher: ref.name,
    primary: ref.identifier,
    commentsId: source.commentsId || deriveCommentsId(ref.identifier, 'video'),
    created: source.created ?? null,
  };
}

/** The thread of a video listing (what a Watch page shows), from its metadataId alone. */
export function videoThread(v: { name: string; metadataId: string; commentsId?: string | null; created?: number | null }): CommentThread {
  return (
    threadFor({ ref: { service: 'DOCUMENT', name: v.name, identifier: v.metadataId }, commentsId: v.commentsId, created: v.created }) ?? {
      subject: qdnSubject('DOCUMENT', v.name, v.metadataId),
      publisher: v.name,
      primary: v.metadataId,
      created: v.created ?? null,
    }
  );
}
