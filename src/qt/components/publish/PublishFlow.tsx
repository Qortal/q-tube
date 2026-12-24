// The publish window: pick or drop video files, check the details (the title comes from the
// file name and the thumbnail from a frame), publish, and watch the result. A full-screen sheet
// on phones, a centred dialog on larger screens.
//
// Publishing is one request, confirmed once in Qortal Hub: each video file right before its
// listing, then its subtitles, then the playlist (more requests past 20 resources; an existing
// playlist goes in one of its own, read again after the files are up). On a public
// node with a file it may refuse, it is two: the video files, then the listings of those that
// went through. A video keeps its identifiers for as long as the window is open, so trying again
// updates the same video instead of publishing a second copy.
import clsx from 'clsx';
import {
  AlertTriangle,
  ChevronDown,
  CloudUpload,
  Info,
  Plus,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { MentionBox } from '../MentionBox';
import { useKeepFocus } from './title/useKeepFocus';
import { genreTags, oldChoice } from '../../lib/genres';
import { GenreField } from '../GenreField';
import { HOST, isGo } from '../../lib/core';
import { qort } from '../../lib/format';
import { markGone } from '../../lib/gone';
import type { WatchNextRef } from '../../lib/metaDoc';
import {
  alreadyOnQdn,
  buildPlan,
  DOCUMENT_BUDGET,
  listedVersion,
  newPlaylistKeys,
  playlistBody,
  playlistKey,
  playlistResource,
  PUBLIC_NODE_FILE_LIMIT,
  publishResources,
  refreshPlaylist,
  resourceKey,
  slugOf,
  titleFromFileName,
  unitFee,
  usesPublicNode,
  VIDEO_BASE,
  type PlannedVideo,
  type PlaylistChoice,
  type PlaylistKeys,
  type PublishPlan,
  type PublishResource,
  type VideoInput,
  type VideoKeys,
} from '../../lib/publishVideo';
import {
  playlistChanged,
  queryClient,
  useActiveName,
  useBalance,
  useBalanceWatch,
  useRecentNames,
  useSession,
  useSetActiveName,
} from '../../lib/queries';
import { openQuickRev } from '../../lib/rev';
import { revVideoProblem } from '../../lib/revLimits.ts';
import { navigate, playlistPath, watchPath } from '../../lib/router';
import * as svc from '../../lib/service';
import { NAMES_UNREAD, noNameText, signIn } from '../../lib/service';
import { errorText, toast } from '../../lib/store';
import type { PlaylistCard } from '../../lib/types';
import { NameSwitch } from '../NameSwitch';
import { clearDrafts, draftsFor, draftsNeed, isSubtitleFile, SUBTITLE_ACCEPT, subDrafts, useMatchedDrafts } from '../../lib/subtitles/drafts';
import { inSendOrder, subtitleResource, tooLargeForPublicNode } from '../../lib/subtitles/publish';
import { SubsTray, takeSubtitleFiles } from '../subtitles/SubsEdit';
import type { WatchNextLocal } from '../WatchNextPicker';
import {
  confirmOpen,
  dialogKeyDown,
  useCloseGuard,
  useDialogFocus,
} from './dialog';
import { ItemCard, type ItemPicks } from './ItemCard';
import type { LeftForm, PublishForms } from './kindChange';
import { linkOf, normalizeLink } from '../../lib/videoLinks';
import {
  carriedVideos,
  itemListingKey,
  itemsOf,
  itemsReducer,
  loadPrefs,
  localItemOf,
  newItem,
  savePrefs,
  videoFiles,
  type Item,
  type ItemAction,
} from './items';
import {
  bestFrame,
  checkVideo,
  coverToExtracts,
  readVideo,
  SHRINK_STEPS,
  shrinkPicture,
} from './media';
import { DoneView, ProgressView } from './ProgressStep';
import {
  afterRemoval,
  afterRequest,
  asSent,
  fileRequests,
  filesUp,
  isUp,
  leavesUnfinished,
  listingRequests,
  needsTwoSteps,
  newSendState,
  omit,
  playlistCurrent,
  playlistDue,
  processed,
  requestsAtOnce,
  staleAfterReading,
  summaryOf,
  type SendState,
} from './sendState';
import { TypeSwitch, type SwitchType } from './TypeSwitch';

/** Your playlists for "Add to a playlist": pages of 100 (five at most), newest first. */
async function ownPlaylists(name: string): Promise<PlaylistCard[]> {
  const out: PlaylistCard[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < 5; page++) {
    const rows = await svc.playlists({ names: [name], limit: 100, offset: page * 100 });
    for (const r of rows)
      if (!seen.has(r.identifier)) {
        seen.add(r.identifier);
        out.push(r);
      }
    // Removed playlists are left out of a page: a short one is not the last one.
    if (!rows.length) break;
  }
  return out;
}

type View = 'pick' | 'details' | 'publishing' | 'done';
type Notice = {
  tone: 'danger' | 'info' | 'warning';
  text: string;
  /** About the subtitle files: gone once they are complete. */
  subtitles?: boolean;
} | null;

export function PublishFlow({
  onClose,
  onClassic,
  onNamePicked,
  presetName,
  forms,
  onSwitchType,
}: {
  onClose: () => void;
  onClassic?: () => void;
  /** Another name was picked: the one it was opened for no longer counts. */
  onNamePicked?: () => void;
  /** The name to publish as (else the app's active name). */
  presetName?: string;
  /** It was a movie or a series before: what was picked and typed there. */
  forms?: PublishForms | null;
  /** Movie or TV Series chosen: that window opens with what is here. */
  onSwitchType?: (type: 'movie' | 'series', left: LeftForm) => void;
}) {
  const session = useSession();
  const names = session?.names ?? [];
  const activeName = useActiveName();
  const setActiveName = useSetActiveName();
  const recentNames = useRecentNames();
  const [prefs] = useState(loadPrefs);
  const [items, dispatchItems] = useReducer(itemsReducer, forms, itemsOf);
  const [phase, setPhase] = useState<'edit' | 'publishing' | 'done'>('edit');
  // The list of categories goes on after a change of kind, not again after a declined publish.
  const [openGenres, setOpenGenres] = useState(Boolean(forms?.openGenres));
  if (openGenres && phase !== 'edit') setOpenGenres(false);
  const [filed, setFiled] = useState(() => {
    const before = forms?.video?.filed;
    return before && genreTags(before).length ? before : prefs;
  });
  const { category } = filed;
  const [chosenName, setChosenName] = useState<string | null>(
    presetName ?? null
  );
  const name =
    chosenName && names.includes(chosenName) ? chosenName : activeName;
  const [more, setMore] = useState(false);
  const [playlistSel, setPlaylistSel] = useState(forms?.video?.playlist ?? 'none');
  const [plTitle, setPlTitle] = useState(forms?.video?.plTitle ?? '');
  const [plDesc, setPlDesc] = useState(forms?.video?.plDesc ?? '');
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [preparing, setPreparing] = useState(false);
  const [send, setSend] = useState<SendState | null>(null);
  const [removing, setRemoving] = useState(false);
  const [publicNode, setPublicNode] = useState<boolean | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [fee, setFee] = useState(0.01);
  const [dragging, setDragging] = useState(false);
  const [announce, setAnnounce] = useState('');
  // Listing keys fixed by the first publish (the slug no longer follows the title then).
  const [fixedKeys, setFixedKeys] = useState<Record<string, VideoKeys>>({});

  const ids = useId();
  const titleId = `${ids}-title`;
  const moreId = `${ids}-more`;
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useKeepFocus(body);
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseBtn = useRef<HTMLButtonElement>(null);
  const guard = useCloseGuard(dialog);
  const alive = guard.alive;
  const queue = useRef<{ key: string; file: File }[]>([]);
  const current = useRef<{ key: string; ctrl: AbortController } | null>(null);
  const running = useRef(false);
  // The publish as it goes, read between its awaits (the state above is for drawing it).
  const sendRef = useRef<SendState | null>(null);
  // The playlist's turn is held (svc.inPlaylistOrder): its other changes wait for this publish.
  const holdsPlaylist = useRef(false);
  // Identifiers drawn for each picked video and for a new playlist, kept while the window is open.
  const videoKeys = useRef(new Map<string, VideoKeys>());
  const playlistKeys = useRef<PlaylistKeys | null>(null);
  // Counts changes to the picked videos, so a publish can tell they changed while it prepared.
  const edits = useRef(0);

  const balance = useBalance(Boolean(session));
  const playlists = useQuery({
    queryKey: ['playlists', 'own', name],
    queryFn: () => ownPlaylists(name!),
    enabled: more && Boolean(name),
    staleTime: 2 * 60_000,
  });

  const view: View =
    phase === 'edit' ? (items.length ? 'details' : 'pick') : phase;
  const ready = items.filter((i) => i.phase === 'ready');
  const processing = items.some(
    (i) => i.phase !== 'ready' && i.phase !== 'failed'
  );
  const prepPct = items.length
    ? Math.floor(
        (100 *
          items.reduce(
            (n, i) =>
              n +
              (i.phase === 'ready' || i.phase === 'failed' ? 1 : i.progress),
            0
          )) /
          items.length
      )
    : 0;
  // The picked videos that subtitle files can belong to, and the files picked for them.
  const subVideos = useMemo(
    () =>
      items
        .filter((i) => i.phase !== 'failed')
        .map((i) => ({ target: i.file, name: i.file.name, title: i.title.trim() || i.file.name })),
    [items]
  );
  const allSubs = useMatchedDrafts(subVideos);
  const subFiles = allSubs.filter((d) => !d.target || subVideos.some((v) => v.target === d.target));
  const resourceCount =
    subFiles.length +
    items.filter((i) => i.phase !== 'failed').length * 2 +
    (playlistSel !== 'none' ? 1 : 0);
  const feeTotal = resourceCount * fee;
  const lowBalance =
    typeof balance.data === 'number' &&
    resourceCount > 0 &&
    balance.data < feeTotal;
  useBalanceWatch(lowBalance);
  // One from before that is two categories now is no choice yet.
  const noCategory = category == null || Boolean(oldChoice(filed));
  const categoryError = showErrors && noCategory ? 'Choose a category.' : null;
  const playlistError =
    showErrors && playlistSel === 'new' && !plTitle.trim()
      ? 'Name the new playlist.'
      : null;
  // Only when Hub says it publishes through a public node: those refuse large request bodies.
  const tooBigForPublicNode =
    publicNode === true
      ? items.filter(
          (i) => i.phase !== 'failed' && i.file.size > PUBLIC_NODE_FILE_LIMIT
        ).length
      : 0;

  // ---------------------------------------------------------------- dialog behaviour

  useDialogFocus(dialog, chooseBtn);
  useEffect(() => () => current.current?.ctrl.abort(), []);

  // A new step: screen readers hear its heading.
  useEffect(() => {
    if (view !== 'pick') heading.current?.focus({ preventScroll: true });
    else if (
      document.activeElement === document.body ||
      dialog.current?.contains(document.activeElement)
    )
      chooseBtn.current?.focus();
  }, [view]);

  useEffect(() => {
    let on = true;
    void unitFee().then((f) => on && setFee(f));
    void usesPublicNode().then((v) => on && setPublicNode(v));
    return () => {
      on = false;
    };
  }, []);

  /**
   * Video files sent (or maybe sent) whose listings only this window can still publish, or what
   * else only it can still complete (see leavesUnfinished).
   */
  const leavesUnlisted = () => {
    const s = sendRef.current;
    return s != null && phase === 'done' && leavesUnfinished(s);
  };

  /** Asks before the window closes; nothing is sent while the question is open. */
  const ask = guard.ask;

  const unlistedQuestion = () => {
    const s = sendRef.current;
    const sum = s ? summaryOf(s) : null;
    const orphans = sum?.orphans ?? [];
    if (orphans.length) {
      const one = orphans.length === 1;
      return {
        title: one ? 'Leave a listing without its video?' : 'Leave listings without their videos?',
        body: `${one ? `The listing of “${orphans[0].title}” is` : `${orphans.length} listings are`} published, but ${one ? 'its video file' : 'their video files'} did not go through: ${one ? 'it shows' : 'they show'} on Q-Tube and ${one ? 'does' : 'do'} not play. Stay to try again, which sends only the ${one ? 'file' : 'files'}, or to remove ${one ? 'the listing' : 'them'}. Later, Edit on the video can add the file too.`,
        confirmLabel: 'Leave',
        tone: 'danger' as const,
      };
    }
    if (sum?.stopped.length)
      return {
        title: 'Leave a stopped publish unfinished?',
        body: 'Publishing was stopped after some parts went through. They are on QDN without their data, so they show on Q-Tube and do not open. Stay and press Try again, which sends them again under the same identifiers. Once you leave, this window cannot.',
        confirmLabel: 'Leave',
        tone: 'danger' as const,
      };
    const inPlaylist = sum ? sum.playlistWaits > 0 : false;
    if (sum && inPlaylist && !sum.unlisted.length && !sum.unsure)
      return {
        title: 'Leave the playlist unfinished?',
        body: `The playlist is published, but ${sum.playlistWaits === 1 ? 'one of its videos is' : `${sum.playlistWaits} of its videos are`} not, so ${sum.playlistWaits === 1 ? 'its entry does' : 'their entries do'} not open. Stay and press Try again, which publishes ${sum.playlistWaits === 1 ? 'it' : 'them'} under the same identifiers. Once you leave, this window cannot.`,
        confirmLabel: 'Leave',
        tone: 'danger' as const,
      };
    // Published videos the playlist does not list: its request was declined, or it could not be
    // read again. The button names what it sends (DoneView).
    const pl = s?.plan.playlist;
    if (sum && pl && !sum.playlistOk && !sum.unlisted.length && !sum.unsure) {
      const existing = pl.kind === 'existing';
      const press = sum.onlyPlaylist
        ? existing
          ? 'Add to the playlist'
          : 'Publish the playlist'
        : 'Try again';
      return {
        title: existing ? 'Leave without adding to the playlist?' : 'Leave without the playlist?',
        body: existing
          ? `${sum.listed.length === 1 ? 'The published video is' : 'The published videos are'} not added to the playlist “${pl.title}”. Stay and press ${press}. Later, Save to… on a video adds it too.`
          : `The playlist “${pl.title}” is not published with ${sum.listed.length === 1 ? 'the video' : 'the videos'} yet. Stay and press ${press}. Once you leave, this window cannot.`,
        confirmLabel: 'Leave',
        tone: 'danger' as const,
      };
    }
    return {
      title: 'Leave without the listings?',
      body: `Some videos are not listed yet, so they do not show on Q-Tube${inPlaylist ? ', and their entries in the playlist do not open' : ''}. Once you leave, this window cannot publish their listings.`,
      confirmLabel: 'Leave',
      tone: 'danger' as const,
    };
  };

  /**
   * While publishing, what Hub does not do on its own once the window is gone: the listings (two
   * steps), a part still waiting for the network (not sent to Hub yet), the next parts, only the
   * existing playlist's request (the last, on its own), or nothing.
   */
  const leftToWindow = (): 'listings' | 'waiting' | 'parts' | 'playlist' | null => {
    const s = sendRef.current;
    if (s && !s.oneRequest) return 'listings';
    if (s?.waiting) return 'waiting';
    if (!s?.batch) return null;
    // The request still to send first. One on its way (sending, Hub not asked yet: the playlist's
    // turn, its re-read, room on the network) is not sent either: closing now drops it too.
    const next = s.batch.at + (s.sending && !s.pending.length ? 0 : 1);
    if (next >= s.batch.of) return null;
    const playlistLast =
      s.plan.playlist?.kind === 'existing' &&
      !(isUp(s, playlistKey(s.plan)) && playlistCurrent(s, s.plan.videos));
    if (playlistLast && next + 1 === s.batch.of) return 'playlist';
    // Nothing of this run confirmed yet: as before the first request.
    return next > 0 ? 'parts' : null;
  };

  /**
   * An existing playlist's request holds that playlist until Hub is done with it: its editor and
   * "Save to…" wait for it.
   */
  const playlistHeld = () => {
    const pl = sendRef.current?.plan.playlist;
    return holdsPlaylist.current && pl?.kind === 'existing'
      ? ` Changes to the playlist “${pl.title}” wait until it is done.`
      : '';
  };

  async function requestClose() {
    if (confirmOpen()) return;
    if (phase === 'publishing') {
      const left = leftToWindow();
      const ok = await ask({
        title: 'Close while publishing?',
        body:
          (left === 'listings'
            ? `${HOST} finishes what you confirmed, but the listings are published from this window once the videos are up. Close it before then and the videos do not show on Q-Tube.`
            : left === 'waiting'
              ? `Nothing more goes to ${HOST} until the network confirms earlier transactions, and the rest is sent from this window. Close it now and the rest is not published.`
              : left === 'parts'
                ? `${HOST} finishes the part you confirmed, but the next parts are sent from this window. Close it before then and their videos are not published.`
                : left === 'playlist'
                  ? `${HOST} finishes what you confirmed, but the videos are added to the playlist from this window once they are up. Close it before then and they are not added.`
                  : `${HOST} finishes what you confirmed. You will not see here whether all of it went through.`) +
          playlistHeld(),
        confirmLabel: 'Close',
      });
      if (!ok) return;
    } else if (phase === 'edit' && items.length) {
      const ok = await ask({
        title: 'Discard these videos?',
        body: 'The videos you picked and the details you entered are not kept.',
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
    } else if (leavesUnlisted()) {
      if (!(await ask(unlistedQuestion()))) return;
    }
    onClose();
  }

  /** False once the window is closing or closed: then nothing more is sent. */
  const mayGoOn = guard.mayGoOn;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    dialogKeyDown(e, dialog.current, () => void requestClose());
  }

  /** Publish as another of your names: it becomes the app's active name too. */
  function pickName(n: string) {
    try {
      setActiveName(n);
    } catch (e) {
      toast.error('Could not switch names', errorText(e));
      return;
    }
    setChosenName(n);
    onNamePicked?.();
    // Your playlists are per name: a chosen one of the other name no longer applies.
    if (playlistSel !== 'none' && playlistSel !== 'new') setPlaylistSel('none');
    toast.info(`Now publishing as ${n}`);
  }

  /** What goes along to the Movie or TV Series window. */
  const leaving = (openGenres: boolean): LeftForm => ({
    kind: 'video',
    name,
    openGenres,
    videos: carriedVideos(items),
    form: { items, filed, playlist: playlistSel, owner: name, plTitle, plDesc },
  });

  /** The one picked video, when a Rev can be this long and this big. */
  const revFile = () => {
    const [it] = items;
    if (items.length !== 1 || it.phase !== 'ready') return null;
    return revVideoProblem({ durationMs: it.duration * 1000, size: it.file.size }) ? null : it;
  };

  /**
   * Another kind of publish. A movie or a series takes along what is here, and a Rev the one video
   * that fits; anything else that would drop them, or a publish under way, asks first.
   * `openGenres`: chosen above the categories, so that list goes on there.
   */
  async function switchType(t: SwitchType, openGenres = false) {
    if (t === 'video' || confirmOpen()) return;
    if (phase === 'publishing' || preparing) {
      const left = leftToWindow();
      const ok = await ask({
        title: 'Discard what you picked?',
        body:
          phase !== 'publishing'
            ? // Still being prepared: nothing went to Hub yet.
              'Publishing stops here. Nothing was sent yet, and the videos you picked are not kept.'
            : `Publishing stops here. ${
                left === 'listings'
                  ? `${HOST} finishes what you confirmed, but the listings of the videos still being sent are not published.`
                  : left === 'waiting'
                    ? `${HOST} finishes what you confirmed, but the rest, still waiting for the network, is not sent.`
                    : left === 'parts'
                      ? `${HOST} finishes the part you confirmed, but the next parts are not sent.`
                      : left === 'playlist'
                        ? `${HOST} finishes what you confirmed, but the videos are not added to the playlist.`
                        : `${HOST} finishes what you confirmed.`
              }${playlistHeld()}`,
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
    } else if (t === 'rev' && phase === 'edit' && items.length && !revFile()) {
      const ok = await ask({
        title: 'Discard what you picked?',
        body: 'A Rev is one video of up to 3 minutes and 100 MB. The videos you picked and the details you entered are not kept.',
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
    } else if (leavesUnlisted() && !(await ask(unlistedQuestion()))) return;
    const keeps = phase === 'edit' && !preparing;
    if (t === 'rev') {
      const it = keeps ? revFile() : null;
      onClose();
      const said = it ? [it.title === titleFromFileName(it.file.name) ? '' : it.title.trim(), it.description.trim()] : [];
      openQuickRev(it ? { file: it.file, caption: said.filter(Boolean).join('\n') } : undefined);
      return;
    }
    onSwitchType?.(t, keeps ? leaving(openGenres) : { kind: null, name, openGenres });
  }

  // ---------------------------------------------------------------- reading the picked files

  const update = (key: string, patch: Partial<Item>) =>
    dispatchItems({ type: 'update', key, patch });

  async function pump() {
    if (running.current) return;
    running.current = true;
    try {
      while (alive.current && queue.current.length) {
        const { key, file } = queue.current.shift()!;
        const ctrl = new AbortController();
        current.current = { key, ctrl };
        try {
          update(key, { phase: 'checking', progress: 0.05 });
          const check = await checkVideo(file);
          if (ctrl.signal.aborted) continue;
          if (check.problem) {
            update(key, { phase: 'failed', problem: check.problem });
            continue;
          }
          update(key, {
            phase: 'reading',
            progress: 0.15,
            warning: check.warning,
          });
          const info = await readVideo(
            file,
            (f) => update(key, { progress: 0.15 + 0.85 * f }),
            ctrl.signal
          );
          dispatchItems({
            type: 'ready',
            key,
            duration: info.duration,
            frames: info.frames,
            cover: bestFrame(info.frames)?.cover ?? null,
            warning: check.warning,
          });
        } catch (e) {
          if ((e as Error).name !== 'AbortError')
            update(key, {
              phase: 'failed',
              problem:
                e instanceof Error ? e.message : 'Could not read this video.',
            });
        } finally {
          current.current = null;
        }
      }
    } finally {
      running.current = false;
    }
  }

  // Videos carried here that were not read yet (picked in the Movie or TV Series window).
  const carriedIn = useRef(false);
  useEffect(() => {
    if (carriedIn.current) return;
    carriedIn.current = true;
    queue.current = items.filter((i) => i.phase === 'waiting').map((i) => ({ key: i.key, file: i.file }));
    void pump();
    // Once, with what the window opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addFiles(list: FileList | File[] | null | undefined) {
    if (phase !== 'edit' || preparing) return;
    const all = Array.from(list ?? []);
    // Subtitle files go to the video their name fits (useMatchedDrafts).
    const subtitles = all.filter(isSubtitleFile);
    if (subtitles.length) void takeSubtitleFiles(subtitles);
    const { videos, skipped } = videoFiles(all.filter((f) => !isSubtitleFile(f)));
    if (subtitles.length && !videos.length && !items.length)
      toast.info('Now add the video these subtitles are for.');
    if (skipped)
      toast.info(
        skipped === 1
          ? 'One file was skipped'
          : `${skipped} files were skipped`,
        'Only video files and their subtitles can be published here.'
      );
    if (!videos.length) return;
    const added = videos.map(newItem);
    dispatchItems({ type: 'add', items: added });
    queue.current.push(...added.map((i) => ({ key: i.key, file: i.file })));
    setNotice(null);
    setAnnounce(
      added.length === 1
        ? `${added[0].file.name} added. Getting thumbnails.`
        : `${added.length} videos added. Getting thumbnails.`
    );
    void pump();
  }

  const dispatch = (a: ItemAction) => {
    edits.current++;
    if (a.type === 'remove') {
      queue.current = queue.current.filter((q) => q.key !== a.key);
      if (current.current?.key === a.key) current.current.ctrl.abort();
    }
    dispatchItems(a);
  };

  function chooseFiles() {
    fileInput.current?.click();
  }

  const hasFiles = (e: DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragProps =
    phase === 'edit' && !preparing
      ? {
          onDragEnter: (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            setDragging(true);
          },
          onDragOver: (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          },
          onDragLeave: (e: DragEvent) => {
            if (
              !e.relatedTarget ||
              !(e.currentTarget as Node).contains(e.relatedTarget as Node)
            )
              setDragging(false);
          },
          onDrop: (e: DragEvent) => {
            setDragging(false);
            // Subtitles dropped on a video's own row are taken there.
            if (e.defaultPrevented) return;
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          },
        }
      : {
          onDragOver: (e: DragEvent) => e.preventDefault(),
          onDrop: (e: DragEvent) => e.preventDefault(),
        };

  // ---------------------------------------------------------------- publishing

  function focusFirstError() {
    requestAnimationFrame(() =>
      dialog.current
        ?.querySelector<HTMLElement>('[data-pub-invalid="true"]')
        ?.focus()
    );
  }

  const commit = (next: SendState | null) => {
    sendRef.current = next;
    setSend(next);
  };
  const patchSend = (fn: (s: SendState) => SendState) => {
    if (sendRef.current) commit(fn(sendRef.current));
  };

  /** The publish stopped before anything was sent: back to the details, as they were. */
  function backToEdit(text: string, tone: 'info' | 'danger') {
    commit(null);
    setPhase('edit');
    setNotice({ tone, text });
    setAnnounce(text);
  }

  /** Shows how far the publish got. */
  function settle(note?: Notice) {
    const s = sendRef.current;
    if (!s) return;
    commit({ ...s, sending: false, checking: false, preparing: false });
    setPhase('done');
    const sum = summaryOf(s);
    if (sum.uploaded.length) savePrefs(filed);
    if (sum.listed.length) {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
    }
    void queryClient.invalidateQueries({ queryKey: ['balance'] });
    if (note) setNotice(note);
    setAnnounce(
      note?.text ??
        (sum.complete ? 'Published.' : 'Some parts were not published.')
    );
  }

  /**
   * Sends one request (`listed`: the videos the playlist in it lists). In two steps, step 1 sends
   * video files and step 2 their listings. Before it, waits until the account has room for these
   * transactions (Core refuses a 26th unconfirmed one). True when the publish goes on.
   */
  async function sendStep(
    plan: PublishPlan,
    step: 1 | 2,
    resources: PublishResource[],
    fresh: boolean,
    listed: PlannedVideo[] = [],
    batch: { at: number; of: number } = { at: 0, of: 1 }
  ): Promise<boolean> {
    if (!(await mayGoOn())) return false;
    const keys = resources.map(resourceKey);
    const listedIds = listed.map((v) => v.metadataId);
    const publicKey = session?.publicKey;
    if (publicKey) {
      const { waitForRoom } = await import(
        '../../lib/subscreen/utils/publishBatches'
      );
      const ok = await waitForRoom(publicKey, resources.length, {
        signal: {
          get cancelled() {
            return !alive.current;
          },
        },
        onWait: () => {
          patchSend((x) => ({ ...x, step, batch, waiting: true, pending: [] }));
          setAnnounce(
            'Waiting for the network to confirm earlier transactions. This takes about a minute.'
          );
        },
      });
      if (!alive.current) return false;
      patchSend((x) => ({ ...x, waiting: false }));
      if (!ok) {
        if (fresh) {
          backToEdit(
            'The network is busy confirming earlier transactions. Try again in a few minutes.',
            'danger'
          );
          return false;
        }
        settle({
          tone: 'danger',
          text: 'The network is busy confirming earlier transactions. Try again in a few minutes.',
        });
        return false;
      }
      if (!(await mayGoOn())) return false;
    }
    // What QDN lists now under an identifier published over before (what a Stop took back, the
    // placeholders "Remove the listing" published) is not this publish. Its time comes from the
    // node's clock, as this publish's will: the device's clock can be off (staleAfterReading).
    const stale = sendRef.current?.staleUntil ?? {};
    const over = resources.filter((r) => stale[resourceKey(r)] != null);
    if (over.length) {
      const rows = await Promise.all(over.map(listedVersion));
      if (!alive.current) return false;
      patchSend((x) => ({
        ...x,
        staleUntil: staleAfterReading(
          x,
          Object.fromEntries(over.map((r, i) => [resourceKey(r), rows[i]]))
        ),
      }));
      if (!(await mayGoOn())) return false;
    }
    const s = sendRef.current!;
    // Earlier progress of what is sent again is dropped, so "waiting for your OK" shows again.
    commit({
      ...s,
      step,
      batch,
      waiting: false,
      preparing: false,
      pending: keys,
      sending: true,
      checking: false,
      statuses: omit(s.statuses, keys),
      failed: omit(s.failed, keys),
      unsure: s.unsure.filter((k) => !keys.includes(k)),
    });
    const part = batch.of > 1 ? ` (part ${batch.at + 1} of ${batch.of})` : '';
    setAnnounce(
      s.oneRequest
        ? `Publishing${part}. Confirm in ${HOST}.`
        : step === 1
          ? `Step 1 of 2: publishing the video files${part}. Confirm in ${HOST}.`
          : `Step 2 of 2: publishing the listings${part}. Confirm in ${HOST}.`
    );
    const outcome = await publishResources(resources, (key, st) =>
      patchSend((x) => ({ ...x, statuses: { ...x.statuses, [key]: st } }))
    );
    if (!alive.current) return false;
    const after = afterRequest(sendRef.current!, keys, outcome, listedIds);
    if (after.end === 'next') {
      commit(after.send);
      return true;
    }
    if (after.end === 'cancelled') {
      commit(after.send);
      // Stopped in GO after some of it went through: on QDN without their data until sent again.
      if (after.taken.length) {
        settle({
          tone: 'warning',
          text: 'Publishing was stopped after some parts went through. Try again to finish them under the same identifiers.',
        });
        return false;
      }
      // Only the first request of a new publish goes back to the details when it is declined.
      if (fresh) {
        backToEdit('Publishing was cancelled. Nothing was published.', 'info');
        return false;
      }
      settle({
        tone: 'info',
        text:
          step === 2
            ? 'The listings were not published, so the sent videos do not show on Q-Tube yet.'
            : 'Publishing was cancelled.',
      });
      return false;
    }
    if (fresh && after.refused) {
      backToEdit(after.message, 'danger');
      return false;
    }
    commit(after.send);
    settle({
      tone: 'danger',
      text: after.timedOut
        ? `${HOST} did not answer in time. It may still be publishing: wait a few minutes, then press Check again.`
        : after.message,
    });
    return false;
  }

  /** Runs `job` in the playlist's turn: after the changes "Save to…" is still making to it. */
  async function inPlaylistTurn(plan: PublishPlan, identifier: string, job: () => Promise<void>) {
    await svc.inPlaylistOrder(plan.name, identifier, async () => {
      holdsPlaylist.current = true;
      try {
        await job();
      } finally {
        holdsPlaylist.current = false;
      }
    });
  }

  /**
   * Publishes what is not up yet. `fresh` is the first try from the details. In one confirmation
   * per request (at most 20 resources): each video's file, listing and subtitles, then the
   * playlist. A listing that went through without its file is sent again as just that file.
   */
  async function run(plan: PublishPlan, fresh: boolean) {
    if (fresh) commit(newSendState(plan));
    setPhase('publishing');
    setNotice(null);
    let s = sendRef.current!;
    if (s.unsure.length) {
      if (!(await mayGoOn())) return;
      const all = plan.videos.flatMap((v) => [v.video, v.document, ...v.subtitles]);
      const unsure = all.filter((r) => s.unsure.includes(resourceKey(r)));
      commit({ ...s, checking: true, pending: [] });
      setAnnounce('Checking what is already on QDN.');
      // What was published under these identifiers before (a placeholder, a stopped publish) is not this.
      const checked = await alreadyOnQdn(unsure, s.staleUntil);
      if (!alive.current) return;
      const found = [...checked.found];
      s = sendRef.current!;
      commit({
        ...s,
        checking: false,
        unsure: checked.unknown,
        statuses: { ...s.statuses, ...processed(found) },
        failed: omit(s.failed, found),
      });
      // The node could not say for some: sending them now could publish (and charge for) them twice.
      if (checked.unknown.length) {
        settle({
          tone: 'danger',
          text: 'Your node could not say what is already on QDN, so nothing was sent again. Wait a moment, then press Check again.',
        });
        return;
      }
    }
    s = sendRef.current!;
    const twoSteps = needsTwoSteps(s, publicNode === true);
    commit({ ...s, oneRequest: !twoSteps });
    if (twoSteps) return runTwoSteps(plan, fresh);
    const requests = requestsAtOnce(sendRef.current!);
    const pl = plan.playlist;
    const plKey = playlistKey(plan);
    for (const [i, planned] of requests.entries()) {
      const first = fresh && i === 0;
      const at = { at: i, of: requests.length };
      const before = requests.slice(0, i);
      if (!pl || !planned.some((r) => resourceKey(r) === plKey)) {
        const { batch } = asSent(sendRef.current!, planned, before);
        if (!(await sendStep(plan, 1, batch, first, [], at))) return;
        continue;
      }
      // The playlist's request (the last), after the changes "Save to…" is still making to it and
      // before the next one. Shown as being made ready: nothing is sent to Hub yet.
      patchSend((x) => ({ ...x, sending: true, preparing: true, pending: [], batch: at }));
      await inPlaylistTurn(plan, pl.identifier, async () => {
        let held = planned;
        if (pl.kind === 'existing')
          try {
            // Read again now: it can have changed since the publish was prepared.
            refreshPlaylist(plan, (await svc.playlistBodyNow(plan.name, pl.identifier)).doc);
          } catch (e) {
            // The rest goes without it.
            patchSend((x) => ({ ...x, failed: { ...x.failed, [plKey]: errorText(e) } }));
            held = planned.filter((r) => resourceKey(r) !== plKey);
          }
        const { batch, listed } = asSent(sendRef.current!, held, before);
        if (batch.length && !(await sendStep(plan, 1, batch, first, listed, at))) return;
        settle();
        const r = batch.find((x) => resourceKey(x) === plKey);
        const now = sendRef.current;
        if (!r || !now || !isUp(now, plKey) || !playlistCurrent(now, listed)) return;
        svc.rememberPlaylist(plan.name, pl.identifier, playlistBody(plan, listed), { title: r.title ?? '', description: r.description ?? '' });
        playlistChanged(plan.name, pl.identifier);
      });
      return;
    }
    settle();
  }

  /**
   * Two steps, when a public node may refuse a file: first the video files, then the listings of
   * the videos that are up (and the playlist, listing all of them).
   */
  async function runTwoSteps(plan: PublishPlan, fresh: boolean) {
    const files = fileRequests(sendRef.current!);
    for (const [i, batch] of files.entries()) {
      // Only the first request of a new publish goes back to the details when it is declined.
      const first = fresh && i === 0;
      if (!(await sendStep(plan, 1, batch, first, [], { at: i, of: files.length })))
        return;
    }
    const s = sendRef.current!;
    // Listings only for videos whose file is on QDN; picks of videos whose file is not are left out.
    const uploaded = filesUp(s);
    const pl = plan.playlist;
    const plKey = playlistKey(plan);
    const list = playlistDue(s) ? pl : null;
    /** Sends the listings and then, with `add`, the playlist that names them. */
    const sendListings = async (add: boolean) => {
      const listings = listingRequests(sendRef.current!, add);
      for (const [i, batch] of listings.entries())
        if (
          !(await sendStep(plan, 2, batch, false, uploaded, {
            at: i,
            of: listings.length,
          }))
        )
          return;
      settle();
    };
    if (!list) return sendListings(false);
    // After the changes "Save to…" is still making to this playlist, and before the next one.
    patchSend((x) => ({ ...x, checking: true, pending: [] }));
    await inPlaylistTurn(plan, list.identifier, async () => {
      if (list.kind === 'existing')
        try {
          // Read again now: it can have changed while the files were sent.
          refreshPlaylist(plan, (await svc.playlistBodyNow(plan.name, list.identifier)).doc);
        } catch (e) {
          patchSend((x) => ({ ...x, checking: false, failed: { ...x.failed, [plKey]: errorText(e) } }));
          return sendListings(false);
        }
      patchSend((x) => ({ ...x, checking: false }));
      const r = playlistResource(plan, uploaded);
      await sendListings(true);
      const now = sendRef.current;
      if (!now || !isUp(now, plKey) || !playlistCurrent(now, uploaded)) return;
      svc.rememberPlaylist(plan.name, list.identifier, playlistBody(plan, uploaded), { title: r.title ?? '', description: r.description ?? '' });
      playlistChanged(plan.name, list.identifier);
    });
  }

  /**
   * Keeps every listing well under the 1 MiB public nodes take in one request: hover frames,
   * then thumbnails, are encoded smaller until it fits (from the pictures as first taken).
   */
  async function fitPlan(
    build: (videos: VideoInput[], playlist: PlaylistChoice) => PublishPlan,
    videos: VideoInput[],
    playlist: PlaylistChoice
  ): Promise<PublishPlan> {
    let plan = build(videos, playlist);
    const tooBig = (r: PublishResource) =>
      (r.data64?.length ?? 0) > DOCUMENT_BUDGET;
    for (let k = 0; k < videos.length; k++) {
      const original = videos[k];
      for (let i = 0; tooBig(plan.videos[k].document); i++) {
        const step = SHRINK_STEPS[i];
        if (!step)
          throw new Error(
            `The details of “${plan.videos[k].title}” are too large to publish. Choose a simpler thumbnail.`
          );
        videos[k] = {
          ...original,
          extracts: await Promise.all(
            original.extracts.map((x) => shrinkPicture(x, step.extract))
          ),
          cover: step.cover
            ? await shrinkPicture(original.cover, step.cover)
            : original.cover,
        };
        plan = build(videos, playlist);
      }
    }
    if (playlist.kind === 'new') {
      // A new playlist's picture is the first video's thumbnail.
      const original = playlist.cover;
      const sizes = SHRINK_STEPS.flatMap((s) => (s.cover ? [s.cover] : []));
      for (const size of sizes) {
        if (!tooBig(playlistResource(plan, plan.videos))) break;
        playlist = { ...playlist, cover: await shrinkPicture(original, size) };
        plan = build(videos, playlist);
      }
    }
    return plan;
  }

  async function publish() {
    if (preparing || processing || phase !== 'edit') return;
    if (!session) {
      setNotice({ tone: 'info', text: `Sign in with ${HOST} to publish.` });
      return;
    }
    if (!name) {
      setNotice({
        tone: 'warning',
        text: noNameText(`Publishing needs a Qortal name. Register one in ${HOST}, then come back.`),
      });
      return;
    }
    if (!ready.length) {
      setNotice({
        tone: 'danger',
        text: 'None of these files can be published. Remove them and pick others.',
      });
      return;
    }
    const missing =
      ready.some((i) => !i.title.trim() || !i.cover || (i.link.trim() && !normalizeLink(i.link).ok)) ||
      noCategory ||
      (playlistSel === 'new' && !plTitle.trim());
    if (missing) {
      setShowErrors(true);
      if (playlistSel === 'new' && !plTitle.trim()) setMore(true);
      setAnnounce('Some details are missing.');
      focusFirstError();
      return;
    }
    const need = draftsNeed(subFiles);
    if (need) {
      setShowErrors(true);
      setNotice({ tone: 'danger', text: need, subtitles: true });
      focusFirstError();
      return;
    }
    setPreparing(true);
    setNotice(null);
    const subsAtStart = subDrafts();
    const editsAtStart = edits.current;
    // The Publish button is disabled now: focus stays in the window, so Escape still works.
    dialog.current?.focus({ preventScroll: true });
    setAnnounce('Getting the videos ready to publish.');
    try {
      let playlist: PlaylistChoice = { kind: 'none' };
      if (playlistSel === 'new')
        playlist = {
          kind: 'new',
          title: plTitle,
          description: plDesc,
          cover: ready[0].cover!,
        };
      else if (playlistSel !== 'none') {
        const { doc } = await svc.playlistBodyNow(name, playlistSel);
        if (!doc || !Array.isArray(doc.videos))
          throw new Error('Could not read that playlist. Try again in a moment.');
        playlist = { kind: 'existing', identifier: playlistSel, doc };
      }
      const videos: VideoInput[] = await Promise.all(
        ready.map(async (i) => ({
          file: i.file,
          title: i.title,
          description: i.description,
          cover: i.cover!,
          extracts: i.frames.length
            ? i.frames.map((f) => f.extract)
            : await coverToExtracts(i.cover!),
          duration: i.duration,
          link: linkOf(i.link),
        }))
      );
      if (!alive.current) return;
      // The same identifiers on every try while the window is open: the id and code drawn when
      // the video was added, the slug from its title at the first publish.
      const keysOf = (i: Item): VideoKeys => {
        let keys = videoKeys.current.get(i.key);
        if (!keys) {
          keys = {
            ...i.keys,
            identifier: `${VIDEO_BASE}${slugOf(i.title.trim())}_${i.keys.id}`,
          };
          videoKeys.current.set(i.key, keys);
        }
        return keys;
      };
      ready.forEach((i, k) => {
        videos[k].keys = keysOf(i);
      });
      setFixedKeys(Object.fromEntries(videoKeys.current));
      // Picks of videos of this publish point at their listing keys now; picks of videos that
      // cannot be published are dropped.
      ready.forEach((i, k) => {
        const self = `${videos[k].keys!.identifier}_metadata`;
        const picks: WatchNextRef[] = [];
        for (const p of i.watchNext) {
          const local = localItemOf(items, p);
          const ref = local
            ? ready.includes(local)
              ? {
                  service: 'DOCUMENT' as const,
                  name,
                  identifier: `${keysOf(local).identifier}_metadata`,
                }
              : null
            : p;
          if (
            ref &&
            ref.identifier !== self &&
            !picks.some(
              (x) =>
                x.identifier === ref.identifier &&
                x.name.toLowerCase() === ref.name.toLowerCase()
            )
          )
            picks.push(ref);
        }
        videos[k].watchNext = picks.slice(0, 2);
      });
      if (playlist.kind === 'new') {
        playlistKeys.current ??= newPlaylistKeys(plTitle);
        playlist.keys = playlistKeys.current;
      }
      const plan = await fitPlan(
        (vs, pl) =>
          buildPlan({
            name,
            videos: vs,
            category: category!,
            subcategory: filed.subcategory ?? null,
            genres: filed.genres,
            playlist: pl,
          }),
        videos,
        playlist
      );
      // The subtitle files of each video, under identifiers drawn when they were picked.
      for (const [k, v] of plan.videos.entries()) {
        v.subtitles = await Promise.all(
          inSendOrder(draftsFor(ready[k].file, subsAtStart)).map((d) =>
            subtitleResource(d, { name, video: { name, identifier: v.identifier } })
          )
        );
        const big = publicNode === true ? v.subtitles.find(tooLargeForPublicNode) : undefined;
        if (big)
          throw new Error(
            `The subtitles ${big.title} are too large for a public node (about 330 KB of text at most). Remove them or publish from a Qortal node of your own.`
          );
      }
      // Closing the window while this was prepared cancels it: nothing is sent.
      if (!(await mayGoOn())) return;
      // A thumbnail still being made can land after the click: send nothing that is out of date.
      if (edits.current !== editsAtStart || subDrafts() !== subsAtStart) {
        setNotice({
          tone: 'info',
          text: 'The details changed while they were prepared. Check them, then press Publish again.',
        });
        return;
      }
      setCovers(
        Object.fromEntries(
          plan.videos.map((v, k) => [v.identifier, ready[k].cover!])
        )
      );
      setPreparing(false);
      await run(plan, true);
    } catch (e) {
      if (!alive.current) return;
      setNotice({
        tone: 'danger',
        text:
          e instanceof Error ? e.message : 'Could not get the videos ready.',
      });
    } finally {
      if (alive.current) setPreparing(false);
    }
  }

  function retryFailed() {
    const s = sendRef.current;
    if (!s || s.sending || s.checking) return;
    void run(s.plan, false);
  }

  /** Removes listings published without their file, after asking: one more request for each. */
  async function removeOrphans() {
    const s = sendRef.current;
    if (!s || s.sending || s.checking || removing) return;
    const orphans = summaryOf(s).orphans;
    if (!orphans.length) return;
    const one = orphans.length === 1;
    // The playlist is not changed: an entry it has for one of them stays, and does not open.
    const pl = s.plan.playlist;
    const inPlaylist =
      pl && isUp(s, playlistKey(s.plan))
        ? orphans.filter((v) => s.listedInPlaylist?.includes(v.metadataId)).length
        : 0;
    const ok = await ask({
      title: one ? 'Remove the listing?' : `Remove ${orphans.length} listings?`,
      body: `Empty placeholders are published over ${one ? `the listing of “${orphans[0].title}”` : 'these listings'} and ${one ? 'its video' : 'their videos'}, which is how Q-Tube deletes videos. ${HOST} asks ${one ? 'once' : 'once for each'}, for two small publish fees.${
        inPlaylist && pl
          ? ` ${inPlaylist === 1 ? 'Its entry' : 'Their entries'} in the playlist “${pl.title}” ${inPlaylist === 1 ? 'stays and does' : 'stay and do'} not open until Try again publishes ${inPlaylist === 1 ? 'it' : 'them'} anew.`
          : ''
      }`,
      confirmLabel: one ? 'Remove the listing' : 'Remove them',
      tone: 'danger',
    });
    if (!ok || !alive.current) return;
    setRemoving(true);
    let removed = 0;
    let unanswered = false;
    try {
      for (const v of orphans) {
        // As sendStep: Core refuses an account's 26th unconfirmed transaction, which could take
        // one placeholder and refuse the other.
        if (session?.publicKey) {
          const { waitForRoom } = await import('../../lib/subscreen/utils/publishBatches');
          const room = await waitForRoom(session.publicKey, 2, {
            signal: {
              get cancelled() {
                return !alive.current;
              },
            },
            onWait: () =>
              setAnnounce('Waiting for the network to confirm earlier transactions. This takes about a minute.'),
          });
          if (!alive.current) return;
          if (!room) {
            toast.error('Could not remove the listing', 'The network is busy confirming earlier transactions. Try again in a few minutes.');
            return;
          }
        }
        if (!(await mayGoOn())) return;
        const reported = new Set<string>();
        const out = await publishResources(
          svc.videoPlaceholders(s.plan.name, v.metadataId, v.video.identifier),
          (k, st) => {
            if (st.processed) reported.add(k);
          }
        );
        const cur = sendRef.current;
        if (!alive.current || !cur) return;
        const { send: next, removed: gone, unsure } = afterRemoval(cur, v, out, (k) => reported.has(k));
        commit(next);
        if (gone) {
          removed += 1;
          // Gone from every list on this device at once (the node can list it for a few minutes).
          markGone(s.plan.name, v.metadataId);
          svc.forgetListing(s.plan.name, v.metadataId);
        }
        // The listing gone and only its file's placeholder refused: that file never went through,
        // so this one is removed all the same, and the next goes on. Not after a Stop in GO: the
        // user meant to stop, and the next removal would ask (and charge) again at once.
        if (out.ok || (gone && !unsure && !out.cancelled)) continue;
        if (out.cancelled) {
          if (removed) toast.info(`${removed} of ${orphans.length} listings removed`, 'You stopped the rest.');
          return;
        }
        if (unsure) {
          unanswered = true;
          toast.error('No answer for the removal', `${HOST} did not answer in time. Try again publishes the listing anew, with its video file.`);
        } else
          toast.fail(
            removed ? `${removed} of ${orphans.length} listings removed` : 'Could not remove the listing',
            // The node's own reason, when the host passed it on.
            Object.values(out.failed)[0] || out.message
          );
        return;
      }
      toast.success(one ? 'Listing removed' : 'Listings removed', 'It can take a few minutes to disappear everywhere.');
    } finally {
      if (removed) void queryClient.invalidateQueries({ queryKey: ['feed'] });
      if (alive.current) {
        setRemoving(false);
        // The Remove button was disabled, and is gone once it worked: focus stays in the window.
        heading.current?.focus({ preventScroll: true });
        setAnnounce(
          removed === orphans.length
            ? `${one ? 'Listing' : 'Listings'} removed. Try again publishes ${one ? 'it' : 'them'} anew, with the video ${one ? 'file' : 'files'}.`
            : unanswered
              ? 'No answer yet for the removal. Try again publishes the listing anew, with its video file.'
              : removed
                ? `${removed} of ${orphans.length} listings removed.`
                : 'The listing was not removed.'
        );
      }
    }
  }

  async function uploadAnother() {
    if (leavesUnlisted() && !(await ask(unlistedQuestion()))) return;
    queue.current = [];
    current.current?.ctrl.abort();
    dispatchItems({ type: 'reset' });
    clearDrafts();
    commit(null);
    videoKeys.current = new Map();
    setFixedKeys({});
    playlistKeys.current = null;
    setCovers({});
    setPhase('edit');
    setShowErrors(false);
    setNotice(null);
    setPlaylistSel('none');
    setPlTitle('');
    setPlDesc('');
  }

  /** Leaves the window for another page, asking first as closing does. */
  async function leaveTo(path: string) {
    if (confirmOpen()) return;
    if (leavesUnlisted() && !(await ask(unlistedQuestion()))) return;
    navigate(path);
    onClose();
  }

  function watch(metadataId: string) {
    if (send) void leaveTo(watchPath(send.plan.name, metadataId));
  }

  async function openClassic() {
    if (!onClassic || confirmOpen()) return;
    // Through ask(): a publish being prepared waits for the answer and stops if the window goes.
    if (
      items.length &&
      !(await ask({
        title: 'Open the classic editor?',
        body: 'The videos you picked here are not carried over.',
        confirmLabel: 'Open it',
      }))
    )
      return;
    onClassic();
  }

  // ---------------------------------------------------------------- views

  const account = !session ? (
    <div className="pub-note info">
      <Info aria-hidden="true" />
      <div>
        Sign in with {HOST} to publish.{' '}
        <button
          type="button"
          className="pub-link"
          onClick={() => void signIn()}
        >
          Sign in
        </button>
      </div>
    </div>
  ) : !name ? (
    <div className="pub-note warning">
      <AlertTriangle aria-hidden="true" />
      <div>
        {noNameText(
          `Publishing needs a Qortal name. Register one in ${HOST}, then come back.`
        )}
      </div>
    </div>
  ) : (
    <div className="pub-as">
      <span className="pub-as-label">Publish as</span>
      <NameSwitch
        value={name}
        names={names}
        primary={session.primaryName}
        recent={recentNames}
        onChange={pickName}
        disabled={preparing || phase !== 'edit'}
      />
    </div>
  );

  // What each picked video's listing will be called, and the others offered as its picks.
  const listingKeyOf = (it: Item): WatchNextRef | null =>
    name ? itemListingKey(it, name, fixedKeys[it.key]) : null;
  const localOf = (it: Item): WatchNextLocal[] =>
    items
      .filter((o) => o !== it && o.phase !== 'failed')
      .flatMap((o) => {
        const ref = listingKeyOf(o);
        return ref
          ? [
              {
                ref,
                title: o.title.trim() || o.file.name,
                poster: o.cover ?? undefined,
              },
            ]
          : [];
      });
  /** For a card whose options are open (asked only then: it goes through every picked video). */
  const picksOf = (it: Item): ItemPicks => ({
    // A video of this publish goes by its listing key as it is now: its title, or the name, may
    // have changed since it was picked.
    value: it.watchNext.map((p) => {
      const local = localItemOf(items, p);
      return (local && listingKeyOf(local)) || p;
    }),
    self: listingKeyOf(it),
    local: localOf(it),
  });

  const done = view === 'done' && send ? summaryOf(send) : null;
  const singleDone =
    done && done.total === 1 && done.complete ? send!.plan.videos[0] : null;
  const playlistDone =
    done && send!.plan.playlist && done.uploaded.length && done.playlistOk
      ? send!.plan.playlist
      : null;

  const headingText =
    view === 'pick'
      ? onSwitchType
        ? 'Publish'
        : 'Publish videos'
      : view === 'details'
        ? items.length > 1
          ? `${items.length} videos`
          : 'Video details'
        : view === 'publishing'
          ? 'Publishing'
          : 'Done';

  return createPortal(
    <div
      className={clsx('pub-backdrop', dragging && 'dragging')}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (view === 'pick') onClose();
        else if (view === 'done') void requestClose();
      }}
      {...dragProps}
    >
      <div
        ref={dialog}
        className={clsx('pub', `is-${view}`)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="pub-head">
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            {headingText}
          </h2>
          {onSwitchType && (
            <TypeSwitch value="video" onChange={(t) => void switchType(t)} />
          )}
          <button
            type="button"
            className="pub-close"
            aria-label="Close"
            onClick={() => void requestClose()}
          >
            <X aria-hidden="true" />
          </button>
        </header>

        <div ref={body} className="pub-body" tabIndex={-1}>
          {notice && !(notice.subtitles && !draftsNeed(subFiles)) && !(name && notice.text === NAMES_UNREAD) && (
            <div className={clsx('pub-note', notice.tone)} role="alert">
              {notice.tone === 'info' ? (
                <Info aria-hidden="true" />
              ) : (
                <AlertTriangle aria-hidden="true" />
              )}
              <div>{notice.text}</div>
              <button
                type="button"
                className="pub-note-x"
                aria-label="Dismiss"
                onClick={() => setNotice(null)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          )}

          {view === 'pick' && (
            <div className="pub-pick">
              <div className={clsx('pub-drop', dragging && 'over')}>
                <span className="pub-drop-icon" aria-hidden="true">
                  <CloudUpload />
                </span>
                <p className="pub-drop-title">Drag and drop video files here</p>
                <p className="pub-hint">
                  MP4 or WebM, up to 2 GB each. You can pick several at once,
                  and their subtitle files (SRT, VTT, ASS) with them.
                </p>
                <button
                  ref={chooseBtn}
                  type="button"
                  className="btn btn-primary btn-lg pub-choose"
                  onClick={chooseFiles}
                >
                  Choose files
                </button>
              </div>
              {account}
              <p className="pub-fineprint">
                Videos are public on the Qortal network once published. H.265
                (HEVC) and MKV files do not play in browsers.
                {onClassic && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="pub-link"
                      onClick={() => void openClassic()}
                    >
                      Link a video already on QDN
                    </button>
                  </>
                )}
              </p>
            </div>
          )}

          {view === 'details' && (
            <>
              {tooBigForPublicNode > 0 && (
                <div className="pub-note warning">
                  <AlertTriangle aria-hidden="true" />
                  <div>
                    You are connected through a public node. Public nodes may
                    refuse files over 1 MB, so{' '}
                    {items.length === 1
                      ? 'this video'
                      : tooBigForPublicNode === 1
                        ? 'one of these videos'
                        : `${tooBigForPublicNode} of these videos`}{' '}
                    may not publish. A Qortal node of your own takes large
                    videos.
                  </div>
                </div>
              )}
              {session && name && account}
              <SubsTray videos={subVideos} />
              {/* Locked while the publish is prepared: it sends the details as they were. */}
              <fieldset className="pub-lock" disabled={preparing}>
                <ul className="pub-items">
                  {items.map((it, i) => (
                    <ItemCard
                      key={it.key}
                      item={it}
                      index={i}
                      count={items.length}
                      showErrors={showErrors}
                      dispatch={dispatch}
                      onError={(m) => toast.error('Thumbnail', m)}
                      owner={name}
                      picksOf={picksOf}
                    />
                  ))}
                </ul>

                <section
                  className="pub-shared"
                  aria-labelledby={`${ids}-shared`}
                >
                  <h3 id={`${ids}-shared`} className="sr-only">
                    {items.length > 1 ? 'For all videos' : 'More details'}
                  </h3>
                  <div className="pub-field">
                    <label htmlFor={`${ids}-cat`}>
                      Categories
                      {items.length > 1 && (
                        <span className="pub-optional"> for all videos</span>
                      )}
                    </label>
                    <GenreField
                      id={`${ids}-cat`}
                      value={filed}
                      kinds={!onSwitchType}
                      onKind={
                        onSwitchType &&
                        ((k) => k !== 'video' && void switchType(k, true))
                      }
                      startOpen={openGenres}
                      required
                      invalid={Boolean(categoryError)}
                      describedBy={
                        categoryError ? `${ids}-cat-err` : undefined
                      }
                      onChange={setFiled}
                    />
                    {categoryError && (
                      <p id={`${ids}-cat-err`} className="pub-error">
                        {categoryError}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    className={clsx('pub-more', more && 'open')}
                    aria-expanded={more}
                    aria-controls={moreId}
                    onClick={() => setMore((m) => !m)}
                  >
                    <span>More options</span>
                    <span className="pub-more-sum">
                      {playlistSel !== 'none' && 'playlist'}
                    </span>
                    <ChevronDown aria-hidden="true" />
                  </button>
                  {more && (
                    <div id={moreId} className="pub-more-body">
                      <div className="pub-field">
                        <label htmlFor={`${ids}-pl`}>
                          Add to a playlist{' '}
                          <span className="pub-optional">optional</span>
                        </label>
                        <select
                          id={`${ids}-pl`}
                          className="select"
                          value={playlistSel}
                          onChange={(e) => setPlaylistSel(e.target.value)}
                        >
                          <option value="none">No playlist</option>
                          <option value="new">New playlist…</option>
                          {(playlists.data ?? []).length > 0 && (
                            <optgroup label="Your playlists">
                              {(playlists.data ?? []).map((p) => (
                                <option key={p.identifier} value={p.identifier}>
                                  {p.title}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        {playlists.isLoading && (
                          <p className="pub-hint">
                            Looking for your playlists…
                          </p>
                        )}
                      </div>
                      {playlistSel === 'new' && (
                        <div className="pub-sub">
                          <div className="pub-field">
                            <label htmlFor={`${ids}-pln`}>Playlist name</label>
                            <input
                              id={`${ids}-pln`}
                              className={clsx(
                                'input',
                                playlistError && 'invalid'
                              )}
                              value={plTitle}
                              maxLength={180}
                              autoComplete="off"
                              aria-invalid={Boolean(playlistError)}
                              aria-describedby={
                                playlistError ? `${ids}-pln-err` : undefined
                              }
                              data-pub-invalid={
                                playlistError ? 'true' : undefined
                              }
                              onChange={(e) =>
                                setPlTitle(
                                  e.target.value.replace(/[\r\n]+/g, '')
                                )
                              }
                            />
                            {playlistError && (
                              <p id={`${ids}-pln-err`} className="pub-error">
                                {playlistError}
                              </p>
                            )}
                          </div>
                          <div className="pub-field">
                            <label htmlFor={`${ids}-pld`}>
                              Playlist description{' '}
                              <span className="pub-optional">optional</span>
                            </label>
                            <MentionBox
                              id={`${ids}-pld`}
                              rows={2}
                              value={plDesc}
                              onText={setPlDesc}
                            />
                          </div>
                          <p className="pub-hint">
                            It uses the first video’s thumbnail and this
                            category.
                          </p>
                        </div>
                      )}
                      {onClassic && (
                        <p className="pub-hint">
                          Publishing a video that is already on QDN?{' '}
                          <button
                            type="button"
                            className="pub-link"
                            onClick={() => void openClassic()}
                          >
                            Use the classic editor
                          </button>
                        </p>
                      )}
                    </div>
                  )}
                </section>
              </fieldset>
              {(!session || !name) && account}
            </>
          )}

          {view === 'publishing' && send && (
            <ProgressView send={send} covers={covers} />
          )}

          {view === 'done' && send && (
            <>
              <DoneView
                send={send}
                covers={covers}
                onWatch={watch}
                onRetry={retryFailed}
                onRemove={() => void removeOrphans()}
                removing={removing}
              />
              {playlistDone && (
                <p className="pub-hint pub-center">
                  Added to the playlist{' '}
                  <button
                    type="button"
                    className="pub-link"
                    onClick={() =>
                      void leaveTo(
                        playlistPath(send.plan.name, playlistDone.identifier)
                      )
                    }
                  >
                    {playlistDone.title}
                  </button>
                  .
                </p>
              )}
            </>
          )}
        </div>

        {view === 'details' && (
          <footer className="pub-foot">
            <div className="pub-foot-info">
              {lowBalance ? (
                <span className="pub-low">
                  <AlertTriangle aria-hidden="true" /> The fee is{' '}
                  {qort(feeTotal)}, more than your balance ({qort(balance.data)}
                  ).
                </span>
              ) : (
                <span>
                  {name && (
                    <>
                      As <strong>{name}</strong> ·{' '}
                    </>
                  )}
                  Fee {qort(feeTotal)}
                </span>
              )}
            </div>
            <div className="pub-foot-actions">
              <button
                type="button"
                className="btn pub-add"
                onClick={chooseFiles}
                disabled={preparing}
                aria-label="Add more videos"
              >
                <Plus aria-hidden="true" />
                <span>Add more</span>
              </button>
              <button
                type="button"
                className="btn btn-primary pub-go"
                disabled={processing || preparing || !ready.length}
                onClick={() => void publish()}
              >
                {preparing ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Preparing…
                  </>
                ) : processing ? (
                  `Getting ready… ${prepPct}%`
                ) : ready.length > 1 ? (
                  `Publish ${ready.length} videos`
                ) : (
                  'Publish'
                )}
              </button>
            </div>
          </footer>
        )}

        {view === 'done' && (
          <footer className="pub-foot end">
            <div className="pub-foot-actions">
              <button
                type="button"
                className="btn"
                onClick={() => void uploadAnother()}
              >
                <Plus aria-hidden="true" />
                {singleDone ? 'Publish another' : 'Publish more'}
              </button>
              {singleDone ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => watch(singleDone.metadataId)}
                >
                  Watch
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void requestClose()}
                >
                  Done
                </button>
              )}
            </div>
          </footer>
        )}

        {dragging && (
          <div className="pub-dropping" aria-hidden="true">
            <CloudUpload />
            <span>Drop to add</span>
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          // Android greys out endings it does not know, so GO lists videos only.
          accept={isGo() ? 'video/*' : `video/*,${SUBTITLE_ACCEPT}`}
          multiple
          hidden
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="sr-only" role="status" aria-live="polite">
          {announce}
        </div>
      </div>
    </div>,
    document.body
  );
}
