// The volume Unmute brings back after the sound was turned down to 0 (src/qt/lib/volume.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-volume.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heardNext, heardStart } from '../src/qt/lib/volume.ts';

/** The volume goes through these, `gap` ms apart. */
const run = (steps, gap, h = heardStart(null), t = 0) => {
  for (let i = 1; i < steps.length; i++) h = heardNext(h, steps[i - 1], (t += gap));
  return h.heard;
};

test('the slider pulled down: the volume it was pulled from', () => {
  assert.equal(run([0.8, 0.6, 0.4, 0.2, 0.1, 0.02, 0], 30), 0.8);
});

test('turned down slowly: the last one there was something to hear at', () => {
  assert.equal(run([0.8, 0.3, 0.05, 0], 5000), 0.3);
});

test('nothing known: half', () => {
  assert.equal(heardStart(undefined).heard, 0.5);
  assert.equal(heardStart(0).heard, 0.5);
  assert.equal(heardStart(0.04).heard, 0.5);
  assert.equal(heardStart(7).heard, 0.5);
  assert.equal(run([0.04, 0], 30), 0.5);
});

test('the one saved with the player’s choices is kept', () => {
  assert.equal(heardStart(0.7).heard, 0.7);
  assert.equal(heardNext(heardStart(0.7), 0, 10).heard, 0.7);
});
