// Which Revs are ready to watch, as Torq decides it before a Rev shows: the node has its
// rev.json, its video, its poster and its drawing (if it has one). The Revs row asks for the
// Revs near view, in its order; they are made ready in the background, a few at a time, and a
// card joins the row once its Rev is ready. The node keeps what it fetched, so a later visit
// finds them ready at once.
import { createReadyPool } from './readyPool';
import {
  loadRevDoc,
  revImageKnown,
  revImageLoaded,
  revImageSrc,
  revPosterId,
  revVideoId,
  type Rev,
} from './rev';
import { waitForResource } from './service';

/** Phones and tablets ask the node for less at once (Torq's test). */
const touch = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches);

function loadPicture(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((res) => {
    const img = new Image();
    const done = (ok: boolean) => {
      img.onload = null;
      img.onerror = null;
      signal.removeEventListener('abort', stop);
      res(ok);
    };
    const stop = () => {
      img.removeAttribute('src');
      done(false);
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    signal.addEventListener('abort', stop, { once: true });
    img.src = url;
  });
}

/** Have the node fetch a picture, then load it here, so every card and slide shows it at once. */
async function pictureReady(
  name: string,
  identifier: string,
  signal: AbortSignal
): Promise<boolean> {
  if (revImageKnown(identifier)) return true;
  // Most pictures are on the node already: loading it answers at once (the node serves only a
  // picture it has, and starts fetching one it has not), where a status can take seconds.
  const first = revImageSrc(name, identifier, 0);
  if (await loadPicture(first, signal)) {
    revImageLoaded(identifier, first);
    return true;
  }
  if (signal.aborted) return false;
  const ok = await waitForResource('IMAGE', name, identifier, {
    timeoutMs: 90_000,
    signal,
    slowAfterMs: 20_000,
    background: true,
  });
  if (!ok) return false;
  // READY on the node; the first load may still miss while it settles.
  for (let attempt = 1; attempt <= 3 && !signal.aborted; attempt += 1) {
    const url = revImageSrc(name, identifier, attempt);
    if (await loadPicture(url, signal)) {
      revImageLoaded(identifier, url);
      return true;
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
  return false;
}

/** All of a Rev's files on the node; the first that cannot be had calls off the others. */
async function revFilesReady(r: Rev, signal: AbortSignal): Promise<boolean> {
  const doc = await loadRevDoc(r, 'background');
  if (!doc || signal.aborted) return false;
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal.addEventListener('abort', stop, { once: true });
  const pictures = [
    ...new Set(
      [revPosterId(r), doc.poster.identifier, doc.drawing?.identifier].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const step = (p: Promise<boolean>) =>
    p.then((ok) => {
      if (!ok) ctrl.abort();
      return ok;
    });
  try {
    const all = await Promise.all([
      step(
        waitForResource('VIDEO', r.name, revVideoId(r), {
          timeoutMs: 300_000,
          signal: ctrl.signal,
          slowAfterMs: 20_000,
          background: true,
        })
      ),
      ...pictures.map((id) => step(pictureReady(r.name, id, ctrl.signal))),
    ]);
    return all.every(Boolean) && !signal.aborted;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

const pool = createReadyPool<Rev>({
  key: (r) => r.identifier,
  check: revFilesReady,
  // Torq's numbers: four at a time (two on a phone), a failed one again after 2 minutes, three
  // tries in all (a pull to refresh starts them over). A Rev the node is still fetching after
  // 5 s lets the next one start, so two slow Revs at the front do not keep the row empty: at
  // most as many again go on beside them (8 in all on a computer, 4 on a phone).
  concurrency: () => (touch() ? 2 : 4),
  slowAfterMs: 5_000,
  slowLimit: () => (touch() ? 2 : 4),
  retryAfterMs: 120_000,
  maxAttempts: 3,
});

/** The Revs feed is open: it says which Revs are wanted, the row and the page wait. */
let feedOpen = false;

/** The list of Revs that asked last. */
let asking: string | null = null;

/**
 * The Revs the list `who` wants now, in order (the ones near view first); the others waiting are
 * dropped and the ones being checked are called off. None stops everything, unless another list
 * asked since: Home stays built under a page that has Revs of its own. Not heard while the Revs
 * feed is open: it asks for its own.
 */
export const wantRevs = (who: string, revs: readonly Rev[]) => {
  if (!revs.length && asking !== who) return;
  asking = who;
  if (!feedOpen) pool.want(revs);
};

/**
 * The Revs feed's own wants while it is open (as wantRevs); null as it closes, so the row and
 * the page can ask again.
 */
export function wantFeedRevs(revs: readonly Rev[] | null): void {
  feedOpen = revs !== null;
  pool.want(revs ?? []);
}
/** Where a Rev is: ready, being made ready (slow: for a while), failed for now, or not asked. */
export const revReadyState = pool.state;
export const isRevReady = (identifier: string) =>
  pool.state(identifier) === 'ready';
export const onRevReady = pool.subscribe;
export const revReadyVersion = pool.version;
/** Revs that could not be fetched are tried again (pull to refresh). */
export const forgetRevFailures = pool.forgetFailures;
