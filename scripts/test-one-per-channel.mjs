// Mixed's list (src/qt/lib/onePerChannel.ts): one video per channel over all pages, and where it ends.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-one-per-channel.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onePerChannel } from '../src/qt/lib/onePerChannel.ts';

const v = (name, id) => ({ name, id });
const ids = (r) => r.items.map((x) => x.id);

test('a channel shows once over all pages, with its first (newest) video', () => {
  const r = onePerChannel([[v('Ann', 1), v('Bob', 2)], [v('ann', 3), v('Cid', 4)], [v('BOB', 5), v('Dan', 6)]]);
  assert.deepEqual(ids(r), [1, 2, 4, 6]);
  assert.equal(r.dry, false);
});

test('three pages in a row without a new channel end the list', () => {
  const a = [v('Ann', 1)];
  assert.equal(onePerChannel([a, a, a]).dry, false);
  assert.equal(onePerChannel([a, a, a, a]).dry, true);
  assert.equal(onePerChannel([a, a, [], a, a]).dry, true);
});

test('a new channel in between starts the count again', () => {
  const a = [v('Ann', 1)];
  assert.equal(onePerChannel([a, a, a, [v('Bob', 2)], a, a]).dry, false);
});

test('empty pages do not end it: a rare category is looked for further back', () => {
  assert.equal(onePerChannel([[], [], [], []]).dry, false);
});

test('nothing loaded yet is not the end', () => {
  assert.deepEqual(onePerChannel([]), { items: [], dry: false });
});
