// What became of the older titles Hub was asked about when no answer came to this page: it was closed,
// or loaded again. A title is not offered again while Hub may still send it, and what it replaces is
// kept for as long as a Stop in GO may still delete it.
import { limiter } from '../core';
import { exactGenres } from '../genres';
import { isGoneError } from '../gone';
import {
  changeKept,
  HUB_MAY_TAKE,
  isOver,
  keptOf,
  merged,
  partKey,
  partOf,
  type Kept,
  type Source,
} from './kept';
import { readPart, takenAt } from './parts';
import { isPublishing } from './run';

interface Found {
  /**
   * `new`: its genres are on QDN, and it opens. `old`: it opens as it was. `taken`: a Stop in GO
   * deleted it. `gone`: its owner did.
   */
  fate: 'new' | 'old' | 'taken' | 'gone';
  /** When the version QDN lists was published. */
  at: number;
}

const bodyOf = (s: Source) =>
  JSON.stringify('playlist' in s ? s.playlist.doc : s.raw);

/** Null when the node cannot say. */
async function find(name: string, key: string): Promise<Found | null> {
  const part = partOf(key);
  try {
    const { own, listed, at, source } = await readPart(name, part);
    const copy = keptOf(name).before[key]?.source;
    // Some had exact genres in their document before, and only their header did not say so.
    const isSame = () => copy && bodyOf(copy) === bodyOf(source);
    const isNew =
      (listed && exactGenres(listed)) || (exactGenres(own) && !isSame());
    return { fate: isNew ? 'new' : 'old', at };
  } catch (e) {
    if (isGoneError(e)) return { fate: 'gone', at: 0 };
    const at = await takenAt(name, part, e);
    return at === null ? null : { fate: 'taken', at };
  }
}

/** What is kept once that is known of a part. */
function settled(kept: Kept, key: string, { fate, at }: Found): Partial<Kept> {
  const mark = kept.sent[key];
  // It was answered meanwhile.
  if (!mark) return {};
  const none = { [key]: null };
  const before = merged(kept.before, none);
  if (fate === 'gone') return { sent: merged(kept.sent, none), before };
  if (fate === 'old') {
    // A Stop in GO deleted it, and no later version is listed: the copy is the only one there is.
    const isOnly = mark.state === 'taken' && at <= mark.at + HUB_MAY_TAKE;
    if (isOnly || !isOver(mark)) return {};
    return { sent: merged(kept.sent, none), before };
  }

  // Hub was still at that request when this one went out: the others may follow.
  const last = Math.max(mark.at, at);
  const sent = { ...kept.sent };
  for (const [other, s] of Object.entries(sent))
    if (s.at === mark.at && s.state !== 'taken')
      sent[other] = { ...s, at: last };
  const isSettled = isOver({ ...mark, at: last });
  if (fate === 'taken') {
    if (isSettled) sent[key] = { state: 'taken', at: last };
    return { sent };
  }
  sent[key] = { state: 'landed', at: last };
  if (!isSettled) return { sent };
  const title = kept.before[key]?.title;
  const isDone = title?.parts.every(
    (p) => sent[partKey(p)]?.state === 'landed'
  );
  const picks = isDone ? merged(kept.picks, { [title.id]: null }) : kept.picks;
  return { sent, before, picks };
}

const slot = limiter(4);
/** Looks what became of these parts, by partKey. */
export async function lookUp(name: string, keys: readonly string[]) {
  const all = await Promise.all(
    keys.map((key) =>
      slot(async () => {
        const found = await find(name, key);
        return found && { key, ...found };
      })
    )
  );
  // The one that went out last comes first. It shows how long Hub was at a request, and so whether it
  // may still send the others of it.
  const sentAt = ({ fate, at }: Found) =>
    fate === 'new' || fate === 'taken' ? at : -1;
  const known = all.filter((f) => f !== null);
  known.sort((a, b) => sentAt(b) - sentAt(a));
  if (known.length)
    await changeKept(name, (kept) =>
      known.reduce((now, f) => ({ ...now, ...settled(now, f.key, f) }), kept)
    );
}

/** Whether something has to be looked up again after a while. */
export const isWaiting = ({ sent, before }: Kept): boolean =>
  Object.entries(sent).some(
    ([key, { state }]) =>
      state === 'asked' || (state === 'landed' && key in before)
  );

const busy = new Set<string>();
/** Looks up what is not known yet. `all`: also whether what a Stop in GO deleted opens by now. */
export async function settle(name: string, all = false): Promise<void> {
  if (busy.has(name) || isPublishing()) return;
  busy.add(name);
  const { sent, before } = keptOf(name);
  const due = Object.keys(sent).filter((key) => {
    const { state } = sent[key];
    if (state === 'landed') return key in before && isOver(sent[key]);
    return state === 'asked' || all;
  });
  await lookUp(name, due).finally(() => busy.delete(name));
}
