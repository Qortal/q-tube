// The names of the account signed in: the node's answers, and asking again when it gives none
// (src/qt/lib/ownNames.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-own-names.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askAgainIn, firstNames, ownNames, sameNames } from '../src/qt/lib/ownNames.ts';

const list = (...names) => names.map((name) => ({ name }));

test('the primary name first, the others by the alphabet', () => {
  assert.deepEqual(ownNames(list('b', 'c', 'a'), 'c'), { names: ['c', 'a', 'b'], primaryName: 'c' });
  assert.deepEqual(ownNames(list('b', 'a'), 'z'), { names: ['z', 'a', 'b'], primaryName: 'z' });
  assert.deepEqual(ownNames(list('b'), null), { names: ['b'], primaryName: 'b' });
});

test('an empty list means no names, any other answer is a failure', () => {
  assert.deepEqual(ownNames([], undefined), { names: [], primaryName: null });
  assert.throws(() => ownNames({ error: 1 }, null));
  assert.throws(() => ownNames(null, null));
});

test('the same names in the same order are no change', () => {
  assert.equal(sameNames(ownNames(list('b', 'a'), 'a'), ownNames(list('a', 'b'), 'a')), true);
  assert.equal(sameNames(ownNames(list('b', 'a'), 'a'), ownNames(list('a', 'b'), 'b')), false);
  assert.equal(sameNames(ownNames([], null), ownNames(list('a'), null)), false);
});

/** Runs firstNames with answers in turn; a waited time only counts. */
async function run(answers, each = 0) {
  let clock = 0;
  const waits = [];
  let asked = 0;
  const read = async () => {
    clock += each;
    const a = answers[asked++];
    if (a instanceof Error) throw a;
    return a;
  };
  const wait = async (ms) => {
    waits.push(ms);
    clock += ms;
  };
  const got = await firstNames(read, wait, () => clock);
  return { got, asked, waits };
}
const no = new Error('no answer');
const mine = ownNames(list('a'), 'a');

test('a request that fails is made again at once, twice', async () => {
  assert.deepEqual(await run([mine]), { got: mine, asked: 1, waits: [] });
  assert.deepEqual(await run([no, no, mine]), { got: mine, asked: 3, waits: [1000, 3000] });
  assert.deepEqual(await run([no, no, no]), { got: null, asked: 3, waits: [1000, 3000] });
});

test('a node that is slow to fail does not hold the page up three times', async () => {
  assert.deepEqual(await run([no, no, no], 20_000), { got: null, asked: 1, waits: [] });
});

test('asked again later: 5, 15, 30 s and then every minute', () => {
  assert.deepEqual([0, 1, 2, 3, 20].map(askAgainIn), [5000, 15_000, 30_000, 60_000, 60_000]);
  assert.equal(askAgainIn(null), 60_000);
});
