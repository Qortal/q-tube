import clsx from 'clsx';
import { Check, Clock, Film } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { duration } from '../lib/format';
import { useHold, useIsGone } from '../lib/gone';
import { prefetchVideo, useCard, useExtracts, usePoster, useWatched, useWatchLater } from '../lib/queries';
import { useRevRing } from '../lib/rev';
import { channelPath, Link, navigate, watchPath } from '../lib/router';
import { markTransition } from '../lib/transitions';
import { Ago } from './Ago';
import { CommentCount } from './CommentCount';
import { LikeCount } from './LikeCount';
import { SaveMenuLazy } from './playlist/lazy';
import { Avatar, Skeleton } from './ui';

export interface CardInput {
  name: string;
  identifier: string;
  metadataId: string;
  title: string;
  created?: number | null;
  /** When the video was published, for a row that does not show it. */
  published?: number | null;
}

/** True once the element has come near the screen (stays true). */
export function useVisible<T extends Element>(margin = '400px'): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, margin]);
  return [ref, visible];
}

/**
 * Thumbnail with lazy poster, hover-preview frames, duration badge and how far you got. A vertical
 * poster (taller than wide) is shown whole over a blurred copy of itself (`.portrait`). How far you
 * got: `progress` where the list knows it (History, Continue watching; 0 for no bar), otherwise
 * from your watch history; a video you finished has a full bar and a dimmer picture (`.done`).
 */
export function Thumb({ name, metadataId, durationSec, visible, hoverable = true, progress, extracts = 0, saveable }: { name: string; metadataId: string; durationSec?: number | null; visible: boolean; hoverable?: boolean; progress?: number; extracts?: number; saveable?: CardInput & { created?: number | null } }) {
  const { data: src, isFetched } = usePoster(name, metadataId, visible);
  const [loaded, setLoaded] = useState(false);
  // The poster found to be taller than wide (kept per URL, so a new poster is measured again).
  const [portraitSrc, setPortraitSrc] = useState<string | null>(null);
  const portrait = Boolean(src) && portraitSrc === src;
  const [hovering, setHovering] = useState(false);
  const [frame, setFrame] = useState(-1);
  const frames = useExtracts(name, metadataId, hovering && hoverable && extracts > 0);
  const delay = useRef<number | null>(null);
  const watched = useWatched(name, metadataId, progress === undefined);
  const shownProgress = progress ?? watched;

  useEffect(() => {
    const list = frames.data ?? [];
    if (!hovering || list.length < 2) return setFrame(-1);
    let i = 0;
    setFrame(0);
    const t = window.setInterval(() => {
      i = (i + 1) % list.length;
      setFrame(i);
    }, 650);
    return () => clearInterval(t);
  }, [hovering, frames.data]);
  useEffect(() => () => void (delay.current && clearTimeout(delay.current)), []);

  const failed = isFetched && !src;
  const list = frames.data ?? [];
  return (
    <div
      className={clsx('vthumb', portrait && 'portrait', shownProgress === 1 && 'done')}
      onMouseEnter={() => {
        if (!hoverable) return;
        delay.current = window.setTimeout(() => setHovering(true), 350);
      }}
      onMouseLeave={() => {
        if (delay.current) clearTimeout(delay.current);
        setHovering(false);
      }}
    >
      {!loaded && !failed && <Skeleton className={visible ? undefined : 'still'} h="100%" r={0} style={{ position: 'absolute', inset: 0 }} />}
      {src && portrait && <img src={src} alt="" className="poster-fill" aria-hidden="true" decoding="async" draggable={false} />}
      {src && (
        <img
          src={src}
          alt=""
          className={clsx('poster', !loaded && 'loading')}
          onLoad={(e) => {
            const img = e.currentTarget;
            setPortraitSrc(img.naturalHeight > img.naturalWidth ? src : null);
            setLoaded(true);
          }}
          decoding="async"
          draggable={false}
        />
      )}
      {failed && (
        <div className="fallback">
          <Film />
        </div>
      )}
      {frame >= 0 && list.map((u, n) => <img key={n} src={u} alt="" className={clsx('frame', frame === n && 'show')} draggable={false} />)}
      {hoverable && list.length > 1 && hovering && (
        <div className="hover-bar">
          {list.map((_, n) => (
            <i key={n} className={frame === n ? 'on' : undefined} />
          ))}
        </div>
      )}
      {saveable && <SaveButton v={saveable} />}
      {durationSec ? <span className="duration">{duration(durationSec)}</span> : null}
      {shownProgress != null && shownProgress > 0 && (
        <div className="watched">
          <i style={{ width: `${Math.min(100, shownProgress * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

/** Save, right on the thumbnail: opens "Save to…" (Watch later, your lists, your playlists). */
function SaveButton({ v }: { v: CardInput & { created?: number | null } }) {
  const { data: later } = useWatchLater();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const saved = Boolean(later?.some((x) => x.name === v.name && x.metadataId === v.metadataId));
  return (
    <>
      <button
        className={clsx('thumb-save', (saved || anchor) && 'on')}
        aria-label={saved ? 'Saved to Watch later. Save to…' : 'Save to…'}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        data-tip={anchor ? undefined : saved ? 'Saved · Save to…' : 'Save to…'}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          setAnchor((a) => (a ? null : el));
        }}
      >
        {saved ? <Check /> : <Clock />}
      </button>
      {anchor && <SaveMenuLazy video={{ name: v.name, identifier: v.identifier, metadataId: v.metadataId, title: v.title, created: v.created }} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}

/** The channel's name on a card. Where a press on the picture plays their Revs, the name opens the channel. */
function CardChannel({ name }: { name: string }) {
  const ring = useRevRing(name);
  if (!ring) return <span className="truncate">{name}</span>;
  return (
    <span
      className="truncate vname"
      role="link"
      tabIndex={-1}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigate(channelPath(name));
      }}
    >
      {name}
    </span>
  );
}

/**
 * A video's card. `check`: it is of a list made on this device (history, saved lists, Trending's
 * week), which no search answer brought: near the screen it asks whether its publisher deleted it,
 * and shows its picture and title once that is answered (at most a moment).
 */
export const VideoCard = memo(function VideoCard({ v, showChannel = true, delay = 0, progress, onClick, check = false }: { v: CardInput; showChannel?: boolean; delay?: number; progress?: number; onClick?: () => void; check?: boolean }) {
  const [ref, visible] = useVisible<HTMLAnchorElement>();
  const held = useHold(v.name, v.metadataId, visible && check);
  const { data: card } = useCard(v.name, v.metadataId, visible, check);
  const hoverTimer = useRef<number | null>(null);
  // Deleted by its publisher: lists leave it out, and a card never shows it.
  const gone = useIsGone(v.name, v.metadataId);
  const title = card?.title || v.title;
  if (gone) return null;
  // (No link yet: it may lead to a video that was deleted.)
  if (held)
    return (
      <div ref={ref as unknown as React.Ref<HTMLDivElement>} className="vcard" aria-busy="true" style={{ cursor: 'default' }}>
        <div className="vthumb">
          <Skeleton h="100%" r={0} style={{ position: 'absolute', inset: 0 }} />
        </div>
        <div className="vmeta">
          {showChannel && <Skeleton w={36} h={36} r={18} />}
          <div className="grow col gap-8">
            <Skeleton h={13} />
            <Skeleton w="60%" h={11} />
          </div>
        </div>
      </div>
    );
  return (
    <Link
      ref={ref}
      to={watchPath(v.name, v.metadataId)}
      className="vcard"
      style={{ animationDelay: `${Math.min(delay, 12) * 25}ms` }}
      onMouseEnter={() => (hoverTimer.current = window.setTimeout(() => prefetchVideo(v.name, v.identifier), 160))}
      onMouseLeave={() => hoverTimer.current && clearTimeout(hoverTimer.current)}
      onClick={(e) => {
        onClick?.();
        markTransition(e.currentTarget.querySelector('.vthumb'));
      }}
    >
      <Thumb name={v.name} metadataId={v.metadataId} durationSec={card?.duration} visible={visible} progress={progress} extracts={card?.extracts} saveable={v} />
      <div className="vmeta">
        {showChannel && (
          <span
            className="vavatar"
            role="link"
            tabIndex={-1}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              navigate(channelPath(v.name));
            }}
          >
            <Avatar name={v.name} size={36} ring="tap" />
          </span>
        )}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="vtitle clamp-2" title={title}>
            {title}
          </div>
          <div className="vsub">
            {showChannel && <CardChannel name={v.name} />}
            {v.created ? (
              <span className={showChannel ? 'dot' : undefined}>
                <Ago at={v.created} />
                <LikeCount v={v} sep />
                <CommentCount v={v} sep />
              </span>
            ) : (
              // No date (the Library's rows): both counts on a line of their own.
              <span>
                <LikeCount v={{ name: v.name, metadataId: v.metadataId, created: v.published }} />
                <CommentCount v={{ name: v.name, metadataId: v.metadataId, created: v.published }} />
              </span>
            )}
          </div>
        </div>
        {/* Under the channel's picture (like-count.css); the list views, which hide the picture, show the one after the date. */}
        {showChannel && <LikeCount v={{ name: v.name, metadataId: v.metadataId, created: v.created || v.published }} />}
      </div>
    </Link>
  );
});

export function VideoGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="video-grid">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="vcard" style={{ cursor: 'default' }}>
          <Skeleton style={{ aspectRatio: '16/9', height: 'auto' }} r={14} />
          <div className="vmeta">
            <Skeleton w={36} h={36} r={18} />
            <div className="grow col gap-8">
              <Skeleton h={13} />
              <Skeleton w="60%" h={11} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
