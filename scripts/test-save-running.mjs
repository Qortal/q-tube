// The saves that go on after Q-Tube was closed (src/qt/lib/saveRunning.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-save-running.mjs
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const kept = new Map();
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => void kept.set(k, String(v)),
  removeItem: (k) => void kept.delete(k),
};
const page = new EventTarget();
globalThis.addEventListener = page.addEventListener.bind(page);
globalThis.removeEventListener = page.removeEventListener.bind(page);
// The browser's locks: held until the promise given to them ends, or their page is gone.
const held = new Map();
const locks = {
  request: async (name, run) => {
    held.set(name, true);
    await run();
    held.delete(name);
  },
  query: async () => ({ held: [...held.keys()].map((name) => ({ name })), pending: [] }),
};
const browser = (has) => Object.defineProperty(globalThis, 'navigator', { value: has ? { locks } : {}, configurable: true });
browser(false);
const { anyRunningLeft, dropRunning, forgetLeft, forgetPage, heldSaves, keepRunning, takeLeft } = await import('../src/qt/lib/saveRunning.ts');

const SEC = 1000;
const target = (id) => ({ what: 'video', service: 'VIDEO', name: 'Ann', identifier: id, title: id });
const save = (id, stage = 'fetch') => ({ id, target: target(id), at: Date.now(), stage });
const KEY = 'qt.saves.running.v1';

mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_800_000_000_000 });
beforeEach(() => {
  forgetPage();
  kept.clear();
  held.clear();
  browser(false);
});

test('closed in the middle of two: the next page goes on with both at once, oldest first', () => {
  keepRunning(save('a'));
  mock.timers.tick(SEC);
  keepRunning(save('b', 'wait'));
  page.dispatchEvent(new Event('pagehide'));
  forgetPage();
  assert.equal(anyRunningLeft(), true);
  const { left, again } = takeLeft();
  assert.deepEqual(left.map((x) => [x.id, x.stage]), [['a', 'fetch'], ['b', 'wait']]);
  assert.equal(left[0].target.title, 'a');
  assert.equal(again, null);
  assert.deepEqual(takeLeft().left, []);
});

test('another page still runs it: left alone, and looked at again later', () => {
  keepRunning(save('a'));
  const other = kept.get(KEY);
  forgetPage(); // this page is another one now; the first goes on marking it
  kept.set(KEY, other);
  const r = takeLeft();
  assert.deepEqual(r.left, []);
  assert.ok(r.again > 100 * SEC && r.again <= 150 * SEC);
});

test('a page that was killed: taken up once it has not marked it for a while', () => {
  keepRunning(save('a'));
  forgetPage(); // no pagehide
  mock.timers.tick(149 * SEC);
  assert.deepEqual(takeLeft().left, []);
  mock.timers.tick(2 * SEC);
  assert.deepEqual(takeLeft().left.map((x) => x.id), ['a']);
});

test('while it runs, its page marks it: never taken for left', () => {
  keepRunning(save('a'));
  mock.timers.tick(600 * SEC);
  const beat = JSON.parse(kept.get(KEY)).a.beat;
  assert.ok(Date.now() - beat <= 10 * SEC);
});

test('put aside by the browser and shown again: its own page keeps it', () => {
  keepRunning(save('a'));
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(kept.get(KEY)).a.beat, 0);
  page.dispatchEvent(new Event('pageshow'));
  assert.equal(JSON.parse(kept.get(KEY)).a.beat, Date.now());
});

test('ended: nothing left to go on with', () => {
  keepRunning(save('a'));
  dropRunning('a');
  assert.equal(kept.has(KEY), false);
  assert.equal(anyRunningLeft(), false);
});

test('days old, or not readable: dropped', () => {
  keepRunning(save('a'));
  page.dispatchEvent(new Event('pagehide'));
  forgetPage();
  mock.timers.tick(4 * 24 * 3600 * SEC);
  assert.deepEqual(takeLeft(), { left: [], again: null });
  assert.equal(kept.has(KEY), false);
  kept.set(KEY, '{"x":null,"y":{"at":1}}');
  assert.deepEqual(takeLeft().left, []);
  kept.set(KEY, 'not json');
  assert.deepEqual(takeLeft().left, []);
});

test('with locks, a page that was killed: the next one goes on within seconds', async () => {
  browser(true);
  keepRunning(save('a'));
  assert.deepEqual([...(await heldSaves())], ['a']);
  forgetPage();
  held.clear(); // the browser let go of them with the page
  assert.deepEqual([...(await heldSaves())], []);
  const early = takeLeft(await heldSaves());
  assert.deepEqual(early.left, []); // it may only be about to hold it
  assert.ok(early.again <= 3 * SEC);
  mock.timers.tick(4 * SEC);
  assert.deepEqual(takeLeft(await heldSaves()).left.map((x) => x.id), ['a']);
  await Promise.resolve();
  assert.deepEqual([...(await heldSaves())], ['a']); // this page holds it now
});

test('with locks, a page that lives but was not let run for long keeps its own', async () => {
  browser(true);
  keepRunning(save('a'));
  const [stored, holding] = [kept.get(KEY), new Map(held)];
  forgetPage();
  await Promise.resolve();
  kept.set(KEY, stored);
  for (const [k, v] of holding) held.set(k, v);
  mock.timers.tick(3600 * SEC);
  const r = takeLeft(await heldSaves());
  assert.deepEqual(r.left, []);
  assert.equal(r.again, 150 * SEC);
});

test('with locks, ended: nothing is held any more', async () => {
  browser(true);
  keepRunning(save('a'));
  dropRunning('a');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual([...(await heldSaves())], []);
  browser(false);
  assert.equal(await heldSaves(), null);
});

test('saved anew by hand: what was cut short of it is not taken up as well', () => {
  keepRunning(save('a'));
  keepRunning(save('b'));
  forgetPage();
  keepRunning({ ...save('a2'), target: target('a') });
  forgetLeft((t) => t.identifier === 'a');
  assert.deepEqual(Object.keys(JSON.parse(kept.get(KEY))), ['b', 'a2']);
  mock.timers.tick(200 * SEC);
  assert.deepEqual(takeLeft().left.map((x) => x.id), ['b']);
});

test('several left alone: looked at again when the first of them can be told', () => {
  keepRunning(save('a'));
  mock.timers.tick(60 * SEC);
  const first = JSON.parse(kept.get(KEY)).a;
  forgetPage();
  kept.set(KEY, JSON.stringify({ a: { ...first, beat: Date.now() - 100 * SEC }, b: { ...first, id: 'b', beat: Date.now() } }));
  assert.equal(takeLeft().again, 50 * SEC);
});
