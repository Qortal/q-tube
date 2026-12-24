// The Rev viewer's order and movement (src/qt/lib/revStories.ts, revMotion.ts, wheelSteps.ts) and the
// grid of all Revs (revGrid.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-rev-stories.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  gridRows,
  isReaction,
  orderPeople,
  reactionsOf,
} from '../src/qt/lib/revGrid.ts';
import {
  firstUnseen,
  growStories,
  inTurn,
  nextPerson,
  nextRev,
  peopleAfter,
  placeOf,
  previousPerson,
  previousRev,
  readyOrder,
  shownStories,
  slidesAround,
  withinReach,
  STORY_MAX,
} from '../src/qt/lib/revStories.ts';
import {
  releaseSpeed,
  releaseTiming,
  rubberBand,
  sheetGoes,
  sheetPlace,
  tapZone,
  turnFace,
} from '../src/qt/lib/revMotion.ts';
import { wheelSteps } from '../src/qt/lib/wheelSteps.ts';

const rev = (name, n) => ({ name, identifier: `${name}${n}`, created: n });
const oldest = (list) => [...list].sort((a, b) => a.created - b.created);
const week = (...revs) => [{ key: 'week', revs }];
const names = (stories) => stories.map((s) => s.name).join(' ');
const ids = (stories) =>
  stories.map((s) => s.revs.map((r) => r.identifier).join(' ')).join(' | ');
const unseen = () => false;
const seenOf =
  (...list) =>
  (id) =>
    list.includes(id);

// The row's order: newest first.
const LIST = [
  rev('Ana', 90),
  rev('Bo', 80),
  rev('Ana', 70),
  rev('Cy', 60),
  rev('Bo', 50),
  rev('Ana', 40),
];
const STORIES = growStories([], week(...LIST), oldest);

test('people in the row’s order, each from the oldest Rev to the newest', () => {
  assert.equal(ids(STORIES), 'Ana40 Ana70 Ana90 | Bo50 Bo80 | Cy60');
});

test('nothing new: the very same list', () => {
  assert.equal(growStories(STORIES, week(...LIST), oldest), STORIES);
});

test('a new Rev joins its person’s story in its place; a new person comes last', () => {
  const grown = growStories(
    STORIES,
    week(rev('Di', 95), ...LIST, rev('Bo', 60)),
    oldest
  );
  assert.equal(ids(grown), 'Ana40 Ana70 Ana90 | Bo50 Bo60 Bo80 | Cy60 | Di95');
  // What was there is not drawn again for nothing.
  assert.equal(grown[0].revs, STORIES[0].revs);
});

test('older pages make stories of their own, whoever they are of', () => {
  const grown = growStories(
    STORIES,
    [
      { key: 'week', revs: LIST },
      { key: 'past0', revs: [rev('Ana', 9), rev('Ed', 8), rev('Ana', 7)] },
      { key: 'past1', revs: [rev('Ana', 5)] },
    ],
    oldest
  );
  assert.equal(names(grown), 'Ana Bo Cy Ana Ed Ana');
  assert.equal(ids(grown.slice(3)), 'Ana7 Ana9 | Ed8 | Ana5');
});

test('the same name in other letters is the same person', () => {
  const grown = growStories(
    [],
    week(
      { name: 'Ana', identifier: 'x', created: 2 },
      { name: 'ANA', identifier: 'y', created: 1 }
    ),
    oldest
  );
  assert.equal(grown.length, 1);
});

test('a story has at most ten Revs, the newest; the older ones come later', () => {
  const many = Array.from({ length: 23 }, (_, i) => rev('Ana', 100 - i));
  const grown = growStories([], week(...many, rev('Bo', 1)), oldest);
  assert.deepEqual(
    grown.map((s) => `${s.name}${s.revs.length}`),
    ['Ana10', 'Ana10', 'Ana3', 'Bo1']
  );
  assert.equal(grown[0].revs[STORY_MAX - 1].identifier, 'Ana100');
  assert.equal(new Set(grown.map((s) => s.key)).size, 4);
});

test('hidden, deleted and not ready Revs do not show, the one on screen stays until it is left', () => {
  const show = (r) => r.name !== 'Bo' && r.identifier !== 'Ana70';
  assert.equal(ids(shownStories(STORIES, show, null)), 'Ana40 Ana90 | Cy60');
  assert.equal(
    ids(shownStories(STORIES, show, 'Bo50')),
    'Ana40 Ana90 | Bo50 | Cy60'
  );
});

test('where a Rev is', () => {
  assert.deepEqual(placeOf(STORIES, 'Bo80'), { story: 1, rev: 1 });
  assert.equal(placeOf(STORIES, 'nope'), null);
  assert.equal(placeOf(STORIES, null), null);
});

test('a story starts at the first Rev not watched, or at the first one when all were', () => {
  const revs = STORIES[0].revs;
  assert.equal(firstUnseen(revs, unseen), 0);
  assert.equal(firstUnseen(revs, seenOf('Ana40')), 1);
  assert.equal(firstUnseen(revs, seenOf('Ana40', 'Ana70', 'Ana90')), 0);
});

test('on: the person’s next Rev, then the next person, then the end', () => {
  const seen = seenOf('Bo50');
  assert.deepEqual(nextRev(STORIES, { story: 0, rev: 1 }, seen), {
    story: 0,
    rev: 2,
  });
  assert.deepEqual(nextRev(STORIES, { story: 0, rev: 2 }, seen), {
    story: 1,
    rev: 1,
  });
  assert.equal(nextRev(STORIES, { story: 2, rev: 0 }, seen), null);
  assert.equal(nextPerson(STORIES, { story: 2, rev: 0 }, seen), null);
});

test('back: the person’s Rev before, then the person before from their first', () => {
  assert.deepEqual(previousRev({ story: 0, rev: 1 }), { story: 0, rev: 0 });
  assert.deepEqual(previousRev({ story: 1, rev: 0 }), { story: 0, rev: 0 });
  assert.equal(previousRev({ story: 0, rev: 0 }), null);
  assert.equal(previousPerson({ story: 0, rev: 2 }), null);
});

test('the Revs a few quick moves away, the nearest first', () => {
  const near = (at, reach) =>
    withinReach(STORIES, at, unseen, reach).map((r) => r.identifier);
  assert.deepEqual(near({ story: 1, rev: 0 }, 1), ['Bo80', 'Cy60', 'Ana40']);
  // Nothing past either end.
  assert.deepEqual(near({ story: 1, rev: 0 }, 9), ['Bo80', 'Cy60', 'Ana40']);
  assert.deepEqual(near({ story: 0, rev: 1 }, 2), [
    'Ana90',
    'Bo50',
    'Ana40',
    'Cy60',
  ]);
});

test('the Revs around the one on screen, the most needed first', () => {
  const roles = (at, videos = 4) =>
    slidesAround(STORIES, at, unseen, videos)
      .map((s) => `${s.role}:${s.rev.identifier}${s.video ? '*' : ''}`)
      .join(' ');
  assert.equal(
    roles({ story: 0, rev: 1 }),
    'on:Ana70* after:Ana90* right:Bo50* before:Ana40*'
  );
  // The last Rev of a person: what plays next is the next person.
  assert.equal(
    roles({ story: 1, rev: 1 }),
    'on:Bo80* right:Cy60* before:Bo50* left:Ana40*'
  );
  assert.equal(
    roles({ story: 1, rev: 0 }, 3),
    'on:Bo50* after:Bo80* right:Cy60* left:Ana40'
  );
  assert.equal(
    roles({ story: 0, rev: 0 }),
    'on:Ana40* after:Ana70* right:Bo50* ahead:Ana90*'
  );
  assert.equal(
    roles({ story: 2, rev: 0 }),
    'on:Cy60* left:Ana40*'.replace('Ana40', 'Bo50')
  );
});

test('the videos load one after the other, the one on screen first', () => {
  const order = slidesAround(STORIES, { story: 0, rev: 1 }, unseen, 4);
  const now = (load) =>
    inTurn(order, (id) => load[id])
      .map((s) => `${s.rev.identifier}${s.video ? '*' : ''}`)
      .join(' ');
  // Just opened: only the one on screen, also while it is on its way.
  assert.equal(now({}), 'Ana70* Ana90 Bo50 Ana40');
  assert.equal(now({ Ana70: 'busy' }), 'Ana70* Ana90 Bo50 Ana40');
  // Then the next, one at a time.
  assert.equal(now({ Ana70: 'there' }), 'Ana70* Ana90* Bo50 Ana40');
  assert.equal(
    now({ Ana70: 'there', Ana90: 'there', Bo50: 'busy' }),
    'Ana70* Ana90* Bo50* Ana40'
  );
  // Moved on to one that is not there yet: what is there stays, what is on its way gives way.
  assert.equal(
    now({ Ana70: 'busy', Ana90: 'busy', Bo50: 'there' }),
    'Ana70* Ana90 Bo50* Ana40'
  );
});

test('a video the phone has no room for does not hold up the others', () => {
  const order = slidesAround(STORIES, { story: 1, rev: 0 }, unseen, 3);
  assert.deepEqual(
    inTurn(order, () => 'there').map((s) => s.video),
    [true, true, true, false]
  );
});

test('a tap: back at the left, on at the right, pause between', () => {
  assert.equal(tapZone(0.1), 'back');
  assert.equal(tapZone(0.29), 'back');
  assert.equal(tapZone(0.31), 'middle');
  assert.equal(tapZone(0.64), 'middle');
  assert.equal(tapZone(0.66), 'forward');
});

test('the speed of a finger is that of its last moment', () => {
  const samples = [
    { x: 0, y: 0, t: 0 },
    { x: 10, y: 0, t: 200 },
    { x: 60, y: 5, t: 250 },
  ];
  assert.deepEqual(releaseSpeed(samples, 260), { vx: 1, vy: 0.1 });
  // It stood still before it lifted.
  assert.deepEqual(releaseSpeed(samples, 400), { vx: 0, vy: 0 });
  assert.deepEqual(releaseSpeed([], 0), { vx: 0, vy: 0 });
  assert.deepEqual(releaseSpeed(samples.slice(0, 1), 5), { vx: 0, vy: 0 });
});

test('a quick flick a busy page tells with one move, or only its lift, still has its speed', () => {
  const merged = [
    { x: 300, y: 0, t: 0 },
    { x: 120, y: 0, t: 140 },
  ];
  assert.ok(Math.abs(releaseSpeed(merged, 148).vx + 180 / 140) < 1e-9);
  // Two moves close together at the end, the rest merged before them.
  const late = [
    { x: 400, y: 0, t: 0 },
    { x: 340, y: 0, t: 30 },
    { x: 150, y: 0, t: 200 },
    { x: 140, y: 0, t: 210 },
  ];
  assert.equal(releaseSpeed(late, 215).vx, (140 - 340) / 180);
  // Held still before lifting is still no speed.
  assert.deepEqual(releaseSpeed(merged, 260), { vx: 0, vy: 0 });
});

test('let go of, it goes on at the finger’s speed and never takes long', () => {
  const start = ({ duration, easing }, left) => {
    const [x1, y1] = easing.match(/[\d.]+/g).map(Number);
    return ((y1 / x1) * left) / duration;
  };
  const fast = releaseTiming(300, 2);
  assert.ok(fast.duration <= 260 && fast.duration >= 140);
  assert.ok(Math.abs(start(fast, 300) - 2) < 0.05);
  assert.deepEqual(releaseTiming(300, 0), {
    duration: 260,
    easing: 'cubic-bezier(0.2, 0, 0.35, 1)',
  });
  assert.equal(releaseTiming(10, 5).duration, 140);
});

test('pulled past the end it gives less and less', () => {
  assert.equal(rubberBand(0, 60), 0);
  assert.ok(rubberBand(60, 60) === 30);
  assert.ok(rubberBand(5000, 60) < 60);
});

test('two sides of a turn meet at one edge, with nothing between them', () => {
  for (const off of [0, 0.2, 0.5, 0.9, 1]) {
    const leaving = turnFace(-off, 400);
    const coming = turnFace(1 - off, 400);
    const x = (f) => Number(f.transform.match(/translate3d\((-?[\d.]+)px/)[1]);
    // The leaving one's right edge and the coming one's left edge do not turn: they are there.
    assert.ok(Math.abs(x(leaving) + 400 - x(coming)) < 0.02);
    if (off > 0) assert.equal(leaving.origin, '100% 50%');
    assert.equal(coming.origin, '0% 50%');
  }
  assert.equal(turnFace(0, 400).shade, 0);
  assert.match(turnFace(0, 400, 'y').transform, /rotateX\(0deg\)/);
  assert.match(
    turnFace(-0.5, 800, 'y').transform,
    /translate3d\(0, -400px, 0\) rotateX\(19deg\)/
  );
});

test('a sheet goes away pulled far enough or flicked down, not when pushed back up', () => {
  assert.equal(sheetGoes(80, 0), true);
  assert.equal(sheetGoes(80, -0.8), false);
  assert.equal(sheetGoes(40, 0.2), false);
  assert.equal(sheetGoes(40, 0.9), true);
  assert.equal(sheetGoes(10, 3), false);
  // Down it follows the finger, up it gives a little.
  assert.equal(sheetPlace(50), 50);
  assert.equal(sheetPlace(-60), -10);
});

// ---------------------------------------------------------------- the wheel

/** A wheel at the given times (ms) with the given moves. */
function wheel(events, o) {
  let t = 0;
  const step = wheelSteps({ now: () => t, ...o });
  return events.map(([at, dy]) => {
    t = at;
    return step(dy);
  });
}
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('one notch of a mouse wheel: one step, down or up', () => {
  assert.deepEqual(wheel([[0, 100]]), [1]);
  assert.deepEqual(wheel([[0, -100]]), [-1]);
});

test('a wheel turned on (notches close together): still one step', () => {
  const out = wheel([0, 40, 80, 120, 160, 200].map((t) => [t, 100]));
  assert.equal(sum(out), 1);
  assert.equal(out[0], 1);
});

test('a touch pad swipe with a long slowing tail: one step', () => {
  const ev = [];
  let dy = 60;
  for (let t = 0; t <= 1500; t += 16) {
    ev.push([t, Math.max(1, Math.round(dy))]);
    dy *= 0.95;
  }
  assert.equal(sum(wheel(ev)), 1);
});

test('a gentle touch pad (small moves) still steps once it has moved enough', () => {
  const out = wheel([0, 16, 32, 48, 64, 80, 96].map((t) => [t, 6]));
  assert.equal(sum(out), 1);
  assert.equal(out.indexOf(1), 4);
});

test('two notches with a pause between them: two steps', () => {
  assert.deepEqual(
    wheel([
      [0, 100],
      [500, 100],
    ]),
    [1, 1]
  );
});

test('a new push during a tail starts a second step (not before the first has settled)', () => {
  const tail = [];
  for (let t = 0; t <= 600; t += 20) tail.push([t, Math.max(2, 40 - t / 20)]);
  const early = wheel([...tail.slice(0, 5), [100, 90]]);
  assert.equal(sum(early), 1, 'a push 100 ms after the step is part of it');
  const late = wheel([...tail, [620, 90]]);
  assert.equal(sum(late), 2);
});

test('tiny moves alone never step', () => {
  assert.deepEqual(wheel([[0, 1]]), [0]);
});

test('a swipe handed over late by a busy page counts by when its events were made', () => {
  // Handled 300 ms apart (the page was busy), made 16 ms apart.
  let handled = 0;
  const step = wheelSteps({ now: () => handled });
  const out = [42, 37, 33, 29, 25, 22, 20].map((dy, i) => {
    handled = i * 300;
    return step(dy, i * 16);
  });
  assert.equal(sum(out), 1);
  // Without the times they were made, each would be a gesture of its own.
  handled = 0;
  const late = wheelSteps({ now: () => handled });
  const each = [42, 37, 33].map((dy, i) => {
    handled = i * 300;
    return late(dy);
  });
  assert.equal(sum(each), 3);
});

// ---------------------------------------------------------------- the grid of all Revs

test('the grid: your own Revs first, one row for each person', () => {
  const grown = growStories(
    STORIES,
    [
      { key: 'week', revs: LIST },
      { key: 'past0', revs: [rev('Ana', 9), rev('Ed', 8)] },
    ],
    oldest
  );
  const rows = gridRows(grown, new Set(['cy']), oldest);
  assert.equal(names(rows), 'Cy Ana Bo Ed');
  assert.equal(ids(rows), 'Cy60 | Ana9 Ana40 Ana70 Ana90 | Bo50 Bo80 | Ed8');
  assert.equal(new Set(rows.map((r) => r.key)).size, 4);
});

test('the Revs page: people with something new first, of them the ones you subscribe to', () => {
  const people = growStories(
    [],
    week(rev('Ana', 90), rev('Bo', 80), rev('Cy', 60), rev('Di', 50)),
    oldest
  );
  const order = (seen, subscribed = []) =>
    names(orderPeople(people, seenOf(...seen), new Set(subscribed)));
  assert.equal(order([]), 'Ana Bo Cy Di');
  assert.equal(order(['Ana90']), 'Bo Cy Di Ana');
  assert.equal(order(['Ana90'], ['di', 'ana']), 'Di Bo Cy Ana');
});

test('a reply of only an emoji or two is a reaction', () => {
  for (const yes of ['❤️', '🔥🔥', '👍🏽', ' 😂 ', '👨‍👩‍👧'])
    assert.equal(isReaction(yes), true, yes);
  for (const no of ['', 'nice', '🔥 wow', '1', '#', '10'])
    assert.equal(isReaction(no), false, no);
});

test('who reacted: a line for each person, the newest first', () => {
  const people = reactionsOf(
    [
      { name: 'Ana', at: 5 },
      { name: 'Bo', at: 9 },
      { name: 'ana', at: 3 },
    ],
    [
      { name: 'Cy', text: '🔥', createdAt: 20 },
      { name: 'Ana', text: '😂', createdAt: 12 },
      { name: 'Ana', text: '😂', createdAt: 13 },
      { name: 'Bo', text: 'so good', createdAt: 30 },
      { name: 'Di', text: '👏', createdAt: 40, state: 'sending' },
    ]
  );
  assert.deepEqual(
    people.map((p) => [p.name, p.liked, p.emojis.join('')]),
    [
      ['Cy', false, '🔥'],
      ['Ana', true, '😂'],
      ['Bo', true, ''],
    ]
  );
});

test('made ready by turns: the person’s next Rev and the next people’s, then the rest', () => {
  const order = (at, seen = unseen, can = () => true, people = 3) =>
    readyOrder(STORIES, at, seen, can, people)
      .map((r) => r.identifier)
      .join(' ');
  assert.equal(order({ story: 0, rev: 0 }), 'Ana40 Ana70 Bo50 Ana90 Cy60 Bo80');
  // Nothing on screen yet: from the top.
  assert.equal(order(null), 'Ana40 Ana70 Bo50 Ana90 Cy60 Bo80');
  // The next person starts at the first one not watched.
  assert.equal(
    order({ story: 0, rev: 1 }, seenOf('Bo50')),
    'Ana70 Ana90 Bo80 Cy60 Bo50'
  );
  // Nobody of Bo's can be had now: Cy is the next person; Bo's come last, for their next try.
  assert.equal(
    order({ story: 0, rev: 0 }, unseen, (r) => r.name !== 'Bo'),
    'Ana40 Ana70 Cy60 Ana90 Bo50 Bo80'
  );
  assert.equal(
    order({ story: 0, rev: 0 }, unseen, () => true, 1),
    'Ana40 Ana70 Bo50 Ana90 Bo80 Cy60'
  );
  assert.equal(order({ story: 2, rev: 0 }), 'Cy60');
  assert.deepEqual(
    readyOrder([], null, unseen, () => true, 3),
    []
  );
});

test('someone with ten Revs does not keep the next people waiting', () => {
  const stories = growStories(
    [],
    week(
      ...Array.from({ length: 10 }, (_, i) => rev('Ana', 100 + i)),
      rev('Bo', 50),
      rev('Cy', 40),
      rev('Di', 30),
      rev('Ed', 20)
    ),
    oldest
  );
  const soon = readyOrder(
    stories,
    { story: 0, rev: 0 },
    unseen,
    () => true,
    3
  ).slice(0, 7);
  assert.equal(
    soon.map((r) => r.identifier).join(' '),
    'Ana100 Ana101 Bo50 Ana102 Cy40 Ana103 Di30'
  );
});

test('how many people are left to go on to', () => {
  const at = { story: 0, rev: 2 };
  assert.equal(
    peopleAfter(STORIES, at, () => true),
    2
  );
  assert.equal(
    peopleAfter(STORIES, at, (r) => r.identifier !== 'Cy60'),
    1
  );
  assert.equal(
    peopleAfter(STORIES, { story: 2, rev: 0 }, () => true),
    0
  );
  assert.equal(
    peopleAfter(STORIES, null, () => true),
    3
  );
});
