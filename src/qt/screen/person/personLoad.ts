// What a person's page shows, put together piece by piece: first what this device knows
// (peopleIndex.ts), then what the node answers, each part as it comes. Nothing here waits for
// everything, and every wait ends: `late` says that the node has not answered for a while.
//
// Which titles count is Subscreen's rule (loadFilmography in the port): the person is in the
// title's merged credits, by name or by person document; deleted and short listings, listings
// without a video and those outside Movies and TV Series are left out.
import { dataUrlToObjectUrl, enc, idb, isGo, type SearchRow } from '../../lib/core';
import { askPublicNode, lightMode, searchRows, type SearchParams } from '../../lib/deepIndex';
import { nodeFetch } from '../../lib/nodeFetch.ts';
import { loadMeta, playlistSummary, poster } from '../../lib/service';
import { CATEGORY_MOVIES, CATEGORY_SERIES, loadTitle, peekGroupedSeries, titleKey, type CatalogItem, type CreditEntry, type CreditRole, type RatingSummary, type TitleRef } from '../../lib/subscreen';
import { SUBSCREEN_PERSON_BASE, SUBSCREEN_PERSON_PROFILE_BASE, SUBSCREEN_SERIES_BASE } from '../../lib/subscreen/constants/qdn';
import { CREDIT_ROLES } from '../../lib/subscreen/types/title';
import { creditsIdentifier, mergeCredits } from '../../lib/subscreen/utils/credits';
import { isShortVideo, listingQuality, resolveCatalogQuality } from '../../lib/subscreen/utils/media';
import { combineMovieCopies, isSameMovie } from '../../lib/subscreen/utils/movieCopies';
import { personNameKey, personProfileIdentifier } from '../../lib/subscreen/utils/personName';
import { parsePersonDocument, parseVideoDocument } from '../../lib/subscreen/utils/qdnParse';
import { titleYear } from '../../lib/subscreen/utils/releaseYear';
import { countSeriesSeasons, findGroupedSeries } from '../../lib/subscreen/utils/seriesGroup';
import { ratingFor } from '../shared/cards';
import { creditRows, creditRowsNaming, creditRowsOfTitle, dropWaiting, lanes, openIndex, PATIENCE, readAllCredits, readCredits, readDoc, type PeopleIndex, type TitleFacts } from './peopleIndex';

/** Titles read per step: on GO and public nodes a few (each listing is 100-200 kB), then "More". */
const STEP = () => (lightMode() ? 12 : 60);
/** A page opened again within this time does not ask the node again. */
const FRESH = 5 * 60_000;
/** A title this device has read is looked up again after this long (its listing can be edited or deleted). */
const CHECK_EVERY = () => (lightMode() ? 24 : 6) * 3600_000;
const GONE_FOR = 3 * 24 * 3600_000;
/** With no answer for this long the page says so (and goes on waiting). */
const LATE = 10_000;
const SEARCH_TIMEOUT = 25_000;
/** How long the choice of the best known titles waits for the scores. */
const CHOOSE_AFTER = 1200;
/** When to ask again for documents the node did not have at hand (it fetches them meanwhile). */
const AGAIN = [700, 1500, 2500, 4000, 7000, 12_000, 20_000, 30_000, 60_000, 60_000];
const COWORKERS = 8;
/** "Known for" is shown from this many titles on, and shows as many. */
export const KNOWN = 6;

export interface PersonRoute {
  name?: string;
  identifier?: string;
  displayName?: string;
}

export interface Film {
  key: string;
  ref: TitleRef;
  /** wait = not known yet; row = its name, from the search; read = all of it. */
  state: 'wait' | TitleFacts['s'];
  title: string;
  about?: string;
  category?: number;
  year?: number;
  duration?: number;
  quality?: number;
  episodes?: number;
  seasons?: number;
  score?: [number, number];
  roles: CreditRole[];
  character?: string;
  /** Their place in the cast list (0 = first). */
  billing: number;
  /** Other publishers' copies of the same movie, shown as this one. */
  copies?: string[];
}

export interface Coworker {
  displayName: string;
  ref: { name: string; identifier: string };
  titles: number;
  roles: CreditRole[];
}

export interface PersonView {
  /** null: not known yet. */
  name: string | null;
  aka: string[];
  /** unknown = the node says nobody has this name; failed = it gave no answer. */
  state: 'looking' | 'found' | 'unknown' | 'failed';
  /** The titles have not come for a while. */
  late: boolean;
  roles: CreditRole[];
  bio: string | null;
  bioBy: string | null;
  /** The profile is still being looked for. */
  bioWait: boolean;
  films: Film[];
  /** Which titles there are is known, as far as the node knows; each can still be on its way (`state`). */
  listed: boolean;
  /** Credits that name them, not yet at hand: so many more titles may come. */
  coming: number;
  /** The node was asked for those often enough: it cannot get them now. */
  outOfReach: boolean;
  /** Titles credited beyond the ones read so far ("More"). */
  hidden: number;
  /** Every title shown was asked for once. */
  settled: boolean;
  coworkers: Coworker[];
  /** What they are best known for (film keys), best first; empty until it can be said, and for few titles. Once chosen it stays. */
  known: string[];
  /** There will be a "Known for": enough titles, not chosen yet. */
  knownWait: boolean;
  /** The title whose poster stands for them. */
  best: string | null;
}

const EMPTY: PersonView = { name: null, aka: [], state: 'looking', late: false, roles: [], bio: null, bioBy: null, bioWait: true, films: [], listed: false, coming: 0, outOfReach: false, hidden: 0, settled: false, coworkers: [], known: [], knownWait: false, best: null };

/** Asking whether a listing is at hand can take seconds (the node has a part of it): not on all of the browser's six connections. */
const probes = lanes(() => (lightMode() ? 3 : 4));
/** Titles being read at once, with what comes after their listing arrived. */
const AT_ONCE = () => (lightMode() ? 5 : 8);
const searches = lanes(() => 3);
/** "Try again" stops the searches that still wait, so they do not hold up the new ones. */
let waiting = new AbortController();
const search = (params: SearchParams, urgent = true): Promise<SearchRow[]> => searches(() => searchRows(params, waiting.signal, SEARCH_TIMEOUT), urgent);

/** A Q-Tube video stands for its listing. */
function listingOf(ref: TitleRef): TitleRef {
  return ref.service === 'VIDEO' && /^qtube_vid_/.test(ref.identifier) && !/_metadata$/.test(ref.identifier) ? { ...ref, service: 'DOCUMENT', identifier: `${ref.identifier}_metadata` } : ref;
}
const isGrouped = (ref: TitleRef) => ref.identifier.startsWith(SUBSCREEN_SERIES_BASE);

/** `p`, or a rejection after `ms`. */
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('The node did not answer in time.')), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

async function titleRow(ref: TitleRef, urgent = true): Promise<SearchRow | null> {
  const rows = await search({ service: ref.service, identifier: ref.identifier, name: ref.name, exactmatchnames: true, includemetadata: true, limit: 5 }, urgent);
  return rows.find((r) => r.identifier === ref.identifier && r.name.toLowerCase() === ref.name.toLowerCase()) ?? null;
}

/** A title from its id, for one the node says nothing else about: "qtube_vid_die-hard-2_M6ZWWC_metadata" is "Die hard 2". */
function guessTitle(ref: TitleRef): string {
  const words = ref.identifier
    .replace(/^(qtube_vid_|qtube_playlist_|subscreen_series_)(list_)?/, '')
    .replace(/_metadata$/, '')
    .replace(/_[A-Za-z0-9]{5,8}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Untitled';
}

/** The start of a description, cut at a word. */
function brief(text: string | undefined): string | undefined {
  const t = (text ?? '').replace(/^\*\*[^*]*\*\*/, '').replace(/\s+/g, ' ').trim();
  return (t.length > 320 ? `${t.slice(0, 320).replace(/\s\S*$/, '')}…` : t) || undefined;
}

const GONE: Omit<TitleFacts, 'at'> = { s: 'gone', title: '', u: 0 };

function rowFacts(row: SearchRow): Omit<TitleFacts, 'at'> {
  if (row.size > 0 && row.size <= 32) return GONE;
  const category = /category:(\d+)/.exec(row.metadata?.description ?? '');
  return { s: 'row', title: row.metadata?.title?.trim() || '', category: category ? Number(category[1]) : undefined, u: row.updated ?? 0 };
}

/** Reads a title's listing; null when the node does not have it at hand. `row` when it was looked up just now. */
async function readTitle(ref: TitleRef, o: { fresh?: boolean; row?: SearchRow; patience?: number } = {}): Promise<Omit<TitleFacts, 'at'> | null> {
  const { service, name, identifier } = ref;
  if (service === 'PLAYLIST') {
    const row = o.row ?? (await titleRow(ref));
    const facts = row ? rowFacts(row) : GONE;
    if (!row || facts.s === 'gone') return GONE;
    const stamp = row.updated ?? row.created ?? 0;
    const kept = await idb.get<{ stamp: number }>(`pl:${name}/${identifier}`);
    if (kept?.stamp !== stamp && !(await atHand(ref, o.patience))) return { ...facts, u: stamp };
    const pl = await within(15_000, playlistSummary(name, identifier, stamp));
    if (pl.removed) return GONE;
    return { s: 'read', title: pl.title || facts.title, about: brief(pl.description), category: facts.category, year: pl.year ?? undefined, episodes: pl.count, seasons: pl.seasons, empty: pl.count < 1 || undefined, u: stamp };
  }
  const key = `m:${name}/${identifier}`;
  const kept = o.fresh ? undefined : await idb.get<unknown>(key);
  // Is it there? Only then read it: lib/service.ts waits a minute for one that is not, and it
  // keeps the poster and the preview frames for the cards.
  if (!kept && !(await atHand(ref, o.patience))) return null;
  const meta = await within(15_000, loadMeta(name, identifier, { fresh: o.fresh }));
  if (!meta) return null;
  const doc = parseVideoDocument({ ...meta.raw, title: meta.title });
  const item = {
    ref,
    title: meta.title,
    year: doc?.year,
    duration: meta.duration ?? undefined,
    listedQuality: doc ? listingQuality(doc) : undefined,
    videoCodec: doc?.videoCodec,
    filename: doc?.filename,
    fileSize: meta.fileSize ?? undefined,
    videoReference: doc?.videoReference,
  };
  return {
    s: 'read',
    title: meta.title,
    about: brief(meta.description),
    category: meta.category ?? undefined,
    year: titleYear(item),
    duration: item.duration,
    quality: resolveCatalogQuality(item),
    empty: !doc?.videoReference || undefined,
    // Read from the node just now: today's version, whichever that is.
    u: o.row?.updated ?? (kept ? Number((meta.raw as { __updated?: unknown }).__updated) || 0 : Date.now()),
  };
}

/** Asks for a listing and stops at the first bytes: whether the node has it at hand. */
const atHand = (ref: TitleRef, patience: number = PATIENCE.first): Promise<boolean> => probes(() => probe(ref, patience));
async function probe(ref: TitleRef, patience: number): Promise<boolean> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), patience);
  try {
    const res = await nodeFetch(`/arbitrary/${ref.service}/${enc(ref.name)}/${enc(ref.identifier)}?async=true`, { signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
    ctrl.abort();
  }
}

function itemFacts(item: CatalogItem): Omit<TitleFacts, 'at'> {
  return {
    s: 'read',
    title: item.title,
    about: brief(item.description),
    category: item.category || undefined,
    year: titleYear(item),
    duration: item.duration,
    quality: item.quality ?? resolveCatalogQuality(item),
    episodes: item.episodes?.length,
    seasons: countSeriesSeasons(item.episodes),
    u: 0,
  };
}

/** The address of a film's poster (null: it has none). Asked for only once its listing was read. */
export async function filmPoster(film: Pick<Film, 'ref' | 'key'>): Promise<string | null> {
  const ref = listingOf(film.ref);
  if (isGrouped(ref)) {
    const item = await loadTitle(ref);
    return dataUrlToObjectUrl(item?.poster) ?? item?.poster ?? null;
  }
  if (ref.service !== 'PLAYLIST') return poster(ref.name, ref.identifier);
  const facts = (await openIndex()).title(film.key);
  return facts ? (await playlistSummary(ref.name, ref.identifier, facts.u)).image : null;
}

/** Names known from a link's text, so its page starts with them. */
const named = new Map<string, string>();
const refId = (r: { name?: string; identifier?: string }) => `${(r.name ?? '').toLowerCase()}/${r.identifier ?? ''}`;

export class PersonLoad {
  private view: PersonView = EMPTY;
  private subs = new Set<() => void>();
  private ix: PeopleIndex | null = null;
  private name: string | null = null;
  /** Person documents that stand for this person: credits can name one of them instead of the name. */
  private ids = new Set<string>();
  private limit = 0;
  private state: PersonView['state'] = 'looking';
  /** The first seconds are over: from now on what is missing is named instead of shown as loading. */
  private tired = false;
  private listed = false;
  /** The last attempt did not get the list of credits. */
  private missed = false;
  /** Credits documents being read for the first time. */
  private reading = 0;
  private bioDone = false;
  private askedAt = 0;
  private running: Promise<void> | null = null;
  /** Counts the attempts: what an earlier one still brings must not undo a later one. */
  private turn = 0;
  /** Titles being read now. */
  private busy = 0;
  /** Titles asked for in this visit (answered or not). */
  private asked = new Map<string, 'busy' | 'done'>();
  /** Documents the node did not have at hand: asked for again while the page is open. */
  private awayCredits = new Map<string, SearchRow>();
  private awayTitles = new Map<string, TitleRef>();
  private awayProfile: (() => Promise<boolean>) | null = null;
  private again = 0;
  private againTimer = 0;
  private commitTimer = 0;
  private lastCommit = 0;
  private lateTimer = 0;
  private chooseTimer = 0;

  constructor(private route: PersonRoute) {
    this.name = route.displayName?.trim() || (route.identifier ? (named.get(refId(route)) ?? null) : null);
    if (route.identifier) this.ids.add(refId(route));
    if (this.name) this.view = { ...EMPTY, name: this.name };
  }

  get = (): PersonView => this.view;
  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    this.again = 0;
    void this.start();
    this.planAgain();
    return () => {
      this.subs.delete(cb);
      if (!this.subs.size) clearTimeout(this.againTimer);
    };
  };

  /** Shows what is known, then asks the node (unless it was asked a moment ago). `depth`: 'credits' stops before the listings (a link that was only pressed, on a phone). */
  start(o: { force?: boolean; depth?: 'credits' } = {}): Promise<void> {
    if (this.running && !o.force) return this.running;
    if (!o.force && this.askedAt && Date.now() - this.askedAt < FRESH && this.state === 'found' && this.listed) {
      if (o.depth !== 'credits') this.readTitles();
      return Promise.resolve();
    }
    const p = this.run(o.depth).finally(() => {
      if (this.running === p) this.running = null;
      // Someone opened the page while only its credits were being read.
      if (o.depth && this.subs.size) this.readTitles();
    });
    this.running = p;
    return p;
  }

  retry = (): void => {
    this.state = this.view.films.length ? 'found' : 'looking';
    this.listed = false;
    this.again = 0;
    this.asked.clear();
    waiting.abort();
    waiting = new AbortController();
    dropWaiting();
    this.commit();
    void this.start({ force: true });
  };

  /** Pulled down: the node is asked again while everything known stays. Rejects when it did not bring the credits. */
  refresh = async (): Promise<void> => {
    this.again = 0;
    for (const [key, state] of this.asked) if (state === 'done') this.asked.delete(key);
    await this.start({ force: true });
    if (this.missed) throw new Error('Your node did not answer in time.');
  };

  more = (): void => {
    this.limit += STEP();
    this.readTitles();
    this.commit();
  };

  /** The community scores (null: they did not come), kept with the titles so the next visit can order by them at once. */
  setRatings(ratings: Map<string, RatingSummary> | null): void {
    const ix = this.ix;
    let changed = !this.rated;
    this.rated = true;
    this.ratings = ratings ?? undefined;
    if (!ratings || !ix) {
      if (changed) this.commit();
      return;
    }
    for (const f of this.view.films) {
      const facts = ix.title(f.key);
      const r = ratingFor(ratings, f.ref);
      if (!facts || !r?.count || (facts.score?.[0] === r.average && facts.score[1] === r.count)) continue;
      ix.setTitle(f.key, { ...facts, score: [r.average, r.count] });
      changed = true;
    }
    if (changed) this.commit();
  }

  // -------------------------------------------------------------- the node

  private async run(depth?: 'credits'): Promise<void> {
    const turn = ++this.turn;
    clearTimeout(this.lateTimer);
    this.tired = false;
    this.lateTimer = window.setTimeout(() => {
      this.tired = true;
      this.commit();
    }, LATE);
    const ix = (this.ix ??= await openIndex());
    this.limit ||= STEP();
    if (!this.name) this.name = (this.route.identifier && ix.nameOf({ name: this.route.name!, identifier: this.route.identifier })) || null;
    if (this.name) this.commit();
    // Asked once per page load; a public node gets GO's small steps.
    if (!isGo()) void askPublicNode();
    if (!this.name) {
      const r = await this.findName();
      if (turn !== this.turn) return;
      if (r === 'failed' || r === 'nobody') {
        this.state = r === 'failed' ? 'failed' : 'unknown';
        this.commit();
        return;
      }
      this.name = r.name;
      this.commit();
    }
    // Found as soon as one of them knows the person; unknown only when all said no.
    const asks = [this.findCredits(ix, turn), this.findProfile(ix), this.findNames()].map((ask) =>
      ask.then(
        (yes) => {
          if (yes) this.state = 'found';
          this.commit();
          return yes;
        },
        () => 'failed' as const,
      ),
    );
    const known = await Promise.all(asks);
    if (turn !== this.turn) return;
    this.askedAt = Date.now();
    if (this.has() || known.includes(true)) this.state = 'found';
    else if (known.includes('failed')) this.state = 'failed';
    else {
      this.state = 'unknown';
      // The rows name only the first people of a long cast: look in the documents themselves too.
      if (!lightMode()) void readAllCredits(ix, true).then(() => this.recheck(), () => undefined);
    }
    this.missed = known[0] === 'failed';
    if (this.missed) this.tired = true;
    this.commit();
    this.planAgain();
    if (depth !== 'credits') this.readTitles();
    if (!lightMode() && this.state === 'found') this.readRest(ix);
  }

  /** The other credits documents too, once this page is there: a row names only the first people of a long cast. */
  private readRest(ix: PeopleIndex, tries = 5): void {
    window.setTimeout(() => {
      if (!this.subs.size) return;
      if (!this.view.settled && tries) return this.readRest(ix, tries - 1);
      void readAllCredits(ix).then(() => this.recheck(), () => undefined);
    }, 4000);
  }

  /** The whole credits index was read: titles whose rows did not name this person show now. */
  private recheck(): void {
    if (!this.has()) return;
    this.state = 'found';
    this.readTitles();
    this.commit();
  }

  private has(): boolean {
    return Boolean(this.ix && this.name && this.ix.creditsOf(personNameKey(this.name), this.ids).length);
  }

  /** The name on a person document: from its search row or from the document, whichever comes first. */
  private async findName(): Promise<{ name: string } | 'nobody' | 'failed'> {
    const ref = { service: 'DOCUMENT', name: this.route.name ?? '', identifier: this.route.identifier ?? '' };
    if (!ref.name || !ref.identifier) return 'nobody';
    let failed = false;
    const fail = () => {
      failed = true;
      return null;
    };
    const row = titleRow(ref as TitleRef).then((r) => (r && r.size > 32 ? r.metadata?.title?.trim() || null : null), fail);
    const doc = readDoc(ref).then((d) => parsePersonDocument(d)?.displayName ?? null, fail);
    const first = await new Promise<string | null>((resolve) => {
      row.then((v) => v && resolve(v));
      doc.then((v) => v && resolve(v));
      void Promise.all([row, doc]).then(([a, b]) => resolve(a ?? b));
    });
    return first ? { name: first } : failed ? 'failed' : 'nobody';
  }

  /** Their credits. Desktop: from the rows of all credits documents; GO and public nodes: those the node finds by name. */
  private async findCredits(ix: PeopleIndex, turn: number): Promise<boolean> {
    const key = personNameKey(this.name!);
    const all = lightMode() ? null : await creditRows(ix);
    const rows = all ? all.filter((r) => personNameKey(r.metadata?.description ?? '').includes(key)) : await creditRowsNaming(key);
    if (turn !== this.turn) return false;
    // What is known already may have changed, and other publishers can have credits for the same titles.
    const mine = new Set([...rows.map((r) => r.identifier), ...ix.creditsOf(key, this.ids).map((c) => creditsIdentifier(c.ref))]);
    const todo = (all ? all.filter((r) => mine.has(r.identifier)) : rows).filter((r) => ix.needs(r));
    this.listed = true;
    this.reading = todo.length;
    this.commit();
    await Promise.all(
      todo.map((row) =>
        readCredits(ix, row, true)
          .catch(() => false)
          .then((ok) => {
            if (turn === this.turn) this.reading--;
            if (ok) this.arrived();
            else this.awayCredits.set(`${row.name}/${row.identifier}`, row);
          }),
      ),
    );
    // A row can name them by accident ("tim roth" is in "tim rothman"): what counts are the documents.
    return this.has() || (rows.length > 0 && this.awayCredits.size > 0);
  }

  /** The profile someone published about themselves: only one by the Qortal name equal to the person's counts. */
  private async findProfile(ix: PeopleIndex): Promise<boolean> {
    const name = this.name!;
    const key = personNameKey(name);
    const identifier = personProfileIdentifier(name);
    const read = async (by: string, patience?: number): Promise<boolean> => {
      const profile = parseProfile(await readDoc({ service: 'DOCUMENT', name: by, identifier }, { patience }).catch(() => null));
      if (!profile) return false;
      ix.setProfile(key, { bio: profile.bio || undefined, by, at: Date.now() });
      this.awayProfile = null;
      this.bioDone = true;
      this.commit();
      return true;
    };
    if (ix.profile(key)) this.bioDone = true;
    // Under the name as it is written here (most are), and at the same time whether there is one at all.
    const first = read(ix.profile(key)?.by ?? name.trim());
    const rows = await search({ service: 'DOCUMENT', identifier, limit: 20 });
    const row = rows.find((r) => r.identifier === identifier && personNameKey(r.name) === key && r.size > 32);
    if (!row) {
      ix.setProfile(key, { at: Date.now() });
      this.bioDone = true;
      return false;
    }
    void first.then(async (ok) => {
      if (ok || (row.name !== name.trim() && (await read(row.name)))) return;
      this.awayProfile = () => read(row.name, PATIENCE.later);
      this.planAgain();
    });
    return true;
  }

  /** The scores came, or never will. */
  private rated = false;
  private ratings: Map<string, RatingSummary> | undefined;
  private known: string[] = [];
  private best: string | null = null;
  /** When there first was something to choose from. */
  private choiceAt = 0;
  private spellings = new Set<string>();
  /** The person documents with this name: their spellings, and that the person is known at all. */
  private async findNames(): Promise<boolean> {
    const key = personNameKey(this.name!);
    const rows = await search({ service: 'DOCUMENT', identifier: SUBSCREEN_PERSON_BASE, query: key, includemetadata: true, limit: 40 });
    let known = false;
    for (const r of rows) {
      const title = r.metadata?.title?.trim() ?? '';
      if (personNameKey(title) !== key || r.size <= 32 || r.identifier.startsWith(SUBSCREEN_PERSON_PROFILE_BASE)) continue;
      known = true;
      this.spellings.add(title);
      this.ids.add(refId(r));
    }
    if (known) this.commit();
    return known;
  }

  /** New credits came in: read the titles they name. */
  private arrived(): void {
    this.state = 'found';
    if (this.subs.size) this.readTitles();
    this.schedule();
  }

  private readTitles(): void {
    const ix = this.ix;
    if (!ix || !this.name) return;
    const now = Date.now();
    const todo = this.credited()
      .slice(0, this.limit)
      .filter((c) => !this.asked.has(c.key) && !(c.facts?.s === 'read' && now - c.facts.at < CHECK_EVERY()));
    // What they are best known for is at the top of the page: those first.
    todo.sort((a, b) => Number(this.known.includes(b.key)) - Number(this.known.includes(a.key)));
    for (const c of todo) {
      // A series put together from videos waits for others: it does not take a place.
      const place = isGrouped(c.ref) ? 0 : 1;
      if (place && this.busy >= AT_ONCE()) continue;
      this.busy += place;
      this.asked.set(c.key, 'busy');
      void this.readOne(ix, c.key, c.ref, c.facts).finally(() => {
        this.busy -= place;
        this.asked.set(c.key, 'done');
        // The next one; one that turned out to be deleted also makes room for another.
        this.readTitles();
        this.schedule();
      });
    }
  }

  private async readOne(ix: PeopleIndex, key: string, ref: TitleRef, kept: TitleFacts | undefined): Promise<void> {
    const listing = listingOf(ref);
    const put = (f: Omit<TitleFacts, 'at'>) => {
      ix.setTitle(key, { ...f, at: Date.now() });
      this.schedule();
    };
    try {
      if (isGrouped(ref)) {
        // Put together by the Movies and TV Series code from every series there is, when that has
        // not happened yet: only on desktop, and once the rest of the page is there.
        if (!peekGroupedSeries().some((s) => titleKey(s.ref) === key)) {
          if (!kept) put({ s: 'row', title: guessTitle(ref), category: CATEGORY_SERIES, u: 0 });
          if (lightMode()) return;
          await new Promise((done) => setTimeout(done, 5000));
          if (!this.subs.size) return;
        }
        const item = await loadTitle(ref);
        put(item && !item.removed ? itemFacts(item) : GONE);
        return;
      }
      if (kept?.s === 'read') {
        // Known: only look whether it changed, when nothing else is waiting.
        const row = await titleRow(listing, false);
        if (!row || rowFacts(row).s === 'gone') put(GONE);
        else if ((row.updated ?? 0) > kept.u) {
          const facts = await readTitle(listing, { fresh: true, row });
          if (facts) put(facts);
          else this.awayTitles.set(key, ref);
        } else put(kept);
        await this.otherCredits(ix, ref);
        return;
      }
      const facts = await readTitle(listing);
      if (facts) put(facts);
      if (!facts || facts.s === 'row') {
        this.awayTitles.set(key, ref);
        if (!facts && kept?.s !== 'row') {
          // Not at hand: its search row has at least the name.
          const row = await titleRow(listing);
          if (!ix.title(key) || ix.title(key)!.s === 'row') put(row ? rowFacts(row) : GONE);
          if (!row) this.awayTitles.delete(key);
        }
      }
      await this.otherCredits(ix, ref);
    } catch {
      this.awayTitles.set(key, ref);
    }
  }

  /** GO and public nodes: credits other people published for this title (someone can take a credit back). Desktop knows them from the rows of all. */
  private async otherCredits(ix: PeopleIndex, ref: TitleRef): Promise<void> {
    if (!lightMode()) return;
    const rows = await searches(() => creditRowsOfTitle(ref, waiting.signal), false);
    await Promise.all(rows.map((r) => readCredits(ix, r, false)));
  }

  /** Asks again for what the node did not have at hand, at growing intervals, while the page is open. */
  private planAgain(): void {
    clearTimeout(this.againTimer);
    if (this.again >= AGAIN.length) this.schedule();
    if (!this.subs.size || this.again >= AGAIN.length) return;
    if (!this.awayCredits.size && !this.awayTitles.size && !this.awayProfile && !this.running) return;
    this.againTimer = window.setTimeout(() => void this.askAgain().finally(() => this.planAgain()), AGAIN[this.again++]);
  }

  private async askAgain(): Promise<void> {
    const ix = this.ix;
    if (!ix || document.hidden) return;
    const jobs: Promise<unknown>[] = [];
    for (const [k, row] of this.awayCredits)
      jobs.push(
        readCredits(ix, row, true, PATIENCE.later).then((ok) => {
          if (!ok) return;
          this.awayCredits.delete(k);
          this.arrived();
        }),
      );
    for (const [k, ref] of this.awayTitles)
      jobs.push(
        readTitle(listingOf(ref), { patience: PATIENCE.later }).then((facts) => {
          if (!facts || facts.s === 'row') return;
          this.awayTitles.delete(k);
          ix.setTitle(k, { ...facts, at: Date.now() });
          this.schedule();
        }),
      );
    if (this.awayProfile) jobs.push(this.awayProfile());
    await Promise.all(jobs.map((j) => j.catch(() => undefined)));
  }

  // -------------------------------------------------------------- the view

  private matches(e: { displayName?: string; personRef?: { name: string; identifier: string } }): boolean {
    return personNameKey(e.displayName ?? '') === personNameKey(this.name!) || Boolean(e.personRef && this.ids.has(refId(e.personRef)));
  }

  /** The titles that credit this person, newest credits first; those read before come first, so "More" never takes one away. */
  private credited(): Credit[] {
    const ix = this.ix!;
    const out: Credit[] = [];
    for (const { ref, records } of ix.creditsOf(personNameKey(this.name!), this.ids)) {
      const credits = mergeCredits(records, isGrouped(ref) ? [] : [ref.name]);
      const mine = credits.filter((e) => this.matches(e));
      if (!mine.length) continue;
      const key = titleKey(ref);
      let facts = ix.title(key);
      // Deleted: looked up again after a few days, in case the node did not know better.
      if (facts?.s === 'gone' && Date.now() - facts.at > GONE_FOR) facts = undefined;
      if (facts && (facts.s === 'gone' || facts.empty || isOut(facts))) continue;
      out.push({ key, ref, credits, mine, facts, at: Math.max(...records.map((r) => r.updated ?? 0)) });
    }
    return out.sort((a, b) => Number(b.facts?.s === 'read') - Number(a.facts?.s === 'read') || b.at - a.at || a.key.localeCompare(b.key));
  }

  /** A change came: show it, but not more often than the eye can follow. */
  private schedule(): void {
    if (this.commitTimer) return;
    const since = Date.now() - this.lastCommit;
    this.commitTimer = window.setTimeout(() => this.commit(), Math.max(60, 350 - since));
  }

  private commit(): void {
    clearTimeout(this.commitTimer);
    this.commitTimer = 0;
    this.lastCommit = Date.now();
    this.view = this.build();
    this.subs.forEach((f) => f());
  }

  private scoreOf(ref: TitleRef): [number, number] | undefined {
    const r = ratingFor(this.ratings, ref);
    return r?.count ? [r.average, r.count] : undefined;
  }

  /**
   * What they are known for, from the credits (and the scores, when those come in time), so the
   * listings of these titles are read first. Chosen once, so nothing moves while you look: later
   * only a title that is gone, or not to be had now, makes way for the next.
   */
  private choose(films: Film[], settled: boolean): void {
    if (!films.length) {
      this.known = [];
      this.best = null;
      return;
    }
    if (!this.known.length && !this.best) {
      this.choiceAt ||= Date.now();
      const waited = Date.now() - this.choiceAt;
      const sure = (this.rated && !this.reading) || films.every((f) => f.state === 'read');
      if (!sure && !settled && waited < CHOOSE_AFTER) {
        clearTimeout(this.chooseTimer);
        this.chooseTimer = window.setTimeout(() => this.commit(), CHOOSE_AFTER - waited + 10);
        return;
      }
    }
    const usable = (f: Film) => !settled || f.state === 'read';
    const ranked = [...films].sort((a, b) => Number(usable(b)) - Number(usable(a)) || weight(b) - weight(a) || (b.year ?? 0) - (a.year ?? 0));
    const still = (key: string | null) => films.find((f) => usable(f) && (f.key === key || f.copies?.includes(key ?? '')))?.key;
    const before = this.known.join();
    if (films.length < KNOWN) this.known = [];
    else this.known = [...new Set([...this.known.flatMap((k) => still(k) ?? []), ...ranked.map((f) => f.key)])].slice(0, KNOWN);
    this.best = still(this.best) ?? this.known[0] ?? ranked[0].key;
    if (this.known.join() !== before && this.subs.size) queueMicrotask(() => this.readTitles());
  }

  private build(): PersonView {
    const ix = this.ix;
    const coming = this.reading + this.awayCredits.size;
    const base = { ...EMPTY, name: this.name, state: this.state, late: this.tired && !this.listed, listed: this.listed, coming, outOfReach: coming > 0 && this.again >= AGAIN.length };
    if (!ix || !this.name) return base;
    const key = personNameKey(this.name);
    const all = this.credited();
    const shown = all.slice(0, this.limit);
    const spelled = new Map<string, number>();
    const roleCount = new Map<CreditRole, number>();
    const films: Credited[] = shown.map(({ key: k, ref, credits, mine, facts }) => {
      for (const e of mine) {
        spelled.set(e.displayName, (spelled.get(e.displayName) ?? 0) + 1);
        roleCount.set(e.role, (roleCount.get(e.role) ?? 0) + 1);
      }
      const actor = mine.find((e) => e.role === 'actor');
      return {
        key: k,
        ref,
        state: facts?.s ?? (this.tired ? 'row' : 'wait'),
        title: facts?.title || (facts || this.tired ? guessTitle(ref) : ''),
        about: facts?.about,
        category: facts?.category ?? (ref.service === 'PLAYLIST' ? CATEGORY_SERIES : undefined),
        year: facts?.year,
        duration: facts?.duration,
        quality: facts?.quality,
        episodes: facts?.episodes,
        seasons: facts?.seasons,
        score: this.scoreOf(ref) ?? facts?.score,
        roles: CREDIT_ROLES.filter((r) => mine.some((e) => e.role === r)),
        character: actor?.character,
        billing: actor ? credits.filter((e) => e.role === 'actor').indexOf(actor) : 0,
        credits,
      };
    });
    for (const s of this.spellings) spelled.set(s, spelled.get(s) ?? 0);
    const one = combine(inSeries(films));
    one.sort((a, b) => Number(a.state === 'wait') - Number(b.state === 'wait') || (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
    const name = this.route.displayName ? (bestSpelling(spelled) ?? this.name) : this.name;
    const profile = ix.profile(key);
    const settled = this.listed && !this.reading && shown.every((c) => c.facts?.s === 'read' || this.asked.get(c.key) === 'done');
    this.choose(one, settled);
    const roles = CREDIT_ROLES.filter((r) => roleCount.has(r)).sort((a, b) => roleCount.get(b)! - roleCount.get(a)!);
    return {
      ...base,
      name,
      state: one.length && this.state === 'looking' ? 'found' : this.state,
      late: this.tired && (!this.listed || (!one.length && coming > 0)),
      aka: [...spelled.keys()].filter((s) => s !== name).slice(0, 6),
      roles,
      bio: profile?.bio ?? null,
      bioBy: profile?.by ?? null,
      bioWait: !this.bioDone && !profile && !this.tired,
      films: one,
      hidden: all.length - shown.length,
      settled,
      coworkers: coworkers(one, (e) => this.matches(e)),
      known: this.known,
      knownWait: !this.known.length && !this.tired && one.length + this.reading >= KNOWN,
      best: this.best,
    };
  }
}

/** What someone is known for: well rated titles (one vote weighs little), where they direct, write or lead the cast. */
function weight(f: Film): number {
  const [average, votes] = f.score ?? [0, 0];
  const part = f.roles.some((r) => r === 'director' || r === 'writer') ? 0.6 : Math.max(0, 0.6 - f.billing * 0.12);
  return (average * votes + 6.5 * 3) / (votes + 3) + part + Math.min(votes, 10) * 0.03;
}

/** Not a movie or series here: moved to another category, or a clip. */
const isOut = (f: TitleFacts) => Boolean((f.category && f.category !== CATEGORY_MOVIES && f.category !== CATEGORY_SERIES) || (!f.episodes && isShortVideo(f.duration)));

function parseProfile(value: unknown): { bio: string } | null {
  const v = value as { displayName?: unknown; bio?: unknown } | null;
  if (!v || typeof v !== 'object' || typeof v.displayName !== 'string' || !v.displayName.trim()) return null;
  return { bio: typeof v.bio === 'string' ? v.bio.trim().slice(0, 2000) : '' };
}

/** The spelling most credits use; of equals the one with more capitals. */
function bestSpelling(spelled: Map<string, number>): string | null {
  const capitals = (s: string) => (s.match(/\p{Lu}/gu) ?? []).length;
  return [...spelled].sort((a, b) => b[1] - a[1] || capitals(b[0]) - capitals(a[0]) || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/** One title that credits the person: everyone's credits and their own. */
interface Credit {
  key: string;
  ref: TitleRef;
  credits: CreditEntry[];
  mine: CreditEntry[];
  facts: TitleFacts | undefined;
  /** When its credits were last published. */
  at: number;
}
type Credited = Film & { credits: CreditEntry[] };

/** An episode, or one part of several, shows as the series the Movies and TV Series code put it in, once this session knows that series. */
function inSeries(films: Credited[]): Credited[] {
  const groups = peekGroupedSeries();
  if (!groups.length) return films;
  const out = new Map<string, Credited>();
  for (const f of films) {
    const series = isGrouped(f.ref) ? undefined : findGroupedSeries(groups, f.ref);
    const key = series ? titleKey(series.ref) : f.key;
    const had = out.get(key);
    if (had) out.set(key, { ...had, copies: [...(had.copies ?? []), f.key], roles: CREDIT_ROLES.filter((r) => had.roles.includes(r) || f.roles.includes(r)), character: had.character ?? f.character });
    else if (series) {
      const { s: state, ...facts } = itemFacts(series);
      out.set(key, { ...f, ...facts, category: CATEGORY_SERIES, score: undefined, key, ref: series.ref, state, copies: [f.key] });
    } else out.set(key, f);
  }
  return [...out.values()];
}

/** One card per movie, as on the Movies page: copies from several publishers count once, with what any of them credits. */
function combine(films: Credited[]): Credited[] {
  const items = films.map((f) => ({ ref: f.ref, title: f.title, year: f.year, duration: f.duration, quality: f.quality, episodes: f.category === CATEGORY_SERIES ? [{}] : undefined, film: f }));
  const shown = combineMovieCopies(items as unknown as CatalogItem[]) as unknown as typeof items;
  if (shown.length === items.length) return films;
  const left = items.filter((i) => !shown.some((s) => s.film === i.film));
  return shown.map(({ film }) => {
    const me = items.find((i) => i.film === film)!;
    const copies = left.filter((i) => isSameMovie(me as unknown as CatalogItem, i as unknown as CatalogItem)).map((i) => i.film);
    if (!copies.length) return film;
    const all = [film, ...copies];
    return { ...film, copies: copies.map((c) => c.key), roles: CREDIT_ROLES.filter((r) => all.some((f) => f.roles.includes(r))), character: all.find((f) => f.character)?.character, about: film.about ?? copies.find((f) => f.about)?.about };
  });
}

/** The people in at least two of these titles, most shared titles first. */
function coworkers(films: Credited[], self: (e: CreditEntry) => boolean): Coworker[] {
  const people = new Map<string, Coworker & { best: number }>();
  for (const f of films) {
    const here = new Set<string>();
    f.credits.forEach((e, i) => {
      const key = personNameKey(e.displayName);
      if (!key || self(e)) return;
      const p = people.get(key) ?? { displayName: e.displayName, ref: e.personRef, titles: 0, roles: [], best: 0 };
      people.set(key, p);
      if (!p.roles.includes(e.role)) p.roles.push(e.role);
      if (here.has(key)) return;
      here.add(key);
      p.titles++;
      p.best += 1 / (1 + i);
    });
  }
  return [...people.values()]
    .filter((p) => p.titles > 1)
    .sort((a, b) => b.titles - a.titles || b.best - a.best || a.displayName.localeCompare(b.displayName))
    .slice(0, COWORKERS);
}

// ---------------------------------------------------------------- the pages opened so far

const KEEP = 16;
const loads = new Map<string, PersonLoad>();

export function personLoad(route: PersonRoute): PersonLoad {
  const key = route.identifier ? `d:${refId(route)}` : `n:${personNameKey(route.displayName ?? '')}`;
  let load = loads.get(key);
  if (load) loads.delete(key);
  else load = new PersonLoad(route);
  loads.set(key, load);
  if (loads.size > KEEP) loads.delete(loads.keys().next().value!);
  return load;
}

/** A person's link was pointed at or pressed: their page is likely next. On GO only the credits and the profile. */
export function preloadPerson(p: { displayName: string; ref?: { name: string; identifier: string } | null }): void {
  const byRef = p.ref?.name && p.ref.identifier && p.ref.name !== 'subscreen' ? p.ref : null;
  if (byRef) {
    if (named.size > 500) named.clear();
    named.set(refId(byRef), p.displayName.trim());
  }
  void personLoad(byRef ? { name: byRef.name, identifier: byRef.identifier } : { displayName: p.displayName.trim() })
    .start(lightMode() ? { depth: 'credits' } : {})
    .catch(() => undefined);
}
