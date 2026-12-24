// Where a video starts, from the place it was left at (src/qt/lib/startPlace.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-start-place.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goOnTo, placeIn, placeState, startPlace, wentOnTo } from '../src/qt/lib/startPlace.ts';

test('the place can be looked up once both the account and its history are read', () => {
  assert.equal(placeState(false, true, false), 'wait'); // the list read so far is nobody's
  assert.equal(placeState(true, false, false), 'wait');
  assert.equal(placeState(true, true, false), 'read');
});

test('a video does not wait for ever, and a late answer still counts', () => {
  assert.equal(placeState(false, true, true), 'late');
  assert.equal(placeState(true, false, true), 'late');
  assert.equal(placeState(true, true, true), 'read');
});

test('opened by hand it goes on where it was left, up to its last seconds', () => {
  assert.equal(startPlace({ position: 200, duration: 400 }), 200);
  assert.equal(startPlace({ position: 376, duration: 400 }), 376);
  assert.equal(startPlace({ position: 386, duration: 400 }), 0);
  assert.equal(startPlace({ position: 10_000, duration: 10_800 }), 10_000); // 13 min of a long film are left
  assert.equal(startPlace({ position: 200, duration: null }), 200);
  assert.equal(startPlace({ position: 0, duration: 400 }), 0);
  assert.equal(startPlace(undefined), 0);
});

test('starting by itself, a finished one starts from the beginning', () => {
  assert.equal(startPlace({ position: 200, duration: 400 }, true), 200);
  assert.equal(startPlace({ position: 376, duration: 400 }, true), 0);
  assert.equal(startPlace({ position: 10_000, duration: 10_800 }, true), 0);
  assert.equal(startPlace({ position: 200, duration: null }, true), 200);
});

test('the entry is found whatever the capitals of the channel', () => {
  const h = { name: 'Alice', metadataId: 'qtube_vid_a_metadata', position: 30, duration: 90, watchedAt: 1 };
  assert.equal(placeIn([h], 'alice', 'qtube_vid_a_metadata'), h);
  assert.equal(placeIn([h], 'bob', 'qtube_vid_a_metadata'), undefined);
  assert.equal(placeIn(undefined, 'alice', 'qtube_vid_a_metadata'), undefined);
  assert.equal(placeIn([h], '', ''), undefined);
});

test('only the video Next opens counts as going on', () => {
  assert.equal(wentOnTo(''), false);
  goOnTo('alice/b');
  assert.equal(wentOnTo('alice/b'), true);
  assert.equal(wentOnTo('alice/c'), false);
  goOnTo('');
  assert.equal(wentOnTo('alice/b'), false);
});
