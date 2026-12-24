// What says a video, Rev or title was deleted by its publisher (src/qt/lib/goneRules.ts), with rows
// and bodies as the node gives them (read from the local node on 2026-12-14), and the notes left
// out for a deleted video (src/qt/lib/notifyState.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-gone.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GONE_ROW_MAX,
  goneKey,
  goneKindOf,
  isGoneDoc,
  isGoneText,
  listingId,
  rowSaysGone,
  rowSaysLive,
  rowStamp,
  rowVerdict,
} from '../src/qt/lib/goneRules.ts';
import { emptyState, shownNotes, unreadCount } from '../src/qt/lib/notifyState.ts';

// Carol Doe's video deleted from Q-Tube: the row keeps its old title and description, only its size tells.
const deletedRow = {
  name: 'Carol Doe',
  service: 'DOCUMENT',
  identifier: 'qtube_vid_q-tube-premium-test-video_5rtmzs_metadata',
  size: 32,
  created: 1796796331066,
  updated: 1797016457600,
  metadata: { title: 'Q-Tube Premium test video', description: '**category:7;subcategory:;**…', tags: ['qtube_vid_'] },
};
const liveRow = { name: 'Stonecrow', service: 'DOCUMENT', identifier: 'qtube_vid_the-gentlemen_j8rWjB_metadata', size: 5344, created: 1793509529656 };
// A Rev Torq deleted: DOCUMENT, VIDEO _m and IMAGE _p all one byte; the row keeps "rv1;v;8000".
const deletedRev = { name: 'Carol Doe', service: 'DOCUMENT', identifier: 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-caJX5gFbE7lshpF-v1', size: 32, created: 1796796586123, updated: 1797016878029 };

test('a deleted listing row is the placeholder\'s few bytes; a live one is never that small', () => {
  assert.equal(rowSaysGone(deletedRow), true);
  assert.equal(rowSaysLive(deletedRow), false);
  assert.equal(rowSaysGone(liveRow), false);
  assert.equal(rowSaysLive(liveRow), true);
  // {"deleted":true} is listed as 48 bytes: deleted too.
  assert.equal(rowSaysGone({ size: 48 }), true);
  assert.equal(rowSaysGone({ size: GONE_ROW_MAX }), true);
  assert.equal(rowSaysGone({ size: GONE_ROW_MAX + 1 }), false);
});

test('a row without a size says nothing (not deleted, not live)', () => {
  for (const r of [{ size: 0 }, {}, { size: undefined }, { size: null }, { size: '32' }]) {
    assert.equal(rowSaysGone(r), false, JSON.stringify(r));
    assert.equal(rowSaysLive(r), false, JSON.stringify(r));
  }
});

test('what is tracked: video listings, Torq Revs and series (PLAYLIST); not files, comments or likes', () => {
  assert.equal(goneKindOf(deletedRow), 'video');
  assert.equal(goneKindOf(deletedRev), 'rev');
  assert.equal(goneKindOf({ service: 'PLAYLIST', identifier: 'qtube_playlist_black-mirror-2011_7I6XvZ' }), 'title');
  assert.equal(goneKindOf({ service: 'VIDEO', identifier: 'qtube_vid_q-tube-premium-test-video_5rtmzs' }), null);
  assert.equal(goneKindOf({ service: 'IMAGE', identifier: `${deletedRev.identifier}_p` }), null);
  assert.equal(goneKindOf({ service: 'DOCUMENT', identifier: 'qtube_vid_q-tube-premium-test-video_5rtmzs' }), null);
  assert.equal(goneKindOf({ service: 'DOCUMENT', identifier: 'qtube_like_abc' }), null);
  assert.equal(goneKindOf({ service: 'BLOG_COMMENT', identifier: 'qc_v1_qtube_abc' }), null);
  assert.equal(goneKindOf({ service: 'DOCUMENT', identifier: 'MhNiRYdzkaP9dz-49iuX.-x' }), null);
  // Without a service (a list's own ref): by its id.
  assert.equal(goneKindOf({ identifier: deletedRow.identifier }), 'video');
});

test('one key for a video, whatever the capitals of its name and whichever of its ids', () => {
  const k = goneKey('Carol Doe', 'qtube_vid_q-tube-premium-test-video_5rtmzs_metadata');
  assert.equal(goneKey('carol doe', 'qtube_vid_q-tube-premium-test-video_5rtmzs'), k);
  assert.equal(goneKey(' CAROL DOE ', 'qtube_vid_q-tube-premium-test-video_5rtmzs_metadata'), k);
  assert.notEqual(goneKey('Carol Doe', 'qtube_vid_other_metadata'), k);
  assert.equal(listingId('qtube_vid_x'), 'qtube_vid_x_metadata');
  assert.equal(listingId('qtube_vid_x_metadata'), 'qtube_vid_x_metadata');
  assert.equal(listingId(deletedRev.identifier), deletedRev.identifier);
  assert.equal(listingId('qtube_playlist_y'), 'qtube_playlist_y');
});

test('placeholder bodies: "D", "RA==" and {"deleted":true}; a listing, a 404 text or nothing is not', () => {
  for (const t of ['D', 'RA==', ' D\n', '{"deleted":true}', '{ "deleted": true, "at": 1 }']) assert.equal(isGoneText(t), true, t);
  for (const t of ['', 'DD', 'd', '{"deleted":false}', '{"title":"D"}', '[]', 'null', '{"error":1401,"message":"file not found"}', 'Data unavailable', null, undefined])
    assert.equal(isGoneText(t), false, String(t));
  // A whole listing is never parsed a second time.
  assert.equal(isGoneText(`{"deleted":true,"x":"${'a'.repeat(300)}"}`), false);
  assert.equal(isGoneDoc({ deleted: true }), true);
  assert.equal(isGoneDoc({ deleted: 'true' }), false);
  assert.equal(isGoneDoc([{ deleted: true }]), false);
  assert.equal(isGoneDoc(null), false);
});

test('a row read first marks it deleted, at the node\'s time of the deletion', () => {
  assert.equal(rowStamp(deletedRow), 1797016457600);
  assert.equal(rowStamp(liveRow), liveRow.created);
  assert.equal(rowVerdict(deletedRow, undefined), 'gone');
  assert.equal(rowVerdict(liveRow, undefined), null);
});

test('known deleted: the same placeholder again changes nothing; a later one moves the time on', () => {
  assert.equal(rowVerdict(deletedRow, { at: 1797016457600 }), null);
  assert.equal(rowVerdict(deletedRow, { at: 1797016457599 }), 'gone');
});

test('your own deletion: the node listing the old video for a few minutes never brings it back', () => {
  const deletedHere = { at: 1797016460000 };
  const stale = { ...liveRow, updated: 1797016000000 };
  assert.equal(rowVerdict(stale, deletedHere), null);
  assert.equal(rowVerdict({ ...liveRow, updated: undefined, created: 1797016000000 }, deletedHere), null);
});

test('published again after it was deleted: it may show again', () => {
  const republished = { ...liveRow, updated: 1797100000000 };
  assert.equal(rowVerdict(republished, { at: 1797016457600 }), 'back');
  // A placeholder newer than the mark is a deletion, never a return.
  assert.equal(rowVerdict({ ...deletedRow, updated: 1797100000000 }, { at: 1797016457600 }), 'gone');
});

test('a slow or missing listing is never taken for deleted', () => {
  // No row at all, a row without a size: nothing is decided.
  assert.equal(rowVerdict({ ...liveRow, size: 0 }, undefined), null);
  assert.equal(rowVerdict({ ...liveRow, size: 0 }, { at: 1 }), null);
});

// ---------------------------------------------------------------- notifications

const note = (over) => ({ key: `k/${Math.random()}`, kind: 'like', who: 'Ann', to: 'Mahakasa', at: 1, found: 10, on: null, ...over });
const video = (name, identifier) => ({ type: 'video', service: 'DOCUMENT', name, identifier, created: 1 });
const on = { like: true, superlike: true, comment: true, reply: true, mention: true };

test('notes about a video its publisher deleted are not shown and not counted', () => {
  const s = {
    ...emptyState(),
    notes: [
      note({ on: video('Mahakasa', 'qtube_vid_kept_metadata') }),
      note({ on: video('Mahakasa', 'qtube_vid_deleted_metadata') }),
      note({ kind: 'comment', on: null, older: 'qc_v1_qtube_x_' }),
    ],
  };
  const gone = (t) => t.identifier === 'qtube_vid_deleted_metadata';
  assert.equal(shownNotes(s, on, []).length, 3);
  const shown = shownNotes(s, on, [], gone);
  assert.deepEqual(shown.map((n) => n.on?.identifier ?? null), ['qtube_vid_kept_metadata', null]);
  assert.equal(unreadCount(s, on, []), 3);
  assert.equal(unreadCount(s, on, [], gone), 2);
});

test('an older comment\'s note leaves the count too once its video was looked up and found deleted', () => {
  const older = note({ kind: 'comment', on: null, older: 'qc_v1_qtube_x_', at: 5 });
  const s = { ...emptyState(), notes: [note({ on: video('Mahakasa', 'qtube_vid_kept_metadata') }), older] };
  const gone = (t) => t.identifier === 'qtube_vid_deleted_metadata';
  // Not looked up yet: counted (its video is not known).
  assert.equal(unreadCount(s, on, [], gone, () => undefined), 2);
  const found = new Map([[older.key, video('Mahakasa', 'qtube_vid_deleted_metadata')]]);
  const targetOf = (n) => found.get(n.key);
  assert.equal(unreadCount(s, on, [], gone, targetOf), 1);
  assert.deepEqual(shownNotes(s, on, [], gone, targetOf).map((n) => n.on?.identifier), ['qtube_vid_kept_metadata']);
  // A note that names its video is judged by that, whatever `targetOf` says.
  assert.equal(unreadCount(s, on, [], gone, () => video('Mahakasa', 'qtube_vid_deleted_metadata')), 1);
});
