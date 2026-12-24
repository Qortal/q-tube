// Waiting for the node to have a file before it is saved (lib/saves.ts). The node gathers the
// pieces on its own; the page only asks how far it is. Time without a connection does not count:
// the wait goes on by itself once the node answers again. Pure, so it can be tested on its own.

/** What the node says of a file (GET /arbitrary/resource/status). */
export interface FileStatus {
  status: string;
  localChunkCount?: number;
  totalChunkCount?: number;
}

/** Where the wait is, for the save's row in Notifications. */
export interface WaitState {
  note: string;
  /** More about it ("479 of 630 pieces"). */
  detail?: string;
  /** How much of the file the node has (0-1), when it says. */
  frac: number | null;
  /** The node cannot be reached: it goes on by itself once it can. */
  held: boolean;
}

export interface WaitOptions {
  /** Asks the node about the file; throws when it does not answer. */
  ask: () => Promise<FileStatus>;
  /** Has the node fetch the file and put it together (cheap to repeat). */
  fetchIt: () => void;
  /** The node said on the side that the file is ready. */
  isBuilt?: () => boolean;
  report: (s: WaitState) => void;
  /** Between two questions; it may end early, once the connection is back. Rejects when called off. */
  wait: (ms: number) => Promise<void>;
  /** The device says it has no connection at all. */
  offline?: () => boolean;
  now?: () => number;
}

/** Given up when the node answers and gets no further with the file for this long. */
const STUCK_MS = 5 * 60_000;
const ASK_EVERY_MS = 1500;
/** Between two answers at most this much counts as time the node got no further. */
const LONGEST_STEP_MS = 17_000;
/** Answers in a row that say the file cannot be had: one alone may be a node that just started. */
const GONE_TWICE = 2;
const CANNOT_HAVE = new Set([
  'NOT_PUBLISHED',
  'BUILD_FAILED',
  'UNSUPPORTED',
  'BLOCKED',
]);

/** An end that trying again by itself does not change. */
export class CannotSave extends Error {
  final = true;
}

function wordsFor(s: FileStatus): Pick<WaitState, 'note' | 'detail'> {
  if (
    s.status === 'BUILDING' ||
    s.status === 'DOWNLOADED' ||
    s.status === 'BUILT'
  )
    return { note: 'Preparing the video…' };
  const detail = s.totalChunkCount
    ? `${s.localChunkCount ?? 0} of ${s.totalChunkCount} pieces`
    : undefined;
  if (s.status === 'MISSING_DATA')
    return { note: 'Some pieces are missing · still trying', detail };
  return { note: 'Fetching from the network', detail };
}

/** Resolves once the node has the whole file, however long the connection is away meanwhile. */
export async function waitForFile(o: WaitOptions): Promise<void> {
  const now = o.now ?? Date.now;
  let state: WaitState = {
    note: 'Contacting your node…',
    frac: null,
    held: false,
  };
  let was = '';
  let stuck = 0;
  let answered = 0;
  let failed = 0;
  let gone = 0;
  for (;;) {
    let s: FileStatus | null = null;
    try {
      s = await o.ask();
    } catch {
      failed += 1;
    }
    if (o.isBuilt?.() || s?.status === 'READY') return;
    if (s) {
      failed = 0;
      gone = CANNOT_HAVE.has(s.status) ? gone + 1 : 0;
      if (gone >= GONE_TWICE)
        throw new CannotSave(
          s.status === 'NOT_PUBLISHED'
            ? 'This video is not on the network (it may have been removed).'
            : 'Your node could not get this video.'
        );
      // Any change is a step on: another node (a phone may change it) can have fewer pieces.
      const is = `${s.status} ${s.localChunkCount ?? 0}`;
      const t = now();
      if (is !== was) stuck = 0;
      else if (answered) stuck += Math.min(t - answered, LONGEST_STEP_MS);
      was = is;
      answered = t;
      if (stuck >= STUCK_MS)
        throw new CannotSave(
          'Your node got no further with the video for 5 minutes. Try again in a while.'
        );
      o.fetchIt();
      state = {
        ...wordsFor(s),
        frac: s.totalChunkCount
          ? Math.min(1, (s.localChunkCount ?? 0) / s.totalChunkCount)
          : null,
        held: false,
      };
    } else if (failed > 1 || o.offline?.()) {
      // How far it was stays: it goes on from there.
      state = {
        ...state,
        note: `${o.offline?.() ? 'No connection' : 'Your node does not answer'} · goes on by itself`,
        held: true,
      };
    }
    o.report(state);
    await o.wait(ASK_EVERY_MS);
  }
}
