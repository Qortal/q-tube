// Who has a ring around their picture (src/qt/lib/revRings.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-rev-rings.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ringsOf, withSeen } from '../src/qt/lib/revRings.ts';

const rev = (name, n) => ({ name, identifier: `${name}${n}`, created: n });
/** As in the app: the newest 10 of one person's. */
const newest10 = (theirs) =>
  [...theirs].sort((a, b) => a.created - b.created).slice(-10);
const rings = (revs, past = [], seen = {}) =>
  Object.fromEntries(ringsOf({ revs, past, seen }, newest10));

test('everyone who posted a Rev has a ring, once', () => {
  assert.deepEqual(rings([rev('ann', 1), rev('ben', 2), rev('ann', 3)]), {
    ann: 'new',
    ben: 'new',
  });
  assert.deepEqual(rings([]), {});
});

test('a name in other letters is the same person', () => {
  assert.deepEqual(
    rings([
      { name: 'Ann Lee', identifier: 'a', created: 1 },
      { name: 'ann lee', identifier: 'b', created: 2 },
    ]),
    { 'ann lee': 'new' }
  );
});

test('new until the last of their Revs is watched', () => {
  const week = [rev('ann', 1), rev('ann', 2)];
  assert.deepEqual(rings(week, [], { ann1: 5 }), { ann: 'new' });
  assert.deepEqual(rings(week, [], { ann1: 5, ann2: 6 }), { ann: 'seen' });
});

test('Revs from before the week give a ring too', () => {
  assert.deepEqual(rings([rev('ann', 9)], [rev('ben', 1), rev('ben', 2)]), {
    ann: 'new',
    ben: 'new',
  });
  assert.deepEqual(rings([], [rev('ben', 1)], { ben1: 5 }), { ben: 'seen' });
});

test('with Revs this week the older ones do not count: a press does not play them', () => {
  assert.deepEqual(rings([rev('ann', 9)], [rev('ann', 1)], { ann9: 10 }), {
    ann: 'seen',
  });
  // One of the week's is among the older ones as well (the two lists overlap a little).
  assert.deepEqual(
    rings([rev('ann', 9)], [rev('ann', 9), rev('ann', 1)], { ann9: 10 }),
    { ann: 'seen' }
  );
});

test('of more than ten only the newest ten count', () => {
  const many = Array.from({ length: 12 }, (_, i) => rev('ann', i + 1));
  const seen = Object.fromEntries(many.slice(2).map((r) => [r.identifier, 1]));
  assert.deepEqual(rings(many, [], seen), { ann: 'seen' });
  assert.deepEqual(rings([], many, seen), { ann: 'seen' });
  delete seen.ann12;
  assert.deepEqual(rings(many, [], seen), { ann: 'new' });
});

test('watched marks are forgotten after half a year, not those a ring still needs', () => {
  const day = 86_400_000;
  const now = 1000 * day;
  const seen = {
    recent1: now - 179 * day,
    long1: now - 181 * day,
    ann1: now - 181 * day,
  };
  assert.deepEqual(withSeen(seen, 'ben1', [rev('ann', 1)], now), {
    ben1: now,
    recent1: now - 179 * day,
    ann1: now - 181 * day,
  });
});

test('of very many watched ones the latest stay, and those a ring still needs', () => {
  const seen = Object.fromEntries(
    Array.from({ length: 2500 }, (_, i) => [`x${i}`, i + 1])
  );
  const next = withSeen(seen, 'ben1', [rev('x', 3)], 5000);
  assert.equal(Object.keys(next).length, 2001);
  assert.equal(next.ben1, 5000);
  assert.equal(next.x3, 4);
  assert.equal(next.x4, undefined);
  assert.equal(next.x2499, 2500);
});
