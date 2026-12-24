// How much of Qortal GO's top bar covers the app's frame (src/qt/lib/hostBars.ts), from the frame's
// height with GO's bars away and its height now. GO's bar is its top inset + 52 px + a 1 px line;
// its tab buttons take 60 px under the frame in portrait.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-host-bars.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameSizes, goBarOverlap } from '../src/qt/lib/hostBars.ts';

const portrait = { landscape: false, keyboard: false };

test("GO's bars away: nothing covers the frame", () => {
  assert.equal(goBarOverlap({ tall: 808, now: 808, ...portrait }), 0);
});

test('GO laid the frame out below its whole bar: nothing covers it', () => {
  // A 38 px top inset: the bar is 91 px; the frame loses 91 - 38 above and 60 below.
  assert.equal(goBarOverlap({ tall: 808, now: 808 - 53 - 60, ...portrait }), 0);
  // No top inset (an S8+ in GO's Apps).
  assert.equal(goBarOverlap({ tall: 846, now: 846 - 53 - 60, ...portrait }), 0);
});

test("GO measured its bar before it knew the top inset: the inset's height covers the frame", () => {
  // The phone in the screenshot: the frame starts 53 px down, GO's bar ends at 91.
  assert.equal(goBarOverlap({ tall: 808, now: 808 - (53 - 38) - 60, ...portrait }), 38);
  // A 24 px status bar.
  assert.equal(goBarOverlap({ tall: 822, now: 822 - (53 - 24) - 60, ...portrait }), 24);
});

test('a bar measured taller than it is leaves a gap, not a cover', () => {
  // Measured on Home with the status bar showing (24 px), then the status bar went in the Apps.
  assert.equal(goBarOverlap({ tall: 846, now: 846 - 77 - 60, ...portrait }), 0);
});

test("on its side GO's tab buttons are in its top bar: only the top bar counts", () => {
  const side = { landscape: true, keyboard: false };
  assert.equal(goBarOverlap({ tall: 412, now: 412 - 53, ...side }), 0);
  assert.equal(goBarOverlap({ tall: 412, now: 412 - 20, ...side }), 33);
});

test('with the keyboard up GO puts its tab buttons away', () => {
  const typing = { landscape: false, keyboard: true };
  assert.equal(goBarOverlap({ tall: 500, now: 500 - 15, ...typing }), 38);
  assert.equal(goBarOverlap({ tall: 500, now: 500 - 53, ...typing }), 0);
});

test('a frame shorter for another reason is left alone', () => {
  // The keyboard (taken for GO's bars by nothing): far more than GO's bars take.
  assert.equal(goBarOverlap({ tall: 808, now: 808 - 300, ...portrait }), 0);
  // A few pixels: rounding, not GO's bars.
  assert.equal(goBarOverlap({ tall: 808, now: 806, ...portrait }), 0);
  // Taller than ever seen.
  assert.equal(goBarOverlap({ tall: 808, now: 820, ...portrait }), 0);
});

test('never more than the bar itself', () => {
  for (let lost = 0; lost < 200; lost++) {
    const px = goBarOverlap({ tall: 900, now: 900 - lost, ...portrait });
    assert.ok(px >= 0 && px <= 53, `${lost}: ${px}`);
  }
});

// ---------------------------------------------------------------- learning from the frame's sizes
// The phone in the screenshot: a 412x846 WebView, a 38 px top inset, GO's bar measured at 53 px.
// Bars away: the frame from 38 px to the bottom (808). Bars out: from 53 px to above the tab
// buttons (733). The keyboard (300 px) makes the WebView 546 tall and puts the tab buttons away.
const at = (height, outer = 846, width = 412) => ({ width, height, outer });

test('the height with the bars away is learned when they come or go, and kept', () => {
  const saved = [];
  const s = new FrameSizes({}, (k) => saved.push({ ...k }));
  assert.equal(s.see(at(733)).px, 0, 'first view ever, bars out: nothing known yet');
  assert.deepEqual(s.see(at(808)), { px: 0, moved: 'away' });
  assert.deepEqual(s.see(at(733)), { px: 38, moved: 'out' });
  assert.deepEqual(saved.at(-1), { '412x846': 808 });
  // Opened again: right from the first view.
  const again = new FrameSizes({ '412x846': 808 });
  assert.equal(again.see(at(733)).px, 38);
});

test("an app's full screen teaches nothing (it is not learned from), and the room is back after it", () => {
  const kept = {};
  const s = new FrameSizes(kept, () => undefined);
  s.see(at(808));
  s.see(at(733));
  assert.equal(s.see(at(808)).px, 0);
  assert.equal(s.see(at(733)).px, 38);
  // GO shows the full screen upright for a moment (as tall as the WebView), then on its side.
  s.see(at(846), false);
  s.see(at(412, 412, 846), false);
  s.see(at(733), false);
  assert.equal(s.see(at(733)).px, 38, 'back from full screen, bars out');
  assert.equal(s.see(at(808)).px, 0);
  assert.equal(s.see(at(733)).px, 38);
  assert.deepEqual(kept, { '412x846': 808 });
});

test('one taller size at a known place (a phone turned back before GO set its inset) changes nothing', () => {
  const s = new FrameSizes({}, () => undefined);
  s.see(at(808));
  s.see(at(733));
  s.see(at(808));
  // On its side, then upright again: first without the inset (846), then with it (808).
  s.see(at(412 - 20, 412, 846));
  assert.equal(s.see(at(846)).px, 0);
  assert.equal(s.see(at(808)).px, 0);
  assert.equal(s.see(at(733)).px, 38, 'bars out: room for GO\'s bar again');
});

test('a wrong height is put right by the next move of the bars', () => {
  // Learned from a full-screen-like size before (an older version kept it).
  const s = new FrameSizes({ '412x846': 846 }, () => undefined);
  assert.equal(s.see(at(733)).px, 0, 'wrong until GO\'s bars move');
  s.see(at(808));
  assert.equal(s.see(at(733)).px, 38);
});

test('the keyboard keeps the room while GO\'s bar stays out, and none while it is away', () => {
  const s = new FrameSizes({ '412x846': 808 }, () => undefined);
  assert.equal(s.see(at(733)).px, 38, 'bars out');
  // The keyboard: GO's tab buttons step aside, its bar stays.
  assert.equal(s.see(at(546 - 53, 546)).px, 38, 'keyboard up, bars out');
  assert.equal(s.see(at(733)).px, 38, 'keyboard down');
  // With the bars away.
  assert.equal(s.see(at(808)).px, 0);
  assert.equal(s.see(at(546 - 38, 546)).px, 0, 'keyboard up, bars away');
  assert.deepEqual(s.see(at(546 - 53, 546)), { px: 38, moved: 'out' }, 'bars out with the keyboard up');
  // Another keyboard height (a strip of suggestions) on the way.
  assert.equal(s.see(at(506 - 53, 506)).px, 38);
  assert.equal(s.see(at(733)).px, 38, 'keyboard down');
});

test('the keyboard with a bar GO measured right, and on an S8+: no room', () => {
  const right = new FrameSizes({ '412x846': 808 }, () => undefined);
  assert.equal(right.see(at(808 - 53 - 60)).px, 0);
  assert.equal(right.see(at(546 - 91, 546)).px, 0);
  const s8 = new FrameSizes({ '412x846': 846 }, () => undefined);
  assert.equal(s8.see(at(733)).px, 0);
  assert.equal(s8.see(at(546 - 53, 546)).px, 0);
});

test('what GO\'s bar will cover when it comes out: known only while it is away and was out before', () => {
  const s = new FrameSizes({}, () => undefined);
  s.see(at(733));
  s.see(at(808));
  assert.equal(s.comingOut(at(808)), 0, 'never seen out with room');
  s.see(at(733));
  assert.equal(s.comingOut(at(733)), 0, 'out already');
  s.see(at(808));
  assert.equal(s.comingOut(at(808)), 38);
  assert.equal(s.comingOut(at(700)), 0, 'not the size last seen');
  s.see(at(808), false);
  assert.equal(s.comingOut(at(808)), 0, 'full screen');
});

test('sizes GO gives a frame it has put away teach nothing (GO on an S8+: its Home, then the tab again)', () => {
  let kept = {};
  const s = new FrameSizes({}, (k) => (kept = { ...k }));
  const at = (height, outer = 846) => s.see({ width: 411, height, outer });
  at(845);
  at(709);
  // GO's Home: the frame goes off the screen, laid out 793 tall, and word of that comes after.
  assert.equal(at(793).moved, 'away');
  s.putAway();
  assert.deepEqual(kept, {});
  assert.equal(s.see({ width: 411, height: 685, outer: 822 }, false).px, 0);
  // Back on the tab: GO's frame below its whole bar, nothing over it, also after scrolling.
  assert.equal(at(709).px, 0);
  assert.equal(at(845).px, 0);
  assert.equal(at(709).px, 0);
  assert.deepEqual(kept, {});
});

test('the same with the bars out from the start, and another size before word comes', () => {
  let kept = {};
  const s = new FrameSizes({}, (k) => (kept = { ...k }));
  const at = (height) => s.see({ width: 411, height, outer: 846 });
  at(709);
  at(793);
  at(769);
  s.putAway();
  assert.deepEqual(kept, {});
  assert.equal(at(709).px, 0);
});

test('moves learned before stay when the frame is put away', () => {
  let kept = {};
  const s = new FrameSizes({}, (k) => (kept = { ...k }));
  const at = (height, t) => s.see({ width: 412, height, outer: 846 }, true, t);
  at(808, 0);
  at(808 - 15 - 60, 4000);
  assert.deepEqual(kept, { '412x846': 808 });
  // A last move just before GO puts the frame away: only that one is taken back.
  at(808, 9000);
  s.putAway(9150);
  assert.deepEqual(kept, { '412x846': 808 });
  assert.equal(at(808 - 15 - 60, 20_000).px, 38);
  // Kept from another visit: put away straight after a move, it stays.
  const t = new FrameSizes({ '412x846': 808 }, (k) => (kept = { ...k }));
  t.see({ width: 412, height: 808, outer: 846 });
  t.see({ width: 412, height: 733, outer: 846 });
  t.putAway();
  assert.deepEqual(kept, { '412x846': 808 });
  assert.equal(t.see({ width: 412, height: 733, outer: 846 }).px, 38);
});

test('a move learned long before the frame is put away stays (a first visit, GO\'s Home minutes later)', () => {
  let kept = {};
  const s = new FrameSizes({}, (k) => (kept = { ...k }));
  const t = performance.now();
  const at = (height) => s.see({ width: 412, height, outer: 846 });
  // GO's 38 px stale inset: bars out first, then away on a scroll.
  at(733);
  at(808);
  assert.deepEqual(kept, { '412x846': 808 });
  s.putAway(t + 60_000);
  assert.deepEqual(kept, { '412x846': 808 });
  // Back on the tab with GO's bars out: its bar still covers 38 px of the frame.
  assert.equal(at(733).px, 38);
});

test('every size GO gives a frame as it puts it away is taken back, two at one place too', () => {
  let kept = {};
  const s = new FrameSizes({}, (k) => (kept = { ...k }));
  const t = performance.now();
  const at = (height) => s.see({ width: 411, height, outer: 846 });
  at(845);
  at(709);
  // GO's Home: laid out at 793, then at 685, both before word that the frame went.
  at(793);
  at(685);
  s.putAway(t);
  assert.deepEqual(kept, {});
  assert.equal(at(709).px, 0);
});
