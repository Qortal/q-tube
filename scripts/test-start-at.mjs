// A link's moment (src/qt/lib/startAt.ts): the t= values a link may carry, the link Q-Tube copies,
// and an address with its query typed after an '&'.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-start-at.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixAddress, parseStart, splitTail, startOf, startParam, videoAt, videoLink } from '../src/qt/lib/startAt.ts';

test('t= in seconds, with or without s', () => {
  assert.equal(parseStart('90'), 90);
  assert.equal(parseStart('90s'), 90);
  assert.equal(parseStart('0'), 0);
  assert.equal(parseStart('12.5'), 12.5);
  assert.equal(parseStart(' 45 '), 45);
});

test('t= as a clock', () => {
  assert.equal(parseStart('1:30'), 90);
  assert.equal(parseStart('01:30'), 90);
  assert.equal(parseStart('1:02:03'), 3723);
  assert.equal(parseStart('90:00'), 5400);
});

test('t= in hours, minutes and seconds', () => {
  assert.equal(parseStart('1m30s'), 90);
  assert.equal(parseStart('1m30'), 90);
  assert.equal(parseStart('2m'), 120);
  assert.equal(parseStart('1h2m3s'), 3723);
  assert.equal(parseStart('1h'), 3600);
  assert.equal(parseStart('1h30s'), 3630);
  assert.equal(parseStart('1H2M3S'), 3723);
});

test('anything else is no moment', () => {
  for (const bad of [null, undefined, '', ' ', 'abc', '-5', '1x', 's', 'm', 'h', '1:2:3:4', '1m30x', '1s2m', ':30', 'NaN', 'Infinity'])
    assert.equal(parseStart(bad), null, String(bad));
});

test('a very far moment is held at a day', () => {
  assert.equal(parseStart('999999'), 86400);
});

test('the moment a link writes: whole seconds', () => {
  assert.equal(startParam(90.9), '90');
  assert.equal(startParam(-3), '0');
});

test("a video's link, with and without a moment", () => {
  assert.equal(videoLink('Alice B', 'qtube_vid_x_metadata'), 'qortal://APP/Q-Tube/video/Alice%20B/qtube_vid_x_metadata');
  assert.equal(videoLink('Alice', 'qtube_vid_x'), 'qortal://APP/Q-Tube/video/Alice/qtube_vid_x_metadata');
  assert.equal(videoLink('Alice', 'qtube_vid_x_metadata', 90.4), 'qortal://APP/Q-Tube/video/Alice/qtube_vid_x_metadata?t=90');
  assert.equal(videoLink('Alice', 'qtube_vid_x_metadata', 0.5), 'qortal://APP/Q-Tube/video/Alice/qtube_vid_x_metadata');
  // What it writes is what it reads.
  assert.equal(startOf(videoLink('Alice', 'x', 3723)), 3723);
});

test("a query typed after '&' is split from the path", () => {
  assert.deepEqual(splitTail('/video/a/b&t=90'), ['/video/a/b', 't=90']);
  assert.deepEqual(splitTail('/video/a/b&t=1m30s&i=2'), ['/video/a/b', 't=1m30s&i=2']);
  assert.deepEqual(splitTail('/playlist/a/b&i=3'), ['/playlist/a/b', 'i=3']);
  // A name with an '&' in it stays whole.
  assert.deepEqual(splitTail('/channel/Tom&Jerry'), ['/channel/Tom&Jerry', '']);
  assert.deepEqual(splitTail('/video/Tom&Jerry/x&t=5'), ['/video/Tom&Jerry/x', 't=5']);
  // With a '?' the address is already right.
  assert.deepEqual(splitTail('/video/a/b?t=90'), ['/video/a/b?t=90', '']);
});

test('an address is put right, and its own query wins', () => {
  assert.equal(fixAddress('/video/a/b&t=90'), '/video/a/b?t=90');
  assert.equal(fixAddress('/video/a/b&t=90?theme=dark'), '/video/a/b?theme=dark&t=90');
  assert.equal(fixAddress('/video/a/b&t=90?t=5'), '/video/a/b?t=5');
  assert.equal(fixAddress('/video/a/b?t=90'), '/video/a/b?t=90');
  assert.equal(fixAddress('/video/a/b'), '/video/a/b');
  assert.equal(fixAddress('/'), '/');
});

test('the moment of an address or a query', () => {
  assert.equal(startOf('/video/a/b?t=1m30s'), 90);
  assert.equal(startOf('t=45'), 45);
  assert.equal(startOf(new URLSearchParams('i=2&t=1:00')), 60);
  assert.equal(startOf('/video/a/b'), null);
  assert.equal(startOf('/video/a/b?t=later'), null);
});

test('a video link read back: app, name, id and moment', () => {
  assert.deepEqual(videoAt('qortal://APP/Q-Tube/video/Alice%20B/qtube_vid_x_metadata?t=1m30s'), { app: 'Q-Tube', name: 'Alice B', id: 'qtube_vid_x_metadata', at: 90 });
  assert.deepEqual(videoAt('qortal://APP/Copy/video/Alice/qtube_vid_x_metadata&t=90'), { app: 'Copy', name: 'Alice', id: 'qtube_vid_x_metadata', at: 90 });
  assert.deepEqual(videoAt('qortal://app/Q-Tube/video/Alice/qtube_vid_x_metadata'), { app: 'Q-Tube', name: 'Alice', id: 'qtube_vid_x_metadata', at: null });
  // A comment's link, and other parameters beside t.
  assert.equal(videoAt('qortal://APP/Q-Tube/video/Alice/qtube_vid_x_metadata/comment1?i=2&t=1:00')?.at, 60);
  assert.equal(videoAt(videoLink('Tom & Jerry', 'qtube_vid_y', 45))?.name, 'Tom & Jerry');
  assert.equal(videoAt(videoLink('Tom & Jerry', 'qtube_vid_y', 45))?.at, 45);
  for (const other of ['qortal://APP/Q-Tube/channel/Alice', 'qortal://APP/Torq/rev/a/b', 'https://example.com/video/a/b?t=5', 'qortal://APP/Q-Tube/video/%E0%A4%A/x'])
    assert.equal(videoAt(other), null, other);
});
