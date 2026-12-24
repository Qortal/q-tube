// A list worked out again that keeps the objects of the last one where nothing changed
// (src/qt/lib/stableList.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-stable-list.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepStable } from '../src/qt/lib/stableList.ts';

const key = (v) => `${v.name}/${v.metadataId}`;
const card = (id, title = id, created = 1) => ({ name: 'a', metadataId: id, title, created });

test('the first list is kept as it is', () => {
  const next = [card('x')];
  assert.equal(keepStable(undefined, next, key), next);
  assert.equal(keepStable([], next, key), next);
});

test('the same cards in the same order give the last list itself', () => {
  const prev = [card('x'), card('y')];
  assert.equal(keepStable(prev, [card('x'), card('y')], key), prev);
});

test('cards that moved keep their objects, in the new order', () => {
  const prev = [card('x'), card('y')];
  const out = keepStable(prev, [card('y'), card('x')], key);
  assert.notEqual(out, prev);
  assert.equal(out[0], prev[1]);
  assert.equal(out[1], prev[0]);
});

test('a card whose fields changed is the new one; the others keep theirs', () => {
  const prev = [card('x'), card('y')];
  const changed = card('y', 'New title');
  const out = keepStable(prev, [card('x'), changed], key);
  assert.equal(out[0], prev[0]);
  assert.equal(out[1], changed);
});

test('a new card, a card gone, a field added: new objects where they differ', () => {
  const prev = [card('x'), card('y')];
  const z = card('z');
  const out = keepStable(prev, [card('x'), z], key);
  assert.equal(out[0], prev[0]);
  assert.equal(out[1], z);
  const more = { ...card('x'), extra: true };
  assert.equal(keepStable(prev, [more, card('y')], key)[0], more);
  assert.equal(keepStable(prev, [card('x')], key)[0], prev[0]);
  assert.notEqual(keepStable(prev, [card('x')], key), prev);
});
