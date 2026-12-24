import clsx from 'clsx';
import { CalendarDays, ListVideo, MessageCircle, ThumbsUp, Tv, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ChannelStats, Count } from '../lib/channelStats';
import { useChannelStats } from '../lib/channelStats';
import { compact, num, qortText, timeAgo } from '../lib/format';
import { channelPath, Link, useIsShown, useRoute } from '../lib/router';
import { isListKind, type ListKind } from '../lib/statLists';
import { usePullRefresh } from '../lib/touchGestures';
import { openStatList, StatListDialog } from './StatList';
import { Skeleton } from './ui';
import '../styles/channel-stats.css';

const since = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' });

/** A number as far as it is known. One still being counted says so quietly; 0 is dimmed. */
function Figure({ c, format = num, w }: { c: Count | null | undefined; format?: (n: number) => string; w?: number }) {
  if (c === undefined) return <Skeleton w={w ?? 34} h="0.8em" className="stat-wait" />;
  if (c === null || (c.more === 'least' && !c.n))
    return (
      <span className="stat-zero" aria-label="could not be counted">
        –
      </span>
    );
  return (
    <span className={clsx(!c.n && !c.more && 'stat-zero', c.more === 'reading' && 'stat-reading')} aria-busy={c.more === 'reading' || undefined}>
      {format(c.n)}
      {c.more === 'least' && '+'}
    </span>
  );
}

/** `to`: a page of its own. `list`: what it counts, in a list over the page (nothing to open at 0). */
function Tile({ c, icon, label, to, list }: { c: Count | null | undefined; icon: ReactNode; label: string; to?: string; list?: ListKind }) {
  const inside = (
    <>
      <b className="ch-stat-n">
        <Figure c={c} />
      </b>
      <span className="ch-stat-l">
        {icon}
        {label}
      </span>
      {c?.qort != null && <span className="ch-stat-q">{qortText(c.qort)}</span>}
    </>
  );
  return (
    <li>
      {to ? (
        <Link to={to} className="ch-stat">
          {inside}
        </Link>
      ) : list && c && (c.n > 0 || c.more === 'reading') ? (
        <button type="button" className="ch-stat" aria-haspopup="dialog" onClick={() => openStatList(list)}>
          {inside}
        </button>
      ) : (
        <div className="ch-stat">{inside}</div>
      )}
    </li>
  );
}

/** A channel's statistics, under the header of its page. Each number appears as soon as it is counted. */
export function ChannelStatsRow({ name }: { name: string }) {
  const { statsOf, refresh } = useChannelStats([name], 'page');
  // The numbers come in by themselves: the pull does not wait for them.
  usePullRefresh(async () => void refresh());
  const s = statsOf(name);
  // In the address, so that Back from a video opened in the list comes back to the list. Not while this
  // page only waits under a video.
  const asked = useRoute().query.get('list');
  const shown = useIsShown();
  const list = shown && isListKind(asked) ? asked : null;
  return (
    <section className="ch-stats" aria-label="Channel statistics">
      <ul className="ch-stats-grid">
        <Tile c={s.videos} icon={<Tv />} label="Videos" to={channelPath(name)} />
        <Tile c={s.likes} icon={<ThumbsUp />} label="Likes received" list="likes" />
        <Tile c={s.superlikes} icon={<Zap />} label={`Super\u00a0Likes received`} list="superlikes" />
        <Tile c={s.given} icon={<Zap />} label={`Super\u00a0Likes given`} list="given" />
        <Tile c={s.comments} icon={<MessageCircle />} label="Comments received" list="comments" />
        <Tile c={s.liked} icon={<ThumbsUp />} label="Videos liked" list="liked" />
        <Tile c={s.wrote} icon={<MessageCircle />} label="Comments written" list="wrote" />
        <Tile c={s.playlists} icon={<ListVideo />} label="Playlists" to={`${channelPath(name)}?tab=playlists`} />
      </ul>
      <div className="ch-stats-since">
        <CalendarDays />
        {s.first === undefined ? s.videos === null ? '–' : <Skeleton w={170} h="0.8em" /> : s.first ? `On Q-Tube since ${since.format(s.first)}` : 'No videos published yet'}
      </div>
      {list && <StatListDialog key={list} name={name} kind={list} count={s[list]} />}
    </section>
  );
}

const CARD = [
  { key: 'videos', label: 'Videos', icon: <Tv /> },
  { key: 'likes', label: 'Likes', icon: <ThumbsUp /> },
  { key: 'superlikes', label: 'Super Likes', icon: <Zap /> },
  { key: 'comments', label: 'Comments', icon: <MessageCircle /> },
] as const;

/** The word for this many: one video, one like. */
const wordFor = (label: string, c: Count | null | undefined) => (c?.n === 1 && !c.more ? label.slice(0, -1) : label);

/** What a channel received, on its card on Your channels. */
export function CardStats({ s }: { s: ChannelStats }) {
  return (
    <>
      <ul className="card-stats">
        {CARD.map(({ key, label, icon }) => (
          <li key={key}>
            {icon}
            <span className="card-stat-l">{wordFor(label, s[key])}</span>
            <b>
              <Figure c={s[key]} format={compact} w={24} />
            </b>
            {Boolean(s[key]?.qort) && <span className="card-stat-q">{s[key]!.qort! >= 10_000 ? `${compact(s[key]!.qort)} QORT` : qortText(s[key]!.qort!)}</span>}
          </li>
        ))}
      </ul>
      <p className="card-stats-last">{s.last === undefined ? s.videos === null ? '–' : <Skeleton w={110} h="0.8em" /> : s.last ? `Last video ${timeAgo(s.last)}` : 'No videos yet'}</p>
    </>
  );
}

/** All your channels together, in one line. */
export function StatsTotal({ all }: { all: ChannelStats[] }) {
  const total = (key: (typeof CARD)[number]['key']): Count | null | undefined => {
    const of = all.map((s) => s[key]);
    if (of.includes(undefined)) return undefined;
    const known = of.filter((c): c is Count => Boolean(c));
    if (!known.length) return null;
    return {
      n: known.reduce((a, c) => a + c.n, 0),
      qort: known.reduce((a, c) => a + (c.qort ?? 0), 0),
      more: known.some((c) => c.more === 'reading') ? 'reading' : known.length < of.length || known.some((c) => c.more) ? 'least' : undefined,
    };
  };
  const supers = total('superlikes');
  return (
    <p className="stats-total">
      <span>
        <b>{num(all.length)}</b> {all.length === 1 ? 'channel' : 'channels'}
      </span>
      {CARD.map(({ key, label }) => {
        const c = key === 'superlikes' ? supers : total(key);
        return (
          <span key={key}>
            <b>
              <Figure c={c} w={26} />
            </b>{' '}
            {key === 'superlikes' ? wordFor(label, c) : wordFor(label, c).toLowerCase()}
            {key === 'superlikes' && Boolean(supers?.qort) && ` (${qortText(supers!.qort!)})`}
          </span>
        );
      })}
    </p>
  );
}
