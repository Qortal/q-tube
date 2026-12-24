// The system's media controls (src/qt/lib/mediaKeys.ts): one owner at a time, the latest claim of
// the highest rank; letting go applies the one under it again as it was. And a Rev's title on the
// system's card (src/qt/lib/revCard.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-media-keys.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MEDIA_ACTIONS, mediaKeysOn } from '../src/qt/lib/mediaKeys.ts';
import { CARD_TITLE_MAX, revCardTitle } from '../src/qt/lib/revCard.ts';

/** A session that keeps its handlers and card, and counts what is set. */
function fakeSession({ refuse = [] } = {}) {
  const s = {
    metadata: null,
    handlers: new Map(),
    sets: 0,
    cards: 0,
    setActionHandler(a, fn) {
      if (refuse.includes(a)) throw new TypeError(`${a} is not supported`);
      s.sets++;
      if (fn) s.handlers.set(a, fn);
      else s.handlers.delete(a);
    },
  };
  return s;
}
function setup(opts) {
  const s = fakeSession(opts);
  const claim = mediaKeysOn(
    () => s,
    (c) => {
      s.cards++;
      return { ...c };
    },
  );
  return { s, claim };
}
const card = (title) => ({ title, artist: 'Someone', album: 'Q-Tube' });

test('a single claim sets its card and handlers; letting go clears them', () => {
  const { s, claim } = setup();
  const player = claim(0);
  const play = () => 'play';
  player.card(card('A video'));
  player.handle({ play, pause: () => 'pause' });
  assert.equal(s.metadata.title, 'A video');
  assert.equal(s.handlers.get('play'), play);
  assert.ok(s.handlers.has('pause'));
  player.handle({ pause: null });
  assert.equal(s.handlers.has('pause'), false);
  player.release();
  assert.equal(s.metadata, null);
  assert.equal(s.handlers.size, 0);
});

test('the Revs take the controls over the player and give them back as they were', () => {
  const { s, claim } = setup();
  const player = claim(0);
  const playerPause = () => 'player pause';
  const playerNext = () => 'up next';
  player.card(card('A video'));
  player.handle({ play: () => 'player play', pause: playerPause, nexttrack: playerNext, seekto: () => 'player seek' });
  const revs = claim(1);
  // On top at once: the player's card and handlers are gone, not left under the Revs'.
  assert.equal(s.metadata, null);
  assert.equal(s.handlers.size, 0);
  const revPause = () => 'rev pause';
  const revNext = () => 'next rev';
  revs.handle({ play: () => 'rev play', pause: revPause, nexttrack: revNext, previoustrack: () => 'rev before' });
  revs.card(card('A Rev'));
  assert.equal(s.metadata.title, 'A Rev');
  assert.equal(s.handlers.get('pause'), revPause);
  assert.equal(s.handlers.get('nexttrack'), revNext);
  assert.equal(s.handlers.has('seekto'), false);
  // The player changes under the Revs (Up next changed): kept, not applied.
  const playerNext2 = () => 'up next 2';
  player.handle({ nexttrack: playerNext2 });
  player.card(card('A video, renamed'));
  assert.equal(s.handlers.get('nexttrack'), revNext);
  assert.equal(s.metadata.title, 'A Rev');
  revs.release();
  assert.equal(s.metadata.title, 'A video, renamed');
  assert.equal(s.handlers.get('pause'), playerPause);
  assert.equal(s.handlers.get('nexttrack'), playerNext2);
  assert.ok(s.handlers.has('seekto'));
  assert.equal(s.handlers.has('previoustrack'), false);
});

test('a player that comes while the Revs are open stays under them', () => {
  const { s, claim } = setup();
  const revs = claim(1);
  revs.card(card('A Rev'));
  const player = claim(0);
  player.card(card('The next video'));
  player.handle({ play: () => 'player play' });
  assert.equal(s.metadata.title, 'A Rev');
  assert.equal(s.handlers.has('play'), false);
  revs.release();
  assert.equal(s.metadata.title, 'The next video');
  assert.ok(s.handlers.has('play'));
});

test('the same rank: the latest claim is on top; the next video replaces the last one', () => {
  const { s, claim } = setup();
  const a = claim(0);
  a.card(card('A'));
  const b = claim(0);
  b.card(card('B'));
  assert.equal(s.metadata.title, 'B');
  // The one under goes: nothing changes on top.
  const cards = s.cards;
  a.release();
  assert.equal(s.metadata.title, 'B');
  assert.equal(s.cards, cards);
  b.release();
  assert.equal(s.metadata, null);
});

test('a claim that let go does nothing more; letting go twice is harmless', () => {
  const { s, claim } = setup();
  const player = claim(0);
  player.card(card('A video'));
  player.release();
  player.release();
  player.card(card('Late'));
  player.handle({ play: () => 'late' });
  assert.equal(s.metadata, null);
  assert.equal(s.handlers.size, 0);
  const other = claim(0);
  other.card(card('Other'));
  player.release();
  assert.equal(s.metadata.title, 'Other');
});

test('the same card again is not set again (no blink); a new one is', () => {
  const { s, claim } = setup();
  const revs = claim(1);
  revs.card(card('A Rev'));
  revs.card(card('A Rev'));
  revs.card({ ...card('A Rev') });
  assert.equal(s.cards, 1);
  revs.card(card('Another Rev'));
  assert.equal(s.cards, 2);
});

test('an action the browser does not support is skipped, the others are set', () => {
  const { s, claim } = setup({ refuse: ['seekto', 'stop'] });
  const player = claim(0);
  player.handle({ play: () => 1, seekto: () => 2, pause: () => 3 });
  assert.ok(s.handlers.has('play'));
  assert.ok(s.handlers.has('pause'));
  assert.equal(s.handlers.has('seekto'), false);
  player.release();
  assert.equal(s.handlers.size, 0);
});

test('no session (an old browser): claims work and set nothing', () => {
  const claim = mediaKeysOn(() => null, () => {
    throw new Error('not called');
  });
  const c = claim(1);
  c.card(card('A Rev'));
  c.handle({ play: () => 1 });
  c.release();
  assert.ok(MEDIA_ACTIONS.includes('nexttrack'));
});

test('no floating window is offered to a browser that opens one by itself, and an action a browser refuses changes nothing', () => {
  assert.ok(!MEDIA_ACTIONS.includes('enterpictureinpicture'));
  const old = setup({ refuse: ['seekto'] });
  const p2 = old.claim(0);
  p2.handle({ play: () => 1, seekto: () => 2 });
  assert.ok(old.s.handlers.has('play'));
  assert.equal(old.s.handlers.has('seekto'), false);
  p2.release();
  assert.equal(old.s.handlers.size, 0);
});

test("a Rev's title on the card: the first line of its words, else Rev by its channel", () => {
  assert.equal(revCardTitle('Sunset at the lake\nsecond line', 'Ann'), 'Sunset at the lake');
  assert.equal(revCardTitle('\n   \n  Morning   run  \n', 'Ann'), 'Morning run');
  assert.equal(revCardTitle('@{Some Name} said hi', 'Ann'), '@Some Name said hi');
  assert.equal(revCardTitle('', 'Ann'), 'Rev by Ann');
  assert.equal(revCardTitle('  \n ', 'Ann B'), 'Rev by Ann B');
  const long = 'word '.repeat(60);
  const t = revCardTitle(long, 'Ann');
  assert.ok(t.length <= CARD_TITLE_MAX);
  assert.ok(t.endsWith('…'));
});
