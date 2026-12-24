// The Revs row's background queue (src/qt/lib/readyPool.ts): order, how many at once, slow
// checks giving up their place, retries and dropping what is no longer wanted.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-ready-pool.mjs
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createReadyPool } from '../src/qt/lib/readyPool.ts';

const tick = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Long enough that a busy computer does not run past it between two steps of a test. */
const RETRY = 400;

/** Ends the checks a failed test left open: their timers would keep this file from ever ending. */
let endChecks = async () => {};
afterEach(() => endChecks());

/** A pool whose checks finish only when the test says so (real time, short waits). */
function harness(over = {}) {
  const started = [];
  const pending = new Map();
  const signals = new Map();
  const pool = createReadyPool({
    key: (x) => x,
    check: (x, signal) =>
      new Promise((resolve) => {
        started.push(x);
        pending.set(x, resolve);
        signals.set(x, signal);
      }),
    concurrency: () => 2,
    slowAfterMs: 60_000,
    slowLimit: () => 1,
    retryAfterMs: RETRY,
    maxAttempts: 3,
    ...over,
  });
  const finish = async (x, ok) => {
    pending.get(x)(ok);
    pending.delete(x);
    await tick();
  };
  /** Ends every check still open, so no timer is left behind. */
  const drain = async () => {
    pool.want([]);
    while (pending.size) await finish([...pending.keys()][0], true);
  };
  endChecks = drain;
  return { pool, started, finish, drain, signals };
}

test('checks run in the order asked, two at a time', async () => {
  const { pool, started, finish, drain } = harness();
  pool.want(['a', 'b', 'c', 'd']);
  await tick();
  assert.deepEqual(started, ['a', 'b']);
  assert.equal(pool.state('a'), 'running');
  assert.equal(pool.state('c'), 'queued');
  await finish('b', true);
  assert.deepEqual(started, ['a', 'b', 'c']);
  assert.equal(pool.state('b'), 'ready');
  await drain();
});

test('items no longer wanted: queued ones are dropped, running ones are called off and leave no trace', async () => {
  const { pool, started, finish, drain, signals } = harness();
  pool.want(['a', 'b', 'c', 'd']);
  await tick();
  pool.want(['d']);
  assert.equal(pool.state('c'), null);
  assert.equal(pool.state('a'), null, 'called off: as if never asked');
  assert.equal(signals.get('a').aborted, true);
  assert.equal(signals.get('b').aborted, true);
  // A check called off holds its place until it has stopped asking.
  assert.deepEqual(started, ['a', 'b']);
  await finish('a', true);
  assert.equal(
    pool.state('a'),
    null,
    'an answer after the call-off does not count'
  );
  assert.deepEqual(started, ['a', 'b', 'd']);
  await finish('b', false);
  assert.equal(pool.state('b'), null, 'no failed try counted');
  pool.want(['a']);
  await tick();
  assert.deepEqual(started, ['a', 'b', 'd', 'a'], 'asked again from the start');
  await drain();
});

test('want([]) stops everything', async () => {
  const { pool, signals, drain } = harness();
  pool.want(['a', 'b', 'c']);
  await tick();
  pool.want([]);
  assert.equal(signals.get('a').aborted, true);
  assert.equal(signals.get('b').aborted, true);
  assert.equal(pool.state('c'), null);
  await drain();
});

test('a new order moves the queue: the item asked first starts first', async () => {
  const { pool, started, finish, drain } = harness();
  pool.want(['a', 'b', 'c', 'd', 'e']);
  await tick();
  pool.want(['e', 'd', 'c']);
  await finish('a', true);
  assert.deepEqual(started, ['a', 'b', 'e']);
  await drain();
});

test('a failed item is not tried again before its time; then the pool says so once', async () => {
  const { pool, started, finish, drain } = harness({ concurrency: () => 1 });
  let calls = 0;
  pool.subscribe(() => (calls += 1));
  pool.want(['a']);
  await tick();
  await finish('a', false);
  assert.equal(pool.state('a'), 'failed');
  const afterFail = calls;
  pool.want(['a']);
  await tick();
  assert.deepEqual(started, ['a']);
  await wait(RETRY + 120);
  assert.equal(pool.state('a'), null, 'may be tried again');
  assert.equal(
    calls,
    afterFail + 1,
    'one wake-up when the retry came due, not a stream of them'
  );
  await wait(200);
  assert.equal(calls, afterFail + 1, 'no wake-ups after that');
  pool.want(['a']);
  await tick();
  assert.deepEqual(started, ['a', 'a']);
  await drain();
});

test('three failures and the item stays out until failures are forgotten', async () => {
  const { pool, started, finish, drain } = harness({ concurrency: () => 1 });
  for (let i = 0; i < 3; i += 1) {
    pool.want(['a']);
    await tick();
    await finish('a', false);
    await wait(RETRY + 10);
  }
  assert.equal(started.length, 3);
  assert.equal(pool.state('a'), 'failed');
  pool.want(['a']);
  await tick();
  assert.equal(started.length, 3);
  pool.forgetFailures();
  assert.equal(pool.state('a'), null);
  pool.want(['a']);
  await tick();
  assert.equal(started.length, 4);
  await drain();
});

test('a check that throws counts as failed', async () => {
  const pool = createReadyPool({
    key: (x) => x,
    check: async () => {
      throw new Error('node down');
    },
    concurrency: () => 1,
    slowAfterMs: 60_000,
    slowLimit: () => 1,
    retryAfterMs: 60_000,
    maxAttempts: 3,
  });
  pool.want(['a', 'b']);
  await tick();
  assert.equal(pool.state('a'), 'failed');
  assert.equal(pool.state('b'), 'failed');
  pool.forgetFailures();
});

test('a slow check gives up its place (up to the slow limit), the next one starts', async () => {
  const { pool, started, finish, drain } = harness({
    slowAfterMs: 400,
    slowLimit: () => 1,
  });
  pool.want(['a', 'b', 'c', 'd']);
  await tick();
  assert.deepEqual(started, ['a', 'b']);
  await wait(600);
  const slow = ['a', 'b'].filter((x) => pool.state(x) === 'slow');
  assert.equal(slow.length, 1, 'one slow lane');
  assert.deepEqual(started, ['a', 'b', 'c']);
  await finish(slow[0], true);
  assert.equal(pool.state(slow[0]), 'ready');
  await wait(600);
  assert.ok(
    started.includes('d'),
    'd started once another slow one gave its place up'
  );
  await drain();
});

test('a dropped retry keeps its failure count', async () => {
  const { pool, started, finish, drain } = harness({ concurrency: () => 1 });
  pool.want(['a']);
  await tick();
  await finish('a', false); // 1
  await wait(RETRY + 10);
  pool.want(['x', 'a']); // x runs, a queued as a retry
  await tick();
  pool.want(['x']); // a dropped while queued
  await finish('x', true);
  pool.want(['a']);
  await tick();
  await finish('a', false); // 2
  await wait(RETRY + 10);
  pool.want(['a']);
  await tick();
  await finish('a', false); // 3
  await wait(RETRY + 10);
  assert.equal(pool.state('a'), 'failed');
  assert.equal(started.filter((s) => s === 'a').length, 3);
  await drain();
});

test('the same item twice in one list is checked once', async () => {
  const { pool, started, drain } = harness();
  pool.want(['a', 'a', 'b']);
  await tick();
  assert.deepEqual(started, ['a', 'b']);
  await drain();
});
