// Checks src/qt/lib/commentCount.ts: a video row's comment count is the number its Watch page
// shows, and its card lists the newest comments that show there.
// Run: node --experimental-strip-types scripts/test-comment-count.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shownComments, threadComments } from '../src/qt/lib/commentCount.ts';
import { buildThread, countOf, withSuperLikes, withoutHiddenNames } from '../src/qt/lib/commentTree.ts';
import { olderCommentKey, qdnSubject, threadKey } from '../src/qt/lib/tqc1.ts';

const subject = qdnSubject('DOCUMENT', 'Simon James', 'qtube_vid_example_abc123_metadata');
const S = threadKey(subject);
const id = (n) => n.toString(36).padStart(12, '0');
const row = (name, C, created, { P = '0', text = `comment ${C}`, deleted = false } = {}) => ({
  name,
  identifier: `tqc1-${S}-${P === '0' ? '0' : id(P)}-${id(C)}`,
  size: deleted ? 32 : 120,
  created,
  metadata: { description: deleted ? '~tqc1~~x~' : `~tqc1~~a:Q-Tube~\n${text}` },
});
const PREFIX = 'qc_v1_qtube_AbCdEfGhIjKlMnOpQrSt_';
const older = (name, kind, tail, created, size = 80) => ({ name, identifier: `${PREFIX}${kind}${tail}`, size, created });
const base = { S, subject, publisher: 'Simon James', gone: new Set() };
const none = () => false;

test('counts what the Watch page counts', () => {
  const rows = [
    row('Ann', 1, 1000),
    row('Bob', 2, 2000, { P: 1 }), // answers Ann
    row('Cat', 3, 3000, { deleted: true }), // deleted, no answers: gone
    row('Dan', 4, 4000, { deleted: true }), // deleted, with an answer: its answer counts
    row('Eve', 5, 5000, { P: 4 }),
    row('Fay', 6, 6000, { P: 99 }), // answers something that is not in the thread
  ];
  const olderRows = [
    older('Gus', 'base_', 'x1y2z3_aaaaaa', 1500),
    older('Hal', 'reply_', 'aaaaaa_bbbbbb', 2500), // answers Gus (by the last six characters)
    older('Ivy', 'base_', 'x1y2z3_cccccc', 3500, 20), // tiny, and its body said "D"
    older('Jon', 'reply_', 'zzzzzz_dddddd', 4500), // answers something not in the thread: loose
  ];
  const t = { ...base, rows, older: [{ prefix: PREFIX, rows: olderRows }], gone: new Set([`ivy/${PREFIX}base_x1y2z3_cccccc`]) };
  // While the video's Super Likes are not known, Fay is left out, as on the Watch page while they load.
  const waiting = threadComments(t);
  assert.equal(waiting.open, true);
  const shown = shownComments(waiting.items, none);
  // Ann, Bob, Eve, Gus, Hal.
  assert.equal(shown.count, 5);
  assert.deepEqual(
    shown.newest.map((c) => c.name),
    ['Eve', 'Hal', 'Bob', 'Gus', 'Ann'],
  );
  // She answers none of them: she shows among the comments, and counts, as on the Watch page.
  const tree = buildThread({ ...t, owner: null });
  const known = shownComments(threadComments(t, []).items, none);
  assert.equal(known.count, 6);
  assert.equal(known.count, withSuperLikes(tree, []).count);
  assert.deepEqual(
    known.newest.map((c) => c.name),
    ['Fay', 'Eve', 'Hal', 'Bob', 'Gus', 'Ann'],
  );
});

test('an answer to a Super Like is left out, as it shows under the Super Like', () => {
  const superLike = { name: 'Zed', identifier: 'qtube_superlike_abc', created: 500 };
  const key = olderCommentKey('BLOG_COMMENT', superLike.name, superLike.identifier);
  const answer = { ...row('Ann', 7, 900), identifier: `tqc1-${S}-${key}-${id(7)}` };
  const rows = [row('Bob', 1, 1000), answer];
  // And one whose comment is nowhere: it answers no Super Like, so it shows as a comment.
  const lost = { ...row('Cat', 8, 950), identifier: `tqc1-${S}-${id(99)}-${id(8)}` };
  const all = [...rows, lost];
  const tree = buildThread({ ...base, rows: all, older: [], owner: null });
  const watch = withSuperLikes(tree, [superLike]);
  const t = { ...base, rows: all, older: [] };
  const shown = shownComments(threadComments(t, [superLike]).items, none);
  assert.equal(watch.count, 2);
  assert.equal(shown.count, watch.count);
  assert.deepEqual(
    shown.newest.map((c) => c.name),
    ['Bob', 'Cat'],
  );
  // While the Super Likes are not known, neither answer shows yet.
  assert.equal(shownComments(threadComments(t).items, none).count, 1);
  // A thread without such answers needs no Super Likes.
  assert.equal(threadComments({ ...base, rows: [row('Bob', 1, 1000)], older: [] }).open, false);
});

test('channels you hid: left out, and a hidden comment with answers keeps only its answers', () => {
  const rows = [row('Ann', 1, 1000), row('Bob', 2, 2000, { P: 1 }), row('Cat', 3, 3000)];
  const { items } = threadComments({ ...base, rows, older: [] });
  const hidden = (n) => n === 'Ann' || n === 'Cat';
  const shown = shownComments(items, hidden);
  assert.equal(shown.count, 1);
  assert.deepEqual(
    shown.newest.map((c) => c.name),
    ['Bob'],
  );
  // The same number as the Watch page: the count less what the hidden channels wrote.
  const { items: kept, removed } = withoutHiddenNames(items, hidden);
  assert.equal(countOf(kept), countOf(items) - removed);
});

test('comments the publisher hid still count, but are not shown in the card', () => {
  const rows = [row('Ann', 1, 1000), row('Bob', 2, 2000), { name: 'Simon James', identifier: `tqc1-${S}-owner`, size: 60, created: 3000, metadata: { description: `~tqc1~~h:${id(2)}~` } }];
  const shown = shownComments(threadComments({ ...base, rows, older: [] }).items, none);
  assert.equal(shown.count, 2);
  assert.deepEqual(
    shown.newest.map((c) => c.name),
    ['Ann'],
  );
  // Someone else's record hides nothing.
  rows[2] = { ...rows[2], name: 'Bob' };
  assert.equal(shownComments(threadComments({ ...base, rows, older: [] }).items, none).newest.length, 2);
});

test('a thread with nothing in it', () => {
  const shown = shownComments(threadComments({ ...base, rows: [], older: [] }).items, none);
  assert.equal(shown.count, 0);
  assert.deepEqual(shown.newest, []);
});
