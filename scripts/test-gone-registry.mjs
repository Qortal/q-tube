// The record of deleted videos and Revs on this device (src/qt/lib/gone.ts): what a search answer
// teaches it, what a card's check asks the node, and how the caches are told.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-gone-registry.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The app's modules import without extensions: they are compiled with the project's TypeScript as they load.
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
  if (!/\\.tsx?$/.test(url) || url.includes('/node_modules/')) return next(url, context);
  const source = await readFile(new URL(url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: url,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}`;
register('data:text/javascript,' + encodeURIComponent(hooks), {
  data: { typescript: pathToFileURL(root + 'node_modules/typescript/lib/typescript.js').href },
});

// What the modules touch of a browser. No IndexedDB here: nothing is kept between visits.
globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
globalThis.document = { documentElement: { dataset: {} } };

// The node: every search is recorded and answered from `rows`.
const asked = [];
let rows = [];
globalThis.fetch = async (url) => {
  const u = new URL(String(url), 'http://node.test');
  asked.push(Object.fromEntries(u.searchParams));
  const id = u.searchParams.get('identifier');
  const body = rows.filter((r) => !id || r.identifier.startsWith(id));
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

const at = (p) => pathToFileURL(root + p).href;
const G = await import(at('src/qt/lib/gone.ts'));
const C = await import(at('src/qt/lib/core.ts'));
await G.goneReady;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const row = (name, identifier, size, extra = {}) => ({ name, service: 'DOCUMENT', identifier, size, created: 1796796331066, ...extra });
const told = [];
G.onGone((batch) => told.push(batch.map((m) => `${m.name}/${m.id}`)));

test('a search answer marks a deleted listing (its row is the placeholder), whatever the capitals of the name', async () => {
  C.observeRows([row('Carol Doe', 'qtube_vid_gone-one_aaaaaa_metadata', 32, { updated: 1797016457600 })]);
  assert.equal(G.isGone('carol doe', 'qtube_vid_gone-one_aaaaaa_metadata'), true);
  assert.equal(G.isGone('Carol Doe', 'qtube_vid_gone-one_aaaaaa'), true, 'the file id names the same video');
  assert.equal(G.needsCheck('Carol Doe', 'qtube_vid_gone-one_aaaaaa_metadata'), false, 'known deleted: never asked about');
  await sleep(250);
});

test('one answer with many deleted listings tells the caches once, together, a moment later', async () => {
  told.length = 0;
  C.observeRows([
    row('Ann', 'qtube_vid_batch-a_bbbbbb_metadata', 32),
    row('Ann', 'qtube_vid_batch-b_cccccc_metadata', 32),
    row('Bob', 'qtube_vid_live_dddddd_metadata', 7104),
    row('Bob', 'qtube_vid_batch-c_eeeeee_metadata', 48),
  ]);
  assert.equal(told.length, 0, 'not at once: the lists leave them out themselves');
  await sleep(250);
  assert.deepEqual(told, [['Ann/qtube_vid_batch-a_bbbbbb_metadata', 'Ann/qtube_vid_batch-b_cccccc_metadata', 'Bob/qtube_vid_batch-c_eeeeee_metadata']]);
  // The same placeholder again tells nothing new.
  C.observeRows([row('Ann', 'qtube_vid_batch-a_bbbbbb_metadata', 32)]);
  await sleep(250);
  assert.equal(told.length, 1);
});

test('a live row is trusted for the hour: a card of it does not ask the node', async () => {
  C.observeRows([row('Bob', 'qtube_vid_seen_ffffff_metadata', 9024)]);
  assert.equal(G.needsCheck('Bob', 'qtube_vid_seen_ffffff_metadata'), false);
  asked.length = 0;
  await G.check('Bob', 'qtube_vid_seen_ffffff_metadata');
  assert.equal(asked.length, 0);
});

test('a listing no answer showed is asked about once (one exact search), and then not again within the hour', async () => {
  const id = 'qtube_vid_kept-here_gggggg_metadata';
  assert.equal(G.needsCheck('Cid', id), true);
  rows = [row('Cid', id, 5344)];
  asked.length = 0;
  await Promise.all([G.check('Cid', id), G.check('Cid', id)]);
  assert.equal(asked.length, 1, 'two cards of it share one search');
  assert.equal(asked[0].identifier, id);
  assert.equal(asked[0].name, 'Cid');
  assert.equal(asked[0].exactmatchnames, 'true');
  assert.equal(G.isGone('Cid', id), false);
  assert.equal(G.needsCheck('Cid', id), false);
  await G.check('Cid', id);
  assert.equal(asked.length, 1);
});

test('the check finds a deletion from the row; no row at all is not a deletion', async () => {
  const gone = 'qtube_vid_deleted-since_hhhhhh_metadata';
  const missing = 'qtube_vid_not-on-this-node_iiiiii_metadata';
  rows = [row('Dee', gone, 32, { updated: 1797016457600 })];
  await G.check('Dee', gone);
  assert.equal(G.isGone('Dee', gone), true);
  rows = [];
  await G.check('Dee', missing);
  assert.equal(G.isGone('Dee', missing), false, 'slow or missing is never deleted');
  assert.equal(G.needsCheck('Dee', missing), false, 'and is asked again only in an hour');
});

test('what Autoplay is about to play is asked about again even when it was seen within the hour', async () => {
  const id = 'qtube_vid_next-up_jjjjjj_metadata';
  C.observeRows([row('Eve', id, 6000)]);
  assert.equal(G.needsCheck('Eve', id), false);
  rows = [row('Eve', id, 32, { updated: 1797100000000 })];
  asked.length = 0;
  await G.check('Eve', id, { force: true });
  assert.equal(asked.length, 1);
  assert.equal(G.isGone('Eve', id), true);
});

test('published again: a newer live row, or this device publishing it, lets it show again', async () => {
  const id = 'qtube_vid_back-again_kkkkkk_metadata';
  C.observeRows([row('Fay', id, 32, { updated: 1797016457600 })]);
  assert.equal(G.isGone('Fay', id), true);
  C.observeRows([row('Fay', id, 7000, { updated: 1797016000000 })]);
  assert.equal(G.isGone('Fay', id), true, 'an older live row (a node behind) does not bring it back');
  C.observeRows([row('Fay', id, 7000, { updated: 1797100000000 })]);
  assert.equal(G.isGone('Fay', id), false);
  G.markGone('Fay', id);
  assert.equal(G.isGone('Fay', id), true);
  G.clearGone('fay', id);
  assert.equal(G.isGone('Fay', id), false);
});

test('a Torq Rev whose files were replaced by the placeholder is marked as a Rev', async () => {
  await sleep(250);
  told.length = 0;
  const rev = 'MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-caJX5gFbE7lshpF-v1';
  C.observeRows([{ name: 'Carol Doe', service: 'DOCUMENT', identifier: rev, size: 32, created: 1796796586123, updated: 1797016878029 }]);
  assert.equal(G.goneMark('Carol Doe', rev)?.kind, 'rev');
  await sleep(250);
  assert.deepEqual(told, [[`Carol Doe/${rev}`]]);
});
