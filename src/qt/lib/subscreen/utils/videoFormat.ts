// Ported from Subscreen src/utils/videoFormat.ts @ ee4455e; keep in step with it.
// What Hub (Chromium) can't play, read from the file itself: its container, then the
// video and sound codecs in an MP4/MOV's sample entries or an MKV's codec IDs.

export interface PlaybackProblem {
  part: 'file' | 'video' | 'sound';
  label: string;
}

const HEVC: PlaybackProblem = { part: 'video', label: 'H.265 (HEVC)' };
const MPEG4_VISUAL: PlaybackProblem = { part: 'video', label: 'Xvid/DivX (MPEG-4 Part 2)' };
const MPEG2: PlaybackProblem = { part: 'video', label: 'MPEG-2' };
const PRORES: PlaybackProblem = { part: 'video', label: 'ProRes' };
const VC1: PlaybackProblem = { part: 'video', label: 'VC-1' };
const AC3: PlaybackProblem = { part: 'sound', label: 'Dolby Digital (AC-3)' };
const EAC3: PlaybackProblem = { part: 'sound', label: 'Dolby Digital Plus (E-AC-3)' };
const DTS: PlaybackProblem = { part: 'sound', label: 'DTS' };
const TRUEHD: PlaybackProblem = { part: 'sound', label: 'Dolby TrueHD' };

/** File types Hub can't play at all, by extension. */
export const UNPLAYABLE_CONTAINERS: Record<string, string> = {
  mkv: 'MKV',
  avi: 'AVI',
  wmv: 'WMV',
  asf: 'WMV',
  flv: 'FLV',
  ts: 'MPEG-TS',
  m2ts: 'M2TS',
  mts: 'M2TS',
  mpg: 'MPEG',
  mpeg: 'MPEG',
  vob: 'VOB',
  ogv: 'Ogg',
  '3gp': '3GP',
  rm: 'RealMedia',
  rmvb: 'RealMedia',
  divx: 'DivX',
};

const SAMPLE_ENTRIES: Record<string, PlaybackProblem> = {
  hvc1: HEVC,
  hev1: HEVC,
  mp4v: MPEG4_VISUAL,
  apch: PRORES,
  apcn: PRORES,
  apcs: PRORES,
  apco: PRORES,
  ap4h: PRORES,
  ap4x: PRORES,
  vc_1: VC1,
  'ac-3': AC3,
  'ec-3': EAC3,
  dtsc: DTS,
  dtsh: DTS,
  dtsl: DTS,
  dtse: DTS,
  mlpa: TRUEHD,
};

const MATROSKA_CODECS: Array<[string, PlaybackProblem]> = [
  ['V_MPEGH/ISO/HEVC', HEVC],
  ['V_MPEG4/ISO/ASP', MPEG4_VISUAL],
  ['V_MPEG4/ISO/SP', MPEG4_VISUAL],
  ['V_MPEG2', MPEG2],
  ['A_EAC3', EAC3],
  ['A_AC3', AC3],
  ['A_DTS', DTS],
  ['A_TRUEHD', TRUEHD],
];

// Only when the file itself told us nothing: "Movie.2160p.x265.DDP5.1.mp4".
const NAME_HINTS: Array<[RegExp, PlaybackProblem]> = [
  [/(?<![a-z0-9])(?:x265|h[ .]?265|hevc)(?![a-z0-9])/i, HEVC],
  [/(?<![a-z0-9])(?:xvid|divx)(?![a-z0-9])/i, MPEG4_VISUAL],
  [/(?<![a-z0-9])(?:ddp|eac3|dd\+)/i, EAC3],
  [/(?<![a-z0-9])(?:ac3|dd[ .]?[257][ .]?[01])(?![a-z0-9])/i, AC3],
  [/(?<![a-z0-9])dts/i, DTS],
  [/(?<![a-z0-9])truehd(?![a-z0-9])/i, TRUEHD],
];

const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const MATROSKA_HEAD_BYTES = 2 * 1024 * 1024;

export function fileExtension(name: string) {
  return /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() || '';
}

async function readBytes(file: File, start: number, end: number) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

function ascii(bytes: Uint8Array, start: number, end: number) {
  return String.fromCharCode(...bytes.subarray(start, end));
}

// "mp4a" and "mp4v" tracks name their real codec in the esds box: its object type.
function objectTypeProblem(type: number): PlaybackProblem | undefined {
  if (type === 0xa5) return AC3;
  if (type === 0xa6) return EAC3;
  if (type >= 0xa9 && type <= 0xac) return DTS;
  if ((type >= 0x60 && type <= 0x65) || type === 0x6a) return MPEG2;
  return undefined;
}

/** Skips an MPEG-4 descriptor's length (1 to 4 bytes) and returns where its body starts. */
function afterLength(bytes: Uint8Array, at: number) {
  let next = at;
  for (let i = 0; i < 3 && bytes[next] & 0x80; i++) next++;
  return next + 1;
}

/** The objectTypeIndication in an esds box (`at` is where "esds" starts). */
function esdsObjectType(bytes: Uint8Array, at: number) {
  let next = at + 8;
  if (bytes[next] !== 0x03) return undefined;
  next = afterLength(bytes, next + 1);
  const flags = bytes[next + 2];
  next += 3;
  if (flags & 0x80) next += 2;
  if (flags & 0x40) next += 1 + bytes[next];
  if (flags & 0x20) next += 2;
  if (bytes[next] !== 0x04) return undefined;
  return bytes[afterLength(bytes, next + 1)];
}

/**
 * The four-letter codes of an MP4/MOV's tracks (from each `stsd` box in its `moov`) and
 * the object types their esds boxes give.
 */
async function sampleEntries(file: File) {
  let offset = 0;
  for (let step = 0; step < 64 && offset + 8 <= file.size; step++) {
    const head = await readBytes(file, offset, offset + 16);
    if (head.length < 8) break;
    const view = new DataView(head.buffer, head.byteOffset, head.length);
    let size = view.getUint32(0);
    if (size === 1 && head.length >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - offset;
    if (size < 8) break;
    if (ascii(head, 4, 8) === 'moov') {
      const moov = await readBytes(file, offset, offset + Math.min(size, MAX_MOOV_BYTES));
      const moovView = new DataView(moov.buffer, moov.byteOffset, moov.length);
      const codes: string[] = [];
      const objectTypes: number[] = [];
      for (let at = 4; at + 20 <= moov.length; at++) {
        if (moov[at] === 0x73 && ascii(moov, at, at + 4) === 'stsd') {
          const count = moovView.getUint32(at + 8);
          const entrySize = moovView.getUint32(at + 12);
          if (count >= 1 && count <= 8 && entrySize >= 16) {
            codes.push(ascii(moov, at + 16, at + 20));
          }
        } else if (moov[at] === 0x65 && ascii(moov, at, at + 4) === 'esds') {
          const type = esdsObjectType(moov, at);
          if (type !== undefined) objectTypes.push(type);
        }
      }
      return { codes, objectTypes };
    }
    offset += size;
  }
  return { codes: [], objectTypes: [] };
}

async function matroskaCodecs(file: File) {
  const text = new TextDecoder('latin1').decode(await readBytes(file, 0, MATROSKA_HEAD_BYTES));
  const found = new Set<PlaybackProblem>();
  for (const [id, problem] of MATROSKA_CODECS) {
    // "A_EAC3" also ends in "AC3": count the plain one only on its own.
    if (id === 'A_AC3' ? /(?<!E)A_AC3/.test(text) : text.includes(id)) found.add(problem);
  }
  return { read: /[VA]_[A-Z0-9]/.test(text), problems: [...found] };
}

async function readProblems(file: File): Promise<PlaybackProblem[]> {
  const extension = fileExtension(file.name);
  const problems: PlaybackProblem[] = [];
  const container = UNPLAYABLE_CONTAINERS[extension];
  if (container) problems.push({ part: 'file', label: container });
  let read = false;
  try {
    if (extension === 'mkv' || extension === 'webm') {
      const result = await matroskaCodecs(file);
      read = result.read;
      problems.push(...result.problems);
    } else if (extension === 'mp4' || extension === 'm4v' || extension === 'mov') {
      const { codes, objectTypes } = await sampleEntries(file);
      read = codes.length > 0;
      const typed = objectTypes.map(objectTypeProblem);
      // An "mp4v" track that says it's MPEG-2 is MPEG-2, not Xvid.
      const skip = typed.includes(MPEG2) ? MPEG4_VISUAL : undefined;
      for (const problem of [...codes.map((code) => SAMPLE_ENTRIES[code]), ...typed]) {
        if (problem && problem !== skip && !problems.includes(problem)) problems.push(problem);
      }
    }
  } catch {
    read = false;
  }
  if (!read) {
    for (const [pattern, problem] of NAME_HINTS) {
      if (pattern.test(file.name) && !problems.some((item) => item.part === problem.part)) {
        problems.push(problem);
      }
    }
  }
  return problems;
}

const checked = new WeakMap<File, Promise<PlaybackProblem[]>>();
const settled = new WeakMap<File, PlaybackProblem[]>();
const listeners = new Set<() => void>();
let settledCount = 0;

/** What in this file won't play in Hub; empty when it should play. Never rejects. */
export function playbackProblems(file: File) {
  let pending = checked.get(file);
  if (!pending) {
    pending = readProblems(file)
      .catch(() => [])
      .then((problems) => {
        settled.set(file, problems);
        settledCount += 1;
        listeners.forEach((listener) => listener());
        return problems;
      });
    checked.set(file, pending);
  }
  return pending;
}

/** The finished check for this file, or undefined while it runs (or before it starts). */
export function settledPlaybackProblems(file: File) {
  return settled.get(file);
}

export function subscribePlaybackProblems(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function playbackProblemsVersion() {
  return settledCount;
}

/** "MKV, H.265 (HEVC)": what won't play, for a list of files. */
export function shortPlaybackProblems(problems: PlaybackProblem[]) {
  return problems.map((item) => item.label).join(', ');
}

/**
 * One line for the publisher: "It’s an MKV file with H.265 (HEVC) video, which won’t play
 * in Hub." Sound alone still plays, silently, so it reads differently.
 */
export function describePlaybackProblems(problems: PlaybackProblem[]) {
  const file = problems.find((item) => item.part === 'file');
  const video = problems.filter((item) => item.part === 'video').map((item) => item.label);
  const sound = problems.filter((item) => item.part === 'sound').map((item) => item.label);
  const inside = [
    video.length ? `${video.join(' and ')} video` : '',
    sound.length ? `${sound.join(' and ')} sound` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  if (file) {
    return `It’s ${aOrAn(file.label)} ${file.label} file${inside ? ` with ${inside}` : ''}, which won’t play in Hub.`;
  }
  if (video.length) return `It has ${inside}, which won’t play in Hub.`;
  if (sound.length) return `It has ${inside}, which Hub can’t play: the video would be silent.`;
  return '';
}

/** Whether only the sound is the problem (the picture still plays). */
export function onlySoundProblems(problems: PlaybackProblem[]) {
  return problems.length > 0 && problems.every((item) => item.part === 'sound');
}

function aOrAn(word: string) {
  return /^(?:[aeio]|MKV|MPEG|M2TS|H\.|FLV|RM)/i.test(word) ? 'an' : 'a';
}
