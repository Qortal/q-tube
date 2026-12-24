// One Rev in the viewer (RevViewer.tsx): its video, made ready before its turn comes, and over it
// whose it is, how old, and how far the person's Revs have played.
import {
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useIsGone } from '../../lib/gone';
import { letGo } from '../../lib/letGo';
import type { MediaClaim } from '../../lib/mediaKeys';
import {
  closeRevViewer,
  revAgo,
  revVideoReady,
  revVideoSrc,
  waitForRevVideo,
  type Rev,
  type RevDoc,
} from '../../lib/rev';
import { revCardTitle } from '../../lib/revCard.ts';
import { playLength } from '../../lib/revLimits.ts';
import { isRevReady, onRevReady } from '../../lib/revReady';
import { revMention } from '../../lib/revSocial';
import type { SlideLoad, SlideRole } from '../../lib/revStories.ts';
import { channelPath, navigate } from '../../lib/router';
import { Avatar } from '../ui';
import { RevStage } from './RevStage';
import { useRevDoc } from './useRevDoc';
import { useRevImage, useRevPoster } from './useRevPoster';

/**
 * Seconds loaded of a Rev that does not play next, from its start: enough to start at once. Then
 * it waits (a browser would load many seconds more of it, on mobile data too), until it is the
 * next one. (The next one loads on: a browser lets a video whose loading was stopped give up its
 * decoder, and taking it up again would hold up its start.)
 */
const READY_AHEAD_S = 4;
/** The others do not wait longer than this for one that is on its way (ms). */
const LONG_WAY_MS = 10_000;

/** Loaded from its start for as long as `seconds`, or to its end. */
function loadedFor(v: HTMLVideoElement, seconds: number): boolean {
  const b = v.buffered;
  const d = v.duration;
  const want = Math.min(Number.isFinite(d) && d > 0 ? d : Infinity, seconds);
  return b.length > 0 && b.start(0) <= 0.1 && b.end(0) >= want - 0.05;
}

/**
 * What the viewer does to a Rev's video itself, as a move to or from it starts and once it is off
 * screen, without waiting for a render.
 */
export interface SlidePlayer {
  /** Plays it (with sound when the browser allows it). */
  start: () => void;
  /** Pauses it where it is. */
  stop: () => void;
  /**
   * Off screen: back to its start, so it plays from the start next time. One that is loaded only
   * in part makes way for a new one, which loads its first seconds: a browser that has played a
   * video keeps its connection open until it has all of it. True: that one has yet to load.
   */
  rewind: () => boolean;
  /** Plays or waits as it should now. */
  settle: () => void;
  /** From its start again. */
  replay: () => void;
  /**
   * A finger heads for it: a browser lets a video that waited a while give up its decoder, and
   * moving it to where it is takes it up again before it has to play.
   */
  wake: () => void;
  /** How much of it has played (0 to 1). */
  progress: () => number;
  /** Goes on or back by seconds, or to one (the system's media controls). */
  seek: (seconds: number, to?: boolean) => void;
}

/** Plays a Rev's video; muted when the browser does not allow sound yet (then `onBlocked`). */
function playVideo(
  v: HTMLVideoElement,
  muted: boolean,
  onBlocked: () => void
): void {
  v.muted = muted;
  v.preload = 'auto';
  v.play().catch((e: unknown) => {
    if ((e as { name?: string })?.name !== 'NotAllowedError') return;
    v.muted = true;
    onBlocked();
    void v.play().catch(() => undefined);
  });
}

/** The text a Rev shows over its video, a line for each (mentions as @name). */
function wordsOf(doc: RevDoc | null | undefined): string {
  if (!doc) return '';
  return [...doc.layers]
    .sort((a, b) => a.z - b.z)
    .map((l) =>
      l.type === 'text'
        ? l.text.trim()
        : l.type === 'mention'
          ? revMention(l.name)
          : ''
    )
    .filter(Boolean)
    .join('\n');
}

export const RevSlide = memo(function RevSlide({
  rev,
  revs,
  at,
  role,
  mount,
  light,
  play,
  clear,
  muted,
  left,
  moving,
  media,
  register,
  onLoad,
  onBlocked,
  onEnded,
  onFailed,
  buttons,
  rail,
}: {
  rev: Rev;
  /** The person's Revs, and this one's place among them. */
  revs: readonly Rev[];
  at: number;
  role: SlideRole;
  /** Its video is there, loaded ahead with its first picture (else its poster shows). */
  mount: boolean;
  /** Not what plays next: only its first seconds are loaded. */
  light: boolean;
  /** On screen, and nothing holds it. */
  play: boolean;
  /** Paused to look at it: the lines and the name step aside. */
  clear: boolean;
  muted: boolean;
  /** How much of each Rev had played when it was left. */
  left: ReadonlyMap<string, number>;
  /**
   * The Rev a move under way goes to (undefined: none). The viewer plays and stops the videos
   * itself during a move; a render on the way leaves them.
   */
  moving: RefObject<string | undefined>;
  /** The viewer's claim on the system's media controls: the one on screen shows on their card. */
  media: RefObject<MediaClaim | null>;
  /** Hands the viewer this Rev's video (null as it goes). */
  register: (id: string, player: SlidePlayer | null) => void;
  /** How far its video is (undefined: it has none now): the others load after it. */
  onLoad: (id: string, load: SlideLoad | undefined) => void;
  /** The browser refused to start it with sound: it plays muted. */
  onBlocked: () => void;
  onEnded: (id: string) => void;
  /** It cannot be shown (or can again). */
  onFailed: (id: string, failed: boolean) => void;
  /** Over the Rev on a phone: beside the name, and at the foot. */
  buttons?: ReactNode;
  rail?: ReactNode;
}) {
  const on = role === 'on';
  const poster = useRevPoster(rev).src;
  const doc = useRevDoc(rev);
  // A drawing made in Torq stays over the playing video, as Torq shows it.
  const drawing = useRevImage(rev.name, doc?.drawing?.identifier).src;
  // Made ready in the background: plays without asking the node again.
  const [ready, setReady] = useState<boolean | null>(() =>
    isRevReady(rev.identifier) ? true : null
  );
  const [pct, setPct] = useState(0);
  // It stopped to wait for more of itself.
  const [stalled, setStalled] = useState(false);
  // The video address whose first picture has been painted.
  const [shownSrc, setShownSrc] = useState<string | null>(null);
  // The video address the browser could not play (this phone cannot decode it, or the node broke
  // off): no picture will come.
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  // A new <video> took its place (rewind).
  const [take, setTake] = useState(0);
  // The video (its address and take) that has enough to start.
  const [startable, setStartable] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLElement>(null);
  const mutedNow = useRef(muted);
  const playNow = useRef(false);
  const onNow = useRef(on);
  const blocked = useRef(onBlocked);
  useEffect(() => {
    blocked.current = onBlocked;
    onNow.current = on;
  });

  // Not made ready beforehand: the node fetches the one on screen.
  useEffect(() => {
    if (!on || ready !== null) return;
    const ctrl = new AbortController();
    void waitForRevVideo(rev, {
      onProgress: (p) => setPct(p),
      signal: ctrl.signal,
    }).then((ok) => {
      if (!ctrl.signal.aborted) setReady(ok);
    });
    return () => ctrl.abort();
  }, [on, ready, rev]);

  // Near the one on screen and not ready as it came: ready since (made ready in the background, or
  // the node has it already), it loads ahead too.
  useEffect(() => {
    if (on || ready !== null) return;
    let dead = false;
    const check = () => {
      if (!dead && isRevReady(rev.identifier)) setReady(true);
    };
    const off = onRevReady(check);
    check();
    void revVideoReady(rev).then((ok) => {
      if (!dead && ok) setReady(true);
    });
    return () => {
      dead = true;
      off();
    };
  }, [on, ready, rev]);

  const src = mount && doc && ready ? revVideoSrc(rev) : null;
  // Its video went: the next one starts again with the poster, loads anew and tries again.
  if (src === null && shownSrc !== null) setShownSrc(null);
  if (src === null && brokenSrc !== null) setBrokenSrc(null);
  if (src === null && startable !== null) setStartable(null);
  // The video has painted a picture: the stand-in poster goes (the next Rev's before its turn, so
  // a move to it shows its video at once).
  const showing = src !== null && shownSrc === src;
  const gone = useIsGone(rev.name, rev.identifier);
  const failed =
    gone ||
    doc === null ||
    ready === false ||
    (src !== null && brokenSrc === src);
  useEffect(() => {
    if (on) onFailed(rev.identifier, failed);
  }, [on, failed, onFailed, rev.identifier]);

  // The others load once it is there (RevViewer). Nothing to wait for: also there.
  const film = src === null ? null : `${take} ${src}`;
  const there = failed || film === null || startable === film;
  const load = !mount ? undefined : there ? 'there' : 'busy';
  useEffect(() => onLoad(rev.identifier, load), [onLoad, rev.identifier, load]);
  useEffect(
    () => () => onLoad(rev.identifier, undefined),
    [onLoad, rev.identifier]
  );
  // Gone, or another in its place: it stops loading.
  useEffect(() => {
    const v = video.current;
    return v && film ? () => letGo(v) : undefined;
  }, [film]);

  // The one on screen plays; the others wait. The viewer starts the next one itself as a move to
  // it starts, and puts the others back at their start once they are off screen.
  useEffect(() => {
    playNow.current = play;
    const v = video.current;
    if (!v || moving.current !== undefined) return;
    if (play) playVideo(v, mutedNow.current, () => blocked.current());
    else v.pause();
  }, [play, film, moving]);

  // A file that does not say how long it is (a WebM recorded in a browser says Infinity until it
  // has played to the end) uses the length its Rev gives.
  const knownMs = doc?.media.durationMs || rev.durationMs;
  const lengthMs = useRef(knownMs);
  useEffect(() => {
    lengthMs.current = knownMs;
  }, [knownMs]);
  useEffect(() => {
    const start = () => {
      const v = video.current;
      if (v) playVideo(v, mutedNow.current, () => blocked.current());
    };
    register(rev.identifier, {
      start,
      stop: () => video.current?.pause(),
      rewind: () => {
        const v = video.current;
        if (!v) return false;
        if (!v.paused) v.pause();
        if (bar.current) bar.current.style.transform = 'scaleX(0)';
        if (!v.played.length || loadedFor(v, Infinity)) {
          if (v.currentTime > 0) v.currentTime = 0;
          return false;
        }
        setShownSrc(null);
        setBrokenSrc(null);
        setTake((n) => n + 1);
        return true;
      },
      settle: () => {
        const v = video.current;
        if (!v) return;
        if (!playNow.current) v.pause();
        else if (v.paused) start();
      },
      replay: () => {
        const v = video.current;
        if (!v) return;
        v.currentTime = 0;
        if (playNow.current) start();
      },
      wake: () => {
        const v = video.current;
        if (!v) return;
        v.preload = 'auto';
        if (!v.paused || v.seeking || v.readyState < 1) return;
        const now = v.currentTime;
        v.currentTime = now;
      },
      progress: () => {
        const v = video.current;
        if (!v) return 0;
        if (v.ended) return 1;
        const d = playLength(v.duration, lengthMs.current);
        return d > 0 ? Math.min(1, v.currentTime / d) : 0;
      },
      seek: (seconds, to = false) => {
        const v = video.current;
        if (!v) return;
        const d = playLength(v.duration, lengthMs.current);
        const want = to ? seconds : v.currentTime + seconds;
        v.currentTime = Math.max(0, d > 0 ? Math.min(want, d - 0.1) : want);
      },
    });
    return () => register(rev.identifier, null);
  }, [register, rev.identifier]);

  // Its first picture painted (also while it waits, paused, beside the one on screen).
  useEffect(() => {
    const v = video.current;
    if (!v || !src) return;
    let dead = false;
    let frame = 0;
    let timer = 0;
    // The stand-in poster over it goes in the same frame as its picture comes, not a render (and
    // a fade) later: on a busy phone that is a few frames of the poster over the playing video.
    const still = v
      .closest('.rev-stage')
      ?.querySelector<HTMLElement>(':scope > .rev-stage-poster');
    const painted = () => {
      if (dead) return;
      if (still) still.style.visibility = 'hidden';
      setShownSrc(src);
    };
    const rvfc = typeof v.requestVideoFrameCallback === 'function';
    // The next picture the screen shows.
    const next = () => {
      if (!rvfc) return;
      v.cancelVideoFrameCallback(frame);
      frame = v.requestVideoFrameCallback(painted);
    };
    // The same, or (without that call, or should it not come for a picture at rest) a moment
    // after there is one.
    const watch = () => {
      next();
      window.clearTimeout(timer);
      timer = window.setTimeout(painted, rvfc ? 300 : 60);
    };
    // Never played: until it is played or moved, a browser shows a video's poster instead of its
    // first picture (Android's own grey one, for a video without one). Put at its start as soon
    // as it can be, it shows that picture once it has it, and the first picture it shows from
    // then on is its own (before its "seeked", which may come after that picture).
    const onMeta = () => {
      if (v.paused && !v.seeking && !v.played.length && !v.currentTime)
        v.currentTime = 0;
      next();
    };
    const onData = () => {
      if (!v.seeking) watch();
    };
    if (v.readyState >= 1) onMeta();
    if (v.readyState >= 2) onData();
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('loadeddata', onData);
    v.addEventListener('seeked', watch);
    v.addEventListener('playing', watch);
    return () => {
      dead = true;
      if (rvfc) v.cancelVideoFrameCallback(frame);
      window.clearTimeout(timer);
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('loadeddata', onData);
      v.removeEventListener('seeked', watch);
      v.removeEventListener('playing', watch);
      // Its video goes or changes: the poster shows again until the next one has a picture.
      if (still) still.style.visibility = '';
    };
  }, [src, film]);

  // Enough of it is there: the others may load. Not the next one and never played yet: the browser
  // stops loading it then. As the next one (or played, or a finger heading for it: playVideo, wake)
  // it loads on.
  useEffect(() => {
    const v = video.current;
    if (!v || !film) return;
    if (!light) v.preload = 'auto';
    const look = () => {
      const some = loadedFor(v, READY_AHEAD_S);
      if (some || v.readyState >= 4) setStartable(film);
      if (light && some && v.paused && !v.played.length && !onNow.current)
        v.preload = 'metadata';
    };
    const events = ['progress', 'loadeddata', 'canplaythrough', 'suspend'];
    for (const type of events) v.addEventListener(type, look);
    look();
    return () => {
      for (const type of events) v.removeEventListener(type, look);
    };
  }, [film, light]);
  useEffect(() => {
    if (load !== 'busy') return;
    const t = window.setTimeout(() => setStartable(film), LONG_WAY_MS);
    return () => window.clearTimeout(t);
  }, [load, film]);

  useEffect(() => {
    mutedNow.current = muted;
    if (video.current) video.current.muted = muted;
  }, [muted]);

  // Its line. While the video plays, the line runs to its end by itself, drawn without the page
  // (which then is free for a finger), and starts again from where the video is whenever that
  // changes: a pause, a move in it, another speed, or a stall.
  useEffect(() => {
    const v = video.current;
    const line = bar.current;
    if (!v || !film || !line) return;
    let run: Animation | null = null;
    // Where it started (part of the line) and how long it takes to the end (ms).
    let from = 0;
    let ms = 0;
    const length = () => playLength(v.duration, knownMs);
    const draw = () => {
      run?.cancel();
      run = null;
      const d = length();
      const part = v.ended ? 1 : d > 0 ? Math.min(1, v.currentTime / d) : 0;
      line.style.transform = `scaleX(${part})`;
    };
    const go = () => {
      draw();
      const d = length();
      const rate = v.playbackRate > 0 ? v.playbackRate : 1;
      if (v.paused || d <= 0 || typeof line.animate !== 'function') return;
      from = Math.min(1, v.currentTime / d);
      ms = ((d - Math.min(d, v.currentTime)) / rate) * 1000;
      if (ms < 50) return;
      run = line.animate(
        [{ transform: `scaleX(${from})` }, { transform: 'scaleX(1)' }],
        { duration: ms, easing: 'linear', fill: 'forwards' }
      );
    };
    // A few times a second: still with the video? (It can stall without saying so.)
    const check = () => {
      if (v.paused) return;
      const d = length();
      const t = run?.currentTime;
      if (!run || typeof t !== 'number' || d <= 0) return go();
      const shown = from + (1 - from) * Math.min(1, t / ms);
      if (Math.abs(shown * d - v.currentTime) > 0.3) go();
    };
    const events: [string, () => void][] = [
      ['playing', go],
      ['seeked', go],
      ['ratechange', go],
      ['durationchange', go],
      ['pause', draw],
      ['waiting', draw],
      ['ended', draw],
      ['timeupdate', check],
    ];
    for (const [type, fn] of events) v.addEventListener(type, fn);
    go();
    return () => {
      run?.cancel();
      for (const [type, fn] of events) v.removeEventListener(type, fn);
    };
  }, [film, knownMs, at]);

  // The one on screen is what the phone's lock screen and notification show: the first line of
  // its words (or whose Rev it is), its channel and its poster.
  const title = revCardTitle(wordsOf(doc), rev.name);
  useEffect(() => {
    if (!on) return;
    media.current?.card({
      title,
      artist: rev.name,
      album: 'Q-Tube',
      artwork: poster,
    });
  }, [on, title, rev.name, poster, media]);

  /** Out of the Revs, also when that page is the one under them. */
  const openChannel = () => {
    closeRevViewer();
    navigate(channelPath(rev.name));
  };
  const ago = revAgo(rev.created);
  // Its video is late or stopped for more: its line breathes. A spinner shows only while the node
  // itself has to fetch the Rev, never between Revs.
  const late = on && play && !failed && ready === true && (!showing || stalled);
  return (
    <>
      <div className="rv-stage">
        <RevStage
          media={doc ? doc.media : null}
          frame={doc ? doc.frame : null}
          layers={doc?.layers}
          posterSrc={poster}
          drawingSrc={drawing}
          videoSrc={src}
          videoKey={take}
          videoRef={video}
          showing={showing}
          links={on}
          videoProps={{
            muted,
            // The ones beside it load ahead too: their first picture is there before a move.
            preload: 'auto',
            onPlaying: () => setStalled(false),
            onPause: () => setStalled(false),
            onWaiting: () => setStalled(true),
            onEnded: () => onEnded(rev.identifier),
            // Aborted (1) is only a load given up for another; network (2), decode (3) and
            // not supported (4) leave it without a picture for good.
            onError: (e) => {
              const code = e.currentTarget.error?.code;
              if (code && code !== 1) setBrokenSrc(src);
            },
          }}
        />
        {on && !failed && ready === null && (
          <div className="rv-note" role="status">
            <span className="spinner lg" />
            {pct > 0 && pct < 100 && <span>{Math.round(pct)}%</span>}
          </div>
        )}
        {on && failed && (
          <div className="rv-note rv-note-failed" role="status">
            This Rev isn’t available right now.
          </div>
        )}
      </div>
      <header className="rv-head" data-clear={clear || undefined}>
        <div className="rv-lines" aria-hidden>
          {revs.map((r, i) => (
            <i key={r.identifier} data-late={(i === at && late) || undefined}>
              <b
                ref={i === at ? bar : undefined}
                style={
                  i === at
                    ? undefined
                    : {
                        transform: `scaleX(${i < at ? (left.get(r.identifier) ?? 1) : 0})`,
                      }
                }
              />
            </i>
          ))}
        </div>
        <div className="rv-head-row">
          <div className="rv-who">
            <button
              type="button"
              className="rv-face"
              aria-label={`Open ${rev.name}’s channel`}
              onClick={openChannel}
            >
              <Avatar name={rev.name} size={36} ring={false} />
            </button>
            <button type="button" className="rv-name" onClick={openChannel}>
              {rev.name}
            </button>
            {rev.created > 0 && <span className="rv-when">{ago}</span>}
          </div>
          {buttons}
        </div>
      </header>
      {rail}
      <div className="rv-shade" aria-hidden />
    </>
  );
});
