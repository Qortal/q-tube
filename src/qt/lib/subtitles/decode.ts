// Subtitle bytes → text: byte-order marks, strict UTF-8, then the code page that goes with the
// language, then a best guess. Based on Subscreen src/utils/srtWebVtt.ts @ ee4455e; changed: the
// code page by language instead of always windows-1257, and a scored guess without one.
import { baseOf } from './languages.ts';

export interface Decoded {
  text: string;
  /** The WHATWG encoding label used. */
  encoding: string;
  /** False when the encoding was guessed without a language: ask "Does this look right?". */
  confident: boolean;
  /** Other encodings worth offering, best first. */
  candidates: string[];
}

const GUESS_ORDER = ['windows-1252', 'windows-1251', 'windows-1250', 'gb18030', 'big5', 'shift_jis', 'windows-1256'];

/** The legacy code page a language's subtitle files usually come in. */
export function codePageFor(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const t = tag.toLowerCase();
  const b = baseOf(tag) ?? '';
  if (b === 'sr') return t.includes('latn') ? 'windows-1250' : 'windows-1251';
  if (['ru', 'uk', 'bg', 'mk', 'be'].includes(b)) return 'windows-1251';
  if (['pl', 'cs', 'sk', 'hu', 'ro', 'hr', 'sl', 'bs', 'sq'].includes(b)) return 'windows-1250';
  if (['et', 'lv', 'lt'].includes(b)) return 'windows-1257';
  if (b === 'el') return 'windows-1253';
  if (b === 'tr' || b === 'az') return 'windows-1254';
  if (b === 'he' || b === 'yi') return 'windows-1255';
  if (['ar', 'fa', 'ur'].includes(b)) return 'windows-1256';
  if (b === 'vi') return 'windows-1258';
  if (b === 'th') return 'windows-874';
  if (b === 'zh') return /hant|-tw|-hk|-mo/.test(t) ? 'big5' : 'gb18030';
  if (b === 'yue') return 'big5';
  if (b === 'ja') return 'shift_jis';
  if (b === 'ko') return 'euc-kr';
  return 'windows-1252';
}

function tryDecode(bytes: Uint8Array, label: string, fatal = false): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The share of letters among the non-space characters, 0 when the text has replacement characters.
 * Text that is mostly accented Latin letters (Ïðèâåò: Cyrillic read as windows-1252) scores lower.
 */
function letterScore(text: string): number {
  if (text.includes('�')) return 0;
  const sample = text.slice(0, 20_000).replace(/[\s\d:,.\->]+/g, '');
  if (!sample) return 0;
  const letters = sample.match(/\p{L}/gu)?.length ?? 0;
  const accented = sample.match(/[À-ÿ]/g)?.length ?? 0;
  return letters / sample.length - (letters && accented / letters > 0.3 ? 0.5 : 0);
}

const tidy = (t: string) => t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/** Decode a subtitle file. `tagHint` is the track's language, when known. */
export function decodeSubtitleFile(bytes: Uint8Array, tagHint?: string | null): Decoded {
  // 1. A byte-order mark says it all.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: tidy(new TextDecoder('utf-8').decode(bytes.subarray(3))), encoding: 'utf-8', confident: true, candidates: [] };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: tidy(new TextDecoder('utf-16le').decode(bytes.subarray(2))), encoding: 'utf-16le', confident: true, candidates: [] };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: tidy(new TextDecoder('utf-16be').decode(bytes.subarray(2))), encoding: 'utf-16be', confident: true, candidates: [] };
  // 2. Strict UTF-8.
  const utf8 = tryDecode(bytes, 'utf-8', true);
  if (utf8 != null) return { text: tidy(utf8), encoding: 'utf-8', confident: true, candidates: [] };
  // 3. The language's code page.
  const page = codePageFor(tagHint);
  if (page) {
    const t = tryDecode(bytes, page);
    if (t != null) return { text: tidy(t), encoding: page, confident: true, candidates: GUESS_ORDER.filter((e) => e !== page) };
  }
  // 4. No language: the candidate that reads most like text.
  let best = { text: '', encoding: 'windows-1252', score: -1 };
  const scored: { encoding: string; score: number }[] = [];
  for (const enc of GUESS_ORDER) {
    const t = tryDecode(bytes, enc);
    if (t == null) continue;
    const score = letterScore(t);
    scored.push({ encoding: enc, score });
    if (score > best.score) best = { text: t, encoding: enc, score };
  }
  scored.sort((a, b) => b.score - a.score);
  return { text: tidy(best.text), encoding: best.encoding, confident: false, candidates: scored.map((s) => s.encoding).filter((e) => e !== best.encoding) };
}
