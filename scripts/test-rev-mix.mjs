import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixOfRevs } from '../src/qt/lib/revMix.ts';

const r = (name, created) => ({ name, created, id: `${name}${created}` });

test('everybody once before anybody twice, newest first', () => {
  const list = [r('ann', 1), r('ann', 9), r('Ann', 8), r('bob', 5), r('cy', 7)];
  assert.deepEqual(mixOfRevs(list, 12).map((x) => x.id), ['ann9', 'cy7', 'bob5', 'Ann8', 'ann1']);
});

test('no more than asked for, and none from none', () => {
  assert.equal(mixOfRevs([r('a', 1), r('b', 2), r('c', 3)], 2).length, 2);
  assert.deepEqual(mixOfRevs([], 12), []);
});
