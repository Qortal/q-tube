// Likes, replies and quick reactions on Revs in Torq's formats (src/qt/lib/revSocialFormat.ts,
// src/qt/lib/torqKeys.ts) and the approval queue (src/qt/lib/revPending.ts). The vectors were
// checked on a Qortal node (GET only) on 2026-12-12 and 2026-12-13 against what Torq 2.0.1 and
// 2.0.2 published.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-revsocial.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as f from '../src/qt/lib/revSocialFormat.ts';
import * as q from '../src/qt/lib/revPending.ts';
import * as th from '../src/qt/lib/torqKeys.ts';
import { threadRevReplies } from '../src/qt/lib/revThreads.ts';
import { qdnSubject, threadKey } from '../src/qt/lib/tqc1.ts';

const SIMON_REV = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7yb-v1';
const JUAN_REV = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-UCLIY03CtRLDUBQ-v1';
const QORT_REV = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-QccUfetOTgy107Q-v1';
const simonRev = { name: 'Simon James', identifier: SIMON_REV };
const juanRev = { name: 'Juan Qortal', identifier: JUAN_REV };

/** The hash as the research tool and qapp-core make it, with node's own SHA-256. */
const reference = (word, n) =>
  createHash('sha256')
    .update(f.TORQ_SALT + word, 'utf8')
    .digest('base64')
    .replace(/\+/g, '.')
    .replace(/\//g, '~')
    .replace(/_/g, '!')
    .replace(/=+$/, '')
    .slice(0, n);

const fromBase64 = (s) =>
  new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

// ---------------------------------------------------------------- formats

test('constants', () => {
  assert.equal(f.torqHash('quitter', 14), 'MhNiRYdzkaP9dz');
  assert.equal(f.torqHash('REV', 6), '03RRBX');
  assert.equal(f.torqHash('ROOT', 14), 'XrFXaYetyErMdF');
  assert.equal(f.torqHash('REV_REPLY', 6), '49iuX.');
  assert.equal(f.torqHash('like', 14), 'x9qg7nNIUHvVit');
  assert.equal(f.torqHash('vote', 14), 'QCgqEKNTUYdlmP');
  assert.equal(f.torqHash('superlike', 14), '2pHHSwGK1Ncwcd');
  assert.equal(
    `${f.torqHash('quitter', 14)}-${f.torqHash('REV', 6)}-${f.torqHash('ROOT', 14)}-`,
    'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-' // REV_PREFIX in rev.ts
  );
  assert.equal(f.REV_REPLY_PREFIX, 'MhNiRYdzkaP9dz-49iuX.-');
  assert.equal(
    f.REV_REPLY_PREFIX,
    `${f.torqHash('quitter', 14)}-${f.torqHash('REV_REPLY', 6)}-`
  );
  assert.equal(f.LIKE_HEAD, f.torqHash('like', 14));
  assert.equal(fromBase64(f.LIKED64), 'this post has been liked');
  assert.equal(fromBase64(f.UNLIKED64), 'D');
  assert.deepEqual(
    [...f.QUICK_REACTIONS],
    ['🔥', '😍', '😂', '😮', '👏', '💯']
  );
});

test('the hash', () => {
  // The small module Rev documents use is the same hash.
  assert.equal(th.torqHash, f.torqHash);
  assert.equal(th.revLikeEmoji, f.revLikeEmoji);
  assert.equal(th.TORQ_SALT, f.TORQ_SALT);
  assert.equal(f.torqHash(SIMON_REV, 14), '7kf6Othzpz~dvA');
  assert.equal(f.torqHash(JUAN_REV, 14), 'vDAnR8jz~CyH6w');
  assert.equal(f.torqHash(QORT_REV, 14), 'WDL9XCnuI1HpMM');
  assert.equal(f.torqHash('Simon James', 14), 'E6RV9h4sEBgqi~');
  assert.equal(f.torqHash('Juan Qortal', 14), 'Fd~z9Z6voPE6zj');
  assert.equal(f.torqHash('juan qortal', 14), 'vZLjYaEMDIkX2~');
  assert.equal(f.torqHash('Contraband Joe', 14), 'RhxXpsFNWMuOvE');
  // UTF-8, not UTF-16.
  assert.equal(f.torqHash('Qort Darlood ΑΩ', 14), 'CAfso7ktgsew~1');
  for (const w of [
    '',
    'a',
    'ä😀',
    'x'.repeat(55),
    'x'.repeat(64),
    'ü'.repeat(300),
    SIMON_REV,
  ])
    for (const n of [6, 14, 20, 43])
      assert.equal(f.torqHash(w, n), reference(w, n));
  // Never "-" or "!" (base64 has no "_"): an identifier part cannot be split on them.
  for (let i = 0; i < 300; i += 1)
    assert.match(f.torqHash(`w${i}`, 14), /^[A-Za-z0-9.~]{14}$/);
});

test('identifiers', () => {
  assert.equal(f.revKey(SIMON_REV), '7kf6Othzpz~dvA');
  assert.equal(f.revLikeId(SIMON_REV), 'x9qg7nNIUHvVit7kf6Othzpz~dvA');
  assert.equal(
    f.revLikeId('MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-v8TOT3WMgiXIiwV-v1'),
    'x9qg7nNIUHvVitaH6Y4lBSHY13uC'
  );
  assert.equal(
    f.revLikeId('MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-DgYjrePTylpgEHu-v1'),
    'x9qg7nNIUHvVit.ItyVa914FwywQ'
  );
  assert.equal(
    f.revReplyPrefix(SIMON_REV),
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-'
  );
  assert.equal(
    f.revReplyDescription(simonRev),
    '~rplyE6RV9h4sEBgqi~~,~rvMhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7yb-v1~'
  );
  // As Juan Qortal's reply on Qort Darlood's Rev has it on the node.
  assert.equal(
    f.revReplyDescription({ name: 'Qort Darlood ΑΩ', identifier: QORT_REV }),
    '~rplyCAfso7ktgsew~1~,~rvMhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-QccUfetOTgy107Q-v1~'
  );
  const id = f.newRevReplyId(SIMON_REV);
  assert.match(
    id,
    /^MhNiRYdzkaP9dz-49iuX\.-7kf6Othzpz~dvA-[0-9A-Za-z]{15}-v1$/
  );
  assert.notEqual(f.newRevReplyId(SIMON_REV), id);
  assert.match(f.alnum(15), /^[0-9A-Za-z]{15}$/);
  assert.equal(f.isRevReplyIdOf(id, SIMON_REV), true);
  assert.equal(
    f.isRevReplyIdOf(
      'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1',
      SIMON_REV
    ),
    true
  );
  for (const bad of [
    f.newRevReplyId(JUAN_REV),
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRx-v1',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KR~M-v1',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v2',
    'qtube_vid_mine_abc_metadata',
    'x9qg7nNIUHvVit7kf6Othzpz~dvA',
    null,
  ])
    assert.equal(f.isRevReplyIdOf(bad, SIMON_REV), false, String(bad));
  for (const good of [SIMON_REV, JUAN_REV, QORT_REV])
    assert.equal(f.isRevId(good), true);
  for (const bad of [
    'not-a-rev-id',
    'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7y-v1',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1',
    `${SIMON_REV}x`,
    7,
  ])
    assert.equal(f.isRevId(bad), false, String(bad));

  assert.equal(f.likeRevKey('x9qg7nNIUHvVit7kf6Othzpz~dvA'), '7kf6Othzpz~dvA');
  for (const bad of [
    'x9qg7nNIUHvVit7kf6Othzpz~dv',
    'x9qg7nNIUHvVit7kf6Othzpz~dvAx',
    'X9qg7nNIUHvVit7kf6Othzpz~dvA',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1',
    null,
    7,
  ])
    assert.equal(f.likeRevKey(bad), null);
  assert.equal(
    f.replyRevKey('MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1'),
    '7kf6Othzpz~dvA'
  );
  // A hash ending in "~" is cut, not split.
  assert.equal(
    f.replyRevKey('MhNiRYdzkaP9dz-49iuX.-E6RV9h4sEBgqi~-abcdefghijklmno-v1'),
    'E6RV9h4sEBgqi~'
  );
  for (const bad of [
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvAx-nQDYIg1PkB4KRxM-v1',
    'x9qg7nNIUHvVit7kf6Othzpz~dvA',
    undefined,
  ])
    assert.equal(f.replyRevKey(bad), null);
  assert.equal(
    threadKey(qdnSubject('DOCUMENT', 'Simon James', SIMON_REV)),
    '84eb2a4bc17eac30'
  );
});

test('mentions', () => {
  assert.equal(f.revMention('Juan_Q-1'), '@Juan_Q-1');
  assert.equal(f.revMention('Simon James'), '@{Simon James}');
  assert.equal(f.revMention('Qort Darlood ΑΩ'), '@{Qort Darlood ΑΩ}');
});

// ---------------------------------------------------------------- text and bodies

test('text cleaning', () => {
  assert.equal(f.cleanReplyText('a\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.equal(f.cleanReplyText('ab‮c⁦d⁩'), 'abcd');
  assert.equal(f.cleanReplyText('a\tb\u0000c\u007Fd'), 'abcd');
  // C1 controls, zero-width characters and LRM/RLM stay.
  assert.equal(f.cleanReplyText('a\u0085b​c‎d‏e'), 'a\u0085b​c‎d‏e');
  assert.equal(f.cleanReplyText('  hi  \n'), 'hi');
  assert.equal(f.cleanReplyText(null), '');
  assert.equal(f.cleanReplyText(42), '');
  assert.equal(f.cleanReplyText('‮\r\n \t'), '');
  // 301 characters (emoji are two UTF-16 units each): 300 stay.
  const long = '😀'.repeat(301);
  assert.equal(Array.from(f.cleanReplyText(long)).length, 300);
  assert.equal(f.cleanReplyText(long), '😀'.repeat(300));
  // Torq cuts to 500 before trimming, then to 300.
  assert.equal(
    f.cleanReplyText(' '.repeat(450) + 'x'.repeat(100)),
    'x'.repeat(50)
  );
  assert.equal(f.cleanReplyText('x'.repeat(299) + ' y'), 'x'.repeat(299));
});

test('names and identifiers Torq accepts', () => {
  for (const ok of ['Simon James', 'Qort Darlood ΑΩ', 'a', 'x'.repeat(40)])
    assert.ok(f.isTorqName(ok), ok);
  for (const bad of [
    '',
    ' ',
    ' a',
    'a ',
    'x'.repeat(41),
    'a<b',
    'a>b',
    'a‮b',
    'a\nb',
    null,
    3,
  ])
    assert.ok(!f.isTorqName(bad), String(bad));
  for (const ok of [SIMON_REV, 'a', 'a.b~c!d-e_f']) assert.ok(f.isTorqId(ok));
  for (const bad of ['', 'a b', 'x'.repeat(65), 'a/b', null])
    assert.ok(!f.isTorqId(bad));
});

const JUAN_REPLY_ID = 'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1';
const JUAN_REPLY =
  '{"version":1,"name":"Juan Qortal","revName":"Simon James","revIdentifier":"MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7yb-v1","text":"what\'s up boy","createdAt":1792022749205}';
const SIMON_FIRE_ID = 'MhNiRYdzkaP9dz-49iuX.-vDAnR8jz~CyH6w-aYokmYZA7JXc3mX-v1';
const SIMON_FIRE =
  '{"version":1,"name":"Simon James","revName":"Juan Qortal","revIdentifier":"MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-UCLIY03CtRLDUBQ-v1","text":"🔥","createdAt":1796942850523}';
const QORT_REPLY =
  '{"version":1,"name":"Juan Qortal","revName":"Qort Darlood ΑΩ","revIdentifier":"MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-QccUfetOTgy107Q-v1","text":"Beautiful","createdAt":1796766901645}';

// Two more as the node has them: an emoji outside the BMP, "&" and a curly apostrophe.
const TORQ_REV = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-mnOz5XfOrPOvWMr-v1';
const SIMON_TO_TORQ_ID =
  'MhNiRYdzkaP9dz-49iuX.-FfexccO4ULtbRe-HUBLANKo6JlAmQW-v1';
const SIMON_TO_TORQ =
  '{"version":1,"name":"Simon James","revName":"Torq","revIdentifier":"MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-mnOz5XfOrPOvWMr-v1","text":"How do You like it ladies & gentelman 🫠","createdAt":1791377408888}';
const MUGICIAN_REV = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-FDT9bhdLbFuiESa-v1';
const SIMON_TO_MUGICIAN_ID =
  'MhNiRYdzkaP9dz-49iuX.-qcNKViwnezIo2c-0b1n7NdbgXKVM8l-v1';
const SIMON_TO_MUGICIAN =
  '{"version":1,"name":"Simon James","revName":"Mugician","revIdentifier":"MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-FDT9bhdLbFuiESa-v1","text":"Cicero never said this. It was a steel company chairman in 1956. Somehow that’s even more on brand.","createdAt":1793013042333}';

test('a built reply is byte for byte what Torq published', () => {
  for (const [raw, id, rev] of [
    [SIMON_TO_TORQ, SIMON_TO_TORQ_ID, { name: 'Torq', identifier: TORQ_REV }],
    [
      SIMON_TO_MUGICIAN,
      SIMON_TO_MUGICIAN_ID,
      { name: 'Mugician', identifier: MUGICIAN_REV },
    ],
  ]) {
    const b = JSON.parse(raw);
    assert.equal(
      f.buildRevReplyBody(b.name, rev, b.text, b.createdAt),
      raw,
      id
    );
    assert.ok(id.startsWith(f.revReplyPrefix(rev.identifier)), id);
    assert.equal(f.replyRevKey(id), f.revKey(rev.identifier));
    assert.equal(
      f.readRevReplyBody(raw, { name: b.name, identifier: id }, rev)?.text,
      b.text
    );
  }

  assert.equal(
    f.buildRevReplyBody(
      'Juan Qortal',
      simonRev,
      "what's up boy",
      1792022749205
    ),
    JUAN_REPLY
  );
  assert.equal(
    f.buildRevReplyBody('Simon James', juanRev, '🔥', 1796942850523),
    SIMON_FIRE
  );
  assert.equal(
    f.buildRevReplyBody(
      'Juan Qortal',
      { name: 'Qort Darlood ΑΩ', identifier: QORT_REV },
      'Beautiful',
      1796766901645
    ),
    QORT_REPLY
  );
  assert.deepEqual(
    Object.keys(JSON.parse(f.buildRevReplyBody('A', simonRev, ' x ', 1))),
    ['version', 'name', 'revName', 'revIdentifier', 'text', 'createdAt']
  );
  assert.equal(
    JSON.parse(f.buildRevReplyBody('A', simonRev, ' x\r\n', 1)).text,
    'x'
  );
  assert.throws(
    () => f.buildRevReplyBody('A', simonRev, ' ‮ ', 1),
    /Write a reply first\./
  );

  const r = f.revReplyResource(
    'Juan Qortal',
    simonRev,
    "what's up boy",
    JUAN_REPLY_ID,
    1792022749205
  );
  assert.deepEqual(Object.keys(r.resource).sort(), [
    'data64',
    'description',
    'identifier',
    'name',
    'service',
    'title',
  ]);
  assert.equal(r.resource.name, 'Juan Qortal');
  assert.equal(r.resource.service, 'DOCUMENT');
  assert.equal(r.resource.identifier, JUAN_REPLY_ID);
  assert.equal(r.resource.title, 'Rev reply');
  assert.equal(
    r.resource.description,
    '~rplyE6RV9h4sEBgqi~~,~rvMhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7yb-v1~'
  );
  assert.equal(fromBase64(r.resource.data64), JUAN_REPLY);
  assert.equal(r.body, JUAN_REPLY);
  assert.deepEqual(r.reply, {
    name: 'Juan Qortal',
    identifier: JUAN_REPLY_ID,
    revName: 'Simon James',
    revIdentifier: SIMON_REV,
    text: "what's up boy",
    createdAt: 1792022749205,
  });
});

test('reading reply bodies', () => {
  const row = { name: 'Juan Qortal', identifier: JUAN_REPLY_ID };
  assert.deepEqual(f.readRevReplyBody(JUAN_REPLY, row, simonRev), {
    name: 'Juan Qortal',
    identifier: JUAN_REPLY_ID,
    revName: 'Simon James',
    revIdentifier: SIMON_REV,
    text: "what's up boy",
    createdAt: 1792022749205,
  });
  assert.equal(
    f.readRevReplyBody(
      SIMON_FIRE,
      { name: 'Simon James', identifier: SIMON_FIRE_ID },
      juanRev
    )?.text,
    '🔥'
  );
  assert.equal(
    f.readRevReplyBody(
      QORT_REPLY,
      { name: 'Juan Qortal', identifier: 'x' },
      { name: 'Qort Darlood ΑΩ', identifier: QORT_REV }
    )?.text,
    'Beautiful'
  );
  // As an object, or base64 (what FETCH_QDN_RESOURCE can give).
  assert.ok(f.readRevReplyBody(JSON.parse(JUAN_REPLY), row, simonRev));
  assert.ok(f.readRevReplyBody(f.utf8Base64(JUAN_REPLY), row, simonRev));

  const body = (over) => JSON.stringify({ ...JSON.parse(JUAN_REPLY), ...over });
  const no = (raw, r = row, rev = simonRev) =>
    assert.equal(f.readRevReplyBody(raw, r, rev), null);
  no(body({ version: 2 }));
  no(body({ version: '1' }));
  no(body({ version: undefined }));
  // Written by someone other than who published it.
  no(JUAN_REPLY, { name: 'Simon James', identifier: JUAN_REPLY_ID });
  no(JUAN_REPLY, { name: 'juan qortal', identifier: JUAN_REPLY_ID });
  // About another Rev, or the Rev's name in another case.
  no(JUAN_REPLY, row, juanRev);
  no(JUAN_REPLY, row, { name: 'simon james', identifier: SIMON_REV });
  no(body({ revName: 'simon james' }));
  no(body({ revIdentifier: JUAN_REV }));
  no(body({ revIdentifier: 'not an id' }));
  no(body({ name: 'Juan Qortal ' }), {
    name: 'Juan Qortal ',
    identifier: JUAN_REPLY_ID,
  });
  no(body({ name: 'J<b>' }), { name: 'J<b>', identifier: JUAN_REPLY_ID });
  no(body({ revName: 'x'.repeat(41) }));
  // No text left after cleaning, or none at all.
  no(body({ text: '' }));
  no(body({ text: '  \r\n‮ ' }));
  no(body({ text: 5 }));
  no(body({ text: undefined }));
  // Deleted ("D"), empty or not JSON.
  no('D');
  no('');
  no(null);
  no('{"version":1');
  no('5');
  // A time that is not a number becomes 0; the reply is kept.
  assert.equal(
    f.readRevReplyBody(body({ createdAt: '1792022749205' }), row, simonRev)
      ?.createdAt,
    0
  );
  assert.equal(
    f.readRevReplyBody(body({ createdAt: null }), row, simonRev)?.createdAt,
    0
  );
  assert.equal(
    f.readRevReplyBody(body({ createdAt: undefined }), row, simonRev)
      ?.createdAt,
    0
  );
  // Other keys are ignored; the text is cleaned as it is read.
  const extra = f.readRevReplyBody(
    body({ parent: { name: 'x' }, text: ' hi\r\n there ' }),
    row,
    simonRev
  );
  assert.equal(extra?.text, 'hi\n there');
  assert.ok(!('parent' in extra));
  assert.equal(
    Array.from(
      f.readRevReplyBody(body({ text: 'é'.repeat(320) }), row, simonRev).text
    ).length,
    300
  );
});

test('a tqc1 answer to a Torq reply finds the reply it answers', () => {
  // The Torq Standard answers a comment of another format by its key (section 14).
  const keys = f.torqReplyKeys([
    { name: 'Juan Qortal', identifier: JUAN_REPLY_ID },
    { name: 'Simon James', identifier: SIMON_FIRE_ID },
  ]);
  assert.deepEqual(keys.get('ab12816de063'), {
    name: 'Juan Qortal',
    identifier: JUAN_REPLY_ID,
  });
  assert.deepEqual(
    keys.get(
      createHash('sha256')
        .update(`DOCUMENT:simon james\n${SIMON_FIRE_ID}`, 'utf8')
        .digest('hex')
        .slice(0, 12)
    ),
    { name: 'Simon James', identifier: SIMON_FIRE_ID }
  );
  assert.equal(keys.size, 2);
  assert.equal(f.torqReplyKeys([]).size, 0);
});

test('like emoji', () => {
  for (const ok of ['💪', '❤️', '🔥', '🫣', '🎉', '1️⃣', '🇵🇹', '👨‍👩‍👧', '👍🏽'])
    assert.equal(f.revLikeEmoji(ok), ok, ok);
  for (const bad of [
    'ab',
    '🔥🔥',
    '',
    ' ',
    '🔥 ',
    'a🔥',
    '\u0007🔥',
    '❤️'.repeat(9),
    5,
    null,
    undefined,
    {},
  ])
    assert.equal(f.revLikeEmoji(bad), undefined, String(bad));
});

// ---------------------------------------------------------------- likes and the shared index

test('likers', () => {
  const id = 'x9qg7nNIUHvVitklivyczL~ipHow';
  const rows = [
    { name: 'Simon James', identifier: id, size: 48, created: 1796661511185 },
    // An unlike.
    {
      name: 'Basmintree',
      identifier: id,
      size: 32,
      created: 1796681557093,
      updated: 1796681607741,
    },
    // What the node's identifier search also finds: not this like.
    {
      name: 'Juan Qortal',
      identifier: `MhNiRYdzkaP9dz-49iuX.-klivyczL~ipHow-nQDYIg1PkB4KRxM-v1`,
      size: 208,
      created: 1796700000000,
    },
    {
      name: 'Tester',
      identifier: id,
      size: 48,
      created: 10,
      updated: 1796690000000,
    },
    { name: 'Tester', identifier: id, size: 48, created: 1796680000000 },
    { name: ' ', identifier: id, size: 48, created: 1 },
  ];
  assert.deepEqual(f.likersFromRows(rows, id), [
    { name: 'Tester', at: 1796690000000 },
    { name: 'Simon James', at: 1796661511185 },
  ]);
  assert.equal(f.likersFromRows(rows).length, 3);
  assert.ok(
    f.isGoneRow({ size: 32 }) &&
      f.isGoneRow({ size: 0 }) &&
      !f.isGoneRow({ size: 33 })
  );
});

test('the shared index', () => {
  const likeRows = [
    {
      name: 'VIPcrypto',
      identifier: 'x9qg7nNIUHvVit7kf6Othzpz~dvA',
      size: 48,
      created: 1791582150070,
    },
    {
      name: 'Simon James',
      identifier: 'x9qg7nNIUHvVitaH6Y4lBSHY13uC',
      size: 48,
      created: 1795974331936,
    },
    {
      name: 'VIPcrypto',
      identifier: 'x9qg7nNIUHvVitaH6Y4lBSHY13uC',
      size: 48,
      created: 1795906807301,
    },
    {
      name: 'Basmintree',
      identifier: 'x9qg7nNIUHvVitklivyczL~ipHow',
      size: 32,
      created: 1796681557093,
      updated: 1796681607741,
    },
    {
      name: 'Odd',
      identifier: 'x9qg7nNIUHvVit7kf6Othzpz~dvAx',
      size: 48,
      created: 1,
    },
  ];
  const replyRows = [
    {
      name: 'Juan Qortal',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-vDAnR8jz~CyH6w-uQxwXAjILZw8dey-v1',
      size: 480,
      created: 1796944117980,
    },
    {
      name: 'Simon James',
      identifier: SIMON_FIRE_ID,
      size: 192,
      created: 1796942854155,
    },
    {
      name: 'Simon James',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-vDAnR8jz~CyH6w-U5x9mBC851pGrNo-v1',
      size: 208,
      created: 1796942849274,
    },
    {
      name: 'Simon James',
      identifier: SIMON_FIRE_ID,
      size: 192,
      created: 1796942854155,
    },
    {
      name: 'Contraband Joe',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-9n5O2jTcyjb1Fm-YEkzFJvoSvyWoDi-v1',
      size: 32,
      created: 1791495151201,
      updated: 1791495298530,
    },
    {
      name: 'Juan Qortal',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-WDL9XCnuI1HpMM-T0hKQqrLsonATQ3-v1',
      size: 208,
      created: 1796766903543,
    },
  ];
  const ix = f.buildRevEngagement(likeRows, replyRows, {
    at: 5,
    since: 1,
    complete: true,
  });
  assert.deepEqual(ix.likes, {
    '7kf6Othzpz~dvA': [{ name: 'VIPcrypto', at: 1791582150070 }],
    aH6Y4lBSHY13uC: [
      { name: 'Simon James', at: 1795974331936 },
      { name: 'VIPcrypto', at: 1795906807301 },
    ],
  });
  assert.deepEqual(Object.keys(ix.replies).sort(), [
    'WDL9XCnuI1HpMM',
    'vDAnR8jz~CyH6w',
  ]);
  assert.equal(ix.replies[f.revKey(JUAN_REV)].length, 3);
  assert.equal(ix.replies[f.revKey(QORT_REV)].length, 1);
  assert.equal(ix.replies['9n5O2jTcyjb1Fm'], undefined);
  assert.equal(ix.at, 5);
  assert.equal(ix.complete, true);
});

// ---------------------------------------------------------------- the approval queue

/** localStorage as a test sees it; `blocked` makes every write fail. */
const store = new Map();
let blocked = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (blocked) throw new Error('QuotaExceededError');
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
};
const kept = () => JSON.parse(store.get(q.REV_PENDING_KEY) ?? 'null');
const rev = (n, name = 'Juan Qortal') => ({
  name,
  identifier: `MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-${String(n).padStart(15, 'A')}-v1`,
});
const quiet = {
  isDecline: (e) => /declin|cancel/i.test(String(e?.message ?? e)),
};

test('queued likes, per name', () => {
  const me = 'Liker One';
  const a = rev(1);
  assert.equal(q.queueRevLike(me, { ...a, likeEmoji: '💪' }, 1000), true);
  assert.equal(q.queueRevLike(me, a, 2000), false);
  assert.equal(
    q.queueRevLike(me, { name: 'Juan Qortal', identifier: 'not-a-rev-id' }),
    false
  );
  assert.deepEqual(kept()[me], {
    likes: {
      [a.identifier]: { revName: 'Juan Qortal', at: 1000, emoji: '💪' },
    },
    reactions: [],
  });
  assert.equal(q.queueRevLike(me, { ...rev(2), likeEmoji: 'ab' }, 1500), true);
  assert.deepEqual(kept()[me].likes[rev(2).identifier], {
    revName: 'Juan Qortal',
    at: 1500,
  });
  assert.equal(q.pendingCount(q.pendingOf(me)), 2);
  assert.equal(q.pendingCount(q.pendingOf('Someone Else')), 0);
  assert.equal(q.pendingOf(me), q.pendingOf(me));
  assert.deepEqual(q.pendingNames(), [me]);
  assert.equal(q.unqueueRevLike(me, a.identifier), true);
  assert.equal(q.unqueueRevLike(me, a.identifier), false);
  assert.equal(q.unqueueRevLike(me, rev(2).identifier), true);
  assert.equal(store.has(q.REV_PENDING_KEY), false);
  assert.equal(q.pendingCount(q.pendingOf(me)), 0);
});

test('queued reactions keep their identifier', () => {
  const me = 'Reactor';
  const r = q.queueRevReaction(me, juanRev, '🔥', 5000);
  assert.match(r.id, /^5000-\d+$/);
  assert.match(
    r.identifier,
    /^MhNiRYdzkaP9dz-49iuX\.-vDAnR8jz~CyH6w-[0-9A-Za-z]{15}-v1$/
  );
  assert.deepEqual(kept()[me].reactions, [
    {
      id: r.id,
      identifier: r.identifier,
      revIdentifier: JUAN_REV,
      revName: 'Juan Qortal',
      emoji: '🔥',
      at: 5000,
    },
  ]);
  const r2 = q.queueRevReaction(me, juanRev, '💯', 5000);
  assert.notEqual(r2.id, r.id);
  assert.notEqual(r2.identifier, r.identifier);
  assert.throws(() => q.queueRevReaction(me, juanRev, '🤡'), /cannot be sent/);
  assert.throws(
    () =>
      q.queueRevReaction(
        me,
        { name: 'Juan Qortal', identifier: 'not-a-rev-id' },
        '🔥'
      ),
    /cannot be sent/
  );
  assert.throws(
    () => q.queueRevReaction(' Spaced ', juanRev, '🔥'),
    /cannot be shown in Torq/
  );
  assert.equal(q.takeBackRevReaction(me, r.id), true);
  assert.equal(q.takeBackRevReaction(me, r.id), false);
  assert.deepEqual(
    q.pendingOf(me).reactions.map((x) => x.id),
    [r2.id]
  );
  q.discardRevPending(me);
  assert.equal(q.pendingCount(q.pendingOf(me)), 0);
  assert.equal(store.has(q.REV_PENDING_KEY), false);
});

test('queued while the viewer was open', () => {
  const me = 'Visitor';
  assert.equal(q.consumeQueuedThisVisit(me), false);
  q.queueRevLike(me, rev(3), 1);
  assert.equal(q.consumeQueuedThisVisit(me), true);
  assert.equal(q.consumeQueuedThisVisit(me), false);
  const r = q.queueRevReaction(me, rev(3), '😂', 2);
  q.takeBackRevReaction(me, r.id);
  q.unqueueRevLike(me, rev(3).identifier);
  // Taken back before the viewer closed: nothing to show.
  assert.equal(q.consumeQueuedThisVisit(me), false);
  assert.equal(q.consumeQueuedThisVisit(null), false);
});

test('queued under two names while the viewer was open', () => {
  q.consumeQueuedNames();
  q.queueRevLike('First', rev(4), 1);
  q.queueRevReaction('Second', rev(4), '🔥', 2);
  const r = q.queueRevReaction('Third', rev(4), '😂', 3);
  // Taken back before the viewer closed: that name has nothing to save.
  q.takeBackRevReaction('Third', r.id);
  assert.deepEqual(q.consumeQueuedNames().sort(), ['First', 'Second']);
  assert.deepEqual(q.consumeQueuedNames(), []);
  assert.equal(q.consumeQueuedThisVisit('First'), false);
  q.discardRevPending('First');
  q.discardRevPending('Second');
});

test('one batch: the likes, then the reactions', () => {
  const me = 'Batcher';
  q.queueRevLike(me, simonRev, 100);
  const r = q.queueRevReaction(me, juanRev, '🔥', 1796942850523);
  const b = q.buildRevPendingBatch(me, q.pendingOf(me));
  assert.equal(b.resources.length, 2);
  assert.deepEqual(b.resources[0], {
    name: me,
    service: 'DOCUMENT',
    identifier: 'x9qg7nNIUHvVit7kf6Othzpz~dvA',
    data64: f.LIKED64,
  });
  assert.deepEqual(b.resources[1], {
    name: me,
    service: 'DOCUMENT',
    identifier: r.identifier,
    data64: f.utf8Base64(SIMON_FIRE.replace('"Simon James"', `"${me}"`)),
    title: 'Rev reply',
    description:
      '~rplyFd~z9Z6voPE6zj~,~rvMhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-UCLIY03CtRLDUBQ-v1~',
  });
  // The reaction's time is when it was tapped.
  assert.equal(
    JSON.parse(fromBase64(b.resources[1].data64)).createdAt,
    1796942850523
  );
  assert.deepEqual(b.likes, [
    {
      revIdentifier: SIMON_REV,
      identifier: 'x9qg7nNIUHvVit7kf6Othzpz~dvA',
      pending: { revName: 'Simon James', at: 100 },
    },
  ]);
  assert.equal(b.reactions[0].reply.identifier, r.identifier);
  // Built again (a retry), it is the same request.
  assert.deepEqual(q.buildRevPendingBatch(me, q.pendingOf(me)), b);
  q.discardRevPending(me);
});

test('saving: what was saved leaves, what changed meanwhile stays', async () => {
  const me = 'Saver';
  q.queueRevLike(me, rev(10), 1);
  q.queueRevLike(me, rev(11), 2);
  const r1 = q.queueRevReaction(me, rev(10), '👏', 3);
  let release;
  const sent = [];
  let saved;
  const job = q.flushRevPending(me, {
    ...quiet,
    publish: (resources) => {
      sent.push(resources);
      return new Promise((res) => (release = res));
    },
    onSaved: (b) => (saved = b),
  });
  assert.equal(q.revPendingSaving(me), true);
  // Asking again while it runs joins it.
  assert.equal(
    q.flushRevPending(me, {
      ...quiet,
      publish: () => assert.fail('a second publish'),
    }),
    job
  );
  // Meanwhile: what is being saved cannot be taken back (it would be published anyway), and
  // what is new waits for the next save.
  assert.equal(q.unqueueRevLike(me, rev(11).identifier), false);
  assert.equal(q.takeBackRevReaction(me, r1.id), false);
  assert.equal(q.discardRevPending(me), false);
  assert.equal(q.queueRevLike(me, rev(11), 5), false);
  assert.equal(q.pendingCount(q.pendingOf(me)), 3);
  const r2 = q.queueRevReaction(me, rev(11), '😮', 4);
  q.queueRevLike(me, rev(12), 6);
  release();
  assert.deepEqual(await job, { result: 'saved' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 3);
  assert.deepEqual(
    saved.reactions.map((x) => x.pending.id),
    [r1.id]
  );
  assert.equal(q.revPendingSaving(me), false);
  const left = q.pendingOf(me);
  assert.deepEqual(Object.keys(left.likes), [rev(12).identifier]);
  assert.deepEqual(
    left.reactions.map((x) => x.id),
    [r2.id]
  );
  // Once saved, they can be taken back again.
  assert.equal(q.takeBackRevReaction(me, r2.id), true);
  assert.equal(q.discardRevPending(me), true);
  assert.deepEqual(
    await q.flushRevPending(me, {
      ...quiet,
      publish: () => assert.fail('nothing to publish'),
    }),
    { result: 'nothing' }
  );
});

test('declined, failed or no answer: everything waits, and a retry sends the same', async () => {
  const me = 'Waiter';
  q.queueRevLike(me, rev(20), 1);
  q.queueRevReaction(me, rev(21), '😍', 2);
  const before = q.pendingOf(me);
  const sent = [];
  const declined = await q.flushRevPending(me, {
    ...quiet,
    publish: (r) => (
      sent.push(r),
      Promise.reject(new Error('User declined request'))
    ),
  });
  assert.equal(declined.result, 'declined');
  const failed = await q.flushRevPending(me, {
    ...quiet,
    publish: (r) => (
      sent.push(r),
      Promise.reject(new Error('The node did not answer.'))
    ),
  });
  assert.equal(failed.result, 'failed');
  assert.match(failed.error.message, /did not answer/);
  const slow = await q.flushRevPending(me, {
    ...quiet,
    timeoutMs: 20,
    timeoutMessage: 'No answer from Qortal Hub. Try again.',
    publish: (r) => (sent.push(r), new Promise(() => {})),
  });
  assert.equal(slow.result, 'failed');
  assert.equal(slow.error.message, 'No answer from Qortal Hub. Try again.');
  assert.deepEqual(q.pendingOf(me), before);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], sent[0]);
  assert.deepEqual(sent[2], sent[0]);
  assert.deepEqual(
    await q.flushRevPending(me, { ...quiet, publish: async () => ({}) }),
    { result: 'saved' }
  );
  assert.equal(q.pendingCount(q.pendingOf(me)), 0);
});

test('what is kept is checked when read', () => {
  const I = 'MhNiRYdzkaP9dz-49iuX.-vDAnR8jz~CyH6w-abcdefghijklmno-v1';
  const J2 = 'MhNiRYdzkaP9dz-49iuX.-vDAnR8jz~CyH6w-pqrstuvwxyzABCD-v1';
  const ok = {
    id: 'a',
    identifier: I,
    revIdentifier: JUAN_REV,
    revName: 'Juan Qortal',
    emoji: '🔥',
    at: 9,
  };
  store.set(
    q.REV_PENDING_KEY,
    JSON.stringify({
      Good: {
        likes: {
          [SIMON_REV]: { revName: 'Simon James', at: 7, emoji: 'not one' },
          bad: { at: 1 },
          'not-a-rev-id': { revName: 'Simon James', at: 8 },
        },
        reactions: [
          ok,
          // The same queue id again.
          { ...ok, identifier: J2 },
          { ...ok, id: 'b', identifier: undefined },
          null,
          // Not a reply identifier of this Rev, or not a Rev at all.
          { ...ok, id: 'c', identifier: 'qtube_vid_mine_abc_metadata' },
          { ...ok, id: 'd', identifier: f.newRevReplyId(SIMON_REV) },
          { ...ok, id: 'e', revIdentifier: 'not-a-rev-id' },
          // Not one of Torq's quick reactions.
          { ...ok, id: 'f', identifier: J2, emoji: 'any text at all' },
          { ...ok, id: 'g', identifier: J2, emoji: '🤡' },
          // A Rev name Torq does not show.
          { ...ok, id: 'h', identifier: J2, revName: ' Juan Qortal' },
          { ...ok, id: 'i', identifier: J2, at: '9' },
        ],
      },
      // A name Torq does not show: its likes stay, its reactions do not.
      ' Spaced ': {
        likes: { [SIMON_REV]: { revName: 'Simon James', at: 7 } },
        reactions: [ok],
      },
      Empty: { likes: {}, reactions: [] },
      Broken: 'x',
    })
  );
  assert.deepEqual(q.pendingOf('Good'), {
    likes: { [SIMON_REV]: { revName: 'Simon James', at: 7 } },
    reactions: [ok],
  });
  assert.deepEqual(q.pendingOf(' Spaced '), {
    likes: { [SIMON_REV]: { revName: 'Simon James', at: 7 } },
    reactions: [],
  });
  assert.deepEqual(q.pendingNames(), ['Good', ' Spaced ']);
  // A batch is made of Rev likes and quick reactions to Revs only, even from a set given as is.
  const b = q.buildRevPendingBatch('Good', {
    likes: {
      'not-a-rev-id': { revName: 'x', at: 1 },
      [SIMON_REV]: { revName: 'Simon James', at: 7 },
    },
    reactions: [
      { ...ok, id: 'c', identifier: 'qtube_vid_mine_abc_metadata' },
      { ...ok, id: 'f', emoji: 'any text at all' },
      ok,
    ],
  });
  assert.deepEqual(
    b.resources.map((r) => r.identifier),
    ['x9qg7nNIUHvVit7kf6Othzpz~dvA', I]
  );
  assert.equal(
    q.buildRevPendingBatch(' Spaced ', { likes: {}, reactions: [ok] }).resources
      .length,
    0
  );
  store.set(q.REV_PENDING_KEY, '{not json');
  assert.equal(q.pendingCount(q.pendingOf('Fresh')), 0);
  assert.deepEqual(q.pendingNames(), []);
  store.delete(q.REV_PENDING_KEY);
});

test('storage that refuses writes: the queue lasts until reload', () => {
  const me = 'Blocked';
  blocked = true;
  try {
    assert.equal(q.queueRevLike(me, rev(30), 1), true);
    assert.equal(q.pendingCount(q.pendingOf(me)), 1);
    assert.equal(store.has(q.REV_PENDING_KEY), false);
  } finally {
    blocked = false;
  }
  // The next write goes to storage again, with what was kept meanwhile.
  q.queueRevLike(me, rev(31), 2);
  assert.deepEqual(
    Object.keys(kept()[me].likes).sort(),
    [rev(30).identifier, rev(31).identifier].sort()
  );
  q.discardRevPending(me);
  assert.equal(store.has(q.REV_PENDING_KEY), false);
});

// ---------------------------------------------------------------- what this device adds

test('likes made here, over what the node lists', () => {
  const node = [
    { name: 'VIPcrypto', at: 100 },
    { name: 'Simon James', at: 300 },
  ];
  // Nothing changed here: the node's list, newest first.
  assert.deepEqual(f.overlayLikers(node, []), [
    { name: 'Simon James', at: 300 },
    { name: 'VIPcrypto', at: 100 },
  ]);
  // A like sent from here before the node lists it.
  assert.deepEqual(
    f
      .overlayLikers(node, [{ name: 'Mahakasa', on: true, at: 400 }])
      .map((l) => l.name),
    ['Mahakasa', 'Simon James', 'VIPcrypto']
  );
  // Already listed (any case): counted once, at the node's time.
  assert.deepEqual(
    f.overlayLikers(node, [{ name: 'vipcrypto', on: true, at: 500 }]),
    [
      { name: 'Simon James', at: 300 },
      { name: 'VIPcrypto', at: 100 },
    ]
  );
  // An unlike sent from here takes out an older like...
  assert.deepEqual(
    f
      .overlayLikers(node, [{ name: 'Simon James', on: false, at: 350 }])
      .map((l) => l.name),
    ['VIPcrypto']
  );
  // ...but not a newer one (liked again elsewhere after it).
  assert.equal(
    f.overlayLikers(node, [{ name: 'Simon James', on: false, at: 200 }]).length,
    2
  );
  // Being saved, or waiting for approval: always wins.
  assert.equal(
    f.overlayLikers(node, [
      { name: 'Simon James', on: false, at: 200, force: true },
    ]).length,
    1
  );
  // In order: liked, then unliked here.
  assert.equal(
    f.overlayLikers(
      [],
      [
        { name: 'Mahakasa', on: true, at: 1 },
        { name: 'Mahakasa', on: false, at: 2 },
      ]
    ).length,
    0
  );
  // The node's list is not changed.
  assert.equal(node.length, 2);
});

test('replies as they show', () => {
  const r = (identifier, createdAt) => ({ identifier, createdAt });
  const merged = f.mergeRevReplies({
    waiting: [r('w1', 50), r('w2', 60)],
    sending: [r('s1', 10)],
    listed: [r('a', 300), r('b', 100), r('c', 0), r('d', 200), r('s1', 10)],
    sent: [r('e', 400), r('a', 300)],
    deleted: new Set(['d']),
  });
  // Waiting first, then being sent, then the rest newest first (once each, nothing deleted;
  // no time: last).
  assert.deepEqual(
    merged.map((x) => x.identifier),
    ['w2', 'w1', 's1', 'e', 'a', 'b', 'c']
  );
  // The same time: a fixed order.
  assert.deepEqual(
    f
      .mergeRevReplies({
        waiting: [],
        sending: [],
        listed: [r('y', 5), r('x', 5)],
        sent: [],
        deleted: new Set(),
      })
      .map((x) => x.identifier),
    ['x', 'y']
  );
});

test('reply counts before the list is read', () => {
  assert.equal(
    f.countRevReplies({
      listed: ['a', 'b', 'c'],
      sent: ['c', 'd'],
      deleted: new Set(['b', 'x']),
      waiting: 2,
      tqc1: 1,
    }),
    // a, c, d; two reactions waiting; one tqc1 comment
    6
  );
  assert.equal(
    f.countRevReplies({
      listed: [],
      sent: [],
      deleted: new Set(),
      waiting: 0,
      tqc1: 0,
    }),
    0
  );
});

// ---------------------------------------------------------------- answers to replies

const HEAD = `~rply${reference('Simon James', 14)}~,~rv${SIMON_REV}~`;
const mark = (tag, name) => `,~${tag}${reference(name, 14)}~`;

test('an answer to a reply names it last in its body, and in its description', () => {
  const to = { name: 'Juan Qortal', identifier: JUAN_REPLY_ID };
  const r = f.revReplyResource('Ann', simonRev, 'Right!', 'x-1', 5, to);
  const body = JSON.parse(fromBase64(r.resource.data64));
  assert.deepEqual(Object.keys(body), [
    'version',
    'name',
    'revName',
    'revIdentifier',
    'text',
    'createdAt',
    'replyTo',
  ]);
  assert.deepEqual(body.replyTo, to);
  assert.deepEqual(r.reply.replyTo, to);
  assert.equal(r.resource.description, HEAD + mark('rto', 'Juan Qortal'));
  // Read back, as sent; not when it answers itself, or names nothing.
  const raw = fromBase64(r.resource.data64);
  const read = (id, text = raw) =>
    f.readRevReplyBody(text, { name: 'Ann', identifier: id }, simonRev);
  assert.deepEqual(read('x-1').replyTo, to);
  assert.equal('replyTo' in read(JUAN_REPLY_ID), false);
  for (const bad of ['x', 7, {}, { name: 'Juan Qortal' }, { ...to, name: '' }])
    assert.equal(
      'replyTo' in read('x-1', JSON.stringify({ ...body, replyTo: bad })),
      false
    );
});

test('a reply to the Rev reads as before', () => {
  const r = f.revReplyResource('Ann', simonRev, 'Right!', 'x-1', 5);
  assert.equal(r.resource.description, HEAD);
  assert.equal('replyTo' in r.reply, false);
  assert.equal('replyTo' in JSON.parse(fromBase64(r.resource.data64)), false);
});

test('the people a reply concerns are told once, while they fit', () => {
  const told = (text, name, replyTo) =>
    f
      .revReplyDescription(simonRev, { name, text, replyTo })
      .slice(HEAD.length);
  // Not its writer, nor the publisher (told already), nor who it answers twice.
  assert.equal(told('@Ann @{simon james} hi', 'ann'), '');
  assert.equal(
    told('@Bob and @{Qort Darlood ΑΩ}, @bob again', 'Ann'),
    mark('@', 'Bob') + mark('@', 'Qort Darlood ΑΩ')
  );
  const to = { name: 'Bob', identifier: 'x-9' };
  assert.equal(
    told('@Bob look @Cy', 'Ann', to),
    mark('rto', 'Bob') + mark('@', 'Cy')
  );
  // An answer to the publisher's own reply, or to one's own: nothing more.
  assert.equal(told('ok', 'Ann', { ...to, name: 'Simon James' }), '');
  assert.equal(told('ok', 'Ann', { ...to, name: 'ANN' }), '');
  // An address in the middle of a word names nobody.
  assert.equal(told('me@example or @a.b', 'Ann'), '');
  const many = Array.from({ length: 12 }, (_, i) => `@user${i}`).join(' ');
  const all = f.revReplyDescription(simonRev, { name: 'Ann', text: many });
  assert.ok(new TextEncoder().encode(all).length <= 240);
  assert.ok(
    new TextEncoder().encode(all + mark('@', 'user9')).length > 240,
    'as many as fit'
  );
  assert.ok(all.startsWith(HEAD + mark('@', 'user0') + mark('@', 'user1')));
});

const reply = (identifier, createdAt, replyTo) => ({
  name: `by ${identifier}`,
  identifier,
  createdAt,
  ...(replyTo && { replyTo: { name: `by ${replyTo}`, identifier: replyTo } }),
});
const drawn = (list) =>
  threadRevReplies(list).map(
    ({ reply: r, depth, to }) =>
      `${depth ? '  ' : ''}${r.identifier}${to ? ` > ${to}` : ''}`
  );

test('conversations: the first on top, answers under where they began', () => {
  assert.deepEqual(
    drawn([
      reply('d', 40, 'b'),
      reply('c', 30),
      reply('b', 20, 'a'),
      reply('e', 50, 'c'),
      reply('a', 10),
    ]),
    ['a', '  b > by a', '  d > by b', 'c', '  e > by c']
  );
});

test('conversations: an answer to a missing reply stays, and says to whom', () => {
  assert.deepEqual(drawn([reply('b', 20, 'gone'), reply('a', 30)]), [
    'b > by gone',
    'a',
  ]);
});

test('conversations: answers in a ring are all there, the same time keeps its order', () => {
  assert.deepEqual(
    drawn([reply('a', 1, 'b'), reply('b', 2, 'a'), reply('c', 3, 'a')]).sort(),
    ['a > by b', 'b > by a', 'c > by a']
  );
  assert.deepEqual(drawn([reply('y', 5), reply('x', 5)]), ['y', 'x']);
  assert.deepEqual(threadRevReplies([]), []);
});
