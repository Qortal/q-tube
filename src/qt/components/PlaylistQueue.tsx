// A playlist on the Watch page (its own chunk, loaded with the first playlist): the play order
// (shuffle, loop), the header (picture, title, channel, count, length, description and the
// buttons), the queue (seasons, "S1 · E3"), the phone bar, the end card and the skip notice.
// The URL holds the state (?i=<entry>&shuffle=<seed>&loop=1): `i` is always the entry's place in
// the playlist itself, so links and Back keep working while shuffled.
import { videoAttr } from '../lib/longPress';
import clsx from 'clsx';
import { ChevronDown, ChevronUp, ListVideo, Pencil, Play, Repeat, RotateCcw, Share2, Shuffle, SkipForward, Tv } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { duration } from '../lib/format';
import { useHold, useKeep } from '../lib/gone';
import { listedPlace, shownOrder } from '../lib/playlistOrder.ts';
import { goOnTo } from '../lib/startPlace.ts';
import { useCard, useHistory, usePlaceState } from '../lib/queries';
import { copyAndSay } from '../lib/clipboard';
import { channelPath, Link, navigate, playlistPath, setQuery, useRoute } from '../lib/router';
import { videoKey } from '../lib/recommend';
import { isMine } from '../lib/service';
import { toast, useUi, writingOnPage } from '../lib/store';
import { useRunsPast } from '../lib/useRunsPast';
import type { HistoryEntry, Playlist, PlaylistItem } from '../lib/types';
import { WatchPage } from '../pages/Watch';
import { CommentCount } from './CommentCount';
import { LikeCount } from './LikeCount';
import { Avatar, Button, Switch } from './ui';
import { Thumb, useVisible } from './VideoCard';
import '../styles/upnext.css';

// ---------------------------------------------------------------- a playlist's play order

const AUTOPLAY_KEY = 'qt.playlist.autoplay';
const readAutoplay = () => {
  try {
    return localStorage.getItem(AUTOPLAY_KEY) !== 'off';
  } catch {
    return true;
  }
};

export interface PlaylistNav {
  pl: Playlist;
  /** The playing entry's place in `pl` (as it plays: the listed place is in links). */
  index: number;
  /** The play order (entry places) and the playing entry's place in it. */
  order: number[];
  pos: number;
  /**
   * The play order without the entries their publishers deleted (the open one stays), as the queue
   * shows it, and the open entry's place in it: what "3/17" counts.
   */
  shown: number[];
  at: number;
  shuffle: string | null;
  loop: boolean;
  /** The entry that plays after this one (loop included); null at the end. */
  next: number | null;
  prev: number | null;
  /** The playlist's own Autoplay (on unless turned off; Settings' "Autoplay next" is not read). */
  autoplay: boolean;
  setAutoplay(v: boolean): void;
  /** The link of entry `i`, keeping shuffle and loop. */
  pathOf(i: number): string;
  /** Plays entry `i`; the one already open starts again. `resume`: from where it was left, also when it is nearly over. */
  go(i: number, opts?: { replace?: boolean; resume?: boolean }): void;
  /** True once this visit moved inside the playlist: its entries then play at once, whatever Settings' Autoplay says. */
  moved(): boolean;
  /** A link of the queue is about to open another entry. */
  markMoved(): void;
  /** The Watch page's way to start the open entry again; returns what takes it back. */
  onReplay(restart: () => void): () => void;
  /** The entry watched last before the playlist was opened, until it was played again ("Continue at N"). */
  resume: number | null;
  setShuffle(on: boolean): void;
  setLoop(on: boolean): void;
  /** What the queue and Up next call entry `i`. */
  title(i: number): string;
  /** Copies the playlist's link at the playing entry. */
  copyLink(): void;
  /** The playlist's parts of the Watch page (they live in this chunk). */
  ui: PlaylistUi;
}

export interface PlaylistUi {
  Queue: (p: { nav: PlaylistNav; actions?: ReactNode }) => ReactNode;
  Bar: (p: { nav: PlaylistNav; actions?: ReactNode }) => ReactNode;
  End: (p: { nav: PlaylistNav; onClose: () => void }) => ReactNode;
  Skip: (p: { onSkip: () => void; onCancel: () => void }) => ReactNode;
}

/**
 * The entry `dir` steps from `pos` in the play order that `ok` lets play (loop: round to the
 * other end; the open entry itself last, as Loop with one video replays it).
 */
function stepTo(order: number[], pos: number, dir: 1 | -1, loop: boolean, ok: (i: number) => boolean): number | null {
  const n = order.length;
  for (let k = 1; k <= n; k++) {
    let p = pos + dir * k;
    if (p < 0 || p >= n) {
      if (!loop) return null;
      p = ((p % n) + n) % n;
    }
    if (p === pos && dir < 0) return null;
    if (ok(order[p])) return order[p];
  }
  return null;
}

/**
 * `pl` as it plays (without the videos of channels you hid) and `index` its entry there; `places` the
 * listed places of its entries (null: none left out) and `listed` how many the playlist lists.
 * Links and the shuffle seed use the listed places.
 */
function usePlaylistNav(pl: Playlist, index: number, places: readonly number[] | null, listed: number): PlaylistNav {
  const { query } = useRoute();
  const shuffle = query.get('shuffle') || null;
  const loop = query.get('loop') === '1';
  const n = pl.videos.length;
  const order = useMemo(() => shownOrder(places, listed, shuffle), [places, listed, shuffle]);
  const pos = Math.max(0, order.indexOf(index));
  // Entries their publishers deleted are passed over (the one open stays, to say so).
  const keep = useKeep();
  const playable = useCallback((i: number) => i === index || keep(pl.videos[i].name, pl.videos[i].metadataId), [keep, pl.videos, index]);
  const next = stepTo(order, pos, 1, loop, playable);
  const prev = stepTo(order, pos, -1, loop && n > 1, playable);
  const shown = useMemo(() => order.filter(playable), [order, playable]);
  const at = Math.max(0, shown.indexOf(index));
  const [autoplay, setAutoplayState] = useState(readAutoplay);
  // Where the viewer was, from this device's history as it is when the playlist opens: the entry it
  // opens at starts by itself and would otherwise soon be the newest one.
  const { data: history } = useHistory();
  const [resume, setResume] = useState<number | null | undefined>(undefined);
  // (As the app opens, the account whose history it is may still be asked for.)
  const place = usePlaceState();
  if (resume === undefined && place === 'read' && history) setResume(watchedLast(pl, history, index));
  else if (resume === index) setResume(null);
  // The names of the next and previous video, for entries the playlist does not name itself.
  const { data: nextCard } = useEntryCard(next != null ? pl.videos[next] : null);
  const { data: prevCard } = useEntryCard(prev != null ? pl.videos[prev] : null);
  const nextTitle = nextCard?.title;
  const prevTitle = prevCard?.title;
  const run = useRef<{ moved: boolean; restart: (() => void) | null }>({ moved: false, restart: null });
  const moved = useCallback(() => run.current.moved, []);
  const markMoved = useCallback(() => {
    run.current.moved = true;
  }, []);
  const onReplay = useCallback((restart: () => void) => {
    run.current.restart = restart;
    return () => {
      if (run.current.restart === restart) run.current.restart = null;
    };
  }, []);
  // One object per change, so the Watch page's memos and effects keep theirs between renders.
  return useMemo<PlaylistNav>(() => {
    const params = (i: number) => {
      const q = new URLSearchParams();
      q.set('i', String(listedPlace(places, i)));
      if (shuffle) q.set('shuffle', shuffle);
      if (loop) q.set('loop', '1');
      return q.toString();
    };
    return {
      pl,
      index,
      order,
      pos,
      shown,
      at,
      shuffle,
      loop,
      next,
      prev,
      autoplay,
      setAutoplay(v) {
        setAutoplayState(v);
        try {
          localStorage.setItem(AUTOPLAY_KEY, v ? 'on' : 'off');
        } catch {
          /* storage unavailable */
        }
      },
      pathOf: (i) => `${playlistPath(pl.name, pl.identifier)}?${params(i)}`,
      go(i, opts) {
        markMoved();
        if (i === index) run.current.restart?.();
        // (A shared link's moment, ?t=, was for the entry it opened.)
        else {
          goOnTo(opts?.resume ? '' : videoKey(pl.videos[i]));
          setQuery({ i: String(listedPlace(places, i)), t: null }, { replace: opts?.replace ?? false });
        }
      },
      moved,
      markMoved,
      onReplay,
      resume: resume ?? null,
      setShuffle: (on) => setQuery({ shuffle: on ? `${Math.random().toString(36).slice(2, 8)}.${listedPlace(places, index)}` : null }, { replace: true }),
      setLoop: (on) => setQuery({ loop: on ? '1' : null }, { replace: true }),
      title: (i) => (pl.videos[i] ? entryTitle(pl.videos[i], i === next ? nextTitle : i === prev ? prevTitle : null) : ''),
      copyLink: () => copyPlaylistLink(pl, listedPlace(places, index)),
      ui: UI,
    };
  }, [pl, index, places, order, pos, shown, at, shuffle, loop, next, prev, autoplay, resume, nextTitle, prevTitle, moved, markMoved, onReplay]);
}

/**
 * The entry watched last (null: none of them, or the one that opened). The first entry does not
 * count when the playlist opens at it: every visit starts there.
 */
function watchedLast(pl: Playlist, history: HistoryEntry[], opened: number): number | null {
  const at = new Map<string, number>();
  for (const h of history) {
    const k = `${h.name.toLowerCase()}/${h.metadataId}`;
    at.set(k, Math.max(at.get(k) ?? 0, h.watchedAt));
  }
  let best: number | null = null;
  let newest = 0;
  pl.videos.forEach((v, i) => {
    const t = at.get(`${v.name.toLowerCase()}/${v.metadataId}`);
    if (t == null || t <= newest || (i === 0 && opened === 0)) return;
    best = i;
    newest = t;
  });
  return best === opened ? null : best;
}

/** The first entry in the play order its publisher did not delete. */
const firstPlayable = (nav: PlaylistNav, keep: (name: string, id: string) => boolean): number =>
  nav.order.find((i) => keep(nav.pl.videos[i].name, nav.pl.videos[i].metadataId)) ?? nav.order[0] ?? 0;

/** The entry has no name of its own in the playlist, so it shows its video's title. */
const unnamed = (v: PlaylistItem) => !v.label && !v.episodeTitle && !v.playlistTitle;

/** The video's listing, only for an entry that needs its title. */
const useEntryCard = (v: PlaylistItem | null) => useCard(v?.name ?? '', v?.metadataId ?? '', Boolean(v && unnamed(v)));

/** What the queue and Up next call an entry: the playlist's own name for it, else the video's title. */
function entryTitle(v: PlaylistItem, cardTitle?: string | null): string {
  return v.label || v.episodeTitle || v.playlistTitle || cardTitle || v.title;
}

const playlistShareLink = (pl: Playlist, index: number) => `qortal://APP/Q-Tube/playlist/${encodeURIComponent(pl.name)}/${encodeURIComponent(pl.identifier)}?i=${index}`;

/** The playlist header's Share: the playlist's link, at the video playing. */
function copyPlaylistLink(pl: Playlist, index: number) {
  copyAndSay(playlistShareLink(pl, index), () => toast.success('Playlist link copied', 'It opens the playlist at this video.'));
}

/** "S1 · E3" for an entry of a series (null when it names no season or episode). */
function episodeTag(v: PlaylistItem): string | null {
  if (v.season == null && v.episode == null) return null;
  const kind = v.episodeKind === 'chapter' ? 'Ch' : v.episodeKind === 'part' ? 'Pt' : 'E';
  return [v.season != null ? `S${v.season}` : null, v.episode != null ? `${kind}${v.episode}` : null].filter(Boolean).join(' · ');
}

/** Opens the Premium playlist editor on this playlist (the request shape of its studio kind). */
function editPlaylist(pl: Playlist) {
  type Studio = Parameters<ReturnType<typeof useUi.getState>['openStudio']>[0];
  const request = { kind: 'playlist', mode: 'edit', name: pl.name, identifier: pl.identifier };
  useUi.getState().openStudio(request as unknown as Studio);
}

// ---------------------------------------------------------------- header

function PlaylistHeader({ nav, actions }: { nav: PlaylistNav; actions?: ReactNode }) {
  const { pl, resume } = nav;
  const [more, setMore] = useState(false);
  const descRef = useRef<HTMLParagraphElement>(null);
  const descLong = useRunsPast(descRef, 3, pl.description);
  // The number the queue shows for it (shuffled, without the deleted ones), not its place in the playlist.
  const resumeAt = resume != null ? nav.shown.indexOf(resume) + 1 : 0;
  const keep = useKeep();
  // Without the videos their publishers deleted.
  const videos = useMemo(() => pl.videos.filter((v) => keep(v.name, v.metadataId)), [pl.videos, keep]);
  const totalSec = useMemo(() => videos.reduce((s, v) => s + (v.duration ?? 0), 0), [videos]);
  const seasons = useMemo(() => new Set(videos.map((v) => v.season).filter((s) => s != null)).size, [videos]);
  const count = videos.length;
  return (
    <div className="pl-head">
      {pl.image && (
        <div className="pl-head-art" aria-hidden="true">
          <img className="pl-head-fill" src={pl.image} alt="" draggable={false} />
          <img className="pl-head-img" src={pl.image} alt="" draggable={false} />
        </div>
      )}
      <div className="pl-head-body">
        <h3 className="pl-head-title clamp-2">{pl.title}</h3>
        <Link to={channelPath(pl.name)} className="pl-head-channel">
          <Avatar name={pl.name} size={22} ring="tap" />
          <span className="truncate">{pl.name}</span>
        </Link>
        <div className="pl-head-meta faint">
          {seasons >= 2 ? `${seasons} seasons · ` : ''}
          {count === 1 ? '1 video' : `${count} videos`}
          {totalSec > 0 ? ` · ${duration(totalSec)}` : ''}
          {pl.year ? ` · ${pl.year}` : ''}
        </div>
        {pl.description && (
          <p ref={descRef} className={clsx('pl-head-desc', descLong && !more && 'clamped')} onClick={() => descLong && setMore(true)}>
            {pl.description}
          </p>
        )}
        {descLong && (
          <button type="button" className="pl-head-more" onClick={() => setMore((v) => !v)}>
            {more ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
      <div className="pl-head-actions">
        {resume != null ? (
          <Button size="sm" variant="primary" icon={<Play />} onClick={() => nav.go(resume, { resume: true })}>
            {resumeAt ? `Continue at ${resumeAt}` : 'Continue'}
          </Button>
        ) : (
          <Button size="sm" variant="primary" icon={<Play />} onClick={() => nav.go(firstPlayable(nav, keep))}>
            Play all
          </Button>
        )}
        <Button size="sm" icon={<Shuffle />} className={clsx(nav.shuffle && 'on')} aria-pressed={Boolean(nav.shuffle)} onClick={() => nav.setShuffle(!nav.shuffle)}>
          Shuffle
        </Button>
        <Button size="sm" icon={<Repeat />} className={clsx(nav.loop && 'on')} aria-pressed={nav.loop} onClick={() => nav.setLoop(!nav.loop)}>
          Loop
        </Button>
        <Button size="sm" icon={<Share2 />} aria-label="Share: copy playlist link" data-tip="Copy playlist link" onClick={() => nav.copyLink()}>
          Share
        </Button>
        {actions}
        {isMine(pl.name) && (
          <Button size="sm" icon={<Pencil />} onClick={() => editPlaylist(pl)}>
            Edit
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- queue

function QueueEntry({ nav, i, n, current, activeRef }: { nav: PlaylistNav; i: number; n: number; current: boolean; activeRef?: React.RefObject<HTMLAnchorElement | null> }) {
  const v = nav.pl.videos[i];
  // The listing (the picture's length, and the title when the playlist has no name for the entry) loads once the row is in sight.
  const [thumb, visible] = useVisible<HTMLDivElement>('200px');
  // No search brought the playlist's videos: each asks whether its publisher deleted it, and its
  // picture waits for the answer (a moment at most).
  const held = useHold(v.name, v.metadataId, visible && !current);
  const { data: card } = useCard(v.name, v.metadataId, visible, true);
  const tag = episodeTag(v);
  const showName = v.name.toLowerCase() !== nav.pl.name.toLowerCase();
  return (
    <Link ref={current ? activeRef : undefined} to={nav.pathOf(i)} className={clsx('side-item', current && 'current')} aria-current={current ? 'true' : undefined} data-i={i} data-video={videoAttr(v.name, v.metadataId)} onClick={nav.markMoved}>
      <span className="queue-n">{current ? '▶' : n}</span>
      <div ref={thumb}>
        <Thumb name={v.name} metadataId={v.metadataId} visible={visible && !held} hoverable extracts={card?.extracts ?? 0} durationSec={v.duration ?? card?.duration} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="t clamp-2">{entryTitle(v, card?.title)}</div>
        <div className="faint mt-4 row gap-6 wrap" style={{ fontSize: 12 }}>
          {tag && <span className="pl-ep">{tag}</span>}
          {showName && <span className="truncate">{v.name}</span>}
          <LikeCount v={{ name: v.name, metadataId: v.metadataId }} />
          <CommentCount v={{ name: v.name, metadataId: v.metadataId }} />
        </div>
      </div>
    </Link>
  );
}

function QueueList({ nav }: { nav: PlaylistNav }) {
  const { pl, index, shown, shuffle } = nav;
  const active = useRef<HTMLAnchorElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const a = active.current;
    const box = list.current;
    if (!a || !box) return;
    // Inside the list only: the page itself must not jump.
    const top = a.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + a.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
  }, [index]);
  // Seasons (in the playlist's own order; not while shuffled), of the entries the queue shows.
  const seasons = useMemo(() => {
    if (shuffle) return [];
    const s: number[] = [];
    for (const i of shown) {
      const season = pl.videos[i].season;
      if (season != null && !s.includes(season)) s.push(season);
    }
    return s;
  }, [pl.videos, shown, shuffle]);
  const grouped = seasons.length >= 2;
  const jump = (season: number) => {
    const box = list.current;
    const h = box?.querySelector<HTMLElement>(`[data-season="${season}"]`);
    if (box && h) box.scrollTop = h.offsetTop - box.offsetTop;
  };
  return (
    <>
      {grouped && (
        <div className="chips pl-seasons" role="group" aria-label="Seasons">
          {seasons.map((s) => (
            <button key={s} type="button" className="chip" aria-pressed={pl.videos[index]?.season === s} onClick={() => jump(s)}>
              Season {s}
            </button>
          ))}
        </div>
      )}
      <div className="queue-list" ref={list}>
        {/* Without the entries their publishers deleted (unless one is open), numbered as shown. */}
        {shown.map((i, k) => {
          const v = pl.videos[i];
          const head = grouped && (k === 0 || pl.videos[shown[k - 1]].season !== v.season) ? v.season : null;
          return (
            <div key={`${v.name}/${v.metadataId}/${i}`} className="pl-row">
              {head != null && (
                <div className="side-sep pl-season" data-season={head}>
                  Season {head}
                </div>
              )}
              <QueueEntry nav={nav} i={i} n={k + 1} current={i === index} activeRef={active} />
            </div>
          );
        })}
      </div>
    </>
  );
}

function QueueHead({ nav }: { nav: PlaylistNav }) {
  const { shown, at, next } = nav;
  return (
    <div className="queue-head">
      <ListVideo />
      <div style={{ minWidth: 0 }} className="grow">
        <b style={{ display: 'block', lineHeight: 1.25 }}>Up next in this playlist</b>
        <span className="faint" style={{ fontSize: 12 }}>
          {at + 1}/{shown.length}
          {nav.shuffle ? ' · shuffled' : ''}
          {nav.loop ? ' · loop' : ''}
        </span>
      </div>
      <span className="row gap-6 faint" style={{ fontSize: 12.5 }} data-tip="Play the next video of the playlist when one ends">
        Autoplay
        <Switch checked={nav.autoplay} onChange={nav.setAutoplay} label="Autoplay the playlist" />
      </span>
      {next != null && (
        <Button size="sm" variant="ghost" icon={<SkipForward />} onClick={() => nav.go(next)} aria-label="Next video">
          Next
        </Button>
      )}
    </div>
  );
}

/** The page has no side column (the same width as in upnext.css): the bar under the player takes over. */
const NARROW = '(max-width: 1180px)';
const onNarrow = (cb: () => void) => {
  const m = window.matchMedia(NARROW);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const isNarrow = () => window.matchMedia(NARROW).matches;

/** The side column's playlist panel (wide screens only: a phone does not load it): header, then the queue. */
function PlaylistQueue({ nav, actions }: { nav: PlaylistNav; actions?: ReactNode }) {
  const narrow = useSyncExternalStore(onNarrow, isNarrow);
  if (narrow) return null;
  return (
    <div className="queue card pl-queue">
      <PlaylistHeader nav={nav} actions={actions} />
      <QueueHead nav={nav} />
      <QueueList nav={nav} />
    </div>
  );
}

/**
 * Under 1180 px: a bar right under the player ("▶ Title · 3/17 ▾") that opens the same panel, so
 * the queue is not below all the comments on a phone.
 */
function PlaylistBar({ nav, actions }: { nav: PlaylistNav; actions?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { pl, shown, at } = nav;
  return (
    <div className={clsx('pl-bar card', open && 'open')}>
      <button type="button" className="pl-bar-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Play className="pl-bar-play" />
        <span className="truncate grow">
          <b>{pl.title}</b>
          <span className="faint">
            {' '}
            · {at + 1}/{shown.length}
          </span>
        </span>
        {open ? <ChevronUp /> : <ChevronDown />}
      </button>
      {open && (
        <div className="pl-bar-panel">
          <PlaylistHeader nav={nav} actions={actions} />
          <QueueHead nav={nav} />
          <QueueList nav={nav} />
        </div>
      )}
    </div>
  );
}

/** Over the player when the last video of the playlist ended (no loop): replay, or more from the channel. */
function PlaylistEnd({ nav, onClose }: { nav: PlaylistNav; onClose: () => void }) {
  const { pl } = nav;
  const keep = useKeep();
  return (
    <div className="pl-end" role="dialog" aria-label="End of the playlist">
      <div className="pl-end-card">
        <div className="faint">End of the playlist</div>
        <div className="pl-end-title clamp-2">{pl.title}</div>
        <div className="pl-end-actions">
          <Button size="sm" variant="primary" icon={<RotateCcw />} aria-label="Replay playlist" onClick={() => nav.go(firstPlayable(nav, keep))}>
            <span>
              Replay<span className="pl-end-long"> playlist</span>
            </span>
          </Button>
          <Button size="sm" icon={<Tv />} className="pl-end-from" onClick={() => navigate(channelPath(pl.name))}>
            <span className="truncate">More from {pl.name}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close">
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

/** "Skipping unavailable video · Cancel", counting down over the player. */
function SkipNotice({ onSkip, onCancel }: { onSkip: () => void; onCancel: () => void }) {
  const [left, setLeft] = useState(SKIP_AFTER_S);
  const skip = useRef(onSkip);
  const cancel = useRef(onCancel);
  useEffect(() => {
    skip.current = onSkip;
    cancel.current = onCancel;
  });
  useEffect(() => {
    // As at the end of a video: a comment being written holds the count (the next entry would put
    // its comments in place of these), and once it is posted or left the playlist waits.
    let wrote = false;
    const t = window.setInterval(() => {
      if (writingOnPage()) {
        wrote = true;
        setLeft(SKIP_AFTER_S);
      } else if (wrote) {
        clearInterval(t);
        cancel.current();
      } else setLeft((n) => n - 1);
    }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) skip.current();
  }, [left]);
  return (
    <div className="pl-skip" role="status">
      <span>Skipping unavailable video{left > 0 ? ` in ${left}` : '…'}</span>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

/** An unavailable entry is skipped after this long. */
const SKIP_AFTER_S = 6;

const UI: PlaylistUi = { Queue: PlaylistQueue, Bar: PlaylistBar, End: PlaylistEnd, Skip: SkipNotice };

/** The Watch page of the playlist's entry `index` (see usePlaylistNav). */
export function PlaylistWatch({ pl, index, at = null, listed = pl.videos.length }: { pl: Playlist; index: number; at?: readonly number[] | null; listed?: number }) {
  const nav = usePlaylistNav(pl, index, at, listed);
  const cur = pl.videos[index];
  return <WatchPage key={`${cur.name}/${cur.metadataId}/${listedPlace(at, index)}`} name={cur.name} identifier={cur.metadataId} playlist={nav} />;
}

export default PlaylistWatch;
