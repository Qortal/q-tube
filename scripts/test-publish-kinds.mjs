// What goes along when a publish window becomes another kind (src/qt/components/publish/kindChange.ts).
//
// Run: node --experimental-strip-types --no-warnings --test scripts/test-publish-kinds.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changeKind,
  emptyDraft,
  filedOn,
  hasOwnDetails,
  typedOnly,
} from '../src/qt/components/publish/kindChange.ts';
import { filedAs, genresFor, pickedGenres } from '../src/qt/lib/genres.ts';

const id = (kind, name) => genresFor(kind).find((g) => g.name === name).id;
const file = (name) => ({ name, size: 10, lastModified: 1 });
const A = file('Night Walk.mp4'),
  B = file('Silo S01E02.mp4');
const video = (files, names = [], more = {}) => ({
  kind: 'video',
  name: 'Me',
  openGenres: false,
  videos: files.map((f) => ({
    file: f,
    title: f.name.replace('.mp4', ''),
    description: '',
    cover: `cover of ${f.name}`,
    ...more,
  })),
  form: {
    items: files.map((f) => ({ file: f })),
    filed: filedAs(
      'video',
      names.map((n) => id('video', n))
    ),
    playlist: 'none',
    owner: 'Me',
    plTitle: '',
    plDesc: '',
  },
});
const title = (kind, draft, more = {}) => ({
  kind,
  name: 'Me',
  openGenres: false,
  form: { draft, answered: true },
  ...more,
});

test('a video becomes a movie with its file, title, description, picture and the genres movies have', () => {
  const f = changeKind(
    null,
    {
      ...video([A], ['Comedy', 'Qortal']),
      videos: [
        { file: A, title: 'Night Walk', description: 'In town', cover: 'c' },
      ],
    },
    'movie'
  );
  const d = f.movie.draft;
  assert.equal(d.file, A);
  assert.deepEqual(
    [d.title, d.description, d.coverImage],
    ['Night Walk', 'In town', 'c']
  );
  assert.deepEqual(
    d.genres,
    genresFor('movie').some((g) => g.name === 'Comedy') &&
      genresFor('video').some((g) => g.name === 'Comedy')
      ? [id('movie', 'Comedy')]
      : undefined
  );
});

test('and back: the title typed as a movie, the file, and the categories only videos have', () => {
  const start = video([A], ['Qortal']);
  const movie = changeKind(null, start, 'movie');
  const back = changeKind(
    movie,
    title('movie', { ...movie.movie.draft, title: 'Night Walk 2' }),
    'video'
  );
  assert.deepEqual(
    back.videos.map((v) => [v.file, v.title]),
    [[A, 'Night Walk 2']]
  );
  assert.deepEqual(back.video.filed.genres, start.form.filed.genres);
  assert.equal(back.video.items[0].file, A);
});

test('genres picked in between go along instead', () => {
  const movie = changeKind(null, video([A], ['Qortal']), 'movie');
  const music = id('movie', 'Music');
  const back = changeKind(
    movie,
    title('movie', { ...movie.movie.draft, genres: [music] }),
    'video'
  );
  assert.deepEqual(
    back.video.filed,
    filedOn('video', filedAs('movie', [music]))
  );
  assert.equal(
    pickedGenres(back.video.filed).includes(id('video', 'Qortal')),
    false
  );
});

test('several videos: a movie takes the first, and the others are still there', () => {
  const movie = changeKind(null, video([A, B]), 'movie');
  assert.equal(movie.movie.draft.file, A);
  const back = changeKind(movie, title('movie', movie.movie.draft), 'video');
  assert.deepEqual(
    back.videos.map((v) => v.file),
    [A, B]
  );
  const series = changeKind(movie, title('movie', movie.movie.draft), 'series');
  assert.deepEqual(
    series.videos.map((v) => v.file),
    [A, B]
  );
});

test('episodes in their own order are videos in the order they were picked', () => {
  const series = changeKind(null, video([A, B]), 'series');
  const C = file('Added.mp4');
  const back = changeKind(
    series,
    title('series', {
      ...series.series.draft,
      episodes: [B, C, A].map((f) => ({ file: f })),
    }),
    'video'
  );
  assert.deepEqual(
    back.videos.map((v) => v.file),
    [A, B, C]
  );
});

test('a file taken off the movie is not back, one added instead is', () => {
  const movie = changeKind(null, video([A, B]), 'movie');
  assert.deepEqual(
    changeKind(
      movie,
      title('movie', { ...movie.movie.draft, file: undefined }),
      'video'
    ).videos.map((v) => v.file),
    [B]
  );
  const C = file('Other.mp4');
  const back = changeKind(
    movie,
    title('movie', { ...movie.movie.draft, file: C, title: 'Other' }),
    'video'
  );
  assert.deepEqual(
    back.videos.map((v) => [v.file, v.title, v.cover]),
    [
      [C, 'Other', null],
      [B, 'Silo S01E02', 'cover of Silo S01E02.mp4'],
    ]
  );
});

test('a movie and a series share the year, cast, trailer, poster and description, not a joined series', () => {
  const credits = [{ displayName: 'Ann', role: 'actor' }];
  const d = {
    ...emptyDraft('movie'),
    title: 'Silo',
    description: 'Deep',
    year: 2023,
    credits,
    coverImage: 'p',
    collection: { ref: {}, title: 'x' },
  };
  const series = changeKind(null, title('movie', d), 'series').series.draft;
  assert.deepEqual(
    [
      series.kind,
      series.category,
      series.title,
      series.description,
      series.year,
      series.credits,
      series.coverImage,
      series.collection,
    ],
    ['series', 2, 'Silo', 'Deep', 2023, credits, 'p', undefined]
  );
  const joined = {
    ...series,
    addTo: { ref: { name: 'Me', identifier: 'i' }, title: 'Dark' },
    title: 'Dark',
    year: 2017,
  };
  const first = changeKind(null, title('movie', d), 'series');
  const again = changeKind(first, title('series', joined), 'movie').movie.draft;
  assert.deepEqual(
    [again.title, again.year, again.collection?.title],
    ['Silo', 2023, 'x']
  );
});

test('a poster chosen for the movie stays, the video’s own picture follows the video', () => {
  const movie = changeKind(null, video([A]), 'movie');
  const video2 = changeKind(movie, title('movie', movie.movie.draft), 'video');
  assert.equal(
    changeKind(video2, video([A], [], { cover: 'new' }), 'movie').movie.draft
      .coverImage,
    'new'
  );
  const own = changeKind(
    movie,
    title('movie', { ...movie.movie.draft, coverImage: 'poster' }),
    'video'
  );
  assert.equal(
    changeKind(own, video([A], [], { cover: 'new' }), 'movie').movie.draft
      .coverImage,
    'poster'
  );
});

test('a playlist belongs to one name: under another it is not kept', () => {
  const v = video([A]);
  v.form.playlist = 'pl1';
  const movie = changeKind(null, v, 'movie');
  assert.equal(
    changeKind(movie, title('movie', movie.movie.draft), 'video').video
      .playlist,
    'pl1'
  );
  assert.equal(
    changeKind(
      movie,
      { ...title('movie', movie.movie.draft), name: 'Other' },
      'video'
    ).video.playlist,
    'none'
  );
});

test('after a publish nothing goes along but the name', () => {
  const movie = changeKind(null, video([A]), 'movie');
  assert.deepEqual(
    changeKind(movie, { kind: null, name: 'Me', openGenres: false }, 'video'),
    { name: 'Me', openGenres: false, videos: [] }
  );
});

test('only what does not go along is worth a kept draft', () => {
  const v = video([A]).videos;
  assert.equal(
    hasOwnDetails(
      { ...emptyDraft('movie'), title: 'x', coverImage: v[0].cover },
      v
    ),
    false
  );
  assert.equal(hasOwnDetails({ ...emptyDraft('movie'), year: 1999 }, v), true);
  assert.equal(
    hasOwnDetails({ ...emptyDraft('movie'), coverImage: 'poster' }, v),
    true
  );
});

test('what the app filled in by itself does not count as typed', () => {
  const byFile = (d, f) => d.title === f.name.replace(/\.mp4$/, '');
  const made = {
    file: A,
    title: 'a',
    description: '',
    cover: 'c',
    made: { title: true, cover: true },
  };
  const draft = {
    ...emptyDraft('movie'),
    file: A,
    title: 'a',
    coverImage: 'c',
  };
  const none = typedOnly(draft, [made], () => false);
  assert.equal(none.title, '');
  assert.equal(none.coverImage, undefined);
  // The file's own name, picked in this window.
  const named = {
    ...draft,
    title: A.name.replace(/\.mp4$/, ''),
    coverImage: undefined,
  };
  assert.equal(typedOnly(named, [], byFile).title, '');
  // Typed or chosen by the publisher: kept.
  const mine = typedOnly(
    { ...draft, title: 'My film', coverImage: 'poster' },
    [made],
    byFile
  );
  assert.equal(mine.title, 'My film');
  assert.equal(mine.coverImage, 'poster');
  const chosen = typedOnly(
    draft,
    [{ ...made, made: { title: false, cover: false } }],
    () => false
  );
  assert.equal(chosen.title, 'a');
  assert.equal(chosen.coverImage, 'c');
});

test('a title changed in the movie window counts as typed from then on', () => {
  const first = changeKind(
    null,
    {
      kind: 'video',
      name: 'me',
      openGenres: false,
      videos: [
        {
          file: A,
          title: 'a',
          description: '',
          cover: 'c',
          made: { title: true, cover: true },
        },
      ],
      form: {
        items: [],
        filed: {},
        playlist: 'none',
        owner: 'me',
        plTitle: '',
        plDesc: '',
      },
    },
    'movie'
  );
  const back = changeKind(
    first,
    {
      kind: 'movie',
      name: 'me',
      openGenres: false,
      form: {
        draft: { ...first.movie.draft, title: 'Better' },
        answered: true,
      },
    },
    'video'
  );
  assert.deepEqual(back.videos[0].made, { title: false, cover: true });
});

test('videos that are not episodes yet when the TV Series window is left still go along', () => {
  const series = changeKind(null, video([A, B]), 'series');
  const left = title('series', series.series.draft, { waiting: true });
  assert.deepEqual(
    changeKind(series, left, 'video').videos.map((v) => v.file),
    [A, B]
  );
  assert.equal(changeKind(series, left, 'movie').movie.draft.file, A);
});

test('texts a video cannot take are worth a kept draft', () => {
  const v = video([A]).videos;
  const movie = { ...emptyDraft('movie'), title: 'My film' };
  assert.equal(hasOwnDetails(movie, [], 'video'), true);
  assert.equal(hasOwnDetails(movie, [], 'series'), false);
  assert.equal(hasOwnDetails({ ...movie, file: A }, v, 'video'), false);
  const series = { ...emptyDraft('series'), title: 'Silo' };
  assert.equal(hasOwnDetails(series, v, 'video'), true);
  assert.equal(
    hasOwnDetails(series, v, 'video', { ...series, title: '' }),
    false
  );
  const same = [{ ...v[0], description: 'In town' }];
  assert.equal(
    hasOwnDetails(
      { ...emptyDraft('series'), description: 'In town' },
      same,
      'video'
    ),
    false
  );
});

test('a category stays when the genres picked in between do not exist for videos', () => {
  const gaming = filedAs('video', [id('video', 'Gaming')]);
  const drama = filedAs('movie', [id('movie', 'Drama')]);
  assert.deepEqual(filedOn('video', drama, gaming), gaming);
  // Taken off on purpose: none.
  const none = filedAs('movie', []);
  const comedy = filedAs('video', [id('video', 'Comedy')]);
  assert.deepEqual(pickedGenres(filedOn('video', none, comedy)), []);
});

test('a draft answered as one name is not answered for another', () => {
  const movie = title('movie', { ...emptyDraft('movie'), title: 'x' });
  const now = changeKind(null, movie, 'video');
  assert.equal(changeKind(now, video([A]), 'movie').movie.answered, true);
  const other = { ...video([A]), name: 'Other' };
  assert.equal(changeKind(now, other, 'movie').movie.answered, false);
});

test("only a title from a file's name may be shortened to its series", () => {
  const film = (fileTitle) => ({
    kind: 'movie',
    name: 'Me',
    openGenres: false,
    form: {
      draft: { ...emptyDraft('movie'), title: 'Babylon 5', file: A },
      answered: true,
      fileTitle,
    },
  });
  assert.equal(changeKind(null, film(false), 'series').series.fileTitle, false);
  assert.equal(changeKind(null, film(true), 'series').series.fileTitle, true);
});
