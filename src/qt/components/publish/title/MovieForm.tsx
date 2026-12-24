// The Movie publish form (Subscreen PublishPage, movie fields): the file, title and year (from the
// file name, the year to be confirmed), genre, quality, poster, trailer, cast & crew, watch next
// and a collection. It edits the draft only; TitlePublish reviews and publishes it. The publish
// window may hold the form in its own scrolling body or beside its header (publish-title.css).
import { Film, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bytes, duration as clock } from '../../../lib/format';
import type { TitleFormProps } from '../../../lib/publishTitle';
import { useRecentNames, useSession } from '../../../lib/queries';
import { draftsNeed, useMatchedDrafts } from '../../../lib/subtitles/drafts';
import { NameSwitch } from '../../NameSwitch';
import { SubsRow } from '../../subtitles/SubsEdit';
import { WatchNextPicker, type WatchNextLocal } from '../../WatchNextPicker';
import { CollectionPicker } from './CollectionPicker';
import { CreditsFields } from './CreditsFields';
import { DuplicateCheck } from './DuplicateCheck';
import { FormFoot, FormLoading } from './FormFoot';
import { FrameStrip } from './FrameStrip';
import { PlaybackWarning } from './PlaybackWarning';
import { useTitlePort, type TitlePort } from './port';
import { PosterPicker } from './PosterPicker';
import { QualitySelect } from './QualitySelect';
import { TitleFields } from './TitleFields';
import { TrailerPanel } from './TrailerPanel';
import { useKeepFocus } from './useKeepFocus';
import { useDraftUpdate, useFrameQueue, usePlaybackProblems, useYear } from './useTitleForm';
import { firstSnapshot, plural, suggestFromFile, titledByFile, yearWithoutFile } from './util';
import { PublicNodeNote, VideoDrop } from './VideoDrop';
import '../../../styles/publish-title.css';

export default function MovieForm(props: TitleFormProps) {
  const { port, failed, retry } = useTitlePort();
  if (!port) return <FormLoading failed={failed} retry={retry} />;
  return <MovieFormBody {...props} port={port} />;
}

function MovieFormBody({ port, name, onNameChange, draft, onDraft, onReview, busy, publicNode, newVideoKeys, onKind, openGenres }: TitleFormProps & { port: TitlePort }) {
  const update = useDraftUpdate(draft, onDraft);
  const [year, setYear] = useYear(port, draft, update);
  const [posterBusy, setPosterBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useKeepFocus(body);
  useFrameQueue(port, draft, update);
  const session = useSession();
  const recent = useRecentNames();
  const file = draft.file;
  const frames = draft.movieFrames;
  const watched = useMemo(() => [file, draft.trailer], [file, draft.trailer]);
  const subVideos = useMemo(() => (file ? [{ target: file, name: file.name }] : []), [file]);
  const subs = useMatchedDrafts(subVideos).filter((d) => d.target === file);
  const problemsFor = usePlaybackProblems(port, watched);
  const fileProblems = problemsFor(file) || [];

  // A collection belongs to one name: switching names (here or in the window around the form) drops the choice.
  const collectionOwner = draft.collection?.ref.name;
  useEffect(() => {
    if (collectionOwner && name && collectionOwner.toLowerCase() !== name.toLowerCase()) update((d) => ({ ...d, collection: undefined }));
  }, [collectionOwner, name, update]);

  const pickFile = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const guess = suggestFromFile(port, draft, year, f.name);
    update((d) => ({ ...d, file: f, movieFrames: undefined, title: guess.title ?? d.title }));
    if (guess.year) setYear(guess.year);
  };

  // The title and year it gave go with it: the right file brings its own.
  const removeFile = (f: File) => {
    const named = titledByFile(port, draft, f.name);
    update((d) => ({ ...d, file: undefined, movieFrames: undefined, title: named ? '' : d.title }));
    setYear(yearWithoutFile(year));
  };

  const yearInvalid = Boolean(year.text) && !port.years.validYear(year.text);
  const missing = [!draft.title.trim() && 'a title', year.unconfirmed && 'confirmation of the release year', yearInvalid && 'a valid release year', !file && 'a video file'].filter(
    (x): x is string => Boolean(x),
  );
  const credits = draft.credits ?? [];
  const summary = [
    file && [frames?.status === 'done' && frames.readable ? clock(frames.duration) : '', port.media.formatQuality(frames?.quality), bytes(file.size)].filter(Boolean).join(' · '),
    subs.length > 0 && plural(subs.length, 'subtitle file'),
    draft.trailer && 'trailer',
    credits.length > 0 && `${plural(credits.length, 'person', 'people')} in cast & crew`,
    draft.collection && `in “${draft.collection.title}”`,
  ]
    .filter(Boolean)
    .join(' · ');

  // newVideoKeys[0] is this movie's own listing key: never its own pick. Any others are offered first.
  const self = newVideoKeys[0];
  const local: WatchNextLocal[] = newVideoKeys.slice(1).map((ref, i) => ({ ref, title: `Video ${i + 2} of this publish` }));
  const snapshots = frames?.status === 'done' && frames.readable ? frames.extracts : undefined;

  return (
    <>
      <div ref={body} className="pub-body pt-body" tabIndex={-1}>
        <fieldset className="pt-lock" disabled={busy}>
          <div className="pt-as">
            {session && <NameSwitch value={name} names={session.names} primary={session.primaryName} recent={recent} onChange={onNameChange} disabled={busy} />}
          </div>

          {!file ? (
            <VideoDrop label="Choose movie file" hint="Drop your movie file here, with its subtitle files if you have them: the title and year fill in from its name." subtitles disabled={busy} onFiles={pickFile} />
          ) : (
            <div className="pt-file">
              <div className="pt-file-head">
                <Film aria-hidden="true" />
                <div className="pt-file-name">
                  <span className="truncate" title={file.name}>
                    {file.name}
                  </span>
                  <span className="pt-muted">
                    {[bytes(file.size), frames?.status === 'done' && frames.readable ? clock(frames.duration) : ''].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <QualitySelect port={port} frames={frames} disabled={busy} label="Quality" onChange={(quality) => update((d) => (d.movieFrames ? { ...d, movieFrames: { ...d.movieFrames, quality } } : d))} />
                <button type="button" className="icon-btn sm" aria-label={`Remove ${file.name}`} onClick={() => removeFile(file)}>
                  <Trash2 aria-hidden="true" />
                </button>
              </div>
              <FrameStrip port={port} frames={frames} />
              <PlaybackWarning port={port} files={fileProblems.length ? [{ name: file.name, problems: fileProblems }] : []} />
            </div>
          )}
          {file && <SubsRow target={file} duration={frames?.status === 'done' && frames.readable ? frames.duration : null} disabled={busy} showErrors />}
          {publicNode && <PublicNodeNote files={[file, draft.trailer].filter((f): f is File => Boolean(f))} noun="file" />}

          <div className="pt-grid">
            <aside className="pt-side">
              <PosterPicker port={port} value={draft.coverImage} fallback={firstSnapshot(frames)} frames={snapshots} disabled={busy} onChange={(coverImage) => update((d) => ({ ...d, coverImage }))} onBusy={setPosterBusy} />
              <TrailerPanel port={port} file={draft.trailer} poster={draft.coverImage || firstSnapshot(frames)} publicNode={publicNode} disabled={busy} onChange={(trailer) => update((d) => ({ ...d, trailer }))} />
            </aside>
            <div className="pt-main">
              <TitleFields port={port} draft={draft} update={update} year={year} setYear={setYear} disabled={busy} onKind={onKind} openGenres={openGenres} />
              <DuplicateCheck port={port} kind="movie" title={draft.title} year={port.years.validYear(year.text)} duration={frames?.status === 'done' ? frames.duration : undefined} name={name} />
              <CollectionPicker port={port} kind="collection" owner={name} title={draft.title} value={draft.collection} disabled={busy} onChange={(row) => update((d) => ({ ...d, collection: row ?? undefined }))} />
            </div>
          </div>

          <section className="pt-section" aria-labelledby="pt-movie-credits">
            <h3 id="pt-movie-credits">Cast & crew</h3>
            <CreditsFields port={port} credits={credits} disabled={busy} onChange={(next) => update((d) => ({ ...d, credits: next }))} />
          </section>

          <section className="pt-section">
            <WatchNextPicker
              value={draft.watchNext ?? []}
              onChange={(v) => update((d) => ({ ...d, watchNext: v.length ? v : undefined }))}
              owner={name || null}
              exclude={self ? { name: self.name, metadataId: self.identifier } : undefined}
              local={local}
            />
          </section>
        </fieldset>
      </div>
      <FormFoot missing={missing} blocked={posterBusy ? 'Preparing the poster…' : file ? (draftsNeed(subs) ?? undefined) : undefined} summary={summary || 'Ready'} busy={busy} onReview={onReview} />
    </>
  );
}
