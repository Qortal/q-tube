// A movie, TV series or trailer publish as it goes (per window and request), and how far it got.
// "Published" shows only once every resource went through.
import clsx from 'clsx';
import { AlertTriangle, Check } from 'lucide-react';
import { HOST } from '../../lib/core';
import { bodySize, orphanListings, type TitlePlan, type TitleRunResult, type TitleStep } from '../../lib/publishTitle';
import { resourceKey, type PublishResource, type ResourceStatus } from '../../lib/publishVideo';
import { SLOW_OK_HINT, useSlowOk } from './slowOk';

/** Rows shown before the list is summed up (a series can have a thousand episodes). */
const ROWS = 60;

const fractionOf = (s: ResourceStatus | undefined) => (!s ? 0 : s.processed ? 1 : s.totalChunks > 0 ? (0.95 * s.chunks) / s.totalChunks : 0);
const weightOf = (r: PublishResource | undefined) => Math.max(r ? bodySize(r) : 0, 1);

/** How far the request in flight is, by size; null before Hub reports anything for it. */
function requestFraction(plan: TitlePlan, step: TitleStep, statuses: Record<string, ResourceStatus>): number | null {
  if (!step.keys.some((k) => statuses[k])) return null;
  const byKey = new Map((plan.resources ?? []).map((r) => [resourceKey(r), r]));
  let done = 0;
  let all = 0;
  for (const k of step.keys) {
    const w = weightOf(byKey.get(k));
    all += w;
    done += w * fractionOf(statuses[k]);
  }
  return all ? done / all : null;
}

export type RowState = 'wait' | 'busy' | 'done' | 'failed' | 'skipped';

export function TitleProgress({
  plan,
  step,
  statuses,
  result,
  landed,
  checking,
}: {
  plan: TitlePlan;
  /** The request in flight (null before the first one). */
  step: TitleStep | null;
  statuses: Record<string, ResourceStatus>;
  /** Set once the run ended. */
  result: TitleRunResult | null;
  /** What went through so far. */
  landed: Set<string>;
  /** Looking on QDN for what Hub did not answer for, before anything is sent again. */
  checking?: boolean;
}) {
  const resources = plan.resources ?? [];
  const fraction = step && !result ? requestFraction(plan, step, statuses) : null;
  const pct = fraction == null ? null : Math.floor(fraction * 100);
  const where = step && step.windows > 1 ? ` (window ${step.window + 1} of ${step.windows})` : '';
  const part = step && step.requests > 1 ? `, part ${step.request + 1} of ${step.requests}` : '';
  // Before the first request, as planned.
  const together = step ? step.oneRequest : !plan.twoSteps;
  const files = !together && step?.step !== 2;
  const trailer = plan.kind === 'trailer';
  const planned = new Set(resources.map(resourceKey));
  // Sent, and Hub has not shown its window yet: after a while, why that can take long.
  const slow = useSlowOk(Boolean(step && !step.waiting && !result && !checking && pct == null), step);
  // Listings that went through while their file did not (Hub goes on after a failure).
  const orphans = result ? orphanListings(plan, landed) : [];
  const orphanKeys = new Set(orphans.map(resourceKey));
  const more = step ? step.request + 1 < step.requests || step.window + 1 < step.windows : (plan.confirmations ?? 1) > 1;

  const stateOf = (r: PublishResource, k: string): { state: RowState; text: string } => {
    if (orphanKeys.has(k)) return { state: 'done', text: 'Sent · its file did not go through' };
    // "Published" only once all of it is: a file shows on Q-Tube through its listing.
    if (landed.has(k)) return { state: 'done', text: result?.ok ? 'Published' : r.service === 'VIDEO' ? 'File sent' : 'Sent' };
    if (result) {
      const why = result.failed[k];
      if (why) return { state: 'failed', text: why };
      const file = resourceKey({ ...r, service: 'VIDEO', identifier: r.identifier.replace(/_metadata$/, '') });
      const fileMissing = r.service === 'DOCUMENT' && planned.has(file) && !landed.has(file);
      return { state: 'skipped', text: fileMissing && result.failed[file] && !result.unsure.includes(file) && !result.cancelled ? 'Not sent: its file did not go through' : 'Not sent yet' };
    }
    if (step?.keys.includes(k)) {
      const s = statuses[k];
      if (step.waiting) return { state: 'wait', text: 'Waiting for the network' };
      if (!s) return { state: 'wait', text: `Waiting for your OK in ${HOST}` };
      return { state: 'busy', text: s.processed ? 'Sent' : `${Math.floor(fractionOf(s) * 100)}%` };
    }
    return { state: 'wait', text: 'Waiting' };
  };

  const rows = resources.map((r) => {
    const k = resourceKey(r);
    return { k, label: plan.labels?.[k] ?? r.identifier, ...stateOf(r, k) };
  });
  // Problems first, so they are never cut off; in a list too long to show, then what is being sent
  // now; then the rest in sending order.
  const now = new Set(rows.length > ROWS && step && !result ? step.keys : []);
  const rank = (r: (typeof rows)[number]) => (r.state === 'failed' ? 0 : now.has(r.k) ? 1 : 2);
  const ordered = [0, 1, 2].flatMap((n) => rows.filter((r) => rank(r) === n));
  const shown = ordered.slice(0, ROWS);
  const done = rows.filter((r) => r.state === 'done').length;

  return (
    <div className="pub-progress pub-tprogress">
      <div className="pub-progress-head">
        {result ? (
          <>
            <p className="pub-step">{result.ok ? 'Done' : result.cancelled ? 'Stopped' : 'Not everything went through'}</p>
            <p className="pub-progress-title" aria-live="polite">
              {result.ok ? 'Published' : `${done} of ${rows.length} went through`}
            </p>
            <p className="pub-hint">
              {result.ok
                ? 'Others may need a minute or two to see it.'
                : result.unsure.length
                  ? `${HOST} did not answer in time and may still be publishing. Wait a few minutes, then press Check again: what is on QDN by then is not sent again.`
                  : orphans.length
                    ? `${orphans.length === 1 ? 'A listing is' : `${orphans.length} listings are`} published, but ${orphans.length === 1 ? 'its video file' : 'their video files'} did not go through: ${orphans.length === 1 ? 'it shows' : 'they show'} on Q-Tube and ${orphans.length === 1 ? 'does' : 'do'} not play. Try again sends only what has not gone through, under the same identifiers, so nothing is published twice.`
                    : result.takenBack.length
                      ? 'Publishing was stopped after some parts went through. They are on QDN without their data until Try again sends them again, under the same identifiers.'
                      : 'Try again sends only what has not gone through, under the same identifiers, so nothing is published twice.'}
            </p>
          </>
        ) : checking ? (
          <>
            <p className="pub-step">Checking QDN</p>
            <p className="pub-progress-title" aria-live="polite">
              Looking for what already went through…
            </p>
            <div className="pub-bar lg indeterminate" role="progressbar" aria-label="Checking QDN" aria-valuetext="Checking">
              <span />
            </div>
            <p className="pub-hint">Only what is not on QDN yet is sent again.</p>
          </>
        ) : (
          <>
            <p className="pub-step">
              {trailer
                ? 'Trailer'
                : together
                  ? `Publishing${where}${part}`
                  : files
                    ? `Step 1 of 2 — publish the video files${where}${part}`
                    : `Step 2 of 2 — publish the listings${where}${part}`}
            </p>
            <p className="pub-progress-title" aria-live="polite">
              {!step
                ? 'Getting ready…'
                : step.waiting
                  ? 'Waiting for the network to confirm earlier transactions — about a minute…'
                  : pct == null
                    ? `Waiting for your OK in ${HOST}`
                    : pct >= 100
                      ? 'Almost done'
                      : trailer
                        ? `Publishing the trailer… ${pct}%`
                        : together
                          ? `Publishing… ${pct}%`
                          : files
                            ? `Publishing the video files… ${pct}%`
                            : `Publishing the listings… ${pct}%`}
            </p>
            <div
              className={clsx('pub-bar lg', pct == null && 'indeterminate')}
              role="progressbar"
              aria-label={trailer ? 'Publishing the trailer' : together ? 'Publishing' : files ? 'Publishing the video files' : 'Publishing the listings'}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
              aria-valuetext={pct == null ? 'Waiting for confirmation' : `${pct}%`}
            >
              <span style={{ width: `${pct ?? 0}%` }} />
            </div>
            <p className="pub-hint">
              {together && !trailer
                ? more
                  ? `Keep Q-Tube open: the next part is sent from here once this one is done, and ${HOST} asks again for it.`
                  : 'Keep Q-Tube open until it finishes. Big files take a while.'
                : files && !trailer
                  ? `Keep Q-Tube open: the listings are published from here once the files are sent. ${HOST} asks again for them.`
                  : 'Almost there. Keep Q-Tube open until it finishes.'}
            </p>
            {slow && (
              <p className="pub-hint pub-slow-ok" role="status">
                {SLOW_OK_HINT}
              </p>
            )}
          </>
        )}
      </div>
      <ul className="pub-tlist">
        {shown.map((r) => (
          <li key={r.k} className={clsx('pub-tlist-row', r.state)}>
            <span className="pub-tlist-icon" aria-hidden="true">
              {r.state === 'done' ? <Check /> : r.state === 'failed' ? <AlertTriangle /> : r.state === 'busy' ? <span className="spinner" /> : <span className="dot" />}
            </span>
            <span className="pub-tlist-label">{r.label}</span>
            <span className="pub-tlist-state">{r.text}</span>
          </li>
        ))}
        {ordered.length > shown.length && <li className="pub-tlist-more">and {ordered.length - shown.length} more</li>}
      </ul>
    </div>
  );
}
