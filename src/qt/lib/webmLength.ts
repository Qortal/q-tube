// A WebM recorded in a browser (MediaRecorder) is written as it is recorded, so its header has no
// length: players say Infinity until they have played it to the end, and a progress line or a
// seek has nothing to go by. Quick Rev writes the length it measured into the header (the
// Segment's Info gets a Duration) before the video is posted. Only the start of the file changes;
// it stays the same WebM. Pure (no page), so scripts/test-webm-length.mjs tests it on its own.

const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const SEEK_HEAD = 0x114d9b74;
const CLUSTER = 0x1f43b675;
const CUES = 0x1c53bb6b;
const DURATION = 0x4489;
const TIMECODE_SCALE = 0x2ad7b1;
const CRC32 = 0xbf;

/** How many bytes a variable-length number takes, from its first byte (0: not one). */
function vintLength(first: number): number {
  for (let n = 1; n <= 8; n++) if (first & (0x80 >> (n - 1))) return n;
  return 0;
}

function readId(b: Uint8Array, at: number): { id: number; end: number } | null {
  if (at >= b.length) return null;
  const n = vintLength(b[at]);
  if (n < 1 || n > 4 || at + n > b.length) return null;
  let id = 0;
  for (let i = 0; i < n; i++) id = id * 256 + b[at + i];
  return { id, end: at + n };
}

function readSize(
  b: Uint8Array,
  at: number
): { size: number; unknown: boolean; len: number; end: number } | null {
  if (at >= b.length) return null;
  const n = vintLength(b[at]);
  if (!n || at + n > b.length) return null;
  const mask = 0xff >> n;
  let size = b[at] & mask;
  let unknown = size === mask;
  for (let i = 1; i < n; i++) {
    size = size * 256 + b[at + i];
    if (b[at + i] !== 0xff) unknown = false;
  }
  return { size, unknown, len: n, end: at + n };
}

/** `value` as a size of `len` bytes (null: it does not fit). */
function sizeBytes(value: number, len: number): number[] | null {
  if (value >= 2 ** (7 * len) - 1) return null;
  const out: number[] = new Array<number>(len).fill(0);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}

/**
 * The start of a recorded WebM with its length written in: `bytes` take the place of the file's
 * first `replaces` bytes. Null when the file is not one to change: not a WebM, a length already
 * there, or a file finished with an index (a SeekHead or Cues point at places that would move).
 * `head` is the start of the file (64 KB is plenty: the Info comes first).
 */
export function webmLengthPatch(
  head: Uint8Array,
  durationMs: number
): { bytes: Uint8Array<ArrayBuffer>; replaces: number } | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const ebml = readId(head, 0);
  if (!ebml || ebml.id !== EBML) return null;
  const ebmlSize = readSize(head, ebml.end);
  if (!ebmlSize || ebmlSize.unknown) return null;
  const seg = readId(head, ebmlSize.end + ebmlSize.size);
  if (!seg || seg.id !== SEGMENT) return null;
  const segSize = readSize(head, seg.end);
  // Only a file written as it was recorded (its size left open), with nothing pointing past Info.
  if (!segSize || !segSize.unknown) return null;
  let at = segSize.end;
  while (at < head.length) {
    const el = readId(head, at);
    if (!el) return null;
    const sz = readSize(head, el.end);
    if (!sz || sz.unknown) return null;
    if (el.id === SEEK_HEAD || el.id === CLUSTER || el.id === CUES) return null;
    if (el.id !== INFO) {
      at = sz.end + sz.size;
      continue;
    }
    const start = sz.end;
    const end = sz.end + sz.size;
    if (end > head.length) return null;
    let scale = 1_000_000;
    for (let p = start; p < end;) {
      const c = readId(head, p);
      const cs = c && readSize(head, c.end);
      if (!c || !cs || cs.unknown || cs.end + cs.size > end) return null;
      // A length is there already, or a checksum that a change would break.
      if (c.id === DURATION || c.id === CRC32) return null;
      if (c.id === TIMECODE_SCALE && cs.size >= 1 && cs.size <= 6) {
        let v = 0;
        for (let i = cs.end; i < cs.end + cs.size; i++) v = v * 256 + head[i];
        if (v > 0) scale = v;
      }
      p = cs.end + cs.size;
    }
    // Duration: a float of 8 bytes, in the file's time units (TimecodeScale ns, 1 ms by default).
    const duration = new Uint8Array(11);
    duration.set([0x44, 0x89, 0x88]);
    new DataView(duration.buffer).setFloat64(3, (durationMs * 1e6) / scale);
    const grown =
      sizeBytes(sz.size + duration.length, sz.len) ??
      sizeBytes(sz.size + duration.length, 8);
    if (!grown) return null;
    const bytes = new Uint8Array(
      el.end + grown.length + sz.size + duration.length
    );
    bytes.set(head.subarray(0, el.end), 0);
    bytes.set(grown, el.end);
    bytes.set(head.subarray(start, end), el.end + grown.length);
    bytes.set(duration, el.end + grown.length + sz.size);
    return { bytes, replaces: end };
  }
  return null;
}

/** `file` with its length written in (null: it is not a recorded WebM, or it has one already). */
export async function withWebmLength(
  file: File,
  durationMs: number
): Promise<File | null> {
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const patch = webmLengthPatch(head, durationMs);
  if (!patch) return null;
  return new File([patch.bytes, file.slice(patch.replaces)], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
}
