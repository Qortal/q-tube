// Channels hidden with "Hide this channel": which names count as hidden (src/qt/lib/hiddenNames.ts)
// and what is left of a comment thread without them (withoutHiddenNames in src/qt/lib/commentTree.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-hidden.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addHidden,
  dropHidden,
  hiddenKeys,
  hiddenWithout,
  isHiddenName,
  removeHidden,
} from '../src/qt/lib/hiddenNames.ts';
import { buildThread, withoutHiddenNames } from '../src/qt/lib/commentTree.ts';
import * as t from '../src/qt/lib/tqc1.ts';

test('a hidden name is hidden whatever its capitals; a missing name never is', () => {
  const keys = hiddenKeys(['Juan Qortal', 'moneycontrol']);
  assert.equal(isHiddenName(keys, 'juan qortal'), true);
  assert.equal(isHiddenName(keys, 'MONEYCONTROL'), true);
  assert.equal(isHiddenName(keys, 'Juan'), false);
  assert.equal(isHiddenName(keys, ''), false);
  assert.equal(isHiddenName(keys, null), false);
  assert.equal(isHiddenName(keys, undefined), false);
  assert.equal(isHiddenName(hiddenKeys([]), 'anyone'), false);
});

test('your own names are never hidden, also when the list holds them', () => {
  const list = ['Alice', 'mahakasa', 'Bob'];
  assert.deepEqual(hiddenWithout(list, ['Mahakasa', 'Other']), [
    'Alice',
    'Bob',
  ]);
  const keys = hiddenKeys(list, ['MAHAKASA']);
  assert.equal(isHiddenName(keys, 'Mahakasa'), false);
  assert.equal(isHiddenName(keys, 'alice'), true);
  // Nothing of yours in it, or signed out: the same list, so memoized lists stay the same.
  assert.equal(hiddenWithout(list, ['Other']), list);
  assert.equal(hiddenWithout(list, []), list);
});

test('dropHidden leaves out what hidden channels made, and keeps the same list when nothing goes', () => {
  const videos = [
    { name: 'A', id: 1 },
    { name: 'b', id: 2 },
    { name: 'C', id: 3 },
  ];
  assert.deepEqual(
    dropHidden(videos, hiddenKeys(['B']), (v) => v.name).map((v) => v.id),
    [1, 3]
  );
  assert.equal(
    dropHidden(videos, hiddenKeys(['Z']), (v) => v.name),
    videos
  );
  assert.equal(
    dropHidden(videos, hiddenKeys([]), (v) => v.name),
    videos
  );
  assert.deepEqual(
    dropHidden(['A', 'B', 'a'], hiddenKeys(['a']), (n) => n),
    ['B']
  );
});

test('hiding a channel twice keeps one entry; showing it again removes every way it was written', () => {
  assert.deepEqual(addHidden(['Alice'], 'Bob'), ['Alice', 'Bob']);
  assert.deepEqual(addHidden(['Alice'], 'alice'), ['Alice']);
  assert.deepEqual(addHidden(['Alice'], '  '), ['Alice']);
  assert.deepEqual(addHidden([], ' Bob '), ['Bob']);
  assert.deepEqual(removeHidden(['Alice', 'BOB', 'bob', 'Carol'], 'Bob'), [
    'Alice',
    'Carol',
  ]);
  assert.deepEqual(removeHidden(['Alice'], 'Bob'), ['Alice']);
  const list = ['Alice'];
  addHidden(list, 'Bob');
  removeHidden(list, 'Alice');
  assert.deepEqual(list, ['Alice'], 'the list it was given does not change');
});

// ---------------------------------------------------------------- comments

const c = (name, replies = [], more = {}) => ({
  service: 'COMMENT',
  name,
  identifier: `id-${name}`,
  created: 1,
  text: `by ${name}`,
  more: false,
  onChain: true,
  legacy: false,
  key: name,
  answersKey: null,
  app: null,
  deleted: false,
  hidden: false,
  pinned: false,
  replies,
  ...more,
});
const shape = (list) =>
  list.map((x) =>
    x.replies.length
      ? [
          x.muted ? `(${x.name})` : x.deleted ? `[${x.name}]` : x.name,
          shape(x.replies),
        ]
      : x.muted
        ? `(${x.name})`
        : x.deleted
          ? `[${x.name}]`
          : x.name
  );
const hiding = (...names) => {
  const keys = hiddenKeys(names, ['Me']);
  return (n) => isHiddenName(keys, n);
};

test('comments of hidden channels go, with their answers when those are hidden too', () => {
  const list = [
    c('Ann'),
    c('Spam', [c('Spam'), c('spam')]),
    c('Bob', [c('Spam')]),
  ];
  const { items, removed } = withoutHiddenNames(list, hiding('SPAM'));
  assert.deepEqual(shape(items), ['Ann', 'Bob']);
  assert.equal(removed, 4);
});

test('a hidden comment with answers that still show keeps its place for them, without its name or text', () => {
  const list = [c('Spam', [c('Ann'), c('Spam')]), c('Bob')];
  const { items, removed } = withoutHiddenNames(list, hiding('Spam'));
  assert.deepEqual(shape(items), [['(Spam)', ['Ann']], 'Bob']);
  assert.equal(items[0].muted, true);
  assert.equal(items[0].text, '');
  assert.equal(items[0].more, false);
  assert.equal(removed, 2);
});

test('your own answers always stay, also under a hidden comment and with your name on the list', () => {
  const list = [c('Spam', [c('Me', [c('Spam')])]), c('Me')];
  const { items, removed } = withoutHiddenNames(list, hiding('Spam', 'Me'));
  assert.deepEqual(shape(items), [['(Spam)', ['Me']], 'Me']);
  assert.equal(removed, 2);
});

test('a deleted comment whose answers all went goes too, and counted for nothing', () => {
  const list = [
    c('Gone', [c('Spam')], { deleted: true, text: '' }),
    c('Gone2', [c('Ann')], { deleted: true, text: '' }),
  ];
  const { items, removed } = withoutHiddenNames(list, hiding('Spam', 'Gone2'));
  assert.deepEqual(shape(items), [['[Gone2]', ['Ann']]]);
  assert.equal(items[0].muted, undefined, 'a deleted one stays "deleted"');
  assert.equal(removed, 1);
});

test('nothing hidden: the same list and comments (from the query cache, not copied)', () => {
  const list = [c('Ann', [c('Bob')]), c('Cat')];
  const r = withoutHiddenNames(list, hiding('Nobody'));
  assert.equal(r.items, list);
  assert.equal(r.removed, 0);
  const r2 = withoutHiddenNames(list, hiding('Cat'));
  assert.equal(
    r2.items[0],
    list[0],
    'a comment that does not change is the same object'
  );
  assert.equal(list.length, 2, 'the given list does not change');
  assert.equal(list[0].replies.length, 1);
});

test('a real thread: the count follows what is left', () => {
  const VIDEO = 'DOCUMENT/Someone/qtube_vid_test_metadata';
  const S = t.threadKey(VIDEO);
  const row = (name, P, C, created) => ({
    name,
    identifier: t.commentIdentifier(S, P, C.padEnd(12, '0')),
    size: 80,
    created,
    metadata: { description: `~tqc1~\nfrom ${name}` },
  });
  const tree = buildThread({
    S,
    subject: VIDEO,
    rows: [
      row('Ann', '0', 'aa', 1),
      row('Spam', '0', 'bb', 2),
      row('Bob', 'bb0000000000', 'cc', 3),
      row('Spam', 'aa0000000000', 'dd', 4),
      row('Spam', '0', 'ee', 5),
    ],
    older: [],
    gone: new Set(),
  });
  assert.equal(tree.count, 5);
  const { items, removed } = withoutHiddenNames(tree.items, hiding('spam'));
  assert.deepEqual(shape(items), ['Ann', ['(Spam)', ['Bob']]]);
  assert.equal(tree.count - removed, 2);
});
