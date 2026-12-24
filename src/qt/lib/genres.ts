// What a title is about: the genres of movies and of TV series, and the categories of videos. Each
// is one idea, and a title has up to GENRES_MAX of them, the main one first.
//
// How they are published. Q-Tube, Subscreen and LinQ know one `category` and one `subcategory`,
// many of them two ideas in one ("Fantasy & Science Fiction"). Both stay, filled in with the old
// code of the main genre, so those apps show the title as ever. The exact list is `genres` in the
// document, and in the QDN description, which lists are made from:
//
//   **category:1;subcategory:104;category:1;subcategory:101;g:.133.121.;code:abcde**…
//
// The old codes of the further genres follow the main ones: a search for any of them, as the older
// apps make it, finds the title too. `g:` has the exact ones, each between dots.
//
// A title published before has no `g:`. It shows under every part of its old genre ("Fantasy" and
// "Sci-Fi"), and by its old name, until its owner picks the ones that fit.
//
// Plain data and functions (no page, no node): scripts/test-genres.mjs.
import type { CategoryIconName } from './categoryArt';

/** Genres (or categories) a title can have. */
export const GENRES_MAX = 4;

export const MOVIES = 1;
export const SERIES = 2;
export const QORTAL = 26;

/** The filter for titles published without a genre. */
export const NO_GENRE = 0;

export type GenreKind = 'video' | 'movie' | 'series';

export interface Genre {
  id: number;
  name: string;
  icon: CategoryIconName;
  /** The category and subcategory older apps know it by. */
  old: readonly [category: number, subcategory: number | null];
  /** Other words people look for it with. */
  words?: string;
  /** What kind of video it is (a podcast), not what it is about: never the main one for older apps. */
  form?: boolean;
  /** Part of this category too: Space videos show under Science. */
  within?: number;
}

const g = (
  id: number,
  name: string,
  icon: CategoryIconName,
  old: Genre['old'],
  words?: string,
  more?: Pick<Genre, 'form' | 'within'>
): Genre => ({ id, name, icon, old, words, ...more });

// Movies are 1xx, series 2xx: the same genre has the same last two digits in both. The ids up to
// 116 and 216 are Q-Tube's own, for those that always were one idea.
export const MOVIE_GENRES: readonly Genre[] = [
  g(120, 'Action', 'action', [1, 101], 'fights martial arts superhero'),
  g(121, 'Adventure', 'adventure', [1, 101], 'quest journey'),
  g(107, 'Animation', 'animation', [1, 107], 'animated cartoon'),
  g(122, 'Anime', 'anime', [1, 107], 'manga japanese animation'),
  g(123, 'Biography', 'biography', [1, 115], 'biopic life'),
  g(102, 'Comedy', 'comedy', [1, 102], 'funny humor'),
  g(124, 'Crime', 'crime', [1, 110], 'gangster police heist detective'),
  g(106, 'Documentary', 'documentary', [1, 106], 'docu documentaries'),
  g(103, 'Drama', 'drama', [1, 103]),
  g(125, 'Family', 'family', [1, 108]),
  g(126, 'Fantasy', 'fantasy', [1, 104], 'magic myth fairy tale'),
  g(127, 'History', 'history', [1, 111], 'historical period'),
  g(128, 'Horror', 'horror', [1, 105], 'scary slasher zombie'),
  g(129, 'Kids', 'kids', [1, 108], 'children'),
  g(130, 'Music', 'music', [1, 112], 'concert band'),
  g(131, 'Musical', 'musical', [1, 112], 'songs dance'),
  g(132, 'Mystery', 'mystery', [1, 110], 'whodunit detective'),
  g(109, 'Romance', 'romance', [1, 109], 'love'),
  g(
    133,
    'Sci-Fi',
    'sciFi',
    [1, 104],
    'science fiction scifi space aliens future'
  ),
  g(134, 'Sport', 'sport', [1, 199], 'sports boxing racing football'),
  g(135, 'Stand-Up', 'standUp', [1, 102], 'standup comedy special comedian'),
  g(136, 'Thriller', 'thriller', [1, 105], 'suspense'),
  g(137, 'True Story', 'trueStory', [1, 115], 'based on real events'),
  g(138, 'War', 'war', [1, 111], 'military battle'),
  g(139, 'Western', 'western', [1, 101], 'cowboy'),
  g(199, 'Other', 'other', [1, 199]),
];

export const SERIES_GENRES: readonly Genre[] = [
  g(220, 'Action', 'action', [2, 210], 'fights martial arts superhero'),
  g(221, 'Adventure', 'adventure', [2, 210], 'quest journey'),
  g(207, 'Animation', 'animation', [2, 207], 'animated cartoon cartoons'),
  g(222, 'Anime', 'anime', [2, 207], 'manga japanese animation'),
  g(213, 'Anthology', 'anthology', [2, 213], 'anthologies'),
  g(223, 'Biography', 'biography', [2, 209], 'life'),
  g(202, 'Comedy', 'comedy', [2, 202], 'funny humor comedies'),
  g(224, 'Crime', 'crime', [2, 206], 'gangster police detective'),
  g(
    204,
    'Documentary',
    'documentary',
    [2, 204],
    'docuseries docu documentaries'
  ),
  g(201, 'Drama', 'drama', [2, 201], 'dramas'),
  g(225, 'Family', 'family', [2, 208]),
  g(226, 'Fantasy', 'fantasy', [2, 205], 'magic myth'),
  g(241, 'Game Show', 'gameShow', [2, 203], 'competition quiz contest'),
  g(209, 'History', 'history', [2, 209], 'historical period'),
  g(228, 'Horror', 'horror', [2, 211], 'scary zombie'),
  g(229, 'Kids', 'kids', [2, 208], 'children'),
  g(215, 'Miniseries', 'miniseries', [2, 215], 'limited series'),
  g(232, 'Mystery', 'mystery', [2, 206], 'whodunit detective'),
  g(240, 'Reality', 'reality', [2, 203], 'unscripted'),
  g(212, 'Romance', 'romance', [2, 212], 'love'),
  g(
    233,
    'Sci-Fi',
    'sciFi',
    [2, 205],
    'science fiction scifi space aliens future'
  ),
  g(244, 'Sitcom', 'sitcom', [2, 202], 'situation comedy'),
  g(243, 'Soap', 'soap', [2, 201], 'soap opera telenovela'),
  g(234, 'Sport', 'sport', [2, 299], 'sports'),
  g(242, 'Talk Show', 'talkShow', [2, 203], 'late night talks'),
  g(236, 'Thriller', 'thriller', [2, 211], 'suspense'),
  g(238, 'War', 'war', [2, 209], 'military battle'),
  g(239, 'Western', 'western', [2, 210], 'cowboy'),
  g(299, 'Other', 'other', [2, 299]),
];

/**
 * The categories of videos, by what they have to do with each other. Those with an id up to 99 are
 * Q-Tube's own; the others are numbered after the one older apps show them in (901 and 902 in 9).
 */
export const VIDEO_GROUPS: readonly {
  name: string;
  genres: readonly Genre[];
}[] = [
  {
    name: 'News and money',
    genres: [
      g(901, 'News', 'news', [9, null], 'report headlines'),
      g(902, 'Politics', 'politics', [9, null], 'election government'),
      g(
        903,
        'World Affairs',
        'world',
        [9, null],
        'war geopolitics international'
      ),
      g(
        904,
        'Activism',
        'activism',
        [9, null],
        'rights freedom protest law nonprofit'
      ),
      g(2001, 'Business', 'business', [20, null], 'company startup work'),
      g(
        2002,
        'Finance',
        'finance',
        [20, null],
        'economy money investing stocks gold'
      ),
      g(2003, 'Crypto', 'crypto', [20, null], 'bitcoin cryptocurrency coins'),
      g(
        702,
        'Blockchain',
        'blockchain',
        [7, null],
        'web3 smart contracts decentralized distributed ledger nodes consensus mining defi nft crypto',
        { within: 7 }
      ),
    ],
  },
  {
    name: 'Knowledge',
    genres: [
      g(4, 'Education', 'education', [4, null], 'learning school lecture'),
      g(12, 'Science', 'science', [12, null], 'physics biology chemistry'),
      g(1201, 'Space', 'space', [12, null], 'astronomy nasa', { within: 12 }),
      g(
        7,
        'Technology',
        'technology',
        [7, null],
        'tech computers software linux'
      ),
      g(701, 'AI', 'ai', [7, null], 'artificial intelligence', { within: 7 }),
      g(23, 'History', 'history', [23, null], 'ancient past'),
      g(403, 'Philosophy', 'philosophy', [4, null], 'ideas psychology'),
      g(
        21,
        'Personal Development',
        'growth',
        [21, null],
        'self improvement motivation'
      ),
    ],
  },
  {
    name: 'Life',
    genres: [
      g(
        13,
        'Health',
        'health',
        [13, null],
        'wellness medicine medical nutrition'
      ),
      g(1301, 'Fitness', 'fitness', [13, null], 'workout gym yoga', {
        within: 13,
      }),
      g(10, 'Food', 'food', [10, null], 'cooking recipes'),
      g(5, 'Lifestyle', 'lifestyle', [5, null]),
      g(501, 'Style', 'style', [5, null], 'fashion beauty makeup hair'),
      g(1502, 'Family', 'family', [15, null], 'parenting'),
      g(1501, 'Kids', 'kids', [15, null], 'children'),
    ],
  },
  {
    name: 'Home and outdoors',
    genres: [
      g(1401, 'DIY', 'diy', [14, null], 'repair build woodworking howto'),
      g(1402, 'Crafts', 'crafts', [14, null], 'handmade knitting sewing'),
      g(
        1904,
        'Gardening',
        'gardening',
        [19, null],
        'garden homestead farm off-grid permaculture'
      ),
      g(1901, 'Nature', 'nature', [19, null], 'wildlife landscape'),
      g(1902, 'Environment', 'environment', [19, null], 'climate ecology'),
      g(1903, 'Animals', 'animals', [19, null], 'pets dogs cats'),
      g(1701, 'Travel', 'travel', [17, null], 'places trips'),
      g(
        1702,
        'Outdoors',
        'outdoors',
        [17, null],
        'adventure hiking camping survival'
      ),
      g(
        1703,
        'Vehicles',
        'vehicles',
        [17, null],
        'cars autos motorcycles trucks'
      ),
    ],
  },
  {
    name: 'Arts and fun',
    genres: [
      g(3, 'Music', 'music', [3, null], 'songs concert dj mix'),
      g(16, 'Comedy', 'comedy', [16, null], 'funny satire standup'),
      g(6, 'Gaming', 'gaming', [6, null], 'games esports gameplay'),
      g(8, 'Sports', 'sport', [8, null], 'football boxing racing'),
      g(11, 'Animation', 'animation', [11, null], 'cartoons cartoon animated'),
      g(24, 'Anime', 'anime', [24, null], 'manga'),
      g(
        504,
        'Entertainment',
        'entertainment',
        [5, null],
        'film tv celebrity show movie talk clips'
      ),
      g(1801, 'Art', 'art', [18, null], 'painting drawing'),
      g(1802, 'Design', 'design', [18, null], 'architecture graphics'),
      g(1803, 'Photography', 'photography', [18, null], 'photos camera'),
    ],
  },
  {
    name: 'Belief and mystery',
    genres: [
      g(22, 'Religion', 'religion', [22, null], 'faith bible church islam'),
      g(
        28,
        'Spirituality',
        'spirituality',
        [28, null],
        'meditation consciousness'
      ),
      g(
        27,
        'Paranormal',
        'paranormal',
        [27, null],
        'ufo aliens ghosts mysteries conspiracy'
      ),
      g(905, 'True Crime', 'trueCrime', [9, null], 'murder unsolved cases'),
    ],
  },
  {
    name: 'Qortal',
    genres: [
      g(QORTAL, 'Qortal', 'qortal', [26, null], 'qdn qort hub q-apps'),
      g(
        29,
        'Privacy',
        'privacy',
        [29, null],
        'security surveillance encryption'
      ),
    ],
  },
  {
    name: 'Kind of video',
    genres: [
      g(402, 'Documentary', 'documentary', [4, 402], 'docu documentaries', {
        form: true,
      }),
      g(506, 'Podcast', 'podcast', [5, null], 'talk radio episode', {
        form: true,
      }),
      g(507, 'Interview', 'interview', [5, null], 'conversation guest', {
        form: true,
      }),
      g(400, 'Tutorial', 'tutorial', [4, 400], 'how to guide course', {
        form: true,
      }),
      g(508, 'Vlog', 'vlog', [5, null], 'diary people blog', { form: true }),
      g(509, 'Review', 'review', [5, null], 'test unboxing reaction', {
        form: true,
      }),
      g(510, 'Trailer', 'trailer', [5, null], 'teaser clip', { form: true }),
      g(511, 'Audiobook', 'audiobook', [5, null], 'book reading chapter', {
        form: true,
      }),
      g(99, 'Other', 'other', [99, null]),
    ],
  },
];
export const VIDEO_GENRES: readonly Genre[] = VIDEO_GROUPS.flatMap(
  (x) => x.genres
);

export const genresFor = (kind: GenreKind): readonly Genre[] =>
  kind === 'movie'
    ? MOVIE_GENRES
    : kind === 'series'
      ? SERIES_GENRES
      : VIDEO_GENRES;

export const kindOf = (category: number | null | undefined): GenreKind =>
  category === MOVIES ? 'movie' : category === SERIES ? 'series' : 'video';

/**
 * Q-Tube's genres and categories from before that were two ideas in one, or that nobody can pick
 * any more, with what each stands for now.
 */
const OLD_GENRES: ReadonlyMap<
  number,
  { name: string; now: readonly number[] }
> = new Map([
  [101, { name: 'Action & Adventure', now: [120, 121] }],
  [104, { name: 'Fantasy & Science Fiction', now: [126, 133] }],
  [105, { name: 'Horror & Thriller', now: [128, 136] }],
  [108, { name: 'Family & Kids', now: [125, 129] }],
  [110, { name: 'Mystery & Crime', now: [132, 124] }],
  [111, { name: 'Historical & War', now: [127, 138] }],
  [112, { name: 'Musicals & Music Films', now: [131, 130] }],
  [113, { name: 'Indie Films', now: [] }],
  [114, { name: 'International Films', now: [] }],
  [115, { name: 'Biographies & True Stories', now: [123, 137] }],
  // Subscreen's own "Other".
  [116, { name: 'Other', now: [199] }],
  [203, { name: 'Reality & Competition', now: [240, 241] }],
  [205, { name: 'Sci-Fi & Fantasy', now: [233, 226] }],
  [206, { name: 'Crime & Mystery', now: [224, 232] }],
  [208, { name: 'Kids & Family', now: [229, 225] }],
  [210, { name: 'Action & Adventure', now: [220, 221] }],
  [211, { name: 'Horror & Thriller', now: [228, 236] }],
  [214, { name: 'International Series', now: [] }],
  [216, { name: 'Other', now: [299] }],
  [9, { name: 'News & Politics', now: [901, 902] }],
  [14, { name: 'DIY & Crafts', now: [1401, 1402] }],
  [15, { name: 'Kids & Family', now: [1501, 1502] }],
  [17, { name: 'Travel & Adventure', now: [1701, 1702] }],
  [18, { name: 'Art & Design', now: [1801, 1802] }],
  [19, { name: 'Nature & Environment', now: [1901, 1902] }],
  [20, { name: 'Business & Finance', now: [2001, 2002] }],
  [25, { name: 'Cartoons', now: [11] }],
]);

const BY_ID = new Map(
  [...MOVIE_GENRES, ...SERIES_GENRES, ...VIDEO_GENRES].map((x) => [x.id, x])
);

/** Q-Tube's own code from before, for one that always was one idea (Drama is still 103). */
const isOldCode = (id: number): boolean => {
  const [category, subcategory] = BY_ID.get(id)?.old ?? [];
  return id === (subcategory ?? category);
};

export const genreById = (id: number | null | undefined): Genre | undefined =>
  id == null ? undefined : BY_ID.get(id);

/** Its icon, for one from before that of the first it stands for. */
export const genreIcon = (id: number): CategoryIconName | undefined =>
  id === MOVIES
    ? 'movies'
    : id === SERIES
      ? 'tv'
      : (BY_ID.get(id) ?? BY_ID.get(OLD_GENRES.get(id)?.now[0] ?? NaN))?.icon;

/** A category of videos, one from before too: not a movie's or a series' genre. */
export const isVideoCategory = (id: number): boolean =>
  VIDEO_GENRES.some((x) => x.id === id) ||
  (id > SERIES && id < 100 && OLD_GENRES.has(id));

/**
 * The categories Home and the search show first, the ones most used on Qortal in front. The new ones
 * with no videos yet (isNew) are only in the whole list.
 */
export const TOP_CATEGORIES: readonly number[] = [
  MOVIES,
  SERIES,
  901,
  902,
  402,
  4,
  3,
  13,
  2001,
  2002,
  12,
  7,
  23,
  16,
  11,
  24,
  6,
  8,
  5,
  10,
  1701,
  1901,
  22,
  28,
  27,
  QORTAL,
  29,
];

/** Whether no video from before can be in it: older apps had nothing like it. */
export const isNew = (id: number): boolean =>
  isVideoCategory(id) && genreKeywords(id).length === 1;

/** The name of a genre or category, one from before too; '' when there is none by that id. */
export const genreName = (id: number | null | undefined): string =>
  id == null
    ? ''
    : id === MOVIES
      ? 'Movies'
      : id === SERIES
        ? 'TV Series'
        : (BY_ID.get(id)?.name ?? OLD_GENRES.get(id)?.name ?? '');

/** How a title is filed: its old fields, and the exact genres if its owner picked them. */
export interface Filed {
  category?: number | null;
  subcategory?: number | null;
  genres?: readonly number[] | null;
}

/** Only genres of that kind, each once, up to the most a title has. */
export function cleanGenres(ids: unknown, kind: GenreKind): number[] {
  if (!Array.isArray(ids)) return [];
  const known = genresFor(kind);
  const out: number[] = [];
  for (const one of ids) {
    const id = Number(one);
    if (known.some((x) => x.id === id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, GENRES_MAX);
}

/** The one older apps file a title under: the first that says what it is about. */
const mainOf = (genres: readonly number[]): Genre | undefined => {
  const list = genres.flatMap((id) => BY_ID.get(id) ?? []);
  return list.find((x) => !x.form) ?? list[0];
};

/** "Other" was written with two codes over time. */
const sameOther = (sub: number | null) =>
  sub === 116 ? 199 : sub === 216 ? 299 : sub;

/** The old category and subcategory a title with these genres is published with. */
export function filedUnder(
  genres: readonly number[]
): { category: number; subcategory: number | null } | null {
  const main = mainOf(genres);
  if (!main) return null;
  const [category, subcategory] = main.old;
  if (subcategory !== null) return { category, subcategory };
  // A documentary or a tutorial about education: older apps know those under it.
  const detail = genres
    .map((id) => BY_ID.get(id)?.old)
    .find((old) => old && old[0] === category && old[1] !== null);
  return { category, subcategory: detail?.[1] ?? null };
}

/**
 * The exact genres of a title, if its owner picked them (null: none). An app that knows only the
 * old fields may have changed those since: then they count, and the list is out of date.
 */
export function exactGenres(v: Filed): number[] | null {
  if (v.category == null || !v.genres?.length) return null;
  const list = cleanGenres([...v.genres], kindOf(v.category));
  const old = filedUnder(list);
  if (!old || old.category !== v.category) return null;
  // A video's subcategory was never more than a detail of its category; a movie's is its genre.
  if (
    kindOf(v.category) !== 'video' &&
    old.subcategory !== sameOther(v.subcategory ?? null)
  )
    return null;
  return list;
}

/**
 * What the old fields of a title stand for: a list for each thing they say. One of two genres in a
 * list fits, or both: only its owner knows.
 */
function fromOld(category: number, subcategory: number | null): number[][] {
  const now = (id: number): (readonly number[])[] => {
    const list = OLD_GENRES.get(id)?.now ?? (BY_ID.has(id) ? [id] : []);
    return list.length ? [list] : [];
  };
  if (kindOf(category) !== 'video')
    // A code of another category was left there by mistake.
    return subcategory && Math.floor(subcategory / 100) === category
      ? now(subcategory).map((x) => [...x])
      : [];
  const out = now(category).map((x) => [...x]);
  // Documentary and Tutorial were under Education only; Q-Tube's form also left them (and the
  // movies' Documentaries) on videos moved to another category.
  if (subcategory === 402 || subcategory === 106 || subcategory === 204)
    out.push([402]);
  if (subcategory === 400) out.push([400]);
  if (subcategory === 401 && category === 4) out.push([QORTAL]);
  return out;
}

const saidOf = (v: Filed): number[][] =>
  exactGenres(v)?.map((id) => [id]) ??
  (v.category == null ? [] : fromOld(v.category, v.subcategory ?? null));

/** Every genre a title shows under. */
export const genresOf = (v: Filed): number[] => saidOf(v).flat();

/** Whether one of these genres is `id`, or one it stands for (an old link), or within it. */
const says = (list: readonly number[], id: number): boolean => {
  const wanted = OLD_GENRES.get(id)?.now ?? [id];
  return list.some(
    (x) => wanted.includes(x) || wanted.includes(BY_ID.get(x)?.within ?? NaN)
  );
};

/** Whether a title shows under a genre or category, one from before too (an old link). */
export function inGenre(v: Filed, id: number): boolean {
  if (id === MOVIES || id === SERIES) return v.category === id;
  if (id === NO_GENRE) return genresOf(v).length === 0;
  // An old one that is no genre now ("Indie Films"): the titles that still have it.
  if (OLD_GENRES.get(id)?.now.length === 0) return v.subcategory === id;
  return says(genresOf(v), id);
}

/**
 * Whether a title is all of these at once. An old genre says "Fantasy or Sci-Fi", so it never
 * counts for both.
 */
export function inEveryGenre(v: Filed, ids: readonly number[]): boolean {
  if (!ids.every((id) => inGenre(v, id))) return false;
  return saidOf(v).every(
    (list) => list.length < 2 || ids.filter((id) => says(list, id)).length < 2
  );
}

/**
 * The genres a title is shown with: the exact ones, or its old one by its old name (which of the
 * two it is, only its owner knows). Each id finds the others like it (inGenre).
 */
export function genreTags(v: Filed): { id: number; name: string }[] {
  const tag = (id: number) => ({ id, name: genreName(id) });
  const exact = exactGenres(v);
  if (exact) return exact.map(tag);
  if (v.category == null) return [];
  const said = saidOf(v);
  const id = kindOf(v.category) === 'video' ? v.category : (v.subcategory ?? 0);
  const old = OLD_GENRES.get(id);
  if (!old) return said.map(([x]) => tag(x));
  // One idea under another name or number (Cartoons, Subscreen's Other): that one.
  if (old.now.length === 1) return said.map(([x]) => tag(x));
  return [
    { id, name: old.name },
    ...said.slice(old.now.length ? 1 : 0).map(([x]) => tag(x)),
  ];
}

/** The genres an owner may have meant by a title's old one, to pick from. */
export function oldChoice(v: Filed): { name: string; now: number[] } | null {
  if (exactGenres(v) || v.category == null) return null;
  const id = kindOf(v.category) === 'video' ? v.category : v.subcategory;
  const old = id ? OLD_GENRES.get(id) : undefined;
  return old && old.now.length > 1
    ? { name: old.name, now: [...old.now] }
    : null;
}

// ---------------------------------------------------------------- picking them

/** The genres a title has so far, to go on from: the exact ones, or its old one if that is one idea. */
export function pickedGenres(v: Filed): number[] {
  return exactGenres(v) ?? (oldChoice(v) ? [] : genresOf(v));
}

const KIND_CATEGORY = { video: null, movie: MOVIES, series: SERIES } as const;

/** How a title of this kind with these genres is filed. */
export const filedAs = (kind: GenreKind, genres: readonly number[]): Filed => ({
  ...(filedUnder(genres) ?? {
    category: KIND_CATEGORY[kind],
    subcategory: null,
  }),
  genres: [...genres],
});

/** The same for another kind: Comedy stays Comedy, and what the other kind has not is left out. */
export function filedAsKind(v: Filed, kind: GenreKind): Filed {
  const names = pickedGenres(v).map(genreName);
  return filedAs(
    kind,
    names.flatMap(
      (name) => genresFor(kind).find((x) => x.name === name)?.id ?? []
    )
  );
}

// ---------------------------------------------------------------- as published

const digits = (v: unknown): number | null => {
  const s =
    typeof v === 'number' || typeof v === 'string' ? String(v).trim() : '';
  return /^\d{1,6}$/.test(s) ? Number(s) : null;
};

/** The fields of a title's document. */
export function filedFrom(doc: {
  category?: unknown;
  subcategory?: unknown;
  genres?: unknown;
}): Filed {
  const category = digits(doc.category);
  return {
    category,
    subcategory: digits(doc.subcategory),
    genres: cleanGenres(doc.genres, kindOf(category)),
  };
}

/** Reads the start of a QDN description. */
export function filedFromHeader(description: string | null | undefined): {
  category: number | null;
  subcategory: number | null;
  genres?: number[];
} {
  const head = /\*\*(category:\d[^*]*)/.exec(description ?? '')?.[1];
  const m = /^category:(\d+);(?:subcategory:(\d*);?)?/.exec(head ?? '');
  if (!m) return { category: null, subcategory: null };
  const category = Number(m[1]);
  const exact = /;g:\.([\d.]*)\.(?:;|$)/
    .exec(head!)?.[1]
    .split('.')
    .map(Number);
  const genres = cleanGenres(exact, kindOf(category));
  return {
    category,
    subcategory: m[2] ? Number(m[2]) : null,
    ...(genres.length ? { genres } : {}),
  };
}

/**
 * The start of a title's QDN description, up to its codes: the old category and subcategory, those
 * of its further genres, and the exact ones.
 */
export function headerCodes(doc: {
  category?: unknown;
  subcategory?: unknown;
  genres?: unknown;
}): string {
  const v = filedFrom(doc);
  const pair = (c: number | null, s: number | null) =>
    `category:${c ?? ''};subcategory:${s ?? ''};`;
  const main = pair(v.category ?? null, v.subcategory ?? null);
  const exact = exactGenres(v);
  if (!exact) return main;
  const more = new Set<string>();
  for (const id of exact) {
    const { old, form } = BY_ID.get(id)!;
    const [c, s] = old;
    if (s === null) {
      // A podcast is not also a Lifestyle video.
      if (c !== v.category && !form) more.add(`category:${c};`);
    } else if (c !== v.category || s !== v.subcategory) more.add(pair(c, s));
  }
  return `${main}${[...more].join('')}g:.${exact.join('.')}.;`;
}

/** The `genres` key of a title's document: none when no genre was picked. */
export const genresKey = (
  genres: readonly number[] | null | undefined
): { genres?: number[] } => (genres?.length ? { genres: [...genres] } : {});

/** Whether two titles are filed the same. */
export const sameFiling = (a: Filed, b: Filed): boolean =>
  (a.category ?? null) === (b.category ?? null) &&
  (a.subcategory ?? null) === (b.subcategory ?? null) &&
  (a.genres ?? []).join() === (b.genres ?? []).join();

/** The bytes QDN keeps of a description. */
const DESCRIPTION_BYTES = 240;

/**
 * A whole QDN description: its start (`codes`: what stands between the stars) and as much of the
 * text as there is room for.
 */
export function qdnDescription(codes: string, text: string): string {
  const head = `**${codes}**`;
  let room = DESCRIPTION_BYTES - utf8Length(head);
  let kept = '';
  for (const ch of text) {
    room -= utf8Length(ch);
    if (room < 0) break;
    kept += ch;
  }
  return head + kept;
}
const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/**
 * What to look for in the QDN descriptions to find the titles of a genre or category: any of these
 * (the node's `keywords`). The rows still have to pass inGenre: an old code can stand for two.
 */
export function genreKeywords(id: number): string[] {
  if (id === MOVIES || id === SERIES) return [`category:${id};`];
  const wanted = OLD_GENRES.get(id)?.now ?? [id];
  const out = new Set<string>();
  for (const x of [...VIDEO_GENRES, ...MOVIE_GENRES, ...SERIES_GENRES])
    if (says([x.id], id)) out.add(`.${x.id}.`);
  // Its old codes: a genre's has the category's number in front (104, 205), a category has none.
  const code = (one: number) =>
    one >= 100 && one < 300
      ? `category:${Math.floor(one / 100)};subcategory:${one};`
      : `category:${one};`;
  for (const [one, old] of OLD_GENRES)
    if (one === id || old.now.some((x) => wanted.includes(x)))
      out.add(code(one));
  for (const one of wanted)
    if (one < 300 && BY_ID.has(one) && isOldCode(one)) out.add(code(one));
  if (wanted.includes(402))
    for (const s of [402, 106, 204]) out.add(`subcategory:${s};`);
  if (wanted.includes(400)) out.add('subcategory:400;');
  if (wanted.includes(QORTAL)) out.add('category:4;subcategory:401;');
  return [...out];
}

/**
 * The searches that together find every video in all of these categories: its QDN description has
 * `description` (when given) and any of `keywords`. Their rows still have to pass inEveryGenre.
 */
export function genreSearches(
  ids: readonly number[]
): { description?: string; keywords: string[] }[] {
  if (ids.length < 2) return ids.map((id) => ({ keywords: genreKeywords(id) }));
  const words = ids
    .map((id) => {
      const all = genreKeywords(id);
      return {
        exact: all.filter((w) => w.startsWith('.')),
        category: all.filter((w) => /^category:\d+;$/.test(w)),
        detail: all.filter((w) => w.includes('subcategory:')),
      };
    })
    .sort((a, b) => a.exact.length - b.exact.length);
  const [one, two] = words;
  const out = one.exact.map((description) => ({
    description,
    keywords: two.exact,
  }));
  // From before: a category, and Documentary or Tutorial as its detail.
  const detail = words.find((w) => w.detail.length);
  const other = words.find((w) => w !== detail && w.category.length);
  if (ids.length === 2 && detail && other)
    for (const description of other.category)
      out.push({ description, keywords: detail.detail });
  return out;
}

// ---------------------------------------------------------------- a choice of several

/** Categories in an address: "12-402" (Science that is a documentary). Unknown ones are left out. */
export function readCategories(raw: string | null | undefined): number[] {
  const ids = (raw ?? '')
    .split(/[-,.]/)
    .filter((x) => /^\d{1,6}$/.test(x))
    .map(Number);
  const known = ids.filter(
    (id) => id === MOVIES || id === SERIES || isVideoCategory(id)
  );
  // Movies and TV Series have pages of their own, with their own genres.
  const page = known.find((id) => id === MOVIES || id === SERIES);
  return page ? [page] : [...new Set(known)].slice(0, GENRES_MAX);
}

/** Genres of Movies or TV Series in an address, one from before (104) and NO_GENRE too. */
export function readGenres(
  raw: string | null | undefined,
  category: number
): number[] {
  const ids = (raw ?? '')
    .split(/[-,.]/)
    .filter((x) => /^\d{1,6}$/.test(x))
    .map(Number);
  const known = ids.filter(
    (id) =>
      id === NO_GENRE ||
      (Math.floor(id / 100) === category && genreName(id) !== '')
  );
  // Without a genre and with one is nothing.
  return known.includes(NO_GENRE)
    ? [NO_GENRE]
    : [...new Set(known)].slice(0, GENRES_MAX);
}

/** For the address; null for none. */
export const writeIds = (ids: readonly number[]): string | null =>
  ids.join('-') || null;

/** "Science + Documentary" */
export const genreNames = (ids: readonly number[]): string =>
  ids.map((id) => (id === NO_GENRE ? 'No genre' : genreName(id))).join(' + ');

/** How many titles show under each genre, those without one under NO_GENRE. */
export function countGenres(titles: readonly Filed[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const v of titles) {
    const own = genresOf(v);
    for (const id of own.length ? own : [NO_GENRE])
      out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** What else the titles in all of `ids` are, with how many of them. */
export function genresAlong(
  titles: readonly Filed[],
  ids: readonly number[]
): Map<number, number> {
  const out = new Map<number, number>();
  if (!ids.length || ids.length >= GENRES_MAX || ids.includes(NO_GENRE))
    return out;
  for (const v of titles) {
    if (!inEveryGenre(v, ids)) continue;
    for (const id of genresOf(v))
      if (!ids.includes(id) && inEveryGenre(v, [...ids, id]))
        out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** The one that says most about a video, to look for others like it. */
export function mainGenre(v: Filed): number | null {
  const exact = exactGenres(v);
  return exact ? (mainOf(exact)?.id ?? null) : (v.category ?? null);
}

/** The share of the two titles' genres that both have, 0 to 1. */
export function genreOverlap(a: Filed, b: Filed): number {
  const [x, y] = [genresOf(a), genresOf(b)];
  const both = x.filter((id) => y.includes(id)).length;
  return both ? both / new Set([...x, ...y]).size : 0;
}

/** How alike two titles are by what they are about, 0 to 1: the category is half, the genres in it the rest. */
export function likeness(a: Filed, b: Filed): number {
  const same = a.category != null && a.category === b.category ? 1 : 0;
  // Of one of them no more is known than its category.
  if (!genresOf(a).length || !genresOf(b).length) return same;
  return 0.5 * same + 0.5 * genreOverlap(a, b);
}

// ---------------------------------------------------------------- looking one up

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The genres a few typed letters may mean: by name first, then by the other words for them. */
export function findGenres(list: readonly Genre[], typed: string): Genre[] {
  const t = plain(typed);
  if (!t) return [...list];
  const starts = (s: string) => ` ${plain(s)}`.includes(` ${t}`);
  const joined = t.replace(/ /g, '');
  const byName = list.filter(
    (x) => starts(x.name) || plain(x.name).replace(/ /g, '').startsWith(joined)
  );
  return [
    ...byName,
    ...list.filter((x) => !byName.includes(x) && starts(x.words ?? '')),
  ];
}
