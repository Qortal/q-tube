// Publishing new genres for many of a channel's older titles (pages/OlderGenres.tsx): up to 20 of them
// in a request, which Hub asks about once. Each is changed as one alone is (genrePatch and
// listingResource in metaDoc.ts, withGenres in playlistDoc.ts).
//
// Every title is read again right before it is sent, and one that has exact genres by then is left as
// it is. So trying again after a decline, a break or no answer publishes nothing twice, and never over
// genres its owner picked elsewhere meanwhile.
import { withGenres } from '../../components/playlist/playlistDoc';
import { atMost, hasNoData, limiter } from '../core';
import { exactGenres, filedAs, kindOf, type GenreKind } from '../genres';
import { genrePatch, listingPublished, listingResource } from '../metaDoc';
import {
  PER_REQUEST,
  publishResources,
  resourceKey,
  sentBeforeStop,
  type PublishOutcome,
  type PublishResource,
} from '../publishVideo';
import {
  asName,
  inPlaylistOrder,
  playlistSentNow,
  playlistToSend,
} from '../service';
import { errorText } from '../store';
import {
  changeKept,
  isOver,
  keptOf,
  merged,
  partKey,
  type Sent,
  type Source,
} from './kept';
import { ownOf, readPart, takenAt, type Now } from './parts';
import { resourcesOf, takeNext, type Job } from './picks';
import {
  isPublishing,
  runNow,
  setRun,
  useGenreRun,
  type End,
  type Run,
} from './run';
import { lookUp } from './settle';
import type { Part } from './titles';

// ---------------------------------------------------------------- one title

/** A title that is no longer what the page's list says. */
class Moved extends Error {}

const A_KIND = { movie: 'a movie', series: 'a TV series', video: 'a video' };
const HOUR = 3_600_000;

/**
 * Whether a title got exact genres since the list was read. Lists go by what QDN lists of it. When
 * only its document has them, that may follow a little later (`lately`: it was sent from here, or it
 * changed within the hour). Otherwise an app that does not know them changed it since, and it is sent
 * again.
 */
function hasGenres(now: Now, kind: GenreKind, lately: boolean): boolean {
  const is = kindOf(now.own.category);
  if (is !== kind)
    throw new Moved(`It is ${A_KIND[is]} now. Load this page again.`);
  if (now.listed && exactGenres(now.listed)) return true;
  if (!exactGenres(now.own)) return false;
  if (lately || Date.now() - now.at < HOUR) return true;
  if (!now.listed) throw new Error('Your node did not answer. Try again.');
  return false;
}

/** One resource of a request. */
interface Piece {
  job: Job;
  key: string;
  /** What it is made from. */
  source: Source;
  resource: PublishResource;
  /** It went through: what the app has of it is read anew. */
  landed: () => void;
}

const slot = limiter(4);

/** A node that hangs does not hold up what Hub answered. */
const LOOK_MS = 20_000;

/**
 * What Hub was asked about since the app started, whatever it answered, by channel and partKey. Only
 * what had no exact genres before: when that has them later, it went out.
 */
const asked = new Set<string>();

/**
 * What has to be sent for a part of a title; null when it has exact genres by now. It is made from the
 * part as it is now, or as it was before it was sent when a Stop in GO deleted it since. The turn of a
 * playlist is held (holdTurn).
 */
async function pieceOf(
  name: string,
  job: Job,
  part: Part
): Promise<Piece | null> {
  const { kind } = job.title;
  const key = partKey(part);
  let source: Source;
  try {
    const now = await readPart(name, part);
    const lately = key in keptOf(name).sent || asked.has(`${name}/${key}`);
    if (hasGenres(now, kind, lately)) return null;
    source = now.source;
  } catch (e) {
    if ((await takenAt(name, part, e)) === null) throw e;
    source = keptOf(name).before[key].source;
  }
  const genres = filedAs(kind, job.genres);
  if ('playlist' in source) {
    const changed = await withGenres(source.playlist, genres);
    const resource = playlistToSend(changed);
    return {
      job,
      key,
      source,
      resource,
      landed: () => {
        playlistSentNow({ ...changed, name: resource.name });
        void import('../queries')
          .then((q) => q.playlistChanged(resource.name, resource.identifier))
          .catch(() => undefined);
      },
    };
  }
  const { raw, row } = source;
  const metadataId = part.identifier;
  return {
    job,
    key,
    source,
    resource: await listingResource(
      { name, metadataId, raw, patch: genrePatch(genres) },
      async () => row
    ),
    landed: () =>
      void slot(() => listingPublished(name, metadataId)).catch(
        () => undefined
      ),
  };
}

/** Waits for a playlist's turn and keeps it until it is let go: other changes to it wait meanwhile. */
const holdTurn = (name: string, identifier: string) =>
  new Promise<() => void>((got) => {
    void inPlaylistOrder(
      name,
      identifier,
      () => new Promise<void>((letGo) => got(letGo))
    );
  });

// ---------------------------------------------------------------- all of them

/** Of a request: what went through, and what did before a Stop in GO, which deletes it. */
function whatWent(
  batch: readonly Piece[],
  out: PublishOutcome,
  reported: ReadonlySet<string>
): { went: Piece[]; stopped: Piece[] } {
  if (out.ok) return { went: [...batch], stopped: [] };
  const keyOf = (p: Piece) => resourceKey(p.resource);
  const isReported = (key: string) => reported.has(key);
  if (out.cancelled) {
    const keys = sentBeforeStop(batch.map(keyOf), out.failed, isReported);
    return { went: [], stopped: batch.filter((p) => keys.includes(keyOf(p))) };
  }
  // Hub sends them one by one and goes on after one fails. Without an answer for each, those it
  // reported went through.
  const named = Object.keys(out.failed).length > 0;
  return {
    went: batch.filter((p) =>
      named ? !out.failed[keyOf(p)] : isReported(keyOf(p))
    ),
    stopped: [],
  };
}

const reasonOf = (e: unknown): string =>
  hasNoData(e)
    ? 'Your node does not have it now. Try again later.'
    : errorText(e);

/** Something for each of these, by its key. */
const each = <P extends { key: string }, T>(
  list: readonly P[],
  make: (p: P) => T
): Record<string, T> => Object.fromEntries(list.map((p) => [p.key, make(p)]));

/** Gives the titles their genres, request by request, until all are done or one does not go through. */
export async function publishGenres(
  channel: string,
  jobs: readonly Job[],
  publicKey?: string | null
): Promise<End | null> {
  if (isPublishing() || !jobs.length) return null;
  const { name } = asName(channel);
  const parts = resourcesOf(jobs);
  useGenreRun.setState({
    run: {
      name,
      ids: new Set(jobs.map((job) => job.title.id)),
      step: 'read',
      of: jobs.length,
      done: 0,
      from: 0,
      to: 0,
      count: 0,
      through: 0,
      parts,
      partsDone: 0,
      last: false,
      stopping: false,
      problems: {},
      end: null,
    },
  });

  /** Each title with all its parts, and its place among them. */
  const whole = new Map(
    jobs.map(({ title }, i) => [title.id, { title, number: i + 1 }])
  );
  /** The parts still to do of each title; the titles this published something of. */
  const left = new Map(
    jobs.map(({ title }) => [title.id, new Set(title.parts.map(partKey))])
  );
  const sent = new Set<string>();
  const problems = new Map<string, string>();
  const doneWith = (pieces: readonly { job: Job; key: string }[]) => {
    for (const { job, key } of pieces) left.get(job.title.id)!.delete(key);
  };
  const isDone = (job: Job) => !left.get(job.title.id)!.size;
  const tell = (more?: Partial<Run>) => {
    const open = [...left.values()].reduce((n, keys) => n + keys.size, 0);
    setRun({
      done: jobs.filter(isDone).length,
      partsDone: parts - open,
      problems: Object.fromEntries(problems),
      ...more,
    });
  };
  const end = (why: End['why'], message?: string): End => {
    const over = jobs.filter(isDone);
    const published = over.filter((job) => sent.has(job.title.id)).length;
    const result = {
      why,
      published,
      already: over.length - published,
      left: jobs.length - over.length,
      message,
    };
    tell({ step: null, end: result });
    return result;
  };
  /** Nothing is left to do of these, and Hub is done with them: they leave the page. */
  const keepAsDone = (pieces: readonly { job: Job; key: string }[]) =>
    changeKept(name, (now) => ({
      picks: merged(
        now.picks,
        Object.fromEntries(
          pieces.flatMap(({ job }) =>
            isDone(job) ? [[job.title.id, null]] : []
          )
        )
      ),
      sent: merged(
        now.sent,
        each(pieces, (): Sent => ({ state: 'landed', at: Date.now() }))
      ),
      before: merged(
        now.before,
        each(pieces, () => null)
      ),
    }));

  const signal = {
    get cancelled() {
      return Boolean(runNow()?.stopping);
    },
  };
  const queue = [...jobs];

  /**
   * Reads the next titles until a request is full: those that need nothing make room for others.
   * `error`: why none of the last ones could be read, so the rest would fare no better.
   */
  const fill = async (turns: (() => void)[]) => {
    const batch: Piece[] = [];
    let error: unknown = null;
    while (!error && !signal.cancelled) {
      const next = takeNext(queue, PER_REQUEST - batch.length);
      if (!next.length) break;
      const all = next.flatMap((job) =>
        job.title.parts.map((part) => ({ job, part, key: partKey(part) }))
      );
      const had: { job: Job; key: string }[] = [];
      const errors: unknown[] = [];
      const read = await Promise.all(
        all.map(({ job, part, key }) =>
          slot(async () => {
            try {
              if (part.service === 'PLAYLIST')
                turns.push(await holdTurn(name, part.identifier));
              const piece = await pieceOf(name, job, part);
              if (!piece) had.push({ job, key });
              return piece;
            } catch (e) {
              if (!(e instanceof Moved)) errors.push(e);
              // No answer at all says nothing about this title.
              if (!(e instanceof TypeError))
                problems.set(job.title.id, reasonOf(e));
              return null;
            }
          })
        )
      );
      batch.push(...read.filter((piece) => piece !== null));
      doneWith(had);
      // What Hub may still be at is left to settle().
      const { sent: marks } = keptOf(name);
      const over = had.filter(({ key }) => isOver(marks[key]));
      if (over.length) await keepAsDone(over);
      if (errors.length === all.length) error = errors[0];
    }
    tell();
    return { batch, error };
  };

  const send = async (batch: Piece[]): Promise<End | null> => {
    const had = keptOf(name);
    const at = Date.now();
    // Kept first: this page may be closed before Hub answers.
    await changeKept(name, (now) => ({
      sent: merged(
        now.sent,
        each(batch, ({ job: { genres } }): Sent => ({
          state: 'asked',
          at,
          genres,
        }))
      ),
      before: merged(
        now.before,
        each(batch, ({ job, source }) => ({
          title: whole.get(job.title.id)!.title,
          source,
        }))
      ),
    }));
    const numbers = batch.map((p) => whole.get(p.job.title.id)!.number);
    setRun({
      step: 'confirm',
      from: Math.min(...numbers),
      to: Math.max(...numbers),
      count: batch.length,
      through: 0,
      last: !queue.length,
    });
    for (const { key, source } of batch)
      if (!exactGenres(ownOf(source))) asked.add(`${name}/${key}`);
    const reported = new Set<string>();
    const out = await publishResources(
      batch.map((p) => p.resource),
      (key, s) => {
        if (!s.processed) return;
        reported.add(key);
        setRun({ through: reported.size });
      }
    );
    const { went, stopped } = whatWent(batch, out, reported);
    const rest = () => batch.filter((p) => ![...went, ...stopped].includes(p));
    const stateOf = (p: Piece) => keptOf(name).sent[p.key]?.state;
    /** Adds those of them that open with their genres: they went through all the same. */
    const addWhatOpens = async (pieces: readonly Piece[]) => {
      if (!pieces.length) return;
      setRun({ step: 'read' });
      const keys = pieces.map((p) => p.key);
      await atMost(LOOK_MS, lookUp(name, keys));
      went.push(...pieces.filter((p) => stateOf(p) === 'landed'));
    };
    // Hub names one as failed when the node's answer to it was lost, though the node has it.
    if (!out.ok && !out.cancelled && !out.timedOut) await addWhatOpens(rest());
    // Without an answer nobody knows about the others.
    if (!out.ok && !out.timedOut) {
      const now = Date.now();
      const back = rest();
      await changeKept(name, (kept) => ({
        sent: merged(kept.sent, {
          ...each(stopped, (): Sent => ({ state: 'taken', at: now })),
          // Declined or refused: nothing of it went out.
          ...each(back, ({ key }) => had.sent[key]),
        }),
        before: merged(
          kept.before,
          each(back, ({ key }) => had.before[key])
        ),
      }));
    }
    // GO cannot delete from a public node what it sent before a Stop.
    await addWhatOpens(stopped);
    const taken = stopped.some((p) => stateOf(p) === 'taken');
    doneWith(went);
    for (const p of went) {
      sent.add(p.job.title.id);
      p.landed();
    }
    if (went.length) await keepAsDone(went);
    tell({ step: 'read', count: 0, through: 0 });
    if (out.ok) return null;
    if (out.cancelled)
      return end(taken ? 'taken' : went.length ? 'stopped' : 'declined');
    if (out.timedOut) return end('quiet');
    const failed = rest();
    if (!failed.length) return null;
    const reasons = failed.map((p) => out.failed[resourceKey(p.resource)]);
    failed.forEach((p, i) => {
      if (reasons[i]) problems.set(p.job.title.id, reasons[i]);
    });
    return end('failed', reasons.find(Boolean) ?? out.message);
  };

  try {
    const { waitForRoom } = await import('../subscreen/utils/publishBatches');
    while (queue.length) {
      if (signal.cancelled) return end('stopped');
      const count = Math.min(resourcesOf(queue), PER_REQUEST);
      const room =
        !publicKey ||
        (await waitForRoom(publicKey, count, {
          signal,
          onWait: () => setRun({ step: 'room' }),
        }));
      if (signal.cancelled) return end('stopped');
      if (!room) return end('busy');
      setRun({ step: 'read' });
      const turns: (() => void)[] = [];
      try {
        const { batch, error } = await fill(turns);
        if (signal.cancelled) return end('stopped');
        if (batch.length) {
          const ended = await send(batch);
          if (ended) return ended;
        } else if (error instanceof TypeError) return end('away');
        else if (error) return end('failed', reasonOf(error));
      } finally {
        turns.forEach((letGo) => letGo());
      }
    }
    return end('all');
  } catch (e) {
    return end('failed', errorText(e));
  }
}
