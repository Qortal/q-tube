// An entry taken out of a list goes back to where it stood (src/qt/lib/putBack.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { putBack } from '../src/qt/lib/putBack.ts';

const same = (x) => x;
const back = (now, was, at) => putBack([...now], [...was], at, same).join('');

test('back between the ones it stood between', () => {
  assert.equal(back('acd', 'abcd', 1), 'abcd');
  assert.equal(back('bcd', 'abcd', 0), 'abcd');
  assert.equal(back('abc', 'abcd', 3), 'abcd');
});

test('new entries in front stay in front of one from further down', () => {
  assert.equal(back('nacd', 'abcd', 1), 'nabcd');
});

test('the one before it left too: after the one before that', () => {
  assert.equal(back('ad', 'abcd', 2), 'acd');
  assert.equal(back('d', 'abcd', 2), 'cd');
});

test('into an empty list', () => assert.equal(back('', 'a', 0), 'a'));
