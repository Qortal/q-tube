// Cards packed in columns (src/qt/lib/masonry.ts), as the Super Likes under a video: each in the
// column that is shortest when its turn comes, in the list's order, and kept in its column through
// small changes.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-masonry.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packMasonry } from '../src/qt/lib/masonry.ts';

test('each card goes in the column that is shortest when its turn comes', () => {
  // A tall first card: the next three go under each other in the second column, the fifth fills
  // the first column again once the second is longer.
  const { col, top, height } = packMasonry([300, 100, 120, 100, 80], 2, 10);
  assert.deepEqual(col, [0, 1, 1, 1, 0]);
  assert.deepEqual(top, [0, 0, 110, 240, 310]);
  assert.equal(height, 390);
});

test('in order, left to right at the top: the first cards are read first', () => {
  const { col, top } = packMasonry([50, 50, 50, 50, 50, 50], 3, 10);
  assert.deepEqual(col, [0, 1, 2, 0, 1, 2]);
  assert.deepEqual(top, [0, 0, 0, 60, 60, 60]);
});

test('no hole under a short card beside a tall one', () => {
  // A 250 QORT card with a long message beside a short 25 QORT one, then cards with replies.
  const heights = [148, 98, 98, 240, 270];
  const { col, top } = packMasonry(heights, 2, 10);
  // Every card starts right under the one above it in its column.
  const ends = [0, 0];
  heights.forEach((h, i) => {
    assert.equal(top[i], ends[col[i]], `card ${i}`);
    ends[col[i]] += h + 10;
  });
  assert.deepEqual(col, [0, 1, 1, 0, 1]);
});

test('one column stacks them all, in order', () => {
  const { col, top, height } = packMasonry([40, 70, 20], 1, 8);
  assert.deepEqual(col, [0, 0, 0]);
  assert.deepEqual(top, [0, 48, 126]);
  assert.equal(height, 146);
});

test('nothing to place, or a bad column count', () => {
  assert.deepEqual(packMasonry([], 2, 10), { col: [], top: [], height: 0 });
  assert.deepEqual(packMasonry([30, 30], 0, 10).col, [0, 0]);
  assert.deepEqual(packMasonry([30, 30], Number.NaN, 10).col, [0, 0]);
});

test('a small change keeps every card in its column', () => {
  const first = packMasonry([100, 100, 100, 100], 2, 10);
  assert.deepEqual(first.col, [0, 1, 0, 1]);
  // The first card is a few px taller once the font has loaded: plain packing would swap the
  // columns of the cards after it; with slack they stay and only move down.
  assert.deepEqual(packMasonry([104, 100, 100, 100], 2, 10).col, [0, 1, 1, 0]);
  const kept = packMasonry([104, 100, 100, 100], 2, 10, first.col, 40);
  assert.deepEqual(kept.col, [0, 1, 0, 1]);
  assert.deepEqual(kept.top, [0, 0, 114, 110]);
});

test('a big change packs the cards after it again', () => {
  const first = packMasonry([100, 100, 100, 100], 2, 10);
  // A reply opened in the first card: the third card would leave a hole if it stayed under it.
  const again = packMasonry([400, 100, 100, 100], 2, 10, first.col, 40);
  assert.deepEqual(again.col, [0, 1, 1, 1]);
  // The cards before the one that changed never move.
  assert.equal(again.col[0], first.col[0]);
  assert.equal(again.col[1], first.col[1]);
});

test('held (Infinity) keeps every column and only closes up, new cards are packed', () => {
  const first = packMasonry([100, 100, 100], 2, 10);
  const held = packMasonry(
    [400, 100, 100, 50],
    2,
    10,
    [...first.col, -1],
    Infinity
  );
  assert.deepEqual(held.col, [0, 1, 0, 1]);
  assert.deepEqual(held.top, [0, 0, 410, 110]);
  assert.equal(held.height, 510);
});

test('a column that no longer exists is not kept', () => {
  const { col } = packMasonry([100, 100, 100], 2, 10, [0, 2, 1], Infinity);
  assert.deepEqual(col, [0, 1, 1]);
});

test('a hundred cards of mixed heights: columns end close together', () => {
  const heights = Array.from({ length: 100 }, (_, i) => 80 + ((i * 37) % 160));
  for (const cols of [1, 2, 3, 4]) {
    const { col, top, height } = packMasonry(heights, cols, 10);
    const ends = new Array(cols).fill(0);
    heights.forEach((h, i) => {
      assert.equal(top[i], ends[col[i]]);
      ends[col[i]] += h + 10;
    });
    assert.equal(height, Math.max(...ends) - 10);
    // No column ends more than the tallest card below another.
    assert.ok(
      Math.max(...ends) - Math.min(...ends) <= Math.max(...heights) + 10,
      `${cols} columns`
    );
  }
});
