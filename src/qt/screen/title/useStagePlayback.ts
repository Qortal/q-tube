// The title page's player, as the Watch page runs its own (pages/Watch.tsx): the selected video's
// listing read with Q-Tube's reader, the file's state on the node once you press play, the stream
// address, where to start (your history) and the progress saves. Lazy module (screen mode only).
import { useEffect, useMemo, useRef, useState } from 'react';
import { saveProgress, useAccountKnown, useExtracts, useHistory, usePlaceState, usePoster, useResourceStatus, useSession, useVideo } from '../../lib/queries';
import { videoSrc } from '../../lib/service';
import { goOnTo, startPlace, wentOnTo } from '../../lib/startPlace.ts';
import { errorText, useSettings } from '../../lib/store';
import type { VideoDetail } from '../../lib/types';

/** What the stage plays: a Q-Tube listing (nearly every title), or a bare VIDEO file without one. */
export interface StageTarget {
  listing: { name: string; metadataId: string } | null;
  direct?: { name: string; identifier: string; service: string } | null;
  /** Shown while the listing loads and saved with your history. */
  title: string;
}

export interface StagePlayback {
  /** The listing as Q-Tube reads it (rowName, commentsId, created, raw, poster count…). */
  detail: VideoDetail | null;
  detailError: unknown;
  /** The listing's own image (the Watch page's poster). */
  poster: string | null;
  /** Preview frames (from the listing already read: no extra download). */
  frames: string[];
  src: string | null;
  ready: boolean;
  failed: boolean;
  status: string;
  progress: number;
  /** Where you stopped last time (seconds) and how long it is, from your history. */
  resume: { position: number; duration: number | null } | null;
  /** Where the player starts: kept from the moment playback of this video began. */
  startAt: number;
  /** `startAt` is a moment pressed in a text. */
  startExact: boolean;
  /** The place you stopped at last time is still being read: `startAt` may change. */
  startUnread: boolean;
  /** Start by itself. Not after a trailer that was opened while the video was paused. */
  autoPlay: boolean;
  /** What the player does now; null before it has shown any of this video. */
  phase: 'playing' | 'paused' | 'ended' | null;
  /** The trailer takes the stage: your place is saved, and the player comes back to it. */
  hold(): void;
  /** Play asked for while no video is up (after a held one was paused), or `at` this moment. */
  play(at?: number): void;
  onTime(t: number, d: number): void;
  onPause(t: number, d: number): void;
  onEnded(): void;
}

const keyOf = (t: StageTarget | null) => (t?.listing ? `${t.listing.name.toLowerCase()}/${t.listing.metadataId}` : t?.direct ? `${t.direct.service}/${t.direct.name}/${t.direct.identifier}` : '');

/**
 * `active`: the viewer asked to play (or `?play=1`). Before that nothing asks the node for the file,
 * so opening a title page costs no download. `fromStart` makes the next start begin at 0:00.
 * `video`: the player's element, when it is up.
 */
export function useStagePlayback(target: StageTarget | null, o: { active: boolean; fromStart: boolean; video(): HTMLVideoElement | null }): StagePlayback {
  const settings = useSettings();
  const listing = target?.listing ?? null;
  const name = listing?.name ?? '';
  const metadataId = listing?.metadataId ?? '';
  const video = useVideo(name, metadataId, Boolean(listing));
  const detail = video.data ?? null;
  const { data: poster } = usePoster(name, metadataId, Boolean(listing));
  const { data: frames } = useExtracts(name, metadataId, Boolean(listing) && Boolean(detail?.extracts));
  const { data: history } = useHistory();

  const videoRef = listing ? (detail?.videoRef ?? null) : (target?.direct ?? null);
  const status = useResourceStatus(o.active ? videoRef : null);
  const src = o.active && videoRef ? videoSrc(videoRef) : null;
  const st = status.data?.status;
  const notPublished = st === 'NOT_PUBLISHED';
  const statusText = video.error
    ? errorText(video.error)
    : !status.data
      ? 'Contacting your node…'
      : notPublished
        ? 'This video is not on the network (it may have been removed).'
        : st === 'BUILDING' || st === 'DOWNLOADED' || st === 'BUILT' || st === 'READY'
          ? 'Preparing the video…'
          : st === 'MISSING_DATA'
            ? 'Some pieces are missing on the network — still trying…'
            : `Fetching from the Qortal network${status.data.totalChunkCount ? ` · ${status.data.localChunkCount ?? 0}/${status.data.totalChunkCount} pieces` : ''}`;

  const resume = useMemo(() => {
    if (!listing) return null;
    const who = name.toLowerCase();
    const h = history?.find((x) => x.metadataId === metadataId && x.name.toLowerCase() === who);
    return h && h.position > 0 ? { position: h.position, duration: h.duration } : null;
  }, [history, listing, name, metadataId]);

  // The start point is taken when playback of this video begins: the saved position moves every
  // few seconds and must not seek the player again.
  const key = keyOf(target);
  const [captured, setCaptured] = useState<{ key: string; at: number; auto: boolean; exact?: boolean; unread?: boolean } | null>(null);
  const live = !settings.resume || o.fromStart ? 0 : startPlace(resume, wentOnTo(key));
  // As the app opens, the account whose history has that place is still being asked for: the video
  // waits for it a moment (as on the Watch page). If it comes later, the video goes there then.
  const session = useSession();
  const place = usePlaceState();
  const unread = Boolean(listing) && settings.resume && settings.keepHistory && !o.fromStart && place !== 'read';
  if (o.active) {
    if (!captured || captured.key !== key) setCaptured({ key, at: live, auto: true, unread });
    else if (captured.unread && !unread) setCaptured({ ...captured, at: live, unread });
  } else if (captured) setCaptured(null);
  const from = o.active && captured?.key === key ? captured : { at: live, auto: true, unread };
  const ready = st === 'READY' && !(from.unread && place === 'wait');
  const taken = captured?.key === key;
  useEffect(() => {
    if (taken && !unread) goOnTo('');
  }, [taken, unread, key]);
  const [seen, setSeen] = useState<{ key: string; phase: 'playing' | 'paused' | 'ended' } | null>(null);
  const mark = (phase: 'playing' | 'paused' | 'ended') => setSeen((s) => (s?.key === key && s.phase === phase ? s : { key, phase }));

  // ------------------------------------------------------------ history (as Watch)

  const vid = metadataId.replace(/_metadata$/, '');
  const title = detail?.title || target?.title || '';
  const playback = useRef({ time: 0, duration: 0, playing: false });
  // The account's saved place is still to be read: it is not written over.
  const accountKnown = useAccountKnown();
  const holdSaves = Boolean(from.unread && (session || !accountKnown));
  const latest = useRef({ name, vid, metadataId, title, src, holdSaves, created: detail?.created ?? null, category: detail?.category ?? null });
  useEffect(() => {
    latest.current = { name, vid, metadataId, title, src, holdSaves, created: detail?.created ?? null, category: detail?.category ?? null };
  });
  const save = (position: number, duration: number | null, force: boolean) => {
    if (!listing || holdSaves) return;
    saveProgress({ name, identifier: vid, metadataId, title, position, duration, created: detail?.created, category: detail?.category }, force);
  };
  // Another video on the stage (the next episode): what played so far is kept first.
  useEffect(() => {
    playback.current = { time: 0, duration: 0, playing: false };
    return () => {
      const l = latest.current;
      const p = playback.current;
      if (!l.src || !l.metadataId || l.holdSaves || p.time <= 0) return;
      saveProgress({ name: l.name, identifier: l.vid, metadataId: l.metadataId, title: l.title, position: p.time, duration: p.duration || null, created: l.created, category: l.category }, true);
    };
  }, [key]);

  return {
    detail,
    detailError: video.error,
    poster: poster ?? null,
    frames: frames ?? [],
    src,
    ready,
    failed: notPublished || Boolean(video.error && listing),
    status: statusText,
    progress: (status.data?.percentLoaded ?? 0) / 100,
    resume,
    startAt: from.at,
    startExact: Boolean(captured?.exact && taken),
    startUnread: Boolean(from.unread),
    autoPlay: from.auto,
    phase: o.active && seen?.key === key ? seen.phase : null,
    hold() {
      const p = playback.current;
      if (p.time <= 0) return;
      save(p.time, p.duration || null, true);
      const ended = seen?.key === key && seen.phase === 'ended';
      if (o.active) setCaptured({ key, at: ended ? 0 : p.time, auto: p.playing, unread: from.unread });
      playback.current = { ...p, playing: false };
    },
    play(at) {
      if (at != null) setCaptured({ key, at, auto: true, exact: true });
      else setCaptured((c) => (c && !c.auto ? { ...c, auto: true } : c));
    },
    onTime(t, d) {
      // Moving the seek bar of a paused video reports its time too.
      const el = o.video();
      const playing = !el?.paused;
      playback.current = { time: t, duration: d, playing };
      mark(playing ? 'playing' : el?.ended ? 'ended' : 'paused');
      save(t, d || null, false);
    },
    onPause(t, d) {
      playback.current = { time: t, duration: d, playing: false };
      mark('paused');
      save(t, d || null, true);
    },
    onEnded() {
      playback.current = { ...playback.current, playing: false };
      mark('ended');
      const d = detail?.duration ?? playback.current.duration ?? 0;
      save(d, d || null, true);
    },
  };
}
