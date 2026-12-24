// A playlist's play order and the places of its entries when videos of hidden channels are left
// out (src/qt/lib/playlistOrder.ts): links keep the places of the playlist as listed.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-playlist-order.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptPlaces, listedPlace, playOrder, shownOrder, shownPlace } from '../src/qt/lib/playlistOrder.ts';

// Channel A's playlist: [H1 (by H), A1, A2, H2 (by H), A3]; H is hidden on this device.
const list = ['H', 'A', 'A', 'H', 'A'];
const keep = (n) => n !== 'H';

test('the places of the entries kept, or null when none is left out', () => {
  assert.deepEqual(keptPlaces(list, keep), [1, 2, 4]);
  assert.equal(keptPlaces(['A', 'B'], keep), null);
  assert.deepEqual(keptPlaces(['H'], keep), []);
});

test('a link names the entry by its listed place, the same on every device', () => {
  const at = keptPlaces(list, keep);
  // A2 is shown entry 1 here, but listed place 2: the link says i=2.
  assert.equal(listedPlace(at, 1), 2);
  assert.equal(listedPlace(at, 2), 4);
  assert.equal(listedPlace(null, 1), 1);
  // ?i=2 plays A2 here; ?i=1 (A1) is shown entry 0.
  assert.equal(shownPlace(at, 2, 3), 1);
  assert.equal(shownPlace(at, 1, 3), 0);
  // A left-out entry plays the next one shown; past the end, the last.
  assert.equal(shownPlace(at, 0, 3), 0);
  assert.equal(shownPlace(at, 3, 3), 2);
  assert.equal(shownPlace(at, 9, 3), 2);
  // Nothing left out: the same place, kept inside the list.
  assert.equal(shownPlace(null, 2, 5), 2);
  assert.equal(shownPlace(null, 9, 5), 4);
  assert.equal(shownPlace(null, -1, 5), 0);
});

test('showing the channel again keeps the video a link plays', () => {
  const hidden = keptPlaces(list, keep);
  const all = keptPlaces(list, () => true);
  // At A2 while H is hidden: its link is i=2, and i=2 is A2 once H shows again.
  const link = listedPlace(hidden, shownPlace(hidden, 2, 3));
  assert.equal(link, 2);
  assert.equal(shownPlace(all, link, 5), 2);
});

test('a shuffle plays the same order with or without hidden entries, those skipped', () => {
  const seed = 'abc123.2';
  const full = playOrder(5, seed);
  assert.equal(full[0], 2, 'the seed starts with the entry that played');
  assert.deepEqual([...full].sort(), [0, 1, 2, 3, 4]);
  const at = keptPlaces(list, keep);
  const shown = shownOrder(at, 5, seed);
  // The same order as the full one, in shown places, without H1 and H2.
  assert.deepEqual(
    shown.map((k) => at[k]),
    full.filter((i) => keep(list[i]))
  );
  assert.equal(shown[0], 1, 'A2 (listed 2) still first');
  assert.deepEqual(shownOrder(null, 5, seed), full);
  assert.deepEqual(shownOrder(at, 5, null), [0, 1, 2]);
  // The same seed, the same order, every time.
  assert.deepEqual(playOrder(5, seed), full);
});
