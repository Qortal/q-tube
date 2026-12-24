// Reading a file that carries on when the connection breaks (src/qt/lib/steadyRead.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-steady-read.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FileChanged, steadyBody } from '../src/qt/lib/steadyRead.ts';

const FILE = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** A body that sends `bytes` in small parts; `then`: what comes after them. */
function bodyOf(bytes, then = 'end', signal) {
  let at = 0;
  return new ReadableStream({
    start(c) {
      signal?.addEventListener('abort', () => {
        try {
          c.error(new DOMException('Aborted', 'AbortError'));
        } catch {
          /* over */
        }
      });
    },
    pull(c) {
      if (at < bytes.length) {
        c.enqueue(bytes.slice(at, at + 64));
        at += 64;
        return;
      }
      if (then === 'end') return c.close();
      if (then === 'break') return c.error(new TypeError('network error'));
      return new Promise(() => {}); // 'hang': nothing more, and no word of it
    },
  });
}

/**
 * A node with the file. `plan`: one entry for each request in turn: how many bytes it sends before
 * `then`, 'offline' (the request fails), or a status; after the plan it sends the rest.
 */
function node(plan = [], { file = () => FILE, ranges = true } = {}) {
  const asked = [];
  const get = async (url, { headers, signal }) => {
    const from = Number(/bytes=(\d+)-/.exec(headers.Range)[1]);
    asked.push(from);
    const step = plan.shift();
    if (step === 'offline') throw new TypeError('Failed to fetch');
    if (typeof step === 'number') return new Response('no', { status: step });
    const whole = file();
    const rest = ranges ? whole.slice(from) : whole;
    const part = step ? rest.slice(0, step.send) : rest;
    return new Response(bodyOf(part, step ? step.then : 'end', signal), {
      status: ranges ? 206 : 200,
      headers: ranges ? { 'content-range': `bytes ${from}-${whole.length - 1}/${whole.length}` } : { 'content-length': String(whole.length) },
    });
  };
  return { get, asked };
}

const read = async (body) => {
  const parts = [];
  const r = body.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return Uint8Array.from(parts);
    parts.push(...value);
  }
};

const start = (n, over = {}) => {
  const held = [];
  let ready = 0;
  const waits = [];
  return {
    held,
    waits,
    ready: () => ready,
    open: () =>
      steadyBody({
        url: '/x',
        size: FILE.length,
        fetch: n.get,
        ready: async () => void (ready += 1),
        wait: async (ms) => void waits.push(ms),
        onHold: (h) => held.push(h),
        stallMs: 60,
        ...over,
      }),
  };
};

test('a file read in one go: one request, no waiting', async () => {
  const n = node();
  const s = start(n);
  const { body, total } = await s.open();
  assert.equal(total, 1000);
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0]);
  assert.deepEqual(s.held, []);
  assert.equal(s.ready(), 0);
});

test('a break in the middle: goes on from the byte it had reached, nothing twice', async () => {
  const n = node([{ send: 300, then: 'break' }]);
  const s = start(n);
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 300]);
  assert.deepEqual(s.held, [true, false]);
  assert.equal(s.ready(), 1);
});

test('offline for a while, and two breaks: it keeps trying until it is back', async () => {
  const n = node([{ send: 128, then: 'break' }, 'offline', 'offline', 'offline', { send: 500, then: 'break' }, 502]);
  const s = start(n);
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 128, 128, 128, 128, 628, 628]);
  assert.deepEqual(s.held, [true, false, true, false]);
  assert.equal(s.waits.length, 6);
});

test('offline from the start: it begins once the node answers', async () => {
  const n = node(['offline', 'offline']);
  const s = start(n);
  const { body, total } = await s.open();
  assert.equal(total, 1000);
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(s.held, [true, false]);
});

test('a connection that goes quiet without breaking counts as gone', async () => {
  const n = node([{ send: 200, then: 'hang' }]);
  const s = start(n);
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 200]);
});

test('a body that ends early goes on; a node that sends a range in parts is not held', async () => {
  const n = node([
    { send: 400, then: 'end' },
    { send: 400, then: 'end' },
  ]);
  const s = start(n);
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 400, 800]);
  assert.deepEqual(s.held, []);
  assert.equal(s.waits.length, 0);
});

test('a node that always sends the whole file: what was read is left out', async () => {
  const n = node([{ send: 700, then: 'break' }], { ranges: false });
  const s = start(n);
  const { body, total } = await s.open();
  assert.equal(total, 1000);
  assert.deepEqual(await read(body), FILE);
});

test('from the middle: only the rest', async () => {
  const n = node([{ send: 50, then: 'break' }]);
  const s = start(n, { from: 600 });
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE.slice(600));
  assert.deepEqual(n.asked, [600, 650]);
});

test('published again meanwhile: it stops instead of joining two files', async () => {
  let file = FILE;
  const n = node([{ send: 300, then: 'break' }], { file: () => file });
  const s = start(n);
  const { body } = await s.open();
  const r = body.getReader();
  await r.read();
  file = new Uint8Array(1200);
  await assert.rejects(async () => {
    for (;;) if ((await r.read()).done) return;
  }, FileChanged);
});

/** What a node names while it unpacks the file: the sizes in turn, then the whole of it. */
const unpacking = (...sizes) => () => FILE.slice(0, sizes.length ? sizes.shift() : FILE.length);

test('a node that is still unpacking the file: read only once it has all of it', async () => {
  const n = node([], { file: unpacking(300, 600) });
  const s = start(n);
  const { body, total } = await s.open();
  assert.equal(total, 1000);
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 0, 0]);
  assert.deepEqual(s.held, []);
});

test('a listing without a size: the one that stands still counts', async () => {
  const n = node([], { file: unpacking(300, 600) });
  const s = start(n, { size: undefined });
  const { body, total } = await s.open();
  assert.equal(total, 1000);
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 0, 0, 0, 0]);
});

test('a listing with a wrong size costs two more answers, no more', async () => {
  const n = node();
  const s = start(n, { size: 999 });
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 0, 0]);
});

test('after a break the node unpacks the file again: it waits and goes on from where it was', async () => {
  const n = node([{ send: 300, then: 'break' }], { file: unpacking(1000, 100, 200, 400, 900) });
  const s = start(n);
  const { body } = await s.open();
  assert.deepEqual(await read(body), FILE);
  assert.deepEqual(n.asked, [0, 300, 300, 300, 300, 300]);
  assert.deepEqual(s.held, [true, false]);
});

test('published again and smaller: it stops once the new size stands still', async () => {
  const n = node([{ send: 300, then: 'break' }], { file: unpacking(1000, 700, 700) });
  const s = start(n);
  const { body } = await s.open();
  await assert.rejects(read(body), FileChanged);
  assert.deepEqual(n.asked, [0, 300, 300]);
});

test('two nodes in turn, one without the whole file: given up after a while', async () => {
  let k = 0;
  const n = node([], { file: () => FILE.slice(0, k++ % 2 ? 400 : 800) });
  const s = start(n);
  await assert.rejects(s.open(), /could not send the rest/);
  assert.equal(n.asked.length, 24);
});

test('cancelled while it waits for the whole file: nothing is asked any more', async () => {
  const ctl = new AbortController();
  const n = node([], { file: unpacking(300, 600) });
  const s = start(n, {
    signal: ctl.signal,
    wait: async () => {
      ctl.abort();
      throw new DOMException('Aborted', 'AbortError');
    },
  });
  await assert.rejects(s.open(), { name: 'AbortError' });
  assert.deepEqual(n.asked, [0]);
});

test('the node says it has the file but never sends it: given up after a while', async () => {
  const n = node(Array(40).fill(500));
  const s = start(n);
  await assert.rejects(s.open(), /could not send the rest/);
  assert.equal(n.asked.length, 12);
});

test('answers that bring no byte at all: given up after a while, not asked for ever', async () => {
  const n = node(Array(40).fill({ send: 0, then: 'break' }));
  const s = start(n);
  const { body } = await s.open();
  await assert.rejects(read(body), /could not send the rest/);
  assert.equal(n.asked.length, 12);
});

test('a file that cannot be had any more ends it', async () => {
  const gone = Object.assign(new Error('This video is not on the network.'), { final: true });
  const n = node([{ send: 100, then: 'break' }]);
  const s = start(n, {
    ready: async () => {
      throw gone;
    },
  });
  const { body } = await s.open();
  await assert.rejects(read(body), /not on the network/);
});

test('cancelled while it waits for the connection', async () => {
  const ctl = new AbortController();
  const n = node([{ send: 100, then: 'break' }, 'offline', 'offline', 'offline']);
  let waits = 0;
  const s = start(n, {
    signal: ctl.signal,
    wait: async () => {
      if (++waits === 2) ctl.abort();
    },
  });
  const { body } = await s.open();
  await assert.rejects(read(body), { name: 'AbortError' });
  assert.ok(n.asked.length <= 3);
});
