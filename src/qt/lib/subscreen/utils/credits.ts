// Ported from Subscreen src/utils/credits.ts @ ee4455e; keep in step with it.
import type { Service } from 'qapp-core';
import { SUBSCREEN_CREDITS_BASE } from '../constants/qdn';
import {
  CREDIT_ROLES,
  isCreditRole,
  type CreditEntry,
  type CreditRemoval,
  type CreditRole,
  type CreditsDocument,
  type PersonRef,
  type TitleRef,
} from '../types/title';
import { utf8Bytes } from './async';
import { titleHash } from './hash';
import { personNameKey } from './personName';
import { samePublisher } from './publishers';
import { isPlainObject, PERSON_NAME_MAX } from './qdnParse';

export const CREDIT_TEXT_MAX = 80;
export const CREDITS_PER_DOCUMENT_MAX = 200;
export const CREDITS_DOCUMENT_VERSION = 2;

export const CREDIT_ROLE_LABELS: Record<CreditRole, string> = {
  director: 'Director',
  actor: 'Actor',
  writer: 'Writer',
  producer: 'Producer',
  composer: 'Composer',
  cinematographer: 'Cinematographer',
  editor: 'Editor',
};

export const CREDIT_ROLE_GROUP_LABELS: Record<CreditRole, string> = {
  director: 'Directors',
  actor: 'Cast',
  writer: 'Writers',
  producer: 'Producers',
  composer: 'Music',
  cinematographer: 'Cinematography',
  editor: 'Editing',
};

export function creditRoleLabel(role: CreditRole) {
  return CREDIT_ROLE_LABELS[role] ?? 'Crew';
}

export function creditsIdentifier(ref: TitleRef) {
  return `${SUBSCREEN_CREDITS_BASE}${titleHash(ref.service, ref.name, ref.identifier)}`;
}

/** One credit per (role, person): newest version wins, so a corrected character replaces the old one. */
export function creditKey(entry: Pick<CreditEntry, 'role' | 'displayName' | 'personRef'>) {
  const person = personNameKey(entry.displayName || '') || `ref:${entry.personRef?.identifier || ''}`;
  return `${entry.role}:${person}`;
}

/** True when `a` and `b` name the same person in the same role (by identifier or by name). */
export function sameCredit(
  a: Pick<CreditEntry, 'role' | 'displayName' | 'personRef'>,
  b: Pick<CreditEntry, 'role' | 'displayName' | 'personRef'>
) {
  if (a.role !== b.role) return false;
  if (a.personRef?.identifier && a.personRef.identifier === b.personRef?.identifier) return true;
  const left = personNameKey(a.displayName || '');
  return Boolean(left) && left === personNameKey(b.displayName || '');
}

function parsePersonRef(value: unknown): PersonRef | null {
  if (!isPlainObject(value)) return null;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const identifier = typeof value.identifier === 'string' ? value.identifier.trim() : '';
  if (!name || !identifier) return null;
  const service =
    typeof value.service === 'string' && value.service ? (value.service as Service) : 'DOCUMENT';
  return { name, identifier, service };
}

function optionalText(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, CREDIT_TEXT_MAX);
  return trimmed || undefined;
}

function timestamp(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseCreditEntry(value: unknown): CreditEntry | null {
  if (!isPlainObject(value) || !isCreditRole(value.role)) return null;
  const displayName =
    typeof value.displayName === 'string'
      ? value.displayName.trim().slice(0, PERSON_NAME_MAX)
      : '';
  const personRef = parsePersonRef(value.personRef);
  if (!displayName || !personRef) return null;
  const entry: CreditEntry = { personRef, role: value.role, displayName };
  const character = value.role === 'actor' ? optionalText(value.character) : undefined;
  if (character) entry.character = character;
  const at = timestamp(value.at);
  if (at) entry.at = at;
  return entry;
}

function parseRemoval(value: unknown, publisher: string): CreditRemoval | null {
  if (!isPlainObject(value) || !isCreditRole(value.role)) return null;
  const personRef = parsePersonRef(value.personRef);
  const at = timestamp(value.at);
  if (!personRef || !at) return null;
  const removal: CreditRemoval = { personRef, role: value.role, by: publisher, at };
  const displayName = optionalText(value.displayName);
  if (displayName) removal.displayName = displayName;
  const character = optionalText(value.character);
  if (character) removal.character = character;
  return removal;
}

/**
 * Validates a fetched credits body. Returns null when the shape is wrong or, when
 * `expectedIdentifier` is given, when the body's titleRef does not hash to it.
 * `publisher` (the search row's name) is stamped on removals and, for version 2
 * documents, on entries as addedBy (never trusted from the body).
 */
export function parseCreditsDocument(
  value: unknown,
  options: { expectedIdentifier?: string; publisher?: string } = {}
): CreditsDocument | null {
  if (!isPlainObject(value) || !isPlainObject(value.titleRef)) return null;
  const ref = value.titleRef;
  if (
    typeof ref.service !== 'string' ||
    typeof ref.name !== 'string' ||
    typeof ref.identifier !== 'string' ||
    !ref.name ||
    !ref.identifier
  ) {
    return null;
  }
  const titleRef: TitleRef = {
    service: ref.service as Service,
    name: ref.name,
    identifier: ref.identifier,
  };
  if (options.expectedIdentifier && creditsIdentifier(titleRef) !== options.expectedIdentifier) {
    return null;
  }
  if (!Array.isArray(value.people)) return null;
  const version = Number(value.version) >= CREDITS_DOCUMENT_VERSION ? CREDITS_DOCUMENT_VERSION : undefined;
  const publisher = options.publisher?.trim() || '';
  const people = value.people
    .slice(0, CREDITS_PER_DOCUMENT_MAX)
    .map(parseCreditEntry)
    .filter((entry): entry is CreditEntry => Boolean(entry))
    .map((entry) => (version && publisher ? { ...entry, addedBy: publisher } : entry));
  const removed =
    publisher && Array.isArray(value.removed)
      ? value.removed
          .slice(0, CREDITS_PER_DOCUMENT_MAX)
          .map((row) => parseRemoval(row, publisher))
          .filter((row): row is CreditRemoval => Boolean(row))
      : [];
  const doc: CreditsDocument = { titleRef, people };
  if (removed.length) doc.removed = removed;
  if (version) doc.version = version;
  return doc;
}

export interface CreditRecord {
  /** Search row name: who published this document. */
  publisher: string;
  /** Search row updated ?? created (ms). */
  updated?: number;
  document: CreditsDocument;
}

function isOwner(name: string | undefined, owners: string[]) {
  return owners.some((owner) => samePublisher(owner, name));
}

/**
 * Merges every publisher's credits document for one title.
 * - A removal hides an entry when it matches (same role and person) and was made at or
 *   after the entry was added, and either the remover is a title owner (hides it for
 *   everyone) or the remover added that entry (addedBy). Legacy entries (no addedBy)
 *   can only be hidden by an owner.
 * - Duplicates (same role + person name) collapse to the newest version; the list keeps
 *   first-appearance order, oldest documents first.
 */
export function mergeCredits(records: CreditRecord[], owners: string[] = []): CreditEntry[] {
  const sorted = [...records].sort((a, b) => (a.updated || 0) - (b.updated || 0));
  const removals = sorted.flatMap((record) => record.document.removed || []);
  const entries: Array<{ entry: CreditEntry; time: number }> = [];
  for (const record of sorted) {
    for (const entry of record.document.people) {
      // v2 documents stamp `at` on every entry they add, so a v2 entry without one is a
      // migrated legacy entry: time 0, or republishing would re-date it past removals.
      entries.push({
        entry,
        time: entry.at ?? (record.document.version ? 0 : record.updated ?? 0),
      });
    }
  }
  const visible = entries.filter(
    ({ entry, time }) =>
      !removals.some(
        (removal) =>
          sameCredit(removal as CreditEntry, entry) &&
          removal.at >= time &&
          (isOwner(removal.by, owners) || samePublisher(removal.by, entry.addedBy))
      )
  );
  const order: string[] = [];
  const newest = new Map<string, { entry: CreditEntry; time: number }>();
  for (const row of visible) {
    const key = creditKey(row.entry);
    const current = newest.get(key);
    if (!current) {
      order.push(key);
      newest.set(key, row);
    } else if (row.time >= current.time) {
      newest.set(key, row);
    }
  }
  return order.map((key) => newest.get(key)!.entry);
}

/** Whether `viewer` may remove `entry`: title owners can remove anything, others only what they added. */
export function canRemoveCredit(
  entry: Pick<CreditEntry, 'addedBy'>,
  viewer: string | null | undefined,
  owners: string[]
) {
  if (!viewer) return false;
  return isOwner(viewer, owners) || samePublisher(entry.addedBy, viewer);
}

function stripEntry(entry: CreditEntry): CreditEntry {
  const next: CreditEntry = {
    personRef: entry.personRef,
    role: entry.role,
    displayName: entry.displayName.trim().slice(0, PERSON_NAME_MAX),
  };
  const character = entry.role === 'actor' ? optionalText(entry.character) : undefined;
  if (character) next.character = character;
  if (entry.at) next.at = entry.at;
  return next;
}

/**
 * Builds the publisher's OWN credits document (version 2) from a FRESH read of it.
 * - `current`: the publisher's existing document (null when none). A legacy document
 *   (a merged copy of everyone's credits) is migrated: entries that also appear in
 *   `others` are dropped as copies, the rest are kept.
 * - `add`: entries to add or replace (same role + person); clears a matching own removal.
 * - `remove`: entries to hide; drops the matching own entry and records a removal row,
 *   which hides the credit for everyone when the publisher owns the title.
 * The result never contains other publishers' entries.
 */
export function buildOwnCreditsDocument(options: {
  titleRef: TitleRef;
  publisher: string;
  current: CreditsDocument | null;
  others?: CreditRecord[];
  add?: CreditEntry[];
  remove?: Array<Pick<CreditEntry, 'personRef' | 'role' | 'displayName' | 'character'>>;
  now?: number;
}): CreditsDocument {
  const now = options.now ?? Date.now();
  const current = options.current;
  let people: CreditEntry[] = (current?.people || []).map(stripEntry);
  if (current && !current.version && options.others?.length) {
    const copied = new Set(
      options.others
        .filter((record) => !samePublisher(record.publisher, options.publisher))
        .flatMap((record) => record.document.people.map(creditKey))
    );
    people = people.filter((entry) => !copied.has(creditKey(entry)));
  }
  let removed: CreditRemoval[] = (current?.removed || []).map((row) => ({
    ...row,
    by: options.publisher,
  }));

  for (const target of options.remove || []) {
    const probe = target as CreditEntry;
    people = people.filter((entry) => !sameCredit(entry, probe));
    removed = removed.filter((row) => !sameCredit(row as CreditEntry, probe));
    const removal: CreditRemoval = {
      personRef: target.personRef,
      role: target.role,
      displayName: target.displayName,
      by: options.publisher,
      at: now,
    };
    if (target.character) removal.character = target.character;
    removed.push(removal);
  }
  for (const entry of options.add || []) {
    people = people.filter((row) => !sameCredit(row, entry));
    removed = removed.filter((row) => !sameCredit(row as CreditEntry, entry));
    people.push({ ...stripEntry(entry), at: now });
  }

  const doc: CreditsDocument = {
    titleRef: options.titleRef,
    people: people.slice(-CREDITS_PER_DOCUMENT_MAX),
    version: CREDITS_DOCUMENT_VERSION,
  };
  if (removed.length) {
    doc.removed = removed.sort((a, b) => a.at - b.at).slice(-CREDITS_PER_DOCUMENT_MAX);
  }
  return doc;
}

/**
 * QDN description for a credits document: the people's name keys, newest first,
 * deduped and cut before QDN's 240-byte limit so the newest credit is always searchable
 * (loadFilmography searches credits by name).
 */
export function creditsDescription(people: CreditEntry[], maxBytes = 240) {
  const ordered = [...people].sort((a, b) => (b.at || 0) - (a.at || 0));
  const seen = new Set<string>();
  let out = '';
  for (const entry of ordered) {
    const key = personNameKey(entry.displayName || '');
    if (!key || seen.has(key)) continue;
    const next = out ? `${out} ${key}` : key;
    if (utf8Bytes(next) > maxBytes) continue;
    seen.add(key);
    out = next;
  }
  return out;
}

export function creditsTitle(ref: TitleRef) {
  return `Credits ${ref.identifier}`.slice(0, 50);
}

export function groupCreditsByRole(credits: CreditEntry[]) {
  return CREDIT_ROLES.map((role) => ({
    role,
    label: CREDIT_ROLE_GROUP_LABELS[role],
    items: credits.filter((credit) => credit.role === role),
  })).filter((group) => group.items.length > 0);
}
