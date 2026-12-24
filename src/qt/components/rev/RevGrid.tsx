// Every Rev on a grid, as in Torq: a row for each person (or for each day of one channel), each Rev
// with when it was posted and how it was received, and after the last one the row's likes and replies,
// which unfold under it. On the Revs page, and over the Revs as they play. Picking one plays it; a
// right click or a finger held on one offers Like and Reply with the actions every Rev has.
import { Heart } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { compact, dateTime } from '../../lib/format';
import { REV_REPLY_EVENT, revAttr } from '../../lib/longPress';
import { revAgo, useRevs, type Rev } from '../../lib/rev';
import { useRevCounts } from '../../lib/revQueries';
import { countRevsFrom } from '../../lib/revSocial';
import type { Story } from '../../lib/revStories.ts';
import { channelPath, Link } from '../../lib/router';
import { Avatar } from '../ui';
import { RevFace } from './RevFace';
import { RepliesIcon } from './RevRail';
import { RevRowPanel } from './RevRowPanel';
import '../../styles/rev-overview.css';

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
/** "2 h ago", or "just now". */
const since = (t: number) => {
  const ago = revAgo(t);
  return ago === 'now' ? 'just now' : `${ago} ago`;
};
const dayOf = (t: number) =>
  new Date(t).toLocaleDateString('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
const timeOf = (t: number) =>
  new Date(t).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });

/** What scrolls the grid. */
const scrollerOf = (el: Element) => el.closest('.rg-scroll, .page-scroll');

/** Near the part of the grid on screen, from then on. */
function useNear(el: Element | null): boolean {
  const [near, setNear] = useState(
    () => typeof IntersectionObserver !== 'function'
  );
  useEffect(() => {
    if (!el || near) return;
    const io = new IntersectionObserver(
      (all) => {
        if (all.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: scrollerOf(el), rootMargin: '600px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [el, near]);
  return near;
}

const RevTile = memo(function RevTile({
  rev,
  heading,
  at,
  of,
  days,
  unseen,
  playing,
  linked,
  onPick,
}: {
  rev: Rev;
  /** Its row's: a name, or a day. */
  heading: string;
  /** Its place in the row, of so many. */
  at: number;
  of: number;
  days: boolean;
  unseen: boolean;
  playing: boolean;
  linked: boolean;
  onPick: (id: string) => void;
}) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const near = useNear(el);
  const counts = useRevCounts(rev);
  const likes = counts?.likes ?? null;
  const replies = counts?.replies ?? null;
  const said = [
    likes !== null && plural(likes, 'like', 'likes'),
    replies !== null && plural(replies, 'reply', 'replies'),
  ].filter((s) => s !== false);
  return (
    <button
      ref={setEl}
      type="button"
      className="rg-tile"
      data-rev={rev.identifier}
      data-video={revAttr(rev.name, rev.identifier)}
      data-unseen={(unseen && !playing) || undefined}
      data-playing={playing || undefined}
      data-linked={linked || undefined}
      data-tip={[rev.created && dateTime(rev.created), ...said]
        .filter(Boolean)
        .join(' · ')}
      aria-label={[`${heading}, Rev ${at} of ${of}`, ...said].join(', ')}
      aria-current={playing || undefined}
      onClick={() => onPick(rev.identifier)}
    >
      <RevFace rev={rev} near={near} />
      <span className="rg-foot" aria-hidden>
        {rev.created > 0 && (
          <span className="rg-age">
            {days ? timeOf(rev.created) : revAgo(rev.created)}
          </span>
        )}
        {likes ? (
          <span className="rg-n">
            <Heart data-on={counts?.liked || undefined} />
            {compact(likes)}
          </span>
        ) : null}
        {replies ? (
          <span className="rg-n">
            <RepliesIcon />
            {compact(replies)}
          </span>
        ) : null}
      </span>
      {playing && (
        <span className="rg-now" aria-hidden>
          Playing
        </span>
      )}
    </button>
  );
});

const RevGridRow = memo(function RevGridRow({
  row,
  days,
  current,
  ask,
  onPick,
}: {
  row: Story<Rev>;
  days: boolean;
  /** The Rev playing, when it is in this row. */
  current: string | null;
  ask: { id: string } | null;
  onPick: (id: string) => void;
}) {
  const { revs, name } = row;
  const seen = useRevs((s) => s.seen);
  // The Rev whose replies are read or written below the row.
  const [linked, setLinked] = useState<string | null>(null);
  const newest = Math.max(...revs.map((r) => r.created));
  const heading = days ? dayOf(revs[0].created) : name;
  const labelOf = (r: Rev) => (days ? timeOf(r.created) : revAgo(r.created));
  return (
    <section className="rg-row" aria-label={heading}>
      <h3 className="rg-head">
        {days ? (
          <span className="rg-day">{heading}</span>
        ) : (
          <Link
            to={channelPath(name)}
            className="rg-who"
            data-tip={`Open ${name}’s channel`}
          >
            <Avatar name={name} size={26} ring={false} />
            <span>{name}</span>
          </Link>
        )}
        <span className="rg-meta">{revs.length}</span>
        {!days && newest > 0 && (
          <span className="rg-meta" title={dateTime(newest)}>
            · {revs.length > 1 && 'newest '}
            {since(newest)}
          </span>
        )}
      </h3>
      <div className="rg-tiles">
        {revs.map((r, i) => (
          <RevTile
            key={r.identifier}
            rev={r}
            heading={heading}
            at={i + 1}
            of={revs.length}
            days={days}
            unseen={!seen[r.identifier]}
            playing={r.identifier === current}
            linked={r.identifier === linked}
            onPick={onPick}
          />
        ))}
        <RevRowPanel
          rowKey={row.key}
          revs={revs}
          labelOf={labelOf}
          ask={ask}
          onPick={onPick}
          onLink={setLinked}
        />
      </div>
    </section>
  );
});

export function RevGrid({
  rows,
  days = false,
  current = null,
  onPick,
}: {
  /** A row each: a person's Revs, or a day's. */
  rows: readonly Story<Rev>[];
  days?: boolean;
  /** The Rev playing. */
  current?: string | null;
  onPick: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [ask, setAsk] = useState<{ row: string; id: string } | null>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });
  const onTile = useCallback((id: string) => pick.current(id), []);

  // Older Revs than the week's show with their counts too.
  const first = useMemo(
    () =>
      Math.min(
        ...rows.flatMap((r) => r.revs.map((one) => one.created || Infinity))
      ),
    [rows]
  );
  useEffect(() => {
    if (Number.isFinite(first)) countRevsFrom(first);
  }, [first]);

  // The words over a Rev are drawn on its 1080 px wide stage: how small that is in a tile. All tiles
  // are as wide.
  const any = rows.length > 0;
  useLayoutEffect(() => {
    const el = root.current;
    const tile = el?.querySelector<HTMLElement>('.rg-tile');
    if (!el || !tile) return;
    const measure = () =>
      el.style.setProperty('--rg-scale', String(tile.offsetWidth / 1080));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [any]);

  // Reply, from a Rev's menu: its row's replies unfold, aimed at it.
  const rowsNow = useRef(rows);
  useEffect(() => {
    rowsNow.current = rows;
  });
  useEffect(() => {
    const el = root.current;
    const onAsk = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const row = rowsNow.current.find((r) =>
        r.revs.some((one) => one.identifier === id)
      );
      if (!row) return;
      e.preventDefault();
      setAsk({ row: row.key, id });
    };
    el?.addEventListener(REV_REPLY_EVENT, onAsk);
    return () => el?.removeEventListener(REV_REPLY_EVENT, onAsk);
  }, []);

  return (
    <div ref={root} className="rg">
      {rows.map((row) => (
        <RevGridRow
          key={row.key}
          row={row}
          days={days}
          current={
            row.revs.some((r) => r.identifier === current) ? current : null
          }
          ask={ask?.row === row.key ? ask : null}
          onPick={onTile}
        />
      ))}
    </div>
  );
}

/** Still tiles while the Revs are listed and made ready. */
export function RevGridWait({ rows = 2 }: { rows?: number }) {
  return (
    <div className="rg" role="status" aria-label="Loading Revs">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rg-row" aria-hidden>
          <div className="rg-head">
            <span className="skeleton rg-wait-face" />
            <span className="skeleton rg-wait-name" />
          </div>
          <div className="rg-tiles">
            {Array.from({ length: 6 - i * 2 }, (_, k) => (
              <span key={k} className="rg-tile">
                <span className="rg-face" data-wait="" />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
