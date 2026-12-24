// Subtitles downloaded with a video (src/qt/lib/subtitles/saveNames.ts, src/qt/lib/fileName.ts):
// the files' names, which players match with the video's, and which tracks are ticked at the start.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-subtitle-files.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileNameFor, goLocationName, goSettledName } from '../src/qt/lib/fileName.ts';
import { likeLastTime, nextPicks, subtitleStems } from '../src/qt/lib/subtitles/saveNames.ts';

const track = (tag, kind = 'subtitles', name = 'Channel') => ({ id: `${name}/${tag}-${kind}`, tag, kind, name });
const bytes = (s) => new TextEncoder().encode(s).length;
const pick = (tag, kind = 'subtitles') => ({ tag, kind });

test('named like the video, with the language and the kind', () => {
  const tracks = [track('en'), track('en', 'sdh'), track('pt-BR'), track('fr', 'forced'), track('en', 'commentary')];
  assert.deepEqual(subtitleStems('The Movie (1968)', tracks), [
    'The Movie (1968).en',
    'The Movie (1968).en.sdh',
    'The Movie (1968).pt-BR',
    'The Movie (1968).fr.forced',
    'The Movie (1968).en.commentary',
  ]);
});

test('two of the same language and kind never get one name', () => {
  const same = [track('en'), track('en', 'subtitles', 'Someone'), track('en', 'subtitles', 'Else')];
  assert.deepEqual(subtitleStems('Movie', same), ['Movie.en', 'Movie.en.2', 'Movie.en.3']);
  // File systems that do not tell capitals apart.
  assert.deepEqual(subtitleStems('Movie', [track('pt-BR'), track('pt-br')]), ['Movie.pt-BR', 'Movie.pt-br.2']);
});

test('without a known language the name is the video\'s own', () => {
  assert.deepEqual(subtitleStems('Movie', [track(null), track(null), track(null, 'sdh')]), ['Movie', 'Movie.2', 'Movie.sdh']);
});

test('a name never gets longer than a file name may be, and stays one of its own', () => {
  const tags = ['zh-Hant-TW', 'sr-Latn-RS', 'en', null];
  const kinds = ['subtitles', 'sdh', 'forced', 'commentary'];
  for (const title of ['深夜の映画'.repeat(40), 'é'.repeat(300), 'A film with a long name '.repeat(20), '🎧'.repeat(120)]) {
    const stem = fileNameFor(title, 'webm').replace(/\.webm$/, '');
    const tracks = tags.flatMap((t) => kinds.flatMap((k) => [track(t, k), track(t, k, 'Someone')]));
    const names = subtitleStems(stem, tracks);
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, tracks.length);
    for (const n of names) {
      assert.ok(n.startsWith(stem), n);
      assert.ok(bytes(`${n}.srt`) <= 255, `${bytes(`${n}.srt`)} bytes`);
    }
  }
  // The language is the last to go: with room for it, it is there.
  const tight = 'x'.repeat(243);
  assert.deepEqual(subtitleStems(tight, [track('zh-Hant-TW', 'commentary')]), [`${tight}.zh`]);
});

test('the name Qortal GO gives a file it fetches itself, asked for as it is, stays', () => {
  const titles = [
    'The Movie (1968) · Restored: 4K',
    'Amélie – Le Fabuleux Destin',
    `${'a'.repeat(114)} ${'b'.repeat(40)}`,
    `${'word '.repeat(60)}`,
    '--- _ Movie _ ---',
  ];
  // Cut in the middle of "_" or "-": what GO would trim the next time.
  for (let n = 100; n < 125; n++) titles.push(`${'a'.repeat(n)} - ${'b'.repeat(30)}`);
  for (const t of titles)
    for (const ext of ['webm', 'mp4', 'mkv']) {
      const name = goSettledName(`${t}.${ext}`);
      assert.equal(goLocationName(name), name, name);
      // The same for the ending the video turns out to have.
      const stem = goSettledName(`${t}.webm`).slice(0, -5);
      assert.equal(goLocationName(`${stem}.${ext}`), `${stem}.${ext}`);
    }
});

test('ticked again: the same language and kind, else a variant, else the other full ones', () => {
  const en = track('en');
  const enCC = track('en', 'sdh');
  const enGB = track('en-GB');
  const forced = track('en', 'forced');
  const es = track('es');
  assert.deepEqual(likeLastTime([enGB, en, enCC, es], [pick('en')]), [en]);
  assert.deepEqual(likeLastTime([enCC, enGB, es], [pick('en')]), [enGB]);
  assert.deepEqual(likeLastTime([forced, enCC, es], [pick('en')]), [enCC]);
  assert.deepEqual(likeLastTime([forced, en], [pick('en', 'sdh')]), [en]);
  assert.deepEqual(likeLastTime([en, enCC], [pick('en', 'forced')]), []);
  assert.deepEqual(likeLastTime([forced], [pick('en')]), []);
  assert.deepEqual(likeLastTime([en, es], [pick('es'), pick('en')]), [es, en]);
  // One track is not ticked for two.
  assert.deepEqual(likeLastTime([enCC], [pick('en'), pick('en', 'sdh')]), [enCC]);
  assert.deepEqual(likeLastTime([track(null), en], [pick('fr')]), []);
});

test('the first of the video\'s order is ticked: its channel\'s own before the community\'s', () => {
  const own = track('en');
  const other = track('en', 'subtitles', 'Someone');
  assert.deepEqual(likeLastTime([own, other], [pick('en')]), [own]);
});

test('an episode without a language does not end it for the next one', () => {
  const en = track('en');
  const es = track('es');
  // Saved English; the next episode only has Spanish, and the video is saved alone.
  assert.deepEqual(nextPicks([en, es], [en], [], null), [pick('en')]);
  assert.deepEqual(nextPicks([es], [], [], [pick('en')]), [pick('en')]);
  // English is there and was unticked: not proposed again.
  assert.deepEqual(nextPicks([en, es], [], [en], [pick('en')]), []);
  assert.deepEqual(nextPicks([en, es], [es], [en], [pick('en'), pick('fr')]), [pick('es'), pick('fr')]);
});

test('before the first choice: what the player shows is proposed until it is said no to', () => {
  const en = track('en');
  const ru = track('ru');
  // Nothing to propose and nothing saved: nothing was decided.
  assert.equal(nextPicks([ru], [], [], null), null);
  // It was proposed and unticked.
  assert.deepEqual(nextPicks([en], [], [en], null), []);
  // A track without a language cannot be told again.
  assert.deepEqual(nextPicks([track(null), en], [track(null), en], [], null), [pick('en')]);
});
