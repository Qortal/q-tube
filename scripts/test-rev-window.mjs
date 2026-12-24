// The page of all of the week's Revs (src/qt/lib/revWindow.ts): which Revs show, which are made
// ready, and when the window may grow.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-rev-window.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickRevs } from '../src/qt/lib/revWindow.ts';

const revs = (n) =>
  Array.from({ length: n }, (_, i) => ({ identifier: `r${i}` }));
const ids = (list) => list.map((r) => r.identifier);

/** A window over `all` with the states given (others: not asked). */
function pick(all, states, need, lookahead = 2) {
  return pickRevs(all, {
    stateOf: (id) => states[id] ?? null,
    isShown: (r) => states[r.identifier] === 'ready',
    need,
    lookahead,
  });
}

test('nothing asked yet: the first `need` Revs are wanted, the rest wait', () => {
  const w = pick(revs(10), {}, 4);
  assert.deepEqual(ids(w.shown), []);
  assert.deepEqual(ids(w.wanted), ['r0', 'r1', 'r2', 'r3']);
  assert.equal(w.pending, 4);
  assert.equal(w.rest, 6);
});

test('ready Revs show in the list order and take a place each', () => {
  const w = pick(revs(8), { r0: 'ready', r2: 'ready' }, 4);
  assert.deepEqual(ids(w.shown), ['r0', 'r2']);
  assert.deepEqual(ids(w.wanted), ['r1', 'r3']);
  assert.equal(w.pending, 2);
  assert.equal(w.rest, 4);
});

test('a failed Rev is left out and takes no place', () => {
  const w = pick(revs(6), { r1: 'failed' }, 3);
  assert.deepEqual(ids(w.wanted), ['r0', 'r2', 'r3']);
  assert.equal(w.rest, 2);
});

test('slow Revs go on beside the others; past the lookahead they hold their place', () => {
  const w = pick(
    revs(10),
    { r0: 'slow', r1: 'slow', r2: 'slow', r3: 'slow' },
    3,
    2
  );
  // r0, r1: free; r2, r3: hold a place each; then r4 takes the last one.
  assert.deepEqual(ids(w.wanted), ['r0', 'r1', 'r2', 'r3', 'r4']);
  assert.equal(w.pending, 1);
  assert.equal(w.rest, 5);
});

test('a ready Rev past the window still shows (it was made ready before)', () => {
  const w = pick(revs(6), { r5: 'ready' }, 2);
  assert.deepEqual(ids(w.shown), ['r5']);
  assert.deepEqual(ids(w.wanted), ['r0', 'r1']);
  assert.equal(w.rest, 3);
});

test('all ready: nothing pending, nothing left, the page has reached the end', () => {
  const all = revs(5);
  const states = Object.fromEntries(all.map((r) => [r.identifier, 'ready']));
  const w = pick(all, states, 2);
  assert.equal(w.shown.length, 5);
  assert.equal(w.pending, 0);
  assert.equal(w.rest, 0);
});

test('a bigger window asks for the next ones', () => {
  const all = revs(12);
  const states = { r0: 'ready', r1: 'ready', r2: 'ready', r3: 'ready' };
  assert.equal(pick(all, states, 4).rest, 8);
  const w = pick(all, states, 8);
  assert.deepEqual(ids(w.wanted), ['r4', 'r5', 'r6', 'r7']);
  assert.equal(w.pending, 4);
  assert.equal(w.rest, 4);
});

test('slow Revs are counted, so the end can say more are on their way', () => {
  const w = pick(
    revs(4),
    { r0: 'ready', r1: 'ready', r2: 'ready', r3: 'slow' },
    2
  );
  assert.equal(w.pending, 0);
  assert.equal(w.rest, 0);
  assert.equal(w.slow, 1);
  assert.deepEqual(ids(w.wanted), ['r3']);
  const done = pick(revs(3), { r0: 'ready', r1: 'ready', r2: 'ready' }, 2);
  assert.equal(done.slow, 0);
});
