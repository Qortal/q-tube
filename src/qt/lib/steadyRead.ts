// Reading a big file from the node that carries on by itself when the connection breaks: a phone
// going offline, or changing from Wi-Fi to mobile data and back. It waits until the node can be
// reached again and asks for the rest from the byte it had reached, so nothing is read twice and
// nobody has to start the download again. Pure (no page needed), so it can be tested on its own;
// lib/service.ts reads the files to save with it.

export interface SteadyRead {
  url: string;
  signal?: AbortSignal;
  /** Where to start (0: the whole file). */
  from?: number;
  /** The whole file's size, as its listing says. */
  size?: number;
  /**
   * Resolves once the node answers and has the file: asked before each new try, however long the
   * connection is away. Throws when the file cannot be had any more.
   */
  ready: () => Promise<void>;
  /** true: it stands still until the connection is back; false: bytes come in again. */
  onHold?: (held: boolean) => void;
  /** For tests. */
  fetch?: typeof fetch;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  stallMs?: number;
}

export interface SteadyBody {
  body: ReadableStream<Uint8Array>;
  /** The whole file's size (0 when the node does not say). */
  total: number;
  /** The type the node names ('' when it names none). */
  type: string;
}

/** No answer, or no byte, for this long: the connection is gone (a phone that changed its network is not always told). */
const STALL_MS = 25_000;
/** Tries in a row that brought nothing while the node says it has the file. */
const MAX_DRY = 12;
const LONGEST_WAIT_MS = 10_000;
/**
 * While a node unpacks a file it answers with the part it has so far, and names that part's size
 * as the whole file's. So a size other than the listing's counts only once this many more answers,
 * this far apart, have named it again.
 */
const STILL_ASKS = 2;
const STILL_MS = 1000;
const NOT_SENT =
  'The node could not send the rest of the file. Try again in a while.';

/** The file is not the one it began to read (published again meanwhile): it has to start over. */
export class FileChanged extends Error {
  constructor() {
    super('The video was published again while it downloaded. Try again.');
  }
}

/** The node names fewer bytes than the file has, but more than the last time: it unpacks it again. */
class NotWholeYet extends Error {}

const abortError = () => new DOMException('Aborted', 'AbortError');

/**
 * Resolves after `ms`, or sooner: when the device is online again, when it changes its network,
 * or when the page is shown again. Rejects when `signal` ends it.
 */
export function pauseUntilBack(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const win = typeof window === 'undefined' ? null : window;
    const doc = typeof document === 'undefined' ? null : document;
    const net =
      typeof navigator === 'undefined'
        ? undefined
        : (navigator as { connection?: EventTarget }).connection;
    const end = (run: () => void) => {
      clearTimeout(timer);
      win?.removeEventListener('online', back);
      net?.removeEventListener?.('change', back);
      doc?.removeEventListener('visibilitychange', shown);
      signal?.removeEventListener('abort', stop);
      run();
    };
    const back = () => end(resolve);
    const shown = () => {
      if (!doc?.hidden) back();
    };
    const stop = () => end(() => reject(abortError()));
    const timer = setTimeout(back, ms);
    win?.addEventListener('online', back);
    net?.addEventListener?.('change', back);
    doc?.addEventListener('visibilitychange', shown);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** The size of the whole file, from an answer to a range request or to a plain one. */
function wholeSize(r: Response): number {
  const range = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '')?.[1];
  if (range) return Number(range) || 0;
  return r.status === 200 ? Number(r.headers.get('content-length')) || 0 : 0;
}

/** Where a range answer starts; null when it does not say. */
function startOf(r: Response): number | null {
  const m = /bytes\s+(\d+)-/.exec(r.headers.get('content-range') || '');
  return m ? Number(m[1]) : null;
}

/**
 * The file from `from` on as one stream. Every request asks for a range, so Qortal GO does not
 * list the read as a download of its own beside the save.
 */
export async function steadyBody(o: SteadyRead): Promise<SteadyBody> {
  const get = o.fetch ?? fetch;
  const wait = o.wait ?? pauseUntilBack;
  const stallMs = o.stallMs ?? STALL_MS;
  /** The next byte to hand on. */
  let at = o.from ?? 0;
  let total = 0;
  /** The last size named that was smaller than the file. */
  let part = 0;
  let type = '';
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let request: AbortController | null = null;
  /** Bytes to leave out: a node that sends the file from its start whatever is asked. */
  let skip = 0;
  /** Tries in a row that brought no byte. */
  let dry = 0;
  /** A byte came in since the last request. */
  let came = false;
  let held = false;
  const hold = (h: boolean) => {
    if (held === h) return;
    held = h;
    o.onHold?.(h);
  };
  const drop = () => {
    void reader?.cancel().catch(() => undefined);
    reader = null;
    request?.abort();
    request = null;
  };
  /** Waits for `p`, but not longer than a dead connection takes. */
  const alive = async <T>(p: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('No answer for a while.')),
            stallMs
          );
          stop = () => reject(abortError());
          o.signal?.addEventListener('abort', stop, { once: true });
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (stop) o.signal?.removeEventListener('abort', stop);
      // The loser of the race may still fail later: nobody waits for it.
      p.catch(() => undefined);
    }
  };

  /** Asks for the rest. False: the node has nothing past `at` (the end). */
  const open = async (): Promise<boolean> => {
    if (o.signal?.aborted) throw abortError();
    const ctl = new AbortController();
    request = ctl;
    const r = await alive(
      get(o.url, { headers: { Range: `bytes=${at}-` }, signal: ctl.signal })
    );
    if (r.status === 416) {
      void r.body?.cancel().catch(() => undefined);
      if (total && at >= total) return false;
      throw new FileChanged();
    }
    if (!r.ok || !r.body) {
      void r.body?.cancel().catch(() => undefined);
      throw new Error(`The node answered ${r.status}.`);
    }
    const size = wholeSize(r);
    if (total && size && size !== total) {
      void r.body.cancel().catch(() => undefined);
      const grows = size < total && size > part;
      part = size;
      throw grows ? new NotWholeYet() : new FileChanged();
    }
    if (size) total = size;
    part = 0;
    type ||= r.headers.get('content-type') || '';
    const start = r.status === 206 ? (startOf(r) ?? at) : 0;
    if (start > at) {
      void r.body.cancel().catch(() => undefined);
      throw new Error('The node sent another part of the file.');
    }
    skip = at - start;
    came = false;
    reader = r.body.getReader();
    return true;
  };

  /** Opens the rest, waiting as long as it takes for the connection (`atOnce`: no wait before the first try). */
  const reopen = async (atOnce: boolean): Promise<boolean> => {
    for (let now = atOnce; ; now = false) {
      if (dry >= MAX_DRY) throw new Error(NOT_SENT);
      try {
        if (!now) {
          await wait(
            Math.min(LONGEST_WAIT_MS, 500 * 2 ** Math.min(dry, 5)),
            o.signal
          );
          await o.ready();
        }
        return await open();
      } catch (e) {
        drop();
        if (o.signal?.aborted) throw abortError();
        if (e instanceof FileChanged || (e as { final?: boolean }).final)
          throw e;
        // More of it with each answer: that is no try for nothing.
        dry = e instanceof NotWholeYet ? 1 : dry + 1;
        hold(true);
      }
    }
  };

  let more = await reopen(true);
  let shrank = 0;
  for (let still = 0; total && total !== o.size && still < STILL_ASKS; ) {
    const was = total;
    drop();
    total = 0;
    await wait(STILL_MS, o.signal);
    more = await reopen(true);
    still = total === was ? still + 1 : 0;
    // Two nodes in turn, one of them without the whole file.
    if (total < was && ++shrank >= MAX_DRY) {
      drop();
      throw new Error(NOT_SENT);
    }
  }
  let over = !more;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(c) {
        for (;;) {
          if (o.signal?.aborted) {
            drop();
            throw abortError();
          }
          if (over) {
            drop();
            c.close();
            return;
          }
          let part: ReadableStreamReadResult<Uint8Array> | null = null;
          try {
            if (reader) part = await alive(reader.read());
          } catch (e) {
            if (o.signal?.aborted) {
              drop();
              throw e;
            }
          }
          if (part && !part.done) {
            let bytes = part.value;
            if (skip) {
              const cut = Math.min(skip, bytes.length);
              skip -= cut;
              bytes = bytes.subarray(cut);
              if (!bytes.length) continue;
            }
            at += bytes.length;
            came = true;
            dry = 0;
            hold(false);
            c.enqueue(bytes);
            return;
          }
          // The end of this answer: of the file, when its size says so or is not known.
          if (part?.done && (!total || at >= total)) {
            over = true;
            continue;
          }
          // Cut off, or a node that sends a range in parts: the rest, from where it stopped.
          const inParts = Boolean(part) && came;
          if (!came) dry += 1;
          drop();
          if (!inParts) hold(true);
          over = !(await reopen(inParts));
        }
      },
      cancel() {
        drop();
      },
    },
    // Read only when it is asked for.
    { highWaterMark: 0 }
  );
  return { body, total, type };
}
