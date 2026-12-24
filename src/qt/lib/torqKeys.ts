// Torq's identifiers are made of short hashes: base64 of SHA-256(salt + word), with + / _ made
// . ~ ! and no '=' at the end. Synchronous (sha256.ts), so lists of them are quick to make.
// Also the check of a Rev's like emoji, which Rev documents need. Kept small and apart from
// revSocialFormat.ts so the Revs on Home do not load the rest. Nothing here reads, sends or
// touches React (scripts/test-revsocial.mjs tests it).
import { sha256 } from './sha256.ts';

/** Torq's public salt. */
export const TORQ_SALT = '6hMqDBxky6j1G2wZEHgIiOeApj3x3CP8LQwg0Ok0RVc=';

const hashes = new Map<string, string>();
/** The first `n` characters of Torq's hash of `word` (qapp-core's hashString; UTF-8, case-sensitive). */
export function torqHash(word: string, n: number): string {
  const key = `${n}\n${word}`;
  const hit = hashes.get(key);
  if (hit !== undefined) return hit;
  let s = '';
  sha256(TORQ_SALT + word).forEach((b) => (s += String.fromCharCode(b)));
  const out = btoa(s)
    .replace(/\+/g, '.')
    .replace(/\//g, '~')
    .replace(/_/g, '!')
    .replace(/=+$/, '')
    .slice(0, n);
  if (hashes.size > 5000) hashes.clear();
  hashes.set(key, out);
  return out;
}

/** A Rev's identifier: hash('quitter', 14) - hash('REV', 6) - hash('ROOT', 14) - 15 letters or digits -v1. */
const REV_ID = /^MhNiRYdzkaP9dz-03RRBX-XrFXaYetyErMdF-[0-9A-Za-z]{15}-v1$/;
export const isRevId = (id: unknown): id is string =>
  typeof id === 'string' && REV_ID.test(id);

/** hash('like', 14): a like is DOCUMENT `<this><hash(Rev or post id, 14)>` under the liker's name. */
export const REV_LIKE_PREFIX = 'x9qg7nNIUHvVit';
/** hash('quitter', 14) - hash('REV_REPLY', 6) -: a reply to a Rev is DOCUMENT `<this><hash(Rev id, 14)>-<15>-v1`. */
export const REV_REPLY_PREFIX = 'MhNiRYdzkaP9dz-49iuX.-';

/** Control characters Torq removes: below 32, 127, and the bidi embeddings and isolates. */
export const isTorqControl = (cp: number) =>
  cp < 32 ||
  cp === 127 ||
  (cp >= 8234 && cp <= 8238) ||
  (cp >= 8294 && cp <= 8297);

const ONE_PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
/**
 * The emoji a Rev's author chose for its likes, when Torq would show it: one picture character
 * (one grapheme), at most 16 UTF-16 units, no controls.
 */
export function revLikeEmoji(v: unknown): string | undefined {
  if (
    typeof v !== 'string' ||
    v.length < 1 ||
    v.length > 16 ||
    !ONE_PICTURE.test(v) ||
    Array.from(v).some((c) => isTorqControl(c.codePointAt(0)!))
  )
    return undefined;
  const Seg = (
    Intl as unknown as {
      Segmenter?: new (
        l?: string,
        o?: { granularity: 'grapheme' }
      ) => { segment(s: string): Iterable<unknown> };
    }
  ).Segmenter;
  const one = Seg
    ? Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(v))
        .length === 1
    : !/[\p{L}\s]/u.test(v) && Array.from(v).length <= 8;
  return one ? v : undefined;
}
