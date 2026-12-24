// Full screen on a phone (src/qt/lib/playerKeys.ts): how far a drag down must go, or how fast, to
// leave full screen, how the video follows it, and when two fingers make the picture fill the
// screen or show it whole again.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-full-touch.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PINCH_PX, pinchStep, SWIPE_FLING, SWIPE_LEAVE_PX, swipeFade, swipeFollow, swipeLeaves } from '../src/qt/lib/playerKeys.ts';

test('a drag down let go far enough leaves full screen; a short one does not', () => {
  // A phone upright in full screen (812 px): 80 px is less than 15 % of the height.
  assert.equal(swipeLeaves(SWIPE_LEAVE_PX, 0, 812), true);
  assert.equal(swipeLeaves(120, 0, 812), true);
  assert.equal(swipeLeaves(79, 0, 812), false);
  assert.equal(swipeLeaves(30, 0, 812), false);
  // Sideways (360 px tall): 15 % of the height, 54 px, is enough.
  assert.equal(swipeLeaves(54, 0, 360), true);
  assert.equal(swipeLeaves(53, 0, 360), false);
  // No height known: 80 px.
  assert.equal(swipeLeaves(80, 0, 0), true);
  assert.equal(swipeLeaves(60, 0, 0), false);
});

test('a flick down leaves full screen after a short way; a flick back up never does', () => {
  assert.equal(swipeLeaves(30, SWIPE_FLING, 812), true);
  assert.equal(swipeLeaves(40, 1.2, 812), true);
  assert.equal(swipeLeaves(29, 2, 812), false);
  assert.equal(swipeLeaves(60, SWIPE_FLING - 0.01, 812), false);
  // Far down, then flicked back up: it stays.
  assert.equal(swipeLeaves(200, -SWIPE_FLING, 812), false);
  assert.equal(swipeLeaves(200, -0.2, 812), true);
});

test('the video follows at half the way down, never up, and fades only a little', () => {
  assert.equal(swipeFollow(0), 0);
  assert.equal(swipeFollow(120), 60);
  assert.equal(swipeFollow(-40), 0);
  assert.equal(swipeFade(0, 812), 1);
  assert.ok(swipeFade(60, 812) < 1 && swipeFade(60, 812) > 0.9);
  assert.equal(swipeFade(2000, 812), 0.6);
  assert.equal(swipeFade(50, 0), 1);
});

test('two fingers spread: the picture fills the screen; pinched: whole again', () => {
  let p = { fill: false, from: 200 };
  p = pinchStep(p, 200 + PINCH_PX - 1);
  assert.equal(p.fill, false);
  p = pinchStep(p, 200 + PINCH_PX);
  assert.deepEqual(p, { fill: true, from: 240 });
  // Further apart: still filled, measured from the widest.
  p = pinchStep(p, 300);
  assert.deepEqual(p, { fill: true, from: 300 });
  p = pinchStep(p, 262);
  assert.equal(p.fill, true);
  // 15 % of 300 is 45 px, more than 40: that much is needed.
  p = pinchStep(p, 256);
  assert.equal(p.fill, true);
  p = pinchStep(p, 255);
  assert.deepEqual(p, { fill: false, from: 255 });
});

test('a pinch in that started whole stays whole; the change counts from the narrowest', () => {
  let p = { fill: false, from: 150 };
  p = pinchStep(p, 100);
  assert.deepEqual(p, { fill: false, from: 100 });
  p = pinchStep(p, 139);
  assert.equal(p.fill, false);
  p = pinchStep(p, 140);
  assert.deepEqual(p, { fill: true, from: 140 });
});

test('fingers on one spot change nothing', () => {
  const p = { fill: true, from: 120 };
  assert.equal(pinchStep(p, 0), p);
  assert.equal(pinchStep(p, Number.NaN), p);
  assert.equal(pinchStep(p, 120), p);
});
