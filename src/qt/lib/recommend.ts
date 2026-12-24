// Recommendations, worked out on this device only.
//
// What goes in:
// - Your own history, subscriptions and settings, read from this device. Nothing about them is
//   published or sent anywhere: the searches below are the same for every user.
// - Public signals that are already on QDN: how many people reacted to or commented on a video
//   (two small searches of the newest likes and comments, cached for 20 minutes), and paid Super Likes.
//
// What comes out:
// - "For you": the newest videos, ordered by how well they fit your taste, how much people engaged
//   with them and how fresh they are, with no channel allowed to flood the list.
// - "Up next": the video most like the one you are watching (the next part of a series first),
//   weighed by the same taste and signals, skipping what you have already finished or played.

import { engagementKeys, type EngagementIndex, type RecentVideo } from './service';
import { genresOf, likeness, type Filed } from './genres.ts';
import type { HistoryEntry, VideoCard } from './types';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface Taste {
  /** Lower-case channel name → affinity, about -1…1. */
  channels: Map<string, number>;
  /** Category (of the older apps, and each exact one) → 0…1. */
  categories: Map<number, number>;
  /** Title word → 0…1 (the 80 strongest). */
  words: Map<string, number>;
  /** `${name}/${metadataId}` (lower-case name) → share watched, 0…1. */
  watched: Map<string, number>;
}

export interface RecoContext {
  taste: Taste;
  engagement: EngagementIndex | null;
  /** `${name}/${metadataId}` (lower-case name) → paid Super Like QORT. */
  superQort: Map<string, number>;
  /** The same keys → the channel name as written. */
  superNames: Map<string, string>;
  /** The same keys → Super Likes of the last week, newer ones counting more: for Trending. */
  superHeat: Map<string, number>;
  now: number;
}

export const videoKey = (v: { name: string; metadataId: string }) => `${v.name.toLowerCase()}/${v.metadataId}`;

// ---------------------------------------------------------------- words

const STOP = new Set(
  (
    'the and for with from this that these those you your are was were has have had not but all any can will just into over about after before ' +
    'than then them they their there what when where which who why how its our out off one two new full video videos official live news today ' +
    'episode part watch more most very also only some here now get got via feat ft vs amp com www http https youtube channel ' +
    'der die das und mit von den dem ein eine ist les des une est pour dans avec que qui sur pas par ' +
    'jak nie się jest dla czy oraz ale ten tak już ich sie'
  ).split(' '),
);

/** The words of a title that say something (no short words, numbers or filler), lower-case and without accents. */
export function words(title: string): string[] {
  const out = new Set<string>();
  for (const w of (title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w);
  }
  return [...out];
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(a);
  let both = 0;
  for (const w of b) if (set.has(w)) both++;
  return both / (a.length + b.length - both);
}

// ---------------------------------------------------------------- taste

/**
 * Your taste from your own history: channels and categories you finish videos from count up,
 * ones you leave within seconds count down, and old views fade (half after three weeks).
 * Subscriptions count as a strong liking. With `personal` off only subscriptions are used.
 */
export function buildTaste(history: HistoryEntry[], subs: string[], personal: boolean, now = Date.now()): Taste {
  const ch = new Map<string, number>();
  const cat = new Map<number, number>();
  const wd = new Map<string, number>();
  const watched = new Map<string, number>();
  if (personal) {
    for (const h of history.slice(0, 200)) {
      const age = Math.max(0, now - (h.watchedAt || now)) / DAY;
      const fade = 0.5 ** (age / 21);
      const share = h.duration ? Math.min(1, h.position / h.duration) : h.position > 120 ? 0.5 : 0.1;
      const liked = share >= 0.6 ? 1 : share >= 0.25 ? 0.55 : h.position < 45 ? -0.35 : 0.2;
      const name = h.name.toLowerCase();
      ch.set(name, (ch.get(name) ?? 0) + fade * liked);
      for (const id of topics(h)) cat.set(id, (cat.get(id) ?? 0) + fade * Math.max(liked, 0));
      for (const w of words(h.title)) wd.set(w, (wd.get(w) ?? 0) + fade * Math.max(liked, 0));
      watched.set(videoKey(h), share);
    }
  }
  for (const s of subs) {
    const name = s.toLowerCase();
    ch.set(name, (ch.get(name) ?? 0) + 1.2);
  }
  const channels = new Map([...ch].map(([k, v]) => [k, Math.tanh(v / 1.5)]));
  const catMax = Math.max(0, ...cat.values());
  const categories = new Map([...cat].filter(([, v]) => v > 0).map(([k, v]) => [k, v / (catMax || 1)]));
  const top = [...wd].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 80);
  const wordMax = top[0]?.[1] || 1;
  return { channels, categories, words: new Map(top.map(([k, v]) => [k, v / wordMax])), watched };
}

/** What a video is about: its category as older apps know it, and the exact ones. */
const topics = (v: Filed): number[] => (v.category == null ? [] : [...new Set([v.category, ...genresOf(v)])]);

/** How much you like what a video is about, 0…1: its category is half of it, the exact one you like best the rest. */
function topicTaste(v: Filed, taste: Taste): number {
  if (v.category == null) return 0;
  const [category, ...exact] = [v.category, ...genresOf(v)].map((id) => taste.categories.get(id) ?? 0);
  return exact.length ? (category + Math.max(...exact)) / 2 : category;
}

/** How well a video fits your taste, about -1.5…2.4. */
function fit(v: VideoCard, taste: Taste): number {
  const channel = taste.channels.get(v.name.toLowerCase()) ?? 0;
  const category = topicTaste(v, taste);
  let w = 0;
  for (const word of words(v.title)) w += taste.words.get(word) ?? 0;
  return 1.3 * channel + 0.5 * category + 0.6 * Math.tanh(w / 1.5);
}

// ---------------------------------------------------------------- public signals

const keyCache = new Map<string, { like: string; comment: string; thread: string }>();

/** Works out the engagement keys of these videos (hashes, so it runs on the side). */
export async function ensureKeys(items: { name: string; metadataId: string; created?: number | null }[]): Promise<void> {
  const missing = items.filter((v) => !keyCache.has(videoKey(v)));
  await Promise.all(
    missing.map(async (v) => {
      try {
        keyCache.set(videoKey(v), await engagementKeys(v));
      } catch {
        // No WebCrypto: the video just gets no signal (and is not tried again).
        keyCache.set(videoKey(v), { like: '', comment: '', thread: '' });
      }
    }),
  );
  if (keyCache.size > 5000) keyCache.delete(keyCache.keys().next().value as string);
}

export const keysKnown = (items: { name: string; metadataId: string }[]) => items.every((v) => keyCache.has(videoKey(v)));

/** People engaging with a video, on a log scale (0 for none, about 2-3 for a lively one). */
function signal(v: VideoCard, ctx: RecoContext): number {
  const k = keyCache.get(videoKey(v));
  const reactions = k && ctx.engagement ? (ctx.engagement.reactions[k.like] ?? 0) : 0;
  const comments = k && ctx.engagement ? (ctx.engagement.comments[k.comment] ?? 0) + (ctx.engagement.comments[k.thread] ?? 0) : 0;
  const qort = ctx.superQort.get(videoKey(v)) ?? 0;
  return 0.35 * Math.log1p(reactions) + 0.25 * Math.log1p(comments) + 0.45 * Math.log1p(qort);
}

// ---------------------------------------------------------------- helpers

/** A steady number in [0, 1) for a text: the same all day, different tomorrow. */
function daily(text: string, now: number): number {
  const s = `${text}|${Math.floor(now / DAY)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** Finished videos sink a lot, started ones a little (they are in Continue watching). */
function seenFactor(v: VideoCard, taste: Taste): number {
  const share = taste.watched.get(videoKey(v));
  if (share == null) return 1;
  return share >= 0.9 ? 0.12 : share >= 0.05 ? 0.55 : 1;
}

/**
 * Best first, but each further video from a channel already picked counts for less (`decay` per
 * video), and with `gap` a channel cannot come back within that many places.
 */
function spread(scored: { v: VideoCard; score: number }[], decay: number, gap: number, before: string[] = []): VideoCard[] {
  const left = [...scored];
  const picked: VideoCard[] = [];
  const count = new Map<string, number>();
  const recent = before.map((n) => n.toLowerCase());
  for (const n of recent) count.set(n, (count.get(n) ?? 0) + 1);
  while (left.length) {
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < left.length; i++) {
      const name = left[i].v.name.toLowerCase();
      let s = left[i].score * decay ** (count.get(name) ?? 0);
      if (gap && recent.slice(-gap).includes(name)) s *= 0.2;
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    }
    const [{ v }] = left.splice(best, 1);
    const name = v.name.toLowerCase();
    picked.push(v);
    recent.push(name);
    count.set(name, (count.get(name) ?? 0) + 1);
  }
  return picked;
}

// ---------------------------------------------------------------- For you

/**
 * Orders videos for the "For you" feed. `before` names the channels of the videos already shown
 * (newest last), so a page that is added keeps the spread going.
 */
export function rankForYou(items: VideoCard[], ctx: RecoContext, before: string[] = []): VideoCard[] {
  const scored = items.map((v) => {
    const ageHours = Math.max(0, ctx.now - (v.created || ctx.now)) / HOUR;
    const fresh = 0.5 ** (ageHours / 36);
    const known = ctx.taste.channels.has(v.name.toLowerCase());
    const social = signal(v, ctx);
    const discover = !known && social > 0 ? 1.1 : 1;
    const score = (0.3 + 0.7 * fresh) * (1 + social) * Math.exp(0.8 * fit(v, ctx.taste)) * (1 + 0.12 * daily(v.metadataId, ctx.now)) * discover * seenFactor(v, ctx.taste);
    return { v, score };
  });
  return spread(scored, 0.55, 3, before);
}

// ---------------------------------------------------------------- Trending

export interface TrendingVideo {
  name: string;
  metadataId: string;
  created: number | null;
  heat: number;
}

/**
 * What is trending: videos of the last week that people reacted to, commented on or Super Liked
 * lately (newer activity counts more), a little ahead when the video itself is newer. Hidden
 * channels are left out; one channel gets at most two places.
 */
export function rankTrending(recent: RecentVideo[], ctx: RecoContext, hidden: readonly string[], limit = 12): TrendingVideo[] {
  const skip = new Set(hidden.map((h) => h.toLowerCase()));
  const out = new Map<string, TrendingVideo>();
  const eng = ctx.engagement;
  for (const v of recent) {
    if (skip.has(v.name.toLowerCase())) continue;
    const people = eng ? (eng.heatReactions[v.like] ?? 0) + 1.5 * ((eng.heatComments[v.comment] ?? 0) + (eng.heatComments[v.thread] ?? 0)) : 0;
    const heat = people + (ctx.superHeat.get(videoKey(v)) ?? 0);
    if (heat < 0.4) continue;
    out.set(videoKey(v), { name: v.name, metadataId: v.metadataId, created: v.created, heat });
  }
  // Recent paid Super Likes count even for videos older than a week.
  for (const [k, heat] of ctx.superHeat) {
    if (out.has(k) || heat < 0.4) continue;
    const slash = k.indexOf('/');
    const name = ctx.superNames.get(k) ?? k.slice(0, slash);
    if (skip.has(name.toLowerCase())) continue;
    out.set(k, { name, metadataId: k.slice(slash + 1), created: null, heat });
  }
  const scored = [...out.values()].map((t) => {
    const ageDays = t.created ? Math.max(0, ctx.now - t.created) / DAY : 3;
    return { t, score: t.heat / (1 + ageDays) ** 0.3 };
  });
  scored.sort((a, b) => b.score - a.score);
  const perChannel = new Map<string, number>();
  const picked: TrendingVideo[] = [];
  for (const { t } of scored) {
    const n = perChannel.get(t.name.toLowerCase()) ?? 0;
    if (n >= 2) continue;
    perChannel.set(t.name.toLowerCase(), n + 1);
    picked.push(t);
    if (picked.length >= limit) break;
  }
  return picked;
}

// ---------------------------------------------------------------- Up next

/** Videos played in this visit, so Up next does not go round in circles. */
const played = new Set<string>();
export const notePlayed = (v: { name: string; metadataId: string }) => void played.add(videoKey(v));

const PART_RE = /(?:\b(?:part|pt|ep|episode|odc(?:inek)?|cz(?:esc|ęść)?|teil|chapter|ch|vol|no)\.?\s*|#|\bs\d{1,2}\s*e)(\d{1,3})\b/i;

/** The part number of a title and the title without it ("Show, Part 3" → 3, "show"). */
function part(title: string): { n: number; rest: string[]; head: string } | null {
  const m = PART_RE.exec(title) ?? /\b(\d{1,3})\s*(?:\/\s*\d{1,3})?\s*$/.exec(title.trim());
  if (!m) return null;
  // The words before the number, and the season of "S1 E2".
  const head = words(title.slice(0, m.index));
  const season = /^s(\d+)/i.exec(m[0])?.[1] ?? '';
  return { n: Number(m[1]), rest: words(title.replace(m[0], ' ')), head: head.length < 2 ? '' : `${season}:${head.join(' ')}` };
}

/** +1 when `b` is the part after `a` in the same series, -1 when it is an earlier part, 0 otherwise. */
function seriesStep(a: string, b: string): number {
  const pa = part(a);
  const pb = part(b);
  if (!pa || !pb) return 0;
  // Parts with a name of their own share only what stands before the number.
  const named = pa.head !== '' && pa.head === pb.head;
  if (!named && jaccard(pa.rest, pb.rest) < 0.5) return 0;
  if (pb.n === pa.n + 1) return 1;
  return pb.n < pa.n ? -1 : 0;
}

export interface Playing extends Filed {
  name: string;
  metadataId: string;
  title: string;
}

/** Orders the candidates for Up next; the first one plays when the video ends. */
export function rankUpNext(current: Playing, items: VideoCard[], ctx: RecoContext): VideoCard[] {
  const here = videoKey(current);
  const own = current.name.toLowerCase();
  const titleWords = words(current.title);
  const seen = new Set<string>([here]);
  const fresh: VideoCard[] = [];
  const again: VideoCard[] = [];
  for (const v of items) {
    const k = videoKey(v);
    if (seen.has(k)) continue;
    seen.add(k);
    (played.has(k) ? again : fresh).push(v);
  }
  const scored = (list: VideoCard[]) =>
    list.map((v) => {
      const same = v.name.toLowerCase() === own;
      const step = same ? seriesStep(current.title, v.title) : 0;
      const like = 2.2 * jaccard(titleWords, words(v.title)) + (same ? 0.6 : 0) + 0.35 * likeness(current, v);
      const ageDays = Math.max(0, ctx.now - (v.created || ctx.now)) / DAY;
      const score =
        Math.exp(0.9 * like + 0.5 * fit(v, ctx.taste) + (step > 0 ? 4 : step < 0 ? -0.6 : 0)) *
        (1 + 0.6 * signal(v, ctx)) *
        (0.6 + 0.4 * 0.5 ** (ageDays / 30)) *
        (1 + 0.08 * daily(v.metadataId, ctx.now)) *
        seenFactor(v, ctx.taste);
      return { v, score };
    });
  // Videos already played in this visit go last.
  return [...spread(scored(fresh), 0.8, 0), ...spread(scored(again), 0.8, 0)];
}

// ---------------------------------------------------------------- shared pool

/** The newest videos the For you feed loaded, so Up next can use them without asking the node again. */
let pool: VideoCard[] = [];
export const setPool = (items: VideoCard[]) => void (pool = items.slice(0, 240));
export const getPool = () => pool;
