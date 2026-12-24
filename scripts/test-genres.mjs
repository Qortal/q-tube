// Genres and categories (src/qt/lib/genres.ts): one idea each, several per title, and still found
// by the apps that know only Q-Tube's old codes.
//
// Run: node --experimental-strip-types --no-warnings --test scripts/test-genres.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  categories as oldCategories,
  subCategories as oldSubs,
} from '../src/constants/Categories.ts';
import {
  GENRES_MAX,
  MOVIE_GENRES,
  SERIES_GENRES,
  TOP_CATEGORIES,
  VIDEO_GENRES,
  cleanGenres,
  countGenres,
  exactGenres,
  filedAs,
  filedAsKind,
  filedFromHeader,
  filedUnder,
  findGenres,
  genreKeywords,
  genreName,
  genreIcon,
  genreNames,
  genreOverlap,
  genresAlong,
  genreSearches,
  genresOf,
  genreTags,
  headerCodes,
  inEveryGenre,
  inGenre,
  isNew,
  isVideoCategory,
  likeness,
  mainGenre,
  oldChoice,
  pickedGenres,
  qdnDescription,
  readCategories,
  readGenres,
  writeIds,
} from '../src/qt/lib/genres.ts';
import { CATEGORY_ART } from '../src/qt/lib/categoryArt.ts';

const LISTS = { MOVIE_GENRES, SERIES_GENRES, VIDEO_GENRES };
const id = (list, name) => {
  const hit = list.find((x) => x.name === name);
  assert.ok(hit, `there is a ${name}`);
  return hit.id;
};
const movie = (...names) => names.map((n) => id(MOVIE_GENRES, n));
const series = (...names) => names.map((n) => id(SERIES_GENRES, n));
const video = (...names) => names.map((n) => id(VIDEO_GENRES, n));
/** A title published now with these genres: its document's fields and its QDN description. */
function publish(genres, text = 'Some words') {
  const doc = { ...filedUnder(genres), genres };
  return { doc, description: `**${headerCodes(doc)}code:Ab1cD**${text}` };
}
/** How the older apps look for a category and genre (Q-Tube's filter: the description has it). */
const oldFilter = (description, category, sub) =>
  description
    .toLowerCase()
    .includes(
      sub ? `category:${category};subcategory:${sub}` : `category:${category};`
    );
/** The node's keyword search: any of the words, anywhere in the description. */
const nodeFinds = (description, genre) =>
  genreKeywords(genre).some((k) =>
    description.toLowerCase().includes(k.toLowerCase())
  );

test('every genre is one idea, with an id, a name and an icon of its own', () => {
  const ids = Object.values(LISTS).flatMap((l) => l.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length, 'no id is used twice');
  for (const [name, list] of Object.entries(LISTS)) {
    assert.equal(new Set(list.map((x) => x.name)).size, list.length, name);
    assert.equal(
      new Set(list.map((x) => x.icon)).size,
      list.length,
      `${name}: icons`
    );
    for (const x of list)
      assert.ok(!/[&/]| and /.test(x.name), `${x.name} is one idea`);
  }
});

test('each one has a drawing, the same wherever it has the same name', () => {
  const drawn = new Map();
  for (const x of Object.values(LISTS).flat()) {
    const art = CATEGORY_ART[genreIcon(x.id)];
    assert.ok(art?.length, `${x.name} has one`);
    assert.ok(
      art.some(([part]) => 'ASea'.includes(part)),
      `${x.name} has more than one tone`
    );
    assert.equal(drawn.get(x.name) ?? x.icon, x.icon, `${x.name} has only one`);
    drawn.set(x.name, x.icon);
  }
  // Movies, TV Series and the ones from before have one too.
  for (const one of [1, 2, ...oldCategories.map((c) => c.id)])
    assert.ok(CATEGORY_ART[genreIcon(one)], String(one));
  assert.equal(genreIcon(104), 'fantasy');
  assert.equal(genreIcon(12345), undefined);
  // None is drawn for nothing, and every path starts somewhere and says only what a path can.
  const used = new Set(['movies', 'tv', ...drawn.values()]);
  for (const [name, art] of Object.entries(CATEGORY_ART)) {
    assert.ok(used.has(name), `${name} is a category's`);
    for (const [, path] of art)
      assert.match(path, /^M[-\d.\sMmLlHhVvCcSsQqTtAaZz]+$/, name);
  }
});

test('each one is filed under a category and subcategory the older apps have', () => {
  const cats = new Set(oldCategories.map((c) => c.id));
  for (const list of Object.values(LISTS))
    for (const x of list) {
      const [c, s] = x.old;
      assert.ok(cats.has(c), `${x.name}: category ${c}`);
      if (s !== null)
        assert.ok(
          oldSubs[c]?.some((o) => o.id === s),
          `${x.name}: subcategory ${s}`
        );
    }
});

test('no old genre or category is lost: each shows somewhere, by a name', () => {
  // Attributes, not genres: nobody can pick them any more, their titles keep the name.
  const noPlace = new Set([113, 114, 214]);
  for (const c of [1, 2])
    for (const s of oldSubs[c]) {
      const v = { category: c, subcategory: s.id };
      if (!noPlace.has(s.id))
        assert.ok(genresOf(v).length, `${s.name} (${s.id})`);
      assert.ok(genreTags(v).length, `${s.name} has a name`);
    }
  for (const c of oldCategories.filter((x) => x.id > 2)) {
    const v = { category: c.id, subcategory: null };
    assert.ok(genresOf(v).length, c.name);
    assert.ok(genreTags(v)[0].name, `${c.name} has a name`);
  }
});

test('a title from before shows under each part of its old genre, by its old name', () => {
  const v = { category: 1, subcategory: 104 };
  for (const g of movie('Fantasy', 'Sci-Fi')) assert.ok(inGenre(v, g));
  assert.ok(!inGenre(v, movie('Adventure')[0]));
  assert.deepEqual(genreTags(v), [
    { id: 104, name: 'Fantasy & Science Fiction' },
  ]);
  // A link to the old genre, or the old category, still finds them.
  assert.ok(inGenre(v, 104));
  assert.ok(inGenre({ category: 9, subcategory: null }, 9));
  for (const g of video('News', 'Politics'))
    assert.ok(inGenre({ category: 9 }, g));
  assert.ok(!inGenre({ category: 9 }, video('World Affairs')[0]));
});

test('its owner is offered the parts of the old one', () => {
  assert.deepEqual(oldChoice({ category: 1, subcategory: 104 }), {
    name: 'Fantasy & Science Fiction',
    now: movie('Fantasy', 'Sci-Fi'),
  });
  assert.equal(oldChoice({ category: 1, subcategory: 102 }), null);
  assert.equal(
    oldChoice({ ...filedUnder(movie('Sci-Fi')), genres: movie('Sci-Fi') }),
    null
  );
});

test('a comedy romance is both, and nothing else', () => {
  const { doc, description } = publish(movie('Romance', 'Comedy'));
  const v = filedFromHeader(description);
  assert.deepEqual(genresOf(v), movie('Romance', 'Comedy'));
  assert.deepEqual(genresOf(doc), movie('Romance', 'Comedy'));
  assert.deepEqual(
    genreTags(v).map((t) => t.name),
    ['Romance', 'Comedy']
  );
  assert.ok(!inGenre(v, movie('Drama')[0]));
});

test('a sci-fi adventure is not fantasy, nor action', () => {
  const v = filedFromHeader(publish(movie('Sci-Fi', 'Adventure')).description);
  assert.ok(
    inGenre(v, movie('Sci-Fi')[0]) && inGenre(v, movie('Adventure')[0])
  );
  assert.ok(
    !inGenre(v, movie('Fantasy')[0]) && !inGenre(v, movie('Action')[0])
  );
});

test('the older apps find a title under the old genre of each of its genres', () => {
  const { doc, description } = publish(movie('Sci-Fi', 'Adventure', 'Comedy'));
  assert.deepEqual([doc.category, doc.subcategory], [1, 104]);
  for (const s of [104, 101, 102])
    assert.ok(oldFilter(description, 1, s), String(s));
  assert.ok(!oldFilter(description, 1, 105));
  // Subscreen and Q-Tube read the first ones as the title's own.
  assert.equal(/(?:^|[^\w])category:(\d+)(?!\d)/.exec(description)[1], '1');
  assert.equal(/subcategory:(\d+)(?!\d)/.exec(description)[1], '104');
  assert.match(description, /^\*\*category:1;subcategory:104;/);
  // The original playlist editor looks for the part that starts with "code:".
  const parts = description.split('**')[1].split(';');
  assert.equal(
    parts.find((p) => p.startsWith('code:')),
    'code:Ab1cD'
  );
});

test('a video in several categories is found in each of them, in the older apps too', () => {
  const { doc, description } = publish(
    video('Health', 'Science', 'Documentary')
  );
  assert.deepEqual([doc.category, doc.subcategory], [13, null]);
  assert.ok(oldFilter(description, 13) && oldFilter(description, 12));
  assert.ok(oldFilter(description, 4, 402), 'Education › Documentary');
  assert.ok(
    !oldFilter(description, 1) && !oldFilter(description, 2),
    'never a movie or a series'
  );
});

test('a political podcast is filed under News & Politics, not Lifestyle', () => {
  const { doc, description } = publish(video('Podcast', 'Politics'));
  assert.equal(doc.category, 9);
  assert.ok(!oldFilter(description, 5));
  assert.deepEqual(
    genreTags(doc).map((t) => t.name),
    ['Podcast', 'Politics']
  );
  // A podcast about nothing in the list still has a place there.
  assert.equal(filedUnder(video('Podcast')).category, 5);
});

test('the node finds every title of a genre by its words', () => {
  const now = [
    ...MOVIE_GENRES.map((x) => [x.id]),
    ...SERIES_GENRES.map((x) => [x.id]),
    ...VIDEO_GENRES.map((x) => [x.id]),
    movie('Sci-Fi', 'Adventure', 'Comedy', 'Family'),
    series('Anime', 'Fantasy', 'Kids'),
    video('Crypto', 'AI', 'Tutorial', 'Qortal'),
  ];
  for (const list of now) {
    const { description } = publish(list);
    for (const one of list)
      assert.ok(nodeFinds(description, one), `${genreName(one)} (${one})`);
  }
  const before = [
    ...[1, 2].flatMap((c) => oldSubs[c].map((s) => [c, s.id])),
    ...oldCategories.filter((c) => c.id > 2).map((c) => [c.id, null]),
    [4, 400],
    [4, 401],
    [4, 402],
    [13, 106],
    [1, 116],
  ];
  for (const [c, s] of before) {
    const description = `**category:${c};subcategory:${s ?? ''};code:Ab1cD**x`;
    for (const one of genresOf({ category: c, subcategory: s }))
      assert.ok(
        nodeFinds(description, one),
        `${c}/${s} under ${genreName(one)}`
      );
  }
});

test('both at once: only a title whose owner said so', () => {
  const [fantasy, sciFi] = movie('Fantasy', 'Sci-Fi');
  assert.ok(!inEveryGenre({ category: 1, subcategory: 104 }, [fantasy, sciFi]));
  const both = { ...filedUnder([sciFi, fantasy]), genres: [sciFi, fantasy] };
  assert.ok(inEveryGenre(both, [fantasy, sciFi]));
  assert.ok(
    !inEveryGenre({ ...filedUnder([sciFi]), genres: [sciFi] }, [fantasy, sciFi])
  );
  assert.ok(inEveryGenre({ category: 1, subcategory: 104 }, [fantasy]));
});

test('old codes that say two things count for both, a pair for one at a time', () => {
  // Health + Documentary, and one of News or Politics + Documentary.
  assert.ok(
    inEveryGenre(
      { category: 13, subcategory: 402 },
      video('Health', 'Documentary')
    )
  );
  const old = { category: 9, subcategory: 402 };
  assert.ok(inEveryGenre(old, video('News', 'Documentary')));
  assert.ok(!inEveryGenre(old, video('News', 'Politics')));
  // Space is Science too: both at once is no contradiction.
  const space = { ...filedUnder(video('Space')), genres: video('Space') };
  assert.ok(inEveryGenre(space, video('Science', 'Space')));
});

test('without a genre', () => {
  assert.ok(inGenre({ category: 1 }, 0));
  assert.ok(!inGenre({ category: 1, subcategory: 103 }, 0));
  assert.ok(
    inGenre({ category: 1, subcategory: 113 }, 113),
    'an old one no longer offered'
  );
});

test('a description is cut to what QDN keeps, never inside a letter', () => {
  const codes = headerCodes(publish(movie('Sci-Fi', 'Adventure')).doc);
  const long = qdnDescription(codes, 'Ünïcödé — фильм '.repeat(30));
  assert.ok(Buffer.byteLength(long) <= 240 && Buffer.byteLength(long) > 236);
  assert.ok(!long.includes('\ufffd'));
  assert.equal(qdnDescription(codes, 'Short'), `**${codes}**Short`);
});

test('the lists Home shows exist', () => {
  for (const one of TOP_CATEGORIES) assert.ok(genreName(one), String(one));
  assert.equal(new Set(TOP_CATEGORIES).size, TOP_CATEGORIES.length);
  for (const one of TOP_CATEGORIES.slice(2))
    assert.ok(isVideoCategory(one), String(one));
  assert.ok(isVideoCategory(9) && !isVideoCategory(104) && !isVideoCategory(1));
  assert.equal(
    TOP_CATEGORIES.find(isNew),
    undefined,
    'none without videos yet'
  );
  assert.ok(video('Crypto', 'Space', 'Podcast').every(isNew));
});

test('an older app changed the genre since: what it wrote counts', () => {
  const genres = movie('Sci-Fi', 'Adventure');
  assert.deepEqual(
    exactGenres({ category: 1, subcategory: 104, genres }),
    genres
  );
  const changed = { category: 1, subcategory: 103, genres };
  assert.equal(exactGenres(changed), null);
  assert.deepEqual(genresOf(changed), movie('Drama'));
  assert.equal(headerCodes(changed), 'category:1;subcategory:103;');
  // Moved out of Movies altogether.
  assert.deepEqual(genresOf({ category: 23, subcategory: null, genres }), [23]);
});

test('unknown, repeated and too many genres are left out', () => {
  const four = movie('Action', 'Comedy', 'Crime', 'Thriller');
  assert.deepEqual(cleanGenres([...four, ...movie('Drama')], 'movie'), four);
  assert.equal(four.length, GENRES_MAX);
  assert.deepEqual(cleanGenres([102, '102', 9999, null, 205], 'movie'), [102]);
  assert.deepEqual(cleanGenres('102', 'movie'), []);
  // A code that belongs to another category says nothing about a movie.
  assert.deepEqual(genresOf({ category: 1, subcategory: 99 }), []);
});

test('Documentary and Tutorial on any video, as they were stamped before', () => {
  const names = (v) => genresOf(v).map(genreName);
  assert.deepEqual(names({ category: 4, subcategory: 402 }), [
    'Education',
    'Documentary',
  ]);
  assert.deepEqual(names({ category: 13, subcategory: 106 }), [
    'Health',
    'Documentary',
  ]);
  assert.deepEqual(names({ category: 20, subcategory: 400 }), [
    'Business',
    'Finance',
    'Tutorial',
  ]);
  assert.deepEqual(names({ category: 22, subcategory: 499 }), ['Religion']);
});

test('Space shows under Science too, Blockchain under Technology, cartoons under Animation', () => {
  assert.ok(
    inGenre({ ...filedUnder(video('Space')), genres: video('Space') }, 12)
  );
  const { doc, description } = publish(video('Blockchain'));
  assert.ok(inGenre(filedFromHeader(description), 7));
  assert.ok(!inGenre(doc, video('Crypto')[0]));
  assert.ok(nodeFinds(description, 7) && oldFilter(description, 7));
  assert.ok(inGenre({ category: 25 }, video('Animation')[0]));
  assert.deepEqual(genreTags({ category: 25 }), [
    { id: 11, name: 'Animation' },
  ]);
});

test('the most genres a title has still leave room for its words', () => {
  // QDN keeps 240 bytes of a description.
  let longest = 0;
  for (const list of [MOVIE_GENRES, SERIES_GENRES, VIDEO_GENRES]) {
    const wide = [...list].filter((x) => !x.form);
    for (let i = 0; i + 4 <= wide.length; i++) {
      const { description } = publish(
        wide.slice(i, i + 4).map((x) => x.id),
        ''
      );
      longest = Math.max(longest, Buffer.byteLength(description));
    }
  }
  assert.ok(longest <= 160, `the longest start is ${longest} bytes`);
});

test('several at once: the searches find exactly the videos that are all of them', () => {
  const rows = [
    ...[
      video('Science', 'Documentary'),
      video('Space', 'Documentary', 'Qortal'),
      video('News', 'Politics'),
      video('Documentary', 'Politics'),
      video('Health', 'Podcast'),
      video('Science'),
      video('Education', 'Tutorial'),
    ].map((g) => publish(g).description),
    ...[
      [4, 402],
      [4, 400],
      [4, 401],
      [4, null],
      [12, 402],
      [13, 106],
      [9, 402],
      [9, null],
      [20, 400],
      [12, null],
    ].map(([c, s]) => `**category:${c};subcategory:${s ?? ''};code:Ab1cD**x`),
  ];
  const picks = [
    video('Science', 'Documentary'),
    video('Documentary', 'Science'),
    video('News', 'Politics'),
    video('Health', 'Documentary'),
    video('News', 'Documentary'),
    video('Politics', 'Documentary'),
    video('Education', 'Tutorial'),
    video('Education', 'Documentary'),
    video('Education', 'Qortal'),
    video('Finance', 'Tutorial'),
    video('Health', 'Podcast'),
    video('Space', 'Documentary', 'Qortal'),
    video('Science'),
    video('News'),
    [9],
  ];
  for (const ids of picks) {
    const found = rows.filter((d) =>
      genreSearches(ids).some(
        (q) =>
          (!q.description || d.includes(q.description)) &&
          q.keywords.some((k) => d.includes(k))
      )
    );
    const right = rows.filter((d) => inEveryGenre(filedFromHeader(d), ids));
    for (const d of right)
      assert.ok(found.includes(d), `${genreNames(ids)}: ${d}`);
    if (ids.length > 1)
      assert.ok(right.length, `${genreNames(ids)} has a video in this test`);
  }
});

test('a choice in an address', () => {
  assert.deepEqual(readCategories('12-402'), [12, 402]);
  assert.deepEqual(readCategories('12'), [12]);
  assert.deepEqual(readCategories('9'), [9], 'an old link');
  assert.deepEqual(readCategories('12-12-7777-104'), [12]);
  assert.deepEqual(readCategories('3-1'), [1], 'Movies is a page of its own');
  assert.deepEqual(readCategories(null), []);
  assert.deepEqual(readGenres('133-121', 1), [133, 121]);
  assert.deepEqual(readGenres('104', 1), [104], 'an old link');
  assert.deepEqual(readGenres('0', 2), [0]);
  assert.deepEqual(
    readGenres('133', 2),
    [],
    'a movie genre says nothing in TV Series'
  );
  assert.equal(writeIds([12, 402]), '12-402');
  assert.equal(writeIds([]), null);
});

test('what two titles have in common', () => {
  const [a, b] = [movie('Comedy', 'Romance'), movie('Comedy')].map((g) => ({
    ...filedUnder(g),
    genres: g,
  }));
  assert.equal(genreOverlap(a, a), 1);
  assert.equal(genreOverlap(a, b), 0.5);
  assert.equal(genreOverlap(b, { category: 1, subcategory: 103 }), 0);
  assert.equal(genreOverlap({ category: 9 }, { category: 9 }), 1);
  assert.equal(
    mainGenre({
      ...filedUnder(video('Podcast', 'Politics')),
      genres: video('Podcast', 'Politics'),
    }),
    902
  );
  assert.equal(mainGenre({ category: 9 }), 9);
});

test('typing finds a genre by its name or another word for it', () => {
  const names = (list, t) => findGenres(list, t).map((x) => x.name);
  assert.equal(names(MOVIE_GENRES, 'scifi')[0], 'Sci-Fi');
  assert.equal(names(MOVIE_GENRES, 'science fic')[0], 'Sci-Fi');
  assert.equal(names(VIDEO_GENRES, 'cartoon')[0], 'Animation');
  assert.equal(names(VIDEO_GENRES, 'cooking')[0], 'Food');
  assert.equal(names(VIDEO_GENRES, 'cars')[0], 'Vehicles');
  assert.equal(names(VIDEO_GENRES, 'blockchain')[0], 'Blockchain');
  assert.equal(names(VIDEO_GENRES, 'bitcoin')[0], 'Crypto');
  assert.deepEqual(names(MOVIE_GENRES, 'zzz'), []);
  assert.equal(names(MOVIE_GENRES, '').length, MOVIE_GENRES.length);
});

const SCI_FI = 133;
const ADVENTURE = 121;
const COMEDY = 102;
const filed = (...genres) => filedAs('movie', genres);
const oldMovie = (subcategory) => ({ category: 1, subcategory });

test('how many titles each genre has, and what goes along with the chosen ones', () => {
  const list = [
    filed(SCI_FI, ADVENTURE),
    filed(SCI_FI, COMEDY),
    filed(COMEDY),
    oldMovie(108),
    { category: 1, subcategory: null },
  ];
  const count = countGenres(list);
  assert.equal(count.get(COMEDY), 2);
  assert.equal(count.get(0), 1, 'one without a genre');
  const along = genresAlong(list, [SCI_FI]);
  assert.equal(along.get(ADVENTURE), 1);
  assert.equal(along.get(COMEDY), 1);
  assert.equal(along.has(SCI_FI), false, 'not itself');
  assert.equal(
    along.has(126),
    false,
    'an old Fantasy & SciFi title is not said to be both'
  );
  assert.equal(genresAlong(list, []).size, 0);
  assert.equal(genresAlong(list, [0]).size, 0, 'nothing goes with "No genre"');
});

test('"No genre" stands alone in an address', () => {
  assert.deepEqual(readGenres('0-133', 1), [0]);
  assert.deepEqual(readGenres('133-133-121', 1), [SCI_FI, ADVENTURE]);
});

test('how alike two titles are', () => {
  const a = filed(SCI_FI, ADVENTURE);
  assert.equal(likeness(a, a), 1);
  assert.ok(likeness(a, filed(SCI_FI, COMEDY)) > likeness(a, filed(COMEDY)));
  assert.ok(likeness(a, filed(COMEDY)) > likeness(a, filedAs('video', [12])));
  assert.equal(likeness(a, { category: null }), 0);
});

test('picking in the form: what is kept from before, and a change of kind', () => {
  assert.deepEqual(pickedGenres(filed(SCI_FI, ADVENTURE)), [SCI_FI, ADVENTURE]);
  assert.deepEqual(pickedGenres(oldMovie(COMEDY)), [COMEDY], 'one idea stays');
  assert.deepEqual(pickedGenres(oldMovie(108)), [], 'of two the owner picks');
  assert.deepEqual(pickedGenres({ category: 12, subcategory: null }), [12]);
  assert.deepEqual(filedAs('movie', []), {
    category: 1,
    subcategory: null,
    genres: [],
  });
  assert.deepEqual(filedAs('video', []), {
    category: null,
    subcategory: null,
    genres: [],
  });
  const series = filedAsKind(filed(COMEDY, SCI_FI), 'series');
  assert.equal(series.category, 2);
  assert.deepEqual(series.genres.map(genreName), ['Comedy', 'Sci-Fi']);
  assert.deepEqual(exactGenres(series), series.genres);
  assert.equal(filedAsKind(series, 'video').category, 16, 'Comedy videos');
});

test('a documentary about education keeps the place older apps have for it', () => {
  assert.deepEqual(filedUnder([4, 402]), { category: 4, subcategory: 402 });
  assert.deepEqual(filedUnder([12, 402]), { category: 12, subcategory: null });
  const codes = headerCodes(filedAs('video', [4, 402]));
  assert.equal(codes, 'category:4;subcategory:402;g:.4.402.;');
});
