import { ChevronLeft, ChevronRight, Info, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChecked, useHold } from '../lib/gone';
import { qortShort, superlikeSummary, timeAgo } from '../lib/format';
import { scrollMotion } from '../lib/motion';
import { useLikersCard } from '../lib/likers';
import {
  useCard,
  useRecentSuperlikes,
  useSuperlikeGroups,
  type SuperlikeGroup,
} from '../lib/queries';
import { Link, watchPath } from '../lib/router';
import { useFirstInView, useRowSpot } from '../lib/rowSpot';
import { markTransition } from '../lib/transitions';
import { LikersCard, LikersSheet } from './Likers';
import { ShelfLink } from './ShelfLink';
import { Avatar, IconButton, Skeleton } from './ui';
import { Thumb, useVisible } from './VideoCard';

/** Most videos shown in the strip. */
const MAX_CARDS = 12;

/** "Ann", "Ann and Bob", "Ann, Bob and 3 more" */
function supporters(names: string[]): string {
  const unique = [...new Set(names)];
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} more`;
}

/** Videos people paid to Super Like lately, one card per video. A card shows once a payment checks out. */
export function SuperlikeStrip() {
  const { data: rows, isLoading } = useRecentSuperlikes(true);
  const { groups, pending } = useSuperlikeGroups(rows);
  const [explain, setExplain] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  const measure = () => {
    const el = track.current;
    if (!el) return;
    setEdges({
      start: el.scrollLeft < 8,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8,
    });
  };
  const shown = groups.slice(0, MAX_CARDS);
  useEffect(measure, [shown.length]);
  // A Super Liked video its publisher deleted since is asked about before the strip shows.
  const videos = useMemo(() => shown.map((g) => g.video), [shown]);
  const checked = useChecked(shown.length ? videos : undefined, 8);
  const waiting = isLoading || (pending && !shown.length) || (shown.length > 0 && !checked);
  // Back on Home: the row opens where it was scrolled sideways.
  const spot = useRowSpot('/superlikes', track, waiting ? 0 : shown.length);
  useFirstInView(track, waiting ? '' : (shown[0]?.key ?? ''), edges.start);
  if (!waiting && !shown.length) return null;

  const scroll = (dir: number) => {
    spot.leave();
    track.current?.scrollBy({
      left: dir * track.current.clientWidth * 0.85,
      behavior: scrollMotion(),
    });
  };
  return (
    <section className="shelf sl-section" aria-label="Super Likes">
      <div className="shelf-head sl-head">
        <span className="sl-head-icon" aria-hidden>
          <Zap />
        </span>
        <div className="sl-head-text">
          <h2>
            <ShelfLink to="/superlikes">Super Likes</ShelfLink>
          </h2>
          <span className="sl-head-sub">
            {shown.length
              ? superlikeSummary(groups)
              : 'Videos viewers tipped with QORT'}
          </span>
        </div>
        <span className="grow" />
        <IconButton
          label="What is a Super Like?"
          size="sm"
          active={explain}
          aria-expanded={explain}
          onClick={() => setExplain((v) => !v)}
        >
          <Info />
        </IconButton>
        <span className="sl-arrows">
          <IconButton
            label="Back"
            size="sm"
            disabled={edges.start}
            onClick={() => scroll(-1)}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            label="Forward"
            size="sm"
            disabled={edges.end}
            onClick={() => scroll(1)}
          >
            <ChevronRight />
          </IconButton>
        </span>
      </div>
      {explain && <SuperlikeExplain />}
      <div
        className="sl-strip"
        ref={track}
        onScroll={() => {
          measure();
          spot.onScroll();
        }}
        onPointerDown={spot.leave}
        onWheel={spot.leave}
      >
        {waiting ? (
          <SuperlikeSkeletons count={4} />
        ) : (
          shown.map((g) => <SuperlikeCard key={g.key} group={g} />)
        )}
      </div>
    </section>
  );
}

/** What a Super Like is (the strip's and the page's Info button). */
export function SuperlikeExplain() {
  return (
    <p className="sl-explain">
      A Super Like is a tip in QORT that goes straight to the creator, with
      an optional message that shows above the comments. Only Super Likes
      whose payment checks out on the chain are shown. To send one, open a
      video and tap <b>Super Like</b>.
    </p>
  );
}

/** Cards standing in while the Super Likes are read and checked. */
export function SuperlikeSkeletons({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="sl-card sl-card-skeleton" aria-hidden>
          <Skeleton h="auto" r={0} className="sl-thumb-skeleton" />
          <div className="sl-body">
            <Skeleton h={14} w="90%" />
            <Skeleton h={12} w="50%" />
          </div>
        </div>
      ))}
    </>
  );
}

/** One video's Super Likes: who tipped, how much, and the latest message. */
export function SuperlikeCard({ group }: { group: SuperlikeGroup }) {
  const [ref, visible] = useVisible<HTMLAnchorElement>();
  const { video, likes, total } = group;
  // A Super Like stays listed when its video is deleted: the video is asked about first.
  const held = useHold(video.name, video.metadataId, visible);
  const { data: card } = useCard(video.name, video.metadataId, visible, true);
  const latest = likes[0];
  const said = likes.find((l) => l.comment.trim());
  const faces = [
    ...new Map(likes.map((l) => [l.name.toLowerCase(), l.name])).values(),
  ].slice(0, 3);
  const title = card?.title || 'Video';
  const from = supporters(likes.map((l) => l.name));
  // Who they are: beside the amount, the count and the faces when the mouse is on them, or from the
  // keyboard with Arrow Down. A tap on them opens the list, one anywhere else the video.
  const list = useLikersCard(true);
  const [sheet, setSheet] = useState(false);
  const tapped = useRef(false);
  const { anchorProps } = list;
  const spot = {
    ...anchorProps,
    onPointerDown: (e: React.PointerEvent) => {
      tapped.current = e.pointerType !== 'mouse';
      anchorProps.onPointerDown(e);
    },
    onClick: (e: React.MouseEvent) => {
      if (!tapped.current) return;
      e.preventDefault();
      e.stopPropagation();
      list.press();
      setSheet(true);
    },
  };
  const who = { gifts: likes, icon: <Zap className="likers-zap" /> };
  return (
    <Link
      ref={ref}
      to={watchPath(video.name, video.metadataId)}
      className="sl-card"
      aria-label={`${title}, by ${video.name}: ${qortShort(total)} in Super Likes from ${from}`}
      aria-keyshortcuts="ArrowDown"
      onClick={(e) => markTransition(e.currentTarget.querySelector('.vthumb'))}
      onKeyDown={anchorProps.onKeyDown}
    >
      <div className="sl-thumb">
        <Thumb
          name={video.name}
          metadataId={video.metadataId}
          durationSec={card?.duration}
          visible={visible && !held}
          hoverable
          extracts={card?.extracts ?? 0}
        />
        <span className="sl-badge sl-spot" {...spot}>
          <Zap />
          {qortShort(total)}
        </span>
        {likes.length > 1 && (
          <span className="sl-count sl-spot" {...spot}>
            {likes.length} Super Likes
          </span>
        )}
      </div>
      <div className="sl-body">
        <div className="sl-title clamp-2" title={title}>
          {card && !held ? title : <Skeleton className={visible ? undefined : 'still'} h={14} w="85%" />}
        </div>
        <div className="sl-channel truncate">{video.name}</div>
        <div className="sl-from sl-spot" {...spot}>
          <span className="sl-faces">
            {faces.map((n) => (
              <Avatar key={n} name={n} size={22} />
            ))}
          </span>
          <span className="truncate">
            <b>{from}</b> ·{' '}
            {timeAgo(latest.created)}
          </span>
        </div>
        {said && <q className="sl-quote clamp-2">{said.comment.trim()}</q>}
      </div>
      <LikersCard card={list} {...who} />
      {sheet && <LikersSheet {...who} onClose={() => setSheet(false)} />}
    </Link>
  );
}
