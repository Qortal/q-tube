// The title and description of listings that the node's own search does not have. A node set up from
// a ready-made database keeps the details it already has on disk, but never puts them back into its
// search. It gives them for one listing at a time, and every list made by category, genre, title or
// words goes without those videos, movies and episodes. On a computer with a node of its own this
// reads them in the background, keeps them on this device, and answers each search as a node that
// has them all would (searchMatch.ts). Phones and public nodes are asked for nothing more: it would
// take thousands of requests over the network, and public nodes hardly have the gap.
import { create } from 'zustand';
import { atMost, detailsOf, getJson, idb, isGo, query, setSearchAnswer, type AskRows, type Lane, type SearchRow } from './core';
import { isGone } from './gone';
import { goneKindOf, rowSaysGone, rowStamp } from './goneRules';
import { isLeftOut, listOf, pagedFrom, pageOf, wantedOf, type Wanted } from './searchMatch';
import { nameGroups } from './subsOrder';

/** A listing without title and description in the node's search, as that lists it; `metadata`: what it gave for it alone. */
interface Missing extends SearchRow {
  /** It had none, or gave no answer: not asked again before this time. */
  again?: number;
}

interface Kept {
  /** When it was kept (another tab can keep more). */
  at: number;
  rows: Missing[];
  /** By service: every listing created up to then was read. */
  upTo: Record<string, number>;
  /** When all of them were last read to the end; 0 until then. */
  whole: number;
}

const KEY = 'missing-details-v1';
const LISTS = [
  { service: 'PLAYLIST', identifier: 'qtube_playlist_' },
  { service: 'DOCUMENT', identifier: 'qtube_vid_' },
];
const PAGE = 2000;
/** Details asked for at the same time: one place of the background lane stays free for the others. */
const AT_ONCE = 3;
/** This many without an answer in a row: the node has other things to do. */
const GIVE_UP = 8;
const DAY = 24 * 3600_000;
/** Then every listing is read again: some were changed or deleted, or the node was set up again. */
const READ_AGAIN = 7 * DAY;
/** A listing published without any details is asked for again after this. */
const NONE_FOR = 30 * DAY;
/** After the first list shows; and when a reading did not get to its end. */
const START = 6000;
const TRY_AGAIN = 30 * 60_000;
const KEEP_EVERY = 10_000;
/** The longest the first lists wait for what is kept. */
const WAIT = 1500;
/** The names blocked on the node are asked for again after this, while lists are asked for. */
const CHECK_AGAIN = 5 * 60_000;
/** The node did not say which names it blocks: asked again after this, then after twice as long each time. */
const CHECK_RETRY = 5000;
/** Lists whose later pages can still be asked for. */
const BEGUN_MAX = 300;

/** The page comes from a node on this computer: Hub opens it at the address of its node. */
const ownNode = !isGo() && typeof location !== 'undefined' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);

let missing = new Map<string, Missing>();
let upTo: Kept['upTo'] = {};
let whole = 0;
let keptAt = 0;
/** Those whose details are known, newest first: what lists begin with. */
let known: Missing[] = [];
/** Names (lower case) blocked on this node: its searches leave them out, so these are left out too. */
let blocked = new Set<string>();
/** When the node was last asked for them; 0 until it answered. */
let checkedAt = 0;
let reading = false;
/** Details were read that `known` does not have yet. */
let changed = false;
/** A search was answered already. */
let answered = false;

/** A new number when more titles can be listed: the whole lists on screen are made again. */
export const useMissingDetails = create<{ v: number }>(() => ({ v: 0 }));

type Resource = Pick<SearchRow, 'service' | 'name' | 'identifier'>;
/** A video's file and its listing are two resources. */
const keyOf = (r: Resource) => `${r.service}/${r.name.toLowerCase()}/${r.identifier}`;
const versionOf = (r: SearchRow) => `${keyOf(r)}/${rowStamp(r)}`;
const isBare = (r: SearchRow) => !r.metadata?.title && !r.metadata?.description;
/** `span` has passed since then. A time still to come is of a clock that was ahead: that counts too. */
const passed = (since: number, span: number) => Math.abs(Date.now() - since) > span;
const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

// ---------------------------------------------------------------- let go

/** Let go in this visit, by the version that was: what another tab still has does not bring it back. */
const dropped = new Map<string, number>();
const letGo = (r: SearchRow) => rowStamp(r) <= (dropped.get(keyOf(r)) ?? -Infinity);
let forgetting = false;

/** The node's own row of it counts from now on, also at the next visit. */
function drop(had: Missing): void {
  dropped.set(keyOf(had), rowStamp(had));
  missing.delete(keyOf(had));
  if (forgetting) return;
  forgetting = true;
  // Often several at once.
  window.setTimeout(async () => {
    forgetting = false;
    const kept = reading ? undefined : await idb.get<Kept>(KEY);
    // A reading keeps everything at its end.
    if (!kept || !Array.isArray(kept.rows) || reading) return;
    const rows = kept.rows.filter((r) => !letGo(r));
    if (rows.length < kept.rows.length) await idb.set(KEY, { ...kept, rows } satisfies Kept);
  }, 2000);
}

/** Published again from this device: its old title and genres no longer count. */
export function forgetMissing(r: Resource): void {
  const had = missing.get(keyOf(r));
  if (had) drop(had);
}

// ---------------------------------------------------------------- kept on this device

/** What an earlier visit or another tab kept, unless this tab has it. */
async function keptElsewhere(): Promise<Kept | undefined> {
  const kept = await idb.get<Kept>(KEY);
  return kept && Array.isArray(kept.rows) && kept.at !== keptAt ? kept : undefined;
}

const keep = () => {
  keptAt = Date.now();
  return idb.set(KEY, { at: keptAt, rows: [...missing.values()], upTo, whole } satisfies Kept);
};

const askNode = (params: Parameters<typeof query>[0], lane?: Lane) => getJson<SearchRow[]>('/arbitrary/resources/search' + query({ excludeblocked: true, ...params }), 60_000, lane);

/** Those of their names (lower case) that the node's searches leave out. */
async function blockedOf(rows: readonly Missing[]): Promise<Set<string>> {
  const listed = new Set<string>();
  const asked = new Set<string>();
  for (const { service } of LISTS) {
    const names = new Set(rows.flatMap((r) => (r.service === service && r.metadata ? r.name : [])));
    for (const group of nameGroups([...names])) {
      // One row for each name; none of a blocked one.
      for (const r of await askNode({ mode: 'LATEST', service, name: group, exactmatchnames: true })) listed.add(`${service}/${r.name.toLowerCase()}`);
      for (const name of group) asked.add(`${service}/${name.toLowerCase()}`);
    }
  }
  // None of many: the node has just started and does not list anything yet.
  if (asked.size > 1 && !listed.size) throw new Error('The node is not ready.');
  return new Set([...asked].filter((x) => !listed.has(x)).map((x) => x.slice(x.indexOf('/') + 1)));
}

/** Lists begin with all that is known now. */
function apply(): void {
  const was = new Set(known.map(versionOf));
  known = [...missing.values()].filter((r) => r.metadata && !blocked.has(r.name.toLowerCase())).sort((a, b) => b.created - a.created);
  changed = false;
  if (answered && known.some((r) => !was.has(versionOf(r)))) useMissingDetails.setState((s) => ({ v: s.v + 1 }));
}

let turn: Promise<void> = Promise.resolve();
/**
 * Puts `kept`, or what this tab has, into use. The node says first which names are blocked: until
 * it has, all stays as it was. One after the other.
 */
function bringIn(kept?: Kept): Promise<void> {
  const done = turn.then(async () => {
    const names = await blockedOf(kept ? kept.rows : [...missing.values()]);
    if (kept) {
      missing = new Map(kept.rows.filter((r) => !letGo(r)).map((r) => [keyOf(r), r]));
      ({ at: keptAt, upTo, whole } = kept);
    }
    blocked = names;
    checkedAt = Date.now();
    apply();
  });
  turn = done.catch(() => undefined);
  return done;
}

/** What an earlier visit kept. A node that is still busy or starting is asked again later. */
async function open(): Promise<void> {
  for (let wait = CHECK_RETRY; ; wait = Math.min(wait * 2, TRY_AGAIN)) {
    try {
      return await bringIn(await keptElsewhere());
    } catch {
      await pause(wait);
    }
  }
}
const ready = ownNode ? open() : Promise.resolve();
const first = ownNode ? atMost(WAIT, ready) : ready;

/** A name can be blocked, or no longer be, while Q-Tube is open. */
function checkAgain(): void {
  if (reading || !checkedAt || !missing.size || !passed(checkedAt, CHECK_AGAIN)) return;
  checkedAt = Date.now();
  void bringIn().catch(() => undefined);
}

// ---------------------------------------------------------------- the answer to a search

/** The node's rows also teach: a listing changed, deleted, or found by its details after all is let go. */
function learn(w: Wanted, rows: readonly SearchRow[]): void {
  if (!missing.size) return;
  for (const r of rows) {
    const had = missing.get(keyOf(r));
    if (had && (rowStamp(r) > rowStamp(had) || rowSaysGone(r) || !isBare(r) || isLeftOut(w, had))) drop(had);
  }
}

/** Nothing else is known of it by now, and its name is not blocked. */
function counts(r: SearchRow): boolean {
  const now = missing.get(keyOf(r));
  return now?.metadata !== undefined && rowStamp(now) === rowStamp(r) && !blocked.has(r.name.toLowerCase()) && !isGone(r.name, r.identifier);
}

/**
 * The ones each list began with, by its address. Its later pages go by the same ones: they fit
 * together also when more are found or some let go in between, and nothing of the node's is lost.
 */
const begun = new Map<string, Missing[]>();

function leftOut(w: Wanted, url: string): Missing[] {
  const list = listOf(url);
  const had = w.offset ? begun.get(list) : undefined;
  if (had) return had;
  const rows = known.filter((r) => isLeftOut(w, r) && counts(r));
  if (!w.newestFirst) rows.reverse();
  // Without a limit there are no later pages.
  if (!w.limit) return rows;
  begun.delete(list);
  begun.set(list, rows);
  if (begun.size > BEGUN_MAX) begun.delete(begun.keys().next().value as string);
  return rows;
}

function filled(r: SearchRow): SearchRow {
  const had = isBare(r) ? missing.get(keyOf(r)) : undefined;
  return had?.metadata && rowStamp(had) === rowStamp(r) ? { ...r, metadata: had.metadata } : r;
}

async function answer(url: string, ask: AskRows): Promise<SearchRow[]> {
  const w = wantedOf(url);
  if (!w) return ask(url);
  // A first page asks the node the same whatever is kept: it does not wait.
  const asked = w.offset ? undefined : ask(url);
  asked?.catch(() => undefined);
  await first;
  answered = true;
  checkAgain();
  const added = leftOut(w, url);
  // Each one added moves the node's rows one place on: a later page starts that much earlier.
  const back = Math.min(w.offset, added.length);
  const from = w.offset - back;
  const rows = await (asked ?? ask(back ? pagedFrom(url, from, w.limit && w.limit + back) : url));
  learn(w, rows);
  const own = w.details ? rows.map(filled) : rows;
  if (!added.length) return own;
  const page = pageOf(w, own, added, from, counts);
  return w.details ? page : page.map((r) => (r.metadata ? { ...r, metadata: undefined } : r));
}
if (ownNode) setSearchAnswer(answer);

// ---------------------------------------------------------------- reading them

let silent = 0;

async function readDetails(r: SearchRow): Promise<void> {
  const row: Missing = { name: r.name, service: r.service, identifier: r.identifier, size: r.size, created: r.created };
  if (r.updated) row.updated = r.updated;
  try {
    const found = await detailsOf(r, 'background');
    silent = 0;
    if (found?.title || found?.description) row.metadata = found;
    else row.again = Date.now() + NONE_FOR;
  } catch {
    silent++;
    row.again = Date.now() + DAY;
  }
  if (row.metadata) changed = true;
  dropped.delete(keyOf(r));
  missing.set(keyOf(r), row);
}

async function readAll(rows: readonly SearchRow[], on: () => boolean): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < rows.length && on() && silent < GIVE_UP) {
        await readDetails(rows[next++]);
        // Q-Tube can be closed at any moment.
        if (passed(keptAt, KEEP_EVERY)) await keep();
      }
    }),
  );
  if (!on() || silent >= GIVE_UP) throw new Error('Read on later.');
}

/** Reads the next listings of a kind, oldest first, and the details they lack; false after the last ones. */
async function readPage({ service, identifier }: (typeof LISTS)[number], on: () => boolean): Promise<boolean> {
  const from = upTo[service] ?? 0;
  const rows = await askNode({ mode: 'ALL', service, identifier, prefix: true, includemetadata: true, after: from, limit: PAGE }, 'background');
  const more = rows.length >= PAGE;
  const last = rows.length ? rows[rows.length - 1].created : from;
  // A page can end between two listings of one moment: the next page starts with that moment.
  const to = !more ? Infinity : last - 1 > from ? last - 1 : last;
  const bare = rows.filter((r) => r.created <= to && isBare(r) && !rowSaysGone(r) && goneKindOf(r));
  const still = new Set(bare.map(keyOf));
  const names = new Set(rows.map((r) => r.name.toLowerCase()));
  // Listed with its details after all, as deleted, or no longer. Of a blocked name nothing is
  // listed, and that says nothing: it stays for when the name is not blocked any more.
  for (const had of missing.values())
    if (had.service === service && had.created > from && had.created <= to && !still.has(keyOf(had)) && names.has(had.name.toLowerCase())) drop(had);
  await readAll(
    bare.filter((r) => {
      const had = missing.get(keyOf(r));
      return !had || rowStamp(had) !== rowStamp(r);
    }),
    on,
  );
  upTo = { ...upTo, [service]: more ? to : last };
  if (passed(keptAt, KEEP_EVERY)) await keep();
  return more;
}

async function read(on: () => boolean): Promise<void> {
  const kept = await keptElsewhere();
  if (kept) await bringIn(kept);
  if (!keptAt) {
    await keep();
    // Nothing can be kept here: every visit would ask for all of them again.
    if (!(await idb.get(KEY))) {
      keptAt = 0;
      return;
    }
  }
  reading = true;
  silent = 0;
  try {
    if (whole && passed(whole, READ_AGAIN)) {
      upTo = {};
      whole = 0;
    }
    for (const list of LISTS) while (await readPage(list, on));
    if (!LISTS.some(({ service }) => upTo[service])) throw new Error('The node does not list anything yet.');
    whole ||= Date.now();
    // Those that had none or gave no answer, some time ago.
    await readAll(
      [...missing.values()].filter((r) => r.again && (r.again < Date.now() || passed(r.again, NONE_FOR))),
      on,
    );
  } finally {
    reading = false;
    await keep();
    if (changed) apply();
  }
}

/** One tab at a time. */
const alone = async (run: () => Promise<void>): Promise<void> => {
  if (!navigator.locks) return run();
  await navigator.locks.request(KEY, { ifAvailable: true }, (lock) => (lock ? run() : undefined));
};

/** Reads what is missing in the background, a moment after the first list shows. Returns its stop. */
export function startMissingDetails(): () => void {
  if (!ownNode) return () => undefined;
  let on = true;
  let timer = 0;
  const run = async () => {
    const done = await ready
      .then(() => (on ? alone(() => read(() => on)) : undefined))
      .then(
        () => true,
        () => false,
      );
    if (on && !(done && whole)) timer = window.setTimeout(run, TRY_AGAIN);
  };
  timer = window.setTimeout(run, START);
  return () => {
    on = false;
    window.clearTimeout(timer);
  };
}
