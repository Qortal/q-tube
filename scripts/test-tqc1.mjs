// Checks src/qt/lib/tqc1.ts against the test vectors of "Torq Standard: Comments v1", section 16,
// and how src/qt/lib/commentTree.ts puts a thread together.
// Run: node --experimental-strip-types scripts/test-tqc1.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { sha256Hex } from '../src/qt/lib/sha256.ts';
import { buildThread, hashtagsOf, joinOwners, mentionsIn, superLikeHost, withSuperLikes } from '../src/qt/lib/commentTree.ts';
import * as t from '../src/qt/lib/tqc1.ts';

const VIDEO = 'DOCUMENT:simon james\nqtube_vid_example_abc123_metadata';

test('SHA-256', () => {
  for (const text of ['', 'abc', 'ä😀', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'ü'.repeat(300)]) assert.equal(sha256Hex(text), createHash('sha256').update(text).digest('hex'));
});

test('subjects', () => {
  assert.equal(t.qdnSubject('DOCUMENT', ' Simon James', 'qtube_vid_example_abc123_metadata'), VIDEO);
  assert.equal(t.qdnSubject('app', 'Torq'), 'APP:torq');
  assert.equal(t.qdnSubject('APP', 'Torq', 'default'), 'APP:torq');
  const keys = {
    [VIDEO]: 'b23a0cdd0c20a7ae',
    'DOCUMENT:simon james\nMhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1': '863a17ae1dd14cac',
    'APP:torq': 'c15fec2b66a28b75',
    'tx:3tQ7exampleSignatureBase58': '2944ae96c8ab58bd',
    'address:QhKg9DUiJViD1Z5aVb9tzmatVvezUTa7pu': '965e5c417a19d543',
    'name:simon james': '7be3b17dbd787f4c',
  };
  for (const [subject, S] of Object.entries(keys)) assert.equal(t.threadKey(subject), S);
});

test('name keys', () => {
  assert.equal(t.nameKey('Simon James'), '435d51c8fc0d6319');
  assert.equal(t.nameKey(' simon james'), '435d51c8fc0d6319');
  assert.equal(t.nameKey('Bob'), '81b637d8fcd2c6da');
  assert.equal(t.nameKey('Alice'), '2bd806c97f0e00af');
});

test('the key of an older comment', () => {
  assert.equal(t.olderCommentKey('DOCUMENT', 'Simon James', 'MhNiRYdzkaP9dz-Tj2WBN-AAAAAAAAAAAAAA-BBBBBBBBBBBBBBB-v1'), '4d0cbd60e43a');
});

test('identifiers', () => {
  const S = 'b23a0cdd0c20a7ae';
  const C = t.newCommentId();
  assert.match(C, /^[a-z0-9]{12}$/);
  assert.equal(t.commentIdentifier(S, '0', 'k3v9q2x7m1pa'), 'tqc1-b23a0cdd0c20a7ae-0-k3v9q2x7m1pa');
  assert.deepEqual(t.parseCommentIdentifier('tqc1-b23a0cdd0c20a7ae-k3v9q2x7m1pa-z8w2e4r6t0yu'), { S, P: 'k3v9q2x7m1pa', C: 'z8w2e4r6t0yu' });
  for (const id of [t.subjectIdentifier(S), t.ownerIdentifier(S), 'TQC1-b23a0cdd0c20a7ae-0-k3v9q2x7m1pa', 'tqc1-b23a0cdd0c20a7ae-0-k3v9q2x7m1pa-i1', 'tqc1-b23a0cdd0c20a7ae-1-k3v9q2x7m1pa'])
    assert.equal(t.parseCommentIdentifier(id), null);
});

test('a short comment', () => {
  const text = 'Great video!\nThe part at 3:10 is my favourite.';
  const description = t.buildDescription({ app: null, answersKey: t.nameKey('Simon James'), text });
  assert.equal(description, '~tqc1~~r:435d51c8fc0d6319~\nGreat video!\nThe part at 3:10 is my favourite.');
  assert.equal(t.byteLength(description), 73);
  const body = t.buildBody({ text });
  assert.equal(body, '{"tqc":1,"text":"Great video!\\nThe part at 3:10 is my favourite."}');
  assert.equal(t.byteLength(body), 66);
  assert.ok(t.goesOnChain(body));
});

test('the app it was written in', () => {
  const text = 'Great video!\nThe part at 3:10 is my favourite.';
  const answersKey = t.nameKey('Simon James');
  // Section 16: the same description, written in Torq.
  const torq = t.buildDescription({ app: 'Torq', answersKey, text });
  assert.equal(torq, `~tqc1~~a:Torq~~r:435d51c8fc0d6319~\n${text}`);
  assert.equal(t.byteLength(torq), 81);
  // Q-Tube names itself in every description it writes, right after ~tqc1~.
  const own = t.buildDescription({ answersKey, text });
  assert.equal(own, `~tqc1~~a:Q-Tube~~r:435d51c8fc0d6319~\n${text}`);
  assert.equal(t.byteLength(own), 83);
  assert.ok(t.buildDescription({ answersKey: null, mentionKeys: [t.nameKey('Bob')], tags: ['#Qortal'], text: 'hi' }).startsWith('~tqc1~~a:Q-Tube~~@:81b637d8fcd2c6da~~t:qortal~\n'));
  assert.ok(t.buildDescription({ answersKey, hasMedia: true, text: 'x'.repeat(400) }).startsWith('~tqc1~~a:Q-Tube~~r:435d51c8fc0d6319~~m~~+~'));
  assert.equal(t.buildDescription({ app: '  ', answersKey, text: 'hi' }), '~tqc1~~r:435d51c8fc0d6319~\nhi');
  assert.equal(t.buildDescription({ answersKey, text: '' }), '~tqc1~~a:Q-Tube~~r:435d51c8fc0d6319~');
  assert.equal(t.parseDescription(own).app, 'Q-Tube');
  assert.equal(t.parseDescription(own).answers, '435d51c8fc0d6319');
  assert.equal(t.parseDescription(own).text, text);
  // Deleting and the subject record stay as they were.
  assert.equal(t.DELETED_DESCRIPTION, '~tqc1~~x~');
  assert.equal(t.subjectRecord(VIDEO).description, `~tqc1~~s~\n${VIDEO}`);
});

test('an app as a token', () => {
  assert.equal(t.appToken('Torq'), 'Torq');
  assert.equal(t.appToken('  Q-Tube \n'), 'Q-Tube');
  assert.equal(t.appToken('My~App'), 'My App');
  assert.equal(t.appToken('two\r\nlines'), 'two lines');
  assert.equal(t.appToken('~~~'), null);
  assert.equal(t.appToken(''), null);
  assert.equal(t.appToken(null), null);
  assert.equal(t.appToken(undefined), null);
  assert.equal(t.appToken('x'.repeat(24)), 'x'.repeat(24));
  assert.equal(t.appToken('x'.repeat(25)), null);
  assert.equal(t.appToken('ü'.repeat(12)), 'ü'.repeat(12)); // 24 bytes
  assert.equal(t.appToken('ü'.repeat(13)), null); // 26 bytes
  assert.equal(t.buildDescription({ app: 'x'.repeat(25), text: 'hi' }), '~tqc1~\nhi');
  assert.equal(t.buildDescription({ app: 'A~B', text: 'hi' }), '~tqc1~~a:A B~\nhi');
});

test('the app is read from the first line only', () => {
  const torq = '~tqc1~~a:Torq~~r:435d51c8fc0d6319~\nGreat video!\nThe part at 3:10 is my favourite.';
  assert.equal(t.byteLength(torq), 81);
  const p = t.parseDescription(torq);
  assert.deepEqual([p.app, p.answers, p.text], ['Torq', '435d51c8fc0d6319', 'Great video!\nThe part at 3:10 is my favourite.']);
  assert.deepEqual(p.text.split('\n'), ['Great video!', 'The part at 3:10 is my favourite.']);
  assert.equal(t.parseDescription('~tqc1~~r:435d51c8fc0d6319~\nGreat video!\nThe part at 3:10 is my favourite.').app, null);
  assert.equal(t.parseDescription('~tqc1~~r:435d51c8fc0d6319~\n~a:X~ is text').app, null);
  assert.equal(t.parseDescription('~tqc1~~r:435d51c8fc0d6319~\n~a:X~ is text').text, '~a:X~ is text');
  assert.equal(t.parseDescription('~tqc1~~a:Torq~~a:Other~\nhi').app, 'Torq'); // the first one
  assert.equal(t.parseDescription('~tqc1~~a:~~r:435d51c8fc0d6319~\nhi').app, null);
  assert.equal(t.parseDescription('~tqc1~~app:x~\nhi').app, null);
  assert.equal(t.parseDescription('~tqc1~~a:Torq~').app, 'Torq');
});

test('the label of a comment from another app', () => {
  assert.equal(t.otherApp('Torq'), 'Torq');
  assert.equal(t.otherApp('SomeOtherApp'), 'SomeOtherApp');
  for (const own of ['Q-Tube', 'q-tube', ' Q-TUBE ']) assert.equal(t.otherApp(own), null);
  for (const none of [null, undefined, '', '   ', '\u202e']) assert.equal(t.otherApp(none), null);
  assert.equal(t.otherApp('x'.repeat(30)), 'x'.repeat(24));
  assert.equal([...t.otherApp('😀'.repeat(30))].length, 24);
  assert.equal(t.otherApp('<b>Bold</b>'), '<b>Bold</b>'); // shown as text
  assert.equal(t.otherApp('Tor\u202eq  App'), 'Tor q App');
});

test('the subject record', () => {
  const r = t.subjectRecord(VIDEO);
  assert.equal(r.identifier, 'tqc1-b23a0cdd0c20a7ae-subject');
  assert.equal(r.description, `~tqc1~~s~\n${VIDEO}`);
  assert.equal(t.byteLength(r.description), 64);
  assert.equal(t.byteLength(r.body), 77);
  const row = (name, description) => ({ name, identifier: r.identifier, size: 96, created: 1, metadata: { description } });
  assert.deepEqual([...t.subjectsOf([row('mallory', `~tqc1~~s~\n${VIDEO}x`), row('bob', r.description)])], [['b23a0cdd0c20a7ae', VIDEO]]);
});

test('a long text keeps its start and gets keywords', () => {
  const text =
    'Steps to create an entity relationship diagram: first identify the entities, the things your system keeps track of, like customers, orders and products. Then list the attributes of each entity. After that, define the relationships between the entities and their cardinality, connecting each pair.';
  for (const [app, head] of [
    [null, '~tqc1~'],
    [undefined, '~tqc1~~a:Q-Tube~'],
  ]) {
    const d = t.buildDescription({ app, answersKey: t.nameKey('Bob'), text });
    assert.ok(d.startsWith(`${head}~r:81b637d8fcd2c6da~~+~~k:`), d);
    assert.match(d, /~k:[^~\n]+~\nSteps to create an entity relationship diagram: /);
    assert.ok(t.byteLength(d) <= 240);
    const p = t.parseDescription(d);
    assert.ok(p.more && text.startsWith(p.text));
    assert.ok(p.keywords.split(' ').every((w) => text.toLowerCase().includes(w) && !p.text.toLowerCase().includes(w)));
  }
});

test('any text: 240 bytes at most, cut at a whole character', () => {
  const texts = ['😀'.repeat(200), 'ё'.repeat(130), 'слово '.repeat(80), 'x'.repeat(213), 'x'.repeat(214), 'x'.repeat(203), 'x'.repeat(204), '~tqc1~~x~ ~k:hello~ '.repeat(20), '日本語の長い文章です。'.repeat(20), `${'ü'.repeat(100)}x`];
  const longTags = ['#Ünï', 'two words', 'x'.repeat(30), 'c', 'd'];
  const fullTags = ['ü'.repeat(12), 'y'.repeat(24), 'z'.repeat(24)]; // 24 bytes each, the most a tag can have
  for (const app of [undefined, null, 'Torq', 'ü'.repeat(12)])
    for (const tags of [longTags, fullTags])
      for (const hasMedia of [false, true])
        for (const text of texts) {
          const d = t.buildDescription({ app, answersKey: t.nameKey('a'), mentionKeys: ['1', '2', '3', '4'].map(t.nameKey), tags, hasMedia, text });
          assert.ok(t.byteLength(d) <= 240, d);
          assert.ok(!d.includes('�'));
          const p = t.parseDescription(d);
          assert.equal(p.app, app === undefined ? 'Q-Tube' : app);
          assert.ok(text.trim().startsWith(p.text));
          assert.ok(p.text.length > 0);
          assert.equal(p.deleted, false);
          assert.equal(p.mentions.length, 3);
          assert.deepEqual(p.tags, tags === longTags ? ['ünï', 'twowords', 'c'] : ['üüüüüüüüüüüü', 'y'.repeat(24), 'z'.repeat(24)]);
          assert.equal(p.more, p.text !== text.trim());
        }
  // What fits in whole with Q-Tube's name in front: 203 bytes of text answering someone.
  const fits = t.buildDescription({ answersKey: t.nameKey('a'), text: 'x'.repeat(203) });
  assert.equal(t.byteLength(fits), 240);
  assert.equal(t.parseDescription(fits).more, false);
  assert.equal(t.parseDescription(t.buildDescription({ answersKey: t.nameKey('a'), text: 'x'.repeat(204) })).more, true);
});

test('reading', () => {
  assert.equal(t.parseDescription('Great video'), null);
  assert.equal(t.parseDescription(undefined), null);
  const p = t.parseDescription('~tqc1~~new:thing~~r:435d51c8fc0d6319~\n~x~ is text\nhere');
  assert.deepEqual([p.answers, p.deleted, p.text], ['435d51c8fc0d6319', false, '~x~ is text\nhere']);
  const row = (size, description) => ({ name: 'a', identifier: 'tqc1-b23a0cdd0c20a7ae-0-k3v9q2x7m1pa', size, created: 1, metadata: { description } });
  assert.ok(t.isDeletedRow(row(32, '~tqc1~\nold text')));
  assert.ok(t.isDeletedRow(row(80, t.DELETED_DESCRIPTION)));
  assert.ok(!t.isDeletedRow(row(80, '~tqc1~\nhi')));
  assert.deepEqual(t.rowText(row(80, '~tqc1~\nWhat? Really?')), { text: 'What? Really?', more: false });
  for (const bad of ['gr��n', 'gr??n', 'f?r']) assert.equal(t.rowText(row(80, `~tqc1~\n${bad}`)).more, true);
  assert.deepEqual(t.rowText(row(80)), { text: null, more: true });
  assert.equal(t.parseBody('<html>'), null);
  assert.equal(t.parseBody('{"tqc":1}'), null);
  assert.equal(t.parseBody('{"tqc":1,"text":"<b>hi</b>"}').text, '<b>hi</b>');
});

const S = t.threadKey(VIDEO);
const shared = (name, P, C, created, text = C, more = {}) => ({ name, identifier: t.commentIdentifier(S, P, C.padEnd(12, '0')), size: 80, created, metadata: { description: `~tqc1~\n${text}` }, ...more });
const old = (name, rest, created) => ({ name, identifier: `qc_v1_qtube_HASH_${rest}`, size: 80, created });
const thread = (rows, older = [], more = {}) => buildThread({ S, subject: VIDEO, rows, older: [{ prefix: 'qc_v1_qtube_HASH_', rows: older }], gone: new Set(), ...more });
const shape = (list) => list.map((c) => (c.replies.length ? [c.name, shape(c.replies)] : c.name));

test('a thread of both formats, oldest first', () => {
  const key = t.olderCommentKey('BLOG_COMMENT', 'old1', 'qc_v1_qtube_HASH_base_aAAAAAA');
  const out = thread(
    [shared('c', '0', 'cc', 30), shared('answers old1', key, 'kk', 40), shared('answers c', 'cc0000000000', 'dd', 50), shared('answers dd', 'dd0000000000', 'ee', 60), shared('me', '0', 'ff', 15), { ...shared('x', '0', 'gg', 5), identifier: t.subjectIdentifier(S), metadata: { description: `~tqc1~~s~\n${VIDEO}` } }],
    [old('old1', 'base_aAAAAAA', 10), old('old2', 'base_bBBBBBB', 20), old('reply', 'reply_AAAAAA_rRRRRRR', 12), old('reply to it', 'reply_RRRRRR_sSSSSSS', 13), old('to a Super Like', 'reply_ZZZZZZ_tTTTTTT', 14), old('too early', 'reply_BBBBBB_uUUUUUU', 2)],
  );
  assert.deepEqual(shape(out.items), [['old1', [['reply', ['reply to it']], 'answers old1']], 'me', 'old2', ['c', [['answers c', ['answers dd']]]]]);
  assert.equal(out.count, 9);
  assert.equal(out.hasSubject, true);
  const [first] = out.items;
  assert.deepEqual([first.legacy, first.text, first.more, first.key], [true, null, true, key]);
  assert.deepEqual([out.items[1].legacy, out.items[1].text], [false, 'ff']);
  assert.deepEqual(first.replies[1].parent, { service: 'BLOG_COMMENT', name: 'old1', identifier: 'qc_v1_qtube_HASH_base_aAAAAAA', legacy: true });
  JSON.stringify(out); // no circles: the app's cache compares trees
});

test('deleted, doubled, foreign and lost rows', () => {
  const out = thread([
    shared('gone', '0', 'aa', 1, '', { size: 32 }),
    shared('answer', 'aa0000000000', 'bb', 2),
    shared('gone too', '0', 'cc', 3, '', { metadata: { description: t.DELETED_DESCRIPTION } }),
    shared('first', '0', 'dd', 4),
    shared('copycat', '0', 'dd', 5),
    shared('to first', 'dd0000000000', 'ee', 6),
    shared('orphan', 'zz0000000000', 'ff', 7),
    shared('loop 1', 'hh0000000000', 'gg', 8),
    shared('loop 2', 'gg0000000000', 'hh', 9),
    { ...shared('other thread', '0', 'ii', 1), identifier: t.commentIdentifier('0'.repeat(16), '0', 'ii0000000000') },
    { ...shared('wrong case', '0', 'jj', 1), identifier: t.commentIdentifier(S, '0', 'JJ0000000000') },
    { ...shared('file', '0', 'kk', 1), identifier: `${t.commentIdentifier(S, '0', 'kk0000000000')}-i1` },
  ]);
  assert.deepEqual(shape(out.items), [['gone', ['answer']], ['first', ['to first']], 'copycat', 'orphan', ['loop 1', ['loop 2']]]);
  assert.equal(out.count, 7);
  assert.equal(out.hasSubject, false);
  assert.equal(out.items[0].deleted, true);
});

test('whether a thread says what it is about', () => {
  const record = (metadata) => [{ ...shared('x', '0', 'gg', 5), identifier: t.subjectIdentifier(S), metadata }];
  assert.equal(thread(record({ description: `~tqc1~~s~\n${VIDEO}` })).hasSubject, true);
  assert.equal(thread(record(undefined)).hasSubject, true); // its description is still on the way
  assert.equal(thread(record({ description: '~tqc1~~s~\nDOCUMENT:mallory\nother' })).hasSubject, false);
});

test('what the publisher hides, pins and closes', () => {
  const out = thread([shared('a', '0', 'aa', 1), shared('b', '0', 'bb', 2)], [], { owner: { hidden: ['aa0000000000'], pinned: ['bb0000000000'], locked: true } });
  assert.deepEqual(shape(out.items), ['b', 'a']);
  assert.deepEqual([out.items[1].hidden, out.items[0].pinned, out.locked], [true, true, true]);
});

test('a series and its playlists show as one thread', () => {
  const A = t.threadKey('PLAYLIST:simon james\nqtube_playlist_a');
  const inA = (...args) => ({ ...shared(...args), identifier: t.commentIdentifier(A, args[1], args[2].padEnd(12, '0')) });
  const rows = [shared('b', '0', 'bb', 2), inA('a', '0', 'aa', 1), inA('to a', 'aa0000000000', 'cc', 3), { ...shared('x', '0', 'gg', 5), identifier: t.subjectIdentifier(A), metadata: { description: '~tqc1~~s~\nPLAYLIST:simon james\nqtube_playlist_a' } }];
  assert.deepEqual(shape(thread(rows).items), ['b']);
  const owner = joinOwners(rows, [{ S, owner: null }, { S: A, owner: { hidden: ['aa0000000000', 'bb0000000000'], pinned: ['cc0000000000'], locked: true } }]);
  assert.deepEqual(owner, { hidden: ['aa0000000000'], pinned: [], locked: false }); // not what is hidden, pinned or closed in another's thread
  const out = thread(rows, [], { also: [A], owner });
  assert.deepEqual(shape(out.items), [['a', ['to a']], 'b']);
  assert.deepEqual([out.items[0].hidden, out.items[1].hidden, out.count, out.hasSubject], [true, false, 3, false]);
});

test('answers to Super Likes', () => {
  const like = { name: 'Ann', identifier: 'qtube_superlike_HASH_xSbnOt9', created: 50 };
  const row = (identifier, name, created, service) => ({ service, name, identifier, created, size: 60, metadata: { description: '~tqc1~\nhi' } });
  const P = superLikeHost(like).key;
  assert.match(P, /^[0-9a-f]{12}$/);
  const tree = thread(
    [row(`tqc1-${S}-0-aaaaaaaaaaaa`, 'Bob', 60, 'COMMENT'), row(`tqc1-${S}-${P}-bbbbbbbbbbbb`, 'Bob', 100, 'COMMENT'), row(`tqc1-${S}-bbbbbbbbbbbb-cccccccccccc`, 'Ann', 120, 'COMMENT'), row(`tqc1-${S}-dddddddddddd-eeeeeeeeeeee`, 'Eve', 130, 'COMMENT')],
    [row('qc_v1_qtube_HASH_reply_SbnOt9_lrmcjuS', 'Old', 90, 'BLOG_COMMENT'), row('qc_v1_qtube_HASH_reply_nobody_1234567', 'Lost', 95, 'BLOG_COMMENT')],
  );
  assert.equal(tree.count, 4);
  const r = withSuperLikes(tree, [like]);
  const mine = r.answers.get('ann/qtube_superlike_HASH_xSbnOt9');
  assert.deepEqual(mine.map((c) => c.name), ['Old', 'Bob']);
  assert.deepEqual(mine[1].parent, { service: 'BLOG_COMMENT', name: 'Ann', identifier: like.identifier, legacy: true });
  assert.equal(mine[1].replies[0].name, 'Ann');
  // What answers something else, or nothing that is here, stays a comment; a lost older answer is not shown.
  assert.deepEqual(r.items.map((c) => c.name), ['Bob', 'Eve']);
  assert.equal(r.count, 2);
  assert.equal(withSuperLikes(tree, []).count, 4);
});

test('comments from Torq show like any other, with a label', () => {
  const channel = t.nameKey('Simon James');
  const poster = t.nameKey('Erin');
  const key = t.olderCommentKey('BLOG_COMMENT', 'old1', 'qc_v1_qtube_HASH_base_aAAAAAA');
  const row = (name, P, C, created, description) => ({ name, identifier: t.commentIdentifier(S, P, C.padEnd(12, '0')), size: 90, created, metadata: { description } });
  const out = thread(
    [
      row('Torq', '0', 'aa', 10, `~tqc1~~a:Torq~~r:${channel}~\nGreat video!\nThe part at 3:10 is my favourite.`),
      row('plain', '0', 'bb', 20, `~tqc1~~r:${channel}~\nGreat video!\nThe part at 3:10 is my favourite.`),
      row('qtube', '0', 'cc', 30, `~tqc1~~a:Q-Tube~~r:${channel}~\nFrom Q-Tube`),
      row('other', '0', 'dd', 40, `~tqc1~~a:SomeOtherApp~~r:${channel}~\nFrom elsewhere`),
      row('post reply', '0', 'ee', 50, `~tqc1~~a:Torq~~r:${channel}~~@:${poster}~~t:qortal~\nThanks @Erin for sharing #Qortal`),
      row('to qtube', 'cc0000000000', 'ff', 60, `~tqc1~~a:Torq~~r:${t.nameKey('qtube')}~\nAgreed`),
      row('to old', key, 'gg', 70, `~tqc1~~a:Torq~~r:${t.nameKey('old1')}~\nAn answer to an older comment`),
      row('lower', '0', 'hh', 80, `~tqc1~~a:q-tube~\nlower case`),
      row('no metadata', '0', 'ii', 90),
    ],
    [old('old1', 'base_aAAAAAA', 5)],
  );
  assert.deepEqual(shape(out.items), [['old1', ['to old']], 'Torq', 'plain', ['qtube', ['to qtube']], 'other', 'post reply', 'lower', 'no metadata']);
  const all = (list) => list.flatMap((c) => [c, ...all(c.replies)]);
  const by = Object.fromEntries(all(out.items).map((c) => [c.name, c]));
  assert.deepEqual(
    Object.entries(by).map(([name, c]) => [name, c.app]),
    [['old1', null], ['to old', 'Torq'], ['Torq', 'Torq'], ['plain', null], ['qtube', null], ['to qtube', 'Torq'], ['other', 'SomeOtherApp'], ['post reply', 'Torq'], ['lower', null], ['no metadata', null]],
  );
  assert.equal(by.Torq.text, 'Great video!\nThe part at 3:10 is my favourite.');
  assert.equal(by.Torq.answersKey, channel);
  assert.equal(by['post reply'].text, 'Thanks @Erin for sharing #Qortal');
  assert.deepEqual(by['to old'].parent, { service: 'BLOG_COMMENT', name: 'old1', identifier: 'qc_v1_qtube_HASH_base_aAAAAAA', legacy: true });
  // Every one of them counts: the Torq post's replies are comments on the video.
  assert.equal(out.count, 10);
  JSON.stringify(out);
});

test('an answer from Torq to a Super Like shows under it', () => {
  const like = { name: 'Ann', identifier: 'qtube_superlike_HASH_xSbnOt9', created: 50 };
  const P = superLikeHost(like).key;
  assert.equal(P, t.olderCommentKey('BLOG_COMMENT', 'ann', like.identifier));
  const row = (name, identifier, created, description) => ({ name, identifier, created, size: 90, metadata: { description } });
  const tree = thread([
    row('Bob', `tqc1-${S}-${P}-bbbbbbbbbbbb`, 100, `~tqc1~~a:Torq~~r:${t.nameKey('Ann')}~\nThanks for the Super Like!`),
    row('Cat', `tqc1-${S}-0-cccccccccccc`, 110, `~tqc1~~a:Torq~~r:${t.nameKey('simon james')}~\nA reply to the post`),
  ]);
  assert.equal(superLikeHost(like).app, null);
  const r = withSuperLikes(tree, [like]);
  const mine = r.answers.get('ann/qtube_superlike_HASH_xSbnOt9');
  assert.deepEqual(mine.map((c) => [c.name, c.app, c.text]), [['Bob', 'Torq', 'Thanks for the Super Like!']]);
  assert.deepEqual(mine[0].parent, { service: 'BLOG_COMMENT', name: 'Ann', identifier: like.identifier, legacy: true });
  assert.deepEqual(r.items.map((c) => c.name), ['Cat']);
  assert.equal(r.count, 1);
  // Without the Super Like it shows at the top, as any answer whose parent is missing.
  assert.deepEqual(withSuperLikes(tree, []).items.map((c) => c.name), ['Bob', 'Cat']);
});

test('mentions and hashtags', () => {
  const text = 'Hi @Bob, @{Simon James}! see qortal://APP/Torq/@x or me@mail.org (@Ann.) #Music #two-words #Music https://a.b/#top';
  assert.deepEqual(mentionsIn(text).map((m) => [m.name, text.slice(m.at, m.at + m.length)]), [['Bob', '@Bob'], ['Simon James', '@{Simon James}'], ['Ann', '@Ann']]);
  assert.deepEqual(hashtagsOf(text), ['music', 'two']);
});
