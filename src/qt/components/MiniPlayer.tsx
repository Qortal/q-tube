import { Loader2, Maximize2, Pause, Play, RotateCcw, RotateCw, SkipForward, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { duration as fmt } from '../lib/format';
import { videoAttr } from '../lib/longPress';
import { attachBarSwipe, BAR, useRouteTrail } from '../lib/minimize';
import { attachBar, close, expand, holdBack, hostEl, hostHooks, inPip, livePlayer, patch, retry, usePlayerHost, type Session } from '../lib/playerHost';
import { useHistory, usePlaceState, usePoster, useResourceStatus, useVideo } from '../lib/queries';
import { videoKey } from '../lib/recommend';
import { navigate } from '../lib/router';
import { isMine, videoSrc } from '../lib/service';
import { goOnTo, placeIn, startPlace, wentOnTo } from '../lib/startPlace.ts';
import { useSettings } from '../lib/store';
import { QPlayer } from './QPlayer';
import '../styles/player-host.css';
import '../styles/mini-player.css';

/**
 * The app's one player, and where it goes on when no page shows it: a corner, or on phones a slim
 * bar above the bottom nav (picture, title, play/pause, close). There a tap on the title or a swipe
 * up opens the video, a swipe down or sideways closes it, and a tap on the picture brings up the
 * rest of its controls. Always mounted by Shell.
 */
export function MiniPlayer() {
  const { session, place, broken, carrying } = usePlayerHost();
  const theater = useSettings((s) => s.theater);
  // Where minimizing a video goes back to (lib/minimize.ts).
  useRouteTrail();
  const mini = place === 'mini';
  return (
    <>
      {createPortal(session ? <QPlayer key={session.id} ref={livePlayer} {...session.player} {...hostHooks} theater={theater} mini={mini} /> : null, hostEl)}
      {session && mini && <MiniFrame key={session.id} session={session} broken={broken} carrying={carrying} />}
    </>
  );
}

/** What the page had not loaded yet when it closed: the listing, the picture, the file on the node. */
function Follow({ session }: { session: Session }) {
  const { item, player } = session;
  const known = Boolean(item.metadataId);
  const listing = useVideo(item.name, item.metadataId, known && !item.videoRef);
  const d = listing.data;
  const poster = usePoster(item.name, item.metadataId, known && !player.poster).data;
  const ref = item.videoRef;
  const st = useResourceStatus(ref).data;
  useEffect(() => {
    if (!d || ref) return;
    patch(
      { video: { name: d.rowName, metadataId: d.metadataId, mine: isMine(d.rowName) }, meta: { title: d.title, artist: item.name, artwork: player.poster || undefined } },
      { title: d.title, created: d.created, category: d.category, videoRef: d.videoRef },
    );
  }, [d, ref, item.name, player.poster]);
  useEffect(() => {
    if (poster && !player.poster) patch({ poster, meta: player.meta && { ...player.meta, artwork: poster } });
  }, [poster, player.poster, player.meta]);
  useEffect(() => {
    if (listing.isError && !ref) patch({ failed: true });
    else if (st) patch({ src: player.src ?? (ref ? videoSrc(ref) : null), ready: st.status === 'READY', failed: st.status === 'NOT_PUBLISHED', progress: (st.percentLoaded ?? 0) / 100 });
  }, [listing.isError, st, ref, player.src]);
  return null;
}

/**
 * The place saved last time, for a video that Next started here, or whose page closed before it
 * could be read: the video goes there once it is.
 */
function LatePlace({ item }: { item: Session['item'] }) {
  const resume = useSettings((s) => s.resume);
  const [goesOn] = useState(() => wentOnTo(videoKey(item)));
  useEffect(() => goOnTo(''), []);
  const place = usePlaceState();
  const { data: history } = useHistory();
  useEffect(() => {
    if (place === 'read') patch({ startUnread: false, startAt: resume ? startPlace(placeIn(history, item.name, item.metadataId), goesOn) : 0 });
  }, [place, history, item.name, item.metadataId, resume, goesOn]);
  return null;
}

/**
 * Messages at the bottom go above the mini player instead of over it (player-host.css): its top
 * edge, as the distance from the bottom of the window, in --qt-mini-clear. Where it sits depends on
 * the screen and the look; its own movements (a swipe, its entry) do not count.
 */
function keepMessagesClear(el: HTMLElement): () => void {
  const root = document.documentElement;
  const place = () => root.style.setProperty('--qt-mini-clear', `${Math.max(0, Math.round(window.innerHeight - el.offsetTop))}px`);
  place();
  root.setAttribute('data-mini', '');
  const sized = new ResizeObserver(place);
  sized.observe(el);
  // The look changes the bar's place (lite sits lower).
  const looks = new MutationObserver(place);
  looks.observe(root, { attributes: true, attributeFilter: ['data-ui-theme'] });
  window.addEventListener('resize', place);
  return () => {
    sized.disconnect();
    looks.disconnect();
    window.removeEventListener('resize', place);
    root.removeAttribute('data-mini');
    root.style.removeProperty('--qt-mini-clear');
  };
}

/** How long the controls stay up after the mouse last moved or a finger tapped. */
const HIDE_MS = 3000;
/** A press on the seek bar's track with the keyboard: this far back or on. */
const KEY_STEP = 5;
const barLayout = matchMedia(BAR);
const onBarLayout = (cb: () => void) => {
  barLayout.addEventListener('change', cb);
  return () => barLayout.removeEventListener('change', cb);
};
const clock = (s: number) => fmt(Math.max(0, Math.floor(s))) || '0:00';
const known = (d: number) => d > 0 && Number.isFinite(d);

/**
 * The mini player's own controls, in the player's look (mini-player.css). In the corner: open and
 * close at the top, back, play and forward in the middle, the seek bar with the time and Next at
 * the bottom; up while the mouse moves over it, after a tap, while paused, and with the keyboard
 * on them. In the phone's bar: play and close; a tap on the picture adds the seek bar with the
 * time, back, forward and Next for a few seconds, and makes the picture the way to open the video.
 * While the video floats in the host's window (the player's Picture in picture button), this player
 * is not shown: there is one player on screen at a time. It stays in its place unseen, and shows
 * again as soon as the video comes back from there.
 */
function MiniFrame({ session, broken, carrying }: { session: Session; broken: boolean; carrying: boolean }) {
  const { item, player } = session;
  // The same step as the player's own buttons, keys and double tap.
  const step = player.seekStep ?? 10;
  const bar = useRef<HTMLDivElement>(null);
  const spot = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const seekEl = useRef<HTMLDivElement>(null);
  const played = useRef<HTMLElement>(null);
  const handle = useRef<HTMLElement>(null);
  const timeEl = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(() => livePlayer.current?.video?.paused === false);
  const [waiting, setWaiting] = useState(false);
  const [inWindow, setInWindow] = useState(inPip);
  // Also while Next's video is still on its way into the window.
  const floating = inWindow || carrying;
  const [shown, setShown] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const inBar = useSyncExternalStore(onBarLayout, () => barLayout.matches, () => false);
  const pointer = useRef('mouse');
  const hideTimer = useRef(0);
  const drag = useRef<{ id: number; left: number; width: number; mouse: boolean; frac: number } | null>(null);

  /** The seek bar, the thin line and the time at `t` of `d` (without a render). */
  const draw = useCallback((t: number, d: number) => {
    const f = known(d) ? Math.min(1, Math.max(0, t / d)) : 0;
    if (line.current) line.current.style.transform = `scaleX(${f})`;
    if (played.current) played.current.style.transform = `scaleX(${f})`;
    if (handle.current) handle.current.style.left = `${f * 100}%`;
    const text = known(d) ? `${clock(t)} / ${clock(d)}` : clock(t);
    if (timeEl.current && timeEl.current.textContent !== text) timeEl.current.textContent = text;
    const s = seekEl.current;
    if (s) {
      s.setAttribute('aria-valuenow', String(Math.floor(t)));
      s.setAttribute('aria-valuemax', String(known(d) ? Math.floor(d) : 0));
      s.setAttribute('aria-valuetext', known(d) ? `${clock(t)} of ${clock(d)}` : clock(t));
    }
  }, []);
  const redraw = useCallback(() => {
    const v = livePlayer.current?.video;
    if (v && !drag.current) draw(v.currentTime, v.duration);
  }, [draw]);
  useLayoutEffect(() => attachBar(spot.current!, bar.current!), []);
  useLayoutEffect(() => (floating ? undefined : keepMessagesClear(bar.current!)), [floating]);
  useLayoutEffect(() => {
    // The picture's <video>, whichever element it is: media events reach an ancestor in the capture phase.
    const on = (e: Event) => {
      const v = e.target;
      if (!(v instanceof HTMLVideoElement)) return;
      switch (e.type) {
        case 'timeupdate':
        case 'durationchange':
        case 'loadedmetadata':
        case 'seeked':
          return redraw();
        case 'enterpictureinpicture':
        case 'leavepictureinpicture':
          return setInWindow(inPip());
        case 'waiting':
          return setWaiting(true);
      }
      setWaiting(false);
      setPlaying(!v.paused);
    };
    const types = ['play', 'pause', 'playing', 'waiting', 'timeupdate', 'durationchange', 'loadedmetadata', 'seeked', 'enterpictureinpicture', 'leavepictureinpicture'];
    types.forEach((t) => hostEl.addEventListener(t, on, true));
    return () => types.forEach((t) => hostEl.removeEventListener(t, on, true));
  }, [redraw]);
  // Parts drawn by hand come and go with the render (the seek bar, once there is a video).
  useLayoutEffect(redraw);
  // A video taken out of this player (the next one in its place, an error) is no longer the one
  // floating, and its leave event no longer comes here: whether it floats is read after each render
  // too.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- the same value changes nothing, so it settles at once
  useLayoutEffect(() => setInWindow(inPip()));
  const open = () => expand(navigate);
  useEffect(() => attachBarSwipe(bar.current!, { expand: (from) => expand(navigate, from), close }), []);
  // i (the page player's key for the mini player) opens the video again. Not while typing or under a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typeof e.key !== 'string' || e.key.toLowerCase() !== 'i') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('.modal-backdrop, [aria-modal="true"]')) return;
      e.preventDefault();
      expand(navigate);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ------------------------------------------------------------ the controls up and down
  const hideSoon = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    const later = () => {
      // Not while the seek bar is held, nor while the mouse rests on a button or the seek bar (as the player's own).
      const resting = pointer.current === 'mouse' && bar.current?.querySelector('.mini-controls > :hover');
      if (drag.current || resting) hideTimer.current = window.setTimeout(later, HIDE_MS);
      else setShown(false);
    };
    hideTimer.current = window.setTimeout(later, HIDE_MS);
  }, []);
  const poke = useCallback(() => {
    setShown(true);
    hideSoon();
  }, [hideSoon]);
  const hide = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    setShown(false);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  /**
   * The picture: a mouse opens the video, as before. A finger brings the controls up (in the
   * corner a second tap puts them away; in the bar the picture opens the video while they are up).
   */
  const onPicture = () => {
    if (pointer.current === 'mouse') return open();
    if (!shown) return poke();
    if (inBar) return open();
    hide();
  };

  // Before there is a video: whether it starts by itself once it can.
  const v = livePlayer.current?.video;
  const on = v ? playing : Boolean(player.autoPlay);
  const toggle = () => {
    if (broken) return retry();
    const el = livePlayer.current?.video;
    if (!el) return holdBack(on);
    if (el.paused) el.play().catch(() => undefined);
    else el.pause();
  };
  const skip = (s: number) => {
    livePlayer.current?.skipBy(s);
    poke();
  };

  // ------------------------------------------------------------ the seek bar
  // A mouse seeks as it moves; a finger shows where it points and seeks when it lifts.
  const seekTo = (x: number) => {
    const d = drag.current;
    const el = livePlayer.current?.video;
    if (!d || !el || !known(el.duration)) return;
    d.frac = Math.min(1, Math.max(0, (x - d.left) / d.width));
    draw(d.frac * el.duration, el.duration);
    if (d.mouse) el.currentTime = d.frac * el.duration;
  };
  const onSeekDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = livePlayer.current?.video;
    if (e.button !== 0 || !e.isPrimary || !el || !known(el.duration)) return;
    e.preventDefault();
    e.stopPropagation();
    const track = (e.currentTarget.querySelector('.mini-track') ?? e.currentTarget).getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, left: track.left, width: track.width || 1, mouse: e.pointerType === 'mouse', frac: 0 };
    seekTo(e.clientX);
    setSeeking(true);
    poke();
  };
  const endSeek = (e: React.PointerEvent, keep: boolean) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    const el = livePlayer.current?.video;
    if (el && keep && !d.mouse && known(el.duration)) el.currentTime = d.frac * el.duration;
    setSeeking(false);
    redraw();
    hideSoon();
  };
  const onSeekKey = (e: React.KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -KEY_STEP : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? KEY_STEP : 0;
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    skip(by);
  };

  const failed = player.failed || broken;
  const loading = !player.ready && !failed;
  const pct = loading && player.progress ? Math.round(player.progress * 100) : null;
  const next = failed ? null : player.upNext;
  const playLabel = broken ? 'Try again' : on ? 'Pause' : 'Play';
  const playIcon = broken ? <RotateCw /> : on ? <Pause fill="currentColor" /> : <Play fill="currentColor" className="mini-nudge" />;
  return (
    <div
      className="mini-player"
      ref={bar}
      data-video={item.metadataId ? videoAttr(item.name, item.metadataId) : undefined}
      data-ctl={shown || seeking ? 'on' : undefined}
      data-paused={on ? undefined : ''}
      data-seeking={seeking ? '' : undefined}
      data-pip={floating ? '' : undefined}
      role="region"
      aria-label="Mini player"
      onPointerDownCapture={(e) => {
        pointer.current = e.pointerType;
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') poke();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse' && !drag.current) hide();
      }}
    >
      {!player.ready && <Follow session={session} />}
      {player.startUnread && <LatePlace item={item} />}
      <div
        className="mini-video"
        onDoubleClick={() => {
          if (pointer.current === 'mouse') open();
        }}
      >
        <div className="mini-spot" ref={spot} />
        <button className="mini-tap" onClick={onPicture} tabIndex={-1} aria-hidden="true" />
        {failed ? (
          <div className="mini-loading failed" role="status">
            Not available
          </div>
        ) : (
          (loading || (waiting && on)) && (
            <div className="mini-loading" role="status" aria-label="Loading the video">
              <Loader2 aria-hidden />
              {pct != null && <span>{pct}%</span>}
            </div>
          )
        )}
        <div
          className="mini-controls"
          onClick={(e) => {
            // Up in the phone's bar they cover the title: a press between them or on the time keeps them up.
            if (e.target === e.currentTarget) poke();
          }}
        >
          <button className="mini-btn mini-open" onClick={open} aria-label="Open the video" aria-keyshortcuts="i" data-tip="Open (i)">
            <Maximize2 />
          </button>
          <button className="mini-btn mini-close" onClick={close} aria-label="Close" data-tip="Close">
            <X />
          </button>
          {/* Back and forward by the player's step, around play. */}
          {v && !failed && (
            <button className="mini-skip back" onClick={() => skip(-step)} aria-label={`Back ${step} seconds`} data-tip={`Back ${step} s`}>
              <RotateCcw />
              <span aria-hidden="true">{step}</span>
            </button>
          )}
          <button className="mini-play" onClick={toggle} aria-label={playLabel}>
            {playIcon}
          </button>
          {v && !failed && (
            <button className="mini-skip ahead" onClick={() => skip(step)} aria-label={`Forward ${step} seconds`} data-tip={`Forward ${step} s`}>
              <RotateCw />
              <span aria-hidden="true">{step}</span>
            </button>
          )}
          {next && (
            <button className="mini-btn mini-next" onClick={next.play} aria-label={`Next: ${next.title}`} data-tip={`Next: ${next.title}`}>
              <SkipForward fill="currentColor" />
            </button>
          )}
          {v && !failed && (
            <>
              <div
                className="mini-seek"
                ref={seekEl}
                role="slider"
                tabIndex={0}
                aria-label="Seek"
                aria-valuemin={0}
                onPointerDown={onSeekDown}
                onPointerMove={(e) => {
                  if (drag.current?.id === e.pointerId) seekTo(e.clientX);
                }}
                onPointerUp={(e) => endSeek(e, true)}
                // The system took the touch (a call, the back gesture): no seek.
                onPointerCancel={(e) => endSeek(e, false)}
                onLostPointerCapture={(e) => endSeek(e, true)}
                onKeyDown={onSeekKey}
                onFocus={poke}
              >
                <div className="mini-track">
                  <i className="mini-played" ref={played} />
                </div>
                <i className="mini-handle" ref={handle} />
              </div>
              <span className="mini-time" ref={timeEl} />
            </>
          )}
        </div>
        <div className="mini-progress">
          <i ref={line} />
        </div>
      </div>
      <button className="mini-meta" onClick={open}>
        <b className="truncate">{item.title || 'Loading…'}</b>
        <span className="faint truncate">{item.name}</span>
      </button>
    </div>
  );
}
