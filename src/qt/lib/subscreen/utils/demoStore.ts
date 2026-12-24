// Ported from Subscreen src/utils/demoStore.ts @ ee4455e; keep in step with it.
// Partial stub for Q-Tube: only the pending-rating store is real (loadRatingSummary reconciles a
// fresh rating through it, and saveLocalRating writes it), under Q-Tube's own key. Q-Tube never
// shows Subscreen's demo data, so titles, people, profiles, credits, trailers and the seed are
// stubs with the same names and signatures that never read or write storage.
import { SUBSCREEN_RATING_BASE } from '../constants/qdn';
import type {
  CatalogItem,
  CreditsDocument,
  MergedPerson,
  PersonDocument,
  PersonProfileDocument,
  PersonRef,
  RatingDocument,
  TitleRef,
  TrailerDocument,
} from '../types/title';
import { titleHash } from './hash';

// Hub and GO serve every Q-App on one origin: Subscreen's own key is 'subscreen.demo.ratings'.
const RATINGS_KEY = 'qt.subscreen.demo.ratings';

interface StoredRating {
  publisher: string;
  identifier: string;
  document: RatingDocument;
  /** When the user saved it locally (pending publish). Missing on legacy rows. */
  savedAt?: number;
}

interface StoredPerson {
  publisher: string;
  identifier: string;
  document: PersonDocument;
}

interface StoredCredits {
  publisher: string;
  identifier: string;
  document: CreditsDocument;
}

interface StoredTrailer {
  publisher: string;
  identifier: string;
  document: TrailerDocument;
}

interface StoredProfile {
  publisher: string;
  identifier: string;
  document: PersonProfileDocument;
}

const MAX_RATINGS = 500;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

/** Never throws: localStorage can be full, disabled or blocked. */
function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function ensureDemoSeed() {
  // Stub: Q-Tube has no demo seed.
}

export function listDemoTitles(): CatalogItem[] {
  return [];
}

export function upsertDemoTitle(_item: CatalogItem): boolean {
  return false;
}

export function getDemoTitle(_ref: TitleRef): CatalogItem | undefined {
  return undefined;
}

export function listDemoRatings(): StoredRating[] {
  return readJson<StoredRating[]>(RATINGS_KEY, []);
}

function ratingIdentifierFor(ref: TitleRef) {
  return `${SUBSCREEN_RATING_BASE}${titleHash(ref.service, ref.name, ref.identifier)}`;
}

function samePublisherName(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function upsertDemoRating(
  publisher: string,
  document: RatingDocument,
  options?: { savedAt?: number }
) {
  const identifier = ratingIdentifierFor(document.titleRef);
  const ratings = listDemoRatings().filter(
    (row) => !(samePublisherName(row.publisher, publisher) && row.identifier === identifier)
  );
  ratings.push({ publisher, identifier, document, savedAt: options?.savedAt ?? Date.now() });
  writeJson(RATINGS_KEY, ratings.slice(-MAX_RATINGS));
}

export function removeDemoRating(publisher: string, identifier: string) {
  const ratings = listDemoRatings();
  const next = ratings.filter(
    (row) => !(samePublisherName(row.publisher, publisher) && row.identifier === identifier)
  );
  if (next.length !== ratings.length) writeJson(RATINGS_KEY, next);
}

export function listDemoPeople(): StoredPerson[] {
  return [];
}

export function upsertDemoPerson(
  _publisher: string,
  _identifier: string,
  _document: PersonDocument
) {
  // Stub: never stored in Q-Tube.
}

export function getDemoPerson(_ref: PersonRef): MergedPerson | undefined {
  return undefined;
}

export function listDemoCredits(): StoredCredits[] {
  return [];
}

export function listDemoPersonProfiles(): StoredProfile[] {
  return [];
}

export function upsertDemoPersonProfile(
  _publisher: string,
  _document: PersonProfileDocument
) {
  // Stub: never stored in Q-Tube.
}

export function getDemoPersonProfile(
  _displayName: string,
  _ownerName?: string | null
): (PersonProfileDocument & { publisher: string }) | null {
  return null;
}

export function upsertDemoCredits(_publisher: string, _document: CreditsDocument) {
  // Stub: never stored in Q-Tube.
}

export function listDemoTrailers(): StoredTrailer[] {
  return [];
}

export function upsertDemoTrailer(_publisher: string, _document: TrailerDocument) {
  // Stub: never stored in Q-Tube.
}

export function getDemoTrailer(_ref: TitleRef): TrailerDocument | null {
  return null;
}
