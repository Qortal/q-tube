// Notifications: one check (loaded only when the first one runs). Up to five searches that are the
// same for every account, each from where the last one ended (`after`), matched on this device
// against the account's own keys. Those come from six searches per 20 names and are kept for 20
// minutes. Only the rows that are for the account are read: a like's type, a Super Like's payment,
// an older comment's text, a Rev reply's body; and what a thread or a Rev is, once each.
// The searches go in the background lane (lib/core.ts): what the page searches never waits for them.
import { playlistKeys, videosOf } from './channelStats';
import { idb, search, type SearchRow } from './core';
import { likeTypeOf } from './likeIndex';
import * as R from './notifyRules.ts';
import { REV_PREFIX } from './rev';
import { revKey } from './revSocialFormat.ts';
import { REV_REPLY_PREFIX } from './torqKeys.ts';
import {
  rowText,
  superlikeFacts,
  superlikeMessage,
  superlikePaid,
} from './service';
import { aboutSubject } from './statLists';
import { subjectIdentifier, subjectsOf, TQC1_PREFIX } from './tqc1.ts';

const lower = (s: string) => s.toLowerCase();
const KEYS_TTL = 20 * 60_000;
/** Rows read per check; the rest wait for the next one. */
const READS = 40;
/** A Super Like whose payment is not listed yet may still be confirmed. */
const PAYMENT_WAIT = 10 * 60_000;
/** Rows per search; a source with more since its last row is searched on from the last one given. */
const ROWS = 500;
/** Searches per source and check: the rest of a full window comes next time. */
const PAGES = 4;
const BACKGROUND = { lane: 'background' } as const;

// ---------------------------------------------------------------- the account's own keys

let kept: { of: string; at: number; keys: R.MyKeys } | null = null;

/** Every row of these names: one search per 20 of them. */
async function byNames(
  names: string[],
  params: Record<string, string | boolean>
): Promise<SearchRow[]> {
  const chunks = Array.from({ length: Math.ceil(names.length / 20) }, (_, i) =>
    names.slice(i * 20, i * 20 + 20)
  );
  const mine = new Set(names.map(lower));
  const rows = await Promise.all(
    chunks.map((name) =>
      search({ ...params, name, exactmatchnames: true, limit: 0 }, BACKGROUND)
    )
  );
  return rows.flat().filter((r) => mine.has(lower(r.name)));
}

async function buildKeys(names: string[]): Promise<R.MyKeys> {
  const [videos, revs, playlists, blog, tqc1, revReplies] = await Promise.all([
    videosOf(names),
    byNames(names, {
      service: 'DOCUMENT',
      identifier: REV_PREFIX,
      prefix: true,
      includemetadata: true,
    }),
    byNames(names, { service: 'PLAYLIST' }),
    byNames(names, { service: 'BLOG_COMMENT' }),
    byNames(names, {
      service: 'COMMENT',
      identifier: TQC1_PREFIX,
      prefix: true,
    }),
    // The account's Rev replies (anyone's Revs): answers to them are replies.
    byNames(names, {
      service: 'DOCUMENT',
      identifier: REV_REPLY_PREFIX,
      prefix: true,
    }),
  ]);
  // Without all of a name's videos their likes would be passed over for good.
  if ([...videos.values()].some((v) => v === null))
    throw new Error('The node did not list the videos.');
  const titles = playlists.filter((r) => r.size > 64);
  const keyed = await Promise.all(titles.map(playlistKeys));
  const canon = new Map(names.map((n) => [lower(n), n]));
  return R.buildMyKeys({
    names,
    videos: names.flatMap((n) =>
      (videos.get(lower(n)) ?? []).map((k) => ({ name: n, keyed: k }))
    ),
    playlists: titles.map((r, i) => ({
      name: canon.get(lower(r.name)) ?? r.name,
      keyed: keyed[i],
    })),
    revs: revs
      .filter((r) => r.identifier.startsWith(REV_PREFIX))
      .map(R.slimRow),
    blog: blog.map(R.slimRow),
    tqc1: tqc1
      .filter((r) => r.identifier.startsWith(TQC1_PREFIX))
      .map(R.slimRow),
    revReplies: revReplies
      .filter((r) => r.identifier.startsWith(REV_REPLY_PREFIX))
      .map(R.slimRow),
  });
}

async function keysFor(names: string[]): Promise<R.MyKeys> {
  const of = names.map(lower).sort().join('\n');
  if (kept?.of === of && Date.now() - kept.at < KEYS_TTL) return kept.keys;
  const keys = await buildKeys(names);
  kept = { of, at: Date.now(), keys };
  return keys;
}

// ---------------------------------------------------------------- finding what a thread is about

/** Undefined: the node did not answer. Null: the thread does not say. */
async function lookUp(
  S: string
): Promise<{ subject: string; target: R.Target | null } | null | undefined> {
  const key = `notify-subject:${S}`;
  let subject = await idb.get<string>(key);
  if (!subject) {
    let rows: SearchRow[];
    try {
      rows = await search(
        {
          service: 'COMMENT',
          identifier: subjectIdentifier(S),
          includemetadata: true,
          limit: 5,
        },
        BACKGROUND
      );
    } catch {
      return undefined;
    }
    subject = subjectsOf(
      rows.filter((r) => r.identifier === subjectIdentifier(S))
    ).get(S);
    if (!subject) return null;
    // What a thread is about never changes.
    void idb.set(key, subject);
  }
  if (!R.isQtubeSubject(subject) || subject.startsWith('app:'))
    return { subject, target: R.subjectTarget(subject, null) };
  // A Rev: one search says whose it is (the name as listed) and what it is.
  const rev = R.revSubject(subject);
  if (rev) {
    const target = await revInfo({
      type: 'rev',
      service: 'DOCUMENT',
      ...rev,
      created: 0,
    });
    return target === undefined ? undefined : { subject, target };
  }
  try {
    return {
      subject,
      target: R.subjectTarget(
        subject,
        await aboutSubject(subject, 'background')
      ),
    };
  } catch {
    return undefined;
  }
}

/**
 * What a Rev is (video or photo, its length, the publisher's name as listed), for opening it.
 * Undefined when the node did not answer, null when it is not there.
 */
async function revInfo(t: R.Target): Promise<R.Target | null | undefined> {
  const key = `notify-rev:${t.identifier}`;
  const kept = await idb.get<R.Target>(key);
  if (kept?.video !== undefined) return kept;
  let rows: SearchRow[];
  try {
    rows = await search(
      {
        service: 'DOCUMENT',
        identifier: t.identifier,
        name: t.name,
        exactmatchnames: true,
        includemetadata: true,
        limit: 5,
      },
      BACKGROUND
    );
  } catch {
    return undefined;
  }
  const r = rows.find(
    (x) =>
      x.identifier === t.identifier &&
      lower(x.name) === lower(t.name) &&
      x.size > 64
  );
  if (!r) return null;
  const { video, ms } = R.revKind(r.metadata?.description);
  const found: R.Target = {
    ...t,
    name: r.name,
    created: r.created,
    ...(video !== undefined ? { video } : {}),
    ...(video ? { durationMs: ms } : {}),
  };
  // A Rev's kind and length never change; one that does not say yet is asked about again.
  if (video !== undefined) void idb.set(key, found);
  return found;
}

// ---------------------------------------------------------------- one check

export interface CheckInput {
  address: string;
  names: string[];
  on: R.KindsOn;
  state: R.NotifyState;
}

type Outcome = R.Note | 'skip' | 'pending';

export async function runCheck({
  address,
  names,
  on,
  state,
}: CheckInput): Promise<R.CheckResult> {
  const now = Date.now();
  const result: R.CheckResult = {
    notes: [],
    done: {},
    pending: [],
    settled: [],
    cursor: {},
    names,
    targetsUpTo: state.targetsUpTo,
    at: now,
    failed: false,
    complete: false,
  };
  let keys: R.MyKeys;
  try {
    keys = await keysFor(names);
  } catch {
    return { ...result, failed: true };
  }
  const own = new Set(names.map(lower));
  const isOwn = (n: string) => own.has(lower(n));
  const catchUp = R.catchUpFrom(
    names,
    state.names,
    keys.made,
    state.targetsUpTo,
    now
  );
  const sources = R.sourcesToRun(on, {
    revs: [...keys.revs.values()].some((t) => !R.photoRev(t)),
    revReplies: keys.revReplies.size > 0,
  });
  const seen = new Set([
    ...Object.keys(state.done),
    ...state.notes.map((n) => n.key),
  ]);
  let reads = READS;
  const jobs: Promise<void>[] = [];

  const finish = async (
    row: R.SlimRow,
    c: R.Candidate,
    found: number
  ): Promise<Outcome> => {
    let { on: target, text, kind, to, parent } = c;
    let qort: number | undefined;
    switch (c.body) {
      case 'like': {
        const t = await rowText('CHAIN_COMMENT', row as SearchRow);
        if (t == null) return 'pending';
        if (likeTypeOf(t) !== 'LIKE') return 'skip';
        break;
      }
      case 'superlike': {
        const f = await superlikeFacts(row as SearchRow);
        if (f === undefined) return 'pending';
        if (f === null)
          return now - row.created < PAYMENT_WAIT ? 'pending' : 'skip';
        // An older identifier fits every video whose name starts the same: the message says which.
        if (f.video) {
          const named = c.choices?.find((t) => t.identifier === f.video);
          if (!named) return 'skip';
          target = named;
        }
        if (!target || (f.to && lower(f.to) !== lower(target.name)))
          return 'skip';
        // Paid to this account, at the time it was sent: all its names are one owner.
        if (!superlikePaid(f, address, row.created)) return 'skip';
        qort = f.amount;
        text = (await superlikeMessage(row as SearchRow)).comment;
        break;
      }
      case 'older': {
        const t = (await rowText('BLOG_COMMENT', row as SearchRow))?.trim();
        if (t == null) return 'pending';
        if (!t || t === 'D') return 'skip';
        text = t;
        break;
      }
      case 'tqc1': {
        const t = await rowText('COMMENT', row as SearchRow);
        if (t == null) return 'pending';
        text = R.tqc1BodyText(t);
        break;
      }
      case 'revReply': {
        const t = await rowText('DOCUMENT', row as SearchRow);
        if (t == null) return 'pending';
        const said = R.settleRevReply(t, row, keys);
        if (!said) return 'skip';
        ({ kind, to, text, on: target } = said);
        parent = said.parent;
        break;
      }
    }
    if (c.subject) {
      const about = await lookUp(c.subject);
      if (about === undefined) return 'pending';
      // Something another app shows (a Torq post), or a comment that names the account on
      // someone else's video: a note only when it mentions the account.
      const is = R.withSubject(c, about, isOwn);
      if (is === 'skip') return 'skip';
      ({ kind, to, on: target } = is);
      if (kind !== 'reply') parent = undefined;
    }
    // Someone else's Rev, or one from a thread: whether Q-Tube can play it (a video Rev). The
    // account's own were read with their descriptions already.
    if (target?.type === 'rev' && target.video === undefined) {
      const rev =
        keys.revs.get(revKey(target.identifier)) === target
          ? target
          : await revInfo(target);
      // It is not there any more: nothing to open.
      if (rev === null) return 'skip';
      // The node did not answer, or does not have its description yet.
      if (rev?.video === undefined) return 'pending';
      target = rev;
    }
    if (R.photoRev(target)) return 'skip';
    return {
      key: R.rowKey(row),
      kind,
      who: row.name,
      to,
      at: row.created,
      found,
      on: target,
      ...(parent ? { parent } : {}),
      ...(text?.trim() ? { text: R.shortText(text) } : {}),
      ...(qort !== undefined ? { qort } : {}),
      ...(c.focus ? { focus: c.focus } : {}),
      ...(c.older && !target ? { older: c.older } : {}),
      ...(c.mention && kind !== 'mention' ? { mention: true as const } : {}),
    };
  };

  /** `since`: when a row waiting from before was first tried. */
  const handle = (
    source: R.SourceId,
    row: R.SlimRow,
    found: number,
    since?: number
  ) => {
    const key = R.rowKey(row);
    const settle = () => since !== undefined && result.settled.push(key);
    if (seen.has(key)) return void settle();
    seen.add(key);
    const c = R.classify(source, row, keys, isOwn);
    if (c === null) return void settle();
    const pend = () =>
      since === undefined &&
      result.pending.push({ source, row, found, since: now });
    if (c === 'skip') {
      result.done[key] = row.created;
      return void settle();
    }
    if ((c.body || c.subject) && reads-- <= 0) return void pend();
    jobs.push(
      finish(row, c, found)
        .catch((): Outcome => 'pending')
        .then((out) => {
          if (out === 'pending') return void pend();
          result.done[key] = row.created;
          if (out !== 'skip') result.notes.push(out);
          settle();
        })
    );
  };

  // One that waited since it came in is new when it is noted (it was not shown meanwhile); one
  // dated when it was made stays so.
  for (const p of state.pending)
    handle(p.source, p.row, p.found === p.row.created ? p.found : now, p.since);
  let failed = 0;
  let partly = 0;
  await Promise.all(
    sources.map(async (source) => {
      const cursor = state.cursor[source];
      // What was made before the last check (a source that was off, or listed late) is dated when
      // it was made, so a kind turned on again does not bring a week of "new" ones.
      const normal = Math.max(
        R.windowFor(cursor, now),
        state.lastCheck ? state.lastCheck - R.OVERLAP : 0
      );
      const after = R.windowFor(cursor, now, catchUp);
      const rows: R.SlimRow[] = [];
      const { params, prefix } = R.SOURCES[source];
      // Oldest first, a page at a time: a window with more rows than a few pages is gone through
      // over the next checks (the cursor is the newest row given), and none is passed over.
      let from = after;
      try {
        for (let page = 0; page < PAGES; page++) {
          const got = await search(
            { ...params, after: from, limit: ROWS },
            BACKGROUND
          );
          rows.push(
            ...got
              .filter((r) => !prefix || r.identifier.startsWith(prefix))
              .map(R.slimRow)
          );
          if (got.length < ROWS) break;
          // A row made in the same millisecond as the last one is listed again, not left out.
          from = Math.max(
            from,
            got.reduce((m, r) => Math.max(m, r.created), 0) - 1
          );
        }
      } catch {
        // Its window stays: the rows come next time.
        if (!rows.length) {
          failed++;
          return;
        }
        // The rest comes next time (a catch-up is done again: its rows may be older than the cursor).
        partly++;
      }
      result.cursor[source] = R.nextCursor(cursor, after, rows);
      for (const row of rows)
        handle(
          source,
          row,
          R.foundTime(row.created, cursor === undefined, normal, now)
        );
    })
  );
  await Promise.all(jobs);
  result.failed = sources.length > 0 && failed === sources.length;
  // A catch-up that did not get every source is done again next time.
  result.complete = failed === 0 && partly === 0;
  if (result.complete) result.targetsUpTo = keys.newest;
  return result;
}
