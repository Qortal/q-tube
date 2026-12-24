// How far you got in a video for the bar on its card, and the videos taken off Continue watching
// (src/qt/lib/watched.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-watched.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanDismissed,
  DISMISSED_MAX,
  isDismissed,
  isWatchComplete,
  restoredDismissed,
  watchedOf,
  watchedShare,
  watchIndex,
  watchKey,
  withDismissed,
} from '../src/qt/lib/watched.ts';

test('finished from 92 % on, or in the last 12 s', () => {
  assert.equal(isWatchComplete(920, 1000), true);
  assert.equal(isWatchComplete(919, 1000), false);
  assert.equal(isWatchComplete(988, 1000), true);
  assert.equal(isWatchComplete(50, 0), false);
});

test('the share is rounded to 1 %', () => {
  assert.equal(watchedShare(500, 1000), 0.5);
  assert.equal(watchedShare(504, 1000), 0.5);
  assert.equal(watchedShare(506, 1000), 0.51);
  assert.equal(watchedShare(120, 1000), 0.12);
});

test('a peek leaves no mark: under 10 s or under 2 %', () => {
  assert.equal(watchedShare(9, 60), null);
  assert.equal(watchedShare(60, 7200), null);
  assert.equal(watchedShare(0, 100), null);
  assert.equal(watchedShare(10, 100), 0.1);
});

test('finished is a full bar', () => {
  assert.equal(watchedShare(925, 1000), 1);
  assert.equal(watchedShare(1000, 1000), 1);
  assert.equal(watchedShare(1200, 1000), 1);
  // A short video seen to its end, however short.
  assert.equal(watchedShare(8, 8), 1);
  // A short video is not finished by being opened: its last 12 s are most of it.
  assert.equal(watchedShare(3, 14), null);
});

test('no length known: no bar', () => {
  assert.equal(watchedShare(300, null), null);
  assert.equal(watchedShare(300, 0), null);
  assert.equal(watchedShare(Number.NaN, 100), null);
});

const h = (name, metadataId, position, duration, watchedAt = 1) => ({ name, metadataId, position, duration, watchedAt });

test('a card finds itself in the history, whatever the capitals of the name', () => {
  const list = [h('Alice', 'qtube_vid_a_metadata', 500, 1000), h('bob', 'qtube_vid_b_metadata', 990, 1000)];
  assert.equal(watchedOf(list, 'alice', 'qtube_vid_a_metadata'), 0.5);
  assert.equal(watchedOf(list, 'BOB', 'qtube_vid_b_metadata'), 1);
  assert.equal(watchedOf(list, 'Alice', 'qtube_vid_b_metadata'), null);
  assert.equal(watchedOf(undefined, 'Alice', 'qtube_vid_a_metadata'), null);
  assert.equal(watchedOf([], 'Alice', 'qtube_vid_a_metadata'), null);
});

test('the index is made once per history list, the newest entry of a video winning', () => {
  const list = [h('A', 'x_metadata', 100, 1000, 5), h('a', 'x_metadata', 700, 1000, 9)];
  const first = watchIndex(list);
  assert.equal(watchIndex(list), first);
  assert.equal(first.get(watchKey('A', 'x_metadata')).position, 700);
  // A new list (the history written again) gets its own.
  const next = [...list];
  assert.notEqual(watchIndex(next), first);
});

test('a key is the same with or without _metadata', () => {
  assert.equal(watchKey(' Alice ', 'qtube_vid_a_metadata'), watchKey('alice', 'qtube_vid_a'));
  assert.notEqual(watchKey('alice', 'a'), watchKey('alice', 'b'));
});

test('taken off Continue watching until watched again', () => {
  const k = watchKey('A', 'x_metadata');
  const d = withDismissed({}, [k], 1000);
  assert.equal(isDismissed(d, k, 900), true);
  assert.equal(isDismissed(d, k, 1000), true);
  assert.equal(isDismissed(d, k, 1001), false);
  assert.equal(isDismissed(d, watchKey('B', 'y'), 10), false);
});

test('Undo puts back what was there before', () => {
  const k1 = 'a/1';
  const k2 = 'b/2';
  const before = withDismissed({}, [k1], 500);
  const after = withDismissed(before, [k1, k2], 900);
  assert.deepEqual(after, { [k1]: 900, [k2]: 900 });
  assert.deepEqual(restoredDismissed(after, before, [k1, k2]), { [k1]: 500 });
  // Taken off since by another removal: that one stays.
  const later = withDismissed(after, ['c/3'], 950);
  assert.deepEqual(restoredDismissed(later, before, [k1, k2]), { [k1]: 500, 'c/3': 950 });
});

test('at most 400 are kept, the oldest removal going first', () => {
  let d = {};
  for (let i = 0; i < DISMISSED_MAX + 5; i++) d = withDismissed(d, [`n/${i}`], i);
  assert.equal(Object.keys(d).length, DISMISSED_MAX);
  assert.equal(d['n/0'], undefined);
  assert.equal(d['n/4'], undefined);
  assert.equal(d['n/5'], 5);
  // Taken off again: it is the newest now.
  d = withDismissed(d, ['n/5'], 9999);
  d = withDismissed(d, ['n/new'], 10_000);
  assert.equal(d['n/5'], 9999);
  assert.equal(d['n/6'], undefined);
});

test('a stored list is read back with only its times', () => {
  assert.deepEqual(cleanDismissed({ 'a/1': 5, 'b/2': 'x', 'c/3': null, 'd/4': Number.POSITIVE_INFINITY }), { 'a/1': 5 });
  assert.deepEqual(cleanDismissed(null), {});
  assert.deepEqual(cleanDismissed([1, 2]), {});
  assert.deepEqual(cleanDismissed('x'), {});
});
