// Checks that lists and searches hold the videos whose title and description the node's own search
// does not have (src/qt/lib/missingDetails.ts, src/qt/lib/searchMatch.ts): every answer is the one a
// node with all details gives, page by page; what is asked of the node to get there, and what is
// not asked again; that a blocked name, a deleted or a changed listing never comes back by it; and
// that a list stays whole while titles are found or let go.
// The node is made up here, by Core's own rules for a search. Nothing is published.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-missing-details.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The app's modules import without extensions: they are compiled with the project's TypeScript as they load.
const hooks = `
import { readFile } from 'node:fs/promises';
let ts;
export async function initialize(data) { ts = (await import(data.typescript)).default; }
// The device's storage, in memory.
const idb = \`
const all = (globalThis.device ??= new Map());
export const createStore = (db, name) => db + '/' + name;
export const get = async (k, s) => structuredClone(all.get(s + ':' + k));
export const set = async (k, v, s) => void all.set(s + ':' + k, structuredClone(v));
export const del = async (k, s) => void all.delete(s + ':' + k);\`;
export async function resolve(specifier, context, next) {
  if (specifier === 'idb-keyval') return { url: 'data:text/javascript,' + encodeURIComponent(idb), shortCircuit: true };
  try {
    return await next(specifier, context);
  } catch (e) {
    if (!/^\\.\\.?\\//.test(specifier) || !/\\.tsx?(\\?.*)?$/.test(context.parentURL ?? '')) throw e;
    for (const end of ['.ts', '.tsx', '/index.ts']) {
      try { return await next(specifier + end, context); } catch {}
    }
    throw e;
  }
}
export async function load(url, context, next) {
  if (!/\\.tsx?(\\?.*)?$/.test(url) || url.includes('/node_modules/')) return next(url, context);
  const source = (await readFile(new URL(url), 'utf8')).replaceAll('import.meta.env', '({ DEV: false })');
  const { outputText } = ts.transpileModule(source, {
    fileName: url,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}`;
register('data:text/javascript,' + encodeURIComponent(hooks), {
  data: { typescript: pathToFileURL(root + 'node_modules/typescript/lib/typescript.js').href },
});

// What the modules touch of a browser: Hub opens the page at its node's address. Time passes faster.
const PACE = 100;
globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout: (fn, ms) => setTimeout(fn, ms / PACE), clearTimeout };
globalThis.document = { documentElement: { dataset: {} } };
globalThis.location = { hostname: '127.0.0.1' };
// One tab at a time, as the browser's locks do it.
const held = new Set();
Object.defineProperty(globalThis.navigator, 'locks', {
  configurable: true,
  value: {
    async request(name, _options, run) {
      if (held.has(name)) return run(null);
      held.add(name);
      try {
        return await run({ name });
      } finally {
        held.delete(name);
      }
    },
  },
});

// ---------------------------------------------------------------- the node

const T0 = 1_700_000_000_000;
let node;
const freshNode = () => ({
  rows: [],
  blocked: [],
  searches: [],
  asked: [],
  /** Listings it gives no answer for. */
  silent: new Set(),
  down: false,
  /** It does not say which names it lists. */
  noNames: false,
  /** What an answer waits for: `(url) => promise`. */
  hold: undefined,
});

/** A search by Core's rules (HSQLDBCacheUtils.filterList). `whole`: a node whose search has every row's details. */
function searchNode(url, whole = false) {
  const p = new URL(url, 'http://node.test').searchParams;
  const starts = p.get('prefix') === 'true';
  const test = (value, term) => value != null && (starts ? value.toLowerCase().startsWith(term.toLowerCase()) : value.toLowerCase().includes(term.toLowerCase()));
  const meta = (r) => (r.bare && !whole ? undefined : r.details);
  let out = node.rows.filter((r) => {
    const m = meta(r);
    if (p.has('after') && !(r.created > Number(p.get('after')))) return false;
    if (p.has('before') && !(r.created < Number(p.get('before')))) return false;
    if (p.has('excludeblocked') && node.blocked.includes(r.name)) return false;
    if (r.service !== p.get('service')) return false;
    if (p.has('query') && ![r.name, r.identifier, m?.title, m?.description].some((v) => test(v, p.get('query')))) return false;
    if (p.has('identifier') && !test(r.identifier, p.get('identifier'))) return false;
    if (p.has('title') && !test(m?.title, p.get('title'))) return false;
    if (p.has('description') && !test(m?.description, p.get('description'))) return false;
    if (p.has('keywords') && !(m?.description != null && p.getAll('keywords').some((k) => m.description.toLowerCase().includes(k.toLowerCase())))) return false;
    const names = p.getAll('name').map((n) => n.toLowerCase());
    if (!names.length) return true;
    return p.get('exactmatchnames') === 'true' ? names.includes(r.name.toLowerCase()) : names.some((n) => test(r.name, n));
  });
  if ((p.get('mode') ?? 'LATEST') === 'LATEST') {
    const latest = new Map();
    for (const r of out) if (!(latest.get(r.name)?.created >= r.created)) latest.set(r.name, r);
    out = [...latest.values()];
  }
  out.sort((a, b) => (p.get('reverse') === 'true' ? b.created - a.created : a.created - b.created));
  out = out.slice(Number(p.get('offset') ?? 0));
  const limit = Number(p.get('limit') ?? 0);
  if (limit) out = out.slice(0, limit);
  return out.map((r) => {
    const { bare: _bare, details: _details, ...row } = r;
    const m = p.get('includemetadata') === 'true' && meta(r);
    return m ? { ...row, metadata: { ...m } } : row;
  });
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url) => {
  await new Promise((r) => setTimeout(r, 1));
  if (node.down) throw new TypeError('no node');
  const { pathname, searchParams } = new URL(String(url), 'http://node.test');
  if (pathname === '/arbitrary/resources/search') {
    node.searches.push(String(url));
    if (node.noNames && searchParams.get('mode') === 'LATEST') return json({ error: 1 }, 500);
    await node.hold?.(searchParams);
    return json(searchNode(String(url)));
  }
  const [, , , service, name, identifier] = pathname.split('/').map(decodeURIComponent);
  const r = node.rows.find((x) => x.service === service && x.name === name && x.identifier === identifier);
  node.asked.push(identifier);
  await node.hold?.(identifier);
  if (node.silent.has(identifier)) throw new DOMException('too slow', 'TimeoutError');
  return r?.details ? json({ ...r.details, files: ['x.json'], mimeType: 'application/json' }) : json({ error: 1401 }, 404);
};

// ---------------------------------------------------------------- the app

const at = (p) => pathToFileURL(root + p).href;
const C = await import(at('src/qt/lib/core.ts'));
const D = await import(at('src/qt/lib/deepIndex.ts'));
const G = await import(at('src/qt/lib/gone.ts'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The device's clock, moved on by a test. */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const clock = Date.now;
let ahead = 0;
Date.now = () => clock() + ahead;
/** A promise and what fulfils it. */
const gate = () => {
  let open;
  const wait = new Promise((r) => (open = r));
  return { wait, open };
};
const until = async (what, fine) => {
  for (let i = 0; i < 400; i++) {
    if (fine()) return;
    await sleep(5);
  }
  assert.fail(`waited in vain for: ${what}`);
};

let visits = 0;
/** Q-Tube opened again on this device (what it kept is still there). */
const visit = () => import(`${at('src/qt/lib/missingDetails.ts')}?visit=${++visits}`);
const RECORD = 'qtube-cache-v2/kv:missing-details-v1';
const kept = () => globalThis.device?.get(RECORD);
/** Opens it and lets it read what is missing. */
async function readAll() {
  const was = kept()?.at ?? 0;
  const app = await visit();
  const stop = app.startMissingDetails();
  await until('the end of the reading', () => kept() && kept().at !== was && kept().whole && !held.size);
  await sleep(5);
  stop();
  return app;
}
const ids = (rows) => rows.map((r) => r.identifier);
/** The app's answer (not one it shares with the same search a moment ago). */
const search = (params) => D.searchRows({ includemetadata: true, reverse: true, ...params }, undefined);

const video = (n, extra = {}) => ({
  name: 'Ann',
  service: 'DOCUMENT',
  identifier: `qtube_vid_video-${n}_aaaaaa_metadata`,
  size: 5000,
  created: T0 + n * 1000,
  details: { title: `Video ${n}`, description: '**category:1;subcategory:104;code:abc**words', tags: ['qtube_vid_'] },
  ...extra,
});

beforeEach(async () => {
  await until('the end of the last reading', () => !held.size);
  globalThis.device?.clear();
  ahead = 0;
  node = freshNode();
  C.setSearchAnswer((address, ask) => ask(address));
  // What an earlier test found deleted.
  for (let n = 0; n < 90; n++) G.clearGone('Ann', video(n).identifier);
});

// ---------------------------------------------------------------- the same answers as a node with all details

test('every search gives what a node with all details gives, page by page', async () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const names = ['Ann', 'Bob TV', 'Movie Club', 'anna'];
  for (let n = 0; n < 420; n++) {
    const list = random() < 0.15;
    node.rows.push({
      name: pick(names),
      service: list ? 'PLAYLIST' : 'DOCUMENT',
      identifier: list ? `qtube_playlist_${pick(['lost', 'firefly'])}-${n}_x` : `qtube_vid_${pick(['lost', 'firefly', 'news'])}-${n}_x_metadata`,
      size: 4000 + n,
      created: T0 + n * 1000,
      ...(random() < 0.2 ? { updated: T0 + n * 1000 + 500 } : {}),
      details: { title: pick(['Lost S01E0', 'Firefly ', 'The News ', 'MOVIE ']) + n, description: `**category:${pick([1, 2, 14])};subcategory:${pick([101, 104, ''])};code:x**${pick(['lost', 'Ann', ''])}` },
      bare: random() < 0.35,
    });
  }
  await readAll();
  assert.equal(new Set(node.asked).size, node.asked.length, 'each once');
  const some = {
    service: ['DOCUMENT', 'DOCUMENT', 'PLAYLIST'],
    identifier: ['qtube_vid_', 'qtube_', 'lost', undefined],
    prefix: [undefined, true, false],
    description: [undefined, 'category:1;', '**category:2;', 'CATEGORY:14;'],
    title: [undefined, undefined, 'lost', 'The'],
    query: [undefined, undefined, 'lost', 'ann', 'S01E01'],
    keywords: [undefined, undefined, ['subcategory:104;'], ['subcategory:101;', 'subcategory:104;']],
    name: [undefined, undefined, ['Ann'], ['ann', 'BOB TV']],
    exactmatchnames: [undefined, true],
    before: [undefined, undefined, T0 + 200_000, T0 + 200_001],
    after: [undefined, undefined, undefined, T0 + 50_000],
    reverse: [true, true, false],
    includemetadata: [true, true, false],
    limit: [undefined, 1, 7, 24, 100, 500],
    offset: [undefined, 0, 5, 24, 60, 100, 419],
  };
  let added = 0;
  for (let i = 0; i < 600; i++) {
    const params = Object.fromEntries(Object.entries(some).map(([key, values]) => [key, pick(values)]));
    const address = '/arbitrary/resources/search' + C.query({ mode: 'ALL', excludeblocked: true, ...params });
    const rows = await search(params);
    const want = searchNode(address, true);
    assert.deepEqual(ids(rows), ids(want), address);
    assert.deepEqual(
      rows.map((r) => r.metadata?.title),
      want.map((r) => r.metadata?.title),
      address,
    );
    if (ids(searchNode(address)).join() !== ids(want).join()) added++;
  }
  assert.ok(added > 120, `${added} of the searches had something left out`);
});

test('a list read page after page has every video once, and ends', async () => {
  for (let n = 0; n < 90; n++) node.rows.push(video(n, { bare: n % 3 === 0 }));
  await readAll();
  for (const size of [10, 30, 45, 90]) {
    const seen = [];
    for (let offset = 0; ; offset += size) {
      const rows = await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', description: 'category:1;', limit: size, offset });
      seen.push(...ids(rows));
      if (rows.length < size) break;
    }
    assert.deepEqual(seen, ids(node.rows).reverse(), `pages of ${size}`);
  }
  // The way feeds page: from the last one shown on.
  const seen = [];
  for (let before; ; ) {
    const rows = await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', keywords: ['category:1;'], limit: 24, before });
    seen.push(...ids(rows));
    if (rows.length < 24) break;
    before = rows.at(-1).created;
  }
  assert.deepEqual(seen, ids(node.rows).reverse());
});

test('searches that need nothing more go to the node as they are', async () => {
  node.rows = [video(1, { bare: true }), video(2)];
  await readAll();
  node.searches.length = 0;
  await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', name: ['Ann'], exactmatchnames: true, limit: 24, offset: 24 });
  await search({ service: 'BLOG_COMMENT', identifier: 'qtube_cmt_', limit: 5, offset: 5 });
  await search({ service: 'DOCUMENT', identifier: 'qtube_like_', limit: 5, offset: 5 });
  assert.deepEqual(
    node.searches.map((s) => new URL(s, 'http://x').searchParams.get('offset')),
    ['24', '5', '5'],
  );
});

// ---------------------------------------------------------------- what is asked of the node

test('nothing is asked before the first list shows, nor by a phone or a page of another node', async () => {
  node.rows = [video(1, { bare: true })];
  const app = await visit();
  const stop = app.startMissingDetails();
  await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', limit: 5 });
  assert.equal(node.searches.length, 1);
  stop();
  await sleep(120);
  assert.equal(node.searches.length, 1, 'stopped before it began');

  globalThis.location = { hostname: 'ext-node.qortal.link' };
  try {
    const other = await visit();
    other.startMissingDetails();
    await sleep(120);
    assert.equal(node.searches.length, 1);
    assert.equal(node.asked.length, 0);
  } finally {
    globalThis.location = { hostname: '127.0.0.1' };
  }
});

test('each version is asked for once; a later visit reads only what is new', async () => {
  for (let n = 0; n < 40; n++) node.rows.push(video(n, { bare: n % 2 === 0 }));
  node.rows.push(video(50, { bare: true, details: undefined }));
  await readAll();
  assert.equal(node.asked.length, 21, '20 with details and one published without any');
  assert.equal(kept().rows.filter((r) => r.metadata).length, 20);

  node.asked.length = node.searches.length = 0;
  node.rows.push(video(60, { bare: true }), video(61));
  await readAll();
  assert.deepEqual(node.asked, [video(60).identifier]);
  const listings = node.searches.map((s) => new URL(s, 'http://x').searchParams).filter((p) => p.get('mode') === 'ALL');
  assert.deepEqual(
    listings.map((p) => [p.get('service'), Number(p.get('after'))]),
    [
      ['PLAYLIST', 0],
      ['DOCUMENT', video(50).created],
    ],
  );
  assert.equal(kept().rows.filter((r) => r.metadata).length, 21);
});

test('many listings are read in pages, also with several of one moment where a page ends', async () => {
  for (let n = 0; n < 4100; n++) node.rows.push(video(n, { bare: n % 500 === 0 || (n > 1990 && n < 2010), created: T0 + (n > 1995 && n < 2005 ? 2000 : n) * 1000 }));
  const bare = node.rows.filter((r) => r.bare).map((r) => r.identifier);
  await readAll();
  assert.deepEqual([...node.asked].sort(), [...bare].sort());
  assert.deepEqual(
    kept()
      .rows.map((r) => r.identifier)
      .sort(),
    [...bare].sort(),
  );
});

test('a reading cut short goes on where it was; lists do not change in the middle of it', async () => {
  for (let n = 0; n < 4100; n++) node.rows.push(video(n, { bare: n % 10 === 0 }));
  const app = await visit();
  const stop = app.startMissingDetails();
  await until('details of the second page', () => node.asked.length > 250);
  const list = { service: 'DOCUMENT', identifier: 'qtube_vid_', description: 'category:1;', limit: 3, before: T0 + 11_000 };
  assert.deepEqual(ids(await search(list)), [9, 8, 7].map((n) => video(n).identifier));
  stop();
  await until('its stop', () => !held.size);
  assert.ok(node.asked.length < 410);
  assert.equal(kept().whole, 0);

  await visit();
  assert.deepEqual(ids(await search(list)), [10, 9, 8].map((n) => video(n).identifier));
  await readAll();
  assert.equal(new Set(node.asked).size, 410);
  assert.equal(node.asked.length, 410, 'nothing read is asked for again');
});

test('a node that does not answer is left alone; the next visit goes on past what stayed silent', async () => {
  for (let n = 0; n < 30; n++) node.rows.push(video(n, { bare: true }));
  for (const r of node.rows.slice(0, 12)) node.silent.add(r.identifier);
  const app = await visit();
  const stop = app.startMissingDetails();
  await until('giving up', () => node.asked.length >= 8 && !held.size);
  await sleep(30);
  stop();
  assert.ok(node.asked.length <= 10, `${node.asked.length} asked`);
  assert.equal(kept().whole, 0);
  await readAll();
  assert.equal(kept().rows.filter((r) => r.metadata).length, 18);
  assert.equal(new Set(node.asked).size, node.asked.length, 'the silent ones wait for another day');
});

test('after a week all is read again: what changed, was deleted or has its details now is let go, new gaps are found', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true }), video(3, { bare: true }), video(4), video(5, { bare: true })];
  await readAll();
  const week = kept();
  week.whole -= 8 * 24 * 3600_000;
  node.rows[0].bare = false; // the node found it itself
  Object.assign(node.rows[1], { size: 32, updated: T0 + 99_000 }); // deleted
  Object.assign(node.rows[2], { updated: T0 + 99_000, details: { title: 'Another title', description: '**category:2;**' } });
  node.rows[3].bare = true; // the node was set up again
  node.asked.length = 0;
  await readAll();
  assert.deepEqual(node.asked.sort(), [3, 4].map((n) => video(n).identifier));
  assert.deepEqual(
    kept().rows.map((r) => [r.identifier, r.metadata.title]),
    [
      [video(5).identifier, 'Video 5'],
      [video(3).identifier, 'Another title'],
      [video(4).identifier, 'Video 4'],
    ].sort((a, b) => kept().rows.findIndex((r) => r.identifier === a[0]) - kept().rows.findIndex((r) => r.identifier === b[0])),
  );
});

// ---------------------------------------------------------------- what must not come back

const movies = { service: 'DOCUMENT', identifier: 'qtube_vid_', description: 'category:1;', limit: 50 };

test('a name blocked on the node stays out of every list', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true, name: 'Bob' }), video(3)];
  await readAll();
  assert.deepEqual(ids(await search(movies)), [3, 2, 1].map((n) => video(n).identifier));
  node.blocked = ['Bob'];
  await visit();
  assert.deepEqual(ids(await search(movies)), [3, 1].map((n) => video(n).identifier));
});

test('a listing that was deleted, changed or found by the node is let go as soon as a search shows it', async () => {
  node.rows = [1, 2, 3, 4].map((n) => video(n, { bare: true }));
  await readAll();
  assert.equal((await search(movies)).length, 4);
  Object.assign(node.rows[0], { size: 32, updated: T0 + 50_000 });
  Object.assign(node.rows[1], { bare: false, updated: T0 + 50_000, details: { title: 'Now a series', description: '**category:2;**' } });
  // Any answer with their rows: here the channel's own list.
  await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', name: ['Ann'], exactmatchnames: true, limit: 24 });
  assert.deepEqual(ids(await search(movies)), [4, 3].map((n) => video(n).identifier));
  G.markGone('Ann', video(3).identifier);
  assert.deepEqual(ids(await search(movies)), [video(4).identifier]);
  await sleep(2100);
  assert.deepEqual(
    kept()
      .rows.map((r) => r.identifier)
      .sort(),
    [3, 4].map((n) => video(n).identifier),
    'also at the next visit',
  );
});

test('a listing the node finds itself after all is listed once, also by a search that asks for no details', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true })];
  await readAll();
  const keys = { ...movies, includemetadata: undefined };
  assert.deepEqual(ids(await search(keys)), [2, 1].map((n) => video(n).identifier));
  node.rows[0].bare = false;
  assert.deepEqual(ids(await search(keys)), [2, 1].map((n) => video(n).identifier));
  assert.deepEqual(ids(await search({ ...keys, limit: 1, offset: 1 })), [video(1).identifier]);
});

test('a title published again from here no longer stands under its old genre', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true })];
  const app = await readAll();
  assert.equal((await search(movies)).length, 2);
  app.forgetMissing(video(1));
  assert.deepEqual(ids(await search(movies)), [video(2).identifier]);
});

test('a node that fails a search fails it here too: no list of only the kept ones', async () => {
  node.rows = [video(1, { bare: true }), video(2)];
  await readAll();
  node.down = true;
  await assert.rejects(search(movies));
  await assert.rejects(search({ ...movies, offset: 50 }));
});

test('a search for bare rows gets their titles filled in, for the version they are of', async () => {
  node.rows = [video(1, { bare: true })];
  await readAll();
  const channel = { service: 'DOCUMENT', identifier: 'qtube_vid_', name: 'Ann', exactmatchnames: true, limit: 24 };
  assert.equal((await search(channel))[0].metadata.title, 'Video 1');
  node.rows[0].updated = T0 + 70_000;
  assert.equal((await search(channel))[0].metadata, undefined);
});

test('the quick searches of core go the same way', async () => {
  node.rows = [video(1, { bare: true }), video(2)];
  await readAll();
  assert.deepEqual(ids(await C.search({ service: 'DOCUMENT', identifier: 'qtube_vid_', title: 'video', includemetadata: true, reverse: true, limit: 10 })), [2, 1].map((n) => video(n).identifier));
});

// ---------------------------------------------------------------- what changes while Q-Tube is open

/** The answer of a node with all details to the list of movies. */
const wholeMovies = () => ids(searchNode('/arbitrary/resources/search?mode=ALL&excludeblocked=true&reverse=true&service=DOCUMENT&identifier=qtube_vid_&description=category:1;', true));
/** A list read to its end the way whole lists are: the first page alone, then three at once. `between`: what happens before each of those. */
async function wholeList(size, between = async () => undefined) {
  const page = async (n) => ids(await search({ ...movies, limit: size, offset: n * size }));
  const seen = await page(0);
  for (let n = 1; ; n += 3) {
    const later = between();
    const pages = await Promise.all([page(n), page(n + 1), page(n + 2)]);
    await later;
    seen.push(...pages.flat());
    if (pages.some((rows) => rows.length < size)) return seen;
  }
}
const missingFrom = (seen, rows) => ids(rows).filter((id) => !seen.includes(id));
const ownRows = () => node.rows.filter((r) => !r.bare);

test('a list that is being read while more titles are found loses nothing of the node, and is told of them', async () => {
  for (let n = 0; n < 90; n++) node.rows.push(video(n, { bare: n % 3 === 0 }));
  const app = await visit();
  let stop;
  const seen = await wholeList(10, async () => {
    if (stop) return;
    stop = app.startMissingDetails();
    await until('the end of the reading', () => app.useMissingDetails.getState().v > 0);
  });
  assert.deepEqual(missingFrom(seen, ownRows()), []);
  assert.equal(new Set(seen).size, seen.length, 'none twice');
  assert.deepEqual(await wholeList(10), wholeMovies(), 'made again, it has all');
  stop();
});

test('a list that is being read while titles are let go or their name is blocked loses nothing of the node', async () => {
  // Bob has only titles the node does not find: blocking the name changes nothing of its own answer.
  for (let n = 0; n < 90; n++) node.rows.push(video(n, { bare: n % 3 === 0, name: n % 3 === 0 && n % 2 ? 'Bob' : 'Ann' }));
  await readAll();
  let step = 0;
  const seen = await wholeList(10, async () => {
    step++;
    if (step === 1) {
      node.blocked = ['Bob'];
      ahead += 6 * MINUTE;
      await sleep(20); // the names are asked for with the pages
    } else if (step === 2) {
      for (const r of node.rows.slice(30, 60)) if (r.bare && r.name === 'Ann') Object.assign(r, { size: 32, updated: r.created + 1 });
      await search({ service: 'DOCUMENT', identifier: 'qtube_vid_', name: ['Ann'], exactmatchnames: true, limit: 100 });
    }
  });
  assert.ok(step > 2);
  assert.deepEqual(missingFrom(seen, ownRows()), []);
  const later = node.rows.slice(0, 50).filter((r) => r.name === 'Bob');
  assert.equal(missingFrom(seen, later).length, later.length, 'the rest of it goes without the blocked name');
  // A new list has none of them.
  const left = node.rows.filter((r) => r.name === 'Ann' && r.size > 32);
  assert.equal(left.length, 70);
  assert.deepEqual(await wholeList(10), ids(left).reverse());
});

test('the names are looked up late: the first list stands without the kept titles, then it is told to be made again', async () => {
  for (let n = 0; n < 30; n++) node.rows.push(video(n, { bare: n % 3 === 0 }));
  await readAll();
  const names = gate();
  node.hold = (p) => (p instanceof URLSearchParams && p.get('mode') === 'LATEST' ? names.wait : undefined);
  const app = await visit();
  const one = ids(await search({ ...movies, limit: 10 }));
  assert.deepEqual(one, ids(ownRows()).reverse().slice(0, 10));
  assert.equal(app.useMissingDetails.getState().v, 0);
  names.open();
  await until('its number', () => app.useMissingDetails.getState().v === 1);
  // The list goes on as it began; a new one has all.
  const more = [...ids(await search({ ...movies, limit: 10, offset: 10 })), ...ids(await search({ ...movies, limit: 10, offset: 20 }))];
  assert.deepEqual([...one, ...more], ids(ownRows()).reverse());
  assert.deepEqual(await wholeList(10), wholeMovies());
});

test('a node that is busy when Q-Tube opens is asked for the names again, and the reading follows', async () => {
  node.rows = [video(1, { bare: true }), video(2), video(3, { bare: true })];
  await readAll();
  node.rows.push(video(4, { bare: true }));
  node.noNames = true;
  const app = await visit();
  const stop = app.startMissingDetails();
  assert.deepEqual(ids(await search(movies)), [video(2).identifier]);
  await sleep(120);
  assert.equal(node.asked.length, 2, 'nothing is read before');
  node.noNames = false;
  await until('all titles', () => app.useMissingDetails.getState().v === 2);
  assert.deepEqual(ids(await search(movies)), wholeMovies());
  stop();
});

test('a name blocked while Q-Tube is open leaves the lists, and comes back when it is not blocked any more', async () => {
  node.rows = [video(1, { bare: true, name: 'Bob' }), video(2, { bare: true }), video(3)];
  const app = await readAll();
  const list = async () => ids(await search(movies));
  assert.equal((await list()).length, 3);
  const { v } = app.useMissingDetails.getState();
  node.blocked = ['Bob'];
  ahead += 6 * MINUTE;
  await list(); // asks for the names
  await sleep(20);
  assert.deepEqual(await list(), [3, 2].map((n) => video(n).identifier));
  assert.equal(app.useMissingDetails.getState().v, v, 'nothing more to list');

  // Read again while it is blocked: its titles stay on the device.
  ahead += 8 * DAY;
  await readAll();
  assert.deepEqual(await list(), [3, 2].map((n) => video(n).identifier));
  node.blocked = [];
  ahead += 6 * MINUTE;
  await list();
  await sleep(20);
  assert.deepEqual(await list(), [3, 2, 1].map((n) => video(n).identifier));
  assert.equal(node.asked.length, 2, 'without asking for it again');
});

test('what another tab kept is used once the names are known; until then all stays as it was', async () => {
  node.rows = [1, 2, 3, 4].map((n) => video(n, { bare: true }));
  await readAll();
  const all = kept();
  globalThis.device.set(RECORD, { ...all, at: all.at + 1, rows: all.rows.slice(0, 3) });
  const app = await visit();
  assert.deepEqual(ids(await search(movies)), [3, 2, 1].map((n) => video(n).identifier));
  // The other tab let the first go and found the fourth.
  globalThis.device.set(RECORD, { ...all, at: all.at + 2, rows: all.rows.slice(1) });
  node.noNames = true;
  let stop = app.startMissingDetails();
  await sleep(120);
  assert.deepEqual(ids(await search(movies)), [3, 2, 1].map((n) => video(n).identifier));
  stop();
  node.noNames = false;
  stop = app.startMissingDetails();
  await until('its number', () => app.useMissingDetails.getState().v === 1);
  assert.deepEqual(ids(await search(movies)), [4, 3, 2].map((n) => video(n).identifier));
  assert.equal(node.asked.length, 4);
  stop();
});

// ---------------------------------------------------------------- reading, on a bad day

test('a search for the video file lets nothing go of its listing', async () => {
  const file = (n) => ({ name: 'Ann', service: 'VIDEO', identifier: `qtube_vid_video-${n}_aaaaaa`, size: 9e8, created: T0 + n * 1000 + 400 });
  // An old listing can have the id that another's video file has.
  node.rows = [video(1, { bare: true }), file(1), video(2, { bare: true, identifier: 'qtube_vid_old_aaaaaa_metadata' }), video(3, { service: 'VIDEO', bare: true, identifier: 'qtube_vid_old_aaaaaa' })];
  await readAll();
  const before = ids(await search(movies));
  assert.equal(before.length, 2);
  await search({ service: 'VIDEO', name: 'Ann', identifier: file(1).identifier, prefix: true, exactmatchnames: true, limit: 20 });
  await search({ service: 'VIDEO', name: 'Ann', identifier: 'qtube_vid_', prefix: true, limit: 20 });
  assert.deepEqual(ids(await search(movies)), before);
  await sleep(50);
  assert.equal(kept().rows.length, 2);
});

test('a listing without an answer is asked for again the next day, one without any details after a month', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true }), video(3, { bare: true, details: undefined })];
  node.silent.add(video(1).identifier);
  await readAll();
  assert.equal(node.asked.length, 3);
  node.silent.clear();
  await readAll();
  assert.equal(node.asked.length, 3, 'not at once');
  ahead += DAY + MINUTE;
  await readAll();
  assert.deepEqual(node.asked.slice(3), [video(1).identifier]);
  assert.deepEqual(ids(await search(movies)), [2, 1].map((n) => video(n).identifier));
  ahead += 30 * DAY;
  await readAll();
  assert.deepEqual(node.asked.slice(4), [video(3).identifier]);
});

test('Q-Tube closed in the middle of a page: what was read by then is there the next time', async () => {
  for (let n = 0; n < 60; n++) node.rows.push(video(n, { bare: true }));
  const never = new Promise(() => {});
  node.hold = (p) => {
    if (p instanceof URLSearchParams) return undefined;
    if (node.asked.length === 30) ahead += 11_000;
    return node.asked.length > 40 ? never : undefined;
  };
  const app = await visit();
  const stop = app.startMissingDetails();
  await until('three to wait for', () => node.asked.length === 43);
  assert.equal(kept().upTo.DOCUMENT, undefined, 'the page is not at its end');
  const had = kept().rows.filter((r) => r.metadata).length;
  assert.ok(had >= 28, `${had} kept`);
  stop(); // as a closed tab: it never gets to the end
  held.clear();

  node.hold = undefined;
  const already = node.asked.length;
  await readAll();
  assert.equal(node.asked.length - already, 60 - had, 'only the others are asked for');
  assert.deepEqual(ids(await search({ ...movies, limit: 0 })), wholeMovies());
});

test('titles found before the node stopped answering are listed in the same visit', async () => {
  for (let n = 0; n < 40; n++) node.rows.push(video(n, { bare: true }));
  for (const r of node.rows.slice(20)) node.silent.add(r.identifier);
  const app = await visit();
  const stop = app.startMissingDetails();
  assert.deepEqual(await search(movies), []);
  await until('giving up', () => node.asked.length >= 28 && !held.size);
  await sleep(10);
  assert.equal(kept().whole, 0);
  assert.equal(app.useMissingDetails.getState().v, 1);
  assert.equal((await search(movies)).length, 20);
  stop();
});

test('a clock that was ahead does not keep anything from being read again', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true }), video(3, { bare: true, details: undefined })];
  ahead = 300 * DAY;
  await readAll();
  assert.equal(node.asked.length, 3);
  ahead = 0;
  Object.assign(node.rows[0], { size: 32, updated: T0 + 99_000 });
  node.rows[2].details = { title: 'Video 3', description: '**category:1;**' };
  await readAll();
  assert.deepEqual(node.asked.slice(3), [video(3).identifier]);
  assert.deepEqual(ids(await search(movies)), [3, 2].map((n) => video(n).identifier));
  assert.ok(kept().whole <= Date.now());
});

test('reading again, a node that lists nothing yet lets nothing go; one that lists others of the name does', async () => {
  node.rows = [video(1, { bare: true }), video(2, { bare: true }), video(3)];
  await readAll();
  const all = node.rows;
  ahead += 8 * DAY;
  node.rows = [];
  const app = await visit();
  const stop = app.startMissingDetails();
  await until('the end of its try', () => kept().whole === 0 && !held.size);
  stop();
  assert.equal(kept().rows.length, 2);
  node.rows = all.slice(1); // the first is not listed any more
  await readAll();
  assert.deepEqual(ids(kept().rows), [video(2).identifier]);
  assert.deepEqual(ids(await search(movies)), [3, 2].map((n) => video(n).identifier));
});

test('the groups of TV Series are made again when more episodes are known, also while some are being made', async () => {
  const episode = (n) => video(n, { bare: n % 2 === 0, details: { title: `Lost S01E0${n}`, description: '**category:2;subcategory:201;code:x**' } });
  node.rows = [1, 2, 3, 4, 5, 6].map(episode);
  const Q = await import(at('src/qt/lib/subscreen/utils/qdn.ts'));
  const M = await import(at('src/qt/lib/missingDetails.ts'));
  const titles = gate();
  node.hold = (p) => (p instanceof URLSearchParams && !p.has('after') ? titles.wait : undefined);
  const count = async (groups) => (await groups).flatMap((g) => g.episodes ?? []).length;
  const early = Q.collectGroupedSeries();
  const stop = M.startMissingDetails();
  await until('the other three', () => kept()?.whole && !held.size);
  await until('the lists being told', () => M.useMissingDetails.getState().v === 1);
  const late = Q.collectGroupedSeries();
  titles.open();
  assert.equal(await count(early), 3);
  assert.equal(await count(late), 6);
  assert.equal(await count(Q.collectGroupedSeries()), 6);
  stop();
});
