// Who is credited in which movies and series (B.7), kept on this device: every credits document
// read so far (its people, packed small), a few facts about each credited title, and the profiles.
// A person's page is put together from it at once, then brought up to date from
// the node. Lazy: only the person page and what links to it load this module.
//
// Documents are asked for with ?async=true: for one the node does not have, it answers 404 at once
// and fetches it in the background. Without it such a request waits for the document, and holds one
// of the browser's few connections to the node all that time. (One of which the node has only a
// part still takes it 2-12 s to answer: those are given up on soon, and asked for again later.)
import { enc, idb, type SearchRow } from '../../lib/core';
import { askPublicNode, lightMode, nodeText, searchRows } from '../../lib/deepIndex';
import type { CreditEntry, TitleRef } from '../../lib/subscreen';
import { SUBSCREEN_CREDITS_BASE } from '../../lib/subscreen/constants/qdn';
import { CREDIT_ROLES, type CreditRemoval, type CreditRole, type PersonRef } from '../../lib/subscreen/types/title';
import { creditsIdentifier, parseCreditsDocument, type CreditRecord } from '../../lib/subscreen/utils/credits';
import { personNameKey } from '../../lib/subscreen/utils/personName';

const KEY = 'people';
const VERSION = 1;
const DOCS_MAX = 4000;
const TITLES_MAX = 2500;
const PROFILES_MAX = 600;
/** The search rows of all credits documents are asked for again after this long (desktop). */
const LISTING_FRESH = 10 * 60_000;
/** The whole index is brought up to date in the background when it is older than this (desktop). */
const WARM_EVERY = 6 * 3600_000;
/** A document the node did not have is asked for again in the background after this long. */
const AWAY_FOR = 3600_000;
const TIMEOUT = 20_000;
/** A deleted document is replaced by one of a few bytes. */
const TOMBSTONE_MAX = 32;

// ---------------------------------------------------------------- what is kept

/** role (its place in CREDIT_ROLES), name, character, added at, the person document's name and id */
type PackedEntry = [number, string, string, number, string, string];

interface PackedDoc {
  /** Who published it. */
  p: string;
  /** The search row's `updated` (or `created`). */
  u: number;
  /** The title: service, name, identifier. None: a document with nothing to read in it. */
  t?: [string, string, string];
  /** 1 = the format that stamps every entry. */
  v?: 1;
  e: PackedEntry[];
  r?: PackedEntry[];
}

/** What a person's page shows of a title (its poster stays with the listing, lib/service.ts). */
export interface TitleFacts {
  /** row = only its search row so far; read = its listing was read; gone = deleted or not a title. */
  s: 'row' | 'read' | 'gone';
  title: string;
  /** The start of its description. */
  about?: string;
  category?: number;
  year?: number;
  duration?: number;
  quality?: number;
  episodes?: number;
  seasons?: number;
  /** The listing names no video: nothing to play. */
  empty?: boolean;
  /** The version read (the row's `updated`), 0 when unknown. */
  u: number;
  /** When the node was last asked about it. */
  at: number;
  /** Its score: average and votes. */
  score?: [number, number];
}

/** A person's own profile; without `bio` and `by`: there was none. */
export interface ProfileFacts {
  bio?: string;
  by?: string;
  u?: number;
  at: number;
}

interface Disk {
  v: number;
  docs: Record<string, PackedDoc>;
  titles: Record<string, TitleFacts>;
  profiles: Record<string, ProfileFacts>;
  /** When every credits document was last read (0: never). */
  full: number;
  /** Documents the node did not have at hand in the background, and when. */
  away?: Record<string, number>;
}

const docKey = (row: { name: string; identifier: string }) => `${row.identifier}|${row.name.toLowerCase()}`;
const refIdKey = (ref: { name: string; identifier: string }) => `${ref.name.toLowerCase()}/${ref.identifier}`;
const stampOf = (row: SearchRow) => row.updated ?? row.created ?? 0;

function pack(list: Array<CreditEntry | CreditRemoval>): PackedEntry[] {
  return list.map((e) => [CREDIT_ROLES.indexOf(e.role), e.displayName ?? '', e.character ?? '', e.at ?? 0, e.personRef.name, e.personRef.identifier]);
}

const person = (e: PackedEntry): PersonRef => ({ service: 'DOCUMENT', name: e[4], identifier: e[5] });

function unpack(doc: PackedDoc, t: [string, string, string]): CreditRecord {
  return {
    publisher: doc.p,
    updated: doc.u,
    document: {
      titleRef: { service: t[0], name: t[1], identifier: t[2] } as TitleRef,
      people: doc.e.map((e) => ({ personRef: person(e), role: CREDIT_ROLES[e[0]] as CreditRole, displayName: e[1], character: e[2] || undefined, at: e[3] || undefined, addedBy: doc.v ? doc.p : undefined })),
      removed: doc.r?.map((e) => ({ personRef: person(e), role: CREDIT_ROLES[e[0]] as CreditRole, displayName: e[1] || undefined, character: e[2] || undefined, at: e[3], by: doc.p })),
      version: doc.v ? 2 : undefined,
    },
  };
}

class PeopleIndex {
  private docs = new Map<string, PackedDoc>();
  /** Documents that are not published any more: an older copy of the index must not bring them back. */
  private dropped = new Set<string>();
  /** Documents by the people in them, as `n:<name key>` and `i:<person document>`. */
  private byPerson = new Map<string, Set<string>>();
  /** Documents by title (several people can publish credits for one). */
  private byTitle = new Map<string, Set<string>>();
  private refNames = new Map<string, string>();
  private titles = new Map<string, TitleFacts>();
  private profiles = new Map<string, ProfileFacts>();
  private away = new Map<string, number>();
  private timer = 0;
  full = 0;

  constructor(disk: Disk | undefined) {
    if (disk?.v !== VERSION) return;
    for (const [k, d] of Object.entries(disk.docs)) this.link(k, d);
    this.titles = new Map(Object.entries(disk.titles));
    this.profiles = new Map(Object.entries(disk.profiles));
    this.full = disk.full;
    this.away = new Map(Object.entries(disk.away ?? {}).filter(([, at]) => Date.now() - at < AWAY_FOR));
  }

  private keysOf(d: PackedDoc): string[] {
    return d.e.flatMap((e) => [`n:${personNameKey(e[1])}`, `i:${refIdKey({ name: e[4], identifier: e[5] })}`]);
  }

  private link(k: string, d: PackedDoc): void {
    this.docs.set(k, d);
    const add = (map: Map<string, Set<string>>, at: string) => {
      const set = map.get(at);
      if (set) set.add(k);
      else map.set(at, new Set([k]));
    };
    for (const key of this.keysOf(d)) add(this.byPerson, key);
    add(this.byTitle, k.slice(0, k.indexOf('|')));
    for (const e of d.e) this.refNames.set(refIdKey({ name: e[4], identifier: e[5] }), e[1]);
  }

  private unlink(k: string): void {
    const d = this.docs.get(k);
    if (!d) return;
    this.docs.delete(k);
    for (const key of this.keysOf(d)) this.byPerson.get(key)?.delete(k);
    this.byTitle.get(k.slice(0, k.indexOf('|')))?.delete(k);
  }

  /** Whether this version of the document still has to be read. */
  needs(row: SearchRow): boolean {
    const d = this.docs.get(docKey(row));
    return !d || d.u < stampOf(row);
  }

  /** Whether the node just said that it does not have this document (it is getting it meanwhile). */
  isAway = (row: SearchRow): boolean => Date.now() - (this.away.get(docKey(row)) ?? 0) < AWAY_FOR;
  setAway(row: SearchRow): void {
    this.away.set(docKey(row), Date.now());
    this.save();
  }

  put(row: SearchRow, doc: PackedDoc): void {
    const k = docKey(row);
    this.away.delete(k);
    this.unlink(k);
    this.dropped.delete(k);
    this.link(k, doc);
    this.save();
  }

  /** `rows` are all credits documents there are: forget the others. */
  keepOnly(rows: SearchRow[]): void {
    const there = new Set(rows.map(docKey));
    for (const k of [...this.docs.keys()]) {
      if (there.has(k)) continue;
      this.unlink(k);
      this.dropped.add(k);
      this.save();
    }
  }

  /** The credits of every title that names this person, all publishers' documents per title. */
  creditsOf(nameKey: string, refIds: Iterable<string>): { ref: TitleRef; records: CreditRecord[] }[] {
    const ids = new Set<string>();
    const found = [this.byPerson.get(`n:${nameKey}`), ...[...refIds].map((id) => this.byPerson.get(`i:${id}`))];
    for (const set of found) for (const k of set ?? []) ids.add(k.slice(0, k.indexOf('|')));
    const out: { ref: TitleRef; records: CreditRecord[] }[] = [];
    for (const id of ids) {
      const records: CreditRecord[] = [];
      for (const k of this.byTitle.get(id) ?? []) {
        const d = this.docs.get(k)!;
        if (d.t) records.push(unpack(d, d.t));
      }
      if (records.length) out.push({ ref: records[0].document.titleRef, records });
    }
    return out;
  }

  /** The name under which a person document is credited. */
  nameOf(ref: { name: string; identifier: string }): string | undefined {
    return this.refNames.get(refIdKey(ref));
  }

  /** The people whose name has this in it, with their roles and how many titles credit them. */
  named(part: string): { displayName: string; ref: { name: string; identifier: string }; roles: CreditRole[]; titles: number }[] {
    const out: { displayName: string; ref: { name: string; identifier: string }; roles: CreditRole[]; titles: number }[] = [];
    for (const [at, docs] of this.byPerson) {
      if (!at.startsWith('n:') || !docs.size || !at.includes(part, 2)) continue;
      const name = at.slice(2);
      const count = new Map<number, number>();
      let one: PackedEntry | undefined;
      for (const k of docs)
        for (const e of this.docs.get(k)!.e) {
          if (personNameKey(e[1]) !== name) continue;
          one = e;
          count.set(e[0], (count.get(e[0]) ?? 0) + 1);
        }
      if (one) out.push({ displayName: one[1], ref: { name: one[4], identifier: one[5] }, roles: [...count].sort((a, b) => b[1] - a[1]).map(([r]) => CREDIT_ROLES[r]), titles: new Set([...docs].map((k) => k.slice(0, k.indexOf('|')))).size });
    }
    return out;
  }

  title = (key: string): TitleFacts | undefined => this.titles.get(key);
  setTitle(key: string, facts: TitleFacts): void {
    // Its score comes from elsewhere (the rating index) and stays.
    const score = facts.score ?? this.titles.get(key)?.score;
    this.titles.delete(key);
    this.titles.set(key, score ? { ...facts, score } : facts);
    this.save();
  }

  profile = (nameKey: string): ProfileFacts | undefined => this.profiles.get(nameKey);
  setProfile(nameKey: string, facts: ProfileFacts): void {
    this.profiles.delete(nameKey);
    this.profiles.set(nameKey, facts);
    this.save();
  }

  save(): void {
    if (!this.timer) this.timer = window.setTimeout(() => void this.write(), 1500);
  }

  private async write(): Promise<void> {
    // Q-Tube can be open in another tab too: keep what that one read meanwhile.
    const disk = await idb.get<Disk>(KEY);
    this.timer = 0;
    if (disk?.v === VERSION) {
      for (const [k, d] of Object.entries(disk.docs)) {
        const mine = this.docs.get(k);
        if (this.dropped.has(k) || (mine && mine.u >= d.u)) continue;
        this.unlink(k);
        this.link(k, d);
      }
      for (const [k, t] of Object.entries(disk.titles)) if ((this.titles.get(k)?.at ?? -1) < t.at) this.titles.set(k, t);
      for (const [k, p] of Object.entries(disk.profiles)) if ((this.profiles.get(k)?.at ?? -1) < p.at) this.profiles.set(k, p);
      this.full = Math.max(this.full, disk.full);
    }
    const newest = <T,>(map: Map<string, T>, max: number, age: (v: T) => number) => {
      const all = [...map];
      return Object.fromEntries(all.length > max ? all.sort((a, b) => age(b[1]) - age(a[1])).slice(0, max) : all);
    };
    const out: Disk = {
      v: VERSION,
      docs: newest(this.docs, DOCS_MAX, (d) => d.u),
      titles: newest(this.titles, TITLES_MAX, (t) => t.at),
      profiles: newest(this.profiles, PROFILES_MAX, (p) => p.at),
      full: this.full,
      away: Object.fromEntries(this.away),
    };
    await idb.set(KEY, out);
  }
}
export type { PeopleIndex };

let opened: Promise<PeopleIndex> | null = null;
/** The index as kept on this device (read once per visit). */
export function openIndex(): Promise<PeopleIndex> {
  return (opened ??= idb.get<Disk>(KEY).then((disk) => new PeopleIndex(disk)));
}

// ---------------------------------------------------------------- reading from the node

/** Runs at most `max()` tasks at once; the urgent ones (someone is looking) first, in order. */
export function lanes(max: () => number) {
  let active = 0;
  const urgent: (() => void)[] = [];
  const rest: (() => void)[] = [];
  const next = () => {
    while (active < max()) {
      const job = urgent.shift() ?? rest.shift();
      if (!job) return;
      active++;
      job();
    }
  };
  return <T,>(fn: () => Promise<T>, now = true): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      (now ? urgent : rest).push(() =>
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          }),
      );
      next();
    });
}

/** How long the first request for a document may take, and a later one. */
export const PATIENCE = { first: 4000, later: 15_000 };

/** Small documents: the browser has six connections to the node, and posters need some too. */
const reads = lanes(() => (lightMode() ? 3 : 4));

/** The body of a small document; null when the node does not have it at hand (or it does not exist). Throws when the node gave no answer. */
export function readDoc(ref: { service: string; name: string; identifier: string }, o: { urgent?: boolean; patience?: number } = {}): Promise<unknown> {
  return reads(async () => {
    const text = await nodeText(`/arbitrary/${ref.service}/${enc(ref.name)}/${enc(ref.identifier)}?async=true`, undefined, o.patience ?? PATIENCE.first);
    if (text == null) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return {};
    }
  }, o.urgent !== false);
}

const creditReads = new Map<string, Promise<boolean>>();
/** Reads one credits document into the index; false when the node does not have it at hand. */
export function readCredits(ix: PeopleIndex, row: SearchRow, urgent: boolean, patience?: number): Promise<boolean> {
  if (!ix.needs(row)) return Promise.resolve(true);
  const key = `${docKey(row)}|${urgent}`;
  let p = creditReads.get(key);
  if (!p) {
    p = (async () => {
      const nothing: PackedDoc = { p: row.name, u: stampOf(row), e: [] };
      if (row.size > 0 && row.size <= TOMBSTONE_MAX) {
        ix.put(row, nothing);
        return true;
      }
      const body = await readDoc({ service: 'DOCUMENT', name: row.name, identifier: row.identifier }, { urgent, patience });
      if (body == null) return false;
      const doc = parseCreditsDocument(body, { expectedIdentifier: row.identifier, publisher: row.name });
      ix.put(
        row,
        doc
          ? { p: row.name, u: stampOf(row), t: [doc.titleRef.service, doc.titleRef.name, doc.titleRef.identifier], v: doc.version ? 1 : undefined, e: pack(doc.people), r: doc.removed ? pack(doc.removed) : undefined }
          : nothing,
      );
      return true;
    })().finally(() => creditReads.delete(key));
    creditReads.set(key, p);
  }
  return p;
}

const credits = { service: 'DOCUMENT', identifier: SUBSCREEN_CREDITS_BASE, reverse: true };
const ours = (rows: SearchRow[]) => rows.filter((r) => r.identifier.startsWith(SUBSCREEN_CREDITS_BASE));

let listing: { at: number; p: Promise<SearchRow[]>; answered?: boolean } | null = null;
/** "Try again": a list that has not come yet is asked for anew instead of waited for. */
export function dropWaiting(): void {
  if (listing && !listing.answered) listing = null;
}
/**
 * The search rows of every credits document; their description names the people (the first 240
 * bytes of them). Not for GO or a public node.
 */
export function creditRows(ix: PeopleIndex): Promise<SearchRow[]> {
  if (listing && Date.now() - listing.at < LISTING_FRESH) return listing.p;
  const p = searchRows({ ...credits, prefix: true, includemetadata: true, limit: DOCS_MAX }, undefined, TIMEOUT).then((all) => {
    const rows = ours(all);
    // An empty answer is more likely a node that just started than an empty list.
    if (rows.length && rows.length < DOCS_MAX) ix.keepOnly(rows);
    return rows;
  });
  const mine: typeof listing = { at: Date.now(), p };
  listing = mine;
  p.then(
    () => (mine.answered = true),
    () => {
      if (listing === mine) listing = null;
    },
  );
  return p;
}

/** The credits documents whose description names this person (GO and public nodes); `described`: with those descriptions. */
export const creditRowsNaming = (nameKey: string, described = false): Promise<SearchRow[]> => searchRows({ ...credits, query: nameKey, includemetadata: described || undefined, limit: 80 }, undefined, TIMEOUT).then(ours);

/** Every publisher's credits document for one title. */
export const creditRowsOfTitle = (ref: TitleRef, signal?: AbortSignal): Promise<SearchRow[]> =>
  searchRows({ ...credits, identifier: creditsIdentifier(ref), limit: 20 }, signal, TIMEOUT).then((rows) => rows.filter((r) => r.identifier === creditsIdentifier(ref)));

const reading = new Map<boolean, Promise<void>>();
/** Brings the whole index up to date, a few small documents at a time (desktop only). `urgent`: someone waits for it. */
export function readAllCredits(ix: PeopleIndex, urgent = false): Promise<void> {
  const running = reading.get(true) ?? reading.get(urgent);
  if (running) return running;
  const p = creditRows(ix)
    .then(async (rows) => {
      // Answers in a row that did not come: the node is busy or away.
      let failed = 0;
      const todo = rows.filter((r) => ix.needs(r) && (urgent || !ix.isAway(r)));
      const worker = async () => {
        for (let row = todo.shift(); row; row = todo.shift()) {
          // The node does not answer: later is soon enough.
          if (failed > 8) return;
          const doc = row;
          await readCredits(ix, doc, urgent).then(
            (read) => {
              failed = 0;
              if (!read) ix.setAway(doc);
            },
            () => {
              failed++;
              ix.setAway(doc);
            },
          );
          if (!urgent) await new Promise((r) => setTimeout(r, document.hidden ? 1000 : 40));
        }
      };
      await Promise.all(Array.from({ length: urgent ? 4 : 2 }, worker));
      if (failed > 8) throw new Error('The node did not answer in time.');
      ix.full = Date.now();
      ix.save();
    })
    .finally(() => reading.delete(urgent));
  reading.set(urgent, p);
  return p;
}

/**
 * Called once a Movies, TV Series or title page has been open for a while: the next person's page
 * then has its titles at once. Nothing on GO or with a public node.
 */
export async function warmPeople(): Promise<void> {
  if (lightMode()) return;
  await askPublicNode();
  if (lightMode()) return;
  const ix = await openIndex();
  if (Date.now() - ix.full < WARM_EVERY) return;
  await readAllCredits(ix).catch(() => undefined);
}
