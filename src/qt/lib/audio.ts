// Audio only: copy the AAC sound of an MP4 video into a plain .m4a file, without re-encoding.
// mp4box reads the video as it streams in; the .m4a is written here (one track, one chunk,
// "moov" first so players can start it at once), with the video's title and channel as the
// sound's title and artist (iTunes tags, which music players read).

import { createFile, DataStream, Endianness, MP4BoxBuffer, type ISOFile, type Sample } from 'mp4box';

export class AudioError extends Error {}

interface AudioSample {
  data: Uint8Array;
  duration: number;
}

/** Where the index ("moov") is, from the first bytes: at the start, after the media data, or not known yet. */
function moovPlace(head: Uint8Array): { at: 'start' } | { at: 'end'; offset: number } | null {
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let pos = 0;
  while (pos + 16 <= head.length) {
    let size = dv.getUint32(pos);
    const type = String.fromCharCode(head[pos + 4], head[pos + 5], head[pos + 6], head[pos + 7]);
    if (size === 1) size = Number(dv.getBigUint64(pos + 8));
    if (type === 'moov') return { at: 'start' };
    if (type === 'mdat') return size > 8 ? { at: 'end', offset: pos + size } : null;
    if (size < 8) return null;
    pos += size;
  }
  return null;
}

/**
 * The .m4a bytes of an MP4 video's sound. `total` is the video size, for progress. `fetchFrom`
 * reads the file from an offset (an HTTP range): used when the index is at the end of the file,
 * so it is read first and the video still streams through without being held in memory.
 */
export async function mp4ToM4a(body: ReadableStream<Uint8Array>, total: number, onProgress?: (frac: number | null) => void, fetchFrom?: (offset: number) => Promise<ArrayBuffer>, tags?: SoundTags): Promise<Uint8Array> {
  const src = createFile() as ISOFile;
  let failure: Error | null = null;
  let audioId = -1;
  let entryBytes: Uint8Array | null = null;
  let timescale = 0;
  const samples: AudioSample[] = [];

  src.onError = (_mod: string, msg: string) => {
    failure = new AudioError(`This video file could not be read (${msg}).`);
  };
  src.onReady = (info) => {
    const a = info.audioTracks[0];
    if (!a) {
      failure = new AudioError('This video has no sound.');
      return;
    }
    if (!a.codec.startsWith('mp4a')) {
      failure = new AudioError(`Its sound is ${a.codec}, which cannot go in an .m4a file without converting.`);
      return;
    }
    const entry = src.getTrackById(a.id)?.mdia.minf.stbl.stsd.entries[0];
    if (!entry) {
      failure = new AudioError('This video file could not be read.');
      return;
    }
    const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
    entry.write(ds as unknown as Parameters<typeof entry.write>[0]);
    entryBytes = new Uint8Array(ds.buffer, 0, ds.getPosition()).slice();
    audioId = a.id;
    timescale = a.timescale;
    // Every track is "extracted", so the stream can drop what it has read (video samples are thrown away).
    for (const t of info.tracks) src.setExtractionOptions(t.id, undefined, { nbSamples: 400 });
    src.start();
  };
  src.onSamples = (id: number, _user: unknown, list: Sample[]) => {
    if (id === audioId) for (const s of list) if (s.data) samples.push({ data: s.data, duration: s.duration });
    src.releaseUsedSamples(id, list[list.length - 1].number + 1);
  };

  const reader = body.getReader();
  // Hold the first bytes until it is clear where the index is.
  const held: Uint8Array[] = [];
  let heldBytes = 0;
  let place: ReturnType<typeof moovPlace> = null;
  let ended = false;
  while (!place && heldBytes < 1 << 20) {
    const { done, value } = await reader.read();
    if (done) {
      ended = true;
      break;
    }
    held.push(value);
    heldBytes += value.length;
    const head = new Uint8Array(heldBytes);
    let at = 0;
    for (const h of held) {
      head.set(h, at);
      at += h.length;
    }
    place = moovPlace(head);
  }
  if (place?.at === 'end' && fetchFrom && (!total || place.offset < total)) {
    const tail = await fetchFrom(place.offset).catch((e: unknown) => {
      void reader.cancel().catch(() => undefined);
      throw e;
    });
    src.appendBuffer(MP4BoxBuffer.fromArrayBuffer(tail, place.offset));
    if (failure) {
      await reader.cancel().catch(() => undefined);
      throw failure;
    }
  }
  let offset = 0;
  const next = async (): Promise<Uint8Array | null> => {
    const h = held.shift();
    if (h) return h;
    if (ended) return null;
    const { done, value } = await reader.read();
    return done ? null : value;
  };
  for (;;) {
    const value = await next();
    if (!value) break;
    const buf = MP4BoxBuffer.fromArrayBuffer(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer, offset);
    offset += value.byteLength;
    src.appendBuffer(buf);
    if (failure) {
      await reader.cancel().catch(() => undefined);
      throw failure;
    }
    onProgress?.(total ? Math.min(1, offset / total) : null);
  }
  src.flush();
  if (failure) throw failure;
  if (!entryBytes || !samples.length) throw new AudioError('No sound found in this video.');
  return writeM4a(entryBytes, timescale, samples, tags);
}

// ---------------------------------------------------------------- a minimal MP4 (ISO BMFF) writer

class W {
  private parts: Uint8Array[] = [];
  length = 0;
  u8(n: number) {
    this.bytes(Uint8Array.of(n & 255));
  }
  u16(n: number) {
    this.bytes(Uint8Array.of((n >>> 8) & 255, n & 255));
  }
  u32(n: number) {
    this.bytes(Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255));
  }
  str(s: string) {
    this.bytes(new TextEncoder().encode(s));
  }
  zeros(n: number) {
    this.bytes(new Uint8Array(n));
  }
  bytes(b: Uint8Array) {
    this.parts.push(b);
    this.length += b.length;
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

function box(type: string, ...body: Uint8Array[]): Uint8Array {
  const w = new W();
  const size = 8 + body.reduce((n, b) => n + b.length, 0);
  w.u32(size);
  // A type is four bytes as written ("\u00a9nam" is A9 6E 61 6D, not UTF-8).
  w.bytes(Uint8Array.from(type, (c) => c.charCodeAt(0) & 255));
  for (const b of body) w.bytes(b);
  return w.done();
}

function full(type: string, version: number, flags: number, fill: (w: W) => void): Uint8Array {
  const w = new W();
  w.u8(version);
  w.u8((flags >>> 16) & 255);
  w.u16(flags & 0xffff);
  fill(w);
  return box(type, w.done());
}

const UNITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/** What a music player shows for the sound. */
export interface SoundTags {
  title?: string;
  artist?: string;
}

/** Tag text: no control characters (a line break in a title shows as a space). */
const tagText = (s: string) => s.normalize('NFC').replace(/[\t\n\r\u2028\u2029]+/g, ' ').replace(/\p{Cc}/gu, '').trim();

/** moov/udta/meta/ilst with the title and artist, as iTunes writes them; null when there are none. */
function tagBox(tags?: SoundTags): Uint8Array | null {
  const items: Uint8Array[] = [];
  for (const [type, value] of [['\u00a9nam', tags?.title], ['\u00a9ART', tags?.artist]] as const) {
    const text = value ? tagText(value) : '';
    if (!text) continue;
    const data = new W();
    data.u32(1); // UTF-8 text
    data.u32(0); // no locale
    data.str(text);
    items.push(box(type, box('data', data.done())));
  }
  if (!items.length) return null;
  const hdlr = full('hdlr', 0, 0, (w) => {
    w.u32(0);
    w.str('mdir');
    w.str('appl');
    w.zeros(8);
    w.u8(0);
  });
  return box('udta', full('meta', 0, 0, (w) => {
    w.bytes(hdlr);
    w.bytes(box('ilst', ...items));
  }));
}

function writeM4a(entry: Uint8Array, timescale: number, samples: AudioSample[], tags?: SoundTags): Uint8Array {
  const duration = samples.reduce((n, s) => n + s.duration, 0);
  const dataSize = samples.reduce((n, s) => n + s.data.length, 0);

  // stts: runs of equal durations
  const runs: [number, number][] = [];
  for (const s of samples) {
    const last = runs[runs.length - 1];
    if (last && last[1] === s.duration) last[0]++;
    else runs.push([1, s.duration]);
  }

  const ftyp = box('ftyp', (() => {
    const w = new W();
    w.str('M4A ');
    w.u32(0x200);
    for (const b of ['M4A ', 'isom', 'iso2', 'mp41']) w.str(b);
    return w.done();
  })());

  const udta = tagBox(tags);
  const build = (chunkOffset: number) => {
    const mvhd = full('mvhd', 0, 0, (w) => {
      w.u32(0);
      w.u32(0);
      w.u32(timescale);
      w.u32(duration);
      w.u32(0x10000); // rate 1.0
      w.u16(0x100); // volume 1.0
      w.zeros(10);
      for (const m of UNITY) w.u32(m);
      w.zeros(24);
      w.u32(2); // next track id
    });
    const tkhd = full('tkhd', 0, 3, (w) => {
      w.u32(0);
      w.u32(0);
      w.u32(1); // track id
      w.u32(0);
      w.u32(duration);
      w.zeros(8);
      w.u16(0); // layer
      w.u16(1); // alternate group
      w.u16(0x100); // volume
      w.u16(0);
      for (const m of UNITY) w.u32(m);
      w.u32(0);
      w.u32(0);
    });
    const mdhd = full('mdhd', 0, 0, (w) => {
      w.u32(0);
      w.u32(0);
      w.u32(timescale);
      w.u32(duration);
      w.u16(0x55c4); // "und"
      w.u16(0);
    });
    const hdlr = full('hdlr', 0, 0, (w) => {
      w.u32(0);
      w.str('soun');
      w.zeros(12);
      w.str('SoundHandler\0');
    });
    const smhd = full('smhd', 0, 0, (w) => {
      w.u16(0);
      w.u16(0);
    });
    const dinf = box('dinf', full('dref', 0, 0, (w) => {
      w.u32(1);
      w.bytes(full('url ', 0, 1, () => undefined));
    }));
    const stsd = full('stsd', 0, 0, (w) => {
      w.u32(1);
      w.bytes(entry);
    });
    const stts = full('stts', 0, 0, (w) => {
      w.u32(runs.length);
      for (const [count, d] of runs) {
        w.u32(count);
        w.u32(d);
      }
    });
    const stsc = full('stsc', 0, 0, (w) => {
      w.u32(1);
      w.u32(1);
      w.u32(samples.length);
      w.u32(1);
    });
    const stsz = full('stsz', 0, 0, (w) => {
      w.u32(0);
      w.u32(samples.length);
      for (const s of samples) w.u32(s.data.length);
    });
    const stco = full('stco', 0, 0, (w) => {
      w.u32(1);
      w.u32(chunkOffset);
    });
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', smhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return udta ? box('moov', mvhd, trak, udta) : box('moov', mvhd, trak);
  };

  const moovSize = build(0).length;
  const moov = build(ftyp.length + moovSize + 8);
  const head = new W();
  head.bytes(ftyp);
  head.bytes(moov);
  head.u32(8 + dataSize);
  head.str('mdat');
  const top = head.done();
  const out = new Uint8Array(top.length + dataSize);
  out.set(top, 0);
  let at = top.length;
  for (const s of samples) {
    out.set(s.data, at);
    at += s.data.length;
  }
  return out;
}
