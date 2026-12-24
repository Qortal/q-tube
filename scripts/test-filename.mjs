// The name a saved video or sound gets (src/qt/lib/fileName.ts): the title as it is, only what a
// host or computer refuses swapped for a look-alike, cut at a whole word or character, and the
// extension of the file's real format.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-filename.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanTitle, fileNameFor, goFolderFor, goKeepsAName, goLocationName, MAX_NAME_BYTES, MAX_NAME_UNITS, mediaFormat } from '../src/qt/lib/fileName.ts';

const bytes = (s) => new TextEncoder().encode(s).length;
/** What Qortal GO does to a name it is handed with a blob (receivedFileName.ts cleanFileName). */
const goClean = (name) =>
  name
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/gu, '');
/**
 * What Chromium does to the name of a download (base::i18n::ReplaceIllegalCharactersInPath, the
 * sets `[["*\/:<>?\\|][:Cc:][:Cf:]]` anywhere and `[[:WSpace:][.~]]` at either end), which is how
 * Qortal Hub names a file it is handed whole.
 */
const chromiumClean = (name) => {
  const cps = Array.from(name);
  const end = (i) => i === 0 || i === cps.length - 1;
  return cps.map((c, i) => (/["*/:<>?\\|\p{Cc}\p{Cf}\p{Noncharacter_Code_Point}]/u.test(c) || (end(i) && /[\p{White_Space}.~]/u.test(c)) ? '_' : c)).join('');
};
/** Characters Windows refuses in a name. */
const WINDOWS = /[\\/:*?"<>|\u0000-\u001f]/;

test('the title in the screenshot keeps every word, the bar becomes a look-alike', () => {
  const title = 'headphones on. world off. | 1h45 deep focus ambient';
  assert.equal(fileNameFor(title, 'm4a', { host: 'go' }), 'headphones on. world off. ｜ 1h45 deep focus ambient.m4a');
  assert.equal(fileNameFor(title, 'mp4', { host: 'hub' }), 'headphones on. world off. ｜ 1h45 deep focus ambient.mp4');
  // GO saves a blob's name as it is: nothing of it turns into "_".
  const name = fileNameFor(title, 'm4a', { host: 'go' });
  assert.equal(goClean(name), name);
});

test('every character a host refuses becomes its look-alike, and only those', () => {
  assert.equal(cleanTitle('A/B\\C:D*E?F"G<H>I|J'), 'A⧸B⧹C：D＊E？F＂G＜H＞I｜J');
  // % is fine on a computer, GO turns it into "_": there it becomes its full-width look-alike.
  assert.equal(cleanTitle('100% Pure', 'hub'), '100% Pure');
  assert.equal(cleanTitle('100% Pure', 'go'), '100％ Pure');
  // Everything else a title holds stays.
  const plain = "Tom & Jerry's #1 [Live] {2026} ~ $5 = 50% off! @home ^_^ (part 2), café; naïve + œuvre";
  assert.equal(cleanTitle(plain, 'hub'), plain);
  assert.ok(!WINDOWS.test(fileNameFor(plain, 'mp4')));
});

test('emoji are kept whole; their joiners go where the host would break them', () => {
  const title = '👨\u200D👩\u200D👧 Family trip 🎉🇯🇵 🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} 👍🏽 ❤️\u200D🔥';
  // Hub's Save window for a file it streams itself takes the name as it is.
  assert.equal(fileNameFor(title, 'mp4', { host: 'hub-location' }), `${title}.mp4`);
  // A whole file: Chromium would turn the joiners and tag letters into "_", GO removes them.
  for (const host of ['hub', 'go']) {
    const name = fileNameFor(title, 'mp4', { host });
    assert.equal(name, '👨👩👧 Family trip 🎉🇯🇵 🏴 👍🏽 ❤️🔥.mp4', host);
    assert.equal(chromiumClean(name), name, `${host}: nothing for Chromium to change`);
    assert.equal(goClean(name), name, `${host}: nothing for GO to change`);
  }
});

test('Hub: Chromium leaves the name of a whole file as it is, whatever the title holds', () => {
  const titles = [
    'headphones on. world off. | 1h45 deep focus ambient',
    '🧑\u200D💻 coding live',
    'می\u200Cخواهم',
    '~ tilde first and last ~',
    '  .~hidden~.  ',
    'A/B\\C:D*E?F"G<H>I|J',
    '\u200Fمرحبا\u200F \u2067world\u2069',
    '深夜の\u3000ローファイ\u3000🎧',
    'zero\u200Bwidth\u00ADsoft\uFEFFbom\uFDD0\uFFFE end',
    "Tom & Jerry's #1 [Live] {2026} ~ $5 = 50% off!",
  ];
  for (const t of titles) {
    const name = fileNameFor(t, 'm4a', { host: 'hub' });
    assert.equal(chromiumClean(name), name, `${JSON.stringify(t)} → ${name}`);
    assert.ok(!WINDOWS.test(name), name);
  }
  assert.equal(cleanTitle('~ tilde first and last ~', 'hub'), '～ tilde first and last ~');
  assert.equal(cleanTitle('~ tilde', 'go'), '~ tilde');
  assert.equal(cleanTitle('~ tilde', 'hub-location'), '~ tilde');
  assert.equal(cleanTitle('zero\u200Bwidth\u00ADsoft\uFEFFbom\uFDD0\uFFFE end', 'hub'), 'zerowidthsoftbom end');
});

test('right-to-left titles stay; bidi controls that could reverse the name go', () => {
  assert.equal(fileNameFor('مرحبا بالعالم', 'mp4'), 'مرحبا بالعالم.mp4');
  assert.equal(fileNameFor('שלום עולם', 'm4a', { host: 'go' }), 'שלום עולם.m4a');
  // An override that would make "gpj.exe" read as "exe.jpg", and marks around the words.
  assert.equal(cleanTitle('holiday\u202Egpj.exe'), 'holidaygpj.exe');
  assert.equal(cleanTitle('\u200Fمرحبا\u200F \u2067world\u2069'), 'مرحبا world');
  // Persian's zero-width non-joiner stays where the name is taken as it is (Hub's Save window for a
  // file it streams); a whole file loses it (GO removes it, Chromium would make it "_").
  assert.equal(cleanTitle('می\u200Cخواهم', 'hub-location'), 'می\u200Cخواهم');
  assert.equal(cleanTitle('می\u200Cخواهم', 'hub'), 'میخواهم');
  assert.equal(cleanTitle('می\u200Cخواهم', 'go'), 'میخواهم');
});

test('a very long title is cut after a whole word, within the limits, never inside a character', () => {
  const words = 'The quick brown fox jumps over the lazy dog and keeps running far away from home '.repeat(4);
  const name = fileNameFor(words, 'mp4');
  assert.ok(name.length <= MAX_NAME_UNITS && bytes(name) <= MAX_NAME_BYTES, name);
  assert.ok(words.startsWith(name.slice(0, -4)), 'the start of the title, unchanged');
  assert.match(name, /[a-z]\.mp4$/, 'ends on a whole word, no space or dot before the extension');
  assert.ok(words.split(' ').includes(name.slice(0, -4).split(' ').pop()), 'the last word is whole');
  // Japanese: 3 bytes a character, so the byte limit cuts first; no space to cut at, so a whole character.
  const jp = '日本語のタイトル'.repeat(30);
  const j = fileNameFor(jp, 'mp4');
  assert.ok(bytes(j) <= MAX_NAME_BYTES && jp.startsWith(j.slice(0, -4)), j);
  // Emoji at the cut: a whole emoji or none, never half of one (or of a flag, or of a family).
  for (const e of ['😀', '🇯🇵', '👨\u200D👩\u200D👧', '👍🏽']) {
    for (const host of ['hub', 'hub-location', 'go']) {
      // As the host gets it (a family as three emoji without its joiners, but for Hub's own Save
      // window): the cut falls between two of its characters as a reader sees them.
      const all = cleanTitle(e.repeat(6), host);
      const ends = new Set([0]);
      let at = 0;
      for (const g of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(all)) ends.add((at += g.segment.length));
      for (let pad = 140; pad <= 150; pad++) {
        const n = fileNameFor('a'.repeat(pad) + e.repeat(6), 'm4a', { host });
        const rest = n.slice(0, -4).replace(/^a+/, '');
        assert.ok(n.length <= MAX_NAME_UNITS, `${host} ${pad} ${e}: ${n.length}`);
        assert.ok(all.startsWith(rest) && ends.has(rest.length), `${host} ${pad} ${e}: a broken emoji (${rest})`);
      }
    }
  }
  // An accent with its own combining mark stays with its letter.
  const marks = 'é'.repeat(200);
  assert.ok(fileNameFor(marks, 'mp4').normalize('NFD').length % 2 === 0);
});

test('a cut never leaves a separator, an opening bracket or a dot before the extension', () => {
  const t = `${'word '.repeat(27)}aaaa | (part two) - the end.`;
  const name = fileNameFor(t, 'mp4');
  assert.doesNotMatch(name, /[\s.｜(\-]\.mp4$/, name);
});

test('only characters a host refuses: their look-alikes; nothing at all left: the fallback', () => {
  assert.equal(fileNameFor('???', 'mp4'), '？？？.mp4');
  assert.equal(fileNameFor('<<>>', 'mp4'), '＜＜＞＞.mp4');
  assert.equal(fileNameFor('|||', 'm4a', { host: 'go' }), '｜｜｜.m4a');
  assert.equal(fileNameFor('\u0000\u0007\u001b', 'mp4', { fallback: 'Video by Ambient Airlines' }), 'Video by Ambient Airlines.mp4');
  assert.equal(fileNameFor('   ', 'm4a'), 'video.m4a');
  assert.equal(fileNameFor('\u200B\u200D', 'mp4', { host: 'go', fallback: '' }), 'video.mp4');
});

test('dots: none at either end (a hidden file, or one Windows cuts), those inside stay', () => {
  assert.equal(fileNameFor('...hidden...', 'mp4'), 'hidden.mp4');
  assert.equal(fileNameFor('Mr. Robot S01E01.', 'mp4'), 'Mr. Robot S01E01.mp4');
  assert.equal(fileNameFor(' . . ', 'mp4'), 'video.mp4');
  assert.equal(fileNameFor('v1.2.3 release notes', 'webm'), 'v1.2.3 release notes.webm');
  assert.equal(fileNameFor('Ends with an ellipsis…', 'mp4'), 'Ends with an ellipsis….mp4');
});

test("Windows' device names get a mark so the file can be made", () => {
  assert.equal(fileNameFor('CON', 'mp4'), 'CON_.mp4');
  assert.equal(fileNameFor('nul', 'mp4'), 'nul_.mp4');
  assert.equal(fileNameFor('Com1', 'mp4'), 'Com1_.mp4');
  assert.equal(fileNameFor('Console wars', 'mp4'), 'Console wars.mp4');
});

test('line breaks and tabs are one space; the spaces of the title stay as they are', () => {
  assert.equal(cleanTitle('line\nbreak\ttab   and\u00A0more'), 'line break tab   and\u00A0more');
  assert.equal(cleanTitle('two lines \r\n\r\n  apart'), 'two lines apart');
  assert.equal(cleanTitle('a | b'), 'a ｜ b');
  // Japanese and Chinese titles space their words with the ideographic space.
  assert.equal(fileNameFor('深夜の\u3000ローファイ\u3000🎧', 'mp4', { host: 'go' }), '深夜の\u3000ローファイ\u3000🎧.mp4');
  assert.equal(fileNameFor('深夜の\u3000ローファイ\u3000🎧', 'mp4'), '深夜の\u3000ローファイ\u3000🎧.mp4');
  // A long one is cut at such a space too.
  const long = `${'ローファイ'.repeat(12)}\u3000${'作業用'.repeat(10)}`;
  assert.equal(fileNameFor(long, 'mp4').slice(0, -4), 'ローファイ'.repeat(12));
});

test('the extension is lower case without a dot of its own', () => {
  assert.equal(fileNameFor('Clip', '.MP4'), 'Clip.mp4');
});

test("GO's own renaming of a file it fetches itself, and when nothing would be left of the name", () => {
  assert.equal(goLocationName('headphones on. world off. ｜ 1h45 deep focus ambient.mp4'), 'headphones_on_world_off_1h45_deep_focus_ambient.mp4');
  assert.equal(goLocationName('Café — “Live”.mp4'), 'Cafe_-_Live.mp4');
  assert.equal(goLocationName('日本語.mp4'), 'mp4');
  assert.equal(goKeepsAName('日本語.mp4'), false);
  assert.equal(goKeepsAName('🎉🎉.mp4'), false);
  assert.equal(goKeepsAName('Café 日本.mp4'), true);
});

// ---------------------------------------------------------------- the format

const box = (type, brand) => new Uint8Array([0, 0, 0, 24, ...Buffer.from(type), ...Buffer.from(brand), 0, 0, 2, 0, ...Buffer.from('isomiso2')]);
const ebml = (doc) => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0x82, 0x80 | doc.length, ...Buffer.from(doc), 0x42, 0x87, 0x81, 0x04]);

test('the format comes from the first bytes, with the type that goes with the extension', () => {
  assert.deepEqual(mediaFormat(box('ftyp', 'isom')), { ext: 'mp4', mime: 'video/mp4', label: 'MP4' });
  assert.equal(mediaFormat(box('ftyp', 'mp42'), 'video/webm').ext, 'mp4', 'the bytes win over the listing');
  assert.equal(mediaFormat(box('ftyp', 'qt  ')).ext, 'mov');
  assert.equal(mediaFormat(box('ftyp', 'qt  ')).mime, 'video/quicktime');
  assert.equal(mediaFormat(box('ftyp', '3gp5')).ext, '3gp');
  assert.equal(mediaFormat(box('ftyp', 'M4A ')).mime, 'audio/mp4');
  assert.equal(mediaFormat(box('moov', 'mvhd')).ext, 'mov');
  assert.deepEqual(mediaFormat(ebml('webm')), { ext: 'webm', mime: 'video/webm', label: 'WebM' });
  assert.deepEqual(mediaFormat(ebml('matroska')), { ext: 'mkv', mime: 'video/x-matroska', label: 'MKV' });
  assert.equal(mediaFormat(new Uint8Array([...Buffer.from('RIFF'), 1, 2, 3, 4, ...Buffer.from('AVI LIST')])).ext, 'avi');
  assert.equal(mediaFormat(new Uint8Array([...Buffer.from('OggS'), 0, 2, 0, 0, 0, 0, 0, 0])).ext, 'ogv');
  assert.equal(mediaFormat(new Uint8Array([...Buffer.from('FLV'), 1, 5, 0, 0, 0, 9])).ext, 'flv');
  const ts = new Uint8Array(400);
  ts[0] = ts[188] = ts[376] = 0x47;
  assert.equal(mediaFormat(ts).ext, 'ts');
});

test('with nothing to read, the listing names the format; MP4 when it names none', () => {
  assert.equal(mediaFormat(null, 'video/webm').ext, 'webm');
  assert.equal(mediaFormat(null, 'video/quicktime').ext, 'mov');
  assert.equal(mediaFormat(null, 'video/x-matroska').mime, 'video/x-matroska');
  assert.equal(mediaFormat(new Uint8Array([1, 2, 3]), '').ext, 'mp4');
  assert.equal(mediaFormat(undefined, undefined).mime, 'video/mp4');
});

test("GO's folder follows the type", () => {
  assert.equal(goFolderFor('video/webm'), 'Documents/Qortal Go/Videos');
  assert.equal(goFolderFor('audio/mp4'), 'Documents/Qortal Go/Audio');
});
