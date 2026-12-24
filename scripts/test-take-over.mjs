// What was watched and saved while signed out, added to the account that signs in
// (src/qt/lib/takeOver.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-take-over.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinDismissed, joinHistory, joinLists, joinProgress } from '../src/qt/lib/takeOver.ts';

const seen = (identifier, watchedAt, name = 'Ann') => ({ name, identifier, watchedAt });
const video = (identifier, addedAt, more = {}) => ({ name: 'Ann', identifier, addedAt, type: 'video', ...more });
const list = (id, videos, more = {}) => ({ id, title: id, updated: 1, lastAdded: 1, videos, ...more });

test('the history has the videos of both, each once, the newest first', () => {
  const out = joinHistory([seen('b_metadata', 50), seen('c_metadata', 20)], [seen('a_metadata', 40), seen('b', 30)]);
  assert.deepEqual(out.map((h) => [h.identifier, h.watchedAt]), [['b_metadata', 50], ['a_metadata', 40], ['c_metadata', 20]]);
  assert.deepEqual(joinHistory([seen('a', 10)], [seen('a', 40)]), [seen('a', 40)]);
  assert.deepEqual(joinHistory([seen('a', 10)], undefined), [seen('a', 10)]);
  assert.equal(joinHistory([seen('a', 1)], [seen('a', 2, 'Bob')]).length, 2);
});

test('the later resume point of a video counts', () => {
  const was = { a: { at: 5, position: 50 }, b: { at: 9, position: 90 } };
  assert.deepEqual(joinProgress({ a: { at: 6, position: 1 }, b: { at: 8, position: 2 }, c: { at: 1, position: 3 } }, was), { a: { at: 6, position: 1 }, b: { at: 9, position: 90 }, c: { at: 1, position: 3 } });
  assert.equal(was.a.at, 5);
});

test('a peek while signed out does not take the place in a half-watched video away', () => {
  const at = (position, when) => ({ position, duration: 6000, at: when });
  assert.deepEqual(joinProgress({ film: at(4, 9) }, { film: at(3300, 5) }), { film: at(3300, 5) });
  assert.deepEqual(joinProgress({ film: at(900, 9) }, { film: at(3300, 5) }), { film: at(900, 9) });
  assert.deepEqual(joinProgress({ film: at(4, 9) }, { film: at(2, 5) }), { film: at(4, 9) });
  assert.deepEqual(joinProgress({ film: at(4, 9) }, {}), { film: at(4, 9) });
});

test('Watch later holds the videos of both, other lists stand beside each other', () => {
  const account = { 'watch-later': list('watch-later', [video('a_metadata', 5)], { title: 'Mine', updated: 7 }), own: list('own', []) };
  const out = joinLists({ 'watch-later': list('watch-later', [video('b_metadata', 9), video('a', 8)]), new: list('new', [video('z', 1)]) }, account);
  assert.deepEqual(out['watch-later'].videos.map((v) => [v.identifier, v.addedAt]), [['b_metadata', 9], ['a_metadata', 5]]);
  assert.equal(out['watch-later'].title, 'Mine');
  assert.equal(out['watch-later'].updated, 7);
  assert.deepEqual(Object.keys(out).sort(), ['new', 'own', 'watch-later']);
  assert.equal(account['watch-later'].videos.length, 1);
});

test('a playlist and a video with the same address are two entries, folders keep the lists of both', () => {
  const out = joinLists({ f: list('f', [video('a', 1, { type: 'playlist' })], { children: ['x', 'y'] }) }, { f: list('f', [video('a', 2)], { children: ['x'] }) });
  assert.equal(out.f.videos.length, 2);
  assert.deepEqual(out.f.children, ['x', 'y']);
});

test('taken off Continue watching: the later time, the newest last', () => {
  assert.deepEqual(Object.entries(joinDismissed({ a: 9, b: 1 }, { a: 3, c: 5 })), [['b', 1], ['c', 5], ['a', 9]]);
});
