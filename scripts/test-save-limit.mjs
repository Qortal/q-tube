// How long Q-Tube waits for the host's answer (src/qt/lib/core.ts, qr): a file the host fetches
// itself can take it many hours, more than the one a save gets by default.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-save-limit.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import ts from 'typescript';

// The module is compiled as it loads: Node alone does not take all of its TypeScript.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/lib/core.ts')) return next(url, context);
    const { source } = next(url, { ...context, format: 'module-typescript' });
    const { outputText } = ts.transpileModule(String(source), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
globalThis.window = { addEventListener() {}, removeEventListener() {} };
const { qr } = await import('../src/qt/lib/core.ts');

const HOUR = 3600_000;
const location = { service: 'VIDEO', name: 'Channel', identifier: 'movie' };
const byLocation = { action: 'SAVE_FILE', filename: 'Movie.mp4', location };
let asked = [];
const host = (withTimeout) => {
  asked = [];
  globalThis.qortalRequest = async (req) => void asked.push([req.action, null]);
  if (withTimeout) globalThis.qortalRequestWithTimeout = async (req, ms) => void asked.push([req.action, ms]);
};
afterEach(() => {
  delete globalThis.qortalRequest;
  delete globalThis.qortalRequestWithTimeout;
});

test('a file the host fetches itself has more than a day', async () => {
  host(true);
  await qr(byLocation);
  const [[action, ms]] = asked;
  assert.equal(action, 'SAVE_FILE');
  assert.ok(ms > 36 * HOUR, String(ms));
  // More than a timer can hold would be over at once.
  assert.ok(ms < 2 ** 31, String(ms));
});

test('everything else is asked as always', async () => {
  host(true);
  await qr({ action: 'SAVE_FILE', filename: 'Movie.srt', blob: new Blob(['1']) });
  await qr({ action: 'GET_USER_ACCOUNT' });
  assert.deepEqual(asked, [
    ['SAVE_FILE', null],
    ['GET_USER_ACCOUNT', null],
  ]);
});

test('a host without a limit of our own is asked all the same', async () => {
  host(false);
  await qr(byLocation);
  assert.deepEqual(asked, [['SAVE_FILE', null]]);
});
