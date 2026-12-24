// The player's keys and gestures worked out on their own (src/qt/lib/playerKeys.ts): speeds and
// their steps, frame rates and frame steps, chapters, the 0-9 keys, finer seeking, the clock and
// the mouse wheel on the volume.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-player-keys.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chapterJump,
  chapterSpan,
  cleanRate,
  endsAt,
  endsText,
  FALLBACK_FPS,
  fineBand,
  fineClock,
  fineSteps,
  fineText,
  frameRate,
  frameStep,
  percentJump,
  rateText,
  scrubMove,
  SPEEDS,
  stepRate,
  tenthsClock,
  timeLeft,
  WHEEL_IDLE,
  WHEEL_STEP_PX,
  wheelStep,
} from '../src/qt/lib/playerKeys.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test('speeds: the menu goes from a quarter to four times, in order', () => {
  assert.equal(SPEEDS[0], 0.25);
  assert.equal(SPEEDS.at(-1), 4);
  assert.ok(SPEEDS.includes(1) && SPEEDS.includes(3));
  assert.deepEqual([...SPEEDS].sort((a, b) => a - b), SPEEDS);
});

test('a saved speed is kept in 0.05 steps within 0.25×–4×; anything else is no speed', () => {
  assert.equal(cleanRate(1), 1);
  assert.equal(cleanRate(1.35), 1.35);
  assert.equal(cleanRate(1.3333), 1.35);
  assert.equal(cleanRate(0.1), 0.25);
  assert.equal(cleanRate(16), 4);
  assert.equal(cleanRate(2.5), 2.5);
  for (const bad of [0, -1, NaN, Infinity, '1.5', null, undefined, {}]) assert.equal(cleanRate(bad), null, String(bad));
  // No float leftovers from the rounding.
  for (let i = 5; i <= 80; i++) assert.equal(String(cleanRate(i * 0.05)), String(Number((i * 0.05).toFixed(2))));
});

test('< and > go to the next quarter from any speed, and stop at the ends', () => {
  assert.equal(stepRate(1, 1), 1.25);
  assert.equal(stepRate(1, -1), 0.75);
  assert.equal(stepRate(1.35, 1), 1.5);
  assert.equal(stepRate(1.35, -1), 1.25);
  assert.equal(stepRate(1.25, 1), 1.5);
  assert.equal(stepRate(1.25, -1), 1);
  assert.equal(stepRate(2, 1), 2.25);
  assert.equal(stepRate(3.9, 1), 4);
  assert.equal(stepRate(4, 1), 4);
  assert.equal(stepRate(0.25, -1), 0.25);
  assert.equal(stepRate(0.3, -1), 0.25);
  // A rate a float sum left just under a quarter still steps a whole quarter.
  assert.equal(stepRate(0.1 + 0.2 + 0.2 + 0.25 + 0.25, 1), 1.25);
  // Up through every step to the top and back.
  let r = 0.25;
  const up = [r];
  while (r < 4) up.push((r = stepRate(r, 1)));
  assert.equal(up.length, 16);
  while (r > 0.25) r = stepRate(r, -1);
  assert.equal(r, 0.25);
});

test('speed labels have no trailing zeros', () => {
  assert.equal(rateText(1), '1×');
  assert.equal(rateText(1.35), '1.35×');
  assert.equal(rateText(0.25), '0.25×');
  assert.equal(rateText(0.1 + 0.2), '0.3×');
});

test('frame rate: the shortest gap between frames shown, snapped to the usual rates', () => {
  const at = (fps, n, skip = []) => Array.from({ length: n }, (_, i) => i).filter((i) => !skip.includes(i)).map((i) => i / fps);
  near(frameRate(at(25, 13)), 25);
  near(frameRate(at(30000 / 1001, 13)), 30000 / 1001);
  near(frameRate(at(24, 13, [2, 3, 7])), 24);
  near(frameRate(at(60, 13, [1, 4, 7, 10])), 60);
  // Times rounded to the millisecond (some decoders) still give the rate.
  near(frameRate(at(25, 13).map((t) => Math.round(t * 1000) / 1000)), 25);
  near(frameRate(at(30, 13).map((t) => Math.round(t * 1000) / 1000)), 30);
  // An unusual rate is kept as it is.
  near(frameRate(at(15, 10)), 15, 1e-6);
  // Nothing to go by.
  assert.equal(frameRate([]), null);
  assert.equal(frameRate([1]), null);
  assert.equal(frameRate([1, 1, 1]), null);
  assert.equal(frameRate([0, 1, 2]), null);
});

test('a frame step lands in the middle of the next or previous frame', () => {
  near(frameStep(1, 1, 25, 30), 1.06);
  near(frameStep(1, -1, 25, 30), 0.98);
  // From the middle of a frame (where the last step left it).
  near(frameStep(1.06, 1, 25, 30), 1.1);
  near(frameStep(1.06, -1, 25, 30), 1.02);
  // A time a hair under a frame's start (float rounding) is still that frame.
  near(frameStep(1 - 1e-9, 1, 25, 30), 1.06);
  // No rate known: 1/30 s.
  near(frameStep(1, 1, null, 30), (30 + 1.5) / FALLBACK_FPS);
  near(frameStep(0, 1, 0, 30), 1.5 / 30);
  // Not before the start, and never the very end.
  assert.equal(frameStep(0, -1, 25, 30), 0);
  assert.equal(frameStep(0.01, -1, 25, 30), 0);
  near(frameStep(29.98, 1, 25, 30), 30 - 0.01);
  assert.ok(frameStep(29.999, 1, 25, 30) < 30);
  // No duration yet: forward is not held back.
  near(frameStep(1, 1, 25, NaN), 1.06);
  // Each step is one frame: 25 steps forward from 0 are one second.
  let t = 0;
  for (let i = 0; i < 25; i++) t = frameStep(t, 1, 25, 30);
  near(t, 1.02);
});

test('fine clocks show hundredths and tenths', () => {
  assert.equal(fineClock(0), '0:00.00');
  assert.equal(fineClock(1.06), '0:01.06');
  assert.equal(fineClock(62.355), '1:02.36');
  assert.equal(fineClock(3723.5), '1:02:03.50');
  assert.equal(fineClock(-3), '0:00.00');
  assert.equal(tenthsClock(62.38), '1:02.3');
  assert.equal(tenthsClock(59.99), '0:59.9');
  assert.equal(tenthsClock(0), '0:00.0');
});

const CH = [{ start: 0 }, { start: 60 }, { start: 120 }, { start: 300 }];

test('Ctrl+→ goes to the next chapter, none after the last', () => {
  assert.equal(chapterJump(CH, 0, 1), 1);
  assert.equal(chapterJump(CH, 59.9, 1), 1);
  assert.equal(chapterJump(CH, 60, 1), 2);
  // Just landed on a chapter (a hair under its start): the next one, not the same.
  assert.equal(chapterJump(CH, 60 - 1e-6, 1), 2);
  assert.equal(chapterJump(CH, 200, 1), 3);
  assert.equal(chapterJump(CH, 301, 1), null);
});

test('Ctrl+← goes to the chapter start when more than 3 s in, else to the one before', () => {
  assert.equal(chapterJump(CH, 70, -1), 1);
  assert.equal(chapterJump(CH, 63.5, -1), 1);
  assert.equal(chapterJump(CH, 62, -1), 0);
  assert.equal(chapterJump(CH, 60, -1), 0);
  assert.equal(chapterJump(CH, 121, -1), 1);
  assert.equal(chapterJump(CH, 2, -1), 0);
  assert.equal(chapterJump(CH, 0, -1), 0);
});

test('no chapters, no chapter keys', () => {
  assert.equal(chapterJump([], 10, 1), null);
  assert.equal(chapterJump([{ start: 0 }], 10, -1), null);
});

test('0-9 jump to that tenth of the video', () => {
  assert.equal(percentJump(0, 200), 0);
  assert.equal(percentJump(4, 200), 80);
  assert.equal(percentJump(9, 200), 180);
});

test('finer bands start higher up, and end a little lower on the way back down', () => {
  assert.equal(fineBand(0, 0), 0);
  assert.equal(fineBand(39, 0), 0);
  assert.equal(fineBand(40, 0), 1);
  assert.equal(fineBand(100, 0), 2);
  assert.equal(fineBand(180, 0), 3);
  assert.equal(fineBand(500, 0), 3);
  // Back down from a quarter: still a quarter just below where it began.
  assert.equal(fineBand(90, 2), 2);
  assert.equal(fineBand(84, 2), 2);
  assert.equal(fineBand(83, 2), 1);
  assert.equal(fineBand(30, 1), 1);
  assert.equal(fineBand(23, 1), 0);
  // A fall straight from a tenth to the bar.
  assert.equal(fineBand(0, 3), 0);
  // Below the press (pulled down) is the first band.
  assert.equal(fineBand(-50, 2), 0);
  assert.equal(fineText(0), '');
  assert.equal(fineText(2), '¼');
});

test('a drag pulled up moves less for the same sideways move, without a jump at each band', () => {
  const W = 1000;
  const abs = (x) => x / W;
  let s = { band: 0, x: 500, frac: 0.5, at: 0.5 };
  // Along the bar: the point under the pointer.
  s = scrubMove(s, 520, 10, W, abs(520));
  assert.equal(s.band, 0);
  near(s.at, 0.52);
  // Up into the half band: it stays where it pointed.
  s = scrubMove(s, 520, 50, W, abs(520));
  assert.equal(s.band, 1);
  near(s.at, 0.52);
  // 100 px to the right counts for 50.
  s = scrubMove(s, 620, 60, W, abs(620));
  near(s.at, 0.57);
  // Higher: a quarter, from there.
  s = scrubMove(s, 620, 120, W, abs(620));
  assert.equal(s.band, 2);
  near(s.at, 0.57);
  s = scrubMove(s, 520, 120, W, abs(520));
  near(s.at, 0.545);
  // A tenth.
  s = scrubMove(s, 520, 200, W, abs(520));
  s = scrubMove(s, 620, 210, W, abs(620));
  assert.equal(s.band, 3);
  near(s.at, 0.555);
  // A small drift down as it lets go keeps the tenth.
  s = scrubMove(s, 620, 170, W, abs(620));
  assert.equal(s.band, 3);
  near(s.at, 0.555);
  // Back to the bar: the point under the pointer again.
  s = scrubMove(s, 300, 0, W, abs(300));
  assert.equal(s.band, 0);
  near(s.at, 0.3);
});

test('a finger finds every band over the video: the bands fit the room above the bar', () => {
  // A phone's portrait player: about 147 px from the bar up to its top.
  const phone = fineSteps(147);
  assert.deepEqual(phone, [37, 81, 125]);
  assert.ok(phone[2] < 147);
  assert.equal(fineBand(40, 0, phone), 1);
  assert.equal(fineBand(90, 0, phone), 2);
  assert.equal(fineBand(130, 0, phone), 3);
  // A big player keeps the mouse's bands; a tiny one keeps them apart.
  assert.deepEqual(fineSteps(600), [40, 100, 180]);
  assert.deepEqual(fineSteps(60), [24, 48, 72]);
  // The same move counts for a quarter in the second band.
  let s = { band: 0, x: 500, frac: 0.5, at: 0.5 };
  s = scrubMove(s, 500, 90, 1000, 0.5, phone);
  assert.equal(s.band, 2);
  s = scrubMove(s, 600, 92, 1000, 0.6, phone);
  near(s.at, 0.525);
});

test('finer moves stop at the ends of the bar', () => {
  let s = { band: 1, x: 900, frac: 0.98, at: 0.98 };
  s = scrubMove(s, 1400, 60, 1000, 1);
  assert.equal(s.at, 1);
  s = { band: 1, x: 100, frac: 0.01, at: 0.01 };
  s = scrubMove(s, -400, 60, 1000, 0);
  assert.equal(s.at, 0);
});

test('the time left is the length less the time played, on the seek bar\'s scale, never below 0', () => {
  assert.equal(timeLeft(2700, 754), 1946);
  assert.equal(timeLeft(40, 40.2), 0);
  assert.equal(timeLeft(40, 0), 40);
});

test('ends at: now plus the time left at the chosen speed, to the minute', () => {
  const now = Date.UTC(2026, 11, 14, 21, 15, 10);
  // 32:26 left at 1×: 21:47:36 rounds to 21:48.
  assert.equal(endsAt(now, 2700, 754, 1), Date.UTC(2026, 11, 14, 21, 48));
  // At 2× the time left is halved: 16:13 → 21:31:23 rounds to 21:31.
  assert.equal(endsAt(now, 2700, 754, 2), Date.UTC(2026, 11, 14, 21, 31));
  // A speed that is no speed counts as 1×.
  assert.equal(endsAt(now, 2700, 754, 0), endsAt(now, 2700, 754, 1));
  assert.equal(endsAt(now, 2700, 754, NaN), endsAt(now, 2700, 754, 1));
  // At the end: now, to the minute.
  assert.equal(endsAt(now, 40, 40, 1), Date.UTC(2026, 11, 14, 21, 15));
  // A length the file does not give (Infinity) has no end.
  assert.ok(Number.isNaN(endsAt(now, Infinity, 12, 1)));
  assert.ok(Number.isNaN(endsAt(now, NaN, 12, 1)));
});

test('ends at changes at most once a minute while the video plays at its speed', () => {
  const start = Date.UTC(2026, 11, 14, 21, 0, 0);
  for (const rate of [1, 1.5, 2]) {
    const seen = new Set();
    // Two minutes of playing, a frame every 250 ms of the clock on the wall.
    for (let ms = 0; ms <= 120_000; ms += 250) seen.add(endsAt(start + ms, 3600, 600 + (ms / 1000) * rate, rate));
    assert.equal(seen.size, 1, `at ${rate}×`);
  }
  // Paused, the end moves with the wall clock, a minute at a time and never sooner.
  let last = null;
  let changedAt = -Infinity;
  for (let ms = 0; ms < 300_000; ms += 1000) {
    const at = endsAt(start + 20_000 + ms, 3600, 600, 1);
    if (last != null && at !== last) {
      assert.equal(at - last, 60_000);
      if (changedAt > -Infinity) assert.ok(ms - changedAt >= 60_000, `changed again after ${ms - changedAt} ms`);
      changedAt = ms;
    }
    last = at;
  }
  assert.ok(changedAt > 0);
});

test('the clock\'s tip names the speed only when it is not 1×', () => {
  assert.equal(endsText('21:47', 1), 'Ends at 21:47');
  assert.equal(endsText('9:47 PM', 1.5), 'Ends at 9:47 PM at 1.5×');
  assert.equal(endsText('21:47', 0.75), 'Ends at 21:47 at 0.75×');
});

test('the wheel: a notch up is one step louder, a notch down one step quieter', () => {
  const none = WHEEL_IDLE;
  assert.equal(wheelStep(none, -100, 0, 1000).step, 1);
  assert.equal(wheelStep(none, 100, 0, 1000).step, -1);
  // Lines (3 a notch) and pages count too.
  assert.equal(wheelStep(none, -3, 1, 1000).step, 1);
  assert.equal(wheelStep(none, 1, 2, 1000).step, -1);
  // A big turn in one event is still one step, and nothing is left over.
  const big = wheelStep(none, -600, 0, 1000);
  assert.equal(big.step, 1);
  assert.equal(big.run.px, 0);
  // No move: nothing.
  assert.equal(wheelStep(none, 0, 0, 1000).step, 0);
  assert.equal(wheelStep(none, NaN, 0, 1000).step, 0);
});

test('the wheel: the first move is a step, then quick small moves add up, three of 20 px give one at the third', () => {
  let run = WHEEL_IDLE;
  const steps = [];
  for (const [i, at] of [1000, 1016, 1032, 1048].entries()) {
    const r = wheelStep(run, 20, 0, at);
    steps.push(r.step);
    run = r.run;
    if (i > 0 && i < 3) assert.ok(Math.abs(run.px) < WHEEL_STEP_PX);
  }
  assert.deepEqual(steps, [-1, 0, 0, -1]);
  // A trackpad sending many small moves makes a step per 50 px, not one per event.
  run = WHEEL_IDLE;
  let n = 0;
  for (let i = 0; i < 50; i++) {
    const r = wheelStep(run, -5, 0, 2000 + i * 8);
    run = r.run;
    n += r.step;
  }
  assert.equal(n, 5);
});

test('the wheel: turning the other way, or after a rest, starts over with a step', () => {
  let r = wheelStep(WHEEL_IDLE, 40, 0, 1000);
  assert.equal(r.step, -1);
  r = wheelStep(r.run, 30, 0, 1020);
  assert.equal(r.step, 0);
  assert.equal(r.run.px, 30);
  // The other way: a step at once, and the 30 down are not carried on.
  r = wheelStep(r.run, -10, 0, 1040);
  assert.equal(r.step, 1);
  assert.equal(r.run.px, 0);
  r = wheelStep(r.run, -20, 0, 1060);
  assert.equal(r.step, 0);
  assert.equal(r.run.px, -20);
  // A rest: 20 a second later is a step of its own, and nothing is carried on.
  r = wheelStep(r.run, -20, 0, 2060);
  assert.equal(r.step, 1);
  assert.equal(r.run.px, 0);
});

test('the wheel: small notches turned one at a time are a step each', () => {
  // A Mac mouse turned slowly (4 px), Windows at one line a notch (33 px), a zoomed page (45 px).
  for (const notch of [4, 33, 45]) {
    let run = WHEEL_IDLE;
    let n = 0;
    for (let i = 0; i < 6; i++) {
      const r = wheelStep(run, -notch, 0, 1000 + i * 500);
      run = r.run;
      n += r.step;
    }
    assert.equal(n, 6, `${notch} px`);
  }
  // Lines and pages are a notch each, however quick and however small.
  let run = WHEEL_IDLE;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const r = wheelStep(run, 0.5, 1, 1000 + i * 16);
    run = r.run;
    n += r.step;
  }
  assert.equal(n, -4);
});

test('the chapter under the pointer on the seek bar spans to the next one, or to the end', () => {
  const ch = [{ start: 0 }, { start: 10 }, { start: 20 }, { start: 30 }];
  assert.deepEqual(chapterSpan(ch, 15, 40), { chapter: ch[1], end: 20 });
  assert.deepEqual(chapterSpan(ch, 10, 40), { chapter: ch[1], end: 20 });
  assert.deepEqual(chapterSpan(ch, 0, 40), { chapter: ch[0], end: 10 });
  assert.deepEqual(chapterSpan(ch, 39.9, 40), { chapter: ch[3], end: 40 });
  // A length the listing got wrong (shorter than the last chapter's start) gives no negative span.
  assert.deepEqual(chapterSpan(ch, 35, 25), { chapter: ch[3], end: 30 });
  // A start listed past the real end: the chapter before it ends with the video.
  const past = [{ start: 0 }, { start: 300 }, { start: 600 }, { start: 1200 }];
  assert.deepEqual(chapterSpan(past, 700, 900), { chapter: past[2], end: 900 });
  assert.deepEqual(chapterSpan(past, 100, 900), { chapter: past[0], end: 300 });
  assert.equal(chapterSpan([], 5, 40), null);
  assert.equal(chapterSpan([{ start: 10 }], 5, 40), null);
});
