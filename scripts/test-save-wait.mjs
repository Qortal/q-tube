// Waiting for the node to have a file (src/qt/lib/saveWait.ts): the connection may go meanwhile.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-save-wait.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitForFile } from '../src/qt/lib/saveWait.ts';

const MIN = 60_000;

/** `answers`: what each question gets (null: no answer); the last one repeats. Time runs by the waits. */
function setup(answers, over = {}) {
  let i = 0;
  let clock = 1_000_000;
  const said = [];
  let kicks = 0;
  const run = waitForFile({
    ask: async () => {
      const a = answers[Math.min(i, answers.length - 1)];
      i += 1;
      if (!a) throw new TypeError('Failed to fetch');
      return typeof a === 'function' ? a(i) : a;
    },
    fetchIt: () => void (kicks += 1),
    report: (s) => said.push(s),
    wait: async (ms) => {
      clock += over.step ?? ms;
      if (i > 5000) throw new Error('never ends');
    },
    now: () => clock,
    ...over,
  });
  return { run, said, asked: () => i, kicks: () => kicks, clock: () => clock - 1_000_000 };
}
const at = (n, of = 10, status = 'DOWNLOADING') => ({ status, localChunkCount: n, totalChunkCount: of });

test('the pieces as they come, then ready', async () => {
  const s = setup([at(3), at(7), at(10, 10, 'DOWNLOADED'), { status: 'READY' }]);
  await s.run;
  assert.deepEqual(s.said[0], { note: 'Fetching from the network', detail: '3 of 10 pieces', frac: 0.3, held: false });
  assert.equal(s.said[1].frac, 0.7);
  assert.equal(s.said[2].note, 'Preparing the video…');
  assert.equal(s.kicks(), 3);
});

test('half an hour without a connection: it goes on where it was, never given up', async () => {
  const gap = Array(1200).fill(null); // 1200 questions, 1.5 s apart: 30 minutes
  const s = setup([at(4), ...gap, at(4), at(9), { status: 'READY' }], { offline: () => true });
  await s.run;
  assert.ok(s.clock() > 30 * MIN - 2000);
  assert.deepEqual(s.said[1], { note: 'No connection · goes on by itself', detail: '4 of 10 pieces', frac: 0.4, held: true });
  assert.equal(s.said.at(-1).frac, 0.9);
  assert.equal(s.said.at(-1).held, false);
});

test('one question without an answer is a busy node, two are a node out of reach', async () => {
  const s = setup([at(4), null, at(5), null, null, at(6), { status: 'READY' }]);
  await s.run;
  assert.deepEqual(s.said.map((x) => x.held), [false, false, false, false, true, false]);
  assert.equal(s.said[1].frac, 0.4);
  assert.equal(s.said[4].note, 'Your node does not answer · goes on by itself');
});

test('a node that answers and gets no further for 5 minutes is given up', async () => {
  const s = setup([at(4)]);
  await assert.rejects(s.run, (e) => e.final === true && /no further/.test(e.message));
  assert.ok(s.clock() >= 5 * MIN && s.clock() < 5.2 * MIN, String(s.clock()));
});

test('one piece every four minutes is still going', async () => {
  const s = setup([(i) => (i > 1200 ? { status: 'READY' } : at(Math.floor(i / 160)))]);
  await s.run;
});

test('another node with fewer pieces (a phone that changed its network) counts as going on', async () => {
  const s = setup([(i) => (i < 150 ? at(8) : i < 320 ? at(2) : i < 480 ? at(3) : { status: 'READY' })]);
  await s.run;
});

test('a page out of sight asks rarely: that alone does not end the wait early', async () => {
  const s = setup([(i) => (i < 12 ? at(4) : { status: 'READY' })], { step: MIN });
  await s.run; // eleven minutes on the clock, twelve questions
});

test('not on the network: only when said twice', async () => {
  const once = setup([{ status: 'NOT_PUBLISHED' }, at(1), { status: 'READY' }]);
  await once.run;
  const twice = setup([{ status: 'NOT_PUBLISHED' }]);
  await assert.rejects(twice.run, /not on the network/);
  assert.equal(twice.asked(), 2);
});

test('built on the side: no more questions', async () => {
  let built = false;
  const s = setup([at(9)], { isBuilt: () => built, fetchIt: () => void (built = true) });
  await s.run;
  assert.equal(s.asked(), 2);
});
