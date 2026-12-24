// A video's transcript from its subtitles (src/qt/lib/subtitles/transcript.ts and read.ts): the
// bodies Q-Tube stores (its JSON with base64, plain base64, raw SRT / WebVTT / ASS), the lines with
// their times, the line playing at a moment, and the search.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-transcript.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBody } from '../src/qt/lib/subtitles/read.ts';
import { lineAt, matchingLines, matchRanges, searchIndex, shiftedLines, transcriptFromBody, transcriptLines } from '../src/qt/lib/subtitles/transcript.ts';
import { parseCues } from '../src/qt/lib/subtitles/cues.ts';

const SRT = `1
00:00:01,000 --> 00:00:03,500
Hello <i>there</i>,
general Kenobi.

2
00:00:04,000 --> 00:00:06,000
Café au lait

3
00:01:02,250 --> 00:01:05,000
The last line
`;

const VTT = `WEBVTT
Kind: captions

NOTE a note that is no line

intro
00:00.500 --> 00:02.000 line:0 align:start
<v Narrator>First words</v>

00:00:02.000 --> 00:00:04.000
Second &amp; third
`;

const ASS = `[Script Info]
Title: test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}Hi{\\i0} there\\Nfriend
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Comma, inside
`;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const texts = (lines) => lines.map((l) => l.text);

test('SRT: one line per cue, tags left out, lines joined', () => {
  const lines = transcriptFromBody(SRT);
  assert.deepEqual(texts(lines), ['Hello there, general Kenobi.', 'Café au lait', 'The last line']);
  assert.equal(lines[0].start, 1);
  assert.equal(lines[0].end, 3.5);
  assert.equal(lines[2].start, 62.25);
});

test('WebVTT: header, cue ids, notes and settings are no lines', () => {
  const lines = transcriptFromBody(VTT);
  assert.deepEqual(texts(lines), ['First words', 'Second & third']);
  assert.equal(lines[0].start, 0.5);
  assert.equal(lines[1].start, 2);
});

test('ASS: dialogue lines, override blocks left out, commas in the text kept', () => {
  const lines = transcriptFromBody(ASS);
  assert.deepEqual(texts(lines), ['Hi there friend', 'Comma, inside']);
  assert.equal(lines[0].start, 1);
});

test("Q-Tube's stored body: JSON with the file in base64 (subtitleData), also as a data: URL", () => {
  assert.deepEqual(texts(transcriptFromBody(JSON.stringify({ subtitleData: b64(SRT), language: 'en', filename: 'x.srt' }))), ['Hello there, general Kenobi.', 'Café au lait', 'The last line']);
  assert.deepEqual(texts(transcriptFromBody(JSON.stringify({ subtitleData: `data:text/vtt;base64,${b64(VTT)}` }))), ['First words', 'Second & third']);
  // Subscreen's field name.
  assert.deepEqual(texts(transcriptFromBody(JSON.stringify({ data: b64(ASS) }))), ['Hi there friend', 'Comma, inside']);
  assert.equal(readBody(JSON.stringify({ subtitleData: b64(SRT), language: 'en' })).language, 'en');
});

test('a plain base64 body, and one with a byte-order mark', () => {
  assert.deepEqual(texts(transcriptFromBody(b64(VTT))), ['First words', 'Second & third']);
  assert.deepEqual(texts(transcriptFromBody(`\uFEFF${SRT}`)).length, 3);
});

test('an old file in windows-1252 reads right', () => {
  const bytes = Buffer.from('1\r\n00:00:01,000 --> 00:00:02,000\r\nCaf\xe9\r\n', 'latin1');
  assert.deepEqual(texts(transcriptFromBody(JSON.stringify({ subtitleData: bytes.toString('base64') }))), ['Café']);
});

test('a body with no lines says so', () => {
  assert.throws(() => transcriptFromBody('WEBVTT\n\n'), /No subtitle lines/);
});

test('a cue that repeats the one before is joined to it; the same words later stay', () => {
  const cues = parseCues(`1\n00:00:01,000 --> 00:00:02,000\nAgain\n\n2\n00:00:02,000 --> 00:00:03,000\nAgain\n\n3\n00:00:09,000 --> 00:00:10,000\nAgain\n`);
  const lines = transcriptLines(cues);
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[0].start, lines[0].end], [1, 3]);
  assert.equal(lines[1].start, 9);
});

test('the line playing at a moment: the last one started, also in a gap', () => {
  const lines = transcriptFromBody(SRT);
  assert.equal(lineAt(lines, 0), -1);
  assert.equal(lineAt(lines, 1), 0);
  assert.equal(lineAt(lines, 0.96), 0); // a seek lands a hair before
  assert.equal(lineAt(lines, 3.9), 0);
  assert.equal(lineAt(lines, 4), 1);
  assert.equal(lineAt(lines, 30), 1);
  assert.equal(lineAt(lines, 999), 2);
  assert.equal(lineAt([], 5), -1);
});

test('search: any case, accents ignored, every line when empty', () => {
  const lines = transcriptFromBody(SRT);
  const index = searchIndex(lines);
  assert.deepEqual(matchingLines(index, ''), [0, 1, 2]);
  assert.deepEqual(matchingLines(index, '  '), [0, 1, 2]);
  assert.deepEqual(matchingLines(index, 'cafe'), [1]);
  assert.deepEqual(matchingLines(index, 'CAFÉ'), [1]);
  assert.deepEqual(matchingLines(index, 'line'), [2]);
  assert.deepEqual(matchingLines(index, 'general   kenobi'), [0]);
  assert.deepEqual(matchingLines(index, 'nowhere'), []);
});

test('search marks: where each match is in the text as written', () => {
  assert.deepEqual(matchRanges('Café au lait, café!', 'cafe'), [[0, 4], [14, 18]]);
  assert.deepEqual(matchRanges('Hello there', 'THERE'), [[6, 11]]);
  assert.deepEqual(matchRanges('🎵 la la', 'la'), [[3, 5], [6, 8]]);
  // A letter written with a separate accent mark is one match with it.
  assert.deepEqual(matchRanges('cafe\u0301 noir', 'café'), [[0, 5]]);
  assert.deepEqual(matchRanges('anything', ''), []);
  assert.deepEqual(matchRanges('aaaa', 'aa'), [[0, 2], [2, 4]]);
  // Plain ASCII lines take a shorter way: the same answers.
  assert.deepEqual(matchRanges('The Cafe and the CAFE', 'cafe'), [[4, 8], [17, 21]]);
  assert.deepEqual(matchRanges('Plain words only', 'café'), []);
  assert.deepEqual(matchRanges('Two  spaces', 'two spaces'), []);
  assert.deepEqual(matchRanges('Two spaces', '  two   spaces '), [[0, 10]]);
});

test('the lines follow the timing set in the player', () => {
  const lines = [
    { start: 2, end: 4, text: 'a' },
    { start: 10, end: 12, text: 'b' },
  ];
  assert.equal(shiftedLines(lines, 0), lines);
  assert.deepEqual(shiftedLines(lines, 5).map((l) => [l.start, l.end]), [[7, 9], [15, 17]]);
  assert.deepEqual(shiftedLines(lines, -3).map((l) => [l.start, l.end]), [[0, 1], [7, 9]]);
  assert.equal(lineAt(shiftedLines(lines, 5), 10), 0);
});
