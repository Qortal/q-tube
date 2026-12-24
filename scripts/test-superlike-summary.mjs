// The line under "Super Likes" on Home's row and on its page (src/qt/lib/format.ts): the same word
// on both, and the date the count starts from, so a page that reads further back says so.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-superlike-summary.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { superlikeSummary } from '../src/qt/lib/format.ts';

const day = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const thisYear = new Date().getFullYear();

test('counts Super Likes and QORT over every video, from the oldest Super Like on', () => {
  const line = superlikeSummary([
    {
      total: 30,
      likes: [
        { created: day(thisYear, 3, 9) },
        { created: day(thisYear, 1, 9) },
      ],
    },
    { total: 3.4, likes: [{ created: day(thisYear, 2, 1) }] },
  ]);
  assert.equal(line, '3 Super Likes · 33 QORT to creators since Jan 9');
});

test('one Super Like, and a year that is not this one', () => {
  const line = superlikeSummary([
    { total: 5, likes: [{ created: day(thisYear - 1, 9, 2) }] },
  ]);
  assert.equal(
    line,
    `1 Super Like · 5 QORT to creators since Sep 2, ${thisYear - 1}`
  );
});

test('never says tips, and without times it says lately', () => {
  const line = superlikeSummary([
    { total: 2, likes: [{ created: 0 }, { created: Number.NaN }] },
  ]);
  assert.equal(line, '2 Super Likes · 2 QORT to creators lately');
  assert.doesNotMatch(line, /tip/);
});
