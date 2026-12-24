// Where a publish stands: what Hub confirmed, what failed, and what is still to send. Also which
// requests to send next, and what Hub's answer to one means, so the window only sends and shows.
import { HOST } from '../../lib/core';
import {
  listingWithout,
  packRequests,
  playlistKey,
  playlistResource,
  PUBLIC_NODE_FILE_LIMIT,
  resourceKey,
  sentBeforeStop,
  videoGroups,
  type PlannedVideo,
  type PublishOutcome,
  type PublishPlan,
  type PublishResource,
  type ResourceStatus,
} from '../../lib/publishVideo';

export interface SendState {
  plan: PublishPlan;
  statuses: Record<string, ResourceStatus>;
  /** Waiting for Hub's answer. */
  sending: boolean;
  /** Looking on QDN for what Hub may have published after it stopped answering. */
  checking: boolean;
  /** Each file goes with its listing, subtitles and the playlist (else two steps, below). */
  oneRequest: boolean;
  /** In two steps, the request in flight or the last one: 1 sends the video files, 2 their listings. */
  step: 1 | 2;
  /** Resource keys in that request. */
  pending: string[];
  /** Resources that did not go through, with Hub's reason. */
  failed: Record<string, string>;
  /** Hub did not answer for these in time: they may be on QDN. Looked up before sending again. */
  unsure: string[];
  /** Metadata ids the published playlist lists (null until the playlist went through). */
  listedInPlaylist: string[] | null;
  /** The request among several (at most 20 resources each), when there are several. */
  batch?: { at: number; of: number };
  /** Waiting for earlier transactions to confirm before the next request (no Hub dialog yet). */
  waiting?: boolean;
  /** Q-Tube is still getting the playlist's request ready (nothing sent to Hub yet). */
  preparing?: boolean;
  /**
   * Went through, then a Stop in GO deleted their data from the node: their transactions stay,
   * so a listing among them shows on Q-Tube and does not open until it is sent again.
   */
  takenBack?: string[];
  /**
   * By resourceKey: QDN rows up to this time (ms) are not this window's publish (what a Stop took
   * back, the placeholders "Remove the listing" published). A row counts as found only when newer.
   */
  staleUntil?: Record<string, number>;
}

/** The reason kept for a listing removed after its file did not go through. */
export const LISTING_REMOVED = 'Listing removed';
/** Hub did not answer for that removal: the listing is published anew all the same, to be sure. */
export const REMOVAL_UNSURE = 'No answer yet for its removal';

/** Published and confirmed by Hub (or found on QDN). */
export const isUp = (send: SendState, key: string) =>
  Boolean(send.statuses[key]?.processed) && !send.failed[key];

export function newSendState(plan: PublishPlan): SendState {
  return {
    plan,
    statuses: {},
    sending: false,
    checking: false,
    oneRequest: true,
    step: 1,
    pending: [],
    failed: {},
    unsure: [],
    listedInPlaylist: null,
  };
}

/** Hub's progress for resources it confirmed (or that were found on QDN). */
export const processed = (keys: string[]): Record<string, ResourceStatus> =>
  Object.fromEntries(
    keys.map((k) => [
      k,
      { chunks: 1, totalChunks: 1, processed: true, retry: false },
    ])
  );

export function omit<T>(rec: Record<string, T>, keys: string[]): Record<string, T> {
  const out = { ...rec };
  for (const k of keys) delete out[k];
  return out;
}

/** Whether the playlist lists exactly these videos (so it need not be sent again). */
export function playlistCurrent(send: SendState, uploaded: PlannedVideo[]) {
  const listed = send.listedInPlaylist;
  return (
    listed != null &&
    listed.length === uploaded.length &&
    uploaded.every((v, i) => listed[i] === v.metadataId)
  );
}

// ---------------------------------------------------------------- what to send

/**
 * A public node refuses a request body over 1 MiB, so it may refuse a file still to send. In one
 * request its listing would go through without it: then the files go first, in two steps.
 */
export function needsTwoSteps(send: SendState, publicNode: boolean): boolean {
  return (
    publicNode &&
    send.plan.videos.some(
      (v) =>
        !isUp(send, resourceKey(v.video)) &&
        (v.video.file?.size ?? 0) > PUBLIC_NODE_FILE_LIMIT
    )
  );
}

/**
 * Everything still to publish, in one confirmation per request: each video's file, listing and
 * subtitles, then the playlist when it does not list every video yet. The playlist goes in the
 * last request; asSent makes it, and the listings, right before their request. A playlist that
 * already exists goes alone, after the files: it is read again right before its request, and in
 * theirs Hub would publish it only after the uploads, over entries added elsewhere meanwhile.
 */
export function requestsAtOnce(send: SendState): PublishResource[][] {
  const plan = send.plan;
  const groups = videoGroups(plan, (k) => isUp(send, k));
  if (
    !plan.playlist ||
    (isUp(send, playlistKey(plan)) && playlistCurrent(send, plan.videos))
  )
    return packRequests(groups);
  const last = [playlistResource(plan, plan.videos)];
  if (plan.playlist.kind === 'existing') return [...packRequests(groups), last];
  return packRequests([...groups, last]);
}

/**
 * A request of requestsAtOnce as it is sent, after the requests `before` it in this run. Playlist
 * entries and watch-next picks point at listings: a video whose listing went in one of those and
 * did not go through is left out of both. A listing that went through without its file stays in:
 * trying again sends just the file. `listed`: the videos the playlist lists.
 */
export function asSent(
  send: SendState,
  batch: PublishResource[],
  before: PublishResource[][]
): { batch: PublishResource[]; listed: PlannedVideo[] } {
  const plan = send.plan;
  const sent = new Set(before.flat().map(resourceKey));
  const gone = plan.videos.filter(
    (v) =>
      sent.has(resourceKey(v.document)) && !isUp(send, resourceKey(v.document))
  );
  const goneKeys = new Set(
    gone.map((v) => `${plan.name.toLowerCase()}/${v.metadataId}`)
  );
  const listed = plan.videos.filter((v) => !gone.includes(v));
  const plKey = playlistKey(plan);
  const byListing = new Map(
    plan.videos.map((v) => [resourceKey(v.document), v])
  );
  const out = batch.flatMap((r) => {
    const k = resourceKey(r);
    const v = byListing.get(k);
    if (v) return [listingWithout(v, goneKeys)];
    if (plKey && k === plKey)
      return listed.length ? [playlistResource(plan, listed)] : [];
    return [r];
  });
  return { batch: out, listed };
}

/** The videos whose file is on QDN. */
export const filesUp = (send: SendState) =>
  send.plan.videos.filter((v) => isUp(send, resourceKey(v.video)));

/** Two steps, the first: the video files not up yet. */
export const fileRequests = (send: SendState): PublishResource[][] =>
  packRequests(
    send.plan.videos
      .filter((v) => !isUp(send, resourceKey(v.video)))
      .map((v) => [v.video])
  );

/** Two steps: whether the second sends the playlist (listing the videos whose file is up). */
export function playlistDue(send: SendState): boolean {
  const uploaded = filesUp(send);
  return (
    Boolean(send.plan.playlist) &&
    uploaded.length > 0 &&
    !(isUp(send, playlistKey(send.plan)) && playlistCurrent(send, uploaded))
  );
}

/**
 * Two steps, the second: the listings of the videos whose file is up (picks of the others left
 * out), then with `playlist` the playlist naming them, then their subtitles.
 */
export function listingRequests(
  send: SendState,
  playlist: boolean
): PublishResource[][] {
  const plan = send.plan;
  const uploaded = filesUp(send);
  const gone = new Set(
    plan.videos
      .filter((v) => !uploaded.includes(v))
      .map((v) => `${plan.name.toLowerCase()}/${v.metadataId}`)
  );
  const groups = uploaded
    .filter((v) => !isUp(send, resourceKey(v.document)))
    .map((v) => [listingWithout(v, gone)]);
  if (playlist) groups.push([playlistResource(plan, uploaded)]);
  const tracks = uploaded
    .flatMap((v) => v.subtitles)
    .filter((r) => !isUp(send, resourceKey(r)));
  // Subtitles last: the videos show on Q-Tube before them.
  return packRequests([...groups, ...tracks.map((r) => [r])]);
}

// ---------------------------------------------------------------- Hub's answer

export type RequestEnd =
  /** Went through, or some resources did not: the publish goes on. */
  | { end: 'next'; send: SendState }
  /** Declined in Hub, or stopped in GO. `taken`: what went through before the Stop (see takenBack). */
  | { end: 'cancelled'; send: SendState; taken: string[] }
  /** No answer for each resource. `refused`: nothing went through and Hub did not time out. */
  | { end: 'stopped'; send: SendState; refused: boolean; timedOut: boolean; message: string };

/**
 * The state after Hub answered a request of `keys` (`listed`: the metadata ids the playlist in it
 * lists). `now`: when the answer came.
 */
export function afterRequest(
  s: SendState,
  keys: string[],
  outcome: PublishOutcome,
  listed: string[],
  now = Date.now()
): RequestEnd {
  const plKey = playlistKey(s.plan);
  if (outcome.ok)
    return {
      end: 'next',
      send: {
        ...s,
        sending: false,
        statuses: { ...s.statuses, ...processed(keys) },
        listedInPlaylist: keys.includes(plKey) ? listed : s.listedInPlaylist,
      },
    };
  if (outcome.cancelled) {
    // Declined in Hub (nothing sent), or stopped in GO, which deletes the data of what this request
    // had already published: none of it counts, whatever Hub reported before. Their transactions
    // stay, though: those are sent again, and what QDN lists for them until now is not this.
    const taken = sentBeforeStop(
      keys,
      outcome.failed,
      (k) => Boolean(s.statuses[k]?.processed)
    );
    return {
      end: 'cancelled',
      taken,
      send: {
        ...s,
        sending: false,
        statuses: omit(s.statuses, keys),
        failed: {
          ...s.failed,
          ...Object.fromEntries(keys.map((k) => [k, 'Cancelled'])),
        },
        ...(taken.length
          ? {
              takenBack: [...new Set([...(s.takenBack ?? []), ...taken])],
              staleUntil: {
                ...s.staleUntil,
                ...Object.fromEntries(taken.map((k) => [k, now])),
              },
            }
          : {}),
      },
    };
  }
  const failedKeys = Object.keys(outcome.failed);
  if (failedKeys.length) {
    // Hub sent each resource on its own: the others went through.
    const through = keys.filter((k) => !outcome.failed[k]);
    return {
      end: 'next',
      send: {
        ...s,
        sending: false,
        statuses: { ...omit(s.statuses, failedKeys), ...processed(through) },
        failed: { ...s.failed, ...outcome.failed },
        listedInPlaylist: through.includes(plKey) ? listed : s.listedInPlaylist,
      },
    };
  }
  // No answer for each resource. What Hub reported as done before that went through.
  const confirmed = keys.filter((k) => s.statuses[k]?.processed);
  const rest = keys.filter((k) => !confirmed.includes(k));
  return {
    end: 'stopped',
    // Hub refused the whole request before sending anything (the balance, the name, …).
    refused: !outcome.timedOut && !confirmed.length,
    timedOut: outcome.timedOut,
    message: outcome.message,
    send: {
      ...s,
      sending: false,
      statuses: { ...omit(s.statuses, rest), ...processed(confirmed) },
      failed: {
        ...s.failed,
        ...Object.fromEntries(
          rest.map((k) => [
            k,
            outcome.timedOut ? `No answer from ${HOST} yet` : outcome.message,
          ])
        ),
      },
      // Hub may still be sending these: they are looked up on QDN before anything is sent again.
      unsure: outcome.timedOut
        ? [...s.unsure, ...rest.filter((k) => k !== plKey)]
        : s.unsure,
      listedInPlaylist: confirmed.includes(plKey) ? listed : s.listedInPlaylist,
    },
  };
}

/**
 * The state after Hub answered the removal of `v`'s listing: placeholders over the listing, then
 * over its file (`reported`: what Hub reported done). `removed`: the listing is gone. `unsure`: Hub
 * did not answer for it, so it may be.
 */
export function afterRemoval(
  s: SendState,
  v: PlannedVideo,
  outcome: PublishOutcome,
  reported: (key: string) => boolean,
  now = Date.now()
): { send: SendState; removed: boolean; unsure: boolean } {
  const dk = resourceKey(v.document);
  const fk = resourceKey(v.video);
  const keys = [dk, fk];
  // Which placeholders went through: Hub sends each on its own and goes on after one fails, and a
  // Stop in GO leaves the transactions of what it sent. Without an answer for each (no answer in
  // time), either may have.
  const placed = outcome.ok
    ? keys
    : outcome.cancelled
      ? sentBeforeStop(keys, outcome.failed, reported)
      : Object.keys(outcome.failed).length
        ? keys.filter((k) => !outcome.failed[k])
        : outcome.timedOut
          ? keys
          : keys.filter(reported);
  const unsure = !outcome.ok && outcome.timedOut && !reported(dk);
  const listing = placed.includes(dk);
  return {
    removed: listing && !unsure,
    unsure,
    send: {
      ...s,
      // A listing a placeholder may have gone over is published anew by Try again, with its file:
      // else the file alone would go, under a placeholder listing.
      ...(listing
        ? {
            statuses: omit(s.statuses, [dk]),
            failed: { ...s.failed, [dk]: unsure ? REMOVAL_UNSURE : LISTING_REMOVED },
          }
        : {}),
      // The placeholders are on QDN under the same identifiers: rows up to now are not that publish.
      staleUntil: {
        ...s.staleUntil,
        ...Object.fromEntries(placed.map((k) => [k, now])),
      },
    },
  };
}

/**
 * staleUntil once QDN was read right before these keys are sent again (`rows`, by resourceKey:
 * what it lists, null when the node could not say). A placeholder there (a few bytes) is the one
 * "Remove the listing" published, the only stale row such a key has: its time, by the node's clock
 * as this publish's will be, is the cut-off, lowered too when the device's clock is ahead (else
 * Check again misses this publish and sends it twice). Anything else is only ever raised: it can be
 * an older version, listed while the one a Stop took back is not yet, so a key a Stop took back is
 * never lowered. There a device clock ahead of the node can still hide a fresh row from Check
 * again: nothing else tells the node's time of the Stop.
 */
export function staleAfterReading(
  s: SendState,
  rows: Record<string, { at: number; size: number } | null>
): Record<string, number> {
  const out = { ...s.staleUntil };
  for (const [k, row] of Object.entries(rows)) {
    const placeholder =
      row != null && row.at > 0 && row.size <= 64 && !s.takenBack?.includes(k);
    out[k] = placeholder ? row.at : Math.max(out[k] ?? 0, row?.at ?? 0);
  }
  return out;
}

// ---------------------------------------------------------------- how far it got

/**
 * Whether leaving the done view leaves what only this window can still finish: video files whose
 * listings it publishes, listings without their file, playlist entries that do not open yet, a
 * playlist that does not list every video that is up, what a Stop took back after it went
 * through, or what Hub did not answer for.
 */
export function leavesUnfinished(send: SendState): boolean {
  const sum = summaryOf(send);
  return (
    sum.unlisted.length > 0 ||
    sum.orphans.length > 0 ||
    sum.playlistWaits > 0 ||
    !sum.playlistOk ||
    sum.stopped.length > 0 ||
    sum.unsure
  );
}

/** How far the publish got, for the done view and the window's buttons. */
export function summaryOf(send: SendState) {
  const videos = send.plan.videos;
  const up = (r: PublishResource) => isUp(send, resourceKey(r));
  const uploaded = videos.filter((v) => up(v.video));
  const listed = uploaded.filter((v) => up(v.document));
  const unlisted = uploaded.filter((v) => !listed.includes(v));
  // Hub goes on after a resource of a request fails, so a listing can go through without its file.
  const orphans = videos.filter((v) => up(v.document) && !up(v.video));
  // What the playlist should list: a retry sends what these videos still miss.
  const entries = videos.filter((v) => up(v.video) || up(v.document));
  const inList = send.listedInPlaylist;
  const playlistUp =
    Boolean(send.plan.playlist) &&
    isUp(send, playlistKey(send.plan)) &&
    inList != null;
  // Hub publishes a request's resources one by one, so the playlist can go through while a video
  // it names did not: that entry leads nowhere, or to a video that does not play, until it does.
  const playlistWaits = playlistUp
    ? videos.filter((v) => inList!.includes(v.metadataId) && !listed.includes(v)).length
    : 0;
  // A video's subtitles go right after its listing, so they can go through while its file did not.
  const tracks = entries.flatMap((v) => v.subtitles);
  const subs = { sent: tracks.filter((r) => up(r)).length, total: tracks.length };
  const playlistOk =
    !send.plan.playlist ||
    !entries.length ||
    (playlistUp && playlistCurrent(send, entries) && playlistWaits === 0);
  // Of what a Stop took back, what people can see (a video file alone shows nowhere).
  const stopped = (send.takenBack ?? []).filter(
    (k) => !isUp(send, k) && !k.startsWith('VIDEO/')
  );
  return {
    total: videos.length,
    listed,
    uploaded,
    /** Files sent, but nobody sees them on Q-Tube until their listings are published. */
    unlisted,
    /** Listings published without their file: they show on Q-Tube and do not play. */
    orphans,
    /** The playlist went through (it may still lack some videos). */
    playlistUp,
    /** The playlist is published and lists every video sent, and they are all up. */
    playlistOk,
    /** Videos the published playlist lists whose listing or file is not published yet. */
    playlistWaits,
    /** Subtitle tracks of the videos with their file or listing up. */
    subs,
    /**
     * Listings, subtitles or the playlist a Stop in GO took back after they went through, not
     * sent again since: QDN lists them without their data, so they show and do not open.
     */
    stopped,
    unsure: send.unsure.length > 0,
    /**
     * Every video is published, but the playlist does not list them (its request was declined,
     * or it could not be read again): trying again sends just the playlist (and any subtitles).
     */
    onlyPlaylist:
      listed.length === videos.length &&
      !playlistOk &&
      !stopped.length &&
      !send.unsure.length,
    complete:
      listed.length === videos.length &&
      !orphans.length &&
      playlistOk &&
      subs.sent === subs.total,
  };
}
