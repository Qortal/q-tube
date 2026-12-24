// A WebM recorded in a browser gets its length written into its header (src/qt/lib/webmLength.ts):
// the Segment's Info gains a Duration, the rest of the file is left as it was, and files that are
// not such recordings are not touched.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-webm-length.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webmLengthPatch } from '../src/qt/lib/webmLength.ts';

const hex = (s) => [...s.replace(/\s+/g, '').matchAll(/../g)].map((m) => parseInt(m[0], 16));
const text = (s) => [...Buffer.from(s, 'ascii')];
/** An element: its id bytes, a size of `sizeLen` bytes, its body. */
const el = (id, body, sizeLen = 1) => {
  const size = [];
  let v = body.length;
  for (let i = 0; i < sizeLen; i++) {
    size.unshift(v % 256);
    v = Math.floor(v / 256);
  }
  size[0] |= 0x80 >> (sizeLen - 1);
  return [...hex(id), ...size, ...body];
};
const UNKNOWN = hex('01 ff ff ff ff ff ff ff');
const EBML_HEAD = el('1a45dfa3', [...el('4282', text('webm')), ...el('4287', [4]), ...el('4285', [2])]);
const SCALE_MS = el('2ad7b1', hex('0f4240'));
const APPS = [...el('4d80', text('Chrome')), ...el('5741', text('Chrome'))];
const TRACKS = el('1654ae6b', el('ae', [...el('d7', [1]), ...el('83', [1]), ...el('86', text('V_VP9'))]));
const CLUSTER = [...hex('1f43b675'), ...UNKNOWN, ...el('e7', [0]), ...el('a3', [0x81, 0, 0, 0x80, 1, 2, 3])];

/** A file as Chrome's recorder writes it: open Segment, Info without a length, Tracks, a Cluster. */
const recorded = ({ info = [...SCALE_MS, ...APPS], before = [], infoSizeLen = 1 } = {}) =>
  new Uint8Array([...EBML_HEAD, ...hex('18538067'), ...UNKNOWN, ...before, ...el('1549a966', info, infoSizeLen), ...TRACKS, ...CLUSTER]);

/** Reads the Info of a patched file: its children by id, and where it ends. */
function readInfo(b) {
  const vlen = (x) => { for (let n = 1; n <= 8; n++) if (x & (0x80 >> (n - 1))) return n; return 0; };
  const id = (at) => { const n = vlen(b[at]); let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[at + i]; return [v, at + n]; };
  const size = (at) => { const n = vlen(b[at]); let v = b[at] & (0xff >> n); for (let i = 1; i < n; i++) v = v * 256 + b[at + i]; return [v, at + n]; };
  let [, at] = id(0);
  let [sz, p] = size(at);
  at = p + sz; // past the EBML head
  [, at] = id(at); // Segment
  at += 8; // its open size
  for (;;) {
    const [i, a] = id(at);
    const [s, d] = size(a);
    if (i === 0x1549a966) {
      const kids = new Map();
      for (let q = d; q < d + s; ) {
        const [ci, ca] = id(q);
        const [cs, cd] = size(ca);
        kids.set(ci, b.slice(cd, cd + cs));
        q = cd + cs;
      }
      return { kids, end: d + s };
    }
    at = d + s;
  }
}
const durationOf = (body) => new DataView(body.buffer, body.byteOffset, body.byteLength).getFloat64(0);
const apply = (file, p) => new Uint8Array([...p.bytes, ...file.slice(p.replaces)]);

test('a recorded WebM gets a Duration in its Info, in milliseconds by default', () => {
  const file = recorded();
  const p = webmLengthPatch(file, 7940.5);
  assert.ok(p);
  const out = apply(file, p);
  assert.equal(out.length, file.length + 11);
  const info = readInfo(out);
  assert.equal(durationOf(info.kids.get(0x4489)), 7940.5);
  assert.deepEqual([...info.kids.get(0x2ad7b1)], hex('0f4240'), 'the time scale stays');
  assert.equal(Buffer.from(info.kids.get(0x4d80)).toString(), 'Chrome');
  // Everything after Info is the same bytes as before.
  assert.deepEqual([...out.slice(info.end)], [...file.slice(p.replaces)]);
  const infoAt = EBML_HEAD.length + 12; // the Segment's id and open size, then Info's id
  assert.deepEqual([...out.slice(0, infoAt + 4)], [...file.slice(0, infoAt + 4)], 'the head up to Info stays');
});

test('a 3-minute recording: the length in the file’s own time units', () => {
  // A time scale of 1 µs: the Duration counts microseconds.
  const file = recorded({ info: [...el('2ad7b1', hex('03e8')), ...APPS] });
  const out = apply(file, webmLengthPatch(file, 180_000));
  assert.equal(durationOf(readInfo(out).kids.get(0x4489)), 180_000_000);
});

test('an Info that outgrows its one-byte size gets a longer size', () => {
  // A Void inside Info makes it 124 bytes: 11 more do not fit in a one-byte size (126 at most).
  const pad = el('ec', new Array(98).fill(0));
  const file = recorded({ info: [...SCALE_MS, ...APPS, ...pad] });
  const p = webmLengthPatch(file, 5000);
  assert.ok(p);
  const out = apply(file, p);
  const info = readInfo(out);
  assert.equal(out.length, file.length + 11 + 7, 'its size went from 1 byte to 8');
  assert.equal(durationOf(info.kids.get(0x4489)), 5000);
  assert.deepEqual([...out.slice(info.end)], [...file.slice(p.replaces)]);
});

test('an Info written with a long size keeps a size of that length', () => {
  const file = recorded({ infoSizeLen: 8 });
  const out = apply(file, webmLengthPatch(file, 2500));
  assert.equal(out.length, file.length + 11);
  assert.equal(durationOf(readInfo(out).kids.get(0x4489)), 2500);
});

test('files that are not such recordings are left alone', () => {
  // A length already there.
  assert.equal(webmLengthPatch(recorded({ info: [...SCALE_MS, ...el('4489', hex('40bf040000000000'))] }), 7940), null);
  // A checksum over Info.
  assert.equal(webmLengthPatch(recorded({ info: [...el('bf', [1, 2, 3, 4]), ...SCALE_MS] }), 7940), null);
  // An index that points at places that would move (a SeekHead before Info).
  assert.equal(webmLengthPatch(recorded({ before: el('114d9b74', el('4dbb', [...el('53ab', hex('1549a966')), ...el('53ac', [0])])) }), 7940), null);
  // A finished file (its Segment has a size).
  const finished = new Uint8Array([...EBML_HEAD, ...el('18538067', [...el('1549a966', SCALE_MS), ...TRACKS], 8)]);
  assert.equal(webmLengthPatch(finished, 7940), null);
  // An MP4, an empty start, no length to write.
  assert.equal(webmLengthPatch(new Uint8Array([0, 0, 0, 0x20, ...text('ftypisom')]), 7940), null);
  assert.equal(webmLengthPatch(new Uint8Array(0), 7940), null);
  for (const ms of [0, -1, Number.NaN, Infinity]) assert.equal(webmLengthPatch(recorded(), ms), null, String(ms));
});

test('a start cut short before Info ends is left alone', () => {
  const file = recorded();
  assert.equal(webmLengthPatch(file.slice(0, 60), 7940), null);
});
