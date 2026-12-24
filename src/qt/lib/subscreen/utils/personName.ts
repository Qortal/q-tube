// Ported from Subscreen src/utils/personName.ts @ ee4455e; keep in step with it.
import { SUBSCREEN_PERSON_PROFILE_BASE } from '../constants/qdn';
import type { MergedPerson } from '../types/title';
import { fnv1a64Hex, normalizeName } from './hash';

export function personNameKey(displayName: string) {
  return normalizeName(displayName);
}

export function personProfileIdentifier(displayName: string) {
  return `${SUBSCREEN_PERSON_PROFILE_BASE}${fnv1a64Hex(personNameKey(displayName))}`;
}

export function samePersonName(left?: string, right?: string) {
  return Boolean(left && right && personNameKey(left) === personNameKey(right));
}

export function mergePeopleByName(people: MergedPerson[]): MergedPerson[] {
  const buckets = new Map<string, MergedPerson[]>();
  for (const person of people) {
    const key = personNameKey(person.displayName);
    if (!key) continue;
    const list = buckets.get(key) || [];
    list.push(person);
    buckets.set(key, list);
  }
  return [...buckets.values()].map(mergePersonGroup);
}

function mergePersonGroup(group: MergedPerson[]): MergedPerson {
  const newest = [...group].sort((left, right) => (right.created || 0) - (left.created || 0))[0];
  const withPhoto = group.find((person) => person.photo);
  const withBio = [...group].sort(
    (left, right) => (right.bio?.length || 0) - (left.bio?.length || 0)
  )[0];
  const roles = [...new Set(group.flatMap((person) => person.roles || []))];
  const created = Math.max(0, ...group.map((person) => person.created || 0));
  return {
    ...newest,
    displayName: pickDisplayName(group),
    photo: withPhoto?.photo || newest.photo,
    bio: withBio?.bio || newest.bio,
    roles: roles.length > 0 ? roles : newest.roles,
    created: created || newest.created,
  };
}

function pickDisplayName(group: MergedPerson[]) {
  const counts = new Map<string, number>();
  for (const person of group) {
    const name = person.displayName.trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => {
    if (right[1] !== left[1]) return right[1] - left[1];
    const upperLeft = (left[0].match(/[A-Z]/g) || []).length;
    const upperRight = (right[0].match(/[A-Z]/g) || []).length;
    if (upperRight !== upperLeft) return upperRight - upperLeft;
    return left[0].localeCompare(right[0]);
  })[0][0];
}
