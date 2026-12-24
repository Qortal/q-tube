// At the foot of the page for older titles (pages/OlderGenres.tsx): how many titles something is picked
// for, what publishing them costs and how often Hub asks, then how far it is, then how it ended.
import clsx from 'clsx';
import { X } from 'lucide-react';
import { HOST } from '../../lib/core';
import { num, qort } from '../../lib/format';
import {
  payable,
  requestsOf,
  resourcesOf,
  type Job,
} from '../../lib/olderGenres/picks';
import { publishGenres } from '../../lib/olderGenres/publish';
import {
  endSeen,
  isPageOpen,
  stopAfterThese,
  useGenreRun,
  type End,
  type Run,
} from '../../lib/olderGenres/run';
import { PER_REQUEST } from '../../lib/publishVideo';
import { queryClient, useBalance, useSession } from '../../lib/queries';
import { channelPath, navigate } from '../../lib/router';
import { toast } from '../../lib/store';
import { useUnitFee } from '../../lib/unitFee';
import { SLOW_OK_HINT, useSlowOk } from '../publish/slowOk';
import { Button, IconButton, Progress } from '../ui';

const titles = (n: number) => `${num(n)} title${n === 1 ? '' : 's'}`;

/** How it ended, and what that means for the rest. */
function ending({ why, published, already, left, message }: End) {
  const title =
    published || !already
      ? `${published ? titles(published) : 'Nothing was'} published`
      : `${titles(already)} had new genres already`;
  const rest =
    left === 1 ? 'One is still picked.' : `${num(left)} are still picked.`;
  const text = {
    all: left
      ? `${titles(left)} could not be published. The reason is beside ${left === 1 ? 'it' : 'each'}.`
      : published
        ? 'The new genres show once the network has confirmed them, in a few minutes.'
        : 'Nothing had to be published.',
    stopped: `Stopped. ${rest}`,
    declined: `Declined in ${HOST}. ${rest}`,
    taken: `Stopped in ${HOST} after some had gone out. Those do not open until you publish them again.`,
    quiet: `${HOST} did not answer. If its question is still open there, answer it first.`,
    busy: 'The network is still confirming your earlier transactions. Try again in a few minutes.',
    away: 'Your node does not answer. Try again in a moment.',
    failed: message ?? '',
  }[why];
  return { title, text, fine: why === 'all' && !left };
}

async function publish(
  name: string,
  jobs: readonly Job[],
  publicKey: string | undefined
): Promise<void> {
  try {
    const end = await publishGenres(name, jobs, publicKey);
    void queryClient.invalidateQueries({ queryKey: ['balance'] });
    // Its page tells it in the bar.
    if (!end || isPageOpen(name)) return;
    const { title, text, fine } = ending(end);
    if (fine) toast.success(title, text);
    else
      toast.info(title, text, {
        label: 'Open',
        onClick: () => navigate(channelPath(name, 'genres')),
      });
  } catch (e) {
    toast.fail('Could not publish the genres', e);
  }
}

function Running({ run, fee }: { run: Run; fee: number }) {
  const { step, of, done, from, to, count, through, stopping } = run;
  const asked = step === 'confirm' && !through;
  const slow = useSlowOk(asked, run.partsDone);
  const last = step === 'confirm' && run.last;
  return (
    <div className="og-bar">
      <div className="grow" role="status">
        <b>
          {step === 'confirm'
            ? of === 1
              ? 'Publishing one title'
              : from === 1 && to === of
                ? `Publishing ${titles(of)}`
                : from === to
                  ? `Publishing title ${num(from)} of ${num(of)}`
                  : `Publishing titles ${num(from)} to ${num(to)} of ${num(of)}`
            : step === 'room'
              ? 'Waiting for the network'
              : 'Reading your titles…'}
        </b>
        <small>
          {step === 'room'
            ? 'It confirms your earlier transactions first, which takes about a minute.'
            : asked
              ? `Waiting for your OK in ${HOST} (${qort(fee * count)}).`
              : step === 'confirm'
                ? `${num(through)} of ${num(count)} sent.`
                : `${num(done)} of ${num(of)} are done.`}
          {stopping && !last && ' Stops after these.'}
          {slow && ` ${SLOW_OK_HINT}`}
        </small>
        <Progress value={(run.partsDone + through) / run.parts} />
      </div>
      {!last && (
        <Button disabled={stopping || step === 'read'} onClick={stopAfterThese}>
          {step === 'room' ? 'Stop' : 'Stop after these'}
        </Button>
      )}
    </div>
  );
}

export function PublishBar({
  name,
  jobs,
  asked,
  showing,
  onShow,
}: {
  name: string;
  /** What is picked and can be published now. */
  jobs: readonly Job[];
  /** How many more Hub was asked about before this page was closed, and may still send. */
  asked: number;
  /** The list has just those now. */
  showing: boolean;
  onShow: () => void;
}) {
  const session = useSession();
  const fee = useUnitFee();
  const balance = useBalance(Boolean(session)).data;
  const run = useGenreRun((s) => s.run);
  const mine = run?.name === name ? run : null;
  if (mine?.step) return <Running run={mine} fee={fee} />;

  const end = mine?.end && !mine.seen ? ending(mine.end) : null;
  if (!jobs.length && !end && !asked) return null;
  // As many titles as the balance pays for.
  const pays =
    typeof balance === 'number' ? Math.floor(balance / fee + 1e-6) : Infinity;
  const now = resourcesOf(jobs) > pays ? payable(jobs, pays) : jobs;
  const asks = requestsOf(now);
  const cost =
    `${qort(fee * resourcesOf(now))} in fees. ${HOST} asks ` +
    (asks === 1
      ? 'once.'
      : `${asks === 2 ? 'twice' : `${num(asks)} times`}, ${PER_REQUEST} titles each at most.`);
  const elsewhere = Boolean(run?.step);
  const still = `${titles(asked)} ${asked === 1 ? 'is' : 'are'} still with ${HOST}`;
  const wait = 'What it has not sent after 10 minutes can be published again.';
  return (
    <div className={clsx('og-bar', end && 'ended')}>
      <div className="grow" role="status">
        <b>
          {end
            ? end.title
            : jobs.length
              ? `${titles(jobs.length)} picked`
              : still}
        </b>
        {end?.text && <small>{end.text}</small>}
        {asked > 0 && (
          <small>
            {end || jobs.length ? `${still}.` : 'It may still send them.'}{' '}
            {wait}
          </small>
        )}
        {jobs.length > 0 && (
          <small>
            {elsewhere
              ? `The titles of ${run?.name} are still being published.`
              : now === jobs
                ? cost
                : now.length
                  ? `Your balance of ${qort(balance)} pays for ${num(now.length)} of ${num(jobs.length)}: ${cost}`
                  : `Your balance of ${qort(balance)} is not enough: each title costs ${qort(fee)}.`}
          </small>
        )}
      </div>
      {jobs.length > 0 && (
        <>
          {!showing && (
            <Button variant="ghost" onClick={onShow}>
              Show {jobs.length === 1 ? 'it' : 'them'}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!now.length || elsewhere}
            onClick={() => void publish(name, now, session?.publicKey)}
          >
            Publish {titles(now.length || jobs.length)}
          </Button>
        </>
      )}
      {end && (
        <IconButton label="Close" onClick={endSeen}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
