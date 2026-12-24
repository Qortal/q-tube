// Checks how a publish is split into Hub requests: each video file in the same request as its
// listing and subtitles (one confirmation), the playlist last, at most 20 resources a request, and
// two steps on a public node that may refuse a file; and what Hub's answers leave (listings without
// their file, a Stop in GO, when leaving asks first). A fake qortalRequest records what Hub would
// be asked and answers; nothing is published.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-publish-requests.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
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

// What the modules touch of a browser as they load.
const stored = new Map();
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} } };
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
globalThis.DOMParser = class {
  parseFromString(html) {
    return { body: { textContent: html.replace(/<[^>]*>/g, ' ') } };
  }
};

// Hub: records each request's resources; `answers` says what to answer, in turn (none: went through).
const asked = [];
let answers = [];
globalThis.qortalRequest = async (req) => {
  assert.equal(req.action, 'PUBLISH_MULTIPLE_QDN_RESOURCES');
  asked.push(req.resources);
  const answer = answers.shift();
  if (typeof answer === 'function') return answer(req.resources);
  return answer ?? true;
};
const hub = (...next) => {
  asked.length = 0;
  answers = next;
};
/** Hub went on after these failed (its answer to a request that did not fully go through). */
const failing =
  (...which) =>
  (resources) => ({
    message: 'Some resources failed',
    error: {
      unsuccessfulPublishes: resources.filter((r) => which.some((w) => w(r))).map((r) => ({ reason: 'Not enough space', identifier: r.identifier, service: r.service, name: r.name })),
    },
  });

const at = (p) => pathToFileURL(root + p).href;
const V = await import(at('src/qt/lib/publishVideo.ts'));
const S = await import(at('src/qt/components/publish/sendState.ts'));
const T = await import(at('src/qt/lib/publishTitle.ts'));
const { subtitleResource } = await import(at('src/qt/lib/subtitles/publish.ts'));
const { addSubtitles } = await import(at('src/qt/lib/subtitles/titlePlan.ts'));

const NAME = 'Tester';
const COVER = 'data:image/webp;base64,AAAA';
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n';
const file = (name, size = 1000) => new File([new Uint8Array(size)], name, { type: 'video/mp4' });
const keyOf = V.resourceKey;
const services = (r) => r.map((x) => x.service);

/**
 * A Q-Tube video plan with fixed random parts (`playlist`: true for a new one, or a PlaylistChoice;
 * `tag`: in the identifiers, for a test whose QDN searches must not share an earlier test's answer).
 */
function videoPlan(count, { playlist = true, size = 1000, watchNext, tag = '', filed = { category: 1, subcategory: null } } = {}) {
  let n = 0;
  const id = () => `id${String(n++).padStart(4, '0')}`;
  const inputs = Array.from({ length: count }, (_, i) => ({
    file: file(`clip${i + 1}.mp4`, size),
    title: `Clip ${i + 1}`,
    description: 'A clip',
    cover: COVER,
    extracts: [],
    duration: 10,
    keys: V.newVideoKeys(`Clip ${i + 1}`, () => `${tag}v${i + 1}`, () => `c${i + 1}`),
  }));
  watchNext?.(inputs);
  return V.buildPlan({
    name: NAME,
    videos: inputs,
    ...filed,
    playlist: playlist === true ? { kind: 'new', title: 'My list', description: 'Clips', cover: COVER } : playlist || { kind: 'none' },
    randomId: id,
    randomCode: id,
  });
}

function subDraft(target, tag, rand) {
  return {
    id: rand,
    rand,
    sourceName: `${tag}.vtt`,
    bytes: new TextEncoder().encode(VTT),
    text: VTT,
    format: 'vtt',
    cues: [],
    encoding: 'utf-8',
    candidates: [],
    tag,
    tagFrom: 'user',
    kind: 'subtitles',
    label: '',
    removeAds: false,
    target,
  };
}

/**
 * What PublishFlow.run does in one confirmation per request, without the window: each request of
 * requestsAtOnce as asSent makes it, sent, and Hub's answer read by afterRequest. Stops where the
 * window stops.
 */
async function publishAtOnce(send) {
  const requests = S.requestsAtOnce(send);
  for (const [i, planned] of requests.entries()) {
    const { batch, listed } = S.asSent(send, planned, requests.slice(0, i));
    const keys = batch.map(keyOf);
    send = { ...send, sending: true, statuses: S.omit(send.statuses, keys), failed: S.omit(send.failed, keys) };
    const outcome = await V.publishResources(batch, () => {});
    const after = S.afterRequest(send, keys, outcome, listed.map((v) => v.metadataId));
    send = after.send;
    if (after.end !== 'next') return { send, end: after };
  }
  return { send, end: null };
}

// ---------------------------------------------------------------- the Video window

test('one video, two subtitles and a new playlist: one request, file before listing', async () => {
  const plan = videoPlan(1);
  const v = plan.videos[0];
  v.subtitles = [
    await subtitleResource(subDraft(v.video.file, 'en', 'aaaaaaaaaaaaaaa'), { name: NAME, video: v.video }),
    await subtitleResource(subDraft(v.video.file, 'de', 'bbbbbbbbbbbbbbb'), { name: NAME, video: v.video }),
  ];
  const send = S.newSendState(plan);
  assert.equal(S.needsTwoSteps(send, false), false);
  hub();
  const { send: after, end } = await publishAtOnce(send);
  assert.equal(end, null);
  assert.equal(asked.length, 1);
  assert.deepEqual(services(asked[0]), ['VIDEO', 'DOCUMENT', 'FILE', 'FILE', 'PLAYLIST']);
  // The same resources the two steps sent: only the grouping changed.
  assert.deepEqual(asked[0].slice(0, 4), [v.video, v.document, ...v.subtitles]);
  assert.deepEqual(asked[0][4], V.playlistResource(plan, plan.videos));
  const sum = S.summaryOf(after);
  assert.equal(sum.complete, true);
  assert.deepEqual(after.listedInPlaylist, [v.metadataId]);
  assert.deepEqual(S.requestsAtOnce(after), []);
});

test('twelve videos and a playlist: two requests of at most 20, each file with its listing', async () => {
  const plan = videoPlan(12);
  hub();
  const { send } = await publishAtOnce(S.newSendState(plan));
  assert.equal(asked.length, 2);
  assert.ok(asked.every((r) => r.length <= V.PER_REQUEST));
  assert.deepEqual(asked.map((r) => r.length), [20, 5]);
  for (const v of plan.videos) {
    const i = asked.findIndex((r) => r.some((x) => keyOf(x) === keyOf(v.video)));
    const keys = asked[i].map(keyOf);
    assert.equal(keys.indexOf(keyOf(v.document)), keys.indexOf(keyOf(v.video)) + 1, `${v.title}: listing right after its file`);
  }
  const last = asked.at(-1);
  assert.equal(last.at(-1).service, 'PLAYLIST');
  assert.ok(asked.slice(0, -1).every((r) => r.every((x) => x.service !== 'PLAYLIST')));
  assert.equal(S.summaryOf(send).complete, true);
  assert.deepEqual(send.listedInPlaylist, plan.videos.map((v) => v.metadataId));
});

test('a file that does not go through: its listing stays, and Try again sends just the file', async () => {
  const plan = videoPlan(2);
  const lost = plan.videos[1];
  hub(failing((r) => r.service === 'VIDEO' && r.identifier === lost.identifier));
  const first = await publishAtOnce(S.newSendState(plan));
  assert.equal(asked.length, 1);
  assert.deepEqual(services(asked[0]), ['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'PLAYLIST']);
  const sum = S.summaryOf(first.send);
  assert.equal(sum.complete, false);
  assert.deepEqual(sum.orphans.map((v) => v.title), ['Clip 2']);
  assert.equal(sum.playlistWaits, 1);
  // The playlist names it already: only the file is missing.
  const retry = S.requestsAtOnce(first.send);
  assert.deepEqual(retry, [[lost.video]]);
  hub();
  const second = await publishAtOnce(first.send);
  assert.deepEqual(asked.map(services), [['VIDEO']]);
  assert.equal(S.summaryOf(second.send).complete, true);
});

test('a listing that does not go through: left out of the playlist and of watch-next picks after it', async () => {
  let ref;
  const plan = videoPlan(12, {
    watchNext: (inputs) => {
      ref = `${inputs[2].keys.identifier}_metadata`;
      inputs[11].watchNext = [{ service: 'DOCUMENT', name: NAME, identifier: ref }];
    },
  });
  const lost = plan.videos[2];
  hub(failing((r) => r.service === 'DOCUMENT' && r.identifier === lost.metadataId));
  const { send } = await publishAtOnce(S.newSendState(plan));
  assert.equal(asked.length, 2);
  const second = asked[1];
  const playlist = JSON.parse(Buffer.from(second.at(-1).data64, 'base64').toString());
  assert.equal(playlist.videos.length, 11);
  assert.ok(!playlist.videos.some((e) => e.identifier === lost.metadataId));
  const listing = second.find((r) => r.identifier === plan.videos[11].metadataId);
  assert.equal(JSON.parse(Buffer.from(listing.data64, 'base64').toString()).watchNext, undefined);
  // Its file went through: Try again sends the listing, and the playlist with it.
  assert.equal(S.summaryOf(send).complete, false);
  assert.deepEqual(S.requestsAtOnce(send).map(services), [['DOCUMENT', 'PLAYLIST']]);
});

test('a public node and a file over its limit: two steps, files first', async () => {
  const big = videoPlan(2, { size: V.PUBLIC_NODE_FILE_LIMIT + 1 });
  assert.equal(S.needsTwoSteps(S.newSendState(big), true), true);
  assert.equal(S.needsTwoSteps(S.newSendState(big), false), false);
  assert.equal(S.needsTwoSteps(S.newSendState(videoPlan(2)), true), false);

  let send = S.newSendState(big);
  const files = S.fileRequests(send);
  assert.deepEqual(files.map(services), [['VIDEO', 'VIDEO']]);
  hub(failing((r) => r.identifier === big.videos[1].identifier));
  const out = await V.publishResources(files[0], () => {});
  send = S.afterRequest(send, files[0].map(keyOf), out, []).send;
  assert.equal(S.playlistDue(send), true);
  const listings = S.listingRequests(send, true);
  // Only the listing of the file that went through, and the playlist naming just it.
  assert.deepEqual(listings.map(services), [['DOCUMENT', 'PLAYLIST']]);
  assert.equal(listings[0][0].identifier, big.videos[0].metadataId);
  assert.equal(JSON.parse(Buffer.from(listings[0][1].data64, 'base64').toString()).videos.length, 1);
});

test('declined in Hub, or refused whole: nothing counts', async () => {
  const plan = videoPlan(1);
  hub(() => {
    throw new Error('User declined request');
  });
  const declined = await publishAtOnce(S.newSendState(plan));
  assert.equal(declined.end.end, 'cancelled');
  assert.equal(S.summaryOf(declined.send).uploaded.length, 0);
  hub(() => ({ error: 'Insufficient balance' }));
  const refused = await publishAtOnce(S.newSendState(plan));
  assert.equal(refused.end.end, 'stopped');
  assert.equal(refused.end.refused, true);
});

/** GO's answer to a Stop: the resource in flight is named, what went before it is not (GO deleted its data). */
const stoppedAt =
  (which) =>
  (resources) => ({
    message: 'Publish cancelled',
    error: {
      cancelled: true,
      unsuccessfulPublishes: resources.filter(which).map((r) => ({ reason: 'Publish cancelled', identifier: r.identifier, service: r.service, name: r.name })),
    },
  });

test('a Stop in GO after some resources went through: not "nothing was published", and Try again resends them', async () => {
  const plan = videoPlan(2);
  const [one, two] = plan.videos;
  hub(stoppedAt((r) => r.service === 'VIDEO' && r.identifier === two.identifier));
  const first = await publishAtOnce(S.newSendState(plan));
  assert.equal(first.end.end, 'cancelled');
  // The first video and its listing went through before the Stop: on chain, their data deleted.
  assert.deepEqual(first.end.taken, [keyOf(one.video), keyOf(one.document)]);
  assert.deepEqual(first.send.takenBack, first.end.taken);
  for (const k of first.end.taken) assert.ok(first.send.staleUntil[k] > 0);
  const sum = S.summaryOf(first.send);
  // Its listing shows on Q-Tube and does not open: leaving asks.
  assert.deepEqual(sum.stopped, [keyOf(one.document)]);
  assert.equal(S.leavesUnfinished(first.send), true);
  assert.equal(sum.uploaded.length, 0);
  // Everything is sent again.
  assert.deepEqual(S.requestsAtOnce(first.send).map(services), [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'PLAYLIST']]);
  hub();
  const second = await publishAtOnce(first.send);
  assert.equal(S.summaryOf(second.send).complete, true);
  assert.deepEqual(S.summaryOf(second.send).stopped, []);
});

test('a Stop on the first resource, or between resources after Hub reported one done', async () => {
  const plan = videoPlan(1);
  const v = plan.videos[0];
  hub(stoppedAt((r) => r.service === 'VIDEO'));
  const atFirst = await publishAtOnce(S.newSendState(plan));
  assert.equal(atFirst.end.end, 'cancelled');
  assert.deepEqual(atFirst.end.taken, []);
  assert.equal(atFirst.send.takenBack, undefined);
  // GO stops between two resources and names none: what Hub reported done went through.
  const keys = [v.video, v.document, ...(plan.playlist ? [V.playlistResource(plan, plan.videos)] : [])].map(keyOf);
  const reported = { ...S.newSendState(plan), statuses: S.processed([keys[0]]) };
  const out = { ok: false, cancelled: true, timedOut: false, message: 'Publish cancelled', failed: {} };
  const after = S.afterRequest(reported, keys, out, [], 1000);
  assert.deepEqual(after.taken, [keys[0]]);
  assert.deepEqual(after.send.staleUntil, { [keys[0]]: 1000 });
  // A video file alone shows nowhere: nothing to warn about when leaving.
  assert.deepEqual(S.summaryOf(after.send).stopped, []);
  assert.equal(S.leavesUnfinished(after.send), false);
  assert.deepEqual(V.sentBeforeStop(['a', 'b', 'c'], { c: 'x' }, () => false), ['a', 'b']);
  assert.deepEqual(V.sentBeforeStop(['a', 'b', 'c'], { a: 'x' }, () => false), []);
});

test('a video whose file and listing both fail with the playlist: the playlist waits for it', async () => {
  const plan = videoPlan(2);
  const lost = plan.videos[1];
  hub(failing((r) => r.identifier === lost.identifier || r.identifier === lost.metadataId));
  const { send } = await publishAtOnce(S.newSendState(plan));
  const sum = S.summaryOf(send);
  // Nothing unlisted, no orphan: only playlistWaits tells that its entry leads nowhere.
  assert.equal(sum.unlisted.length, 0);
  assert.equal(sum.orphans.length, 0);
  assert.equal(sum.playlistUp, true);
  assert.equal(sum.playlistWaits, 1);
  assert.equal(sum.complete, false);
  // Leaving asks first.
  assert.equal(S.leavesUnfinished(send), true);
  hub();
  const again = await publishAtOnce(send);
  assert.deepEqual(asked.map(services), [['VIDEO', 'DOCUMENT']]);
  assert.equal(S.summaryOf(again.send).complete, true);
  assert.equal(S.leavesUnfinished(again.send), false);
});

test('a listing removed after its file failed: its playlist entry still makes leaving ask', async () => {
  const plan = videoPlan(1);
  const v = plan.videos[0];
  hub(failing((r) => r.service === 'VIDEO'));
  const { send } = await publishAtOnce(S.newSendState(plan));
  assert.equal(S.leavesUnfinished(send), true);
  // What "Remove the listing" leaves: the listing marked removed, the playlist untouched.
  const dk = keyOf(v.document);
  const removed = { ...send, statuses: S.omit(send.statuses, [dk]), failed: { ...send.failed, [dk]: S.LISTING_REMOVED } };
  const sum = S.summaryOf(removed);
  assert.equal(sum.orphans.length, 0);
  assert.equal(sum.playlistWaits, 1);
  assert.equal(S.leavesUnfinished(removed), true);
  // Without a playlist, nothing is left to finish.
  const alone = videoPlan(1, { playlist: false });
  hub(failing((r) => r.service === 'VIDEO'));
  const solo = (await publishAtOnce(S.newSendState(alone))).send;
  const dk2 = keyOf(alone.videos[0].document);
  assert.equal(S.leavesUnfinished({ ...solo, statuses: S.omit(solo.statuses, [dk2]), failed: { ...solo.failed, [dk2]: S.LISTING_REMOVED } }), false);
});

test('the subtitles of a video whose file did not go through count as published', async () => {
  const plan = videoPlan(1);
  const v = plan.videos[0];
  v.subtitles = [
    await subtitleResource(subDraft(v.video.file, 'en', 'eeeeeeeeeeeeeee'), { name: NAME, video: v.video }),
    await subtitleResource(subDraft(v.video.file, 'de', 'fffffffffffffff'), { name: NAME, video: v.video }),
  ];
  hub(failing((r) => r.service === 'VIDEO'));
  const { send } = await publishAtOnce(S.newSendState(plan));
  const sum = S.summaryOf(send);
  assert.deepEqual(sum.orphans.map((x) => x.title), ['Clip 1']);
  assert.deepEqual(sum.subs, { sent: 2, total: 2 });
  assert.deepEqual(S.requestsAtOnce(send), [[v.video]]);
});

test('a found row older than a removal or a Stop is not this publish', async () => {
  const plan = videoPlan(1);
  const v = plan.videos[0];
  const realFetch = globalThis.fetch;
  const { setTimeout: st, clearTimeout: ct } = globalThis.window;
  globalThis.window.setTimeout = setTimeout;
  globalThis.window.clearTimeout = clearTimeout;
  // The node lists both, published at 5000 (nothing is fetched).
  globalThis.fetch = async (url) => {
    const id = new URL(url, 'http://node').searchParams.get('identifier');
    return new Response(JSON.stringify([{ name: NAME, service: 'X', identifier: id, size: 1, created: 4000, updated: 5000 }]));
  };
  try {
    const both = [v.video, v.document];
    assert.deepEqual([...(await V.alreadyOnQdn(both)).found].sort(), both.map(keyOf).sort());
    // Removed (placeholders) at 6000: the rows are the placeholders, not a new publish.
    assert.deepEqual([...(await V.alreadyOnQdn(both, { [keyOf(v.video)]: 6000, [keyOf(v.document)]: 6000 })).found], []);
    // A publish after a removal at 4500 is newer: found.
    assert.deepEqual([...(await V.alreadyOnQdn([v.video], { [keyOf(v.video)]: 4500 })).found], [keyOf(v.video)]);
  } finally {
    globalThis.fetch = realFetch;
    globalThis.window.setTimeout = st;
    globalThis.window.clearTimeout = ct;
  }
});

/** Answers the node's QDN search from `rows` (by identifier); `fail`: answers 503. Nothing is fetched. */
async function withNode(rows, job, { fail = () => false } = {}) {
  const realFetch = globalThis.fetch;
  const { setTimeout: st, clearTimeout: ct } = globalThis.window;
  globalThis.window.setTimeout = setTimeout;
  globalThis.window.clearTimeout = clearTimeout;
  globalThis.fetch = async (url) => {
    const id = new URL(url, 'http://node').searchParams.get('identifier');
    if (fail(id)) return new Response('busy', { status: 503 });
    return new Response(JSON.stringify(rows(id) ?? []));
  };
  try {
    return await job();
  } finally {
    globalThis.fetch = realFetch;
    globalThis.window.setTimeout = st;
    globalThis.window.clearTimeout = ct;
  }
}

test('Check again when the node cannot be asked: unknown, not "not there", so nothing is sent twice', async () => {
  const v = { service: 'VIDEO', name: NAME, identifier: 'qtube_vid_check_unknown' };
  const d = { service: 'DOCUMENT', name: NAME, identifier: 'qtube_vid_check_unknown_metadata' };
  const out = await withNode(
    (id) => [{ name: NAME, service: 'X', identifier: id, size: 1, created: 5000 }],
    () => V.alreadyOnQdn([v, d]),
    { fail: (id) => id === v.identifier }
  );
  assert.deepEqual([...out.found], [keyOf(d)]);
  assert.deepEqual(out.unknown, [keyOf(v)]);
});

test('an existing playlist goes in its own request after the files, read again then', async () => {
  const doc = { title: 'Old list', description: 'Earlier', videos: [{ identifier: 'qtube_vid_old_metadata', service: 'DOCUMENT', name: 'Someone' }] };
  const plan = videoPlan(2, { playlist: { kind: 'existing', identifier: 'qtube_playlist_old', doc } });
  const send = S.newSendState(plan);
  assert.deepEqual(S.requestsAtOnce(send).map(services), [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT'], ['PLAYLIST']]);
  // An entry added from elsewhere while the files were sent: the read before the playlist's request keeps it.
  V.refreshPlaylist(plan, { ...doc, videos: [...doc.videos, { identifier: 'qtube_vid_added_metadata', service: 'DOCUMENT', name: 'Someone' }] });
  hub();
  const { send: after } = await publishAtOnce(send);
  assert.deepEqual(asked.map(services), [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT'], ['PLAYLIST']]);
  const listed = JSON.parse(Buffer.from(asked[1][0].data64, 'base64').toString()).videos.map((e) => e.identifier);
  assert.deepEqual(listed, ['qtube_vid_old_metadata', 'qtube_vid_added_metadata', ...plan.videos.map((v) => v.metadataId)]);
  assert.equal(S.summaryOf(after).complete, true);
  // A new playlist still goes with the files: one confirmation.
  assert.deepEqual(S.requestsAtOnce(S.newSendState(videoPlan(2))).map(services), [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'PLAYLIST']]);
  // An existing playlist's listing whose file failed: the playlist's request leaves out nothing it can list.
  const lost = plan.videos[1];
  hub(failing((r) => r.identifier === lost.metadataId));
  const partly = await publishAtOnce(S.newSendState(plan));
  const second = JSON.parse(Buffer.from(asked[1][0].data64, 'base64').toString()).videos.map((e) => e.identifier);
  assert.ok(!second.includes(lost.metadataId));
  assert.equal(S.summaryOf(partly.send).complete, false);
});

/** A publish of one video whose file failed and its listing went through (an orphan). */
async function withOrphan() {
  const plan = videoPlan(1, { playlist: false });
  const v = plan.videos[0];
  hub(failing((r) => r.service === 'VIDEO'));
  const { send } = await publishAtOnce(S.newSendState(plan));
  assert.deepEqual(S.summaryOf(send).orphans, [v]);
  return { plan, v, send };
}
const placeholderOutcome = (failed = {}, extra = {}) => ({ ok: false, cancelled: false, timedOut: false, message: 'Some resources failed', failed, ...extra });

test('"Remove the listing": only the listing placeholder going through still makes Try again send the listing', async () => {
  const { v, send } = await withOrphan();
  const dk = keyOf(v.document);
  const fk = keyOf(v.video);
  // Went through: the listing anew with its file.
  const ok = S.afterRemoval(send, v, { ok: true }, () => true, 7000);
  assert.equal(ok.removed, true);
  assert.equal(ok.send.failed[dk], S.LISTING_REMOVED);
  assert.deepEqual(ok.send.staleUntil, { [dk]: 7000, [fk]: 7000 });
  assert.deepEqual(S.requestsAtOnce(ok.send).map(services), [['VIDEO', 'DOCUMENT']]);
  // The listing's placeholder went through, the file's did not (a node error, the 26th unconfirmed
  // transaction): the listing on QDN is the placeholder, so it is sent again with the file.
  const docOnly = S.afterRemoval(send, v, placeholderOutcome({ [fk]: 'Not enough space' }), (k) => k === dk, 7000);
  assert.equal(docOnly.removed, true);
  assert.deepEqual(S.summaryOf(docOnly.send).orphans, []);
  assert.deepEqual(S.requestsAtOnce(docOnly.send).map(services), [['VIDEO', 'DOCUMENT']]);
  hub();
  const again = await publishAtOnce(docOnly.send);
  assert.deepEqual(asked.map(services), [['VIDEO', 'DOCUMENT']]);
  assert.equal(S.summaryOf(again.send).complete, true);
  // Stopped in GO after the listing's placeholder: the same.
  const stopped = S.afterRemoval(send, v, placeholderOutcome({ [fk]: 'Publish cancelled' }, { cancelled: true }), () => false, 7000);
  assert.equal(stopped.removed, true);
  assert.deepEqual(S.requestsAtOnce(stopped.send).map(services), [['VIDEO', 'DOCUMENT']]);
});

test('"Remove the listing": only the file placeholder going through keeps the listing, and Check again ignores the placeholder', async () => {
  const { v, send } = await withOrphan();
  const dk = keyOf(v.document);
  const fk = keyOf(v.video);
  const fileOnly = S.afterRemoval(send, v, placeholderOutcome({ [dk]: 'Not enough space' }), (k) => k === fk, 7000);
  assert.equal(fileOnly.removed, false);
  // Still a listing without its file: Remove and Try again stay.
  assert.deepEqual(S.summaryOf(fileOnly.send).orphans, [v]);
  assert.deepEqual(fileOnly.send.staleUntil, { [fk]: 7000 });
  // Hub does not answer for the file sent again: the file's placeholder row is not that file.
  const rows = (id) => [{ name: NAME, service: 'VIDEO', identifier: id, size: 1, created: 6990 }];
  const check = await withNode(rows, () => V.alreadyOnQdn([v.video], fileOnly.send.staleUntil));
  assert.deepEqual([...check.found], []);
  // Declined in Hub: nothing changes.
  const declined = S.afterRemoval(send, v, placeholderOutcome({}, { cancelled: true, message: 'User declined request' }), () => false, 7000);
  assert.equal(declined.removed, false);
  assert.deepEqual(declined.send.statuses, send.statuses);
  assert.deepEqual(declined.send.staleUntil, {});
  // No answer in time: either may have gone through, so the listing is published anew with the file.
  const late = S.afterRemoval(send, v, placeholderOutcome({}, { timedOut: true, message: 'Request timed out' }), () => false, 7000);
  assert.equal(late.removed, false);
  assert.equal(late.unsure, true);
  assert.equal(late.send.failed[dk], S.REMOVAL_UNSURE);
  assert.deepEqual(late.send.staleUntil, { [dk]: 7000, [fk]: 7000 });
  assert.deepEqual(S.requestsAtOnce(late.send).map(services), [['VIDEO', 'DOCUMENT']]);
});

test('"Remove the listing" with the device clock ahead of the node: Check again still finds the listing sent again', async () => {
  const plan = videoPlan(1, { playlist: false, tag: 'clock' });
  const v = plan.videos[0];
  const dk = keyOf(v.document);
  const fk = keyOf(v.video);
  hub(failing((r) => r.service === 'VIDEO'));
  const { send } = await publishAtOnce(S.newSendState(plan));
  // Removed at 10000 by the device's clock, which is 5 s ahead: the node stamps the placeholders 5000.
  const removed = S.afterRemoval(send, v, { ok: true }, () => true, 10_000).send;
  assert.deepEqual(removed.staleUntil, { [dk]: 10_000, [fk]: 10_000 });
  // Try again reads what QDN lists right before it sends: the placeholders, so their time is the cut-off.
  const placeholders = (id) => [{ name: NAME, service: 'X', identifier: id, size: 1, created: 5000 }];
  const read = await withNode(placeholders, async () =>
    Object.fromEntries(await Promise.all([v.video, v.document].map(async (r) => [keyOf(r), await V.listedVersion(r)])))
  );
  assert.deepEqual(read, { [fk]: { at: 5000, size: 1 }, [dk]: { at: 5000, size: 1 } });
  const cut = S.staleAfterReading(removed, read);
  assert.deepEqual(cut, { [dk]: 5000, [fk]: 5000 });
  // Hub does not answer in time; the node stamped that publish 6000: found, so not sent twice. The
  // device's time as the cut-off would have missed it.
  const sent = (id) => [{ name: NAME, service: 'X', identifier: id, size: 5000, created: 5000, updated: 6000 }];
  const check = await withNode(sent, () => V.alreadyOnQdn([v.video, v.document], cut));
  assert.deepEqual([...check.found].sort(), [dk, fk].sort());
  assert.ok(Object.values(removed.staleUntil).every((t) => t >= 6000));
  // Any other row is only ever raised: it can be an older version than the stale one.
  const full = (at) => ({ at, size: 5000 });
  assert.deepEqual(S.staleAfterReading(removed, { [dk]: full(5000) }), removed.staleUntil);
  assert.equal(S.staleAfterReading(removed, { [dk]: full(12_000) })[dk], 12_000);
  // What a Stop took back is never lowered, a placeholder there or not: the row the Stop left may not be listed yet.
  assert.equal(S.staleAfterReading({ ...removed, takenBack: [dk] }, { [dk]: { at: 5000, size: 1 } })[dk], 10_000);
  // Nothing listed, or the node could not say: as it was.
  assert.deepEqual(S.staleAfterReading(removed, { [dk]: { at: 0, size: 0 }, [fk]: null }), removed.staleUntil);
});

test('an existing playlist declined after its videos went through: trying again sends just it, and leaving asks', async () => {
  const doc = { title: 'Old list', description: 'Earlier', videos: [] };
  const plan = videoPlan(1, { playlist: { kind: 'existing', identifier: 'qtube_playlist_old', doc } });
  hub(true, () => {
    throw new Error('User declined request');
  });
  const { send, end } = await publishAtOnce(S.newSendState(plan));
  assert.equal(end.end, 'cancelled');
  const sum = S.summaryOf(send);
  assert.equal(sum.listed.length, 1);
  assert.equal(sum.playlistOk, false);
  assert.equal(sum.onlyPlaylist, true);
  assert.equal(S.leavesUnfinished(send), true);
  assert.deepEqual(S.requestsAtOnce(send).map(services), [['PLAYLIST']]);
  hub();
  const again = await publishAtOnce(send);
  assert.deepEqual(asked.map(services), [['PLAYLIST']]);
  assert.equal(S.summaryOf(again.send).complete, true);
  assert.equal(S.summaryOf(again.send).onlyPlaylist, false);
  assert.equal(S.leavesUnfinished(again.send), false);
});

test('requests stay under the byte cap Hub sets, a video never split', () => {
  const GiB = 1024 ** 3;
  const r = (size) => ({ file: { size } });
  const groups = [[r(3 * GiB), r(0)], [r(3 * GiB), r(0)], [r(3 * GiB), r(0)], [r(0)]];
  assert.deepEqual(V.packRequests(groups).map((x) => x.length), [4, 3]);
  assert.deepEqual(V.packRequests([[r(9 * GiB), r(0)]]).map((x) => x.length), [2]);
  const many = Array.from({ length: 11 }, () => [r(1), r(0)]);
  assert.deepEqual(V.packRequests(many).map((x) => x.length), [20, 2]);
});

// ---------------------------------------------------------------- movies and series

const frames = { status: 'done', progress: 4, duration: 60, extracts: [], readable: true };
const episode = (i, size = 1000) => ({ file: file(`ep${i}.mp4`, size), title: `Episode ${i}`, season: 1, episode: i, frames });
const series = (count, size) => ({ kind: 'series', title: 'Test Show', description: 'About it', category: 2, episodes: Array.from({ length: count }, (_, i) => episode(i + 1, size)), credits: [] });
const io = (publicNode = false) => ({ name: NAME, publicKey: null, publicNode, send: (batch, onProcessed) => V.publishResources(batch, (k, s) => s.processed && onProcessed?.(k)) });

test('a series of three episodes: one confirmation, each file with its listing, the playlist last', async () => {
  const plan = await T.planTitlePublish(series(3), io());
  assert.equal(plan.twoSteps, false);
  assert.equal(plan.confirmations, 1);
  hub();
  const r = await T.runTitlePlan(plan, io(), new Set());
  assert.equal(r.ok, true);
  assert.deepEqual(asked.map(services), [['VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'VIDEO', 'DOCUMENT', 'PLAYLIST']]);
});

test('a series of twelve episodes: two requests, the playlist in the last', async () => {
  const plan = await T.planTitlePublish(series(12), io());
  assert.equal(plan.confirmations, 2);
  hub();
  const r = await T.runTitlePlan(plan, io(), new Set());
  assert.equal(r.ok, true);
  assert.deepEqual(asked.map((x) => x.length), [20, 5]);
  for (const req of asked) for (const [i, x] of req.entries()) if (x.service === 'VIDEO') assert.equal(req[i + 1].identifier, `${x.identifier}_metadata`);
  assert.equal(asked[1].at(-1).service, 'PLAYLIST');
});

test('an episode file that does not go through: Try again sends just the file', async () => {
  const plan = await T.planTitlePublish(series(3), io());
  const lost = plan.resources.filter((r) => r.service === 'VIDEO')[1];
  hub(failing((r) => r.service === 'VIDEO' && r.identifier === lost.identifier));
  const first = await T.runTitlePlan(plan, io(), new Set());
  assert.equal(first.ok, false);
  assert.deepEqual(Object.keys(first.failed), [keyOf(lost)]);
  assert.deepEqual(T.orphanListings(plan, first.landed).map((r) => r.identifier), [`${lost.identifier}_metadata`]);
  hub();
  const second = await T.runTitlePlan(plan, io(), first.landed);
  assert.equal(second.ok, true);
  assert.deepEqual(asked.map(services), [['VIDEO']]);
});

test('a series on a public node with a file over its limit: two steps', async () => {
  const plan = await T.planTitlePublish(series(2, V.PUBLIC_NODE_FILE_LIMIT + 1), io(true));
  assert.equal(plan.twoSteps, true);
  assert.equal(plan.confirmations, 2);
  assert.equal(plan.fileRequests, 1);
  hub();
  const r = await T.runTitlePlan(plan, io(true), new Set());
  assert.equal(r.ok, true);
  assert.deepEqual(asked.map(services), [['VIDEO', 'VIDEO'], ['DOCUMENT', 'DOCUMENT', 'PLAYLIST']]);
  // Small files on a public node go at once.
  assert.equal((await T.planTitlePublish(series(2), io(true))).twoSteps, false);
});

test('a series in windows of 12 (a public node, small files): packed across windows', async () => {
  const plan = await T.planTitlePublish(series(13), io(true));
  assert.equal(plan.twoSteps, false);
  assert.equal(plan.windows.length, 2);
  // 13 files, 13 listings and the playlist: 27 resources, two confirmations (not one per window).
  assert.equal(plan.confirmations, 2);
  hub();
  const steps = [];
  const r = await T.runTitlePlan(plan, { ...io(true), onStep: (s) => steps.push(s) }, new Set());
  assert.equal(r.ok, true);
  assert.deepEqual(asked.map((x) => x.length), [20, 7]);
  assert.equal(asked[1].at(-1).service, 'PLAYLIST');
  assert.ok(steps.every((s) => s.oneRequest && s.windows === 1));
});

test('a series stopped in GO after some episodes went through: those are sent again', async () => {
  const plan = await T.planTitlePublish(series(3), io());
  const second = plan.resources.filter((r) => r.service === 'VIDEO')[1];
  hub(stoppedAt((r) => keyOf(r) === keyOf(second)));
  const first = await T.runTitlePlan(plan, io(), new Set());
  assert.equal(first.cancelled, true);
  assert.equal(first.landed.size, 0);
  // The first episode's file and listing went through before the Stop.
  assert.deepEqual(first.takenBack.map((k) => k.split('/')[0]), ['VIDEO', 'DOCUMENT']);
  hub();
  const again = await T.runTitlePlan(plan, io(), first.landed);
  assert.equal(again.ok, true);
  assert.deepEqual(again.takenBack, []);
  assert.equal(asked[0].length, 7);
  // Declined in Hub: nothing went through.
  hub(() => {
    throw new Error('User declined request');
  });
  const declined = await T.runTitlePlan(await T.planTitlePublish(series(2), io()), io(), new Set());
  assert.equal(declined.cancelled, true);
  assert.deepEqual(declined.takenBack, []);
});

test('a series on a public node whose big episode is refused every time: Try again does not resend the same partial playlist', async () => {
  const draft = { ...series(2), episodes: [episode(1), episode(2, V.PUBLIC_NODE_FILE_LIMIT + 1)] };
  const plan = await T.planTitlePublish(draft, io(true));
  assert.equal(plan.twoSteps, true);
  const big = (r) => r.service === 'VIDEO' && r.file?.size > V.PUBLIC_NODE_FILE_LIMIT;
  hub(failing(big));
  const first = await T.runTitlePlan(plan, io(true), new Set());
  assert.deepEqual(asked.map(services), [['VIDEO', 'VIDEO'], ['DOCUMENT', 'PLAYLIST']]);
  const plKey = keyOf(asked[1][1]);
  assert.match(first.failed[plKey], /without the episodes/);
  hub(failing(big));
  const second = await T.runTitlePlan(plan, io(true), first.landed);
  // Only the file: the playlist on QDN already lists what landed.
  assert.deepEqual(asked.map(services), [['VIDEO']]);
  assert.match(second.failed[plKey], /without the episodes/);
  assert.equal(second.ok, false);
  // Once the file lands, the whole playlist goes.
  hub();
  const third = await T.runTitlePlan(plan, io(true), second.landed);
  assert.deepEqual(asked.map(services), [['VIDEO'], ['DOCUMENT', 'PLAYLIST']]);
  assert.equal(third.ok, true);
});

test('a Stop, then no answer for the next try: what the Stop took back is not counted as landed when the device clock is behind', async () => {
  const plan = await T.planTitlePublish(series(3), io());
  const [v1, v2] = plan.resources.filter((r) => r.service === 'VIDEO');
  const l1 = keyOf({ ...v1, service: 'DOCUMENT', identifier: `${v1.identifier}_metadata` });
  hub(stoppedAt((r) => keyOf(r) === keyOf(v2)));
  const first = await T.runTitlePlan(plan, io(), new Set());
  assert.deepEqual(first.takenBack, [keyOf(v1), l1]);
  // The node's clock is 3 s ahead of the device's: the rows the Stop left are newer than the time
  // the device took when the answer came.
  const at = Date.now() + 3000;
  const left = new Set([v1.identifier, `${v1.identifier}_metadata`]);
  const rows = (id) => (left.has(id) ? [{ name: NAME, service: 'X', identifier: id, size: 1, created: at, updated: at }] : []);
  hub(() => {
    throw new Error('Request timed out');
  });
  const second = await withNode(rows, () => T.runTitlePlan(plan, io(), first.landed));
  assert.equal(second.landed.has(keyOf(v1)), false);
  assert.equal(second.landed.has(l1), false);
  assert.equal(asked.length, 1);
});

test('subtitles of a series: counted in the confirmations, sent after the listings', async () => {
  const draft = series(9);
  const plan = await T.planTitlePublish(draft, io());
  assert.equal(plan.confirmations, 1);
  const first = draft.episodes[0].file;
  await addSubtitles(plan, [subDraft(first, 'en', 'ccccccccccccccc'), subDraft(first, 'fr', 'ddddddddddddddd')], NAME, false);
  // 9 files, 9 listings, the playlist and 2 subtitles: 21.
  assert.equal(plan.confirmations, 2);
  hub();
  const r = await T.runTitlePlan(plan, io(), new Set());
  assert.equal(r.ok, true);
  assert.deepEqual(asked.map((x) => x.length), [20, 1]);
  assert.deepEqual(services(asked[0]).slice(-2), ['PLAYLIST', 'FILE']);
  assert.deepEqual(services(asked[1]), ['FILE']);
});

test('several categories: in the listing, in every QDN description and in the new playlist', () => {
  const plan = videoPlan(1, { filed: { category: 12, subcategory: null, genres: [12, 402] } });
  const [v] = plan.videos;
  const keys = Object.keys(v.metadata);
  assert.deepEqual(keys.slice(keys.indexOf('category'), keys.indexOf('code') + 1), ['category', 'subcategory', 'genres', 'code']);
  assert.deepEqual(v.metadata.genres, [12, 402]);
  const start = '**category:12;subcategory:;category:4;subcategory:402;g:.12.402.;';
  assert.equal(v.document.description, `${start}code:c1**A clip`);
  assert.equal(v.video.description, v.document.description);
  const list = V.playlistResource(plan, plan.videos);
  assert.equal(list.description, `${start}c:c1;**Clips`);
  assert.deepEqual(JSON.parse(Buffer.from(list.data64, 'base64').toString('utf8')).genres, [12, 402]);
});

test('without picked genres nothing new is written', () => {
  const plan = videoPlan(1);
  assert.equal('genres' in plan.videos[0].metadata, false);
  assert.equal(plan.videos[0].document.description, '**category:1;subcategory:;code:c1**A clip');
});

test('a playlist that lists more keeps its own categories', () => {
  const doc = { title: 'Old', description: 'About', videos: [], category: 1, subcategory: 102, genres: [102, 109] };
  const plan = videoPlan(1, { playlist: { kind: 'existing', identifier: 'qtube_playlist_old_1', doc } });
  const list = V.playlistResource(plan, plan.videos);
  assert.match(list.description, /^\*\*category:1;subcategory:102;category:1;subcategory:109;g:\.102\.109\.;c:c1;\*\*About$/);
});
