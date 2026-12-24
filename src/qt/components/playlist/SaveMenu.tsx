// "Save to…" for one video: Watch later, your lists on this device, and your published playlists
// (each tick publishes that playlist again with the video added or taken out). A popover beside
// the button on computers, a sheet from the bottom on phones. Loaded on demand.
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Clock, ListPlus, ListVideo, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { HOST } from '../../lib/core';
import { qort } from '../../lib/format';
import { hostTop } from '../../lib/hostBars';
import { unitFee } from '../../lib/publishVideo';
import { useMyPlaylists, useSavedLists, useSession, useToggleSaved } from '../../lib/queries';
import { WATCH_LATER } from '../../lib/service';
import { useLayer } from '../../lib/store';
import type { PlaylistCard } from '../../lib/types';
import { Modal, Skeleton, Spinner, useLayerRoot } from '../ui';
import { useVisible } from '../VideoCard';
import { openPlaylistEditor } from './actions';
import { listsVideo, setInPlaylist, usePlaylistContents, useRunningChange } from './changes';
import { LoadError } from './LoadError';
import '../../styles/playlist.css';

export interface SaveTarget {
  name: string;
  identifier: string;
  metadataId: string;
  title: string;
  created?: number | null;
}

export interface SaveMenuProps {
  video: SaveTarget;
  /** The button it opened from (the popover sits beside it; focus goes back to it). */
  anchor: HTMLElement;
  onClose(): void;
}

const PHONE = '(max-width: 760px)';
/** Playlists listed before "Show all". */
const FIRST = 8;

function Check({ checked, busy }: { checked: boolean; busy?: boolean }) {
  return busy ? <Spinner /> : <input type="checkbox" className="check" checked={checked} readOnly tabIndex={-1} aria-hidden="true" />;
}

function Row({ ref, checked, busy, disabled, onToggle, icon, children, sub }: { ref?: Ref<HTMLButtonElement>; checked: boolean; busy?: boolean; disabled?: boolean; onToggle(): void; icon?: ReactNode; children: ReactNode; sub?: ReactNode }) {
  return (
    <button ref={ref} type="button" role="menuitemcheckbox" aria-checked={checked} className={clsx('menu-item', 'svm-row', checked && 'on')} disabled={disabled || busy} aria-busy={busy || undefined} onClick={onToggle}>
      <Check checked={checked} busy={busy} />
      {icon}
      <span className="grow svm-label">
        <span className="truncate">{children}</span>
        {sub && <span className="faint truncate svm-sub">{sub}</span>}
      </span>
    </button>
  );
}

/**
 * One of your playlists, with whether it lists the video (read once the row is in view). It can be
 * ticked before that: the tick reads the playlist again, and publishes nothing when the video is already in.
 */
function PlaylistRow({ p, video, showOwner }: { p: PlaylistCard; video: SaveTarget; showOwner: boolean }) {
  const [ref, visible] = useVisible<HTMLButtonElement>('0px');
  const now = usePlaylistContents(p, visible).data;
  const change = useRunningChange(p, video);
  const listed = change.to ?? listsVideo(now, video);
  const title = now?.title || p.title;
  // The count tells apart playlists with the same title (one per season, say).
  const count = now && !now.removed ? `${now.videos.length} video${now.videos.length === 1 ? '' : 's'}` : null;
  const sub = [showOwner ? p.name : null, now?.removed ? 'Deleted' : count, change.others ? 'publishing another change' : null].filter(Boolean).join(' · ');
  return (
    <Row ref={ref} checked={listed} busy={change.to !== undefined} disabled={now?.removed} onToggle={() => void setInPlaylist({ name: p.name, identifier: p.identifier, title }, video, !listed)} icon={<ListVideo />} sub={sub || undefined}>
      {title}
    </Row>
  );
}

function Content({ video, onClose }: { video: SaveTarget; onClose(): void }) {
  const session = useSession();
  const saved = useSavedLists();
  const toggle = useToggleSaved();
  const mine = useMyPlaylists(Boolean(session));
  const fee = useQuery({ queryKey: ['unit-fee'], queryFn: unitFee, staleTime: 30 * 60_000 }).data ?? 0.01;
  const [filter, setFilter] = useState('');
  const [all, setAll] = useState(false);
  const key = (p: { name: string; identifier: string }) => `${p.name.toLowerCase()}/${p.identifier}`;
  const has = (videos: { name: string; metadataId: string }[]) => videos.some((v) => v.name === video.name && v.metadataId === video.metadataId);
  const lib = saved.data ?? [];
  const pls = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (mine.data ?? []).filter((p) => !f || p.title.toLowerCase().includes(f) || p.name.toLowerCase().includes(f));
  }, [mine.data, filter]);
  const shown = all || filter ? pls : pls.slice(0, FIRST);
  const owners = new Set((mine.data ?? []).map((p) => p.name.toLowerCase())).size;

  const setList = (listId: string, on: boolean) => toggle.mutate({ listId, video: { name: video.name, identifier: video.identifier, metadataId: video.metadataId, title: video.title, created: video.created }, on });

  return (
    <div className="svm">
      <div className="svm-group" role="group" aria-label="On this device">
        {saved.isLoading ? (
          <Skeletons n={1} />
        ) : (
          <>
            <Row checked={has(lib.find((l) => l.id === WATCH_LATER)?.videos ?? [])} onToggle={() => setList(WATCH_LATER, !has(lib.find((l) => l.id === WATCH_LATER)?.videos ?? []))} icon={<Clock />}>
              Watch later
            </Row>
            {lib
              .filter((l) => l.id !== WATCH_LATER)
              .map((l) => (
                <Row key={l.id} checked={has(l.videos)} onToggle={() => setList(l.id, !has(l.videos))} icon={<ListVideo />}>
                  {l.title}
                </Row>
              ))}
          </>
        )}
      </div>
      <div className="menu-sep" />
      <div className="svm-head">Your playlists</div>
      {session && <div className="faint svm-fee">Each change publishes the playlist · {qort(fee, 2)}</div>}
      {!session ? (
        <p className="faint svm-note">Sign in with {HOST} to add videos to your playlists.</p>
      ) : mine.isLoading ? (
        <Skeletons n={3} />
      ) : mine.isError && !mine.data ? (
        <div className="svm-error">
          <LoadError what="Your playlists could not be loaded." error={mine.error} retry={() => void mine.refetch()} />
        </div>
      ) : !mine.data?.length ? (
        <p className="faint svm-note">You have no published playlists yet.</p>
      ) : (
        <div className="svm-group svm-scroll" role="group" aria-label="Your playlists">
          {(mine.data.length > FIRST || filter) && (
            <div className="input-wrap svm-filter">
              <Search />
              <input className="input" placeholder={`Filter ${mine.data.length} playlists…`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter your playlists" />
            </div>
          )}
          {shown.map((p) => (
            <PlaylistRow key={key(p)} p={p} video={video} showOwner={owners > 1} />
          ))}
          {!shown.length && <p className="faint svm-note">No playlist matches.</p>}
          {!all && !filter && pls.length > FIRST && (
            <button type="button" className="menu-item svm-more" onClick={() => setAll(true)}>
              <span className="grow">Show all {pls.length}</span>
            </button>
          )}
        </div>
      )}
      <div className="menu-sep" />
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        disabled={!session}
        onClick={() => {
          onClose();
          openPlaylistEditor({ mode: 'new', addVideo: { name: video.name, metadataId: video.metadataId } });
        }}
      >
        <ListPlus />
        <span className="grow">New playlist…</span>
      </button>
    </div>
  );
}

function Skeletons({ n }: { n: number }) {
  return (
    <div className="col gap-6 svm-skel" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <Skeleton key={i} h={30} r={9} />
      ))}
    </div>
  );
}

/** The popover (computers) or sheet (phones). */
export default function SaveMenu({ video, anchor, onClose }: SaveMenuProps) {
  const [phone] = useState(() => matchMedia(PHONE).matches);
  const root = useLayerRoot();
  const boxRef = useRef<HTMLDivElement>(null);
  const tallest = useRef(0);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [tick, setTick] = useState(0);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const close = () => {
    anchor.focus({ preventScroll: true });
    onClose();
  };
  useLayer(!phone, close);

  // Placed under the button, or above it when there is more room there; kept beside it on scroll.
  useLayoutEffect(() => {
    if (phone) return;
    const a = anchor.getBoundingClientRect();
    const el = boxRef.current;
    if (!el) return;
    // Layout size, not getBoundingClientRect: the pop-in animation scales the menu while it opens.
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    // The side is picked for the tallest the menu has been: a filter that shrinks the list does not flip it.
    tallest.current = Math.max(tallest.current, h);
    const below = window.innerHeight - a.bottom - 8;
    const edge = 8 + hostTop();
    const above = a.top - edge;
    const up = below < tallest.current + 8 && above > below;
    const top = up ? Math.max(edge, a.top - 8 - h) : Math.min(a.bottom + 8, Math.max(edge, window.innerHeight - h - 8));
    // By the button's right edge, or by its left one where that would cover the side panel.
    const page = document.querySelector('.main')?.getBoundingClientRect().left ?? 0;
    const wish = a.right - w < page + 8 ? a.left : a.right - w;
    const left = Math.min(Math.max(8, wish), window.innerWidth - w - 8);
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  }, [phone, anchor, tick]);

  useEffect(() => {
    if (phone) return;
    const width = window.innerWidth;
    let raf = 0;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!boxRef.current?.contains(t) && !anchor.contains(t)) onCloseRef.current();
    };
    const follow = (e: Event) => {
      if (e.type === 'scroll' && boxRef.current?.contains(e.target as Node)) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = anchor.getBoundingClientRect();
        if (!anchor.isConnected || window.innerWidth !== width || a.bottom < 0 || a.top > window.innerHeight) onCloseRef.current();
        else setTick((n) => n + 1);
      });
    };
    // A size change of the list (playlists arriving) places it again.
    const ro = new ResizeObserver(() => setTick((n) => n + 1));
    if (boxRef.current) ro.observe(boxRef.current);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [phone, anchor]);

  // Focus moves into the menu once it is placed (the first placement only).
  const placed = pos !== null;
  useEffect(() => {
    if (!phone && placed) boxRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [phone, placed]);

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') return close();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(boxRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1].focus({ preventScroll: true });
  };

  // Clicks inside must not reach the card or link the button sits in (React passes them up through the portal).
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  if (phone)
    return (
      <div onClick={stop} onPointerDown={stop}>
        <Modal open onClose={onClose} title="Save to…" icon={<ListPlus />}>
          <Content video={video} onClose={onClose} />
        </Modal>
      </div>
    );
  return createPortal(
    <div
      ref={boxRef}
      className="menu floating svm-pop"
      role="menu"
      aria-label={`Save “${video.title}” to`}
      onKeyDown={onKey}
      onClick={stop}
      onPointerDown={stop}
      onMouseDown={stop}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}
    >
      <div className="svm-title">Save to…</div>
      <Content video={video} onClose={onClose} />
    </div>,
    root,
  );
}
