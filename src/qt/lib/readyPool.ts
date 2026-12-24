// A small background queue: checks items a few at a time, in the order asked, and remembers
// which are ready. Pure (no page, no node), so it can be tested on its own; lib/revReady.ts
// wires it to the node for the Revs row.

/** What the pool knows of an item. `failed` only while it may not be tried again yet. */
export type ReadyState = 'queued' | 'running' | 'slow' | 'ready' | 'failed';

interface Entry {
  state: ReadyState;
  /** Tries that ended without the item ready. */
  attempts: number;
  /** A failed item may be tried again from then. */
  retryAt: number;
  timer?: ReturnType<typeof setTimeout>;
  /** Calls a running check off. */
  abort?: AbortController;
}

export interface ReadyPoolOptions<T> {
  key: (item: T) => string;
  /** Resolves true once the item is ready, false when it cannot be (now). */
  check: (item: T, signal: AbortSignal) => Promise<boolean>;
  /** How many checks run at once. */
  concurrency: () => number;
  /**
   * A check still running after this long gives its place to the next item and goes on beside
   * the others, so a few items the node cannot find do not hold up the rest.
   */
  slowAfterMs: number;
  /** At most this many slow checks go on beside the others; past that a slow one keeps its place. */
  slowLimit: () => number;
  /** A failed item is tried again after this long... */
  retryAfterMs: number;
  /** ...until it has failed this many times. */
  maxAttempts: number;
  now?: () => number;
}

export interface ReadyPool<T> {
  /**
   * The items wanted now, in order: the missing ones are queued. Queued ones no longer listed
   * are dropped, and running ones are called off (as if never asked: no failed try counted).
   */
  want: (items: readonly T[]) => void;
  /** `failed` only while the item may not be tried again; null when the pool has no say. */
  state: (key: string) => ReadyState | null;
  /** Failed items may all be tried again at once (pull to refresh). */
  forgetFailures: () => void;
  /** Goes up whenever an item turns ready, slow or failed, or a failed one may be tried again. */
  version: () => number;
  subscribe: (cb: () => void) => () => void;
}

export function createReadyPool<T>(o: ReadyPoolOptions<T>): ReadyPool<T> {
  const now = o.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const subs = new Set<() => void>();
  let version = 0;
  let queue: T[] = [];
  /** Checks holding a place. */
  let running = 0;
  /** Checks that gave their place up. */
  let slow = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const changed = () => {
    version += 1;
    subs.forEach((f) => f());
  };

  const blocked = (e: Entry) =>
    e.state === 'failed' && (e.attempts >= o.maxAttempts || now() < e.retryAt);

  /** Wake the subscribers when the next failed item may be tried again. */
  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    // Only times still ahead: one already passed was told about when it came.
    const t = now();
    let next = Infinity;
    for (const e of entries.values())
      if (e.state === 'failed' && e.attempts < o.maxAttempts && e.retryAt > t)
        next = Math.min(next, e.retryAt);
    if (next === Infinity) return;
    retryTimer = setTimeout(
      () => {
        changed();
        scheduleRetry();
      },
      next - t + 50
    );
  }

  function pump() {
    while (running < o.concurrency() && queue.length) start(queue.shift()!);
  }

  function start(item: T) {
    const k = o.key(item);
    const e = entries.get(k);
    if (!e || e.state !== 'queued') return;
    e.state = 'running';
    running += 1;
    let holding = true;
    const giveUpPlace = () => {
      if (e.state !== 'running') return;
      if (slow >= o.slowLimit()) {
        e.timer = setTimeout(giveUpPlace, o.slowAfterMs);
        return;
      }
      holding = false;
      running -= 1;
      slow += 1;
      e.state = 'slow';
      changed();
      pump();
    };
    e.timer = setTimeout(giveUpPlace, o.slowAfterMs);
    const ctrl = new AbortController();
    e.abort = ctrl;
    void Promise.resolve()
      .then(() => o.check(item, ctrl.signal))
      .catch(() => false)
      .then((ok) => {
        clearTimeout(e.timer);
        e.abort = undefined;
        if (holding) running -= 1;
        else slow -= 1;
        // Called off (or forgotten) meanwhile: it holds its place until it has stopped asking.
        if (ctrl.signal.aborted || entries.get(k) !== e) {
          pump();
          return;
        }
        if (ok) e.state = 'ready';
        else {
          e.state = 'failed';
          e.attempts += 1;
          e.retryAt = now() + o.retryAfterMs;
          scheduleRetry();
        }
        changed();
        pump();
      });
  }

  return {
    want(items) {
      const keys = new Set(items.map(o.key));
      // Running and slow checks no longer wanted stop; they leave no trace.
      for (const [k, e] of entries)
        if ((e.state === 'running' || e.state === 'slow') && !keys.has(k)) {
          clearTimeout(e.timer);
          e.abort?.abort();
          if (e.attempts)
            entries.set(k, {
              state: 'failed',
              attempts: e.attempts,
              retryAt: now(),
            });
          else entries.delete(k);
        }
      for (const it of queue) {
        const k = o.key(it);
        const e = entries.get(k);
        if (keys.has(k) || !e) continue;
        // A retry that is no longer wanted keeps its count of failed tries.
        if (e.attempts)
          entries.set(k, {
            state: 'failed',
            attempts: e.attempts,
            retryAt: now(),
          });
        else entries.delete(k);
      }
      queue = [];
      const seen = new Set<string>();
      for (const it of items) {
        const k = o.key(it);
        if (seen.has(k)) continue;
        seen.add(k);
        const e = entries.get(k);
        if (e && e.state !== 'queued' && e.state !== 'failed') continue;
        if (e && blocked(e)) continue;
        if (!e || e.state === 'failed')
          entries.set(k, {
            state: 'queued',
            attempts: e?.attempts ?? 0,
            retryAt: 0,
          });
        queue.push(it);
      }
      pump();
    },
    state(key) {
      const e = entries.get(key);
      if (!e) return null;
      if (e.state === 'failed') return blocked(e) ? 'failed' : null;
      return e.state;
    },
    forgetFailures() {
      let any = false;
      for (const [k, e] of entries)
        if (e.state === 'failed') {
          entries.delete(k);
          any = true;
        }
      if (!any) return;
      scheduleRetry();
      changed();
    },
    version: () => version,
    subscribe(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
  };
}
