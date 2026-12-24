// Asking the node without cookies (src/qt/lib/nodeFetch.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-node-fetch.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** The module anew, with a node that answers `status(credentials)`. */
let n = 0;
async function node(status) {
  const asked = [];
  globalThis.fetch = async (path, init) => {
    asked.push(`${path} ${init?.credentials ?? 'own'}`);
    return new Response('{}', { status: status(init?.credentials) });
  };
  const { nodeFetch } = await import(`../src/qt/lib/nodeFetch.ts?${n++}`);
  return { asked, nodeFetch };
}

test('goes without cookies, with what else was asked', async () => {
  const { asked, nodeFetch } = await node(() => 200);
  const res = await nodeFetch('/names/A', { priority: 'low' });
  assert.equal(res.status, 200);
  await nodeFetch('/names/B');
  assert.deepEqual(asked, ['/names/A omit', '/names/B omit']);
});

test('a node behind a sign-in gets them, from then on', async () => {
  const { asked, nodeFetch } = await node((c) => (c === 'omit' ? 401 : 200));
  assert.equal((await nodeFetch('/a')).status, 200);
  assert.equal((await nodeFetch('/b')).status, 200);
  assert.deepEqual(asked, ['/a omit', '/a own', '/b own']);
});

test('several at once behind a sign-in: every one is answered', async () => {
  const { nodeFetch } = await node((c) => (c === 'omit' ? 401 : 200));
  const all = await Promise.all(['/a', '/b', '/c'].map((p) => nodeFetch(p)));
  assert.deepEqual(
    all.map((r) => r.status),
    [200, 200, 200]
  );
});

test('refused either way: that is the answer, asked twice only once', async () => {
  const { asked, nodeFetch } = await node(() => 403);
  assert.equal((await nodeFetch('/a')).status, 403);
  assert.equal((await nodeFetch('/b')).status, 403);
  assert.deepEqual(asked, ['/a omit', '/a own', '/b omit']);
});
