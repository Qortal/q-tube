// Ported from Subscreen src/utils/peopleBrowse.ts @ ee4455e; keep in step with it.
import { CREDIT_ROLES, type CreditRole, type MergedPerson } from '../types/title';

export type PeopleRoleFilter = '' | CreditRole;
export type PeopleCreditFilter = '' | 'movies' | 'series' | 'both';
export type PeopleMinTitles = '' | '2' | '5';
export type PeopleSort =
  | 'name-asc'
  | 'name-desc'
  | 'newest'
  | 'oldest'
  | 'titles-desc'
  | 'movies-desc'
  | 'series-desc';

export interface PeopleBrowse {
  q: string;
  role: PeopleRoleFilter;
  credit: PeopleCreditFilter;
  minTitles: PeopleMinTitles;
  sort: PeopleSort;
}

export const DEFAULT_PEOPLE_BROWSE: PeopleBrowse = {
  q: '',
  role: '',
  credit: '',
  minTitles: '',
  sort: 'name-asc',
};

const SORTS: PeopleSort[] = [
  'name-asc',
  'name-desc',
  'newest',
  'oldest',
  'titles-desc',
  'movies-desc',
  'series-desc',
];
const ROLES: PeopleRoleFilter[] = ['', ...CREDIT_ROLES];
const CREDITS: PeopleCreditFilter[] = ['', 'movies', 'series', 'both'];
const MIN_TITLES: PeopleMinTitles[] = ['', '2', '5'];

export const PEOPLE_SORTS: { value: PeopleSort; label: string }[] = [
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'titles-desc', label: 'Most titles' },
  { value: 'movies-desc', label: 'Most movies' },
  { value: 'series-desc', label: 'Most series' },
];

export const PEOPLE_MIN_TITLES: { value: PeopleMinTitles; label: string }[] = [
  { value: '', label: 'Any' },
  { value: '2', label: '2+ titles' },
  { value: '5', label: '5+ titles' },
];

export function parsePeopleBrowse(params: URLSearchParams): PeopleBrowse {
  const sortRaw = params.get('sort') as PeopleSort | null;
  const roleRaw = (params.get('role') || '') as PeopleRoleFilter;
  const creditRaw = (params.get('credit') || '') as PeopleCreditFilter;
  const minRaw = (params.get('titles') || '') as PeopleMinTitles;
  return {
    q: (params.get('q') || '').trim(),
    role: ROLES.includes(roleRaw) ? roleRaw : '',
    credit: CREDITS.includes(creditRaw) ? creditRaw : '',
    minTitles: MIN_TITLES.includes(minRaw) ? minRaw : '',
    sort: sortRaw && SORTS.includes(sortRaw) ? sortRaw : DEFAULT_PEOPLE_BROWSE.sort,
  };
}

export function writePeopleBrowse(params: URLSearchParams, browse: PeopleBrowse) {
  setOrDelete(params, 'q', browse.q, '');
  setOrDelete(params, 'role', browse.role, '');
  setOrDelete(params, 'credit', browse.credit, '');
  setOrDelete(params, 'titles', browse.minTitles, '');
  setOrDelete(params, 'sort', browse.sort, DEFAULT_PEOPLE_BROWSE.sort);
}

function setOrDelete(params: URLSearchParams, key: string, value: string, fallback: string) {
  if (!value || value === fallback) params.delete(key);
  else params.set(key, value);
}

export function peopleIsFiltered(browse: PeopleBrowse) {
  return Boolean(browse.q.trim() || browse.role || browse.credit || browse.minTitles);
}

function titleCount(person: MergedPerson) {
  return person.titleCount || 0;
}

function movieCount(person: MergedPerson) {
  return person.movieCount || 0;
}

function seriesCount(person: MergedPerson) {
  return person.seriesCount || 0;
}

export function applyPeopleBrowse(people: MergedPerson[], browse: PeopleBrowse) {
  const q = browse.q.trim().toLowerCase();
  const needed = browse.minTitles ? Number(browse.minTitles) : 0;
  const next = people.filter((person) => {
    if (browse.role && !(person.roles || []).includes(browse.role)) return false;
    if (browse.credit === 'movies' && movieCount(person) < 1) return false;
    if (browse.credit === 'series' && seriesCount(person) < 1) return false;
    if (browse.credit === 'both' && (movieCount(person) < 1 || seriesCount(person) < 1)) {
      return false;
    }
    if (needed && titleCount(person) < needed) return false;
    if (!q) return true;
    return `${person.displayName} ${person.bio || ''}`.toLowerCase().includes(q);
  });
  next.sort((left, right) => {
    if (browse.sort === 'newest') return (right.created || 0) - (left.created || 0);
    if (browse.sort === 'oldest') return (left.created || 0) - (right.created || 0);
    if (browse.sort === 'titles-desc') {
      return titleCount(right) - titleCount(left) || byName(left, right);
    }
    if (browse.sort === 'movies-desc') {
      return movieCount(right) - movieCount(left) || byName(left, right);
    }
    if (browse.sort === 'series-desc') {
      return seriesCount(right) - seriesCount(left) || byName(left, right);
    }
    const nameOrder = byName(left, right);
    return browse.sort === 'name-desc' ? -nameOrder : nameOrder;
  });
  return next;
}

function byName(left: MergedPerson, right: MergedPerson) {
  return left.displayName.localeCompare(right.displayName, undefined, {
    sensitivity: 'base',
  });
}

export function peopleRoleCounts(people: MergedPerson[]) {
  let actors = 0;
  let directors = 0;
  let inMovies = 0;
  let inSeries = 0;
  let inBoth = 0;
  const byRole = Object.fromEntries(CREDIT_ROLES.map((role) => [role, 0])) as Record<
    CreditRole,
    number
  >;
  for (const person of people) {
    if (person.roles?.includes('actor')) actors += 1;
    if (person.roles?.includes('director')) directors += 1;
    for (const role of new Set(person.roles || [])) {
      if (role in byRole) byRole[role] += 1;
    }
    const movies = movieCount(person) > 0;
    const series = seriesCount(person) > 0;
    if (movies) inMovies += 1;
    if (series) inSeries += 1;
    if (movies && series) inBoth += 1;
  }
  return { actors, directors, inMovies, inSeries, inBoth, byRole };
}

export function personCreditLabel(person: MergedPerson) {
  const movies = movieCount(person);
  const series = seriesCount(person);
  const parts: string[] = [];
  if (movies) parts.push(`${movies} ${movies === 1 ? 'movie' : 'movies'}`);
  if (series) parts.push(`${series} series`);
  return parts.join(' · ');
}
