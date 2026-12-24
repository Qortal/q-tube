// Ported from Subscreen src/constants/categories.ts @ ee4455e; keep in step with it.
export interface SubCategory {
  id: number;
  name: string;
}

export interface Category {
  id: number;
  name: string;
}

const sortCategory = (a: SubCategory, b: SubCategory) => {
  if (a.name === 'Other') return 1;
  if (b.name === 'Other') return -1;
  return a.name.localeCompare(b.name);
};

export const categories: Category[] = [
  { id: 1, name: 'Movies' },
  { id: 2, name: 'Series' },
];

// Q-Tube movie/series subcategories (Categories.ts). Other is 116/216 now;
// 199/299 were used in earlier publishes and still match those chips.
export const subCategories: Record<number, SubCategory[]> = {
  1: [
    { id: 101, name: 'Action & Adventure' },
    { id: 102, name: 'Comedy' },
    { id: 103, name: 'Drama' },
    { id: 104, name: 'Fantasy & Science Fiction' },
    { id: 105, name: 'Horror & Thriller' },
    { id: 106, name: 'Documentaries' },
    { id: 107, name: 'Animated' },
    { id: 108, name: 'Family & Kids' },
    { id: 109, name: 'Romance' },
    { id: 110, name: 'Mystery & Crime' },
    { id: 111, name: 'Historical & War' },
    { id: 112, name: 'Musicals & Music Films' },
    { id: 113, name: 'Indie Films' },
    { id: 114, name: 'International Films' },
    { id: 115, name: 'Biographies & True Stories' },
    { id: 116, name: 'Other' },
  ].sort(sortCategory),
  2: [
    { id: 201, name: 'Dramas' },
    { id: 202, name: 'Comedies' },
    { id: 203, name: 'Reality & Competition' },
    { id: 204, name: 'Documentaries & Docuseries' },
    { id: 205, name: 'Sci-Fi & Fantasy' },
    { id: 206, name: 'Crime & Mystery' },
    { id: 207, name: 'Animated Series' },
    { id: 208, name: 'Kids & Family' },
    { id: 209, name: 'Historical & Period Pieces' },
    { id: 210, name: 'Action & Adventure' },
    { id: 211, name: 'Horror & Thriller' },
    { id: 212, name: 'Romance' },
    { id: 213, name: 'Anthologies' },
    { id: 214, name: 'International Series' },
    { id: 215, name: 'Miniseries' },
    { id: 216, name: 'Other' },
  ].sort(sortCategory),
};

const SUBCATEGORY_ALIASES: Record<number, number[]> = {
  116: [116, 199],
  199: [116, 199],
  216: [216, 299],
  299: [216, 299],
};

export function categoryName(id?: number) {
  return categories.find((c) => c.id === id)?.name ?? '';
}

export function subcategoryName(categoryId?: number, subcategoryId?: number) {
  if (!categoryId || !subcategoryId) return '';
  const official = subCategories[categoryId]?.find((row) => row.id === subcategoryId);
  if (official) return official.name;
  if (subcategoryId === 199 || subcategoryId === 299) return 'Other';
  return '';
}

export function subcategoryIds(id: number) {
  return SUBCATEGORY_ALIASES[id] || [id];
}

/** The filter for titles published without a genre. */
export const NO_GENRE = 0;

export function matchesSubcategory(itemId: number | undefined, selected: number) {
  if (selected === NO_GENRE) return !itemId;
  if (itemId == null) return false;
  return subcategoryIds(selected).includes(itemId);
}

// ---------------------------------------------------------------------------
// Q-Tube's whole category list (Q-Tube Categories.ts). Subscreen only lists 1 and 2
// (`categories` above); the others are offered when an owner moves a video out of
// Subscreen. Sorted like Q-Tube: by name, Other last.

export const qtubeCategories: Category[] = [
  { id: 1, name: 'Movies' },
  { id: 2, name: 'Series' },
  { id: 3, name: 'Music' },
  { id: 4, name: 'Education' },
  { id: 5, name: 'Lifestyle' },
  { id: 6, name: 'Gaming' },
  { id: 7, name: 'Technology' },
  { id: 8, name: 'Sports' },
  { id: 9, name: 'News & Politics' },
  { id: 10, name: 'Cooking & Food' },
  { id: 11, name: 'Animation' },
  { id: 12, name: 'Science' },
  { id: 13, name: 'Health & Wellness' },
  { id: 14, name: 'DIY & Crafts' },
  { id: 15, name: 'Kids & Family' },
  { id: 16, name: 'Comedy' },
  { id: 17, name: 'Travel & Adventure' },
  { id: 18, name: 'Art & Design' },
  { id: 19, name: 'Nature & Environment' },
  { id: 20, name: 'Business & Finance' },
  { id: 21, name: 'Personal Development' },
  { id: 22, name: 'Religion' },
  { id: 23, name: 'History' },
  { id: 24, name: 'Anime' },
  { id: 25, name: 'Cartoons' },
  { id: 26, name: 'Qortal' },
  { id: 27, name: 'Paranormal' },
  { id: 28, name: 'Spirituality' },
  { id: 29, name: 'Privacy' },
  { id: 99, name: 'Other' },
].sort(sortCategory);

/**
 * Q-Tube subcategories of the categories outside Subscreen that have them. Movies and
 * Series use `subCategories` above (Subscreen's current Other ids and aliases).
 */
export const qtubeSubCategories: Record<number, SubCategory[]> = {
  4: [
    { id: 400, name: 'Tutorial' },
    { id: 401, name: 'Qortal' },
    { id: 402, name: 'Documentary' },
    { id: 499, name: 'Other' },
  ].sort(sortCategory),
  24: [
    { id: 2401, name: 'Kodomomuke' },
    { id: 2402, name: 'Shonen' },
    { id: 2403, name: 'Shoujo' },
    { id: 2404, name: 'Seinen' },
    { id: 2405, name: 'Josei' },
    { id: 2406, name: 'Mecha' },
    { id: 2407, name: 'Mahou Shoujo' },
    { id: 2408, name: 'Isekai' },
    { id: 2409, name: 'Yaoi' },
    { id: 2410, name: 'Yuri' },
    { id: 2411, name: 'Harem' },
    { id: 2412, name: 'Ecchi' },
    { id: 2413, name: 'Idol' },
    { id: 2499, name: 'Other' },
  ].sort(sortCategory),
};

/** True for the Q-Tube categories Subscreen lists (Movies, Series). */
export function isSubscreenCategory(id?: number) {
  return categories.some((c) => c.id === id);
}

export function isQtubeCategory(id?: number) {
  return qtubeCategories.some((c) => c.id === id);
}

/** Q-Tube's name for a category ("Music"), or '' when unknown. */
export function qtubeCategoryName(id?: number) {
  return qtubeCategories.find((c) => c.id === id)?.name ?? '';
}

/** Every Q-Tube category a video can be moved to that takes it out of Subscreen. */
export const otherQtubeCategories: Category[] = qtubeCategories.filter(
  (c) => !isSubscreenCategory(c.id)
);
