// Checks what becomes of a playlist's picture when the playlist is published again ("Save to…", the
// playlist editor, episodes added to a series, a movie added to a collection): the one it has stays
// as it is, however big. Only a public node, which takes just so much in one request, refuses it,
// or gets a picture chosen just now smaller.
// The node, Hub and the canvas are made up here; nothing is published.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-playlist-picture.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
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
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (!/^\\.\\.?\\//.test(specifier) || !/\\.tsx?$/.test(context.parentURL ?? '')) throw e;
    for (const end of ['.ts', '.tsx', '/index.ts']) {
      try { return await next(specifier + end, context); } catch {}
    }
    throw e;
  }
}
export async function load(url, context, next) {
  if (/\\.css$/.test(url)) return { format: 'module', source: '', shortCircuit: true };
  if (!/\\.tsx?$/.test(url) || url.includes('/node_modules/')) return next(url, context);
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

/** Whether Hub uses a public node (null: it cannot say), and how often it was asked. */
let publicNode = false;
let questions = 0;
/** The widths pictures were drawn at, and what each pixel of width weighs. */
let drawn = [];
let weight = 100;

// The app's long timers, which wait for an answer, do not keep the tests from ending.
const { setTimeout: later } = globalThis;
globalThis.setTimeout = (job, ms, ...rest) => {
  const timer = later(job, ms, ...rest);
  if (ms >= 10_000) timer.unref();
  return timer;
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  setTimeout,
  clearTimeout,
};
globalThis.document = {
  documentElement: { dataset: {} },
  addEventListener() {},
  visibilityState: 'visible',
  createElement: () => ({
    getContext: () => ({ drawImage() {} }),
    toDataURL() {
      drawn.push(this.width);
      return `data:image/webp;base64,${'B'.repeat(this.width * weight)}`;
    },
  }),
};
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.DOMParser = class {
  parseFromString(html) {
    return { body: { textContent: html.replace(/<[^>]*>/g, ' ') } };
  }
};
globalThis.Image = class {
  naturalWidth = 1200;
  naturalHeight = 1200;
  async decode() {}
};
/** The playlists the node has, by identifier; it knows nothing else. */
const onNode = new Map();
globalThis.fetch = async (url) => {
  const { pathname, searchParams } = new URL(url, 'http://node');
  const known = onNode.get(
    searchParams.get('identifier') ?? pathname.split('/').at(-1)
  );
  if (pathname.endsWith('/resources/search'))
    return Response.json(known ? [known.row] : []);
  return known ? Response.json(known.doc) : new Response('', { status: 404 });
};
/** What Hub was asked to publish: the resources of each request. */
const sent = [];
globalThis.qortalRequest = async ({ action, resources }) => {
  if (action === 'PUBLISH_MULTIPLE_QDN_RESOURCES') {
    sent.push(resources);
    return true;
  }
  assert.equal(action, 'IS_USING_PUBLIC_NODE');
  questions++;
  if (publicNode === null) throw new Error('Unknown request');
  return publicNode;
};

const at = (p) => pathToFileURL(root + p).href;
const D = await import(at('src/qt/components/playlist/playlistDoc.ts'));
const { DOCUMENT_BUDGET, publishResources } = await import(
  at('src/qt/lib/publishVideo.ts')
);
const T = await import(at('src/qt/lib/publishTitle.ts'));
const { addSubtitles } = await import(at('src/qt/lib/subtitles/titlePlan.ts'));

beforeEach(() => {
  publicNode = false;
  questions = 0;
  drawn = [];
  weight = 100;
  sent.length = 0;
});

/** Too big for a public node by itself. */
const BIG = `data:image/jpeg;base64,${'A'.repeat(500_000)}`;
const entry = (n) => ({
  identifier: `qtube_vid_evening-${n}_Ab${n}_metadata`,
  name: 'Tester',
  service: 'DOCUMENT',
  code: 'abcde',
});
const saved = { name: 'Friend', metadataId: 'qtube_vid_harbor_Xy12_metadata' };
/** A published playlist (`image` undefined: without a picture). */
const playlist = (image, videos = [entry(1), entry(2)]) => ({
  name: 'Tester',
  identifier: 'qtube_playlist_evenings_Ab12cd',
  removed: false,
  doc: {
    title: 'Evenings',
    version: 1,
    description: 'Films',
    htmlDescription: '<p>Films</p>',
    ...(image && { image }),
    videos,
    commentsId: 'qtube_playlist__cm_Ab12cd',
    category: '1',
    subcategory: '104',
  },
  row: {
    name: 'Tester',
    title: 'Evenings',
    description: '**category:1;subcategory:104;c:abcde;c:abcde;**Films',
    created: 1,
    updated: null,
  },
});
/** The playlist as the editor saves it with these fields changed. */
const edited = (src, change) => {
  const loaded = D.fieldsOf(src);
  const fields = { ...loaded, ...change };
  return D.preparePublish({
    name: src.name,
    identifier: src.identifier,
    title: fields.title,
    body: D.buildBody({
      doc: src.doc,
      loaded,
      fields,
      videos: D.videosOf(D.entriesOf(src.doc), new Map()),
    }),
    fallback: loaded,
    newPicture: 'image' in change,
  });
};
/** What is sent of a playlist; the app goes on with the same. */
const sentOf = (r) => {
  const body = JSON.parse(Buffer.from(r.data64, 'base64').toString('utf8'));
  assert.deepEqual(r.body, body);
  return body;
};
const REFUSED = /too big for a public node to take\. Choose a smaller picture/;

test('a video saved to a playlist, or taken out, leaves its picture as it is', async () => {
  const src = playlist(BIG);
  const withIt = sentOf(await D.withVideo(src, saved, true));
  assert.deepEqual(withIt, {
    ...src.doc,
    videos: [
      ...src.doc.videos,
      {
        identifier: saved.metadataId,
        service: 'DOCUMENT',
        name: 'Friend',
        code: '',
      },
    ],
  });
  const without = await D.withVideo({ ...src, doc: withIt }, saved, false);
  assert.deepEqual(sentOf(without), src.doc);
  assert.deepEqual(drawn, []);
});

test('the editor leaves the picture as it is while another title is saved', async () => {
  const src = playlist(BIG);
  assert.deepEqual(sentOf(await edited(src, { title: 'Late evenings' })), {
    ...src.doc,
    title: 'Late evenings',
  });
  assert.deepEqual(drawn, []);
});

test('a public node cannot take a picture that big: it is refused, not made smaller', async () => {
  publicNode = true;
  const src = playlist(BIG);
  await assert.rejects(D.withVideo(src, saved, true), REFUSED);
  await assert.rejects(edited(src, { title: 'Late evenings' }), REFUSED);
  await assert.rejects(D.withGenres(src, { genres: [101] }), REFUSED);
  assert.deepEqual(drawn, []);
});

test('a picture chosen just now is made smaller for a public node, and only there', async () => {
  const src = playlist('data:image/jpeg;base64,AAAA');
  assert.equal(sentOf(await edited(src, { image: BIG })).image, BIG);
  assert.deepEqual(drawn, []);
  publicNode = true;
  // Too heavy still at the first two sizes.
  weight = 650;
  const r = await edited(src, { image: BIG });
  assert.deepEqual(drawn, [960, 720, 480]);
  assert.ok(r.data64.length <= DOCUMENT_BUDGET, `${r.data64.length}`);
  const body = sentOf(r);
  assert.match(body.image, /^data:image\/webp;base64,B+$/);
  assert.deepEqual({ ...body, image: '' }, { ...src.doc, image: '' });
});

test('a list too long for a public node is refused, whatever its picture', async () => {
  const long = Array.from({ length: 5000 }, (_, i) => entry(i));
  const src = playlist(undefined, long);
  assert.equal(sentOf(await D.withVideo(src, saved, true)).videos.length, 5001);
  publicNode = true;
  await assert.rejects(D.withVideo(src, saved, true), REFUSED);
  assert.deepEqual(drawn, []);
  await assert.rejects(edited(src, { image: BIG }), REFUSED);
  assert.deepEqual(drawn, [960, 720, 480, 320]);
});

test('Hub is asked about its node only for a playlist that may be too big', async () => {
  publicNode = true;
  const src = playlist('data:image/jpeg;base64,AAAA');
  await D.withVideo(src, saved, true);
  await edited(src, { title: 'Late evenings' });
  assert.equal(questions, 0);
  // One that cannot say is taken for a node of one's own.
  publicNode = null;
  const big = playlist(BIG);
  assert.equal(sentOf(await D.withVideo(big, saved, true)).image, BIG);
  assert.equal(questions, 1);
});

// ---------------------------------------------------------------- Publish: movies and series

const decode = (r) =>
  JSON.parse(Buffer.from(r.data64, 'base64').toString('utf8'));
/** Hover pictures of a file, taken already. */
const hover = ['data:image/webp;base64,QUFB', 'data:image/webp;base64,QkJC'];
const frames = {
  status: 'done',
  duration: 60,
  extracts: hover,
  readable: true,
};
const video = (name) =>
  new File([new Uint8Array(1000)], name, { type: 'video/mp4' });
/** A series or collection on the node, as the form chooses it. */
function chosen(identifier, category, image) {
  const { doc, row } = playlist(image);
  const now = { ...doc, category };
  const ref = { service: 'PLAYLIST', name: 'Tester', identifier };
  onNode.set(identifier, {
    doc: now,
    row: { ...ref, created: 1, size: 9000, metadata: { title: row.title } },
  });
  return { doc: now, choice: { ref, title: doc.title } };
}
/** Episodes for a series, with the series' own poster, as the form fills it in. */
const episodesFor = (addTo, coverImage, pictures = [frames]) => ({
  kind: 'series',
  title: 'Evenings',
  description: '',
  coverImage,
  addTo,
  credits: [],
  episodes: pictures.map((frames, i) => ({
    file: video(`e${i + 3}.mp4`),
    title: `Evening ${i + 3}`,
    season: 1,
    episode: i + 3,
    frames,
  })),
});
const movieFor = (collection) => ({
  kind: 'movie',
  title: 'The night ferry',
  description: '',
  file: video('ferry.mp4'),
  movieFrames: frames,
  collection,
  credits: [],
});
const planned = (draft) =>
  T.planTitlePublish(draft, { name: 'Tester', publicNode: false });
/** What the Review says is too big, each time it is opened. */
async function review(plan, wasPublic = false) {
  await addSubtitles(plan, [], 'Tester', wasPublic);
  await T.checkForNode(plan, wasPublic);
  return plan.tooBig;
}
const send = (batch, done) =>
  publishResources(batch, (k, s) => s.processed && done?.(k));

test('episodes added to a series leave its picture as it is', async () => {
  const { doc, choice } = chosen('qtube_playlist_own_Aa11', 2, BIG);
  // The browser cannot read the second file: the poster stands in for its hover pictures.
  const unread = { ...frames, extracts: [], readable: false };
  const plan = await planned(episodesFor(choice, BIG, [frames, unread]));
  assert.deepEqual(await review(plan), []);
  const io = { name: 'Tester', publicKey: null, publicNode: false, send };
  assert.equal((await T.runTitlePlan(plan, io, new Set())).ok, true);
  assert.deepEqual(
    sent.map((r) => r.map((x) => x.service)),
    [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'PLAYLIST']]
  );
  const listings = sent[0].filter((r) => r.service === 'DOCUMENT');
  const now = decode(sent[0].at(-1));
  assert.deepEqual({ ...now, videos: [] }, { ...doc, videos: [] });
  assert.deepEqual(now.videos.slice(0, -2), doc.videos);
  assert.deepEqual(
    now.videos.slice(-2).map((v) => v.identifier),
    listings.map((r) => r.identifier)
  );
  // The episodes' own listings fit every node: a smaller poster, and the hover pictures there are.
  assert.ok(listings.every((r) => r.data64.length <= DOCUMENT_BUDGET));
  const own = listings.map(decode);
  for (const { videoImage } of own)
    assert.match(videoImage, /^data:image\/webp;base64,B+$/);
  assert.deepEqual(
    own.map((l) => l.extracts),
    [hover, []]
  );
});

test('a movie added to a collection leaves its picture as it is', async () => {
  const { doc, choice } = chosen('qtube_playlist_col_Bb22', 1, BIG);
  const plan = await planned(movieFor(choice));
  assert.deepEqual(await review(plan), []);
  const io = { name: 'Tester', publicKey: null, publicNode: false, send };
  assert.equal((await T.runTitlePlan(plan, io, new Set())).ok, true);
  const now = decode(sent.flat().find((r) => r.service === 'PLAYLIST'));
  assert.equal(now.image, BIG);
  assert.equal(now.videos.length, doc.videos.length + 1);
  assert.deepEqual(drawn, []);
});

test('a public node refuses them, for as long as it is the one in use', async () => {
  const refused = (what) => [
    `${what} is too big for a public node to take. Publish it through your own Qortal node, or give it a smaller picture first.`,
  ];
  const series = chosen('qtube_playlist_pub_Cc33', 2, BIG).choice;
  const collection = chosen('qtube_playlist_pubcol_Dd44', 1, BIG).choice;
  publicNode = true;
  const plan = await planned(episodesFor(series));
  assert.deepEqual(await review(plan), refused('Series “Evenings”'));
  assert.deepEqual(
    await review(await planned(movieFor(collection))),
    refused('Collection “Evenings”')
  );
  // The same plan, reviewed again with a node of one's own, and once more with a public one.
  publicNode = false;
  assert.deepEqual(await review(plan, true), []);
  publicNode = true;
  assert.deepEqual(await review(plan), refused('Series “Evenings”'));
  // Hub cannot say now: what it said before counts.
  publicNode = null;
  assert.deepEqual(await review(plan, true), refused('Series “Evenings”'));
  assert.deepEqual(await review(plan, false), []);
});

test('Hub is asked about its node only for a series that is too big, not for a new one', async () => {
  publicNode = true;
  const { choice } = chosen('qtube_playlist_small_Ee55', 2, hover[0]);
  assert.deepEqual(await review(await planned(episodesFor(choice))), []);
  // A new one that does not fit one listing is refused on any node, and once.
  const text = 'a long story '.repeat(40_000);
  const long = { ...episodesFor(undefined), description: text };
  const why = await review(await planned(long));
  assert.equal(why.filter((t) => /series “Evenings”/.test(t)).length, 1);
  assert.ok(!why.some((t) => /public node/.test(t)));
  assert.equal(questions, 0);
});
