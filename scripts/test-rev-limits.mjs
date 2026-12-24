// How long and how big a video Rev may be (src/qt/lib/revLimits.ts): 3 minutes (half a second more
// is let through, as Torq does) and 100 MB, in Torq's words; and when Quick Rev's recording stops.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-rev-limits.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clock,
  playLength,
  REC_AUDIO_BPS,
  REC_SLICE_MS,
  REC_VIDEO_BPS,
  recordingFull,
  recordingReserve,
  recordingStop,
  REV_HARD_MAX_MS,
  REV_MAX_BYTES,
  REV_MAX_MS,
  revFitMs,
  revLengthAllowed,
  revVideoProblem,
  sizeText,
} from '../src/qt/lib/revLimits.ts';

const MB = 1024 * 1024;

test('a Rev is up to 3 minutes and 100 MB, with half a second of slack on the length', () => {
  assert.equal(REV_MAX_MS, 180_000);
  assert.equal(REV_HARD_MAX_MS, 180_500);
  assert.equal(REV_MAX_BYTES, 104_857_600);
});

test('clock shows minutes and seconds past the first minute', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(7_000), '0:07');
  assert.equal(clock(59_600), '1:00');
  assert.equal(clock(65_000), '1:05');
  assert.equal(clock(150_000), '2:30');
  assert.equal(clock(160_000), '2:40');
  assert.equal(clock(179_600), '3:00');
  assert.equal(clock(180_000), '3:00');
  assert.equal(clock(185_000), '3:05');
  assert.equal(clock(-5), '0:00');
});

test('reading Revs: up to 3:00.5 is shown, longer ones are left out (0: the listing did not say)', () => {
  for (const ms of [
    0, 4_533, 60_000, 60_501, 150_000, 160_000, 180_000, 180_500,
  ])
    assert.equal(revLengthAllowed(ms), true, `${ms} ms`);
  for (const ms of [
    180_501,
    185_000,
    210_000,
    3_600_000,
    -1,
    Number.NaN,
    Infinity,
  ])
    assert.equal(revLengthAllowed(ms), false, `${ms} ms`);
});

test('posting: 2:30 and 3:00 pass, the half second of slack too', () => {
  for (const durationMs of [1_000, 59_000, 60_500, 150_000, 180_000, 180_500])
    assert.equal(
      revVideoProblem({ durationMs, size: 40 * MB }),
      null,
      `${durationMs} ms`
    );
});

test('posting: longer than 3:00.5 is refused in Torq’s words', () => {
  assert.equal(
    revVideoProblem({ durationMs: 185_000, size: 10 * MB }),
    'This video is 3:05 long. A Rev can be up to 3:00.'
  );
  assert.equal(
    revVideoProblem({ durationMs: 180_501, size: 10 * MB }),
    'This video is 3:01 long. A Rev can be up to 3:00.'
  );
  assert.equal(
    revVideoProblem({ durationMs: 600_000, size: 300 * MB }),
    'This video is 10:00 long. A Rev can be up to 3:00.',
    'the length is told first, as Torq does'
  );
});

test('posting: a file over 100 MB is refused, exactly 100 MB passes', () => {
  assert.equal(
    revVideoProblem({ durationMs: 150_000, size: REV_MAX_BYTES }),
    null
  );
  assert.equal(
    revVideoProblem({ durationMs: 150_000, size: REV_MAX_BYTES + 64 * 1024 }),
    'This video is 2:30 long and 100.1 MB. A Rev can be at most 100 MB, which at this quality is about 2:29. Record a shorter clip or a lower resolution.'
  );
});

test('posting: a clip too big says how big it is and how much of it fits (a phone camera app at Full HD)', () => {
  // 2:00 at about 17 Mbit/s, as a phone's camera app records Full HD.
  const size = Math.round((17_000_000 / 8) * 120);
  assert.equal(
    revVideoProblem({ durationMs: 120_000, size }),
    'This video is 2:00 long and 243.2 MB. A Rev can be at most 100 MB, which at this quality is about 0:49. Record a shorter clip or a lower resolution.'
  );
  // 3:00 of it, and a file of more than a gigabyte.
  assert.match(
    revVideoProblem({ durationMs: 180_000, size: (17_000_000 / 8) * 180 }),
    /^This video is 3:00 long and 364\.8 MB\. .* about 0:49\. /
  );
  assert.match(
    revVideoProblem({ durationMs: 170_000, size: 1.25 * 1024 * MB }),
    /^This video is 2:50 long and 1\.3 GB\. A Rev can be at most 100 MB, which at this quality is about 0:13\./
  );
  // Less than a second would fit: no time is offered.
  assert.equal(
    revVideoProblem({ durationMs: 2_000, size: 500 * MB }),
    'This video is 0:02 long and 500.0 MB. A Rev can be at most 100 MB. Record a shorter clip or a lower resolution.'
  );
});

test('how much fits in 100 MB is never more than the clip, in whole seconds', () => {
  assert.equal(revFitMs({ durationMs: 120_000, size: 2 * REV_MAX_BYTES }), 60_000);
  assert.equal(revFitMs({ durationMs: 150_000, size: REV_MAX_BYTES + 64 * 1024 }), 149_000);
  assert.equal(revFitMs({ durationMs: 90_000, size: REV_MAX_BYTES / 2 }), 90_000);
  assert.equal(revFitMs({ durationMs: 0, size: MB }), 0);
  assert.equal(revFitMs({ durationMs: 1_000, size: 0 }), 0);
  assert.equal(sizeText(REV_MAX_BYTES + 1), '100.1 MB');
  assert.equal(sizeText(3 * 1024 * MB), '3.0 GB');
});

test('posting: a length that cannot be read is refused', () => {
  for (const durationMs of [0, -1, Number.NaN, Infinity])
    assert.equal(
      revVideoProblem({ durationMs, size: MB }),
      "This video's length couldn't be read. Try another video."
    );
});

test('recording: 3 minutes at the chosen rates stay far under 100 MB', () => {
  const bytes = ((REC_VIDEO_BPS + REC_AUDIO_BPS) / 8) * (REV_MAX_MS / 1000);
  assert.ok(bytes < 0.65 * REV_MAX_BYTES, `${Math.round(bytes / MB)} MB`);
  // Even an encoder giving half as much again as asked stays under the limit.
  assert.ok(bytes * 1.5 < REV_MAX_BYTES);
  assert.equal(REC_SLICE_MS, 250);
});

test('recording: stops at 3:00 (half a second early, so the clip is never too long)', () => {
  const r = (elapsedMs) =>
    recordingStop({ elapsedMs, bytes: 10 * MB, biggestPiece: 100_000 });
  assert.equal(r(0), null);
  assert.equal(r(60_000), null, 'no longer stops at one minute');
  assert.equal(r(179_000), null);
  assert.equal(r(179_500), 'time');
  assert.equal(r(181_000), 'time');
});

test('recording: stops before the file can pass 100 MB, keeping room for the last pieces', () => {
  const piece = 120_000;
  const reserve = recordingReserve(piece);
  assert.equal(reserve, 2 * MB + 8 * piece);
  const at = (bytes) =>
    recordingStop({ elapsedMs: 90_000, bytes, biggestPiece: piece });
  assert.equal(at(50 * MB), null);
  assert.equal(at(REV_MAX_BYTES - reserve - 1), null);
  assert.equal(at(REV_MAX_BYTES - reserve), 'size');
  assert.equal(at(REV_MAX_BYTES), 'size');
  // A big piece (a fast encoder) keeps more room free.
  assert.equal(
    recordingStop({ elapsedMs: 30_000, bytes: 90 * MB, biggestPiece: MB }),
    'size'
  );
  // The size wins when both limits are reached together.
  assert.equal(
    recordingStop({
      elapsedMs: 180_000,
      bytes: REV_MAX_BYTES,
      biggestPiece: piece,
    }),
    'size'
  );
});

test('recording: a fast encoder is stopped with the file under 100 MB', () => {
  // 12 Mbit/s instead of 2.6: a piece every 250 ms, stopped as the rule says, then one more piece
  // and the end of the file (a few kB) come out after the stop.
  const piece = (12_000_000 / 8) * (REC_SLICE_MS / 1000);
  let bytes = 0;
  let ms = 0;
  let why = null;
  while (!why) {
    bytes += piece;
    ms += REC_SLICE_MS;
    why = recordingStop({ elapsedMs: ms, bytes, biggestPiece: piece });
  }
  assert.equal(why, 'size');
  assert.ok(ms < REV_MAX_MS, `stopped at ${clock(ms)}`);
  assert.ok(
    bytes + piece + 64 * 1024 < REV_MAX_BYTES,
    `${(bytes / MB).toFixed(1)} MB`
  );
});

test('the recording bar fills by length or by size, whichever is nearer its limit', () => {
  assert.deepEqual(recordingFull({ elapsedMs: 0, bytes: 0 }), {
    part: 0,
    bySize: false,
  });
  assert.deepEqual(recordingFull({ elapsedMs: 90_000, bytes: 30 * MB }), {
    part: 0.5,
    bySize: false,
  });
  const fast = recordingFull({ elapsedMs: 45_000, bytes: 75 * MB });
  assert.equal(fast.bySize, true);
  assert.equal(fast.part, 0.75);
  assert.equal(recordingFull({ elapsedMs: 200_000, bytes: 0 }).part, 1);
});

test('playing: a Rev’s length is its video’s, else the one the Rev says (a recorded WebM says Infinity)', () => {
  assert.equal(playLength(160.04, 160_000), 160.04);
  assert.equal(playLength(Infinity, 160_000), 160);
  assert.equal(playLength(Number.NaN, 180_000), 180);
  assert.equal(playLength(0, 7_940), 7.94);
  assert.equal(playLength(Infinity, 0), 0, 'nothing known: no line to move');
  assert.equal(playLength(Infinity, Number.NaN), 0);
});
