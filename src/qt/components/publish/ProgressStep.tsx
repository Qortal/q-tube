// The publish window while publishing, and once it is done. Publishing is one request, confirmed
// once in Qortal Hub: each video file, then its listing (the details people see on Q-Tube), its
// subtitles, then the playlist. On a public node with a large file it takes two: step 1 sends the
// video files, step 2 the listings of the videos that went through.
import clsx from 'clsx';
import { AlertTriangle, Captions, Check, ListVideo, Play } from 'lucide-react';
import { HOST } from '../../lib/core';
import {
  playlistKey,
  resourceKey,
  type PlannedVideo,
  type ResourceStatus,
} from '../../lib/publishVideo';
import { isUp, LISTING_REMOVED, REMOVAL_UNSURE, summaryOf, type SendState } from './sendState';
import { SLOW_OK_HINT, useSlowOk } from './slowOk';

type Stage = {
  text: string;
  fraction: number | null;
  state: 'wait' | 'busy' | 'done' | 'failed';
};

const fractionOf = (s: ResourceStatus | undefined) =>
  !s
    ? 0
    : s.processed
      ? 1
      : s.totalChunks > 0
        ? (0.95 * s.chunks) / s.totalChunks
        : 0;

/** This request's progress, by size, or null before Hub reports anything for it. */
function stepFraction(send: SendState): number | null {
  if (!send.pending.some((k) => send.statuses[k])) return null;
  const weights = new Map<string, number>();
  // Listings, subtitles and the playlist weigh their text: next to a video, next to nothing.
  const textSize = (data64?: string) => Math.max(((data64?.length ?? 0) * 3) / 4, 1);
  for (const v of send.plan.videos) {
    weights.set(resourceKey(v.video), Math.max(v.video.file?.size ?? 0, 1));
    weights.set(resourceKey(v.document), textSize(v.document.data64));
    for (const r of v.subtitles) weights.set(resourceKey(r), textSize(r.data64));
  }
  let done = 0;
  let all = 0;
  for (const k of send.pending) {
    const w = weights.get(k) ?? 1;
    all += w;
    done += w * fractionOf(send.statuses[k]);
  }
  return all ? done / all : null;
}

function stageOf(send: SendState, v: PlannedVideo, started: boolean): Stage {
  const fk = resourceKey(v.video);
  const dk = resourceKey(v.document);
  if (isUp(send, dk) && isUp(send, fk))
    return { text: 'Published', fraction: 1, state: 'done' };
  // The listing went through without its file (Hub goes on after a failure): trying again sends
  // the file, and this row shows its progress then.
  if (isUp(send, dk) && !(send.sending && send.pending.includes(fk))) {
    // Hub's reason, such as the node being out of space, tells what to fix before trying again.
    const why = send.failed[fk];
    return {
      text: send.unsure.includes(fk)
        ? 'Listing published · no answer yet for its file'
        : `Listing published · its file did not go through${why && why !== 'Not published' ? `: ${why}` : ''}`,
      fraction: null,
      state: 'failed',
    };
  }
  const removal = send.failed[dk];
  if ((removal === LISTING_REMOVED || removal === REMOVAL_UNSURE) && !(send.sending && send.pending.includes(dk)))
    return { text: removal, fraction: null, state: 'failed' };
  if (send.failed[fk]) {
    if (send.unsure.includes(fk))
      return {
        text: 'No answer yet: it may still be sending',
        fraction: null,
        state: 'failed',
      };
    return { text: send.failed[fk], fraction: null, state: 'failed' };
  }
  const fs = send.statuses[fk];
  if (isUp(send, fk)) {
    // Step 2: the listing.
    if (send.failed[dk])
      return {
        text: send.unsure.includes(dk)
          ? 'File sent · no answer yet for its listing'
          : 'File sent · its listing was not published',
        fraction: null,
        state: 'failed',
      };
    const ds = send.statuses[dk];
    if (send.sending && send.pending.includes(dk)) {
      if (ds)
        return {
          text: 'Publishing its listing…',
          fraction: 0.98,
          state: 'busy',
        };
      return {
        text: started ? 'File sent · listing waits its turn' : 'File sent',
        fraction: 0.96,
        state: 'busy',
      };
    }
    if (send.sending || send.checking)
      return { text: 'File sent · listing next', fraction: 0.96, state: 'busy' };
    return {
      text: 'File sent · its listing is not published yet',
      fraction: null,
      state: 'failed',
    };
  }
  // Step 1: the file.
  if (send.sending && send.pending.includes(fk)) {
    if (fs?.retry)
      return {
        text: 'The node is busy, trying again…',
        fraction: fractionOf(fs),
        state: 'busy',
      };
    if (fs && fs.totalChunks > 0 && fs.chunks >= fs.totalChunks)
      return { text: 'Finishing on your node…', fraction: 0.95, state: 'busy' };
    if (fs && fs.totalChunks > 0)
      return {
        text: `Publishing ${Math.floor((100 * fs.chunks) / fs.totalChunks)}%`,
        fraction: fractionOf(fs),
        state: 'busy',
      };
    return {
      text: started ? 'Waiting its turn…' : `Waiting for your OK in ${HOST}…`,
      fraction: null,
      state: 'wait',
    };
  }
  if (send.sending || send.checking)
    return { text: 'Waiting…', fraction: null, state: 'wait' };
  return { text: 'Not published', fraction: null, state: 'failed' };
}

/** A service's words: in a list of several kinds, alone for one resource, alone for several. */
const KINDS: [service: string, listed: string, one: string, several: string][] = [
  ['VIDEO', 'files', 'the video file', 'the video files'],
  ['DOCUMENT', 'listings', 'the listing', 'the listings'],
  ['FILE', 'subtitles', 'the subtitles', 'the subtitles'],
  ['PLAYLIST', 'playlist', 'the playlist', 'the playlist'],
];

/**
 * What the request Hub asks about holds, for "files, listings and playlist together" (or "the
 * listing" alone). Before it is known (no request yet), what the whole publish holds.
 */
function whatItHolds(send: SendState): { together: boolean; text: string } {
  const services = send.pending.length
    ? send.pending.map((k) => k.slice(0, k.indexOf('/')))
    : [
        'VIDEO',
        'DOCUMENT',
        ...(send.plan.videos.some((v) => v.subtitles.length) ? ['FILE'] : []),
        ...(send.plan.playlist ? ['PLAYLIST'] : []),
      ];
  const kinds = KINDS.filter(([s]) => services.includes(s));
  if (kinds.length > 1) {
    const words = kinds.map(([, listed]) => listed);
    return { together: true, text: `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` };
  }
  const [service, , one, several] = kinds[0] ?? KINDS[0];
  return { together: false, text: services.filter((s) => s === service).length > 1 ? several : one };
}

export function ProgressView({
  send,
  covers,
}: {
  send: SendState;
  covers: Record<string, string>;
}) {
  const fraction = stepFraction(send);
  const started = fraction != null;
  const pct = fraction == null ? null : Math.floor(fraction * 100);
  const together = send.oneRequest;
  const listings = !together && send.step === 2;
  const parts = send.batch && send.batch.of > 1 ? send.batch : null;
  const part = parts ? ` (part ${parts.at + 1} of ${parts.of})` : '';
  const holds = whatItHolds(send);
  // Sent, and Hub has not shown its window yet: after a while, why that can take long.
  const slow = useSlowOk(send.sending && !send.checking && !send.waiting && !send.preparing && !started, send.pending);
  return (
    <div className="pub-progress">
      <div className="pub-progress-head">
        <p className="pub-step">
          {send.checking
            ? 'Checking QDN'
            : together
              ? `Publishing${part}`
              : listings
                ? `Step 2 of 2 — publish the listings${part}`
                : `Step 1 of 2 — publish the video files${part}`}
        </p>
        <p className="pub-progress-title" aria-live="polite">
          {send.checking
            ? 'Looking for what already went through…'
            : send.waiting
              ? 'Waiting for the network to confirm earlier transactions — about a minute…'
              : send.preparing
                ? 'Getting the playlist ready…'
                : !send.sending
                  ? 'Getting ready…'
                  : !started
              ? `Waiting for your OK in ${HOST}`
              : pct! >= 100
                ? 'Almost done'
                : together
                  ? `Publishing… ${pct}%`
                  : listings
                    ? `Publishing the listings… ${pct}%`
                    : `Publishing the video files… ${pct}%`}
        </p>
        <div
          className={clsx('pub-bar lg', !started && 'indeterminate')}
          role="progressbar"
          aria-label={together ? 'Publishing' : listings ? 'Publishing the listings' : 'Publishing the video files'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
          aria-valuetext={
            pct == null
              ? send.checking
                ? 'Checking'
                : 'Waiting for confirmation'
              : `${pct}%`
          }
        >
          <span style={{ width: `${pct ?? 0}%` }} />
        </div>
        <p className="pub-hint">
          {send.checking
            ? 'Only what is not on QDN yet is sent again.'
            : together
              ? started
                ? parts && parts.at + 1 < parts.of
                  ? 'Keep Q-Tube open: the next part is sent from here once this one is done. Big videos take a while.'
                  : 'Keep Q-Tube open until it finishes. Big videos take a while.'
                : holds.together
                  ? `${HOST} shows the fee and asks you to confirm once${parts ? ' for each part' : ''}: ${holds.text} together.`
                  : `${HOST} shows the fee and asks you to confirm ${holds.text}.`
              : started
                ? listings
                  ? 'Almost there. Keep Q-Tube open until it finishes.'
                  : 'Keep Q-Tube open: the listings are published from here once the videos are up. Big videos take a while.'
                : listings
                  ? `The video files are sent. ${HOST} asks once more, for their listings: the title, description and thumbnail people see on Q-Tube.`
                  : `You publish through a public node, which may refuse large files, so ${HOST} asks twice: first for the videos, then for the listings of those that went through.`}
        </p>
        {slow && (
          <p className="pub-hint pub-slow-ok" role="status">
            {SLOW_OK_HINT}
          </p>
        )}
      </div>
      <ResultList send={send} covers={covers} started={started} />
    </div>
  );
}

function ResultList({
  send,
  covers,
  started,
  onWatch,
}: {
  send: SendState;
  covers: Record<string, string>;
  started: boolean;
  onWatch?: (metadataId: string) => void;
}) {
  const playlist = send.plan.playlist;
  const plKey = playlistKey(send.plan);
  const { uploaded, orphans, playlistUp, playlistOk, playlistWaits, subs } = summaryOf(send);
  const tracks = send.plan.videos.flatMap((v) => v.subtitles);
  const subsBusy = send.sending || send.checking;
  const subsState: Stage['state'] = subs.total && subs.sent === subs.total ? 'done' : subsBusy ? (subs.sent ? 'busy' : 'wait') : 'failed';
  const subsProblem = tracks.map((r) => send.failed[resourceKey(r)]).find(Boolean);
  const plState: Stage['state'] = send.failed[plKey]
    ? 'failed'
    : send.sending && send.pending.includes(plKey)
      ? send.statuses[plKey]
        ? 'busy'
        : 'wait'
      : (uploaded.length || orphans.length) && playlistOk
        ? 'done'
        : send.sending || send.checking
          ? 'wait'
          : 'failed';
  const plText = send.failed[plKey]
    ? send.unsure.includes(plKey)
      ? 'No answer yet'
      : send.failed[plKey]
    : plState === 'busy'
      ? 'Updating…'
      : plState === 'wait'
        ? playlistWaits
          ? 'Updated · waits for its videos'
          : send.oneRequest
            ? 'With the videos'
            : send.step === 2 && send.sending
              ? 'With the listings'
              : 'After the videos'
        : plState === 'done'
          ? 'Updated'
          : playlistWaits === 1
            ? 'Updated · one of its videos is not fully published yet'
            : playlistWaits
              ? `Updated · ${playlistWaits} of its videos are not fully published yet`
              : playlistUp
                ? 'Updated · some videos are not in it yet'
                : 'Not updated';
  return (
    <ul className="pub-results">
      {send.plan.videos.map((v) => {
        const st = stageOf(send, v, started);
        return (
          <li key={v.identifier} className={clsx('pub-result', st.state)}>
            <img
              className="pub-result-thumb"
              src={covers[v.identifier]}
              alt=""
            />
            <div className="pub-result-text">
              <span className="pub-result-title">{v.title}</span>
              <span className="pub-result-state">
                {st.state === 'done' && <Check aria-hidden="true" />}
                {st.state === 'failed' && <AlertTriangle aria-hidden="true" />}
                {st.text}
              </span>
              {st.state === 'busy' && (
                <span className="pub-bar" aria-hidden="true">
                  <span
                    style={{
                      width: `${Math.round((st.fraction ?? 0) * 100)}%`,
                    }}
                  />
                </span>
              )}
            </div>
            {onWatch && st.state === 'done' && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onWatch(v.metadataId)}
                aria-label={`Watch ${v.title}`}
              >
                <Play aria-hidden="true" />
                Watch
              </button>
            )}
          </li>
        );
      })}
      {playlist && (
        <li className={clsx('pub-result', plState)}>
          <span className="pub-result-thumb icon" aria-hidden="true">
            <ListVideo />
          </span>
          <div className="pub-result-text">
            <span className="pub-result-title">
              Playlist “{playlist.title}”
            </span>
            <span className="pub-result-state">
              {plState === 'done' && <Check aria-hidden="true" />}
              {plState === 'failed' && <AlertTriangle aria-hidden="true" />}
              {plText}
            </span>
          </div>
        </li>
      )}
      {tracks.length > 0 && (
        <li className={clsx('pub-result', subsState)}>
          <span className="pub-result-thumb icon" aria-hidden="true">
            <Captions />
          </span>
          <div className="pub-result-text">
            <span className="pub-result-title">
              {tracks.length === 1 ? tracks[0].title : `${tracks.length} subtitle files`}
            </span>
            <span className="pub-result-state">
              {subsState === 'done' && <Check aria-hidden="true" />}
              {subsState === 'failed' && <AlertTriangle aria-hidden="true" />}
              {subsState === 'done'
                ? 'Published'
                : subsState === 'failed'
                  ? `${subs.sent ? `${subs.sent} of ${tracks.length} published` : 'Not published'}${subsProblem ? ` · ${subsProblem}` : ''}`
                  : send.sending && subs.sent && (send.oneRequest || send.step === 2)
                    ? `${subs.sent} of ${tracks.length} published`
                    : send.oneRequest
                      ? 'With their videos'
                      : 'After the listings'}
            </span>
          </div>
        </li>
      )}
    </ul>
  );
}

export function DoneView({
  send,
  covers,
  onWatch,
  onRetry,
  onRemove,
  removing,
}: {
  send: SendState;
  covers: Record<string, string>;
  onWatch: (metadataId: string) => void;
  onRetry: () => void;
  /** Removes the listings published without their file. */
  onRemove: () => void;
  removing: boolean;
}) {
  const s = summaryOf(send);
  const total = s.total;
  const published = s.listed.length;
  const filesMissing = total - s.uploaded.length;
  const single = total === 1 && s.complete ? send.plan.videos[0] : null;
  const n = s.unlisted.length;
  const o = s.orphans.length;
  // Everything is up but some subtitles.
  const onlySubs = !s.complete && !n && !o && !s.unsure && published === total && s.playlistOk;
  // Every video is up, the playlist is not: trying again sends it, not listings.
  const pl = send.plan.playlist;
  const addLabel = pl?.kind === 'existing' ? 'Add to the playlist' : 'Publish the playlist';
  return (
    <div className="pub-done">
      <div
        className={clsx('pub-done-icon', !s.complete && 'warn')}
        aria-hidden="true"
      >
        {s.complete ? <Check /> : <AlertTriangle />}
      </div>
      <p className="pub-done-title">
        {s.complete
          ? total === 1
            ? 'Your video is published'
            : `${total} videos published`
          : onlySubs
            ? 'Published without all subtitles'
            : s.onlyPlaylist
            ? pl?.kind === 'existing'
              ? 'Published, not added to the playlist'
              : 'Published without the playlist'
            : published === 0
            ? n
              ? 'Not listed yet'
              : o === total
                ? o === 1
                  ? 'The video file did not go through'
                  : 'The video files did not go through'
                : 'Not published'
            : `${published} of ${total} published`}
      </p>
      <p className="pub-hint">
        {s.complete
          ? total === 1
            ? 'It can take a minute or two before others see it. Keep Qortal running so others can fetch it from you.'
            : 'It can take a minute or two before others see them. Keep Qortal running so others can fetch them from you.'
          : onlySubs
            ? `${s.subs.sent} of ${s.subs.total} subtitle files went through. Try again here, or add them later from the video: More → Subtitles.`
            : s.unsure
            ? `${HOST} did not answer in time, so some parts may still be publishing. Wait a few minutes, then check again: what is already on QDN is not sent twice.`
            : o
            ? `${o === 1 ? `The listing of “${s.orphans[0].title}” is` : `${o} listings are`} published, but ${o === 1 ? 'its video file' : 'their video files'} did not go through: ${o === 1 ? 'it shows' : 'they show'} on Q-Tube and ${o === 1 ? 'does' : 'do'} not play. Try again sends only the ${o === 1 ? 'file' : 'files'}, under the same identifier${o === 1 ? '' : 's'}.`
            : s.stopped.length
            ? 'Publishing was stopped after some parts went through. They are on QDN without their data, so they show on Q-Tube and do not open until Try again sends them again, under the same identifiers.'
            : s.onlyPlaylist
            ? `${total === 1 ? 'The video is' : 'The videos are'} on Q-Tube, but the playlist “${pl?.title}” does not list ${total === 1 ? 'it' : 'them'} yet. ${addLabel} sends ${s.subs.sent < s.subs.total ? 'it, and the subtitles that did not go through' : 'just the playlist'}.`
            : n
              ? `${n === 1 ? 'A video file is' : `${n} video files are`} sent, but nobody sees ${n === 1 ? 'it' : 'them'} on Q-Tube until ${n === 1 ? 'its listing is' : 'their listings are'} published.`
              : 'Some parts did not go through. Try again: what is already up is not sent twice.'}
      </p>
      {single ? (
        <figure className="pub-done-card">
          <img src={covers[single.identifier]} alt="" />
          <figcaption>{single.title}</figcaption>
        </figure>
      ) : (
        <ResultList send={send} covers={covers} started onWatch={onWatch} />
      )}
      {!s.complete && (
        <button type="button" className="btn btn-primary" onClick={onRetry} disabled={removing}>
          {s.unsure
            ? 'Check again'
            : onlySubs
              ? 'Publish the subtitles'
              : s.onlyPlaylist
              ? addLabel
              : filesMissing === 0 && n
              ? 'Publish the listings'
              : 'Try again'}
        </button>
      )}
      {o > 0 && !s.unsure && (
        <button type="button" className="btn" onClick={onRemove} disabled={removing}>
          {o === 1 ? 'Remove the listing' : 'Remove the listings'}
        </button>
      )}
    </div>
  );
}
