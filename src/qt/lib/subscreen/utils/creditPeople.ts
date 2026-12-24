// Ported from Subscreen src/utils/creditPeople.ts @ ee4455e; keep in step with it.
import { objectToBase64 } from '../qapp';
import ShortUniqueId from 'short-unique-id';
import { SUBSCREEN_PERSON_BASE } from '../constants/qdn';
import {
  CREW_ROLES,
  type CreditEntry,
  type CreditRole,
  type MergedPerson,
  type PersonDocument,
  type PersonRef,
} from '../types/title';
import { sameCredit } from './credits';
import { personSlug } from './hash';
import { personNameKey } from './personName';
import { PERSON_NAME_MAX } from './qdnParse';
import { searchPeople } from './qdn';

const uid = new ShortUniqueId({ length: 5 });

/** Trims, collapses whitespace and caps a typed person name. */
export function cleanPersonName(value: string) {
  return value.trim().replace(/\s+/g, ' ').slice(0, PERSON_NAME_MAX).trim();
}

/**
 * Finds an existing Subscreen person with exactly this name (case and spacing ignored)
 * by searching QDN for the typed name, so a new credit reuses the person instead of
 * publishing a duplicate. Never throws: a failed search returns null.
 */
export async function findPersonByName(displayName: string): Promise<MergedPerson | null> {
  const key = personNameKey(displayName);
  if (!key) return null;
  try {
    const people = await searchPeople(cleanPersonName(displayName));
    return people.find((person) => personNameKey(person.displayName) === key) ?? null;
  } catch {
    return null;
  }
}

export interface PersonResource {
  ref: PersonRef;
  document: PersonDocument;
  resource: {
    name: string;
    service: 'DOCUMENT';
    identifier: string;
    data64: string;
    title: string;
    description: string;
    filename: string;
  };
}

/** A new person document (DOCUMENT subscreen_person_<slug>_<rnd>) ready for publishMultipleResources. */
export async function buildPersonResource(
  publisher: string,
  displayName: string
): Promise<PersonResource> {
  const name = cleanPersonName(displayName);
  let slug = personSlug(name) || 'person';
  // subscreen_person_profile_ is the bio prefix: never let a slug produce it.
  if (slug.startsWith('profile')) slug = `p-${slug}`.slice(0, 20);
  const identifier = `${SUBSCREEN_PERSON_BASE}${slug}_${uid.rnd()}`;
  const document: PersonDocument = { displayName: name };
  return {
    ref: { name: publisher, identifier, service: 'DOCUMENT' },
    document,
    resource: {
      name: publisher,
      service: 'DOCUMENT',
      identifier,
      data64: await objectToBase64(document),
      title: name.slice(0, 50),
      description: name,
      filename: 'person.json',
    },
  };
}

/** Role picker order: cast first, then crew. */
export const CREDIT_ENTRY_ROLES: readonly CreditRole[] = ['actor', ...CREW_ROLES];

/** What a credit entry row submits. */
export interface CreditEntryValue {
  displayName: string;
  role: CreditRole;
  character?: string;
  /** Set when the name matches a Subscreen person from the suggestions. */
  person?: MergedPerson;
}

/** false keeps the inputs as they are; a string keeps them and shows it as a hint. */
export type CreditEntrySubmitResult = boolean | string | void;

/** True when `credits` already holds this person in this role with the same character. */
export function creditAlreadyListed(credits: CreditEntry[], value: CreditEntryValue) {
  const probe = {
    role: value.role,
    displayName: value.displayName,
    personRef: value.person?.ref ?? { name: '', identifier: '', service: 'DOCUMENT' as const },
  };
  return credits.find(
    (credit) =>
      sameCredit(credit, probe) &&
      (value.role !== 'actor' ||
        (credit.character?.trim().toLowerCase() || '') ===
          (value.character?.trim().toLowerCase() || ''))
  );
}

