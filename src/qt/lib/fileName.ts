// The name a saved video or sound gets: the title as it is, with only what a host or the computer
// cannot take in a file name swapped for a look-alike, cut where a word (or at least a whole
// letter or emoji) ends, and the extension of the file's real format. No DOM and no app state, so
// the unit tests run it as it is.
//
// What the hosts do with a name (see Qortal GO's receivedFileName.ts and downloadFromLocation.ts,
// Qortal Hub's electron save dialog, Chromium's net::GenerateFileName):
// - GO, a file handed over whole (SAVE_FILE with a blob): control, bidi and zero-width characters
//   go, `/ \ ? % * : | " < >` become "_", dots and spaces at the ends go, 200 UTF-16 units at most.
// - GO, a file GO fetches itself (SAVE_FILE with a location): only ASCII letters, digits, spaces,
//   "_" and "-" are kept, and spaces become "_" (goLocationName below).
// - Hub, a file handed over whole: Hub hands it to the browser as a download, and Chromium names it
//   (base::i18n::ReplaceIllegalCharactersInPath): `" * / : < > ? \ |`, control and every format
//   character (zero-width joiners and emoji tag letters too) become "_", and so do a space, a dot
//   or a "~" at either end.
// - Hub, a file it streams itself (SAVE_FILE with a location): its Save window gets the name as it
//   is; the computer's own rules (Windows refuses `\ / : * ? " < > |`, a dot or space at the end
//   and device names such as CON; Linux takes 255 bytes).

/**
 * Who takes the name: 'go' (Qortal GO, a whole file), 'hub' (a whole file handed to Qortal Hub or
 * a browser: Chromium's download rules), 'hub-location' (Qortal Hub's Save window, for a file Hub
 * streams from the node itself).
 */
export type SaveHost = 'go' | 'hub' | 'hub-location';

/** What a host or computer refuses, and the look-alike it becomes (as yt-dlp does). */
const LOOK_ALIKE: Record<string, string> = {
  '/': '⧸',
  '\\': '⧹',
  ':': '：',
  '*': '＊',
  '?': '？',
  '"': '＂',
  '<': '＜',
  '>': '＞',
  '|': '｜',
};
const REFUSED = /[/\\:*?"<>|]/g;
/** GO also turns "%" into "_". */
const REFUSED_GO = /[/\\:*?"<>|%]/g;

/** Line breaks and tabs, with the spaces next to them: one space. Other spaces stay as they are. */
const BREAKS = / *[\t\n\r\v\f\u0085\u2028\u2029][\t\n\r\v\f\u0085\u2028\u2029 ]*/g;
/** Other control characters, bidi controls (they can make a name read backwards) and non-characters. */
const CONTROLS = /[\p{Cc}\p{Noncharacter_Code_Point}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
/** Other invisible format characters (zero-width space, soft hyphen, BOM, …); the joiners that make up emoji and some scripts, and emoji tag letters, stay. */
const FORMAT_KEEP_JOINERS = /(?!\u200C|\u200D|[\u{E0020}-\u{E007F}])\p{Cf}/gu;
/** GO removes every one of them, the joiners too, and Chromium would turn them into "_": so the name shown is the name saved. */
const FORMAT_ALL = /\p{Cf}/gu;
/** Windows device names, also with an extension after them ("CON.txt"). */
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
/** What a name may not end with once it is cut: a space, a dot, a dash, an opening bracket, a separator. */
const LOOSE_END = /[\s.,;:\-–—_·•｜：/⧸\\⧹(（[【{「『]+$/u;

/** Whole names at most this long: 150 UTF-16 units and 240 UTF-8 bytes (GO takes 200 units, Linux 255 bytes). */
export const MAX_NAME_UNITS = 150;
export const MAX_NAME_BYTES = 240;

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** Lone surrogates (half an emoji) go. */
const wellFormed = (s: string) => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');

/** The characters as a reader sees them (a letter with its marks, a whole emoji), so a cut never splits one. */
function graphemes(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  return Array.from(s);
}

/** Dots and spaces at either end go (a leading dot hides a file, a trailing one is dropped by Windows). */
const trimEnds = (s: string) => s.replace(/^[\s.]+/u, '').replace(/[\s.]+$/u, '');

/**
 * The title cleaned for a file name, without an extension: everything kept but what `host` or the
 * computer cannot take. Empty when nothing is left (only control characters, only dots).
 */
export function cleanTitle(title: string, host: SaveHost = 'hub'): string {
  let s = wellFormed(String(title ?? '')).normalize('NFC');
  s = s.replace(BREAKS, ' ').replace(CONTROLS, '');
  s = s.replace(host === 'hub-location' ? FORMAT_KEEP_JOINERS : FORMAT_ALL, '');
  s = s.replace(host === 'go' ? REFUSED_GO : REFUSED, (c) => (c === '%' ? '％' : LOOK_ALIKE[c]));
  s = trimEnds(s);
  // Chromium turns a "~" at the start of a download's name into "_".
  if (host === 'hub') s = s.replace(/^~/, '～');
  // "CON", "Con. Air", "nul.tar": Windows takes the part before the first dot as the device.
  const first = s.split('.')[0].trimEnd();
  if (DEVICE.test(first)) s = `${first}_${s.slice(first.length)}`;
  return s;
}

/**
 * Cuts `stem` so that `stem.ext` fits MAX_NAME_UNITS and MAX_NAME_BYTES: after a whole word when one
 * ends in the last part of what fits, else after a whole character; no dangling space, dot or
 * separator at the end.
 */
function fit(stem: string, ext: string): string {
  const roomUnits = MAX_NAME_UNITS - (ext ? ext.length + 1 : 0);
  const roomBytes = MAX_NAME_BYTES - (ext ? utf8(ext) + 1 : 0);
  if (stem.length <= roomUnits && utf8(stem) <= roomBytes) return stem;
  let kept = '';
  let units = 0;
  let bytes = 0;
  for (const g of graphemes(stem)) {
    const b = utf8(g);
    if (units + g.length > roomUnits || bytes + b > roomBytes) break;
    kept += g;
    units += g.length;
    bytes += b;
  }
  // The last space of any kind (a CJK title's ideographic space too).
  const space = kept.search(/\s\S*$/u);
  if (space >= kept.length * 0.6) kept = kept.slice(0, space);
  return trimEnds(kept.replace(LOOSE_END, ''));
}

/**
 * The file name for a save: `title` cleaned for `host` (cleanTitle), cut to fit, then `.ext`.
 * `fallback` (cleaned the same way) when nothing of the title is left.
 */
export function fileNameFor(title: string, ext: string, opts: { host?: SaveHost; fallback?: string } = {}): string {
  const host = opts.host ?? 'hub';
  const e = ext.replace(/^\.+/, '').toLowerCase();
  const stem = fit(cleanTitle(title, host), e) || fit(cleanTitle(opts.fallback ?? '', host), e) || 'video';
  return e ? `${stem}.${e}` : stem;
}

/**
 * The name GO gives a file it fetches itself (SAVE_FILE with a location): Qortal GO's
 * normalizeFilename (downloadFromLocation.ts), then its cleanFileName (a leading dot goes).
 */
export function goLocationName(input: string, maxLength = 120): string {
  if (!input) return 'file';
  const lastDot = input.lastIndexOf('.');
  const hasExtension = lastDot > 0;
  const namePart = hasExtension ? input.slice(0, lastDot) : input;
  const extension = hasExtension ? input.slice(lastDot).toLowerCase() : '';
  let n = namePart.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  n = n.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
  n = n.replace(/[^a-zA-Z0-9 _-]/g, '');
  n = n.replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  const allowed = maxLength - extension.length;
  if (n.length > allowed) n = n.slice(0, allowed);
  return trimEnds(n + extension);
}

/** The name GO ends up with, as it can be asked for: GO then leaves it as it is (one cut at a "_" would lose that too). */
export const goSettledName = (input: string): string => goLocationName(goLocationName(input));

/** True when GO's own renaming (goLocationName) leaves something of `name.ext` before the extension. */
export const goKeepsAName = (filename: string): boolean => goLocationName(filename).lastIndexOf('.') > 0;

// ---------------------------------------------------------------- the format

export interface MediaFormat {
  /** Without the dot. */
  ext: string;
  /** The type that goes with `ext` (Android keeps an extension only when the type agrees with it). */
  mime: string;
  /** "MP4", "WebM", … */
  label: string;
}

const MP4: MediaFormat = { ext: 'mp4', mime: 'video/mp4', label: 'MP4' };
const MOV: MediaFormat = { ext: 'mov', mime: 'video/quicktime', label: 'MOV' };
const WEBM: MediaFormat = { ext: 'webm', mime: 'video/webm', label: 'WebM' };
const MKV: MediaFormat = { ext: 'mkv', mime: 'video/x-matroska', label: 'MKV' };
const AVI: MediaFormat = { ext: 'avi', mime: 'video/x-msvideo', label: 'AVI' };
const OGV: MediaFormat = { ext: 'ogv', mime: 'video/ogg', label: 'Ogg' };
const GP3: MediaFormat = { ext: '3gp', mime: 'video/3gpp', label: '3GP' };
const FLV: MediaFormat = { ext: 'flv', mime: 'video/x-flv', label: 'FLV' };
const TS: MediaFormat = { ext: 'ts', mime: 'video/mp2t', label: 'MPEG-TS' };
const MPG: MediaFormat = { ext: 'mpg', mime: 'video/mpeg', label: 'MPEG' };
const M4A: MediaFormat = { ext: 'm4a', mime: 'audio/mp4', label: 'M4A' };

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** The format a listing's MIME type names; MP4 when it names none. */
export function formatOfMime(mime?: string | null): MediaFormat {
  const t = (mime || '').toLowerCase();
  if (t.includes('webm')) return WEBM;
  if (t.includes('quicktime')) return MOV;
  if (t.includes('matroska')) return MKV;
  if (t.includes('msvideo') || t.includes('avi')) return AVI;
  if (t.includes('ogg')) return OGV;
  if (t.includes('3gpp')) return GP3;
  if (t.includes('flv')) return FLV;
  if (t.includes('mp2t')) return TS;
  if (t === 'video/mpeg') return MPG;
  return MP4;
}

/** The Matroska DocType ("webm" or "matroska") from the start of an EBML file, or null. */
function ebmlDocType(b: Uint8Array): string | null {
  for (let i = 4; i + 3 < b.length; i++) {
    if (b[i] !== 0x42 || b[i + 1] !== 0x82) continue;
    const first = b[i + 2];
    let len = 0;
    let size = 0;
    for (let k = 0; k < 8; k++) {
      if (first & (0x80 >> k)) {
        len = k + 1;
        size = first & (0xff >> (k + 1));
        break;
      }
    }
    if (!len) return null;
    for (let k = 1; k < len; k++) size = size * 256 + (b[i + 2 + k] ?? 0);
    const at = i + 2 + len;
    if (size <= 0 || size > 32 || at + size > b.length) return null;
    return ascii(b, at, size).replace(/\0+$/, '');
  }
  return null;
}

/**
 * The real format of a file from its first bytes (a few KB), as it is saved: the extension and
 * type. `mime` (the listing's) decides when the bytes say nothing.
 */
export function mediaFormat(head: Uint8Array | null | undefined, mime?: string | null): MediaFormat {
  const b = head ?? new Uint8Array();
  if (b.length >= 12) {
    const box = ascii(b, 4, 4);
    if (box === 'ftyp') {
      const brand = ascii(b, 8, 4);
      if (brand === 'qt  ') return MOV;
      if (/^3g[p2]/.test(brand)) return GP3;
      if (brand === 'M4A ' || brand === 'M4B ') return M4A;
      return MP4;
    }
    // Old QuickTime files start with their boxes, no ftyp.
    if (['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(box)) return MOV;
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'AVI ') return AVI;
  }
  if (b.length >= 4) {
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
      const doc = ebmlDocType(b);
      if (doc === 'webm') return WEBM;
      if (doc === 'matroska') return MKV;
      return formatOfMime(mime) === WEBM ? WEBM : MKV;
    }
    if (ascii(b, 0, 4) === 'OggS') return OGV;
    if (ascii(b, 0, 3) === 'FLV') return FLV;
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xba) return MPG;
    if (b[0] === 0x47 && b.length > 188 && b[188] === 0x47) return TS;
  }
  return formatOfMime(mime);
}

/** GO's folder for a saved file, as GO names it ("Documents/Qortal Go/Videos"); mobileFileSave.ts. */
export function goFolderFor(mime: string): string {
  const base = 'Documents/Qortal Go';
  if (mime.startsWith('video/')) return `${base}/Videos`;
  if (mime.startsWith('audio/')) return `${base}/Audio`;
  return `${base}/Documents`;
}
