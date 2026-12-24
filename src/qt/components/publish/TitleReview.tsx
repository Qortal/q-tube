// What a movie, TV series or trailer publish will send, before the first Hub confirmation: the
// checklist, the resources and their fee, how often Hub will ask, the balance, and anything a
// public node may refuse.
import clsx from 'clsx';
import { AlertTriangle, Check, Circle, Info } from 'lucide-react';
import { genreTags } from '../../lib/genres';
import { draftFiling } from '../../lib/titleDraft';
import { HOST } from '../../lib/core';
import { qort } from '../../lib/format';
import type { TitleKind, TitlePlan } from '../../lib/publishTitle';
import type { PublishDraft } from '../../lib/subscreen/types/publish';

export interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
  /** Publish waits for it. */
  required: boolean;
}

const pad = (n?: number) => (n == null ? '' : String(n).padStart(2, '0'));
const code = (e: PublishDraft['episodes'][number]) =>
  e.season != null && e.episode != null ? `S${pad(e.season)}E${pad(e.episode)}` : e.episode != null ? `E${pad(e.episode)}` : '';

/** Episode codes used by more than one episode (S01E02 twice). */
export function duplicateCodes(draft: PublishDraft): string[] {
  const seen = new Map<string, number>();
  for (const e of draft.episodes) {
    const c = code(e);
    if (c) seen.set(c, (seen.get(c) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([c]) => c);
}

/** Subscreen's publish checklist: title, year, genre, poster, at least one file, no duplicate codes. */
export function titleChecklist(kind: TitleKind, draft: PublishDraft): ChecklistItem[] {
  if (kind === 'trailer') return [{ key: 'file', label: 'Trailer file', done: Boolean(draft.trailer), required: true }];
  const series = kind === 'series';
  const dupes = series ? duplicateCodes(draft) : [];
  const joining = series && Boolean(draft.addTo);
  return [
    { key: 'title', label: 'Title', done: Boolean(draft.title.trim()), required: true },
    {
      key: 'file',
      label: series ? (draft.episodes.length ? `${draft.episodes.length} ${draft.episodes.length === 1 ? 'episode' : 'episodes'}` : 'At least one episode') : 'Video file',
      done: series ? draft.episodes.length > 0 : Boolean(draft.file),
      required: true,
    },
    ...(series ? [{ key: 'codes', label: dupes.length ? `Episode codes used twice: ${dupes.join(', ')}` : 'No episode code used twice', done: dupes.length === 0, required: false }] : []),
    ...(joining ? [] : [{ key: 'year', label: series ? 'First year' : 'Year', done: Boolean(draft.year), required: false }]),
    ...(joining ? [] : [{ key: 'genre', label: 'Genres', done: Boolean(draft.genres?.length || draft.subcategory), required: false }]),
    ...(joining ? [] : [{ key: 'poster', label: 'Poster', done: Boolean(draft.coverImage), required: false }]),
  ];
}

/** Why Publish cannot be pressed yet, in words (empty when it can). */
export function reviewBlockers(kind: TitleKind, draft: PublishDraft, plan: TitlePlan | null, balance: number | null | undefined): string[] {
  const out = titleChecklist(kind, draft)
    .filter((c) => c.required && !c.done)
    .map((c) => `${c.label} is missing.`);
  if (!plan) return out;
  out.push(...plan.tooBig);
  if (typeof balance === 'number' && plan.feeQort > balance) out.push(notEnough(plan.feeQort, balance));
  return out;
}

const notEnough = (fee: number, balance: number) => `Not enough QORT: ${fee.toFixed(2)} needed, ${balance.toFixed(2)} available.`;

/** "Qortal Hub will ask you once.", in two steps "… 6 times: 3 × video files, 3 × listings." */
export function confirmationsText(plan: TitlePlan): string {
  const n = plan.confirmations;
  const files = plan.fileRequests ?? 0;
  const listings = plan.listingRequests ?? 0;
  const times = n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
  const parts = plan.kind === 'trailer' || !plan.twoSteps ? '' : [files ? `${files} × video files` : '', listings ? `${listings} × listings` : ''].filter(Boolean).join(', ');
  return `${HOST} will ask you ${times}${parts ? `: ${parts}` : ''}.`;
}

export function TitleReview({
  kind,
  draft,
  plan,
  name,
  balance,
  planning,
}: {
  kind: TitleKind;
  draft: PublishDraft;
  plan: TitlePlan | null;
  name: string;
  balance: number | null | undefined;
  /** While the plan is made: what is being done and how far (0..1). */
  planning: { text: string; fraction: number } | null;
}) {
  const checklist = titleChecklist(kind, draft);
  const series = kind === 'series';
  const genre = genreTags(draftFiling(draft))
    .map((g) => g.name)
    .join(', ');
  const credits = (draft.credits ?? []).filter((c) => c.displayName.trim()).length;
  const low = plan && typeof balance === 'number' && plan.feeQort > balance;
  // Windows of episodes matter in two steps only.
  const windows = plan?.windows.length ?? 0;
  const subtitles = plan?.resources?.filter((r) => r.service === 'FILE').length ?? 0;

  return (
    <div className="pub-review">
      <div className="pub-review-head">
        <div className={clsx('pub-review-poster', !draft.coverImage && 'empty')} aria-hidden="true">
          {draft.coverImage && <img src={draft.coverImage} alt="" />}
        </div>
        <div className="pub-review-what">
          <p className="pub-step">{kind === 'movie' ? 'Movie' : kind === 'series' ? (draft.addTo ? `Episodes for “${draft.addTo.title}”` : 'TV Series') : 'Trailer'}</p>
          <p className="pub-review-title">{draft.title.trim() || 'Untitled'}</p>
          <p className="pub-hint">
            {[draft.year && kind !== 'trailer' ? String(draft.year) : '', genre, series ? `${draft.episodes.length} ${draft.episodes.length === 1 ? 'episode' : 'episodes'}` : '', credits && !draft.addTo ? `${credits} in cast & crew` : '', draft.trailer && !draft.addTo && kind !== 'trailer' ? 'trailer' : '', `as ${name}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </div>

      <ul className="pub-checklist" aria-label="Checklist">
        {checklist.map((c) => (
          <li key={c.key} className={clsx(c.done ? 'done' : c.required ? 'missing' : 'open')}>
            {c.done ? <Check aria-hidden="true" /> : c.required ? <AlertTriangle aria-hidden="true" /> : <Circle aria-hidden="true" />}
            <span>{c.label}</span>
            <span className="sr-only">{c.done ? 'done' : c.required ? 'missing, needed to publish' : 'not set'}</span>
          </li>
        ))}
      </ul>

      {planning && !plan && (
        <div className="pub-review-planning" role="status">
          <span className="spinner" aria-hidden="true" />
          <span>{planning.text}</span>
          <span className="pub-bar" aria-hidden="true">
            <span style={{ width: `${Math.round(planning.fraction * 100)}%` }} />
          </span>
        </div>
      )}

      {plan && (
        <>
          {plan.notices?.map((n) => (
            <div key={n} className="pub-note info">
              <Info aria-hidden="true" />
              <div>{n}</div>
            </div>
          ))}
          {plan.tooBig.map((n) => (
            <div key={n} className="pub-note danger" role="alert">
              <AlertTriangle aria-hidden="true" />
              <div>{n}</div>
            </div>
          ))}
          {plan.publicNodeWarnings.length > 0 && (
            <div className="pub-note warning">
              <AlertTriangle aria-hidden="true" />
              <div>
                You are connected through a public node. Public nodes may refuse files over 1 MB, so{' '}
                {plan.publicNodeWarnings.length === 1 ? `“${plan.publicNodeWarnings[0]}”` : `${plan.publicNodeWarnings.length} of these files`} may not publish. A Qortal node of your
                own takes large videos.
              </div>
            </div>
          )}
          <dl className="pub-review-numbers">
            <div>
              <dt>To publish</dt>
              <dd>
                {plan.resourceCount} {plan.resourceCount === 1 ? 'resource' : 'resources'} · {qort(plan.feeQort)}
              </dd>
            </div>
            {subtitles > 0 && (
              <div>
                <dt>Subtitles</dt>
                <dd>{subtitles === 1 ? '1 file' : `${subtitles} files`}</dd>
              </div>
            )}
            <div>
              <dt>Confirmations</dt>
              <dd>{confirmationsText(plan)}</dd>
            </div>
            {typeof balance === 'number' && (
              <div className={clsx(low && 'low')}>
                <dt>Your balance</dt>
                <dd>{qort(balance)}</dd>
              </div>
            )}
          </dl>
          {low && (
            <div className="pub-note danger" role="alert">
              <AlertTriangle aria-hidden="true" />
              <div>{notEnough(plan.feeQort, balance as number)}</div>
            </div>
          )}
          {kind !== 'trailer' && (
            <p className="pub-hint">
              {plan.twoSteps
                ? `A public node may refuse large files, so publishing goes in two steps and ${HOST} asks twice as often: first for the video files, then for their listings (the details people see), only for the files that went through.`
                : `Each video file goes in the same request as its listing (the details people see), so ${HOST} asks once for up to 20 resources.`}
              {plan.twoSteps && windows > 1 && ` The episodes go in ${windows} parts of up to ${plan.windowSize ?? 12}.`}
            </p>
          )}
        </>
      )}
    </div>
  );
}
