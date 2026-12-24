import { revAttr } from '../../lib/longPress';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Clapperboard, Plus } from 'lucide-react';
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useKeep } from '../../lib/gone';
import { letGoRef } from '../../lib/letGo';
import { useSession } from '../../lib/queries';
import { navigate, useIsShown } from '../../lib/router';
import { useFirstInView, useRowSpot } from '../../lib/rowSpot';
import {
  clock,
  newestSetsFirst,
  openQuickRev,
  openRevFeed,
  openRevViewer,
  revAgo,
  revPostedHere,
  revReducedMotion,
  revVideoReady,
  revVideoSrc,
  searchChannelRevs,
  useQuickRev,
  useRecentRevs,
  useRevs,
  useRevViewer,
  type Rev,
} from '../../lib/rev';
import {
  forgetRevFailures,
  isRevReady,
  onRevReady,
  revReadyState,
  revReadyVersion,
  wantRevs,
} from '../../lib/revReady';
import { ShelfLink } from '../ShelfLink';
import { Avatar, IconButton } from '../ui';
import { HideRevsButton } from './ShowRevs';
import { useRevPoster } from './useRevPoster';

// Likes and replies on the cards, and the likes waiting for approval, load after the row shows.
const RevCardCounts = lazy(() =>
  import('./RevSocialBits').then((m) => ({ default: m.RevCardCounts }))
);
const RevPendingNotice = lazy(() =>
  import('./RevSocialBits').then((m) => ({ default: m.RevPendingNotice }))
);

/** The page is served by a node on this computer or this network (Qortal Hub with its own node). */
const localNode = () =>
  /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/.test(
    location.hostname
  );

/**
 * Muted previews only where they cost nothing: a mouse (not a phone or tablet, where they would
 * stream whole videos), a node on this computer or network, no data saver, no reduced motion.
 */
function previewsAllowed(): boolean {
  if (window.matchMedia?.('(hover: none), (pointer: coarse)').matches)
    return false;
  const c = (navigator as { connection?: { saveData?: boolean } }).connection;
  if (c?.saveData) return false;
  if (revReducedMotion()) return false;
  return localNode();
}

/** A preview plays a Rev's first minute at most (a Rev can be 3 minutes long). */
const PREVIEW_MAX_S = 60;

/** Revs near view and this many past them are made ready, in the row's order. */
const LOOKAHEAD = 8;
/** The first cards come in together: the row waits up to this long for the first ones. */
const HOLD_MS = 2500;
const GHOSTS = 6;

/** In the row: ready to watch (or posted from here, which shows at once). */
const isShown = (r: Rev) =>
  revPostedHere(r.identifier) || isRevReady(r.identifier);

/** The last pull to refresh whose failed Revs were tried again. */
let roundRetried = 0;

const onVisibility = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb);
  return () => document.removeEventListener('visibilitychange', cb);
};

export function RevCard({
  rev,
  unseen,
  load,
  preview,
  onOpen,
  onPoint,
}: {
  rev: Rev;
  unseen: boolean;
  /** Near enough to the visible part of the row to fetch its poster. */
  load: boolean;
  preview: boolean;
  onOpen: () => void;
  onPoint: () => void;
}) {
  const poster = useRevPoster(rev, load);
  // A preview plays only when the node already has the video: looking never starts a download.
  const [ready, setReady] = useState<boolean | null>(() =>
    isRevReady(rev.identifier) ? true : null
  );
  const [playing, setPlaying] = useState(false);
  const [done, setDone] = useState(false);
  // A preview plays once (its first minute at most); it may play again the next time the card is
  // pointed at.
  const [wasPreview, setWasPreview] = useState(preview);
  if (wasPreview !== preview) {
    setWasPreview(preview);
    if (!preview) {
      setPlaying(false);
      setDone(false);
    }
  }
  useEffect(() => {
    if (!preview || ready !== null) return;
    let dead = false;
    void revVideoReady(rev).then((ok) => {
      if (!dead) setReady(ok);
    });
    return () => {
      dead = true;
    };
  }, [preview, ready, rev]);
  const play = preview && ready === true && !done;
  // Its likes and replies, read after its name (the name is its own label).
  const counts = useId();
  // The counts sit over the card beside it, not in it: each is a button of its own.
  return (
    <div
      className="rev-card-box"
      data-rev={rev.identifier}
      onMouseEnter={onPoint}
    >
      <button
        type="button"
        className={clsx('rev-card', unseen && 'unseen')}
        data-video={revAttr(rev.name, rev.identifier)}
        onClick={onOpen}
        onFocus={onPoint}
        aria-label={`Rev by ${rev.name}, ${revAgo(rev.created) === 'now' ? 'just now' : `${revAgo(rev.created)} ago`}, ${clock(rev.durationMs)}`}
        aria-describedby={load ? counts : undefined}
      >
        <span className="rev-card-media">
          {poster.src ? (
            <img src={poster.src} alt="" decoding="async" draggable={false} />
          ) : load && !poster.slow ? (
            <span className="rev-card-wait" />
          ) : (
            <span className="rev-card-idle">
              <Clapperboard />
            </span>
          )}
          {play && (
            <video
              ref={letGoRef}
              className={clsx(playing && 'on')}
              src={revVideoSrc(rev)}
              muted
              autoPlay
              playsInline
              preload="metadata"
              aria-hidden
              onPlaying={() => setPlaying(true)}
              onTimeUpdate={(e) => {
                if (e.currentTarget.currentTime >= PREVIEW_MAX_S) setDone(true);
              }}
              onEnded={() => setDone(true)}
              onError={() => setReady(false)}
            />
          )}
        </span>
        <span className="rev-card-shade" aria-hidden />
        <span className="rev-card-len" aria-hidden>
          {clock(rev.durationMs)}
        </span>
        <span className="rev-card-who" aria-hidden>
          <Avatar name={rev.name} size={22} ring={false} />
          <span className="rev-card-name">{rev.name}</span>
        </span>
        <span className="rev-card-time" aria-hidden>
          {revAgo(rev.created)}
        </span>
      </button>
      {load && (
        <Suspense fallback={null}>
          <RevCardCounts rev={rev} id={counts} onOpen={onOpen} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The newest video Revs (Torq's short vertical videos) at the top of Home. Its title opens the
 * page of all of them, a card plays that Rev and goes on with the others.
 */
export function RevRow() {
  const { revs } = useRecentRevs();
  const session = useSession();
  return (
    <RevShelf
      id="revs"
      all={revs}
      open={openRevFeed}
      openAll={() => navigate('/revs')}
      sub="Short videos from Torq"
      actions={
        <>
          <Suspense fallback={null}>
            <RevPendingNotice />
          </Suspense>
          {Boolean(session?.names.length) && (
            <button
              type="button"
              className="btn btn-sm btn-ghost rev-shelf-add"
              onClick={() => openQuickRev()}
            >
              <Plus />
              <span>Quick Rev</span>
            </button>
          )}
          <HideRevsButton />
        </>
      }
    />
  );
}

/** Home without its Revs row: the likes and reactions that wait for approval keep their place there. */
export function RevsWaiting() {
  return (
    <Suspense fallback={null}>
      <RevPendingNotice alone />
    </Suspense>
  );
}

/** A channel's Revs on its page, also those older than a week; no row without any. */
export function ChannelRevRow({ name }: { name: string }) {
  const { data } = useQuery({
    queryKey: ['channel-revs', name.toLowerCase()],
    queryFn: () => searchChannelRevs(name),
    staleTime: 90_000,
  });
  // One just posted from here is in the week's list before the node lists it.
  const week = useRevs((s) => s.revs);
  const keep = useKeep();
  const all = useMemo(() => {
    const mine = week.filter(
      (r) => r.name.toLowerCase() === name.toLowerCase()
    );
    const byId = new Map(
      [...(data ?? []), ...mine].map((r) => [r.identifier, r] as const)
    );
    return newestSetsFirst(
      [...byId.values()].filter((r) => keep(r.name, r.identifier))
    );
  }, [data, week, keep, name]);
  return (
    <RevShelf
      id={`revs:${name}`}
      all={all}
      // All of them, also the ones still being made ready, a day at a time.
      open={(revs, i) =>
        openRevViewer(all, revs.length ? all.indexOf(revs[i]) : 0, {
          days: true,
        })
      }
      openAll={() => openRevViewer(all, 0, { days: true, grid: true })}
      ofChannel
    />
  );
}

/**
 * Revs in one sideways row. As in Torq, only Revs ready to watch
 * show: the Revs near view are made ready in the background (the node fetches the video, the
 * poster and any drawing), a few at a time, and each card joins the row once its Rev is ready,
 * in the row's order, without moving the cards being looked at. A Rev the node cannot fetch
 * stays out (it is tried again later). The first cards come in together; the row stays away
 * until one is ready. At most one muted preview plays, on a computer with its own node, while
 * the row is on screen, the page is shown and nothing covers it.
 */
function RevShelf({
  id,
  all,
  open,
  openAll,
  sub,
  actions,
  ofChannel,
}: {
  /** The row's own name: where it was scrolled to is kept under it, and it asks for its own Revs. */
  id: string;
  /** The Revs, in the row's order. */
  all: Rev[];
  /** Plays the ones that show, from the one pressed. */
  open: (revs: Rev[], index: number) => void;
  /** Its title: all of them on a grid. */
  openAll: () => void;
  sub?: string;
  /** More in its head. */
  actions?: ReactNode;
  /** All by the channel whose page it is on: the cards do not name it. */
  ofChannel?: boolean;
}) {
  const seen = useRevs((s) => s.seen);
  const viewerOpen = useRevViewer((s) => s.open);
  const composing = useQuickRev((s) => s.open);
  const pageHidden = useSyncExternalStore(onVisibility, () => document.hidden);
  // Home kept under a video (phones and narrow windows) is not on screen.
  const pageShown = useIsShown();
  // Any Rev turning ready, slow or failed draws the row again.
  useSyncExternalStore(onRevReady, revReadyVersion);
  const shelf = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const [inView, setInView] = useState(-1);
  const [pointed, setPointed] = useState(-1);
  const [onScreen, setOnScreen] = useState(false);
  const [reach, setReach] = useState(() =>
    typeof IntersectionObserver === 'undefined' ? Infinity : -1
  );
  const [allowed] = useState(previewsAllowed);
  // Pull to refresh: Revs that could not be fetched are tried again.
  const round = useRevs((s) => s.round);
  useEffect(() => {
    if (round === roundRetried) return;
    roundRetried = round;
    forgetRevFailures();
  }, [round]);
  // The first cards come in together, unless some can show at once (back on Home).
  const [holding, setHolding] = useState(() => !all.some(isShown));
  const hasList = all.length > 0;
  useEffect(() => {
    if (!hasList || !holding) return;
    const t = window.setTimeout(() => setHolding(false), HOLD_MS);
    return () => window.clearTimeout(t);
  }, [hasList, holding]);

  // In the list's order: the cards that show, and the Revs near view being made ready. A slow
  // one goes on in the background; the first few let the next one start in their place, past
  // that they hold their place, so a node that cannot fetch Revs is not asked for the whole
  // week's list. One that failed waits for its next try.
  const need =
    reach === Infinity ? Infinity : Math.max(reach, -1) + 1 + LOOKAHEAD;
  const revs: Rev[] = [];
  const wanted: Rev[] = [];
  let near = 0;
  let pending = 0;
  let skipped = 0;
  for (const r of all) {
    const state = revReadyState(r.identifier);
    if (isShown(r)) {
      revs.push(r);
      near += 1;
    } else if (state === 'failed') {
      continue;
    } else if (state === 'slow') {
      wanted.push(r);
      if (++skipped > LOOKAHEAD) near += 1;
    } else if (near < need) {
      wanted.push(r);
      near += 1;
      pending += 1;
    }
  }
  if (holding && hasList && !pending) setHolding(false);
  const waiting = holding && pending > 0;
  // Revs near view still being checked: the still cards stay until one is ready, so the row
  // does not leave and come back (it goes only when none near view can be had).
  const checking = wanted.length > 0;
  const wantedIds = wanted.map((r) => r.identifier).join();
  // Nothing is asked of the node while Home is not on screen or a Rev or the composer covers
  // it: the checks under way are called off (what they fetched stays on the node).
  const asking = pageShown && !viewerOpen && !composing;
  useEffect(() => {
    const ids = new Set(wantedIds.split(','));
    wantRevs(id, asking ? all.filter((r) => ids.has(r.identifier)) : []);
  }, [wantedIds, all, asking, id]);
  useEffect(() => () => wantRevs(id, []), [id]);

  // Back on Home: the row opens where it was scrolled sideways (before the card in view is noted).
  const spot = useRowSpot(id, track, waiting ? 0 : revs.length);
  // Cards come in as they are ready, a newer one maybe after an older. Until the row is moved it
  // does not snap (rev.css): the browser would stay with the card that was first and push the newer
  // one out of sight.
  const moved = () => track.current?.setAttribute('data-moved', '');
  const leave = () => {
    spot.leave();
    moved();
  };
  useFirstInView(
    track,
    waiting ? '' : (revs[0]?.identifier ?? ''),
    edges.start
  );

  // The first card at least partly in view, and where it stands: a card that joins before it
  // must not move it (at the very start a newer Rev may come in at the front).
  const anchor = useRef<{ id: string; at: number } | null>(null);
  /** Where a Back/Forward glide is going, until it ends. */
  const glide = useRef<number | null>(null);
  const keepAnchor = () => {
    const el = track.current;
    anchor.current = null;
    if (!el || el.scrollLeft < 8) return;
    const left = el.getBoundingClientRect().left;
    for (const c of el.querySelectorAll<HTMLElement>('[data-id]')) {
      const box = c.getBoundingClientRect();
      if (box.right > left + 1) {
        anchor.current = { id: c.dataset.id!, at: box.left - left };
        return;
      }
    }
  };
  const measure = () => {
    const el = track.current;
    if (!el) return;
    setEdges({
      start: el.scrollLeft < 8,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8,
    });
  };

  // The cards in the track (none while ghosts stand in for them).
  const ids = waiting ? '' : revs.map((r) => r.identifier).join();
  useLayoutEffect(() => {
    const el = track.current;
    const a = anchor.current;
    if (el && a) {
      const c = el.querySelector<HTMLElement>(
        `[data-id="${CSS.escape(a.id)}"]`
      );
      if (c) {
        const moved =
          c.getBoundingClientRect().left -
          el.getBoundingClientRect().left -
          a.at;
        if (Math.abs(moved) > 1) {
          el.scrollTo({ left: el.scrollLeft + moved, behavior: 'instant' });
          // That stopped a glide under way: it goes on to the same cards.
          if (glide.current !== null) {
            glide.current += moved;
            el.scrollTo({ left: glide.current, behavior: 'smooth' });
          }
        }
      }
    }
    // At its start, where more may come in at the front.
    else el?.removeAttribute('data-moved');
    keepAnchor();
  }, [ids]);

  // The first card fully in view gets the preview; the cards up to a screen past the right
  // edge set how far ahead Revs are made ready.
  useEffect(() => {
    const el = track.current;
    if (!el || !ids || typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<number>();
    const items = el.querySelectorAll<HTMLElement>('[data-i]');
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.i);
          if (e.intersectionRatio >= 0.9) visible.add(i);
          else visible.delete(i);
        }
        setInView(visible.size ? Math.min(...visible) : -1);
      },
      { root: el, threshold: [0, 0.9, 1] }
    );
    const near = new IntersectionObserver(
      (entries) => {
        let far = -1;
        for (const e of entries)
          if (e.isIntersecting)
            far = Math.max(far, Number((e.target as HTMLElement).dataset.i));
        if (far >= 0) setReach((r) => Math.max(r, far));
      },
      { root: el, rootMargin: '0px 100% 0px 0px' }
    );
    items.forEach((c) => {
      io.observe(c);
      near.observe(c);
    });
    const t = window.setTimeout(measure, 0);
    return () => {
      io.disconnect();
      near.disconnect();
      window.clearTimeout(t);
    };
  }, [ids]);

  // Previews run only while at least half of the row is on screen.
  // isIntersecting is true for any overlap, so the ratio decides.
  const hasRevs = revs.length > 0 && !waiting;
  useEffect(() => {
    const el = shelf.current;
    if (!allowed || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) =>
        setOnScreen(Boolean(e?.isIntersecting && e.intersectionRatio >= 0.5)),
      { threshold: [0, 0.5] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [allowed, hasRevs]);

  // Nothing ready: still cards while Revs near view are checked; no row when none can be had.
  const show = hasList && (revs.length > 0 || waiting || checking);
  const live =
    allowed &&
    pageShown &&
    onScreen &&
    !pageHidden &&
    !viewerOpen &&
    !composing;
  const active = live ? (pointed >= 0 ? pointed : inView) : -1;
  const scroll = (dir: number) => {
    const el = track.current;
    if (!el) return;
    const left = Math.max(
      0,
      Math.min(
        el.scrollWidth - el.clientWidth,
        el.scrollLeft + dir * el.clientWidth * 0.85
      )
    );
    const smooth = !revReducedMotion();
    leave();
    glide.current = smooth ? left : null;
    el.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
  };
  // A glide ends when the row stops (or after a second where the end is not reported).
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    let t = 0;
    const end = () => {
      window.clearTimeout(t);
      glide.current = null;
    };
    const moving = () => {
      if (glide.current === null) return;
      window.clearTimeout(t);
      t = window.setTimeout(end, 1000);
    };
    el.addEventListener('scrollend', end);
    el.addEventListener('scroll', moving, { passive: true });
    return () => {
      window.clearTimeout(t);
      el.removeEventListener('scrollend', end);
      el.removeEventListener('scroll', moving);
    };
  }, [show]);

  return (
    <>
      {show && (
        <section
          ref={shelf}
          className={clsx('shelf rev-shelf', ofChannel && 'of-channel')}
          aria-label="Revs"
        >
          <div className="shelf-head">
            <Clapperboard />
            <h2>
              <ShelfLink
                onClick={() => {
                  setPointed(-1);
                  openAll();
                }}
              >
                Revs
              </ShelfLink>
            </h2>
            {sub && <span className="rev-shelf-sub hide-sm">{sub}</span>}
            <span className="grow" />
            {actions}
            <span className="rev-shelf-nav">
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
          <div
            ref={track}
            role={waiting || !revs.length ? undefined : 'list'}
            aria-busy={waiting || !revs.length || undefined}
            className={clsx(
              'rev-track',
              !edges.start && 'fade-start',
              !edges.end && 'fade-end'
            )}
            onScroll={() => {
              measure();
              keepAnchor();
              spot.onScroll();
            }}
            onPointerDown={leave}
            onWheel={leave}
            // The Tab key moves it too. Left between two cards it would snap at the next press, and
            // the card pressed would slip away from under the pointer.
            onFocus={(e) => e.target.matches(':focus-visible') && moved()}
            onMouseLeave={() => setPointed(-1)}
          >
            {(waiting || !revs.length) &&
              Array.from({ length: Math.min(GHOSTS, all.length) }, (_, i) => (
                <div key={i} className="rev-track-item" aria-hidden>
                  <span className="rev-card rev-card-ghost">
                    <span className="rev-card-wait" />
                  </span>
                </div>
              ))}
            {!waiting &&
              revs.map((r, i) => (
                <div
                  key={r.identifier}
                  data-i={i}
                  data-id={r.identifier}
                  role="listitem"
                  className="rev-track-item"
                >
                  <RevCard
                    rev={r}
                    unseen={!seen[r.identifier]}
                    load={i <= reach}
                    preview={i === active}
                    onOpen={() => {
                      setPointed(-1);
                      open(revs, i);
                    }}
                    onPoint={() => setPointed(i)}
                  />
                </div>
              ))}
          </div>
        </section>
      )}
    </>
  );
}
