// The publish window for a movie, a TV series or a trailer: the form (Movie or TV Series, loaded
// on their own), the Review of what will be sent, then the publish (each file with its listing,
// per window of episodes) and what came of it. Same chrome, focus, Escape and close questions as
// the Video window.
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Film, Info, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { HOST } from '../../lib/core';
import { bytes, timeAgo } from '../../lib/format';
import type { WatchNextRef } from '../../lib/metaDoc';
import {
  afterTitlePublish,
  checkForNode,
  draftKey,
  draftVideoKeys,
  drawVideoKeys,
  fileKey,
  loadTitleTools,
  orphanListings,
  planTitlePublish,
  runTitlePlan,
  type TitleKind,
  type TitlePlan,
  type TitleRunResult,
  type TitleStep,
  type TitleVideoKeys,
} from '../../lib/publishTitle';
import { publishResources, resourceKey, usesPublicNode, type ResourceStatus } from '../../lib/publishVideo';
import { queryClient, useActiveName, useBalance, useBalanceWatch, useRecentNames, useSession, useSetActiveName } from '../../lib/queries';
import { openQuickRev } from '../../lib/rev';
import { navigate, playlistPath, watchPath } from '../../lib/router';
import { NAMES_UNREAD, noNameText, signIn } from '../../lib/service';
import { loadTitle } from '../../lib/subscreen';
import type { PublishDraft } from '../../lib/subscreen/types/publish';
import type { TitleRef } from '../../lib/subscreen/types/title';
import { errorText, toast, type PublishType } from '../../lib/store';
import { isTitleDraftDirty, useStoredTitleDraft, withStoredDraft } from '../../lib/titleDraft';
import { subDrafts } from '../../lib/subtitles/drafts';
import { addSubtitles } from '../../lib/subtitles/titlePlan';
import { NameSwitch } from '../NameSwitch';
import { confirmOpen, dialogKeyDown, useCloseGuard, useDialogFocus } from './dialog';
import { emptyDraft, hasOwnDetails, typedOnly, type LeftForm, type PublishForms } from './kindChange';
import { useTitlePort } from './title/port';
import { titledByFile } from './title/util';
import { TitleProgress } from './TitleProgress';
import { reviewBlockers, TitleReview } from './TitleReview';
import { TypeSwitch, type SwitchType } from './TypeSwitch';

const MovieForm = lazy(() => import('./title/MovieForm'));
const SeriesForm = lazy(() => import('./title/SeriesForm'));

type View = 'form' | 'review' | 'publishing' | 'done';

const hasFiles = (d: PublishDraft) => Boolean(d.file || d.episodes.length || d.trailer);

/** Closing while a stored draft was offered and not answered: that one stays, the form does not. */
const NOT_KEPT = 'Your earlier draft stays on this device. What you entered here is not kept. To keep it, continue or discard that draft first.';

/** The files of a draft, by fileKey: to tell whether a re-plan sends the same files. */
const videoKeysOf = (plan: TitlePlan) => new Set((plan.resources ?? []).filter((r) => r.service === 'VIDEO').map((r) => resourceKey(r)));

export default function TitlePublish({
  kind,
  presetName,
  titleRef,
  forms,
  onClose,
  onNamePicked,
  onSwitchType,
}: {
  kind: PublishType;
  presetName?: string;
  /** Another name was picked: the one it was opened for no longer counts. */
  onNamePicked?: () => void;
  /** A trailer's title. */
  titleRef?: { service: string; name: string; identifier: string };
  /** It was another kind before: what was picked and typed there. */
  forms?: PublishForms | null;
  onClose(): void;
  onSwitchType(t: PublishType, left: LeftForm): void;
}) {
  const titleKind: TitleKind = kind === 'series' ? 'series' : kind === 'trailer' ? 'trailer' : 'movie';
  const formKind: 'movie' | 'series' = titleKind === 'series' ? 'series' : 'movie';
  const session = useSession();
  const names = session?.names ?? [];
  const activeName = useActiveName();
  const setActiveName = useSetActiveName();
  const recentNames = useRecentNames();
  const [chosenName, setChosenName] = useState<string | null>(presetName ?? null);
  const name = chosenName && names.includes(chosenName) ? chosenName : activeName;
  const balance = useBalance(Boolean(session));

  const [view, setView] = useState<View>('form');
  const before = titleKind === 'trailer' ? undefined : forms?.[formKind];
  const carry = forms?.videos;
  const [draft, setDraft] = useState<PublishDraft>(() => before?.draft ?? emptyDraft(formKind));
  const [notice, setNotice] = useState<{ tone: 'info' | 'danger' | 'warning'; text: string } | null>(() =>
    titleKind === 'movie' && (carry?.length ?? 0) > 1 ? { tone: 'info', text: 'A movie is one video: the first one you picked is used. Choose TV Series to publish several as episodes.' } : null
  );
  const [publicNode, setPublicNode] = useState(false);
  const [newKeys, setNewKeys] = useState<WatchNextRef[]>([]);
  const [plan, setPlan] = useState<TitlePlan | null>(null);
  const [planning, setPlanning] = useState<{ text: string; fraction: number } | null>(null);
  const [step, setStep] = useState<TitleStep | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ResourceStatus>>({});
  const [result, setResult] = useState<TitleRunResult | null>(null);
  const [landed, setLanded] = useState<Set<string>>(() => new Set());
  // Looking on QDN for what Hub did not answer for, before anything is sent again.
  const [checking, setChecking] = useState(false);
  const [announce, setAnnounce] = useState('');

  const ids = useId();
  const titleId = `${ids}-title`;
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const guard = useCloseGuard(dialog);
  // Ids drawn for each file when it was added (kept while the window is open), the new series'
  // playlist id, and what went through: trying again updates the same title.
  const keys = useRef(new Map<string, TitleVideoKeys>());
  const playlistId = useRef<string | undefined>(undefined);
  const landedRef = useRef<Set<string>>(new Set());
  // Sent without an answer from Hub in time: looked up before the next try.
  const unsureRef = useRef<string[]>([]);
  // Went through, then a Stop in GO took their data back: not sent again yet.
  const takenRef = useRef<Set<string>>(new Set());
  const lastPlan = useRef<TitlePlan | null>(null);
  const work = useRef<AbortController | null>(null);

  useDialogFocus(dialog, heading);
  useEffect(() => () => work.current?.abort(), []);

  useEffect(() => {
    let on = true;
    void usesPublicNode().then((v) => on && setPublicNode(v === true));
    return () => {
      on = false;
    };
  }, []);

  // A new step: screen readers hear its heading.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [view]);
  // The list of genres goes on after a change of kind, not again after each step back to the form.
  const [openGenres, setOpenGenres] = useState(Boolean(forms?.openGenres));
  if (openGenres && view !== 'form') setOpenGenres(false);

  // Videos carried from another window become the episodes (season and episode from their names).
  // Until the tools for that are here they wait: they go along when it is left, or asks before closing.
  const waiting = useRef(titleKind === 'series' && Boolean(carry?.length));
  const fileTitle = Boolean(before?.fileTitle);
  useEffect(() => {
    if (titleKind !== 'series' || !carry?.length) return;
    let on = true;
    void loadTitleTools().then((t) => {
      if (!on) return;
      waiting.current = false;
      setDraft((d) => {
        // Only a file's name is shortened to the series in it: a typed "Babylon 5" stays.
        const own = d.title.trim();
        const named = own || carry[0].title;
        const title = d.addTo || (own && !fileTitle) ? d.title : t.seriesGroup.parseShowTitle(named).seriesTitle || named;
        return { ...d, title, episodes: t.episodes.addEpisodeFiles(d.episodes, carry.map((c) => c.file), title) };
      });
    });
    return () => {
      on = false;
    };
  }, [titleKind, carry, fileTitle]);

  // A draft kept from last time is offered until it is answered, and not written over before.
  const { port } = useTitlePort();
  const typed = useMemo(() => typedOnly(draft, carry ?? [], (d, file) => port !== null && titledByFile(port, d, file.name)), [draft, carry, port]);
  const stored = useStoredTitleDraft(name, formKind, draft, typed, titleKind !== 'trailer' && !result?.ok, before?.answered);
  const offer = stored.offer;
  const dirty = isTitleDraftDirty(draft);

  // Listing keys of the draft's videos, drawn as files are added (offered as "From this publish").
  useEffect(() => {
    if (titleKind === 'trailer' || !name) return;
    const files = draft.kind === 'movie' ? (draft.file ? [draft.file] : []) : draft.episodes.map((e) => e.file);
    for (const f of files) if (!keys.current.has(fileKey(f))) keys.current.set(fileKey(f), drawVideoKeys());
    let on = true;
    void draftVideoKeys(draft, name, keys.current).then((k) => on && setNewKeys(k));
    return () => {
      on = false;
    };
  }, [titleKind, draft, name]);

  // A trailer's title, for its QDN title ("<title> trailer").
  const ref = useMemo((): TitleRef | undefined => (titleRef ? ({ service: titleRef.service, name: titleRef.name, identifier: titleRef.identifier } as TitleRef) : undefined), [titleRef]);
  const trailerTitle = useQuery({ queryKey: ['scr', 'title', 'publish', ref], queryFn: () => loadTitle(ref!), enabled: titleKind === 'trailer' && Boolean(ref), staleTime: 120_000 });
  const forTitle = trailerTitle.data?.title?.trim() ?? '';

  const busy = view === 'publishing' || planning != null;
  useBalanceWatch(view === 'review');
  const blockers = view === 'review' ? reviewBlockers(titleKind, titleKind === 'trailer' ? { ...draft, title: forTitle || draft.title } : draft, plan, balance.data) : [];

  // ---------------------------------------------------------------- names

  function pickName(n: string) {
    if (n === name) return;
    try {
      setActiveName(n);
    } catch (e) {
      toast.error('Could not switch names', errorText(e));
      return;
    }
    setChosenName(n);
    onNamePicked?.();
    toast.info(`Now publishing as ${n}`);
  }

  // ---------------------------------------------------------------- closing and switching

  /** After a publish that did not fully go through: asks before leaving what only this window can still publish. */
  const leaveRest = async () => {
    // Hub finishes a trailer on its own; a title needs its listings from this window.
    // What a Stop took back after it went through (a video file alone shows nowhere).
    const stopped = [...takenRef.current].some((k) => !k.startsWith('VIDEO/'));
    if (titleKind === 'trailer' || (!landedRef.current.size && !unsureRef.current.length && !stopped)) return true;
    const orphans = lastPlan.current ? orphanListings(lastPlan.current, landedRef.current) : [];
    const one = orphans.length === 1;
    return guard.ask({
      title: 'Leave without the rest?',
      body: orphans.length
        ? `${one ? `The listing “${orphans[0].title}” is` : `${orphans.length} listings are`} published, but ${one ? 'its video file' : 'their video files'} did not go through: ${one ? 'it shows' : 'they show'} on Q-Tube and ${one ? 'does' : 'do'} not play. Stay and press Try again, which sends only what is missing. Once you leave, this window cannot finish it under the same identifiers.`
        : stopped
          ? 'Publishing was stopped after some parts went through. They are on QDN without their data, so they show on Q-Tube and do not open. Stay and press Try again, which sends them again under the same identifiers. Once you leave, this window cannot.'
          : landedRef.current.size
            ? 'Some parts were not published. Once you leave, this window cannot finish them under the same identifiers.'
            : `${HOST} may still be publishing the files. Their listings are published from this window: once you leave, the title does not show.`,
      confirmLabel: 'Leave',
      tone: 'danger',
    });
  };

  /** While publishing: each file goes with its listing (else in two steps). */
  const together = step ? step.oneRequest : !plan?.twoSteps;
  /**
   * While publishing: whether requests are still to come from this window after the one in flight
   * (one waiting for the network is not sent to Hub yet).
   */
  const moreToSend = () =>
    !together || Boolean(step?.waiting) || (step ? step.request + 1 < step.requests || step.window + 1 < step.windows : (plan?.confirmations ?? 1) > 1);

  async function requestClose() {
    if (confirmOpen()) return;
    if (view === 'publishing') {
      const ok = await guard.ask({
        title: 'Close while publishing?',
        body: step?.waiting
          ? `Nothing more goes to ${HOST} until the network confirms earlier transactions, and the rest is sent from this window. Close it now and the rest is not published.`
          : titleKind === 'trailer' || !moreToSend()
            ? `${HOST} finishes what you confirmed. You will not see here whether it went through.`
            : together
              ? `${HOST} finishes the part you confirmed, but the next parts are sent from this window. Close it before then and the title is not complete.`
              : `${HOST} finishes what you confirmed, but the listings, cast & crew and series are published from this window once the files are sent. Close it before then and the title does not show.`,
        confirmLabel: 'Close',
      });
      if (!ok) return;
    } else if (view === 'done') {
      if (!result?.ok && !(await leaveRest())) return;
    } else if (hasFiles(draft) || waiting.current || (offer && dirty)) {
      const ok = await guard.ask({
        title: 'Close this window?',
        body: titleKind === 'trailer' ? 'The file you picked is not kept.' : offer ? NOT_KEPT : 'What you typed is kept on this device for next time. The files you picked are not.',
        confirmLabel: 'Close',
      });
      if (!ok) return;
    }
    void stored.save();
    onClose();
  }

  /** `openGenres`: chosen above the genres, so that list goes on there. */
  async function switchType(t: SwitchType, openGenres = false) {
    if (confirmOpen()) return;
    if (view === 'publishing') {
      const ok = await guard.ask({
        title: 'Discard what you picked?',
        body: `Publishing stops here. ${HOST} finishes what you confirmed, but nothing more is sent from this window.`,
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
    } else if (view === 'done') {
      if (!result?.ok && !(await leaveRest())) return;
    } else if (t === 'rev' && (hasFiles(draft) || waiting.current || (offer && dirty))) {
      const ok = await guard.ask({
        title: 'Discard what you picked?',
        body: offer ? NOT_KEPT : 'The files you picked are not kept. What you typed stays on this device for next time.',
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
    }
    if (t === 'rev') {
      void stored.save();
      onClose();
      openQuickRev();
      return;
    }
    if (view === 'publishing' || view === 'done') {
      void stored.save();
      onSwitchType(t, { kind: null, name, openGenres });
      return;
    }
    work.current?.abort();
    stored.leave(hasOwnDetails(draft, carry ?? [], t, typed));
    const named = Boolean(draft.title.trim()) && !typed.title.trim();
    onSwitchType(t, { kind: formKind, name, openGenres, waiting: waiting.current, form: { draft, answered: stored.free, fileTitle: named } });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    dialogKeyDown(e, dialog.current, () => void requestClose());
  }

  // ---------------------------------------------------------------- review and publish

  async function review() {
    if (busy) return;
    if (!session) {
      setNotice({ tone: 'info', text: `Sign in with ${HOST} to publish.` });
      return;
    }
    if (!name) {
      setNotice({ tone: 'warning', text: noNameText(`Publishing needs a Qortal name. Register one in ${HOST}, then come back.`) });
      return;
    }
    // A trailer carries its title's name on QDN: never published before that is known.
    if (titleKind === 'trailer' && !forTitle) return;
    const d = titleKind === 'trailer' ? { ...draft, title: forTitle || draft.title } : draft;
    setNotice(null);
    // What the fees are held against is read again.
    void queryClient.invalidateQueries({ queryKey: ['balance'] });
    setView('review');
    // The same draft (and name) keeps its plan: trying again sends what did not land, nothing new.
    if (lastPlan.current && lastPlan.current.draftKey === draftKey(d, name) && lastPlan.current.titleRef.name === (titleKind === 'trailer' ? ref?.name : name)) {
      const again = lastPlan.current;
      const ctrl = new AbortController();
      work.current = ctrl;
      setPlan(null);
      await addSubtitles(again, subDrafts(), name, publicNode);
      await checkForNode(again, publicNode);
      if (guard.alive.current && !ctrl.signal.aborted) setPlan(again);
      return;
    }
    setPlan(null);
    setPlanning({ text: 'Getting the details ready…', fraction: 0 });
    const ctrl = new AbortController();
    work.current = ctrl;
    try {
      const p = await planTitlePublish(
        d,
        { name, publicNode },
        {
          kind: titleKind,
          trailerFor: ref,
          keys: keys.current,
          playlistId: playlistId.current,
          signal: ctrl.signal,
          onProgress: (text, fraction) => guard.alive.current && setPlanning({ text, fraction }),
        }
      );
      if (!guard.alive.current || ctrl.signal.aborted) return;
      for (const [k, v] of p.keys ?? []) keys.current.set(k, v);
      playlistId.current = p.playlistId ?? playlistId.current;
      // A new plan after a partial publish: its files that went through are not sent again; the
      // listings, cast & crew and series are, as the details may have changed.
      if (lastPlan.current && lastPlan.current !== p) {
        const files = videoKeysOf(p);
        landedRef.current = new Set([...landedRef.current].filter((k) => files.has(k)));
        setLanded(landedRef.current);
      }
      await addSubtitles(p, subDrafts(), name, publicNode);
      await checkForNode(p, publicNode);
      if (!guard.alive.current || ctrl.signal.aborted) return;
      lastPlan.current = p;
      setPlan(p);
    } catch (e) {
      if (!guard.alive.current || (e as Error)?.name === 'AbortError') return;
      setView('form');
      setNotice({ tone: 'danger', text: errorText(e) });
    } finally {
      if (guard.alive.current) setPlanning(null);
    }
  }

  function backToForm() {
    work.current?.abort();
    setPlanning(null);
    setNotice(null);
    setView('form');
  }

  async function publish() {
    const p = plan;
    if (!p || !name || blockers.length || view === 'publishing') return;
    if (!(await guard.mayGoOn())) return;
    const ctrl = new AbortController();
    work.current = ctrl;
    // Identifiers are fixed from the first publish on: a later plan keeps them, whatever the title.
    for (const r of p.resources ?? []) {
      if (r.service !== 'VIDEO' || !r.file) continue;
      const k = keys.current.get(fileKey(r.file));
      if (k && !k.identifier && r.identifier.endsWith(`_${k.id}`)) k.identifier = r.identifier;
    }
    setNotice(null);
    setView('publishing');
    setResult(null);
    setStep(null);
    setStatuses({});
    const trailer = titleKind === 'trailer';
    const atOnce = trailer ? `Publishing the trailer. Confirm in ${HOST}.` : `Publishing. Confirm in ${HOST}.`;
    const stepOne = `Step 1 of 2: publishing the video files. Confirm in ${HOST}.`;
    // What to confirm is said once the request goes out (onStep).
    if (!unsureRef.current.length) setAnnounce('Getting ready…');
    const r = await runTitlePlan(
      p,
      {
        name,
        publicKey: session?.publicKey || null,
        publicNode,
        signal: ctrl.signal,
        send: (batch, onProcessed) =>
          publishResources(batch, (k, s) => {
            if (s.processed) onProcessed?.(k);
            if (guard.alive.current) setStatuses((x) => ({ ...x, [k]: s }));
          }),
        onStep: (s) => {
          if (!guard.alive.current) return;
          setStep(s);
          if (!s.waiting) setStatuses((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !s.keys.includes(k))));
          setAnnounce(
            s.waiting
              ? 'Waiting for the network to confirm earlier transactions.'
              : s.oneRequest || trailer
                ? atOnce
                : s.step === 1
                  ? stepOne
                  : `Step 2 of 2: publishing the listings. Confirm in ${HOST}.`
          );
        },
        // An open close question holds the next request back until it is answered.
        mayGoOn: guard.mayGoOn,
        onLanded: (keys) => guard.alive.current && setLanded(keys),
        onChecking: (on) => {
          if (!guard.alive.current) return;
          setChecking(on);
          if (on) setAnnounce('Checking what is already on QDN.');
        },
      },
      landedRef.current,
      unsureRef.current
    );
    if (!guard.alive.current) return;
    landedRef.current = r.landed;
    unsureRef.current = r.unsure;
    takenRef.current = new Set([...takenRef.current, ...r.takenBack].filter((k) => !r.landed.has(k)));
    setLanded(new Set(r.landed));
    setChecking(false);
    setResult(r);
    if (r.landed.size) {
      void afterTitlePublish(p, r.landed, name);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      void queryClient.invalidateQueries({ queryKey: ['scr'] });
      void queryClient.invalidateQueries({ queryKey: ['balance'] });
    }
    if (r.ok) {
      if (titleKind !== 'trailer') stored.published();
      setView('done');
      setAnnounce('Published.');
      return;
    }
    // Declined before anything went through: back to the Review, as it was. A Stop in GO after
    // some of it went through leaves those on QDN without their data: they are shown, to send again.
    if (r.cancelled && !r.landed.size && !r.unsure.length && !takenRef.current.size) {
      setView('review');
      setNotice({ tone: 'info', text: 'Publishing was cancelled. Nothing was published.' });
      setAnnounce('Publishing was cancelled. Nothing was published.');
      return;
    }
    setView('done');
    setAnnounce('Some parts were not published.');
  }

  function open() {
    const p = plan;
    if (!p || !name) return;
    if (p.titleRef.service === 'PLAYLIST') navigate(playlistPath(p.titleRef.name, p.titleRef.identifier));
    else navigate(watchPath(p.titleRef.name, p.titleRef.identifier));
    onClose();
  }

  // ---------------------------------------------------------------- views

  const label = titleKind === 'movie' ? 'Movie' : titleKind === 'series' ? 'TV Series' : 'Trailer';
  const headingText = view === 'review' ? 'Review' : view === 'publishing' ? 'Publishing' : view === 'done' ? (result?.ok ? 'Published' : 'Done') : titleKind === 'trailer' ? 'Publish a trailer' : `Publish a ${label === 'Movie' ? 'movie' : 'TV series'}`;
  const Form = formKind === 'movie' ? MovieForm : SeriesForm;

  const account = !session ? (
    <div className="pub-note info">
      <Info aria-hidden="true" />
      <div>
        Sign in with {HOST} to publish.{' '}
        <button type="button" className="pub-link" onClick={() => void signIn()}>
          Sign in
        </button>
      </div>
    </div>
  ) : !name ? (
    <div className="pub-note warning">
      <AlertTriangle aria-hidden="true" />
      <div>{noNameText(`Publishing needs a Qortal name. Register one in ${HOST}, then come back.`)}</div>
    </div>
  ) : (
    <div className="pub-as">
      <span className="pub-as-label">Publish as</span>
      <NameSwitch value={name} names={names} primary={session.primaryName} recent={recentNames} onChange={pickName} disabled={busy || view === 'done'} />
    </div>
  );

  return createPortal(
    <div
      className="pub-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && view === 'done') void requestClose();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div ref={dialog} className={clsx('pub', 'pub-title-window', `is-${view}`, `kind-${titleKind}`)} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <header className="pub-head">
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            {headingText}
          </h2>
          {titleKind !== 'trailer' && <TypeSwitch value={titleKind} onChange={(t) => void switchType(t)} />}
          <button type="button" className="pub-close" aria-label="Close" onClick={() => void requestClose()}>
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="pub-body">
          {notice && !(name && notice.text === NAMES_UNREAD) && (
            <div className={clsx('pub-note', notice.tone)} role="alert">
              {notice.tone === 'info' ? <Info aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
              <div>{notice.text}</div>
              <button type="button" className="pub-note-x" aria-label="Dismiss" onClick={() => setNotice(null)}>
                <X aria-hidden="true" />
              </button>
            </div>
          )}

          {offer && view === 'form' && (
            <div className="pub-note info pub-draft-offer" role="status">
              <Info aria-hidden="true" />
              <div>
                <strong>Continue your draft?</strong> {offer.draft.title.trim() ? `“${offer.draft.title.trim()}”` : 'Your details'} from {timeAgo(offer.savedAt)}.{' '}
                {hasFiles(draft) ? 'The files you picked stay.' : 'Add the files again to publish it.'}
                <span className="pub-draft-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setDraft((d) => withStoredDraft(d, offer));
                      stored.answer(true);
                    }}
                  >
                    Continue
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => stored.answer(false)}
                  >
                    {dirty ? 'Discard that draft' : 'Start over'}
                  </button>
                </span>
              </div>
            </div>
          )}

          {view === 'form' && (
            <>
              {account}
              {titleKind === 'trailer' ? (
                <TrailerForm
                  title={forTitle}
                  loading={trailerTitle.isFetching && !forTitle}
                  onRetry={() => void trailerTitle.refetch()}
                  file={draft.trailer ?? null}
                  publicNode={publicNode}
                  onFile={(f) => setDraft((d) => ({ ...d, trailer: f ?? undefined }))}
                  onReview={() => void review()}
                />
              ) : name ? (
                <Suspense
                  fallback={
                    <div className="pub-loading" role="status">
                      <span className="spinner" aria-hidden="true" /> Opening the form…
                    </div>
                  }
                >
                  <Form
                    kind={formKind}
                    name={name}
                    onNameChange={pickName}
                    draft={draft}
                    onDraft={setDraft}
                    onReview={() => void review()}
                    busy={busy}
                    publicNode={publicNode}
                    newVideoKeys={newKeys}
                    onKind={(k) => k !== titleKind && void switchType(k, true)}
                    openGenres={openGenres}
                  />
                </Suspense>
              ) : null}
            </>
          )}

          {view === 'review' && name && (
            <TitleReview kind={titleKind} draft={titleKind === 'trailer' ? { ...draft, title: forTitle || draft.title } : draft} plan={plan} name={name} balance={balance.data} planning={planning} />
          )}

          {(view === 'publishing' || view === 'done') && plan && <TitleProgress plan={plan} step={step} statuses={statuses} result={result} landed={landed} checking={checking} />}
        </div>

        {view === 'review' && (
          <footer className="pub-foot">
            <div className="pub-foot-info">
              {blockers.length ? (
                <span className="pub-low">
                  <AlertTriangle aria-hidden="true" /> {blockers[0]}
                </span>
              ) : plan ? (
                <span>
                  {plan.resourceCount} {plan.resourceCount === 1 ? 'resource' : 'resources'} · {HOST} asks {plan.confirmations === 1 ? 'once' : `${plan.confirmations} times`}
                </span>
              ) : null}
            </div>
            <div className="pub-foot-actions">
              <button type="button" className="btn" onClick={backToForm}>
                Back
              </button>
              <button type="button" className="btn btn-primary pub-go" disabled={!plan || blockers.length > 0} onClick={() => void publish()}>
                {planning ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Preparing…
                  </>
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
              {result && !result.ok && (
                <button type="button" className="btn" onClick={() => void publish()}>
                  {result.unsure.length ? 'Check again' : 'Try again'}
                </button>
              )}
              {result?.ok && titleKind !== 'trailer' && plan && (
                <button type="button" className="btn" onClick={open}>
                  Open it
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={() => void requestClose()}>
                Done
              </button>
            </div>
          </footer>
        )}

        <div className="sr-only" role="status" aria-live="polite">
          {announce}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** A trailer for a title already on QDN: one video file. */
function TrailerForm({
  title,
  loading,
  onRetry,
  file,
  publicNode,
  onFile,
  onReview,
}: {
  /** Empty while it is read, or when it cannot be: the trailer cannot be published then. */
  title: string;
  loading: boolean;
  onRetry(): void;
  file: File | null;
  publicNode: boolean;
  onFile(f: File | null): void;
  onReview(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="pub-trailer">
      {title || loading ? (
        <p className="pub-hint">{title ? `A trailer for “${title}”.` : 'Looking up the title…'}</p>
      ) : (
        <div className="pub-note danger" role="alert">
          <AlertTriangle aria-hidden="true" />
          <div>
            Couldn’t read the title this trailer belongs to.{' '}
            <button type="button" className="pub-link" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
      )}
      <div className="pub-drop">
        <span className="pub-drop-icon" aria-hidden="true">
          <Film />
        </span>
        {file ? (
          <p className="pub-drop-title">
            {file.name} · {bytes(file.size)}
          </p>
        ) : (
          <p className="pub-drop-title">Choose the trailer’s video file</p>
        )}
        <button type="button" className="btn pub-choose" onClick={() => input.current?.click()}>
          {file ? 'Choose another file' : 'Choose file'}
        </button>
        <input
          ref={input}
          type="file"
          accept="video/*"
          hidden
          onChange={(e) => {
            onFile(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
        />
      </div>
      {publicNode && file && file.size > 1_000_000 && (
        <div className="pub-note warning">
          <AlertTriangle aria-hidden="true" />
          <div>You are connected through a public node. Public nodes may refuse files over 1 MB, so this trailer may not publish. A Qortal node of your own takes large videos.</div>
        </div>
      )}
      <div className="pub-foot-actions">
        <button type="button" className="btn btn-primary" disabled={!file || !title} onClick={onReview}>
          Review
        </button>
      </div>
    </div>
  );
}
