// A movie's or a TV series' page in screen mode, laid out as Subscreen's title page: the player
// (stage), the poster, what it is, what you can do, its rating and description; then the episodes,
// collections, cast and crew, Super Likes & tips and comments, "More like this". Ratings, credits,
// tips and comment threads are Subscreen's, so both apps show the same ones.
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, Clock, Copy, Download, Film, Layers, Loader2, Pause, Pencil, Play, RotateCcw, RotateCw, Tags, Tv, Video, X } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { QdnLoader } from '../../components/QdnLoader';
import { LikersLine } from '../../components/Likers';
import { PagePlayer } from '../../components/PagePlayer';
import type { QPlayerHandle } from '../../components/QPlayer';
import { Comments, LikeBar, SuperLikeButton, SuperLikes, type SupportItem } from '../../components/QSocial';
import { RichText } from '../../components/RichText';
import { useRunsPast } from '../../lib/useRunsPast';
import { openPlaylistEditor } from '../../components/playlist/actions';
import { Avatar, Banner, Button, Skeleton } from '../../components/ui';
import { copyAndSay } from '../../lib/clipboard';
import { isGo } from '../../lib/core';
import { downloadVideo } from '../../lib/downloadVideo';
import { parseChapters } from '../../lib/format';
import { scrollMotion } from '../../lib/motion';
import { fetchRawVideoDocument } from '../../lib/metaDoc';
import { leaveWatch, useMinimizeGesture } from '../../lib/minimize';
import { setActivePlayer } from '../../lib/playerBus';
import { keepInBar, usePlayerHost } from '../../lib/playerHost';
import { useCard, useResourceStatus, useSession, useToggleSaved, useWatchLater } from '../../lib/queries';
import { useKeep } from '../../lib/gone';
import { letGoRef } from '../../lib/letGo';
import { channelPath, Link, navigate, setQuery, watchPath } from '../../lib/router';
import { useTitleTips, useTrailer } from '../../lib/screenQueries';
import type { SaveStage } from '../../lib/saveNotes';
import { isMine, videoSrc } from '../../lib/service';
import { errorText, toast, useSettings, useUi } from '../../lib/store';
import { CATEGORY_MOVIES, CATEGORY_SERIES, isScreenCategory, peekGroupedSeries, screenTitlePath, seriesForEpisode, titleKey, videoTitleRef, type CatalogItem, type TitleRef, type VideoRef } from '../../lib/subscreen';
import { genreTags } from '../../lib/genres';
import { formatDuration, formatQuality, formatTimeLeft, resolveCatalogQuality, titleRuntime } from '../../lib/subscreen/utils/media';
import { publisherNames } from '../../lib/subscreen/utils/publishers';
import { titleQortalLink } from '../../lib/subscreen/utils/qortalLinks';
import { titleYear } from '../../lib/subscreen/utils/releaseYear';
import { formatSeriesCatalogMeta, groupedIdOf } from '../../lib/subscreen/utils/seriesGroup';
import { episodeRef, sameDocument } from '../../lib/subscreen/utils/titleOwnership';
import { threadFor, type CommentThread, type ThreadSource } from '../../lib/threads';
import type { VideoDetail } from '../../lib/types';
import { goOnTo, startPlace } from '../../lib/startPlace.ts';
import { watchedShare } from '../../lib/watched.ts';
import { queueKey, useWatchQueue, type QueuedVideo, type WatchQueue } from '../../lib/watchQueue';
import { PosterArt, progressFor, useProgressMap } from '../shared';
import { CastCrew } from './CastCrew';
import { EpisodeGrid } from './EpisodeGrid';
import { CollectionRows, MoreInCategory, MoreLikeThis, MoreSeriesOnTap } from './MoreLikeThis';
import { RatingBlock } from './RatingBlock';
import { bareVideo, episodeCode, episodeName, listingKey, listingOfEpisode, listingOfRef, useImageShape, useResumeEpisode, useTitleCredits, useTitleResult } from './titleData';
import { useStagePlayback, type StagePlayback, type StageTarget } from './useStagePlayback';
import '../../styles/screen.css';
import '../../styles/screen-title.css';
import { useHiddenNames } from '../../lib/hidden';

const SUBSCREEN_NAME = 'subscreen';
/** Lines shown before Show more (the same number folds the text in screen-title.css). */
const DESCRIPTION_LINES = 6;

const realPublishers = (item: CatalogItem) => publisherNames(item).filter((n) => n && n.toLowerCase() !== SUBSCREEN_NAME);

/** "12 min left"; "Watched · 1 min left" for one whose card shows it as finished but that was not left in its last seconds. */
function timeLeftOf(resume: { position: number; duration: number | null }): string {
  const left = resume.duration ? formatTimeLeft(resume.duration - resume.position) : '';
  return left && watchedShare(resume.position, resume.duration) === 1 ? `Watched · ${left}` : left || '';
}

// ---------------------------------------------------------------- the stage (player and backdrop)

const canHover = () => Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);

/**
 * The picture behind the play button: the poster when it is wider than tall; else the first
 * preview frame; else the poster blurred and dimmed. A tall poster is never stretched over 16:9.
 * With a mouse, pointing at it plays the preview frames, as on video cards (they are read with
 * the listing already: nothing more is fetched).
 */
function StageCover({ poster, frame, frames, label, busy, resume, onPlay, onStartOver }: { poster: string | null; frame: string | null; frames: string[]; label: string; busy: boolean; resume: { ratio: number; caption: string } | null; onPlay(): void; onStartOver?: () => void }) {
  const shape = useImageShape(poster);
  const mode = poster && shape === 'landscape' ? 'poster' : poster && shape === undefined ? 'wait' : frame ? 'frame' : poster ? 'blur' : 'none';
  const src = mode === 'poster' || mode === 'blur' ? poster : mode === 'frame' ? frame : null;
  const [hovering, setHovering] = useState(false);
  const [tick, setTick] = useState(0);
  const delay = useRef<number | null>(null);
  useEffect(() => {
    if (!hovering || frames.length < 2) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 650);
    return () => clearInterval(t);
  }, [hovering, frames.length]);
  useEffect(() => () => void (delay.current && clearTimeout(delay.current)), []);
  const shown = hovering && frames.length > 1 ? tick % frames.length : -1;
  return (
    <div
      className={clsx('scr-stage-cover', `is-${mode}`, shown >= 0 && 'is-previewing')}
      data-backdrop={mode}
      onMouseEnter={() => {
        if (!canHover()) return;
        delay.current = window.setTimeout(() => {
          setTick(0);
          setHovering(true);
        }, 350);
      }}
      onMouseLeave={() => {
        if (delay.current) clearTimeout(delay.current);
        setHovering(false);
      }}
    >
      {src && <img className="scr-stage-img" src={src} alt="" aria-hidden="true" decoding="async" draggable={false} />}
      {shown >= 0 && frames.map((f, n) => <img key={n} className={clsx('scr-stage-frame', shown === n && 'show')} src={f} alt="" aria-hidden="true" draggable={false} />)}
      <div className="scr-stage-shade" aria-hidden="true" />
      <div className="scr-stage-center">
        <button type="button" className="scr-stage-play" onClick={onPlay} disabled={busy} aria-label={label}>
          {busy ? <Loader2 className="spin" /> : <Play fill="currentColor" />}
        </button>
        <span className="scr-stage-label">{label}</span>
        {resume?.caption && <span className="scr-stage-left">{resume.caption}</span>}
      </div>
      {onStartOver && (
        <button type="button" className="qp-chip scr-stage-over" onClick={onStartOver}>
          <RotateCcw /> Start over
        </button>
      )}
      {resume && resume.ratio > 0 && (
        <div className="scr-stage-progress" aria-hidden="true">
          <i style={{ width: `${Math.round(Math.min(1, resume.ratio) * 100)}%` }} />
        </div>
      )}
      {shown >= 0 && (
        <div className="scr-stage-bar" aria-hidden="true">
          {frames.map((_, n) => (
            <i key={n} className={shown === n ? 'on' : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A trailer on the stage, muted, with its own controls; the node fetches it first. */
function TrailerStage({ video, onClose }: { video: { name: string; identifier: string; service: string }; onClose(): void }) {
  const status = useResourceStatus(video);
  const st = status.data?.status;
  const ready = st === 'READY';
  const text = !status.data ? 'Contacting your node…' : st === 'NOT_PUBLISHED' ? 'This trailer is not on the network.' : 'Fetching the trailer…';
  return (
    <div className="scr-stage-trailer">
      {ready ? (
        <video ref={letGoRef} src={videoSrc(video)} muted autoPlay playsInline controls aria-label="Trailer (muted)" />
      ) : (
        <div className="qp-cover qp-cover-loading">
          <QdnLoader status={text} progress={(status.data?.percentLoaded ?? 0) / 100} />
        </div>
      )}
      <button type="button" className="qp-chip scr-stage-close" onClick={onClose}>
        <X /> Close trailer
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- small pieces

function Notice({ title, children, onRetry }: { title?: string; children: React.ReactNode; onRetry?: () => void }) {
  // The next movie can fail to open while the player is in full screen: there is nothing to play there.
  useEffect(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);
  return (
    <div className="scr-title-notice">
      {title && <h1 className="scr-title-name">{title}</h1>}
      <Banner tone="info" action={onRetry ? <Button size="sm" icon={<RotateCw />} onClick={onRetry}>Try again</Button> : undefined}>
        {children}
      </Banner>
      <div className="row gap-8 wrap mt-16">
        <Button size="sm" icon={<Film />} onClick={() => navigate('/?cat=1')}>
          Movies
        </Button>
        <Button size="sm" icon={<Tv />} onClick={() => navigate('/?cat=2')}>
          TV Series
        </Button>
      </div>
    </div>
  );
}

function TitleSkeleton() {
  return (
    <div className="scr-title" role="status" aria-label="Loading">
      <div className="scr-title-grid">
        <div className="scr-title-stage">
          <Skeleton style={{ aspectRatio: '16 / 9', height: 'auto' }} r={14} />
        </div>
        <div className="scr-title-poster">
          <Skeleton style={{ aspectRatio: '2 / 3', height: 'auto' }} r={12} />
        </div>
        <div className="scr-title-info col gap-10">
          <Skeleton h={28} w="80%" />
          <Skeleton h={14} w="50%" />
        </div>
      </div>
    </div>
  );
}

function Description({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const long = useRunsPast(body, DESCRIPTION_LINES, text);
  if (!text.trim()) return null;
  return (
    <div className={clsx('scr-desc', long && !open && 'is-folded')}>
      {label && <div className="scr-desc-label">{label}</div>}
      <div ref={body} className="scr-desc-text">
        <RichText text={text} mentions="known" />
      </div>
      {long && (
        <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  );
}

function SaveLater({ v }: { v: { name: string; identifier: string; metadataId: string; title: string; created: number | null } | null }) {
  const { data: later } = useWatchLater();
  const toggle = useToggleSaved();
  const saved = Boolean(v && later?.some((x) => x.name.toLowerCase() === v.name.toLowerCase() && x.metadataId === v.metadataId));
  return (
    <Button size="sm" icon={saved ? <Check /> : <Clock />} className={clsx(saved && 'on')} disabled={!v} onClick={() => v && toggle.mutate({ video: v })} data-tip={saved ? 'Remove from Watch later' : 'Save to Watch later'}>
      {saved ? 'Saved' : 'Save'}
    </Button>
  );
}

interface FileJob {
  key: string;
  /** "S01E02", to name it once another episode is selected; '' for a movie. */
  code: string;
  ref: VideoDetail['videoRef'];
  title: string;
  size?: number;
  mimeType?: string;
  /** Its listing (the picture in Notifications) and this page for it. */
  listingName: string;
  metadataId: string;
  open: string;
}

/**
 * Saves the video it was pressed for, also when another episode is picked before its file is here.
 * Once the host says it is saved: "Downloaded" (not "Saved", which is Watch later's) until you
 * leave that video (another episode, another page) or save it again. The save is followed in
 * Notifications (lib/saves.ts), also once the page is left.
 */
function DownloadFile({ detail: d, code }: { detail: VideoDetail | null; code: string }) {
  const [job, setJob] = useState<FileJob | null>(null);
  const [stage, setStage] = useState<SaveStage>('wait');
  const [progress, setProgress] = useState<number | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const key = d ? `${d.rowName}/${d.metadataId}` : '';
  // The video shown now ('' while its listing is not here), and whether the page is still open:
  // a save that ends while another episode is loading still gives the button back.
  const here = useRef(key);
  useEffect(() => {
    here.current = key;
  }, [key]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Leaving the video ends its "Downloaded".
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setSaved(null);
  }
  // The node fetches the file first (as for playing), then it is saved.
  const start = (j: FileJob) => {
    setJob(j);
    setStage('wait');
    setProgress(null);
    void downloadVideo(
      { what: 'video', ...j.ref, title: j.title, size: j.size, mimeType: j.mimeType, listing: { name: j.listingName, metadataId: j.metadataId }, open: j.open },
      {
        onStage: (s) => alive.current && setStage(s),
        onProgress: (p) => alive.current && setProgress(p),
      },
    ).then((done) => {
      if (!alive.current) return;
      if (done === 'saved' && j.key === here.current) setSaved(j.key);
      setProgress(null);
      setJob(null);
    });
  };
  const done = !job && Boolean(key) && saved === key;
  const of = job && job.key !== key && job.code ? ` ${job.code}` : '';
  const label = !job ? (done ? 'Downloaded' : 'Download') : stage === 'wait' ? `Preparing${of}…` : progress != null ? `${of ? `${of.trim()} · ` : ''}${Math.round(progress * 100)}%` : `Saving${of}…`;
  // While it saves the button keeps the focus (only marked unavailable, a press does nothing), and
  // the end is read out to screen readers (a failure is, in its message).
  return (
    <>
      <Button
        size="sm"
        icon={job ? <Loader2 className="spin" /> : done ? <Check /> : <Download />}
        className={clsx(done && 'on')}
        disabled={!d}
        aria-disabled={Boolean(job) || undefined}
        onClick={() => {
          if (!d || job) return;
          setSaved(null);
          start({ key, code, ref: d.videoRef, title: d.title, size: d.fileSize ?? undefined, mimeType: d.videoType, listingName: d.rowName, metadataId: d.metadataId, open: screenTitlePath(videoTitleRef(d.rowName, d.metadataId)) });
        }}
        data-tip={done ? 'Saved on this device · Press to save it again' : 'Save the video file'}
      >
        {label}
      </Button>
      <span className="sr-only" role="status">
        {done ? (code ? `${code} downloaded` : 'Video downloaded') : ''}
      </span>
    </>
  );
}

/**
 * The publisher's Edit: always on the listing as published now. The copy this page holds has no
 * poster or preview frames, so saving over it would drop them.
 */
function EditListing({ detail }: { detail: VideoDetail }) {
  const openStudio = useUi((s) => s.openStudio);
  const [reading, setReading] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const open = async () => {
    setReading(true);
    try {
      const raw = await fetchRawVideoDocument(detail.rowName, detail.metadataId);
      if (here.current) openStudio({ kind: 'edit', video: { ...raw, id: detail.metadataId, user: detail.rowName, created: detail.created, updated: detail.updated } });
    } catch (e) {
      if (here.current) toast.fail('Could not open the editor', e);
    }
    setReading(false);
  };
  return (
    <Button size="sm" icon={<Pencil />} loading={reading} onClick={() => void open()}>
      Edit
    </Button>
  );
}

interface VideoInput {
  name: string;
  metadataId: string;
  created: number | null;
}

// The subtitle languages in one line; it brings their names with it.
const SubsLine = lazy(() => import('../../components/subtitles/SubsLine'));
// Its owner's window for the genres.
const GenresDialog = lazy(() => import('../../components/GenresDialog'));

// Memoised, as the rows below the player: the page renders again at every progress save.
const Cast = memo(CastCrew);

/** Super Likes, tips and comments. */
const Community = memo(function Community({ video, tips, tipsLoading, showComments, thread, metadataId, owner }: { video: VideoInput | null; tips: SupportItem[]; tipsLoading: boolean; showComments: boolean; thread: CommentThread | null | undefined; metadataId: string | null; owner: string }) {
  return (
    <div className="scr-community">
      {video && <SuperLikes key={video.metadataId} v={video} extra={{ items: tips, loading: tipsLoading }} talk={showComments} thread={thread} />}
      {showComments &&
        (thread === undefined ? (
          <section className="comments">
            <Skeleton h={14} w="30%" />
          </section>
        ) : (
          thread && <Comments metadataId={metadataId ?? thread.primary} owner={owner} thread={thread} superlike={video} />
        ))}
    </div>
  );
});

/**
 * The first of the picks plays next, labelled "Picked by …": those still to come from the video
 * before, then this publisher's. As on the Watch page, channels you hid, deleted videos and those the
 * same chain of picks already played are passed over. `here`: this page's video.
 */
function usePickUpNext(stage: StagePlayback, enabled: boolean, here: string) {
  const hidden = useHiddenNames();
  const keep = useKeep();
  const [queue] = useState<WatchQueue>(() => useWatchQueue.getState().take(here) ?? { items: [], played: [] });
  // The picks armed for this page stay while it shows (a reload); any other way here clears them.
  useEffect(() => {
    if (!useWatchQueue.getState().take(here)) useWatchQueue.getState().clear();
    return () => {
      // (The mini player keeps them: its video opens this page again.)
      const now = usePlayerHost.getState().session?.item;
      if (now && queueKey(now) === here) return;
      if (useWatchQueue.getState().take(here)) useWatchQueue.getState().clear();
    };
  }, [here]);
  const by = stage.detail?.rowName ?? '';
  const watchNext = stage.detail?.watchNext;
  const picks = useMemo(() => {
    if (!enabled) return [];
    const seen = new Set([here, ...queue.played]);
    const names = new Set(hidden.map((n) => n.toLowerCase()));
    const out: QueuedVideo[] = [];
    for (const w of [...queue.items, ...(watchNext ?? []).map((p) => ({ name: p.name, metadataId: p.identifier, by }))]) {
      const k = queueKey(w);
      if (seen.has(k) || names.has(w.name.toLowerCase()) || !keep(w.name, w.metadataId)) continue;
      seen.add(k);
      out.push(w);
    }
    return out;
  }, [enabled, here, queue, hidden, keep, watchNext, by]);
  // One that cannot be read makes way for the one after it (also while the node is asked for it again).
  const [first, second] = picks;
  const a = useCard(first?.name ?? '', first?.metadataId ?? '', Boolean(first));
  const at = !a.data && a.errorUpdateCount > 0 ? 1 : 0;
  const b = useCard(second?.name ?? '', second?.metadataId ?? '', Boolean(second) && at === 1);
  const card = at ? b.data : a.data;
  return useMemo(() => {
    const pick = picks[at];
    if (!pick || !card) return null;
    // A pick may be any video: one that is not a movie or an episode opens on its watch page.
    const page = isScreenCategory(card.category) ? screenTitlePath(videoTitleRef(pick.name, pick.metadataId), { play: true }) : watchPath(pick.name, pick.metadataId);
    return {
      title: card.title,
      name: pick.name,
      metadataId: pick.metadataId,
      label: `Picked by ${pick.by}`.trim(),
      page,
      play: () => {
        useWatchQueue.getState().arm(pick, picks.slice(at + 1), [...queue.played.filter((p) => p !== here), here]);
        goOnTo(queueKey(pick));
        navigate(page);
      },
    };
  }, [picks, at, card, queue, here]);
}

/** The nearest episode after (`dir` 1) or before (-1) this one that its publisher did not delete. */
function episodeBeside(episodes: VideoRef[], from: number, dir: 1 | -1, keep: (name: string, id: string) => boolean): number | null {
  for (let i = from + dir; i >= 0 && i < episodes.length; i += dir) {
    const l = listingOfEpisode(episodes[i]);
    if (!l || keep(l.name, l.metadataId)) return i;
  }
  return null;
}

// ---------------------------------------------------------------- the page

export default function ScreenTitlePage({ titleRef, episode, play }: { titleRef: TitleRef; episode: number | null; play: boolean }): JSX.Element {
  const settings = useSettings();
  const session = useSession();
  const openStudio = useUi((s) => s.openStudio);
  // A link to a VIDEO file opens its listing (B.2: titles are DOCUMENT listings).
  const videoListing = titleRef.service === 'VIDEO' ? listingOfRef(titleRef) : null;
  const listingPath = videoListing ? screenTitlePath(videoTitleRef(videoListing.name, videoListing.metadataId), { episode: episode ?? undefined, play }) : null;
  useEffect(() => {
    if (listingPath) navigate(listingPath, { replace: true });
  }, [listingPath]);
  const result = useTitleResult(videoListing ? videoTitleRef(videoListing.name, videoListing.metadataId) : titleRef);
  const loaded = result.data;
  const item = loaded?.status === 'ok' ? loaded.item : null;
  const category = item?.category ?? 0;
  const playlistRoute = titleRef.service === 'PLAYLIST';
  // Neither a movie nor an episode (a link made by hand): its page is the watch page.
  const plainPath = titleRef.service === 'DOCUMENT' && category > 0 && !isScreenCategory(category) ? watchPath(titleRef.name, titleRef.identifier) : null;
  useEffect(() => {
    if (plainPath) navigate(plainPath, { replace: true });
  }, [plainPath]);

  // ------------------------------------------------------------ an episode opened on its own: its series

  // You pressed play (or picked an episode); `?play=1` plays as soon as the title is known.
  const [started, setStarted] = useState(false);
  // Putting the series together reads every TV listing: on a phone only after a tap, here or on
  // "More series like this".
  const [scanAsked, setScanAsked] = useState(false);
  const [moreAsked, setMoreAsked] = useState(false);
  const scan = !isGo() || scanAsked;
  const grouped = item?.category === CATEGORY_SERIES && peekGroupedSeries().length > 0;
  // The node's cache may answer an episode with its whole series.
  const groupedHere = Boolean(!playlistRoute && item?.episodes?.length && item.category === CATEGORY_SERIES && titleKey(item.ref) !== titleKey(titleRef));
  const lonelyEpisode = Boolean(!playlistRoute && item && !item.episodes?.length && item.category === CATEGORY_SERIES);
  const series = useQuery({
    queryKey: ['scr', 'seriesOf', titleKey(titleRef), scan, !scan && grouped],
    queryFn: () => seriesForEpisode(titleRef, { scan }),
    enabled: lonelyEpisode,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const seriesItem = groupedHere ? item : (series.data ?? null);
  const seriesTarget = useMemo(() => {
    if (!seriesItem) return null;
    const index = (seriesItem.episodes ?? []).findIndex((ep) => sameDocument(episodeRef(ep), titleRef));
    return screenTitlePath(seriesItem.ref, { episode: index >= 0 ? index : undefined, play });
  }, [seriesItem, titleRef, play]);
  // Once you use the episode's own page, it stays (the series is offered as a link).
  const redirect = seriesTarget && !started && !moreAsked ? seriesTarget : null;
  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true });
  }, [redirect]);
  const resolving = lonelyEpisode && series.isLoading;

  // ------------------------------------------------------------ the selected episode and the stage

  const episodes = useMemo(() => (redirect ? [] : (item?.episodes ?? [])), [item?.episodes, redirect]);
  const isSeries = episodes.length > 0;
  const resumeIndex = useResumeEpisode(isSeries ? item : null);
  const selected = isSeries ? Math.min(Math.max(0, episode ?? resumeIndex ?? 0), episodes.length - 1) : 0;
  const playAsked = play && Boolean(item) && !plainPath && !redirect && !resolving && (episode != null || resumeIndex !== undefined);
  if (playAsked && !started) setStarted(true);
  const active = started || playAsked;
  // The address names the episode from the moment it plays: the one to resume moves on once this
  // one is nearly over. And `play` is done: Back or a reload does not start it again.
  const pinEpisode = active && isSeries && episode !== selected;
  const dropPlay = active && play;
  useEffect(() => {
    if (pinEpisode || dropPlay) setQuery({ ...(pinEpisode ? { episode: String(selected) } : {}), play: null }, { replace: true });
  }, [pinEpisode, dropPlay, selected]);
  const selectedEp = isSeries ? episodes[selected] : undefined;

  const target = useMemo<StageTarget | null>(() => {
    if (!item || redirect || plainPath) return null;
    if (selectedEp) return { listing: listingOfEpisode(selectedEp), direct: bareVideo(selectedEp), title: episodeName(selectedEp) || item.title };
    const own = listingOfRef(item.ref) ?? listingOfRef(titleRef);
    return { listing: own, direct: own ? null : bareVideo(item.videoReference ?? item.ref), title: item.title };
  }, [item, redirect, plainPath, selectedEp, titleRef]);
  const [fromStart, setFromStart] = useState(false);
  const [trailerOn, setTrailer] = useState(false);
  const player = useRef<QPlayerHandle>(null);
  const stage = useStagePlayback(target, { active, fromStart, video: () => player.current?.video ?? null });
  const detail = stage.detail;

  // The page's own title as both apps hash and thread it: a video by its row's name (B.2), a
  // playlist as routed.
  const ownRef = useMemo<TitleRef | null>(() => {
    if (!item) return null;
    if (playlistRoute || isSeries) return playlistRoute ? titleRef : item.ref;
    const own = listingOfRef(item.ref) ?? listingOfRef(titleRef);
    if (!own) return titleRef;
    if (!detail && !stage.detailError) return null;
    return videoTitleRef(detail?.rowName ?? own.name, own.metadataId);
  }, [item, playlistRoute, isSeries, titleRef, detail, stage.detailError]);
  // What its rating, tips, trailer and cast belong to: an episode's are its series' (B.2), so there
  // are none until the series is known, or every series was read and none lists the episode.
  const noSeries = lonelyEpisode && !seriesItem && scan && series.isSuccess && grouped;
  const titleItem = lonelyEpisode && !noSeries ? seriesItem : item;
  const canonical = lonelyEpisode && seriesItem ? seriesItem.ref : titleItem ? ownRef : null;

  const stageBox = useRef<HTMLDivElement>(null);
  useMinimizeGesture(stageBox, () => keepInBar(leaveWatch), { on: Boolean(active && item && !trailerOn && (target?.listing || target?.direct)), page: '.scr-title' });
  const start = (over = false, at?: number) => {
    setFromStart(over);
    setTrailer(false);
    setStarted(true);
    stage.play(at);
  };
  const canPlay = Boolean(target?.listing || target?.direct);
  const broken = usePlayerHost((s) => s.broken) && active && !trailerOn;
  const toggleTrailer = () => {
    if (!trailerOn) stage.hold();
    setTrailer(!trailerOn);
  };
  // The main button: starts the video, then pauses, resumes or replays it.
  const press = () => {
    if (!active || trailerOn) return start(false);
    if (broken) return player.current?.retry();
    const el = player.current?.video;
    if (el && !el.paused && !el.ended) return el.pause();
    if (el?.ended) player.current?.seek(0);
    else if (el) void el.play().catch(() => undefined);
    else stage.play();
    stageBox.current?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
  };
  const selectEpisode = useCallback(
    (index: number) => {
      setFromStart(false);
      setTrailer(false);
      setQuery({ episode: String(index) }, { replace: true });
      setStarted(true);
      // The cards sit below the stage on phones: bring the player into view.
      requestAnimationFrame(() => {
        const el = stageBox.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'center', behavior: scrollMotion() });
      });
    },
    [],
  );
  // What a card and a moment in a text ask for, as the page is now: neither the cards nor the
  // texts draw again for it.
  const asked = useRef<{ card(index: number): void; seek(seconds: number): void }>({ card() {}, seek() {} });
  useEffect(() => {
    asked.current = {
      // The card of the episode on the stage plays it, unless it plays already.
      card: (index) => {
        const el = player.current?.video;
        if (index === selected && active && (trailerOn || !el || el.paused || el.ended)) press();
        selectEpisode(index);
      },
      seek: (s) => {
        if (!canPlay) return;
        // Before Play, or under the trailer, there is no player to seek yet: it starts there.
        if (active && !trailerOn) player.current?.seek(s);
        else start(false, s);
        stageBox.current?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
      },
    };
  });
  const pickCard = useCallback((index: number) => asked.current.card(index), []);
  useEffect(() => setActivePlayer({ seek: (s) => asked.current.seek(s), time: () => player.current?.video?.currentTime ?? null }), []);
  // Started at a moment while the bar played this very video: its player goes on here, and jumps.
  const { startExact, startAt } = stage;
  useEffect(() => {
    const el = player.current?.video;
    if (startExact && active && el && el.readyState >= 1 && Math.abs(el.currentTime - startAt) > 1) player.current?.seek(startAt);
  }, [startExact, startAt, active]);

  // ------------------------------------------------------------ trailer, credits, tips, likes

  const trailerQ = useTrailer(canonical);
  const credits = useTitleCredits(canonical, titleItem);
  const publishers = useMemo(() => (item ? realPublishers(item) : []), [item]);
  const titlePublishers = useMemo(() => (titleItem ? realPublishers(titleItem) : []), [titleItem]);
  const tips = useTitleTips(canonical, titlePublishers);
  const tipItems = useMemo<SupportItem[]>(
    () => (tips.data ?? []).filter((t) => !t.pending).map((t) => ({ kind: 'tip', name: t.from, amount: t.amount, comment: t.message ?? '', created: t.created ?? 0, signature: t.signature })),
    [tips.data],
  );
  const videoInput = useMemo<VideoInput | null>(() => (detail ? { name: detail.rowName, metadataId: detail.metadataId, created: detail.created } : null), [detail]);
  const thread = useMemo(() => {
    if (!item) return undefined;
    // A series has one conversation, whatever episode plays.
    if (item.ref.service === 'PLAYLIST') return threadFor(item, null, groupedIdOf(item));
    if (target?.listing && !detail && !stage.detailError) return undefined; // the selected video is still loading
    const playing: ThreadSource | null = detail ? { ref: { service: 'DOCUMENT', name: detail.rowName, identifier: detail.metadataId }, commentsId: detail.commentsId, created: detail.created } : null;
    return threadFor(item, playing);
  }, [item, target?.listing, detail, stage.detailError]);

  // ------------------------------------------------------------ up next

  const keepEpisode = useKeep();
  const nextIndex = useMemo(() => (isSeries ? episodeBeside(episodes, selected, 1, keepEpisode) : null), [isSeries, episodes, selected, keepEpisode]);
  const prevIndex = useMemo(() => (isSeries ? episodeBeside(episodes, selected, -1, keepEpisode) : null), [isSeries, episodes, selected, keepEpisode]);
  /** That episode for the player, with the address that plays it in the mini player. */
  const stepTo = useCallback(
    (i: number) => {
      const l = listingOfEpisode(episodes[i]);
      const code = episodeCode(episodes[i], i, category);
      const name = episodeName(episodes[i]);
      return {
        title: name && name !== code ? `${code} · ${name}` : code,
        name: l?.name,
        metadataId: l?.metadataId,
        page: screenTitlePath(titleRef, { episode: i, play: true }),
        play: () => {
          goOnTo(l ? listingKey(l) : '');
          selectEpisode(i);
        },
      };
    },
    [episodes, category, titleRef, selectEpisode],
  );
  const pickUpNext = usePickUpNext(stage, !isSeries, queueKey({ name: titleRef.name, metadataId: titleRef.identifier }));
  const upNext = useMemo(() => (nextIndex != null ? stepTo(nextIndex) : pickUpNext), [nextIndex, stepTo, pickUpNext]);
  const previous = useMemo(() => (prevIndex != null ? stepTo(prevIndex) : null), [prevIndex, stepTo]);

  // ------------------------------------------------------------ what the player is told

  // Kept between renders: a new `meta` sets the system's media controls up again.
  const code = selectedEp ? episodeCode(selectedEp, selected, category) : '';
  const ownerName = detail?.rowName ?? publishers[0] ?? titleRef.name;
  const mediaTitle = item ? (code ? `${item.title} · ${code}` : item.title) : '';
  const meta = useMemo(() => ({ title: mediaTitle, artist: ownerName, artwork: stage.poster }), [mediaTitle, ownerName, stage.poster]);
  const chapters = useMemo(() => parseChapters(detail?.description || '', detail?.duration), [detail?.description, detail?.duration]);
  const mineVideo = Boolean(detail && isMine(detail.rowName));
  const playerVideo = useMemo(() => (detail ? { name: detail.rowName, metadataId: detail.metadataId, mine: mineVideo } : null), [detail, mineVideo]);

  // ------------------------------------------------------------ owner, document title, history

  const mineTitle = titlePublishers.some((n) => isMine(n));
  const movieListing = !isSeries && item ? (listingOfRef(item.ref) ?? listingOfRef(titleRef)) : null;
  const canEdit = Boolean(movieListing && mineVideo);
  // A series is a playlist: its editor has its genres too.
  const ownSeries = isSeries && canonical?.service === 'PLAYLIST' && isMine(canonical.name) ? canonical : null;
  const [genres, setGenres] = useState(false);
  useEffect(() => {
    if (item?.title) document.title = `${item.title} · Q-Tube`;
    return () => {
      document.title = 'Q-Tube';
    };
  }, [item?.title]);
  const progress = useProgressMap();
  const epProgress = useCallback((ep: Parameters<typeof listingOfEpisode>[0]) => {
    const l = listingOfEpisode(ep);
    return l ? progressFor(progress, { service: 'DOCUMENT', name: l.name, identifier: l.metadataId }) : null;
  }, [progress]);

  // Rows already on the page are not repeated in the endless grid at the end.
  const [relatedItems, setRelatedItems] = useState<CatalogItem[]>([]);
  const [collectionItems, setCollectionItems] = useState<CatalogItem[]>([]);
  const shownElsewhere = useMemo(() => [...relatedItems, ...collectionItems], [relatedItems, collectionItems]);

  // ------------------------------------------------------------ states before the title

  if (redirect || listingPath || plainPath) return <TitleSkeleton />;
  if (!loaded) {
    if (result.isError) return <Notice onRetry={() => void result.refetch()}>{errorText(result.error)}</Notice>;
    return <TitleSkeleton />;
  }
  if (loaded.status === 'removed') return <Notice title={loaded.placeholder?.title}>This title was removed by its publisher.</Notice>;
  if (!item) {
    if (result.retrying) return <TitleSkeleton />;
    return loaded.status === 'unavailable' ? (
      <Notice title={loaded.placeholder?.title} onRetry={() => void result.refetch()}>
        This title is not on your node yet. It may still be on its way from other nodes: try again in a minute.
      </Notice>
    ) : (
      <Notice onRetry={() => void result.refetch()}>This title could not be found. It may have been removed, or it has not reached your node yet.</Notice>
    );
  }

  // ------------------------------------------------------------ the page

  const year = titleYear(item);
  const kind = item.category === CATEGORY_SERIES ? 'series' : item.kind === 'playlist' && item.category === CATEGORY_MOVIES ? 'collection' : 'movie';
  const runtime = isSeries ? (kind === 'collection' ? `${episodes.length} ${episodes.length === 1 ? 'movie' : 'movies'}` : formatSeriesCatalogMeta(episodes)) : formatDuration(titleRuntime(item) || detail?.duration || undefined);
  const quality = formatQuality(resolveCatalogQuality(item));
  const resume = stage.resume;
  const resumable = settings.resume && startPlace(resume) > 5;
  const finished = Boolean(resume) && startPlace(resume) === 0;
  const playLabel = resumable ? (code ? `Continue ${code}` : 'Resume') : finished ? (code ? `Watch ${code} again` : 'Watch again') : code ? `Play ${code}` : 'Play';
  const coverResume = resumable && resume ? { ratio: resume.duration ? resume.position / resume.duration : 0, caption: timeLeftOf(resume) } : null;
  const phase = trailerOn || broken ? null : stage.phase;
  const pressLabel = broken ? 'Try again' : phase === 'playing' ? 'Pause' : phase === 'paused' ? (code ? `Continue ${code}` : 'Resume') : phase === 'ended' ? (code ? `Watch ${code} again` : 'Watch again') : playLabel;
  const fetching = active && !trailerOn && !stage.ready && !stage.failed;
  const v = detail ? { name: detail.rowName, identifier: detail.metadataId.replace(/_metadata$/, ''), metadataId: detail.metadataId, title: detail.title, created: detail.created } : null;
  const link = titleQortalLink(ownRef ?? titleRef, isSeries ? { episode: selected, series: item } : undefined);
  const description = isSeries ? item.description : detail?.description || item.description;
  const episodeText = isSeries && detail?.description && detail.description.trim() !== item.description.trim() ? detail.description : '';
  const trailer = trailerQ.data ?? null;
  const frame = stage.frames[0] ?? (isSeries ? null : (item.extracts?.[0] ?? null));
  // Pointing at the cover plays these: the selected video's frames, or the movie's own.
  const coverFrames = stage.frames.length ? stage.frames : isSeries ? [] : (item.extracts ?? []);
  // On a phone these rows would put every series together (as above): after a tap, or once that is done.
  const seriesRowsOn = item.category !== CATEGORY_SERIES || !isGo() || grouped || moreAsked;

  return (
    <div className="scr-title" data-title-kind={kind}>
      {lonelyEpisode && !seriesItem && (
        <Banner tone="info" icon={<Layers />} action={!noSeries && !series.isFetching ? <Button size="sm" onClick={() => (scan ? void series.refetch() : setScanAsked(true))}>Show the whole series</Button> : undefined}>
          {series.isFetching ? 'Looking for the rest of this series…' : 'This is one episode of a series.'}
        </Banner>
      )}
      {lonelyEpisode && seriesItem && seriesTarget && (
        <Banner tone="info" icon={<Layers />} action={<Button size="sm" onClick={() => navigate(seriesTarget)}>Open the series</Button>}>
          Part of “{seriesItem.title}”.
        </Banner>
      )}
      <div className={clsx('scr-title-grid', settings.theater && 'is-wide')}>
        <div className="scr-title-stage" ref={stageBox} data-title-stage="">
          <div className="scr-stage">
            {trailerOn && trailer ? (
              <TrailerStage video={trailer.video} onClose={() => setTrailer(false)} />
            ) : active && canPlay ? (
              <PagePlayer
                item={{
                  name: target?.listing?.name ?? target?.direct?.name ?? '',
                  identifier: (target?.listing?.metadataId ?? '').replace(/_metadata$/, ''),
                  metadataId: target?.listing?.metadataId ?? '',
                  title: detail?.title || target?.title || item.title,
                  created: detail?.created,
                  category: detail?.category,
                  videoRef: detail?.videoRef ?? target?.direct ?? null,
                  page: screenTitlePath(titleRef, { episode: isSeries ? selected : undefined, play: true }),
                }}
                restart={fromStart}
                ref={player}
                src={stage.src}
                poster={stage.poster ?? ''}
                ready={stage.ready}
                failed={stage.failed}
                status={stage.status}
                progress={stage.progress}
                frames={stage.frames}
                startAt={stage.startAt}
                startExact={stage.startExact}
                startUnread={stage.startUnread}
                autoPlay={stage.autoPlay}
                theater={settings.theater}
                onTheater={() => settings.update({ theater: !settings.theater })}
                onTime={stage.onTime}
                onPause={stage.onPause}
                onEnded={stage.onEnded}
                upNext={upNext}
                previous={previous}
                autoplayNext={settings.autoplayNext}
                chapters={chapters}
                meta={meta}
                video={playerVideo}
                seekStep={settings.seekStep}
              />
            ) : (
              <StageCover
                poster={stage.poster}
                frame={frame}
                frames={coverFrames}
                label={canPlay ? playLabel : 'Not playable'}
                busy={resolving && play}
                resume={coverResume}
                onPlay={() => canPlay && start(false)}
                onStartOver={resumable ? () => start(true) : undefined}
              />
            )}
          </div>
        </div>

        <div className="scr-title-poster">
          <PosterArt item={item} size="md" eager />
        </div>

        <div className="scr-title-info">
          <h1 className="scr-title-name">{item.title}</h1>
          <div className="scr-tags">
            <span className="scr-tag">{kind === 'series' ? 'TV Series' : kind === 'collection' ? 'Collection' : 'Movie'}</span>
            {genreTags(item).map((g) => (
              <Link key={g.id} className="scr-tag is-link" to={`/?cat=${item.category}&genre=${g.id}`}>
                {g.name}
              </Link>
            ))}
            {year ? (
              <Link className="scr-tag is-link" to={`/?cat=${item.category}&year=${year}`}>
                {year}
              </Link>
            ) : null}
            {runtime && <span className="scr-tag">{runtime}</span>}
            {quality && <span className="scr-tag">{quality}</span>}
            {code && <span className="scr-tag is-accent">{code}</span>}
          </div>
          {selectedEp && episodeName(selectedEp, detail?.title) && episodeName(selectedEp, detail?.title) !== code && <div className="scr-ep-now-title">{episodeName(selectedEp, detail?.title)}</div>}
          <div className="scr-publishers">
            {publishers.map((n) => (
              <Link key={n} to={channelPath(n)} className="scr-publisher">
                <Avatar name={n} size={24} ring="tap" />
                <span className="truncate">{n}</span>
              </Link>
            ))}
          </div>
        </div>

        <div className="scr-title-actions">
          <Button variant="primary" size="sm" icon={broken ? <RotateCw /> : phase === 'playing' ? <Pause /> : <Play />} loading={fetching} disabled={!canPlay || fetching || (active && !trailerOn && stage.failed)} onClick={press}>
            {pressLabel}
          </Button>
          {trailer && (
            <Button size="sm" icon={<Video />} className={clsx(trailerOn && 'on')} onClick={toggleTrailer} data-tip="Plays muted on the stage">
              Trailer
            </Button>
          )}
          <SaveLater v={v} />
          <Button
            size="sm"
            icon={<Copy />}
            onClick={() => copyAndSay(link, () => toast.success('Link copied', 'Paste it in Q-Chat, a Q-App or a message.'))}
          >
            {isSeries ? `Copy link to ${code}` : 'Copy link'}
          </Button>
          <DownloadFile detail={detail} code={code} />
          {videoInput && <LikeBar v={videoInput} />}
          {videoInput && session && <SuperLikeButton v={videoInput} disabled={isMine(videoInput.name)} extra={{ items: tipItems, loading: tips.isLoading }} />}
          {canEdit && detail && (
            <>
              <EditListing detail={detail} />
              <Button size="sm" icon={<Tags />} onClick={() => setGenres(true)}>
                Genres
              </Button>
              {genres && (
                <Suspense fallback={null}>
                  <GenresDialog name={detail.rowName} metadataId={detail.metadataId} title={detail.title} onClose={() => setGenres(false)} />
                </Suspense>
              )}
            </>
          )}
          {ownSeries && (
            <Button size="sm" icon={<Pencil />} onClick={() => openPlaylistEditor({ mode: 'edit', name: ownSeries.name, identifier: ownSeries.identifier })}>
              Edit series
            </Button>
          )}
          {mineTitle && canonical && trailerQ.isSuccess && !trailer && (
            <Button size="sm" icon={<Video />} onClick={() => openStudio({ kind: 'upload', type: 'trailer', titleRef: canonical })}>
              Add trailer
            </Button>
          )}
          {videoInput && <LikersLine v={videoInput} />}
        </div>

        <div className="scr-title-rating">
          {canonical ? (
            <RatingBlock titleRef={canonical} />
          ) : titleItem ? (
            <Skeleton h={64} r={12} />
          ) : (
            <p className="scr-rate scr-rate-hint faint">{series.isFetching ? 'Looking for the series: its rating shows here.' : 'The rating is on the page of the whole series.'}</p>
          )}
        </div>

        <div className="scr-title-desc">
          <Description text={description} />
          {episodeText && <Description text={episodeText} label={code ? `${code}${episodeName(selectedEp, detail?.title) ? ` · ${episodeName(selectedEp, detail?.title)}` : ''}` : undefined} />}
          <Suspense fallback={null}>
            <SubsLine video={videoInput} className="faint scr-empty-note" />
          </Suspense>
        </div>
      </div>

      {isSeries && <EpisodeGrid item={item} selected={selected} playing={phase === 'playing'} progress={epProgress} onSelect={pickCard} />}

      {!isSeries && kind === 'movie' && <CollectionRows item={item} onItems={setCollectionItems} />}

      <div className="scr-title-lower">
        {titleItem && <Cast credits={credits.data} loading={credits.isLoading} />}
        <Community video={videoInput} tips={tipItems} tipsLoading={tips.isLoading} showComments={settings.showComments} thread={thread} metadataId={detail?.metadataId ?? null} owner={ownerName} />
      </div>

      {/* Under the cast and the comments: what this title is about comes first. */}
      {seriesRowsOn ? (
        <MoreLikeThis item={titleItem ?? item} credits={credits.data} creditsReady={titleItem ? credits.status !== 'pending' : !series.isFetching} onItems={setRelatedItems} />
      ) : (
        <MoreSeriesOnTap onShow={() => setMoreAsked(true)} />
      )}

      {seriesRowsOn && <MoreInCategory item={titleItem ?? item} exclude={shownElsewhere} />}
    </div>
  );
}
