// Checks src/qt/lib/notifyRules.ts (what a row means for the signed-in account, and what is read)
// and src/qt/lib/torqKeys.ts, with rows as the node lists them: likes, Super Likes, comments,
// replies (to comments, Super Likes and Rev replies), mentions, and Rev likes and replies.
// Run: node --experimental-strip-types --no-warnings --test scripts/*.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as r from '../src/qt/lib/notifyRules.ts';
import { revKey } from '../src/qt/lib/revSocialFormat.ts';
import {
  REV_LIKE_PREFIX,
  REV_REPLY_PREFIX,
  torqHash,
} from '../src/qt/lib/torqKeys.ts';
import {
  nameKey,
  olderCommentKey,
  qdnSubject,
  threadKey,
} from '../src/qt/lib/tqc1.ts';

const hash = (x, n = 20) =>
  createHash('sha256')
    .update(x)
    .digest('base64')
    .replace(/\+/g, '.')
    .replace(/\//g, '~')
    .replace(/_/g, '!')
    .replace(/=+$/, '')
    .slice(0, n);
const NOW = Date.UTC(2026, 11, 12, 15, 0, 0);
const H = 3_600_000;
const DAY = 24 * H;

// Simon James's "Q-Tube walkthrough" and WINNER's video, keyed as channelStats.videoKeys does.
const WALK = 'qtube_vid_q-tube-walkthrough-q-tube-30-t_q42kVN_metadata';
const WIN = 'qtube_vid_the-currency-of-experience-liv_znu1zc_metadata';
const keyed = (name, id, created) => ({
  name,
  keyed: {
    id,
    created,
    like: hash(id + name),
    superlikes: [`qtube_superlike_${hash(id)}`],
    threads: [
      `qc_v1_qtube_${hash(id)}_`,
      `tqc1-${threadKey(qdnSubject('DOCUMENT', name, id))}-`,
    ],
  },
});
const REV_PHOTO = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-UCLIY03CtRLDUBQ-v1';
const REV_VIDEO = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-6JFVncgYZdZX7yb-v1';
// Juan Qortal's Rev (spec 1.3: its like is x9qg7nNIUHvVitaH6Y4lBSHY13uC); WINNER replied under it.
const REV_JUAN = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-v8TOT3WMgiXIiwV-v1';
const MY_REPLY = 'MhNiRYdzkaP9dz-49iuX.-aH6Y4lBSHY13uC-WinReply0000001-v1';
const lists = {
  names: ['Simon James', 'WINNER'],
  videos: [
    keyed('Simon James', WALK, 1796900000000),
    keyed('WINNER', WIN, 1796800000000),
  ],
  playlists: [],
  revs: [
    {
      service: 'DOCUMENT',
      name: 'Simon James',
      identifier: REV_VIDEO,
      size: 900,
      created: 1796000000000,
      metadata: { description: 'rv1;v;12000' },
    },
    {
      service: 'DOCUMENT',
      name: 'Simon James',
      identifier: REV_PHOTO,
      size: 900,
      created: 1796100000000,
      metadata: { description: 'rv1;i;0' },
    },
  ],
  blog: [
    {
      service: 'BLOG_COMMENT',
      name: 'Simon James',
      identifier: 'qtube_superlike_nUZsfSuDHoG.Q9zC0uaf_2rZ3A5G',
      size: 800,
      created: 1796842216478,
    },
    {
      service: 'BLOG_COMMENT',
      name: 'WINNER',
      identifier: 'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_reply_rZ3A5G_wLmM9ll',
      size: 128,
      created: 1796884022651,
    },
  ],
  tqc1: [
    {
      service: 'COMMENT',
      name: 'Simon James',
      identifier: 'tqc1-4aee8ea09e628368-0-xz8xlmk2htx3',
      size: 64,
      created: 1797021247071,
    },
  ],
  revReplies: [
    {
      service: 'DOCUMENT',
      name: 'winner',
      identifier: MY_REPLY,
      size: 208,
      created: NOW - 3 * H,
    },
    // Deleted (published again as "D"), and not a reply identifier at all.
    {
      service: 'DOCUMENT',
      name: 'WINNER',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-WinDeleted00001-v1',
      size: 32,
      created: NOW - 4 * H,
    },
    {
      service: 'DOCUMENT',
      name: 'WINNER',
      identifier: 'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-short-v1',
      size: 200,
      created: NOW - 4 * H,
    },
  ],
};
const keys = r.buildMyKeys(lists);
const mine = (n) => ['simon james', 'winner'].includes(n.toLowerCase());
const row = (service, name, identifier, extra = {}) => ({
  service,
  name,
  identifier,
  size: 100,
  created: NOW - H,
  ...extra,
});
const tq = (name, identifier, description, extra) =>
  row('COMMENT', name, identifier, {
    metadata: description ? { description } : undefined,
    ...extra,
  });

test('Torq hashes', () => {
  assert.equal(torqHash('like', 14), REV_LIKE_PREFIX);
  assert.equal(torqHash('quitter', 14), 'MhNiRYdzkaP9dz');
  assert.equal(torqHash('REV_REPLY', 6), '49iuX.');
  assert.equal(REV_REPLY_PREFIX, 'MhNiRYdzkaP9dz-49iuX.-');
  assert.equal(torqHash(REV_VIDEO, 14), '7kf6Othzpz~dvA');
  assert.equal(torqHash(REV_PHOTO, 14), 'vDAnR8jz~CyH6w');
  assert.equal(torqHash('Simon James', 14), 'E6RV9h4sEBgqi~');
  assert.notEqual(torqHash('juan qortal', 14), torqHash('Juan Qortal', 14));
  assert.equal(torqHash('Qort Darlood ΑΩ', 14), 'CAfso7ktgsew~1');
});

test('the account keys match the node', () => {
  assert.equal(
    threadKey(qdnSubject('DOCUMENT', 'Simon James', WALK)),
    '950e1af06ce95076'
  );
  assert.equal(hash(WALK), 'P8YsU8cJz25Ud64daLNa');
  assert.ok(keys.likes.has('tsu2IQe3l1C5OU1gVnra'));
  assert.equal(keys.revs.get('7kf6Othzpz~dvA').video, true);
  assert.equal(keys.revs.get('7kf6Othzpz~dvA').durationMs, 12000);
  assert.equal(keys.revs.get('vDAnR8jz~CyH6w').video, false);
  assert.equal(keys.nameKeys.get(nameKey('winner')), 'WINNER');
  assert.equal(keys.myOlderKeys.get('8fc4da4b1ae2').to, 'WINNER');
  assert.equal(
    keys.myOlderTails.get('qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_|rZ3A5G').superlike,
    true
  );
  assert.equal(keys.myComments.get('xz8xlmk2htx3').S, '4aee8ea09e628368');
  assert.ok(keys.newest >= 1797021247071);
  // The account's Rev replies: by the Rev they are under, and by the key a tqc1 answer has.
  assert.equal(torqHash(REV_JUAN, 14), 'aH6Y4lBSHY13uC');
  assert.deepEqual(keys.revReplies.get('aH6Y4lBSHY13uC'), [
    { to: 'WINNER', identifier: MY_REPLY, created: NOW - 3 * H },
  ]);
  assert.equal(keys.revReplies.size, 1);
  const own = keys.myOlderKeys.get(
    olderCommentKey('DOCUMENT', 'WINNER', MY_REPLY)
  );
  assert.equal(own.to, 'WINNER');
  assert.equal(own.revReply, true);
  assert.ok(keys.made.includes(NOW - 3 * H));
});

test('likes', () => {
  const c = r.classify(
    'likes',
    row('CHAIN_COMMENT', 'GiseleH', 'tsu2IQe3l1C5OU1gVnra', { size: 48 }),
    keys,
    mine
  );
  assert.equal(c.kind, 'like');
  assert.equal(c.body, 'like');
  assert.equal(c.to, 'Simon James');
  assert.equal(c.on.identifier, WALK);
  assert.equal(
    r.classify(
      'likes',
      row('CHAIN_COMMENT', 'GiseleH', 'tsu2IQe3l1C5OU1gVnrX'),
      keys,
      mine
    ),
    null
  );
  // Liked from another of the account's names: never.
  assert.equal(
    r.classify(
      'likes',
      row('CHAIN_COMMENT', 'winner', 'tsu2IQe3l1C5OU1gVnra'),
      keys,
      mine
    ),
    null
  );
});

test('Rev likes', () => {
  const like = (size, id = REV_LIKE_PREFIX + '7kf6Othzpz~dvA') =>
    r.classify(
      'revLikes',
      row('DOCUMENT', 'VIPcrypto', id, { size }),
      keys,
      mine
    );
  const c = like(48);
  assert.equal(c.kind, 'like');
  assert.equal(c.on.type, 'rev');
  assert.equal(c.body, undefined);
  assert.equal(like(32), 'skip');
  assert.equal(like(48, REV_LIKE_PREFIX + 'klivyczL~ipHow'), null);
});

test("Rev replies on the account's Revs", () => {
  const id = 'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1';
  const juan = row('DOCUMENT', 'Juan Qortal', id, { size: 208 });
  const c = r.classify('revReplies', juan, keys, mine);
  assert.equal(c.kind, 'comment');
  assert.equal(c.body, 'revReply');
  assert.equal(c.on.identifier, REV_VIDEO);
  assert.equal(c.focus, id);
  assert.equal(
    r.classify('revReplies', { ...juan, size: 32 }, keys, mine),
    'skip'
  );
  // Not a reply identifier (no 15-character tail), or under a Rev that is no one's here.
  assert.equal(
    r.classify(
      'revReplies',
      row(
        'DOCUMENT',
        'Juan Qortal',
        'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-x-v1'
      ),
      keys,
      mine
    ),
    null
  );
  assert.equal(
    r.classify(
      'revReplies',
      row(
        'DOCUMENT',
        'Juan Qortal',
        'MhNiRYdzkaP9dz-49iuX.-klivyczL~ipHow-nQDYIg1PkB4KRxM-v1'
      ),
      keys,
      mine
    ),
    null
  );
  // The body, read as Torq reads it (Juan's real reply).
  const body = {
    version: 1,
    name: 'Juan Qortal',
    revName: 'Simon James',
    revIdentifier: REV_VIDEO,
    text: "what's up boy",
    createdAt: 1792022749205,
  };
  const said = r.settleRevReply(JSON.stringify(body), juan, keys);
  assert.equal(said.kind, 'comment');
  assert.equal(said.to, 'Simon James');
  assert.equal(said.text, "what's up boy");
  assert.equal(said.on.identifier, REV_VIDEO);
  const no = (b, w = juan) =>
    assert.equal(r.settleRevReply(JSON.stringify(b), w, keys), null);
  no({ ...body, revName: 'simon james' });
  no({ ...body, revIdentifier: REV_PHOTO });
  no(body, { ...juan, name: 'Someone Else' });
  no({ ...body, text: ' \u202e ' });
  no({ ...body, version: 2 });
  assert.equal(r.settleRevReply('D', juan, keys), null);
  assert.equal(r.settleRevReply(null, juan, keys), null);
  // Torq's cleaning: line ends, direction marks, 300 characters.
  assert.equal(
    r.settleRevReply(
      JSON.stringify({ ...body, text: 'a\r\nb\u202ec' + 'x'.repeat(400) }),
      juan,
      keys
    ).text.length,
    300
  );
});

test("answers to the account's Rev replies", () => {
  const key = 'aH6Y4lBSHY13uC';
  const id = (tail) => `MhNiRYdzkaP9dz-49iuX.-${key}-${tail}-v1`;
  const body = (name, text, extra = {}) =>
    JSON.stringify({
      version: 1,
      name,
      revName: 'Juan Qortal',
      revIdentifier: REV_JUAN,
      text,
      createdAt: NOW - H,
      ...extra,
    });
  const ana = row('DOCUMENT', 'Ana Test', id('AnaAnswer000001'));
  // Under someone else's Rev the account replied to: a reply, decided by the body.
  const c = r.classify('revReplies', ana, keys, mine);
  assert.equal(c.kind, 'reply');
  assert.equal(c.parent, 'revReply');
  assert.equal(c.to, 'WINNER');
  assert.equal(c.on, null);
  assert.equal(c.body, 'revReply');
  assert.equal(c.focus, ana.identifier);
  const said = r.settleRevReply(body('Ana Test', '@WINNER agreed!'), ana, keys);
  assert.deepEqual(said, {
    kind: 'reply',
    to: 'WINNER',
    parent: 'revReply',
    text: '@WINNER agreed!',
    on: {
      type: 'rev',
      service: 'DOCUMENT',
      name: 'Juan Qortal',
      identifier: REV_JUAN,
      created: 0,
    },
  });
  // Names written as Torq writes them, in any case, anywhere in the text.
  assert.equal(
    r.settleRevReply(body('Ana Test', 'so true @{winner} 🔥'), ana, keys).to,
    'WINNER'
  );
  // Not naming the account (or only inside a word or an address), or a reply made before the
  // account's own: nothing.
  for (const text of ['nice one', 'mail me at bob@WINNER', '@WINNERS ok'])
    assert.equal(r.settleRevReply(body('Ana Test', text), ana, keys), null);
  assert.equal(
    r.settleRevReply(
      body('Ana Test', '@WINNER hi'),
      { ...ana, created: NOW - 4 * H },
      keys
    ),
    null
  );
  // The body must be about the Rev its identifier is under.
  assert.equal(
    r.settleRevReply(
      body('Ana Test', '@WINNER hi', { revIdentifier: REV_VIDEO }),
      ana,
      keys
    ),
    null
  );
  assert.equal(
    r.settleRevReply(body('Ben Test', '@WINNER hi'), ana, keys),
    null
  );
  // On one of the account's Revs, an answer to the account's reply there is a reply.
  const k2 = {
    revs: keys.revs,
    revReplies: new Map([
      ['7kf6Othzpz~dvA', [{ to: 'Simon James', identifier: 'x', created: 1 }]],
    ]),
  };
  const onMine = row(
    'DOCUMENT',
    'Juan Qortal',
    'MhNiRYdzkaP9dz-49iuX.-7kf6Othzpz~dvA-nQDYIg1PkB4KRxM-v1'
  );
  const mineBody = (text) =>
    JSON.stringify({
      version: 1,
      name: 'Juan Qortal',
      revName: 'Simon James',
      revIdentifier: REV_VIDEO,
      text,
      createdAt: 1,
    });
  assert.equal(
    r.settleRevReply(mineBody('@{Simon James} thanks'), onMine, k2).kind,
    'reply'
  );
  assert.equal(
    r.settleRevReply(mineBody('thanks'), onMine, k2).kind,
    'comment'
  );
  assert.deepEqual(
    [...r.mentionedNames('@a, @{B c} and x@y @d-e_f.')],
    ['a', 'b c', 'd-e_f']
  );
  // Deleted, or by one of the account's own names: never.
  assert.equal(
    r.classify('revReplies', { ...ana, size: 32 }, keys, mine),
    'skip'
  );
  assert.equal(
    r.classify('revReplies', { ...ana, name: 'simon james' }, keys, mine),
    null
  );
  // Made before the account's own reply there: never an answer, so its body is not read.
  assert.equal(
    r.classify('revReplies', { ...ana, created: NOW - 4 * H }, keys, mine),
    null
  );
  assert.equal(
    r.classify('revReplies', { ...ana, created: NOW - 3 * H }, keys, mine).body,
    'revReply'
  );
  // A tqc1 answer to it (its parent is the reply's key, section 14 of the standard).
  const S = threadKey(qdnSubject('DOCUMENT', 'Juan Qortal', REV_JUAN));
  const P = olderCommentKey('DOCUMENT', 'WINNER', MY_REPLY);
  const t = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      `tqc1-${S}-${P}-anaanswer001`,
      `~tqc1~~r:${nameKey('WINNER')}~\nYes!`
    ),
    keys,
    mine
  );
  assert.equal(t.kind, 'reply');
  assert.equal(t.parent, 'revReply');
  assert.equal(t.to, 'WINNER');
  assert.equal(t.on, null);
  assert.equal(t.subject, S);
});

test('Super Likes', () => {
  const sl = (size) =>
    r.classify(
      'blog',
      row(
        'BLOG_COMMENT',
        'AgoristMarket',
        'qtube_superlike_P8YsU8cJz25Ud64daLNa_khC41lF',
        { size }
      ),
      keys,
      mine
    );
  const c = sl(704);
  assert.equal(c.kind, 'superlike');
  assert.equal(c.body, 'superlike');
  assert.equal(c.focus, 'qtube_superlike_P8YsU8cJz25Ud64daLNa_khC41lF');
  assert.equal(c.on.identifier, WALK);
  assert.equal(sl(64), 'skip');
  assert.equal(
    r.classify(
      'blog',
      row(
        'BLOG_COMMENT',
        'AgoristMarket',
        'qtube_superlike_r0IE53xq7I4D9ta.RC5Y_3nE2pCB'
      ),
      keys,
      mine
    ),
    null
  );
});

test('older comments and replies', () => {
  const base = r.classify(
    'blog',
    row(
      'BLOG_COMMENT',
      'Juan Qortal',
      `qc_v1_qtube_${hash(WALK)}_base_eIUGDiI`
    ),
    keys,
    mine
  );
  assert.equal(base.kind, 'comment');
  assert.equal(base.body, 'older');
  assert.equal(base.on.identifier, WALK);
  // WINNER answers Simon's Super Like on WINNER's own video: a reply for Simon (WINNER is the account too, so: not).
  assert.equal(
    r.classify(
      'blog',
      row(
        'BLOG_COMMENT',
        'WINNER',
        'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_reply_rZ3A5G_wLmM9ll'
      ),
      keys,
      mine
    ),
    null
  );
  const only = (n) => n.toLowerCase() === 'simon james';
  const rep = r.classify(
    'blog',
    row(
      'BLOG_COMMENT',
      'WINNER',
      'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_reply_rZ3A5G_wLmM9ll'
    ),
    keys,
    only
  );
  assert.equal(rep.kind, 'reply');
  assert.equal(rep.parent, 'superlike');
  assert.equal(rep.to, 'Simon James');
  assert.equal(rep.on.identifier, WIN);
  // For Simon alone, WINNER's video is not known: it is looked up when shown.
  const simon = r.buildMyKeys({
    ...lists,
    names: ['Simon James'],
    videos: lists.videos.slice(0, 1),
    blog: lists.blog.slice(0, 1),
  });
  const alone = r.classify(
    'blog',
    row(
      'BLOG_COMMENT',
      'WINNER',
      'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_reply_rZ3A5G_wLmM9ll'
    ),
    simon,
    only
  );
  assert.equal(alone.on, null);
  assert.equal(alone.older, 'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_');
  assert.deepEqual(
    r.parseOlderId('qc_v1_qtube_KiBojXLJiB0by1Lbqwrp_reply_0vEBhi_ovcKzS5'),
    { prefix: 'qc_v1_qtube_KiBojXLJiB0by1Lbqwrp_', tail: '0vEBhi' }
  );
  assert.equal(r.parseOlderId('qcomment_v1_qblog_o-Die-XA7S51_Tcn54n'), null);
});

test('tqc1 comments and replies', () => {
  const on = r.classify(
    'tqc1',
    tq(
      'Juan Qortal',
      'tqc1-950e1af06ce95076-0-8tu2dsq4pfp3',
      '~tqc1~~r:435d51c8fc0d6319~\nPlease Keep Subscreen as an option',
      { size: 80 }
    ),
    keys,
    mine
  );
  assert.equal(on.kind, 'comment');
  assert.equal(on.to, 'Simon James');
  assert.equal(on.text, 'Please Keep Subscreen as an option');
  assert.equal(on.focus, 'tqc1-950e1af06ce95076-0-8tu2dsq4pfp3');
  assert.equal(on.body, undefined);
  // An answer to the account's own comment with no description: found by P, its text from the body.
  const bare = r.classify(
    'tqc1',
    tq('igorcoin', 'tqc1-4aee8ea09e628368-xz8xlmk2htx3-eyryj9xmjbgy'),
    keys,
    mine
  );
  assert.equal(bare.kind, 'reply');
  assert.equal(bare.parent, 'comment');
  assert.equal(bare.body, 'tqc1');
  assert.equal(bare.subject, '4aee8ea09e628368');
  // Simon answers WINNER's older comment: for WINNER (when Simon is not the account).
  const forWinner = r.classify(
    'tqc1',
    tq(
      'Simon James',
      'tqc1-bb4051bd0bc311fa-8fc4da4b1ae2-9h06nu4j7okg',
      '~tqc1~~r:4221a0fc3dfbfd83~\nThe Qortal Summit! Hell Yeah.'
    ),
    keys,
    (n) => n === 'WINNER'
  );
  assert.equal(forWinner.kind, 'reply');
  assert.equal(forWinner.to, 'WINNER');
  // An answer naming the account whose parent is not known yet.
  const named = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-aaaaaaaaaaaaaaaa-bbbbbbbbbbbb-cccccccccccc',
      `~tqc1~~r:${nameKey('Simon James')}~\nhi`
    ),
    keys,
    mine
  );
  assert.equal(named.kind, 'reply');
  assert.equal(named.on, null);
  assert.equal(named.subject, 'aaaaaaaaaaaaaaaa');
  const inThread = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-950e1af06ce95076-bbbbbbbbbbbb-cccccccccccc',
      `~tqc1~~r:${nameKey('Ben Test')}~\nhi`
    ),
    keys,
    mine
  );
  assert.equal(inThread.kind, 'comment');
  assert.equal(inThread.on.identifier, WALK);
  // A comment naming the account on something not in its lists yet.
  const fresh = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-aaaaaaaaaaaaaaaa-0-cccccccccccc',
      `~tqc1~~r:${nameKey('winner')}~\nhi`
    ),
    keys,
    mine
  );
  assert.equal(fresh.kind, 'comment');
  assert.equal(fresh.to, 'WINNER');
  assert.equal(fresh.on, null);
  // Deleted, by size or by its mark.
  assert.equal(
    r.classify(
      'tqc1',
      tq('Juan Qortal', 'tqc1-950e1af06ce95076-0-8tu2dsq4pfp3', '~tqc1~~x~', {
        size: 32,
      }),
      keys,
      mine
    ),
    'skip'
  );
  assert.equal(
    r.classify(
      'tqc1',
      tq('Juan Qortal', 'tqc1-950e1af06ce95076-0-8tu2dsq4pfp3', '~tqc1~~x~', {
        size: 90,
      }),
      keys,
      mine
    ),
    'skip'
  );
  // The account's own names, any case.
  assert.equal(
    r.classify(
      'tqc1',
      tq(
        'winner',
        'tqc1-950e1af06ce95076-0-8tu2dsq4pfp3',
        '~tqc1~~r:435d51c8fc0d6319~\nx'
      ),
      keys,
      mine
    ),
    null
  );
  // A series put together has no publisher, so no ~r:, and is no one's.
  const series = threadKey('app:subscreen:subscreen_series_severance');
  assert.equal(
    r.classify(
      'tqc1',
      tq('Ana Test', `tqc1-${series}-0-cccccccccccc`, '~tqc1~\nhi'),
      keys,
      mine
    ),
    null
  );
  // A long description is cut: the preview says so.
  assert.equal(
    r.classify(
      'tqc1',
      tq(
        'Ana Test',
        'tqc1-950e1af06ce95076-0-dddddddddddd',
        '~tqc1~~r:435d51c8fc0d6319~~+~\nThe start'
      ),
      keys,
      mine
    ).text,
    'The start…'
  );
  assert.ok(r.isQtubeSubject(`DOCUMENT:simon james\n${WALK}`));
  assert.ok(r.isQtubeSubject(`DOCUMENT:simon james\n${REV_VIDEO}`));
  assert.ok(
    !r.isQtubeSubject(
      'DOCUMENT:simon james\nMhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1'
    )
  );
});

test('mentions (~@:) in any app, on any subject', () => {
  const at = (n) => `~@:${nameKey(n)}~`;
  const torqPost = 'aaaaaaaaaaaaaaaa';
  // On a Torq post (a thread the account has nothing in): a mention, its subject looked up.
  const m = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      `tqc1-${torqPost}-0-ccccccccccc1`,
      `~tqc1~~a:Torq~~r:${nameKey('Juan Qortal')}~${at('winner')}\nAsk @WINNER about it`
    ),
    keys,
    mine
  );
  assert.equal(m.kind, 'mention');
  assert.equal(m.to, 'WINNER');
  assert.equal(m.on, null);
  assert.equal(m.subject, torqPost);
  assert.equal(m.text, 'Ask @WINNER about it');
  assert.equal(m.focus, `tqc1-${torqPost}-0-ccccccccccc1`);
  // Only a name of the account's, and never by one of them.
  assert.equal(
    r.classify(
      'tqc1',
      tq(
        'Ana Test',
        `tqc1-${torqPost}-0-ccccccccccc2`,
        `~tqc1~${at('Ben Test')}\nx`
      ),
      keys,
      mine
    ),
    null
  );
  assert.equal(
    r.classify(
      'tqc1',
      tq(
        'simon james',
        `tqc1-${torqPost}-0-ccccccccccc3`,
        `~tqc1~${at('WINNER')}\nx`
      ),
      keys,
      mine
    ),
    null
  );
  // Deleted: passed over.
  assert.equal(
    r.classify(
      'tqc1',
      tq(
        'Ana Test',
        `tqc1-${torqPost}-0-ccccccccccc4`,
        `~tqc1~${at('WINNER')}~x~`
      ),
      keys,
      mine
    ),
    'skip'
  );
  // A comment on the account's own video that also names it is a comment; an answer to its
  // comment that names it is a reply (and keeps the mention, for when its thread is not Q-Tube's).
  const onMine = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-950e1af06ce95076-0-ccccccccccc5',
      `~tqc1~~r:${nameKey('Simon James')}~${at('Simon James')}\nhi`
    ),
    keys,
    mine
  );
  assert.equal(onMine.kind, 'comment');
  assert.equal(onMine.mention, 'Simon James');
  const answer = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-4aee8ea09e628368-xz8xlmk2htx3-ccccccccccc6',
      `~tqc1~~r:${nameKey('Simon James')}~${at('Simon James')}\nhi`
    ),
    keys,
    mine
  );
  assert.equal(answer.kind, 'reply');
  assert.equal(answer.mention, 'Simon James');
  // Two other people talking under the account's video, naming it: a mention on that video.
  const between = r.classify(
    'tqc1',
    tq(
      'Ana Test',
      'tqc1-950e1af06ce95076-bbbbbbbbbbbb-ccccccccccc7',
      `~tqc1~~r:${nameKey('Ben Test')}~${at('Simon James')}\nask @{Simon James}`
    ),
    keys,
    mine
  );
  assert.equal(between.kind, 'mention');
  assert.equal(between.on.identifier, WALK);
  assert.equal(between.subject, undefined);

  // Once the subject is known.
  const own = (n) => mine(n);
  const stone = {
    type: 'video',
    service: 'DOCUMENT',
    name: 'Stonecrow',
    identifier: 'qtube_vid_x_metadata',
    created: 0,
  };
  const qt = (target) => ({
    subject: 'DOCUMENT:stonecrow\nqtube_vid_x_metadata',
    target,
  });
  const torq = {
    subject:
      'DOCUMENT:juan qortal\nMhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1',
    target: null,
  };
  assert.deepEqual(r.withSubject(m, torq, own), {
    kind: 'mention',
    to: 'WINNER',
    on: null,
  });
  assert.deepEqual(r.withSubject(m, qt(stone), own), {
    kind: 'mention',
    to: 'WINNER',
    on: stone,
  });
  assert.deepEqual(r.withSubject(m, null, own), {
    kind: 'mention',
    to: 'WINNER',
    on: null,
  });
  // A comment naming the account on someone else's video: only as a mention.
  const lou = { kind: 'comment', to: 'Simon James' };
  assert.equal(r.withSubject(lou, qt(stone), own), 'skip');
  assert.deepEqual(
    r.withSubject({ ...lou, mention: 'WINNER' }, qt(stone), own),
    {
      kind: 'mention',
      to: 'WINNER',
      on: stone,
    }
  );
  // An answer to the account's comment on a Torq post: a reply that Torq opens (a mention in it
  // stays with the reply as its `mention`).
  const reply = { kind: 'reply', to: 'Simon James' };
  assert.deepEqual(r.withSubject(reply, torq, own), {
    kind: 'reply',
    to: 'Simon James',
    on: null,
  });
  assert.equal(
    r.withSubject({ ...reply, mention: 'Simon James' }, torq, own).kind,
    'reply'
  );
  // A comment on a Torq post: only on the account's own post, else only as a mention.
  assert.equal(r.withSubject(lou, torq, own), 'skip');
  assert.equal(
    r.withSubject({ ...lou, mention: 'WINNER' }, torq, own).kind,
    'mention'
  );
  const myPost = {
    subject:
      'DOCUMENT:simon james\nMhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1',
    target: null,
  };
  assert.deepEqual(r.withSubject(lou, myPost, own), {
    kind: 'comment',
    to: 'Simon James',
    on: null,
  });
  assert.deepEqual(
    r.withSubject(lou, { subject: 'name:winner', target: null }, own).kind,
    'comment'
  );
  assert.equal(
    r.withSubject(lou, { subject: 'tx:3tQ7abc', target: null }, own),
    'skip'
  );
  assert.equal(r.subjectOwner('APP:torq'), 'torq');
  assert.equal(r.subjectOwner('name:simon james'), 'simon james');
  assert.equal(r.subjectOwner('tx:3tQ7abc'), null);
  assert.equal(r.subjectOwner('app:subscreen:subscreen_series_x'), null);
  assert.deepEqual(r.withSubject(reply, qt(stone), own), {
    kind: 'reply',
    to: 'Simon James',
    on: stone,
  });
  const mineToo = { ...stone, name: 'WINNER' };
  assert.deepEqual(r.withSubject(lou, qt(mineToo), own).on, mineToo);
  // Opened in Torq: a comment Q-Tube cannot show, and a photo Rev with its replies.
  assert.ok(r.opensInTorq({ kind: 'mention', on: null, focus: 'tqc1-x' }));
  assert.ok(!r.opensInTorq({ kind: 'mention', on: stone, focus: 'tqc1-x' }));
  assert.ok(r.opensInTorq({ kind: 'comment', on: null, focus: 'tqc1-x' }));
  assert.ok(r.opensInTorq({ kind: 'reply', on: null, focus: 'tqc1-x' }));
  // An older comment whose video is gone: nowhere.
  assert.equal(
    r.opensIn({ kind: 'reply', on: null, focus: 'qc_v1_qtube_x_reply_y' }),
    null
  );
  const vrev = {
    type: 'rev',
    service: 'DOCUMENT',
    name: 'Simon James',
    identifier: REV_VIDEO,
    created: 1,
    video: true,
  };
  assert.equal(r.opensIn({ kind: 'like', on: vrev }), 'here');
  assert.equal(
    r.opensIn({ kind: 'like', on: { ...vrev, video: false } }),
    'torq'
  );
  assert.equal(
    r.opensIn({ kind: 'like', on: { ...vrev, video: undefined } }),
    'torq'
  );
  // The replies under a video Rev open in Q-Tube's Revs, at that reply.
  assert.equal(
    r.opensIn({ kind: 'comment', on: vrev, focus: MY_REPLY }),
    'here'
  );
  assert.equal(
    r.opensIn({ kind: 'reply', on: vrev, focus: 'tqc1-a-b-c' }),
    'here'
  );
  assert.equal(
    r.opensIn({ kind: 'mention', on: vrev, focus: 'tqc1-a-b-c' }),
    'here'
  );
  assert.equal(
    r.opensIn({
      kind: 'comment',
      on: { ...vrev, video: false },
      focus: MY_REPLY,
    }),
    'torq'
  );
  assert.equal(
    r.opensIn({ kind: 'comment', on: stone, focus: 'tqc1-x' }),
    'here'
  );
  // A series put together in Q-Tube: its page, known by its subject alone.
  const grouped = r.subjectTarget(
    'app:subscreen:subscreen_series_breakingbad',
    null
  );
  assert.deepEqual(grouped, {
    type: 'title',
    service: 'PLAYLIST',
    name: 'subscreen',
    identifier: 'subscreen_series_breakingbad',
    created: 0,
  });
  assert.ok(r.isGroupedSeries(grouped));
  assert.equal(r.untitled(grouped), 'a series');
  assert.equal(r.subjectTarget('app:q-mintership:Qabc', null), null);
  assert.deepEqual(
    r.withSubject(
      m,
      {
        subject: 'app:subscreen:subscreen_series_breakingbad',
        target: grouped,
      },
      own
    ),
    { kind: 'mention', to: 'WINNER', on: grouped }
  );
  assert.equal(
    r.opensIn({ kind: 'mention', on: grouped, focus: 'tqc1-x' }),
    'here'
  );
  assert.deepEqual(r.revSubject(`DOCUMENT:juan qortal\n${REV_JUAN}`), {
    name: 'juan qortal',
    identifier: REV_JUAN,
  });
  assert.equal(r.revSubject('DOCUMENT:stonecrow\nqtube_vid_x_metadata'), null);
  assert.equal(
    r.torqCommentLink('Ana Test', 'tqc1-a-0-b'),
    'qortal://APP/Torq/post/Ana%20Test/tqc1-a-0-b'
  );
  assert.equal(
    r.torqRevReplyLink('Ana Test', MY_REPLY),
    `qortal://APP/Torq/rev-reply/Ana%20Test/${encodeURIComponent(MY_REPLY)}`
  );
  assert.ok(r.isTorqRevReply(MY_REPLY));
  assert.ok(!r.isTorqRevReply('tqc1-950e1af06ce95076-0-ccccccccccc5'));
  assert.ok(!r.isTorqRevReply(undefined));
});

test('windows and cursors', () => {
  assert.equal(r.windowFor(undefined, NOW), NOW - 7 * DAY);
  assert.equal(r.windowFor(NOW - H, NOW), NOW - H - 15 * 60_000);
  assert.equal(r.windowFor(NOW - 30 * DAY, NOW), NOW - 7 * DAY);
  assert.equal(r.windowFor(NOW - H, NOW, NOW - 3 * DAY), NOW - 3 * DAY);
  assert.equal(r.windowFor(NOW - H, NOW, NOW - 30 * DAY), NOW - 7 * DAY);
  assert.equal(r.nextCursor(NOW - H, NOW - 2 * H, []), NOW - H);
  assert.equal(
    r.nextCursor(NOW - H, NOW - 2 * H, [{ created: NOW - 3 * H }]),
    NOW - H
  );
  assert.equal(
    r.nextCursor(undefined, NOW - 7 * DAY, [{ created: NOW - 5 }]),
    NOW - 5
  );
  assert.equal(r.nextCursor(undefined, NOW - 7 * DAY, []), NOW - 7 * DAY);
  assert.equal(
    r.foundTime(NOW - 5 * DAY, true, NOW - 7 * DAY, NOW),
    NOW - 5 * DAY
  );
  assert.equal(r.foundTime(NOW - 5 * DAY, false, NOW - H, NOW), NOW - 5 * DAY);
  assert.equal(r.foundTime(NOW - 10 * 60_000, false, NOW - H, NOW), NOW);
  assert.equal(r.catchUpFrom(['A'], [], [], 0, NOW), null);
  assert.equal(r.catchUpFrom(['A', 'B'], ['a'], [], 5, NOW), NOW - 7 * DAY);
  assert.equal(
    r.catchUpFrom(
      ['A'],
      ['a'],
      [NOW - 2 * H, NOW - H, NOW - 9 * DAY],
      NOW - 3 * H,
      NOW
    ),
    NOW - 2 * H
  );
  assert.equal(
    r.catchUpFrom(['A'], ['a'], [NOW - 4 * H], NOW - 3 * H, NOW),
    null
  );
  const kinds = (on) => ({
    like: false,
    superlike: false,
    comment: false,
    reply: false,
    mention: false,
    ...on,
  });
  const both = { revs: true, revReplies: true };
  assert.deepEqual(r.sourcesToRun(kinds({ like: true }), both), [
    'likes',
    'revLikes',
  ]);
  assert.deepEqual(
    r.sourcesToRun(
      kinds({ like: true, superlike: true, comment: true, reply: true }),
      { revs: false, revReplies: false }
    ),
    ['likes', 'blog', 'tqc1']
  );
  // Answers to the account's Rev replies need the Rev reply search, even without Revs of its own.
  assert.deepEqual(r.sourcesToRun(kinds({ reply: true }), both), [
    'blog',
    'tqc1',
    'revReplies',
  ]);
  assert.deepEqual(
    r.sourcesToRun(kinds({ reply: true }), { revs: true, revReplies: false }),
    ['blog', 'tqc1']
  );
  assert.deepEqual(
    r.sourcesToRun(kinds({ comment: true }), { revs: false, revReplies: true }),
    ['blog', 'tqc1']
  );
  // Mentions come with the tqc1 search: no search of their own.
  assert.deepEqual(r.sourcesToRun(kinds({ mention: true }), both), ['tqc1']);
});

const note = (key, kind, at, extra = {}) => ({
  key,
  kind,
  who: 'Ana Test',
  to: 'Simon James',
  at,
  found: at,
  on: {
    type: 'video',
    service: 'DOCUMENT',
    name: 'Simon James',
    identifier: WALK,
    created: 0,
  },
  ...extra,
});
const ALL = {
  like: true,
  superlike: true,
  comment: true,
  reply: true,
  mention: true,
};
const check = (notes, extra = {}) => ({
  notes,
  done: {},
  pending: [],
  settled: [],
  cursor: { likes: NOW },
  names: ['Simon James', 'WINNER'],
  targetsUpTo: 1,
  at: NOW,
  failed: false,
  ...extra,
});

test('read state', () => {
  // First look: a week of notes, those of the last day unread.
  let s = r.applyCheck(
    r.emptyState(),
    check([note('a', 'like', NOW - 2 * H), note('b', 'comment', NOW - 3 * DAY)])
  );
  assert.equal(r.unreadCount(s, ALL, []), 1);
  assert.equal(s.readAt['simon james'], NOW - DAY);
  // Off kinds and hidden channels do not count.
  assert.equal(r.unreadCount(s, { ...ALL, like: false }, []), 0);
  const m = r.applyCheck(s, check([note('m', 'mention', NOW - H)]));
  assert.equal(r.unreadCount(m, ALL, []), 2);
  assert.equal(r.unreadCount(m, { ...ALL, mention: false }, []), 1);
  assert.deepEqual(
    r.shownNotes(m, { ...ALL, mention: false }, []).map((n) => n.key),
    ['a', 'b']
  );
  // A comment that also names the account: shown while Comments or Mentions is on.
  const cm = r.applyCheck(
    r.emptyState(),
    check([note('c', 'comment', NOW - H, { mention: true })])
  );
  assert.equal(r.unreadCount(cm, { ...ALL, comment: false }, []), 1);
  assert.equal(r.unreadCount(cm, { ...ALL, mention: false }, []), 1);
  assert.equal(
    r.unreadCount(cm, { ...ALL, comment: false, mention: false }, []),
    0
  );
  assert.equal(r.unreadCount(s, ALL, ['ana test']), 0);
  // Notes about a hidden channel's Rev, video or title leave too, whoever wrote them (an answer to
  // you under its video would show its picture and title).
  const onRev = r.applyCheck(
    r.emptyState(),
    check([
      note('r', 'reply', NOW - H, {
        on: {
          type: 'rev',
          service: 'DOCUMENT',
          name: 'Juan Qortal',
          identifier: REV_JUAN,
          created: 0,
          video: true,
        },
      }),
      note('v', 'mention', NOW - H, {
        on: {
          type: 'video',
          service: 'DOCUMENT',
          name: 'Juan Qortal',
          identifier: WALK,
          created: 0,
        },
      }),
      note('t', 'reply', NOW - H, {
        on: {
          type: 'title',
          service: 'PLAYLIST',
          name: 'juan qortal',
          identifier: 'qtube_playlist_series_abc',
          created: 0,
        },
      }),
      note('w', 'comment', NOW - H, {
        on: {
          type: 'video',
          service: 'DOCUMENT',
          name: 'Simon James',
          identifier: WALK,
          created: 0,
        },
      }),
    ])
  );
  assert.deepEqual(
    r.shownNotes(onRev, ALL, ['JUAN qortal']).map((n) => n.key),
    ['w']
  );
  assert.equal(r.unreadCount(onRev, ALL, ['juan Qortal']), 1);
  assert.equal(r.unreadCount(onRev, ALL, []), 4);
  s = r.markOpened(s, ['a']);
  assert.equal(r.unreadCount(s, ALL, []), 0);
  s = r.markAll(s, ['Simon James', 'WINNER'], NOW);
  assert.deepEqual(s.opened, []);
  // One made just before the mark and found after it counts (it was not listed yet); one made
  // earlier is covered, whenever it is found.
  s = r.applyCheck(
    s,
    check(
      [
        note('c', 'reply', NOW - 10 * 60_000, { found: NOW + 60_000 }),
        note('d', 'like', NOW - 20 * 60_000, { found: NOW + 60_000 }),
        note('e', 'like', NOW - 3 * DAY, { found: NOW + 60_000 }),
      ],
      { at: NOW + 60_000 }
    )
  );
  assert.deepEqual(
    s.notes.filter((n) => r.isUnread(s, n)).map((n) => n.key),
    ['c']
  );
  assert.equal(s.notes[0].key, 'c');
  // Opened keys at or below the mark are dropped.
  s = r.prune({ ...r.markOpened(s, ['c', 'a']) }, NOW + 60_000);
  assert.deepEqual(s.opened, ['c']);
  // A name watched later: its last day is new, the rest is read.
  s = r.applyCheck(
    s,
    check([], { names: ['Simon James', 'WINNER', 'kennycud'], at: NOW + 2 * H })
  );
  assert.equal(s.readAt.kennycud, NOW + 2 * H - DAY);
});

test('Mark all read covers what the first check of a visit brings', () => {
  // The last visit was 3 days ago; its notes were never read.
  let s = r.applyCheck(
    r.emptyState(),
    check([note('a', 'like', NOW - 3 * DAY - H)], { at: NOW - 3 * DAY })
  );
  assert.equal(r.unreadCount(s, ALL, []), 1);
  // Q-Tube opens, "Mark all read" is pressed, and only then the first check ends.
  s = r.markAll(s, ['Simon James', 'WINNER'], NOW);
  const later = check(
    [
      note('b', 'like', NOW - 2 * DAY, { found: NOW + 20_000 }),
      note('c', 'superlike', NOW - 5 * H, { found: NOW + 20_000 }),
    ],
    { at: NOW + 20_000 }
  );
  s = r.applyCheck(s, later, NOW + 25_000);
  assert.equal(s.notes.length, 3);
  assert.equal(r.unreadCount(s, ALL, []), 0);
  // What comes after it is new.
  s = r.applyCheck(
    s,
    check([note('d', 'like', NOW + H, { found: NOW + H })], { at: NOW + H })
  );
  assert.equal(r.unreadCount(s, ALL, []), 1);
});

test('a mark kept apart is put back', () => {
  const s = r.applyCheck(
    r.emptyState(),
    check([note('a', 'like', NOW - 2 * H), note('b', 'like', NOW - H)])
  );
  assert.equal(r.unreadCount(s, ALL, []), 2);
  const marked = r.readUpTo(s, NOW - 90 * 60_000);
  assert.deepEqual(
    marked.notes.filter((n) => r.isUnread(marked, n)).map((n) => n.key),
    ['b']
  );
  assert.equal(r.unreadCount(r.readUpTo(s, NOW), ALL, []), 0);
  // An older mark changes nothing.
  assert.equal(r.readUpTo(marked, NOW - 2 * H), marked);
});

test('nothing about photo Revs', () => {
  const on = (identifier, video) => ({
    type: 'rev',
    service: 'DOCUMENT',
    name: 'Simon James',
    identifier,
    created: 0,
    ...(video === undefined ? {} : { video }),
  });
  // Kept from before: left out of the list and the count.
  const s = r.applyCheck(
    r.emptyState(),
    check([
      note('v', 'like', NOW - H, { on: on(REV_VIDEO, true) }),
      note('p', 'like', NOW - H, { on: on(REV_PHOTO, false) }),
      note('q', 'reply', NOW - H, { on: on(REV_PHOTO, false) }),
      note('u', 'comment', NOW - H, { on: on(REV_JUAN) }),
    ])
  );
  assert.deepEqual(
    r.shownNotes(s, ALL, []).map((n) => n.key),
    ['v']
  );
  assert.equal(r.unreadCount(s, ALL, []), 1);
  // A check passes over them: likes, replies and comments.
  const key = revKey(REV_PHOTO);
  assert.equal(
    r.classify(
      'revLikes',
      row('DOCUMENT', 'VIPcrypto', REV_LIKE_PREFIX + key, { size: 48 }),
      keys,
      mine
    ),
    'skip'
  );
  assert.equal(
    r.classify(
      'revReplies',
      row(
        'DOCUMENT',
        'Juan Qortal',
        `MhNiRYdzkaP9dz-49iuX.-${key}-nQDYIg1PkB4KRxM-v1`,
        { size: 208 }
      ),
      keys,
      mine
    ),
    'skip'
  );
  const thread = threadKey(qdnSubject('DOCUMENT', 'Simon James', REV_PHOTO));
  assert.equal(
    r.classify(
      'tqc1',
      tq('Juan Qortal', `tqc1-${thread}-0-xz8xlmk2htx4`, 'tqc1,~a:Torq~'),
      keys,
      mine
    ),
    'skip'
  );
});

test('a Rev whose description the node does not have yet is not taken for a photo', () => {
  assert.equal(r.photoRev(keys.revs.get(revKey(REV_PHOTO))), true);
  assert.equal(r.photoRev(keys.revs.get(revKey(REV_VIDEO))), false);
  const key = revKey(REV_PHOTO);
  const { video, ...unknown } = keys.revs.get(key);
  assert.equal(video, false);
  assert.equal(r.photoRev(unknown), false);
  // What is about it is not passed over: the check waits until it says what it is.
  const like = r.classify(
    'revLikes',
    row('DOCUMENT', 'VIPcrypto', REV_LIKE_PREFIX + key, { size: 48 }),
    { ...keys, revs: new Map([[key, unknown]]) },
    mine
  );
  assert.equal(like.kind, 'like');
  assert.equal(like.on, unknown);
  // A note kept about one (from before) does not show.
  const s = r.applyCheck(
    r.emptyState(),
    check([note('u', 'like', NOW - H, { on: unknown })])
  );
  assert.deepEqual(r.shownNotes(s, ALL, []), []);
});

test('a Mark all read made while a check runs does not cover what it finds', () => {
  let s = r.applyCheck(r.emptyState(), check([], { at: NOW - H }));
  // The check starts at NOW and finds a comment made 30 s before; "Mark all read" comes 1.5 s
  // later, while the check still waits on the node; the check is put in 3 s after it started.
  const found = check([note('late', 'comment', NOW - 30_000, { found: NOW })]);
  s = r.markAll(s, ['Simon James', 'WINNER'], NOW + 1500);
  const put = r.applyCheck(s, found, NOW + 3000);
  assert.equal(put.notes[0].found, NOW + 3000);
  assert.equal(r.unreadCount(put, ALL, []), 1);
  // One dated when it was made (a first look or a catch-up) keeps that date.
  const old = r.applyCheck(
    s,
    check([note('old', 'comment', NOW - 2 * H)]),
    NOW + 3000
  );
  assert.equal(old.notes[0].found, NOW - 2 * H);
  assert.equal(r.unreadCount(old, ALL, []), 0);
  // Without a later time, the check's own.
  assert.equal(r.applyCheck(s, found).notes[0].found, NOW);
});

test('keeping', () => {
  const notes = Array.from({ length: 320 }, (_, i) =>
    note(`n${i}`, 'like', NOW - i * 60_000)
  );
  const merged = r.mergeNotes(
    notes,
    [
      note('n5', 'like', NOW - 5 * 60_000, { found: 1 }),
      note('old', 'like', NOW - 31 * DAY),
    ],
    NOW
  );
  assert.equal(merged.length, 300);
  assert.equal(merged[0].key, 'n0');
  assert.equal(merged.find((n) => n.key === 'n5').found, 1);
  assert.ok(!merged.some((n) => n.key === 'old'));
  const p = (i, since) => ({
    source: 'likes',
    row: row('CHAIN_COMMENT', 'X', `id${i}`),
    found: since,
    since,
  });
  const s = r.prune(
    {
      ...r.emptyState(),
      done: { a: NOW - 9 * DAY, b: NOW - DAY },
      pending: [
        p(1, NOW - 25 * H),
        ...Array.from({ length: 60 }, (_, i) => p(i + 2, NOW - H)),
      ],
    },
    NOW
  );
  assert.deepEqual(Object.keys(s.done).sort(), ['CHAIN_COMMENT/X/id1', 'b']);
  assert.equal(s.pending.length, 50);
  // Two tabs: nothing of either is lost.
  const a = {
    ...r.emptyState(),
    notes: [note('x', 'like', NOW - H)],
    readAt: { a: 5 },
    opened: [],
    cursor: { likes: 10 },
    lastCheck: 1,
  };
  const b = {
    ...r.emptyState(),
    notes: [note('y', 'like', NOW - 2 * H)],
    readAt: { a: 3, b: 7 },
    cursor: { likes: 20, blog: 4 },
    lastCheck: 2,
  };
  const m = r.mergeStates(a, b, NOW);
  assert.deepEqual(
    m.notes.map((n) => n.key),
    ['x', 'y']
  );
  assert.deepEqual(m.readAt, { a: 5, b: 7 });
  assert.deepEqual(m.cursor, { likes: 20, blog: 4 });
  assert.equal(m.lastCheck, 2);
});

test('sections and likes together', () => {
  const now = new Date(2026, 11, 12, 9, 0).getTime();
  const midnight = new Date(2026, 11, 12).getTime();
  const notes = [
    note('a', 'like', midnight + 60_000, { who: 'Ana' }),
    note('b', 'like', midnight + 120_000, { who: 'Ben' }),
    note('c', 'comment', midnight + 30_000, { who: 'Cleo' }),
    note('d', 'like', midnight - 60_000, { who: 'Dan' }),
    note('e', 'reply', midnight - 3 * DAY, { who: 'Eve' }),
    note('f', 'reply', midnight - 9 * DAY, { who: 'Fay' }),
  ];
  const sections = r.groupNotes(notes, now);
  assert.deepEqual(
    sections.map((s) => s.title),
    ['Today', 'Yesterday', 'This week', 'Earlier']
  );
  assert.equal(sections[0].groups.length, 2);
  assert.deepEqual(
    sections[0].groups[0].notes.map((n) => n.who),
    ['Ben', 'Ana']
  );
  assert.equal(
    r.noteText(sections[0].groups[0], 'Walkthrough'),
    'Ben and Ana liked your video Walkthrough'
  );
  assert.equal(r.whoText(['A', 'B', 'C', 'D']), 'A, B and 2 others');
  // A new like of a video whose other likes are read is a row of its own.
  const split = r.groupNotes(notes, now, (n) => n.key === 'b');
  assert.deepEqual(
    split[0].groups.map((g) => g.notes.map((n) => n.key)),
    [['b'], ['a'], ['c']]
  );
  // Other kinds never join.
  const two = r.groupNotes(
    [note('x', 'comment', now - 1), note('y', 'comment', now - 2)],
    now
  );
  assert.equal(two[0].groups.length, 2);
});

test('what a note says', () => {
  const g = (n) => ({ kind: n.kind, notes: [n] });
  assert.equal(
    r.noteText(g(note('a', 'like', NOW, { who: 'Ana' })), 'X'),
    'Ana liked your video X'
  );
  assert.equal(
    r.noteText(g(note('a', 'superlike', NOW, { who: 'Ben', qort: 5 })), 'X'),
    'Ben Super Liked X · 5 QORT'
  );
  assert.equal(
    r.noteText(g(note('a', 'superlike', NOW, { who: 'Ben', qort: 7.5 })), 'X'),
    'Ben Super Liked X · 7.50 QORT'
  );
  assert.equal(
    r.noteText(g(note('a', 'comment', NOW, { who: 'Cleo' })), 'X'),
    'Cleo commented on X'
  );
  assert.equal(
    r.noteText(g(note('a', 'reply', NOW, { who: 'Dan', parent: 'comment' }))),
    'Dan replied to your comment'
  );
  assert.equal(
    r.noteText(g(note('a', 'reply', NOW, { who: 'Dan', parent: 'superlike' }))),
    'Dan replied to your Super Like'
  );
  const rev = {
    type: 'rev',
    service: 'DOCUMENT',
    name: 'Simon James',
    identifier: REV_PHOTO,
    created: 0,
  };
  assert.equal(
    r.noteText(g(note('a', 'like', NOW, { who: 'Ana', on: rev }))),
    'Ana liked your Rev'
  );
  assert.equal(
    r.noteText(g(note('a', 'comment', NOW, { who: 'Ana', on: rev }))),
    'Ana commented on your Rev'
  );
  assert.equal(
    r.noteText(g(note('a', 'comment', NOW, { who: 'Ana', on: null }))),
    'Ana commented on something you published'
  );
  // Before the name of what it is about is known.
  assert.equal(
    r.noteText(g(note('a', 'comment', NOW, { who: 'Ana' }))),
    'Ana commented on a video'
  );
  const title = {
    type: 'title',
    service: 'PLAYLIST',
    name: 'Simon James',
    identifier: 'qtube_playlist_x_abc123',
    created: 0,
  };
  assert.equal(
    r.noteText(g(note('a', 'comment', NOW, { who: 'Ana', on: title }))),
    'Ana commented on a playlist'
  );
  assert.equal(
    r.noteText(g(note('a', 'like', NOW, { who: 'Ana' })), 'X', 'WINNER'),
    'Ana liked your video X (for WINNER)'
  );
  // Mentions, and answers to Rev replies.
  const juan = { ...rev, name: 'Juan Qortal', identifier: REV_JUAN };
  assert.equal(
    r.noteText(g(note('a', 'mention', NOW, { who: 'Ana' })), 'X'),
    'Ana mentioned you in a comment on X'
  );
  assert.equal(
    r.noteText(g(note('a', 'mention', NOW, { who: 'Ana', on: null }))),
    'Ana mentioned you in a comment'
  );
  assert.equal(
    r.noteText(g(note('a', 'mention', NOW, { who: 'Ana', on: juan }))),
    "Ana mentioned you in a comment on Juan Qortal's Rev"
  );
  assert.equal(
    r.noteText(g(note('a', 'mention', NOW, { who: 'Ana', on: rev }))),
    'Ana mentioned you in a comment on your Rev'
  );
  assert.equal(
    r.noteText(
      g(note('a', 'reply', NOW, { who: 'Ana', parent: 'revReply', on: juan }))
    ),
    "Ana replied to your reply on Juan Qortal's Rev"
  );
  // A Rev of another of the account's names is the account's own.
  const darlood = { ...rev, name: 'Qort Darlood' };
  const reply = g(
    note('a', 'reply', NOW, {
      who: 'Ana',
      parent: 'revReply',
      on: darlood,
      to: 'Simon James',
    })
  );
  assert.equal(
    r.noteText(reply),
    "Ana replied to your reply on Qort Darlood's Rev"
  );
  const isMine = (n) =>
    ['simon james', 'qort darlood'].includes(n.toLowerCase());
  assert.equal(
    r.noteText(reply, null, null, isMine),
    'Ana replied to your reply on your Rev'
  );
  assert.equal(
    r.noteVerb(
      g(
        note('a', 'mention', NOW, {
          who: 'Ana',
          on: darlood,
          to: 'Simon James',
        })
      ),
      isMine
    ),
    'mentioned you in a comment on your Rev'
  );
  assert.equal(
    r.noteText(
      g(note('a', 'reply', NOW, { who: 'Ana', parent: 'revReply', on: rev }))
    ),
    'Ana replied to your reply on your Rev'
  );
  assert.equal(
    r.noteText(
      g(note('a', 'reply', NOW, { who: 'Ana', parent: 'revReply', on: null }))
    ),
    'Ana replied to your reply on a Rev'
  );
  const long = r.shortText('😀'.repeat(310));
  assert.equal(Array.from(long).length, 301);
  assert.ok(long.endsWith('😀…'));
  assert.equal(r.shortText(' a \n\n b '), 'a b');
});

test('Qortal Hub items', () => {
  const items = r.hubItems(['Simon James', 'WINNER'], ALL, 'Q-Tube');
  assert.deepEqual(
    items.map((i) => i.notificationId),
    ['qtube-comments', 'qtube-superlikes']
  );
  for (const i of items) {
    assert.ok(i.message.en.trim());
    assert.equal(i.link, 'qortal://APP/Q-Tube/notifications');
    for (const k of Object.keys(i.filters))
      assert.ok(r.HUB_FILTER_KEYS.includes(k), k);
  }
  assert.deepEqual(items[0].filters.keywords, [
    `~r:${nameKey('Simon James')}~`,
    `~r:${nameKey('WINNER')}~`,
    `~@:${nameKey('Simon James')}~`,
    `~@:${nameKey('WINNER')}~`,
  ]);
  assert.equal(
    items[0].message.en,
    'New comment, reply or mention for you on Q-Tube'
  );
  // Mentions alone, or comments and replies alone.
  const only = r.hubItems(
    ['A'],
    { ...ALL, comment: false, reply: false, superlike: false },
    'Q-Tube'
  );
  assert.deepEqual(only[0].filters.keywords, [`~@:${nameKey('A')}~`]);
  assert.equal(only[0].message.en, 'Someone mentioned you in a comment');
  const noMention = r.hubItems(['A'], { ...ALL, mention: false }, 'Q-Tube');
  assert.deepEqual(noMention[0].filters.keywords, [`~r:${nameKey('A')}~`]);
  assert.equal(
    noMention[0].message.en,
    'New comment or reply for you on Q-Tube'
  );
  // Comments and replies look the same to Hub: with one of them off, neither is watched there.
  for (const off of [{ comment: false }, { reply: false }]) {
    const one = r.hubItems(['A'], { ...ALL, ...off }, 'Q-Tube');
    assert.deepEqual(one[0].filters.keywords, [`~@:${nameKey('A')}~`]);
    assert.equal(one[0].message.en, 'Someone mentioned you in a comment');
    assert.deepEqual(
      r
        .hubItems(['A'], { ...ALL, ...off, mention: false }, 'Q-Tube')
        .map((i) => i.notificationId),
      ['qtube-superlikes']
    );
  }
  assert.deepEqual(items[1].filters.keywords, [
    'FOR096:Simon James_qtube_sl',
    'FOR096:WINNER_qtube_sl',
  ]);
  assert.deepEqual(
    r
      .hubItems(
        ['A'],
        { ...ALL, comment: false, reply: false, mention: false },
        'Q-Tube'
      )
      .map((i) => i.notificationId),
    ['qtube-superlikes']
  );
  assert.deepEqual(
    r.hubItems(
      ['A'],
      {
        like: true,
        superlike: false,
        comment: false,
        reply: false,
        mention: false,
      },
      'Q-Tube'
    ),
    []
  );
  assert.equal(
    r.hubItems(['A'], ALL, 'Q-Tube Test')[0].link,
    'qortal://APP/Q-Tube Test/notifications'
  );
  assert.equal(
    olderCommentKey(
      'BLOG_COMMENT',
      'WINNER',
      'qc_v1_qtube_nUZsfSuDHoG.Q9zC0uaf_reply_rZ3A5G_wLmM9ll'
    ),
    '8fc4da4b1ae2'
  );
});
