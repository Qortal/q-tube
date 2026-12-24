// The people a search text names ("bruce" → Bruce Willis, Bruce Greenwood), for the row above the
// Movies and TV Series lists: from the kept index of credits, which knows their roles, and from two
// searches on the node, for person documents with that name and for credits that name them (both
// say the names in their search rows, so no document has to be read).
import type { CreditRole } from '../../lib/subscreen';
import { SUBSCREEN_PERSON_BASE, SUBSCREEN_PERSON_PROFILE_BASE } from '../../lib/subscreen/constants/qdn';
import { personNameKey } from '../../lib/subscreen/utils/personName';
import { searchRows } from '../../lib/deepIndex';
import { creditRowsNaming, openIndex } from './peopleIndex';

export interface NamedPerson {
  displayName: string;
  ref: { name: string; identifier: string };
  roles?: CreditRole[];
  /** How many titles credit them, as far as this device knows. */
  titles?: number;
}

const MAX = 24;

/** `here`: what this device knows at once; `node`: with what the node adds. */
export function peopleNamed(text: string): { here: Promise<NamedPerson[]>; node: Promise<NamedPerson[]> } {
  const key = personNameKey(text);
  const here = key.length < 2 ? Promise.resolve([]) : openIndex().then((ix) => rank(ix.named(key), key));
  const node = here.then(async (known) => {
    if (key.length < 2) return known;
    const [rows, credits] = await Promise.all([searchRows({ service: 'DOCUMENT', identifier: SUBSCREEN_PERSON_BASE, query: key, includemetadata: true, limit: 60 }, undefined, 15_000), creditRowsNaming(key, true).catch(() => [])]);
    const all = new Map(known.map((p) => [personNameKey(p.displayName), p]));
    for (const r of rows) {
      const displayName = r.metadata?.title?.trim() ?? '';
      const at = personNameKey(displayName);
      if (!at.includes(key) || all.has(at) || r.size <= 32 || !r.identifier.startsWith(SUBSCREEN_PERSON_BASE) || r.identifier.startsWith(SUBSCREEN_PERSON_PROFILE_BASE)) continue;
      all.set(at, { displayName, ref: { name: r.name, identifier: r.identifier } });
    }
    // Those in more titles first, also while the index does not have their credits yet.
    const casts = credits.map((r) => ` ${personNameKey(r.metadata?.description ?? '')} `);
    return rank(
      [...all].map(([at, p]) => ({ ...p, titles: Math.max(p.titles ?? 0, casts.filter((c) => c.includes(` ${at} `)).length) })),
      key,
    );
  });
  return { here, node };
}

/** Names that start with the text first, then those where a word does, each by how many titles they have. */
function rank(people: NamedPerson[], key: string): NamedPerson[] {
  const place = (p: NamedPerson) => {
    const name = personNameKey(p.displayName);
    return name.startsWith(key) ? 0 : name.includes(` ${key}`) ? 1 : 2;
  };
  return people
    .map((p) => ({ p, at: place(p) }))
    .sort((a, b) => a.at - b.at || (b.p.titles ?? 0) - (a.p.titles ?? 0) || a.p.displayName.localeCompare(b.p.displayName))
    .slice(0, MAX)
    .map(({ p }) => p);
}
