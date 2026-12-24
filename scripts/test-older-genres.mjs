// Checks the page that gives a channel's older titles new genres: which titles it lists, what is
// written for them (exactly what the change of one title writes), how they are split into requests,
// and that nothing is published twice or lost after a decline, a failure, no answer or a Stop in GO.
// The node and Hub are made up here; nothing is published.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-older-genres.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The app's modules import without extensions and use TypeScript that type stripping does not
// take: they are compiled with the project's TypeScript as they load.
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
export const del = async (k, s) => void all.delete(s + ':' + k);
export const clear = async () => all.clear();
export const keys = async () => [];
export const entries = async () => [];
export const getMany = async (ks, s) => Promise.all(ks.map((k) => get(k, s)));
export const setMany = async (es, s) => void es.forEach(([k, v]) => set(k, v, s));
export const delMany = async (ks, s) => void ks.forEach((k) => del(k, s));
export const update = async (k, f, s) => set(k, f(await get(k, s)), s);\`;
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
  if (/\\.css$/.test(url)) return { format: 'module', source: '', shortCircuit: true };
  if (!/\\.tsx?(\\?.*)?$/.test(url) || url.includes('/node_modules/')) return next(url, context);
  const source = (await readFile(new URL(url), 'utf8')).replaceAll('import.meta.env', '({ DEV: false })');
  const { outputText } = ts.transpileModule(source, {
    fileName: url,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}`;
register('data:text/javascript,' + encodeURIComponent(hooks), {
  data: {
    typescript: pathToFileURL(
      root + 'node_modules/typescript/lib/typescript.js'
    ).href,
  },
});

// What the modules touch of a browser.
/** How much faster the app's own time limits pass. */
let pace = 1;
const stored = new Map();
const listeners = new Set();
const host = {};
globalThis.window = {
  addEventListener: (type, fn) => type === 'message' && listeners.add(fn),
  removeEventListener: (type, fn) => listeners.delete(fn),
  setTimeout: (fn, ms) => setTimeout(fn, ms / pace),
  clearTimeout,
  parent: host,
  top: host,
};
globalThis.document = {
  documentElement: { dataset: {} },
  addEventListener() {},
  removeEventListener() {},
  visibilityState: 'visible',
};
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, String(v)),
  removeItem: (k) => stored.delete(k),
};
globalThis.DOMParser = class {
  parseFromString(html) {
    return { body: { textContent: html.replace(/<[^>]*>/g, ' ') } };
  }
};

// ---------------------------------------------------------------- the node

/** A channel of its own for each test: the answer to a search is shared for a few seconds. */
const NAMES = Array.from({ length: 60 }, (_, i) => `Tester ${i + 1}`);
let NAME = NAMES[0];
/**
 * What it holds, by service/identifier. `data` null: listed, but it has no copy. `busy`: it fails.
 * `slow`: ms until it answers. `bare`: a search leaves out its title and description. `details`: those
 * it has when asked for this one alone, if they are others than its lists have (null: none), after
 * `wait` ms, or `lost`: it fails then.
 */
const node = new Map();
/** It does not answer at all, no search in playlists, or no question about one title's details. */
let away = false;
let deaf = false;
let mute = false;
/** It gives no title or playlist until this is done. */
let hang = null;
/** What it answers for data it has no copy of. */
let noCopy = 400;
let publicNode = false;
/** What was read of it, and what it was asked the details of, by path. */
const read = [];
const described = [];
const keyOf = (r) => `${r.service}/${r.identifier}`;
const json = (body, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });
globalThis.fetch = async (url) => {
  const u = new URL(String(url), 'http://node.test');
  if (away) throw new TypeError('fetch failed');
  const q = u.searchParams;
  if (deaf && q.get('service') === 'PLAYLIST') return json('busy', 500);
  if (u.pathname === '/arbitrary/resources/search') {
    const id = q.get('identifier') ?? '';
    const from = Number(q.get('offset') ?? 0);
    const rows = [...node.values()]
      .filter(
        (r) =>
          r.service === q.get('service') &&
          r.name === q.get('name') &&
          r.identifier.startsWith(id)
      )
      .sort((a, b) => b.created - a.created)
      .map((r) => ({
        service: r.service,
        name: r.name,
        identifier: r.identifier,
        created: r.created,
        updated: r.updated,
        size: r.data?.length ?? 5000,
        metadata: r.bare ? undefined : r.metadata,
      }));
    return json(rows.slice(from, from + Number(q.get('limit') || 20)));
  }
  if (u.pathname.startsWith('/arbitrary/metadata/')) {
    const [service, , identifier] = u.pathname
      .split('/')
      .slice(3)
      .map(decodeURIComponent);
    described.push(`${service}/${identifier}`);
    if (mute) throw new TypeError('fetch failed');
    const {
      metadata,
      details = metadata,
      wait,
      lost,
    } = node.get(`${service}/${identifier}`) ?? {};
    if (wait) await new Promise((go) => setTimeout(go, wait));
    if (lost) return json('busy', 500);
    return details
      ? json({ ...details, files: ['video_metadata.json'] })
      : json({ error: 1401, message: 'file not found' }, 404);
  }
  if (u.pathname.startsWith('/names/address'))
    return json(NAMES.map((name) => ({ name })));
  if (u.pathname.startsWith('/names/primary')) return json({ name: NAMES[0] });
  if (u.pathname === '/transactions/unconfirmed') return json([]);
  const [, kind, service, , identifier] = u.pathname
    .split('/')
    .map(decodeURIComponent);
  const found = kind === 'arbitrary' && node.get(`${service}/${identifier}`);
  read.push(`${service}/${identifier}`);
  await hang;
  if (found?.slow) await new Promise((go) => setTimeout(go, found.slow));
  if (found?.busy) return json('busy', 500);
  if (found?.data) return json(found.data);
  return json({ message: 'No data' }, found ? noCopy : 404);
};

// ---------------------------------------------------------------- Hub

/** Every request's resources, and how to answer the next ones (none: all go through). */
const asked = [];
let answers = [];
/** The time, which tests move on. */
let skew = 0;
const realNow = Date.now;
Date.now = () => realNow() + skew;
const later = (ms) => (skew += ms);
const HOUR = 3_600_000;
let clock = Date.now() - 1000 * HOUR;
/** A resource went through: the node has it. `listed`: its lists have it too, which is later. */
function lands(r, listed = true) {
  const before = node.get(keyOf(r));
  const details = { title: r.title, description: r.description };
  node.set(keyOf(r), {
    bare: before?.bare,
    service: r.service,
    name: r.name,
    identifier: r.identifier,
    created: before?.created ?? Date.now(),
    updated: Date.now(),
    metadata: listed ? details : before.metadata,
    details,
    data: Buffer.from(r.data64, 'base64').toString('utf8'),
  });
}
/** Hub reports a resource sent. */
const report = (r) =>
  listeners.forEach((fn) =>
    fn({
      source: host,
      data: {
        action: 'PUBLISH_STATUS',
        publishLocation: r,
        chunks: 1,
        totalChunks: 1,
        processed: true,
      },
    })
  );
globalThis.qortalRequest = async (req) => {
  if (req.action === 'GET_USER_ACCOUNT')
    return { address: 'Qtester', publicKey: 'key' };
  if (req.action === 'IS_USING_PUBLIC_NODE') return publicNode;
  const { action, resources = [req] } = req;
  assert.match(action, /^PUBLISH_(QDN_RESOURCE|MULTIPLE_QDN_RESOURCES)$/);
  asked.push(resources);
  const answer = answers.shift() ?? all;
  return answer(resources);
};
const all = (resources) => (resources.forEach((r) => lands(r)), true);
const decline = () => Promise.reject(new Error('User declined request'));
const failed = (resources, reason) => ({
  message: 'Failed',
  error: {
    unsuccessfulPublishes: resources.map((r) => ({ ...r, reason })),
  },
});
/** Hub goes on after these fail, and names them. */
const failing =
  (...ids) =>
  (resources) => {
    resources
      .filter((r) => !ids.includes(r.identifier))
      .forEach((r) => lands(r));
    return failed(
      resources.filter((r) => ids.includes(r.identifier)),
      'Not enough space'
    );
  };
/** All went out, but the node's answer for these was lost: Hub sent them again and took that for a failure. */
const unanswered =
  (...ids) =>
  (resources) => {
    resources.forEach((r) => lands(r, false));
    return failed(
      resources.filter((r) => ids.includes(r.identifier)),
      'Transaction already exists'
    );
  };
/** A Stop in GO: the node has the transactions of these, not their data. */
const deleted = (resources) =>
  resources.forEach((r) => {
    lands(r);
    node.get(keyOf(r)).data = null;
  });
/** GO was stopped after `n` had gone out. A public node does not let it delete them. */
const stoppedAfter =
  (n, onPublicNode = false) =>
  (resources) => {
    const out = resources.slice(0, n);
    if (onPublicNode) out.forEach((r) => lands(r));
    else deleted(out);
    out.forEach(report);
    return { error: { cancelled: true }, message: 'cancelled' };
  };
/** The page hears nothing, as after it was closed, of `n` that went out. */
const unheardAfter = (n) => (resources) => {
  resources.slice(0, n).forEach((r) => lands(r, false));
  return Promise.reject(new Error('Request timed out'));
};

const at = (p) => pathToFileURL(root + p).href;
const G = await import(at('src/qt/lib/genres.ts'));
const M = await import(at('src/qt/lib/metaDoc.ts'));
const S = await import(at('src/qt/lib/service.ts'));
const D = await import(at('src/qt/components/playlist/playlistDoc.ts'));
const T = await import(at('src/qt/lib/olderGenres/titles.ts'));
const K = await import(at('src/qt/lib/olderGenres/kept.ts'));
const P = await import(at('src/qt/lib/olderGenres/picks.ts'));
const L = await import(at('src/qt/lib/olderGenres/left.ts'));
const R = {
  ...(await import(at('src/qt/lib/olderGenres/publish.ts'))),
  ...(await import(at('src/qt/lib/olderGenres/run.ts'))),
  ...(await import(at('src/qt/lib/olderGenres/settle.ts'))),
};
const { genreSaid } = await import(at('src/qt/lib/olderGenres/hint.ts'));
await S.signIn();

// ---------------------------------------------------------------- titles

const [FANTASY, SCIFI, COMEDY, DRAMA] = [126, 133, 102, 103];
const id = (r) => r.identifier;

/** A listing as an older Q-Tube published it. */
function listing(slug, category, subcategory, extra = {}) {
  const { text = 'A title', updated, ...doc } = extra;
  const identifier = `qtube_vid_${slug}_aaaaaa_metadata`;
  const data = {
    title: `The ${slug}`,
    version: 1,
    htmlDescription: `<p>${text}</p>`,
    fullDescription: text,
    videoImage: 'data:image/webp;base64,AAAA',
    videoReference: {
      name: NAME,
      identifier: identifier.slice(0, -9),
      service: 'VIDEO',
    },
    extracts: ['data:image/webp;base64,BBBB'],
    commentsId: `qtube_vid__cm_${slug}`,
    category,
    subcategory,
    code: 'abcde',
    videoType: 'video/mp4',
    ownKey: { kept: true },
    ...doc,
  };
  const row = {
    service: 'DOCUMENT',
    name: NAME,
    identifier,
    created: clock++,
    updated,
    metadata: {
      title: data.title,
      description: `**category:${category};subcategory:${subcategory};code:abcde**${text}`,
    },
    data: JSON.stringify(data),
  };
  node.set(keyOf(row), row);
  return row;
}
function playlist(slug, title, subcategory, videos, category = 2) {
  const entries = videos.map((v, i) => ({
    identifier: v.identifier,
    name: NAME,
    service: 'DOCUMENT',
    code: 'abcde',
    season: 1,
    episode: i + 1,
  }));
  const row = {
    service: 'PLAYLIST',
    name: NAME,
    identifier: `qtube_playlist_${slug}_bbbbbb`,
    created: clock++,
    metadata: {
      title,
      description: `**category:${category};subcategory:${subcategory};${entries.map(() => 'c:abcde;').join('')}**A show`,
    },
    data: JSON.stringify({
      title,
      version: 1,
      description: 'A show',
      htmlDescription: '<p>A show</p>',
      image: null,
      videos: entries,
      commentsId: `qtube_playlist__cm_${slug}`,
      category: String(category),
      subcategory: String(subcategory),
      yearOfOrigin: 1999,
    }),
  };
  node.set(keyOf(row), row);
  return row;
}
const movies = (n, tag = 'm') =>
  Array.from({ length: n }, (_, i) =>
    listing(`${tag}${String(i).padStart(2, '0')}`, 1, 104)
  );

/** As the page does it: reads the lists, and what is picked for them. */
async function page(onMore) {
  const lists = await T.readListings(NAME, onMore);
  const { movie, video, episodes, ...listings } = lists;
  const { shows, unread, unknown } = await T.readShows(NAME, episodes, onMore);
  const kept = K.keptOf(NAME);
  const titles = [
    ...K.stillOpen('movie', movie, kept),
    ...K.stillOpen('series', shows, kept, unread > 0),
    ...K.stillOpen('video', video, kept),
  ];
  return {
    titles,
    kept,
    jobs: P.jobsOf(titles, kept),
    unread,
    unknown: listings.unknown + unknown,
  };
}
const pick = (rows, genres) =>
  K.setPicks(NAME, Object.fromEntries(rows.map((r) => [id(r), genres])));
const publish = async (jobs) =>
  R.publishGenres(NAME, jobs ?? (await page()).jobs, 'key');
const docOf = (r) => JSON.parse(node.get(keyOf(r)).data);
const sentIds = () => asked.map((request) => request.map(id));
/** How many titles the page lists, offers to publish, waits for, and says do not open. */
async function counts() {
  // The answer to a search is shared for a few seconds.
  later(6000);
  const { titles, jobs, kept } = await page();
  const among = (test) => titles.filter((t) => test(t, kept)).length;
  return {
    listed: titles.length,
    offered: jobs.length,
    waits: among(P.isAsked),
    taken: among(P.wasTaken),
  };
}
const copies = () => Object.keys(K.keptOf(NAME).before);
let visit = 0;
/** What is kept for the channel once the app was closed and opened again. */
async function restart() {
  const again = await import(
    `${at('src/qt/lib/olderGenres/kept.ts')}?${++visit}`
  );
  await again.loadKept(NAME);
  return again.keptOf(NAME);
}
const MINUTE = 60_000;
let nth = 0;
beforeEach(() => {
  NAME = NAMES[++nth];
  node.clear();
  asked.length = 0;
  read.length = 0;
  described.length = 0;
  answers = [];
  away = false;
  deaf = false;
  mute = false;
  hang = null;
  pace = 1;
  noCopy = 400;
  publicNode = false;
  R.useGenreRun.setState({ run: null });
});

// ---------------------------------------------------------------- which titles

test('only titles without exact genres are listed, movies and videos apart, the newest first', async () => {
  const double = listing('double', 1, 104);
  const clear = listing('clear', 1, 102);
  const none = listing('none', 1, '');
  const indie = listing('indie', 1, 113);
  const exact = listing('exact', 1, 104);
  exact.metadata.description =
    '**category:1;subcategory:104;g:.133.126.;code:abcde**Text';
  const gone = listing('gone', 1, 104);
  gone.data = 'RA==';
  const news = listing('news', 9, '');
  const plain = listing('plain', null, '');
  plain.metadata.description = 'No header at all';
  const { titles } = await page();
  assert.deepEqual(
    titles.map((t) => [t.id, t.kind, t.was, t.old]),
    [
      [id(indie), 'movie', 'none', 'Indie Films'],
      [id(none), 'movie', 'none', ''],
      [id(clear), 'movie', 'clear', 'Comedy'],
      [id(double), 'movie', 'double', 'Fantasy & Science Fiction'],
      [id(plain), 'video', 'none', ''],
      [id(news), 'video', 'double', 'News & Politics'],
    ]
  );
  const last = titles.find((t) => t.id === id(double));
  assert.deepEqual([last.halves, last.has], [[FANTASY, SCIFI], []]);
  assert.equal(last.text, 'A title');
  assert.deepEqual(
    titles[2].has,
    [COMEDY],
    'one idea already: it starts with it'
  );
});

test('a channel with more than a page of titles is read whole', async () => {
  for (let i = 0; i < 1234; i++) listing(`big${i}`, 1, 104);
  assert.equal((await page()).titles.length, 1234);
});

test('a series is one title through its playlists; without one it goes episode by episode', async () => {
  const inList = [1, 2].map((n) =>
    listing(`harbor-s01e0${n}`, 2, 205, { title: `Harbor Lights S01E0${n}` })
  );
  const loose = [1, 2, 3].map((n) =>
    listing(`cellar-s01e0${n}`, 2, 211, { title: `Quiet Cellar S01E0${n}` })
  );
  const one = playlist('harbor-1', 'Harbor Lights', 205, inList);
  const two = playlist('harbor-2', 'Harbor Lights', 205, inList);
  const movies = playlist('movies', 'My movies', 104, [], 1);
  const done = playlist('done', 'Already Done', 205, []);
  done.metadata.description = '**category:2;subcategory:205;g:.233.;**Text';
  const { titles } = await page();
  assert.deepEqual(
    titles.map((t) => [t.title, t.was, t.parts.map((p) => p.service)]),
    [
      ['Harbor Lights', 'double', ['PLAYLIST', 'PLAYLIST']],
      ['Quiet Cellar', 'double', ['DOCUMENT', 'DOCUMENT', 'DOCUMENT']],
    ]
  );
  assert.deepEqual(titles[0].parts.map(id).sort(), [id(one), id(two)].sort());
  assert.deepEqual(titles[1].parts.map(id).sort(), loose.map(id).sort());
  assert.ok(!titles.some((t) => t.id === id(movies)));
});

test('while a playlist cannot be read, no episode is taken for one without a playlist', async () => {
  const episode = listing('harbor-s01e01', 2, 205, {
    title: 'Harbor Lights S01E01',
  });
  playlist('harbor', 'Harbor Lights', 205, [episode]);
  playlist('lost', 'Lost', 205, []).data = null;
  const { episodes } = await T.readListings(NAME);
  const { shows, unread } = await T.readShows(NAME, episodes);
  assert.equal(unread, 1);
  assert.ok(shows.every((t) => t.playlist));
});

test('titles a search says nothing about are asked for one by one, each once, and judged by that', async () => {
  const [one] = movies(3);
  const exact = listing('exact', 1, 104);
  exact.metadata.description =
    '**category:1;subcategory:104;g:.133.;code:abcde**Text';
  const episode = listing('harbor-s01e01', 2, 205, {
    title: 'Harbor Lights S01E01',
  });
  const show = playlist('harbor', 'Harbor Lights', 205, [episode]);
  const loose = listing('cellar-s01e01', 2, 211, {
    title: 'Quiet Cellar S01E01',
  });
  const bare = [one, exact, episode, show, loose];
  for (const r of bare) r.bare = true;
  const list = ({ titles, unknown }) => [
    titles.map((t) => [t.title, t.kind, t.was]),
    unknown,
  ];
  const expected = [
    [
      ['The m02', 'movie', 'double'],
      ['The m01', 'movie', 'double'],
      ['The m00', 'movie', 'double'],
      ['Quiet Cellar', 'series', 'double'],
      ['Harbor Lights', 'series', 'double'],
    ],
    0,
  ];
  assert.deepEqual(list(await page()), expected);
  assert.deepEqual(described.sort(), bare.map(keyOf).sort());
  // Read again: only what has changed since is asked for again.
  described.length = 0;
  one.updated = Date.now();
  later(6000);
  assert.deepEqual(list(await page()), expected);
  assert.deepEqual(described, [keyOf(one)]);
});

test('one the node has no title and genre of is not judged, only counted', async () => {
  const [known, lost] = movies(2);
  // A playlist like that: its videos are not taken for episodes without one.
  const episode = listing('harbor-s01e01', 2, 205, {
    title: 'Harbor Lights S01E01',
  });
  const show = playlist('harbor', 'Harbor Lights', 205, [episode]);
  for (const r of [lost, show]) Object.assign(r, { bare: true, details: null });
  let now = await page();
  assert.deepEqual(
    now.titles.map((t) => t.id),
    [id(known)]
  );
  assert.deepEqual([now.unknown, now.unread], [2, 0]);
  // Once the node has them they are listed. It is not asked all the time.
  delete lost.details;
  delete show.details;
  described.length = 0;
  later(6000);
  assert.equal((await page()).unknown, 2);
  assert.deepEqual(described, []);
  later(11 * MINUTE);
  now = await page();
  assert.deepEqual(
    now.titles.map((t) => [t.kind, t.parts.map(id)]),
    [
      ['movie', [id(lost)]],
      ['movie', [id(known)]],
      ['series', [id(show)]],
    ]
  );
  assert.equal(now.unknown, 0);
});

test('a node that gives no such answer is not asked for all of them', async () => {
  movies(50).forEach((r, i) => (r.bare = i > 9));
  mute = true;
  const { titles, unknown } = await page();
  assert.deepEqual([titles.length, unknown], [10, 40]);
  assert.ok(described.length < 12, `asked ${described.length} times`);
});

test('what the node gives no answer about does not keep it from being asked about the rest', async () => {
  const rows = movies(30);
  rows.forEach((r, i) => Object.assign(r, { bare: true, lost: i % 2 > 0 }));
  let now = await page();
  assert.deepEqual([now.titles.length, now.unknown], [15, 15]);
  assert.equal(described.length, 30);
  later(6000);
  now = await page();
  assert.deepEqual([now.titles.length, now.unknown], [15, 15]);
  assert.equal(described.length, 30, 'nor is it asked again at once');
  for (const r of rows) r.lost = false;
  later(11 * MINUTE);
  now = await page();
  assert.deepEqual([now.titles.length, now.unknown], [30, 0]);
});

test('the page waits only so long for them, and is told when more have come', async () => {
  const rows = movies(20);
  for (const r of rows) Object.assign(r, { bare: true, wait: 60 });
  pace = 50;
  let told = 0;
  const now = await page(() => told++);
  assert.ok(now.unknown > 0 && now.titles.length > 0, `${now.unknown} left`);
  assert.equal(now.titles.length + now.unknown, 20);
  assert.equal(told, 0);
  // Read once more before that: each is asked for only once.
  later(6000);
  await page();
  while (!told) await new Promise((go) => setTimeout(go, 20));
  later(6000);
  const then = await page(() => told++);
  assert.deepEqual([then.titles.length, then.unknown], [20, 0]);
  assert.deepEqual([described.length, told], [20, 1]);
});

test('a playlist nothing is left of hides no series that has none', async () => {
  listing('cellar-s01e01', 2, 211, { title: 'Quiet Cellar S01E01' });
  const gone = playlist('gone', 'Gone', 205, []);
  Object.assign(gone, { bare: true, details: null, data: null });
  noCopy = 404;
  const list = ({ titles, unread, unknown }) => [
    titles.map((t) => t.title),
    unread,
    unknown,
  ];
  assert.deepEqual(list(await page()), [['Quiet Cellar'], 0, 1]);
  later(6000);
  assert.deepEqual(list(await page()), [['Quiet Cellar'], 0, 1]);
  assert.deepEqual(read, [keyOf(gone)], 'it is asked for only once');
});

test('a code of another kind left on a title is none of its genres', () => {
  // A series with a movie's code: neither half is a genre of series.
  assert.equal(T.wasOf({ category: 2, subcategory: 104 }), 'none');
  assert.equal(T.wasOf({ category: 2, subcategory: 205 }), 'double');
});

test('the line on the channel page counts what still needs a pick, not what was published', async () => {
  const [double] = movies(3);
  listing('none', 1, '');
  listing('clear', 1, 102);
  listing('news', 9, '');
  playlist('show', 'A Show', 205, []);
  const left = async () => (await page()).titles.filter(T.needsPick).length;
  assert.equal(await left(), 6);
  await pick([double], [SCIFI]);
  assert.equal(await left(), 6, 'picked is not published yet');
  await publish();
  assert.equal(await left(), 5, 'gone at once, though lists have it later');
});

test('how many were left is remembered for each channel until none is', () => {
  const remembered = () => localStorage.getItem('qt.olderGenresLeft');
  assert.equal(L.lastLeft('One'), 0);
  L.setLastLeft('One', 0);
  assert.equal(remembered(), null, 'nothing to remember');
  L.setLastLeft('One', 1612);
  L.setLastLeft('Two', 3);
  assert.deepEqual([L.lastLeft('one'), L.lastLeft('TWO')], [1612, 3]);
  L.setLastLeft('One', 0);
  assert.deepEqual(JSON.parse(remembered()), { two: 3 });
  // A name that every object has something under.
  assert.equal(L.lastLeft('constructor'), 0);
  for (const broken of ['{"two":', 'null', '{"two":"3"}']) {
    localStorage.setItem('qt.olderGenresLeft', broken);
    assert.equal(L.lastLeft('Two'), 0);
    L.setLastLeft('Two', 3);
    assert.equal(L.lastLeft('Two'), 3);
  }
});

test('a hint quotes the words that name one of the two genres, and only one', () => {
  const said = (title, text) => genreSaid([FANTASY, SCIFI], title, text);
  assert.deepEqual(said('Moon Laundry', 'A Science-Fiction tale.'), {
    genre: SCIFI,
    words: 'Science-Fiction',
    where: 'description',
  });
  assert.equal(said('A Fantasy Night', 'Dragons')?.where, 'title');
  assert.equal(said('Both', 'fantasy and sci-fi'), null);
  assert.equal(said('Neither', 'A film about scientists'), null);
});

// ---------------------------------------------------------------- picks

test('nothing is picked for a title, and taking the last pick off leaves nothing to publish', async () => {
  const [double, clear] = [listing('double', 1, 104), listing('clear', 1, 102)];
  let { titles, jobs } = await page();
  assert.equal(jobs.length, 0);
  const of = (row) => titles.find((t) => t.id === id(row));
  await K.setPicks(NAME, {
    [id(double)]: P.asPick(of(double), [SCIFI]),
    [id(clear)]: P.asPick(of(clear), [COMEDY, DRAMA]),
  });
  ({ jobs } = await page());
  assert.deepEqual(
    jobs.map((j) => j.genres),
    [[COMEDY, DRAMA], [SCIFI]]
  );
  // Back to what they had, or to nothing at all.
  await K.setPicks(NAME, {
    [id(double)]: P.asPick(of(double), []),
    [id(clear)]: P.asPick(of(clear), [COMEDY]),
  });
  assert.deepEqual(K.keptOf(NAME).picks, {});
  await K.setPicks(NAME, { [id(clear)]: P.asPick(of(clear), []) });
  assert.equal(
    (await page()).jobs.length,
    0,
    'a title is never left without a genre'
  );
});

test('the same genres for all: added to the one a title has, and none is lost over four', async () => {
  listing('double', 1, 104);
  listing('clear', 1, 102);
  const { titles, kept } = await page();
  assert.deepEqual(Object.values(P.picksForAll(titles, kept, [SCIFI, DRAMA])), [
    [COMEDY, SCIFI, DRAMA],
    [SCIFI, DRAMA],
  ]);
  assert.deepEqual(
    Object.values(P.picksForAll(titles, kept, [SCIFI, DRAMA, FANTASY, 120]))[0],
    [COMEDY, SCIFI, DRAMA, FANTASY]
  );
});

test('picks from when a title was a movie do not count for the series it is now', async () => {
  const row = listing('moved', 9, '');
  await pick([row], [SCIFI]);
  assert.equal((await page()).jobs.length, 0);
});

test('how often Hub asks: 20 a request, a series with several playlists never split', () => {
  const job = (parts) => ({
    title: {
      id: `t${parts}`,
      parts: Array.from({ length: parts }, (_, i) => ({
        service: 'PLAYLIST',
        identifier: `p${i}`,
      })),
    },
    genres: [SCIFI],
  });
  const jobs = (...sizes) => sizes.map(job);
  assert.equal(P.requestsOf(jobs(...Array(43).fill(1))), 3);
  assert.equal(P.requestsOf(jobs(19, 2)), 2);
  assert.equal(
    P.requestsOf(jobs(45)),
    3,
    'one that is over a request alone goes in pieces'
  );
  assert.equal(P.resourcesOf(jobs(19, 2)), 21);
  assert.deepEqual(
    P.payable(jobs(1, 3, 1), 3).map((j) => j.title.id),
    ['t1', 't1'],
    'a title is paid for whole or not at all, and one too dear holds up no other'
  );
});

// ---------------------------------------------------------------- what is written

test('a movie is written exactly as the change of that one title writes it', async () => {
  const row = listing('same', 1, 104, { text: 'Rockets and dragons' });
  const before = { ...row };
  await M.republishVideoDocument({
    name: NAME,
    metadataId: id(row),
    raw: JSON.parse(row.data),
    patch: M.genrePatch(G.filedAs('movie', [SCIFI, FANTASY])),
  });
  const [[single]] = asked;
  node.set(keyOf(before), before);
  asked.length = 0;
  later(6000);
  await pick([row], [SCIFI, FANTASY]);
  assert.equal((await publish()).why, 'all');
  const [[batched]] = asked;
  for (const key of [
    'service',
    'name',
    'identifier',
    'title',
    'description',
    'data64',
  ])
    assert.equal(batched[key], single[key], key);

  const [was, now] = [JSON.parse(before.data), docOf(row)];
  assert.deepEqual(now, {
    ...was,
    category: 1,
    subcategory: 104,
    genres: [SCIFI, FANTASY],
  });
  assert.equal(
    batched.description,
    '**category:1;subcategory:104;g:.133.126.;code:abcde**Rockets and dragons'
  );
  const [title] = T.titlesOf([node.get(keyOf(row))]).movie;
  assert.equal(title, undefined, 'it is no older title any more');
});

test('a series is written through its playlist, everything else in it as it was', async () => {
  const episodes = [1, 2].map((n) =>
    listing(`harbor-s01e0${n}`, 2, 205, { title: `Harbor Lights S01E0${n}` })
  );
  const row = playlist('harbor', 'Harbor Lights', 205, episodes);
  const was = JSON.parse(row.data);
  const single = await D.withGenres(
    await S.playlistSource(NAME, id(row)),
    G.filedAs('series', [233, 226])
  );
  const { titles } = await page();
  await K.setPicks(NAME, { [titles[0].id]: [233, 226] });
  await publish();
  assert.deepEqual(
    sentIds(),
    [[id(row)]],
    'its episodes are not published again'
  );
  const [[batched]] = asked;
  assert.equal(batched.data64, single.data64);
  assert.equal(batched.description, single.description);
  const now = docOf(row);
  assert.deepEqual(now.videos, was.videos);
  assert.deepEqual(
    [now.commentsId, now.yearOfOrigin, now.genres, Number(now.subcategory)],
    [was.commentsId, 1999, [233, 226], 205]
  );
  assert.match(
    batched.description,
    /^\*\*category:2;subcategory:205;g:\.233\.226\.;c:abcde;c:abcde;\*\*A show/
  );
});

test('the picture of a series stays as it is, however big, and only a public node cannot take it', async () => {
  const row = playlist('poster', 'Big Poster', 205, []);
  const image = `data:image/jpeg;base64,${'A'.repeat(620_000)}`;
  row.data = JSON.stringify({ ...JSON.parse(row.data), image });
  const { titles } = await page();
  await K.setPicks(NAME, { [titles[0].id]: [233] });
  publicNode = true;
  let end = await publish();
  assert.deepEqual([asked.length, end.why, end.left], [0, 'failed', 1]);
  assert.match(end.message, /too big for a public node/);
  publicNode = false;
  later(6000);
  end = await publish();
  assert.equal(end.published, 1);
  assert.deepEqual(
    [docOf(row).image === image, docOf(row).genres],
    [true, [233]]
  );
});

test('edited a moment ago: its new title and words stay in the lists, which still have the old ones', async () => {
  const movie = listing('edited', 1, 104, { text: 'New words' });
  const show = playlist('edited', 'New Show', 205, []);
  for (const r of [movie, show]) {
    r.details = r.metadata;
    const description = r.metadata.description.replace(/[^*]+$/, 'Old words');
    r.metadata = { title: 'Old title', description };
  }
  const { titles } = await page();
  await K.setPicks(NAME, {
    [id(movie)]: [SCIFI],
    [titles.find((t) => t.kind === 'series').id]: [233],
  });
  await publish();
  const sent = Object.fromEntries(asked[0].map((r) => [r.service, r]));
  assert.deepEqual(
    [sent.DOCUMENT.title, sent.DOCUMENT.description],
    ['The edited', '**category:1;subcategory:104;g:.133.;code:abcde**New words']
  );
  assert.deepEqual(
    [sent.PLAYLIST.title, sent.PLAYLIST.description],
    ['New Show', '**category:2;subcategory:205;g:.233.;**A show']
  );
  // The change of one title alone does the same.
  const next = listing('watch', 1, 104, { text: 'New words' });
  next.details = next.metadata;
  next.metadata = {
    title: 'Old title',
    description: '**code:abcde**Old words',
  };
  await M.republishVideoDocument({
    name: NAME,
    metadataId: id(next),
    raw: JSON.parse(next.data),
    patch: { watchNext: undefined },
  });
  const [last] = asked.at(-1);
  assert.deepEqual(
    [last.title, last.description],
    ['The watch', next.details.description]
  );
});

test('a video keeps its place in Videos', async () => {
  const row = listing('news', 9, '');
  await pick([row], [902]);
  await publish();
  assert.deepEqual([docOf(row).category, docOf(row).genres], [9, [902]]);
  assert.match(
    asked[0][0].description,
    /^\*\*category:9;subcategory:;g:\.902\.;code:abcde\*\*/
  );
});

// ---------------------------------------------------------------- in batches

test('45 titles take three requests of at most 20, each title once', async () => {
  const rows = movies(45);
  await pick(rows, [SCIFI]);
  const end = await publish();
  assert.deepEqual(
    asked.map((r) => r.length),
    [20, 20, 5]
  );
  assert.equal(new Set(sentIds().flat()).size, 45);
  assert.deepEqual([end.why, end.published, end.left], ['all', 45, 0]);
  // Lists have them only later: nothing is left to do here already now.
  const { titles, kept } = await page();
  assert.equal(titles.length, 0);
  assert.deepEqual(kept.picks, {});
});

test('after a decline what went through is done, and trying again sends only the rest', async () => {
  const rows = movies(45);
  await pick(rows, [SCIFI]);
  answers = [all, decline];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['declined', 20, 25]);
  const { jobs } = await page();
  assert.equal(jobs.length, 25, 'the rest stay picked');
  asked.length = 0;
  assert.equal((await publish()).published, 25);
  assert.deepEqual(
    asked.map((r) => r.length),
    [20, 5]
  );
});

test('Hub goes on after one fails: the others are done, that one keeps its pick and the reason', async () => {
  const rows = movies(5);
  await pick(rows, [SCIFI]);
  answers = [failing(id(rows[2]))];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['failed', 4, 1]);
  assert.equal(end.message, 'Not enough space');
  assert.deepEqual(R.useGenreRun.getState().run.problems, {
    [id(rows[2])]: 'Not enough space',
  });
  asked.length = 0;
  await publish();
  assert.deepEqual(sentIds(), [[id(rows[2])]]);
});

test('what Hub names as failed, but the node has, is done: no reason to pay for it again', async () => {
  const rows = movies(25);
  await pick(rows, [SCIFI]);
  const { jobs } = await page();
  answers = [
    (resources) => unanswered(id(resources[3]), id(resources[7]))(resources),
  ];
  const end = await publish(jobs);
  assert.deepEqual([end.why, end.published, end.left], ['all', 25, 0]);
  assert.deepEqual(
    asked.map((r) => r.length),
    [20, 5]
  );
  assert.deepEqual(R.useGenreRun.getState().run.problems, {});
  assert.equal((await page()).titles.length, 0);
  // One that did not go out beside one that did.
  const more = movies(3, 'more');
  await pick(more, [SCIFI]);
  later(6000);
  answers = [
    (resources) => {
      const out = unanswered(id(more[0]), id(more[1]))(resources);
      node.set(keyOf(more[1]), more[1]);
      return out;
    },
  ];
  const part = await publish();
  assert.deepEqual([part.why, part.published, part.left], ['failed', 2, 1]);
  assert.deepEqual(Object.keys(R.useGenreRun.getState().run.problems), [
    id(more[1]),
  ]);
});

test('a node that hangs does not hold up why Hub could not send them', async () => {
  const rows = movies(20, 'hang');
  await pick(rows, [SCIFI]);
  const { jobs } = await page();
  const looked = () => read.filter((key) => /hang/.test(key)).length;
  let letGo;
  answers = [
    (resources) => {
      hang = new Promise((go) => (letGo = go));
      pace = 50;
      read.length = 0;
      return failing(...resources.map(id))(resources);
    },
  ];
  const end = await publish(jobs);
  assert.deepEqual([end.why, end.left], ['failed', 20]);
  assert.equal(end.message, 'Not enough space');
  const soFar = looked();
  letGo();
  assert.ok(soFar < 8, `it had looked at ${soFar}`);
  while (looked() < 20) await new Promise((go) => setTimeout(go, 5));
  assert.deepEqual([K.keptOf(NAME).sent, K.keptOf(NAME).before], [{}, {}]);
  assert.equal(Object.keys(K.keptOf(NAME).picks).length, 20);
});

test('named as failed while the node did not answer: read again before it is sent, never paid for twice', async () => {
  const [row] = movies(1);
  await pick([row], [SCIFI]);
  answers = [
    (resources) => {
      const out = unanswered(id(row))(resources);
      // Its lists, and what they say of it, have it only later.
      Object.assign(node.get(keyOf(row)), {
        updated: undefined,
        details: row.metadata,
      });
      away = true;
      return out;
    },
  ];
  const end = await publish();
  assert.deepEqual([end.why, end.left], ['failed', 1]);
  assert.equal(end.message, 'Transaction already exists');
  assert.deepEqual(K.keptOf(NAME).picks, { [id(row)]: [SCIFI] });
  away = false;
  later(6000);
  assert.equal((await publish()).already, 1);
  assert.equal(asked.length, 1);
});

test('a real failure is none the less one for a title whose document had exact genres before', async () => {
  const row = listing('older-app', 1, 104, {
    genres: [SCIFI],
    updated: Date.now() - 2 * HOUR,
  });
  await pick([row], [SCIFI]);
  answers = [failing(id(row))];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['failed', 0, 1]);
  assert.deepEqual(K.keptOf(NAME).picks, { [id(row)]: [SCIFI] });
  // Nor is it done by being asked about.
  assert.equal((await publish()).published, 1);
  assert.equal(asked.length, 2);
});

test('no answer from Hub: what it reported is done, and what went through unseen is not sent twice', async () => {
  const rows = movies(5);
  await pick(rows, [SCIFI]);
  const { jobs } = await page();
  answers = [
    (resources) => {
      resources.slice(0, 3).forEach((r) => lands(r, false));
      resources.slice(0, 2).forEach(report);
      return Promise.reject(new Error('Request timed out'));
    },
  ];
  const end = await publish(jobs);
  assert.deepEqual([end.why, end.published, end.left], ['quiet', 2, 3]);
  assert.deepEqual(
    await counts(),
    { listed: 3, offered: 0, waits: 3, taken: 0 },
    'Hub may still send the others'
  );
  // Sent again at once all the same, each one is read first.
  asked.length = 0;
  const again = await publish(jobs);
  assert.deepEqual([again.published, again.already], [2, 3]);
  assert.deepEqual(
    asked.map((r) => r.length),
    [2]
  );
});

test('after a break nothing Hub may still send is offered, until it is no longer at it', async () => {
  const rows = movies(4);
  await pick(rows, [SCIFI]);
  answers = [unheardAfter(1)];
  await publish();
  const [request] = asked;
  assert.deepEqual(await counts(), {
    listed: 4,
    offered: 0,
    waits: 4,
    taken: 0,
  });
  const look = async () => {
    await R.settle(NAME);
    const { listed, offered, waits } = await counts();
    return [listed, offered, waits];
  };
  assert.deepEqual(await look(), [3, 0, 3]);
  // Each title that goes out shows that Hub is still at it.
  later(9 * MINUTE);
  lands(request[1]);
  assert.deepEqual(await look(), [2, 0, 2]);
  later(9 * MINUTE);
  assert.deepEqual(await look(), [2, 0, 2]);
  lands(request[2]);
  assert.deepEqual(await look(), [1, 0, 1]);
  later(9 * MINUTE);
  assert.deepEqual(await look(), [1, 0, 1]);
  assert.equal(copies().length, 4, 'a Stop in GO could still delete them');
  later(2 * MINUTE);
  assert.deepEqual(await look(), [1, 1, 0], 'the last one was never sent');
  assert.deepEqual(copies(), []);
  asked.length = 0;
  assert.equal((await publish()).published, 1);
  assert.deepEqual(sentIds(), [[id(request[3])]]);
  assert.deepEqual(K.keptOf(NAME).picks, {});
});

test('the one that went out last says how long Hub was at it, however late the node answers for it', async () => {
  const rows = movies(4);
  await pick(rows, [SCIFI]);
  answers = [unheardAfter(1)];
  await publish();
  const [request] = asked;
  // Hub is slow: the second goes out eleven minutes later.
  later(11 * MINUTE);
  lands(request[1], false);
  node.get(keyOf(request[1])).slow = 60;
  later(MINUTE);
  await R.settle(NAME);
  assert.deepEqual(
    await counts(),
    { listed: 2, offered: 0, waits: 2, taken: 0 },
    'it may still send the others'
  );
  assert.equal(copies().length, 4, 'and a Stop could still delete the first');
  later(11 * MINUTE);
  await R.settle(NAME);
  assert.deepEqual(await counts(), {
    listed: 2,
    offered: 2,
    waits: 0,
    taken: 0,
  });
});

test('a Stop in GO the page did not hear of: sent again, made from what was read before', async () => {
  const rows = movies(6);
  await pick(rows, [SCIFI]);
  answers = [unheardAfter(3)];
  await publish();
  const [first] = asked;
  await R.settle(NAME);
  assert.deepEqual(
    await counts(),
    { listed: 3, offered: 0, waits: 3, taken: 0 },
    'three went through'
  );
  deleted(first.slice(0, 3));
  later(11 * MINUTE);
  await R.settle(NAME);
  // Its lists say they have new genres, but they do not open.
  const stopped = { listed: 6, offered: 6, waits: 0, taken: 3 };
  assert.deepEqual(await counts(), stopped);
  assert.deepEqual(copies().sort(), first.slice(0, 3).map(keyOf).sort());

  answers = [decline];
  assert.equal((await publish()).why, 'declined');
  assert.deepEqual(await counts(), stopped);
  assert.equal(copies().length, 3, 'a decline loses none');

  // A node that fails says nothing about that.
  const broken = node.get(keyOf(first[0]));
  broken.busy = true;
  asked.length = 0;
  let end = await publish();
  assert.deepEqual([end.published, end.left], [5, 1]);
  assert.ok(!sentIds()[0].includes(id(first[0])));
  broken.busy = false;
  asked.length = 0;
  later(6000);
  end = await publish();
  assert.deepEqual([end.published, end.left], [1, 0]);
  assert.equal(asked[0][0].data64, first[0].data64);
  assert.ok(first.every((r) => node.get(keyOf(r)).data));
});

for (const [when, wait] of [
  ['late in a long request', 0],
  ['of a request agreed to late', 12],
])
  test(`a Stop ${when}: all it deleted is offered again, made from what was read before`, async () => {
    const rows = movies(4);
    await pick(rows, [SCIFI]);
    answers = [unheardAfter(0)];
    await publish();
    const [request] = asked;
    later(wait * MINUTE);
    // Each takes GO four minutes, so the last ones go out long after it was asked.
    for (const r of request) {
      later(4 * MINUTE);
      lands(r);
    }
    for (const r of request) node.get(keyOf(r)).data = null;
    later(MINUTE);
    await R.settle(NAME);
    const waiting = { listed: 4, offered: 0, waits: 4, taken: 0 };
    assert.deepEqual(await counts(), waiting, 'it may still be at it');
    later(10 * MINUTE);
    await R.settle(NAME);
    const stopped = { listed: 4, offered: 4, waits: 0, taken: 4 };
    assert.deepEqual(await counts(), stopped);
    assert.equal((await publish()).published, 4);
    const bodies = (resources) => resources.map((r) => r.data64).sort();
    assert.deepEqual(bodies(asked[1]), bodies(request));
    assert.deepEqual(copies(), []);
  });

test('other genres picked elsewhere while nobody knew: not taken for what a Stop deleted', async () => {
  const [row] = movies(1);
  await pick([row], [SCIFI]);
  answers = [unheardAfter(0)];
  await publish();
  const [[r]] = asked;
  later(20 * MINUTE);
  const doc = { ...docOf(row), ...M.genrePatch(G.filedAs('movie', [COMEDY])) };
  lands({
    ...r,
    data64: Buffer.from(JSON.stringify(doc)).toString('base64'),
    description: G.qdnDescription(`${G.headerCodes(doc)}code:abcde`, 'A title'),
  });
  // This node has not got it yet.
  const there = node.get(keyOf(r));
  const { data } = there;
  there.data = null;
  for (let i = 0; i < 3; i++) {
    await R.settle(NAME, true);
    const waiting = { listed: 1, offered: 0, waits: 1, taken: 0 };
    assert.deepEqual(await counts(), waiting);
    later(11 * MINUTE);
  }
  there.data = data;
  await R.settle(NAME, true);
  later(11 * MINUTE);
  await R.settle(NAME, true);
  const done = { listed: 0, offered: 0, waits: 0, taken: 0 };
  assert.deepEqual(await counts(), done);
  assert.deepEqual([asked.length, copies()], [1, []]);
});

test('a Stop in GO on a public node deletes nothing: what went out is done', async () => {
  const rows = movies(5);
  await pick(rows, [SCIFI]);
  answers = [stoppedAfter(3, true)];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['stopped', 3, 2]);
  assert.deepEqual(await counts(), {
    listed: 2,
    offered: 2,
    waits: 0,
    taken: 0,
  });
  asked.length = 0;
  await publish();
  assert.equal(asked[0].length, 2);
});

test('deleted by its owner after a Stop in GO: it stays deleted', async () => {
  const rows = movies(2);
  await pick(rows, [SCIFI]);
  answers = [stoppedAfter(1)];
  await publish();
  const [taken, other] = asked[0];
  Object.assign(node.get(keyOf(taken)), { data: 'RA==', updated: Date.now() });
  const { jobs } = await page();
  asked.length = 0;
  await publish(jobs);
  assert.deepEqual(sentIds(), [[id(other)]]);
  await R.settle(NAME, true);
  assert.deepEqual(await counts(), {
    listed: 0,
    offered: 0,
    waits: 0,
    taken: 0,
  });
  assert.deepEqual(copies(), []);
});

test('published elsewhere after a Stop in GO: not written over while this node cannot read it', async () => {
  const [row] = movies(1);
  await pick([row], [SCIFI]);
  answers = [stoppedAfter(1)];
  await publish();
  later(20 * MINUTE);
  node.get(keyOf(row)).updated = Date.now();
  asked.length = 0;
  const end = await publish();
  assert.deepEqual([asked.length, end.left], [0, 1]);
  assert.match(end.message, /does not have it now/);
  assert.equal(copies().length, 1);
});

test('a Stop in GO: what it took back is sent again first, made from what was read before', async () => {
  const rows = movies(6);
  await pick(rows, [SCIFI]);
  answers = [stoppedAfter(2)];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['taken', 0, 6]);
  const [first] = asked;
  const taken = first.slice(0, 2);
  // Its lists say they have new genres: they must not leave the page for that.
  later(6000);
  let now = await page();
  assert.equal(now.titles.length, 6);
  assert.deepEqual(
    now.titles.filter((t) => P.wasTaken(t, now.kept)).map((t) => t.id),
    taken.map(id)
  );
  await R.settle(NAME, true);
  assert.equal(copies().length, 2, 'they still do not open');
  asked.length = 0;
  read.length = 0;
  assert.equal((await publish()).published, 6);
  assert.deepEqual(sentIds()[0].slice(0, 2).sort(), taken.map(id).sort());
  assert.equal(
    asked[0].find((r) => id(r) === id(taken[0])).data64,
    taken[0].data64
  );
  now = await page();
  assert.deepEqual([now.titles.length, now.kept.before], [0, {}]);
});

test('picks, what was sent and what a Stop took back are there again after a restart', async () => {
  const rows = movies(4);
  await pick(rows, [SCIFI]);
  answers = [failing(id(rows[0])), stoppedAfter(1)];
  await publish();
  await publish();
  const kept = await restart();
  assert.deepEqual(kept, K.keptOf(NAME));
  assert.deepEqual(kept.picks, { [id(rows[0])]: [SCIFI] });
  assert.equal(Object.keys(kept.sent).length, 4);
  assert.deepEqual(Object.keys(kept.before), [keyOf(rows[0])]);
  later(25 * HOUR);
  const nextDay = await restart();
  assert.deepEqual(
    Object.keys(nextDay.sent),
    [keyOf(rows[0])],
    'every list has the others by then'
  );
  assert.deepEqual(nextDay.before, kept.before);
});

test('a playlist changed from here before a Stop in GO took it back: its copy stays until it is sent again', async () => {
  const row = playlist('harbor', 'Harbor Lights', 205, []);
  // A video was saved to it a moment ago: what this session published is remembered.
  S.rememberPlaylist(NAME, id(row), JSON.parse(row.data));
  const { titles } = await page();
  await K.setPicks(NAME, { [titles[0].id]: [233] });
  // One's own node says that it has no such file.
  noCopy = 404;
  answers = [stoppedAfter(1)];
  assert.equal((await publish()).why, 'taken');
  const stopped = { listed: 1, offered: 1, waits: 0, taken: 1 };
  assert.deepEqual(await counts(), stopped);
  assert.deepEqual(copies(), [keyOf(row)]);
  await R.settle(NAME, true);
  assert.deepEqual(await counts(), stopped);
  assert.deepEqual(copies(), [keyOf(row)]);
  const [[first]] = asked;
  assert.equal((await publish()).published, 1);
  assert.equal(asked[1][0].data64, first.data64);
  assert.deepEqual(copies(), []);
});

test('the only copy of a title is kept while the node still shows it as it was', async () => {
  const [row] = movies(1);
  await pick([row], [SCIFI]);
  answers = [stoppedAfter(1)];
  await publish();
  const taken = node.get(keyOf(row));
  Object.assign(taken, { data: row.data, details: null, bare: true });
  await R.settle(NAME, true);
  assert.deepEqual(copies(), [keyOf(row)]);
  // Published again elsewhere since, without exact genres: that is what counts now.
  later(20 * MINUTE);
  taken.updated = Date.now();
  await R.settle(NAME, true);
  assert.deepEqual(copies(), []);
});

test('"Clear cache" in Settings loses no pick, and no copy of what a Stop took back', async () => {
  const rows = movies(3);
  await pick(rows, [SCIFI]);
  answers = [stoppedAfter(1)];
  await publish();
  const settings = await readFile(root + 'src/qt/pages/Settings.tsx', 'utf8');
  const [, db] = /clear\(createStore\('([^']+)'/.exec(settings);
  for (const key of [...globalThis.device.keys()])
    if (key.startsWith(`${db}/`)) globalThis.device.delete(key);
  const kept = await restart();
  assert.equal(Object.keys(kept.picks).length, 3);
  assert.equal(Object.keys(kept.before).length, 1);
  assert.deepEqual(kept, K.keptOf(NAME));
});

test('what a Stop took back and opens again by itself needs nothing', async () => {
  const [row] = movies(1);
  await pick([row], [SCIFI]);
  answers = [stoppedAfter(1)];
  await publish();
  // Another node had fetched its data by then.
  lands(asked[0][0]);
  await R.settle(NAME, true);
  const { titles, kept } = await page();
  assert.deepEqual([titles.length, kept.before], [0, {}]);
});

// ---------------------------------------------------------------- read again before it is sent

test('genres its owner picked elsewhere meanwhile are never written over', async () => {
  const [mine, other] = movies(2);
  await pick([mine, other], [SCIFI]);
  const { jobs } = await page();
  await M.republishVideoDocument({
    name: NAME,
    metadataId: id(other),
    raw: JSON.parse(other.data),
    patch: M.genrePatch(G.filedAs('movie', [FANTASY])),
  });
  asked.length = 0;
  later(6000);
  const end = await publish(jobs);
  assert.deepEqual(sentIds(), [[id(mine)]]);
  assert.deepEqual([end.published, end.already], [1, 1]);
  assert.deepEqual(docOf(other).genres, [FANTASY]);
});

test('exact in its document but no more in its header: sent again, unless that is only late', async () => {
  const row = listing('older-app', 1, 104, {
    genres: [SCIFI],
    updated: Date.now() - 2 * HOUR,
  });
  await pick([row], [SCIFI]);
  await publish();
  assert.equal(asked.length, 1);
  assert.match(asked[0][0].description, /g:\.133\.;/);

  const late = listing('late', 1, 104, {
    genres: [SCIFI],
    updated: Date.now(),
  });
  await pick([late], [SCIFI]);
  later(6000);
  assert.equal((await publish()).already, 1);
  assert.equal(asked.length, 1);
});

test('exact in its document while the node cannot say how it is listed: it keeps its pick and waits', async () => {
  const row = listing('silent', 1, 104, { updated: Date.now() - 2 * HOUR });
  row.bare = true;
  await pick([row], [SCIFI]);
  const { jobs } = await page();
  assert.equal(jobs.length, 1);
  row.data = JSON.stringify({ ...docOf(row), genres: [FANTASY] });
  mute = true;
  later(6000);
  const end = await publish(jobs);
  assert.deepEqual([asked.length, end.why, end.left], [0, 'failed', 1]);
  assert.match(end.message, /did not answer/);
  assert.deepEqual(K.keptOf(NAME).picks, { [id(row)]: [SCIFI] });
  // Its header says none: an app that does not know them changed it.
  mute = false;
  later(6000);
  assert.equal((await publish(jobs)).published, 1);
  assert.deepEqual(docOf(row).genres, [SCIFI]);
});

test('a movie that became a series meanwhile is left alone, and says so', async () => {
  const [row, other] = movies(2);
  await pick([row, other], [SCIFI]);
  const { jobs } = await page();
  row.data = JSON.stringify({
    ...JSON.parse(row.data),
    category: 2,
    subcategory: 205,
  });
  const end = await publish(jobs);
  assert.deepEqual(sentIds(), [[id(other)]]);
  assert.deepEqual([end.why, end.published, end.left], ['all', 1, 1]);
  assert.match(
    R.useGenreRun.getState().run.problems[id(row)],
    /a TV series now/
  );
});

test('a series of two playlists, one of which cannot be read: the other is done, and it says why', async () => {
  const one = playlist('one', 'Twice', 205, []);
  const two = playlist('two', 'Twice', 205, []);
  const { titles } = await page();
  assert.equal(titles.length, 1);
  await K.setPicks(NAME, { [titles[0].id]: [233] });
  two.data = null;
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['all', 0, 1]);
  assert.deepEqual(sentIds(), [[id(one)]]);
  const { problems } = R.useGenreRun.getState().run;
  assert.match(problems[titles[0].id], /does not have it now/);
  const { jobs } = await page();
  assert.deepEqual(
    jobs.map((job) => job.title.parts.map(id)),
    [[id(two)]]
  );
});

test('a series is not sent while the node does not say how QDN lists it', async () => {
  const row = playlist('harbor', 'Harbor Lights', 205, []);
  const { titles } = await page();
  await K.setPicks(NAME, { [titles[0].id]: [233] });
  const { jobs } = await page();
  // Its genres were picked elsewhere meanwhile.
  row.data = JSON.stringify({ ...docOf(row), genres: [226] });
  deaf = true;
  later(6000);
  const end = await publish(jobs);
  assert.deepEqual([asked.length, end.why, end.left], [0, 'failed', 1]);
  assert.match(end.message, /did not answer/);
});

test('a series of 45 episodes without a playlist: three requests, and a break in it loses no pick', async () => {
  for (let n = 1; n <= 45; n++)
    listing(`cellar-s01e${n}`, 2, 211, {
      title: `Quiet Cellar S01E${String(n).padStart(2, '0')}`,
    });
  const { titles } = await page();
  assert.deepEqual([titles.length, titles[0].parts.length], [1, 45]);
  await K.setPicks(NAME, { [titles[0].id]: [233] });
  const steps = [];
  const watch = (answer) => (resources) => {
    const { last, partsDone, parts } = R.useGenreRun.getState().run;
    steps.push([resources.length, partsDone, parts, last]);
    return answer(resources);
  };
  answers = [watch(unheardAfter(20))];
  await publish();
  later(11 * MINUTE);
  await R.settle(NAME);
  assert.deepEqual(await counts(), {
    listed: 1,
    offered: 1,
    waits: 0,
    taken: 0,
  });
  answers = [watch(all), watch(all)];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['all', 1, 0]);
  assert.deepEqual(steps, [
    [20, 0, 45, false],
    [20, 0, 25, false],
    [5, 20, 25, true],
  ]);
  assert.equal(new Set(sentIds().flat()).size, 45);
  assert.deepEqual(K.keptOf(NAME).picks, {});
});

test('a Stop in GO took back a playlist and an episode without one: the other episodes keep their pick', async () => {
  for (let n = 1; n <= 3; n++)
    listing(`cellar-s01e0${n}`, 2, 211, { title: `Quiet Cellar S01E0${n}` });
  const inIt = listing('harbor-s01e01', 2, 205, {
    title: 'Harbor Lights S01E01',
  });
  playlist('harbor', 'Harbor Lights', 205, [inIt]);
  let now = await page();
  const parts = ({ titles }) => titles.map((t) => [t.title, t.parts.length]);
  const both = [
    ['Harbor Lights', 1],
    ['Quiet Cellar', 3],
  ];
  assert.deepEqual(parts(now), both);
  await K.setPicks(
    NAME,
    Object.fromEntries(now.titles.map((t) => [t.id, [233]]))
  );
  answers = [stoppedAfter(2)];
  assert.equal((await publish()).why, 'taken');
  later(6000);
  now = await page();
  // The playlist does not open, so no list says which episodes have none.
  assert.equal(now.unread, 1);
  assert.deepEqual(parts(now).sort(), both);
  const end = await publish(now.jobs);
  assert.deepEqual([end.why, end.published, asked[1].length], ['all', 2, 4]);
  assert.deepEqual([K.keptOf(NAME).picks, copies()], [{}, []]);
});

test('one that cannot be read is left out; a node that does not answer ends it', async () => {
  const rows = movies(3);
  await pick(rows, [SCIFI]);
  rows[1].data = null;
  let end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['all', 2, 1]);
  assert.match(
    R.useGenreRun.getState().run.problems[id(rows[1])],
    /does not have it now/
  );

  const { jobs } = await page();
  away = true;
  end = await publish(jobs);
  assert.deepEqual([end.why, end.published], ['away', 0]);
  assert.deepEqual(R.useGenreRun.getState().run.problems, {});
});

test('leaving the page: the request in Hub is still answered, and nothing comes after it', async () => {
  const rows = movies(25);
  await pick(rows, [SCIFI]);
  const leave = R.pageOpen(NAME);
  answers = [
    (resources) => {
      leave();
      return all(resources);
    },
  ];
  const end = await publish();
  assert.deepEqual([end.why, end.published, end.left], ['stopped', 20, 5]);
  assert.equal(asked.length, 1);
  assert.equal((await page()).jobs.length, 5);
});

test('only one run at a time, and only for your own names', async () => {
  const rows = movies(2);
  await pick(rows, [SCIFI]);
  const { jobs } = await page();
  const [one, two] = await Promise.all([publish(jobs), publish(jobs)]);
  assert.equal([one, two].filter(Boolean).length, 1);
  assert.equal(asked.length, 1);
  await assert.rejects(
    R.publishGenres('Someone else', jobs, 'key'),
    /not one of your names/
  );
});
