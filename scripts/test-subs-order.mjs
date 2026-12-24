// The Subscriptions page's channel row, newest publisher first (src/qt/lib/subsOrder.ts): the order
// itself, and when each channel last published as read from a fake node that searches as the real
// one does (filters, then one row per channel in mode LATEST; with its cache off, LATEST first).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-subs-order.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byLastPublished, keepOrder, lastPublished, nameCost, nameGroups, NAMES_BUDGET, PAST_PAGE } from '../src/qt/lib/subsOrder.ts';

const VIDEO = { params: { service: 'DOCUMENT', identifier: 'qtube_vid_' }, counts: (r) => r.size > 64 && r.identifier.endsWith('_metadata') };
const REV = { params: { service: 'DOCUMENT', identifier: 'REV-', prefix: true, description: 'rv1;v;' }, counts: (r) => r.size > 64 };
const KINDS = [VIDEO, REV];

const video = (name, created, o = {}) => ({ name, service: 'DOCUMENT', identifier: `qtube_vid_${o.id ?? created}_metadata`, size: o.size ?? 4000, created, metadata: { description: '' } });
const deleted = (name, created) => video(name, created, { size: 32 });
const rev = (name, created, o = {}) => ({ name, service: 'DOCUMENT', identifier: `REV-${created}`, size: o.size ?? 900, created, metadata: { description: o.photo ? 'rv1;i;' : 'rv1;v;12000' } });

/** A node over `rows`: every search is recorded in `calls`. `cacheOff`: LATEST before the filters. */
function fakeNode(rows, { cacheOff = false } = {}) {
  const calls = [];
  const has = (v, term, prefix) => (prefix ? String(v ?? '').toLowerCase().startsWith(term.toLowerCase()) : String(v ?? '').toLowerCase().includes(term.toLowerCase()));
  const latest = (list) => {
    const best = new Map();
    for (const r of list) {
      const k = `${r.name}\n${r.service}`;
      if (!best.has(k) || best.get(k).created < r.created) best.set(k, r);
    }
    return [...best.values()];
  };
  const search = async (p) => {
    calls.push(p);
    const prefix = p.prefix === true;
    const names = p.name ? [].concat(p.name).map((n) => n.toLowerCase()) : null;
    let list = cacheOff && p.mode === 'LATEST' ? latest(rows) : rows;
    list = list.filter(
      (r) =>
        (!p.service || r.service === p.service) &&
        (!p.identifier || has(r.identifier, p.identifier, prefix)) &&
        (!p.description || has(r.metadata?.description, p.description, prefix)) &&
        (!names || names.includes(r.name.toLowerCase())) &&
        (p.before == null || r.created < p.before) &&
        (p.after == null || r.created > p.after),
    );
    if (!cacheOff && p.mode === 'LATEST') list = latest(list);
    list = [...list].sort((a, b) => (p.reverse ? b.created - a.created : a.created - b.created));
    list = list.slice(p.offset ?? 0);
    return p.limit > 0 ? list.slice(0, p.limit) : list;
  };
  return { search, calls };
}
const asObject = (m) => Object.fromEntries([...m].sort());

// ---------------------------------------------------------------- the order

test('newest first; channels with nothing found go last, by name', () => {
  const last = new Map([
    ['beta', 300],
    ['delta', 500],
    ['alpha', 100],
  ]);
  assert.deepEqual(byLastPublished(['Alpha', 'Zed', 'beta', 'Delta', 'echo'], last), ['Delta', 'beta', 'Alpha', 'echo', 'Zed']);
});

test('a tie goes by name, whatever the capitals; numbers in names count as numbers', () => {
  const last = new Map([
    ['b channel', 700],
    ['a channel', 700],
    ['chan 10', 700],
    ['chan 9', 700],
  ]);
  assert.deepEqual(byLastPublished(['chan 10', 'B Channel', 'chan 9', 'a channel'], last), ['a channel', 'B Channel', 'chan 9', 'chan 10']);
  // Nothing found for any: by name the same way.
  assert.deepEqual(byLastPublished(['zz', 'Ab', 'aa', '1thousandx', '360 Vroomers'], new Map()), ['1thousandx', '360 Vroomers', 'aa', 'Ab', 'zz']);
});

test('names are matched whatever their capitals, and two that differ only in capitals keep one order', () => {
  const last = new Map([['mixedcase', 900]]);
  assert.deepEqual(byLastPublished(['Old', 'MiXeDcAsE'], new Map([...last, ['old', 1]])), ['MiXeDcAsE', 'Old']);
  const a = byLastPublished(['abc', 'ABC', 'Abc'], new Map());
  const b = byLastPublished(['Abc', 'abc', 'ABC'], new Map());
  assert.deepEqual(a, b);
  assert.deepEqual(a, ['ABC', 'Abc', 'abc']);
});

test('the order shown stays: channels that go leave their place, new ones come after, newest first', () => {
  const shown = ['C', 'A', 'B'];
  assert.equal(keepOrder(shown, ['A', 'B', 'C'], new Map()), shown, 'the same array when nothing changed');
  assert.deepEqual(keepOrder(shown, ['A', 'C'], new Map()), ['C', 'A']);
  assert.deepEqual(
    keepOrder(shown, ['A', 'B', 'C', 'old', 'New'], new Map([['new', 50], ['a', 9999]])),
    ['C', 'A', 'B', 'New', 'old'],
    'A published since: it stays where it is until the next visit',
  );
  // The spelling of the list now is used.
  assert.deepEqual(keepOrder(shown, ['a', 'B', 'C'], new Map()), ['C', 'a', 'B']);
});

test('channels that joined keep their places too when what is known changes', () => {
  const names = ['Sub A', 'Sub B', 'Fol X', 'Fol Y', 'Fol Z'];
  // The row settled with the subscriptions; the followed channels came in after, nothing known of them.
  const once = keepOrder(['Sub A', 'Sub B'], names, new Map());
  assert.deepEqual(once, ['Sub A', 'Sub B', 'Fol X', 'Fol Y', 'Fol Z']);
  // The node's answer for all of them comes later: nothing moves.
  const later = new Map([['fol z', 900], ['fol y', 800], ['fol x', 700], ['sub b', 999]]);
  assert.equal(keepOrder(once, names, later), once);
  // Placed by what was known when they joined.
  assert.deepEqual(keepOrder(['Sub A', 'Sub B'], names, later), ['Sub A', 'Sub B', 'Fol Z', 'Fol Y', 'Fol X']);
});

const cost = nameCost;
const size = (g) => g.reduce((n, x) => n + cost(x), 0);

test('a name costs what it adds to the address', () => {
  assert.equal(nameCost('abc'), '&name=abc'.length);
  assert.equal(nameCost('a b'), '&name=a+b'.length);
  assert.equal(nameCost('Nº'), '&name=N%C2%BA'.length);
});

test('names are sent in groups short enough for one search address each, the groups about the same size', () => {
  const names = Array.from({ length: 400 }, (_, i) => `Channel name number ${i} ü`);
  const groups = nameGroups(names);
  assert.equal(groups.length, Math.ceil(size(names) / NAMES_BUDGET));
  assert.deepEqual(groups.flat(), names);
  for (const g of groups) assert.ok(size(g) <= NAMES_BUDGET);
  const sizes = groups.map(size);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 2 * Math.max(...names.map(cost)), `${sizes}`);
  assert.deepEqual(nameGroups(['a', 'b']), [['a', 'b']]);
  assert.deepEqual(nameGroups([]), []);
  // A name longer than the budget still goes, alone.
  assert.deepEqual(nameGroups(['x'.repeat(50), 'y'], 20), [['x'.repeat(50)], ['y']]);
  assert.deepEqual(nameGroups(['y', 'x'.repeat(50), 'z'], 20), [['y'], ['x'.repeat(50)], ['z']]);
  // Uneven names: every group within the budget, none left with a name or two of its own.
  const mixed = Array.from({ length: 300 }, (_, i) => (i % 7 ? `c${i}` : `A much longer channel name with spaces ${i}`));
  const g2 = nameGroups(mixed, 1000);
  assert.deepEqual(g2.flat(), mixed);
  assert.ok(g2.every((g) => size(g) <= 1000));
  assert.ok(Math.min(...g2.map(size)) > 1000 / 2, `${g2.map(size)}`);
});

test('310 channels with names like the ones followed go in one search', () => {
  // About 20 characters a name once written in the address, as in a list of 310 real channels.
  const names = Array.from({ length: 310 }, (_, i) => `Channel No ${String(i).padStart(3, '0')}`);
  assert.ok(size(names) > 6000 && size(names) <= NAMES_BUDGET, `${size(names)}`);
  assert.equal(nameGroups(names).length, 1);
});

// ---------------------------------------------------------------- when each channel last published

test('one search per kind for all the channels: the newest video or Rev of each', async () => {
  const node = fakeNode([
    video('Alpha', 1000),
    video('Alpha', 5000),
    video('Beta', 4000),
    rev('Beta', 9000),
    rev('Gamma', 3000),
    rev('Gamma', 8000, { photo: true }),
    video('Someone else', 99999),
  ]);
  const last = await lastPublished(['Alpha', 'Beta', 'Gamma', 'Quiet'], KINDS, node.search);
  assert.deepEqual(asObject(last), { alpha: 5000, beta: 9000, gamma: 3000 });
  const latest = node.calls.filter((c) => c.mode === 'LATEST');
  assert.equal(latest.length, 2);
  for (const c of latest) {
    assert.equal(c.exactmatchnames, true);
    assert.deepEqual(c.name, ['Alpha', 'Beta', 'Gamma', 'Quiet']);
  }
  // The channels a kind did not list are looked for once more, together: nothing there.
  const further = node.calls.filter((c) => c.mode === 'ALL');
  assert.equal(further.length, 2);
  assert.deepEqual(further.find((c) => c.identifier === 'qtube_vid_').name, ['Gamma', 'Quiet']);
  assert.deepEqual(further.find((c) => c.identifier === 'REV-').name, ['Alpha', 'Quiet']);
});

test('every channel listed by every kind: no further search', async () => {
  const node = fakeNode([video('Alpha', 1000), rev('Alpha', 2000), video('Beta', 3000), rev('Beta', 500)]);
  const last = await lastPublished(['Alpha', 'Beta'], KINDS, node.search);
  assert.deepEqual(asObject(last), { alpha: 2000, beta: 3000 });
  assert.deepEqual(
    node.calls.map((c) => c.mode),
    ['LATEST', 'LATEST'],
  );
});

test('a channel whose newest video was deleted counts from its newest one still there; all deleted: none', async () => {
  const node = fakeNode([
    video('Alpha', 1000),
    video('Alpha', 2000),
    deleted('Alpha', 3000),
    deleted('Beta', 3500),
    deleted('Beta', 500),
    video('Gamma', 2500),
    rev('Beta', 100),
  ]);
  const last = await lastPublished(['Alpha', 'Beta', 'Gamma'], KINDS, node.search);
  assert.deepEqual(asObject(last), { alpha: 2000, beta: 100, gamma: 2500 });
  // Alpha and Beta are looked for together, once.
  const further = node.calls.filter((c) => c.mode === 'ALL' && c.identifier === 'qtube_vid_');
  assert.equal(further.length, 1);
  assert.deepEqual([...further[0].name].sort(), ['Alpha', 'Beta']);
});

test('names are matched whatever their capitals', async () => {
  const node = fakeNode([video('MixedCase', 7000), rev('UPPER', 6000)]);
  const last = await lastPublished(['mixedcase', 'upper'], KINDS, node.search);
  assert.deepEqual(asObject(last), { mixedcase: 7000, upper: 6000 });
});

test('looking further back pages through, then one last search for the channels still not found', async () => {
  const rows = [];
  // Busy: a deleted newest, then a live one a page down.
  for (let i = 0; i < 150; i++) rows.push(deleted('Busy', 100_000 - i));
  rows.push(video('Busy', 99_000));
  // Noise: hundreds of listings of its own that never count.
  for (let i = 0; i < 3 * PAST_PAGE + 50; i++) rows.push({ name: 'Noise', service: 'DOCUMENT', identifier: `x-qtube_vid_${i}`, size: 500, created: 90_000 - i });
  // Old: deleted newest, and its live video older than everything Noise has.
  rows.push(deleted('Old', 95_000), video('Old', 10));
  const node = fakeNode(rows);
  const last = await lastPublished(['Busy', 'Noise', 'Old'], [VIDEO], node.search);
  assert.deepEqual(asObject(last), { busy: 99_000, old: 10 });
  const kinds = node.calls.map((c) => c.mode);
  assert.deepEqual(kinds, ['LATEST', 'ALL', 'ALL', 'ALL', 'LATEST']);
  // Busy was found on the first page and is not asked for again.
  assert.deepEqual([...node.calls[2].name].sort(), ['Noise', 'Old']);
  // The last search starts where the pages ended.
  assert.ok(Number.isFinite(node.calls[4].before) && node.calls[4].before > 10);
  assert.deepEqual([...node.calls[4].name].sort(), ['Noise', 'Old']);
});

test('many channels: the LATEST searches are split into groups and their rows put together', async () => {
  const names = Array.from({ length: 600 }, (_, i) => `A rather long channel name ${String(i).padStart(3, '0')}`);
  const node = fakeNode(names.map((n, i) => video(n, 1000 + i)));
  const last = await lastPublished(names, [VIDEO], node.search);
  assert.equal(last.size, 600);
  assert.equal(last.get(names[599].toLowerCase()), 1599);
  assert.ok(node.calls.length > 1 && node.calls.length < 10);
  assert.ok(node.calls.every((c) => c.mode === 'LATEST' && c.limit === c.name.length));
});

test('a node whose LATEST comes before its filters (its cache off): the channels it misses are found further back', async () => {
  const rows = [video('Alpha', 1000), video('Alpha', 4000), rev('Beta', 5000), video('Beta', 2000)];
  // Every channel's newest DOCUMENT is something else, as with comments or other apps.
  rows.push({ name: 'Alpha', service: 'DOCUMENT', identifier: 'other_app_1', size: 100, created: 9000 });
  rows.push({ name: 'Beta', service: 'DOCUMENT', identifier: 'other_app_2', size: 100, created: 9000 });
  const node = fakeNode(rows, { cacheOff: true });
  const last = await lastPublished(['Alpha', 'Beta', 'Quiet'], KINDS, node.search);
  assert.deepEqual(asObject(last), { alpha: 4000, beta: 5000 });
  const all = node.calls.filter((c) => c.mode === 'ALL');
  assert.equal(all.length, 2);
  assert.ok(all.every((c) => c.limit === PAST_PAGE));
});

test('cache off, some channels found by LATEST and some not: the others still count', async () => {
  // Alpha's newest DOCUMENT is its video; Beta posted a video, then something else.
  const rows = [video('Alpha', 5000), video('Beta', 8000), { name: 'Beta', service: 'DOCUMENT', identifier: 'torq_post_1', size: 300, created: 9000 }];
  const on = await lastPublished(['Alpha', 'Beta'], [VIDEO], fakeNode(rows).search);
  const offNode = fakeNode(rows, { cacheOff: true });
  const off = await lastPublished(['Alpha', 'Beta'], [VIDEO], offNode.search);
  assert.deepEqual(asObject(on), { alpha: 5000, beta: 8000 });
  assert.deepEqual(asObject(off), { alpha: 5000, beta: 8000 });
  // Beta alone is looked for further back.
  assert.deepEqual(
    offNode.calls.filter((c) => c.mode === 'ALL').map((c) => c.name),
    [['Beta']],
  );
});

test('no channels: no search', async () => {
  const node = fakeNode([video('Alpha', 1)]);
  assert.equal((await lastPublished([], KINDS, node.search)).size, 0);
  assert.equal(node.calls.length, 0);
});

test('a failed search fails the whole answer (the page then goes by what it knew)', async () => {
  await assert.rejects(lastPublished(['Alpha'], KINDS, async () => Promise.reject(new Error('The node answered 500.'))), /500/);
});
