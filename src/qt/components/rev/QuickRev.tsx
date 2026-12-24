import clsx from 'clsx';
import {
  Circle,
  Clapperboard,
  FileVideo,
  LogIn,
  RefreshCw,
  Square,
  SwitchCamera,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { HOST } from '../../lib/core';
import { bytes } from '../../lib/format';
import { useActiveName, useRecentNames, useSession, useSetActiveName } from '../../lib/queries';
import {
  captionLayer,
  clock,
  closeQuickRev,
  prepareRevVideo,
  publishRev,
  releasePrepared,
  REV_ACCEPT,
  revLink,
  useQuickRev,
  type PreparedRev,
} from '../../lib/rev';
import {
  REC_AUDIO_BPS,
  REC_SLICE_MS,
  REC_VIDEO_BPS,
  recordingFull,
  recordingStop,
  REV_MAX_BYTES,
  REV_MAX_MS,
} from '../../lib/revLimits.ts';
import { noNameText, signIn } from '../../lib/service';
import { confirmDialog, errorText, isHubDecline, toast } from '../../lib/store';
import { NameSwitch } from '../NameSwitch';
import { MentionBox } from '../MentionBox';
import { Banner, Button, Modal, Spinner } from '../ui';
import { openWebLink } from '../WebLink';
import { RevStage } from './RevStage';

/** A recording format Torq accepts: MP4 (H.264 + AAC) first, else WebM (VP9 or VP8 + Opus). */
function recorderType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ].find((t) => MediaRecorder.isTypeSupported(t));
}

const canRecordHere = () =>
  typeof MediaRecorder !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia);

/** Phones and tablets record with their own camera app (better quality, no permission prompt here). */
const touchFirst = () =>
  window.matchMedia?.('(pointer: coarse)').matches ?? false;

/**
 * Record opens the device's camera app (a phone, or where this page cannot record): the app does
 * not stop at a Rev's limits by itself, so Quick Rev checks the clip when it comes back.
 */
const recordsWithCameraApp = () => touchFirst() || !canRecordHere();

/** The recording stopped by itself at a Rev's limit: at 3:00, or before the file passed 100 MB. */
interface AutoStop {
  why: 'time' | 'size';
  /** How long it had recorded. */
  ms: number;
}

const autoStopNote = (s: AutoStop) =>
  s.why === 'size'
    ? `The recording stopped at ${clock(s.ms)}: a Rev can be at most ${bytes(REV_MAX_BYTES)}.`
    : `The recording stopped at ${clock(REV_MAX_MS)}, the longest a Rev can be.`;

/**
 * Records up to 3 minutes from the camera, in a 9:16 frame. It stops by itself at 3:00, or
 * sooner when the file would pass 100 MB (it watches what the recorder hands over).
 */
function Recorder({
  busy,
  onDone,
  onFail,
}: {
  /** The clip it made is being checked. */
  busy: boolean;
  onDone: (f: File, stopped: AutoStop | null) => void;
  onFail: (e: unknown) => void;
}) {
  const live = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  // What the recorder has handed over so far, and its biggest piece.
  const size = useRef({ bytes: 0, biggest: 0 });
  // Why it stopped, when it stopped by itself.
  const auto = useRef<AutoStop | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [recorded, setRecorded] = useState(0);

  useEffect(() => {
    let dead = false;
    let got: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: facing,
          width: { ideal: 1080 },
          height: { ideal: 1920 },
        },
        audio: true,
      })
      .then((s) => {
        if (dead) return s.getTracks().forEach((t) => t.stop());
        got = s;
        setStream(s);
      })
      .catch((e) => {
        if (!dead) onFail(e);
      });
    return () => {
      dead = true;
      got?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, onFail]);

  useEffect(() => {
    if (live.current) live.current.srcObject = stream;
  }, [stream]);

  // Leaving while recording (Back, close, Escape) throws the clip away: the recorder is cut off
  // before stopping, so no file comes out of it. The camera stops with the stream's effect.
  useEffect(
    () => () => {
      const r = recorder.current;
      recorder.current = null;
      if (r) {
        r.ondataavailable = null;
        r.onstop = null;
        if (r.state !== 'inactive') {
          try {
            r.stop();
          } catch {
            /* already stopped */
          }
        }
      }
      chunks.current = [];
    },
    []
  );

  /** Stops the recording; `why` when it stops by itself at a limit. */
  const stop = (why: AutoStop['why'] | null = null, ms = 0) => {
    if (recorder.current?.state !== 'recording') return;
    auto.current = why ? { why, ms } : null;
    recorder.current.stop();
  };

  /** At a limit (3:00, or the file nearly 100 MB) it stops by itself. */
  const check = (from: number) => {
    const ms = Date.now() - from;
    const why = recordingStop({
      elapsedMs: ms,
      bytes: size.current.bytes,
      biggestPiece: size.current.biggest,
    });
    if (why) stop(why, ms);
  };
  const checkRef = useRef(check);
  useEffect(() => {
    checkRef.current = check;
  });

  useEffect(() => {
    if (!startedAt) return;
    const t = window.setInterval(() => {
      setElapsed(Date.now() - startedAt);
      setRecorded(size.current.bytes);
      checkRef.current(startedAt);
    }, 200);
    return () => window.clearInterval(t);
  }, [startedAt]);

  const start = () => {
    if (!stream) return;
    const type = recorderType();
    let r: MediaRecorder;
    try {
      r = new MediaRecorder(stream, {
        ...(type ? { mimeType: type } : {}),
        videoBitsPerSecond: REC_VIDEO_BPS,
        audioBitsPerSecond: REC_AUDIO_BPS,
      });
    } catch (e) {
      return onFail(e);
    }
    const from = Date.now();
    chunks.current = [];
    size.current = { bytes: 0, biggest: 0 };
    auto.current = null;
    r.ondataavailable = (e) => {
      if (!e.data.size) return;
      chunks.current.push(e.data);
      size.current = {
        bytes: size.current.bytes + e.data.size,
        biggest: Math.max(size.current.biggest, e.data.size),
      };
      // Each piece is checked as it comes: a fast-growing file stops before it is too big.
      checkRef.current(from);
    };
    r.onstop = () => {
      setStartedAt(0);
      const mime = (r.mimeType || type || 'video/webm').split(';')[0];
      const blob = new Blob(chunks.current, { type: mime });
      onDone(
        new File([blob], `rev.${mime.includes('mp4') ? 'mp4' : 'webm'}`, {
          type: mime,
        }),
        auto.current
      );
    };
    r.start(REC_SLICE_MS);
    recorder.current = r;
    setElapsed(0);
    setRecorded(0);
    setStartedAt(from);
  };

  const recording = startedAt > 0;
  const full = recordingFull({ elapsedMs: elapsed, bytes: recorded });
  return (
    <div className="qrev-recorder">
      <div className="qrev-camera">
        <video
          ref={live}
          className={clsx(facing === 'user' && 'mirror')}
          autoPlay
          muted
          playsInline
        />
        {!stream && (
          <div className="qrev-camera-wait">
            <Spinner /> Starting the camera…
          </div>
        )}
        {recording && (
          <span className="qrev-rec-time">
            <i /> {clock(elapsed)} / {clock(REV_MAX_MS)}
            {full.bySize && (
              <>
                {' '}
                · {bytes(recorded)} of {bytes(REV_MAX_BYTES)}
              </>
            )}
          </span>
        )}
        <span
          className="qrev-rec-bar"
          style={{ transform: `scaleX(${full.part})` }}
        />
      </div>
      <div className="qrev-rec-controls">
        <button
          type="button"
          className="rev-round"
          aria-label="Switch camera"
          disabled={recording || busy}
          onClick={() => {
            setStream(null);
            setFacing((f) => (f === 'user' ? 'environment' : 'user'));
          }}
        >
          <SwitchCamera />
        </button>
        <button
          type="button"
          className={clsx('qrev-rec-btn', recording && 'on')}
          aria-label={recording ? 'Stop recording' : 'Start recording'}
          disabled={!stream || busy}
          onClick={recording ? () => stop() : start}
        >
          {recording ? <Square /> : <Circle />}
        </button>
        <span className="qrev-rec-spacer" />
      </div>
      {busy && <Checking />}
    </div>
  );
}

const Checking = () => (
  <div className="qrev-reading" role="status">
    <Spinner /> Checking the video…
  </div>
);

type Step = 'pick' | 'record' | 'edit' | 'posting';

/**
 * Quick Rev: pick or record a short video, add a caption, post it as a Torq Rev. It shows in
 * Torq's Revs and at the top of Q-Tube's home.
 */
export default function QuickRev() {
  const session = useSession();
  // Posted as the app's active name; switching here switches it everywhere.
  const name = useActiveName();
  const recentNames = useRecentNames();
  const setActiveName = useSetActiveName();
  const [step, setStep] = useState<Step>('pick');
  const [prepared, setPrepared] = useState<PreparedRev | null>(null);
  const [start] = useState(() => useQuickRev.getState().start);
  const [reading, setReading] = useState(Boolean(start));
  const [error, setError] = useState<string | null>(null);
  // Why a recording stopped by itself, shown with the clip it made.
  const [note, setNote] = useState<string | null>(null);
  // The clip came from the camera here, not from a file.
  const [recorded, setRecorded] = useState(false);
  const pickName = (n: string) => {
    try {
      setActiveName(n);
      toast.info(`Now posting as ${n}`);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const [caption, setCaption] = useState(start?.caption.slice(0, 500) ?? '');
  // The name part of this Rev already went out under: finishing it goes to the same one.
  const [sentAs, setSentAs] = useState<string | null>(null);
  const [muted, setMuted] = useState(true);
  const [showing, setShowing] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const capture = useRef<HTMLInputElement>(null);
  // The latest video being checked; a closed composer or a newer choice drops an older one.
  const takes = useRef(0);

  useEffect(() => () => releasePrepared(prepared), [prepared]);
  useEffect(
    () => () => {
      takes.current += 1;
    },
    []
  );

  const take = async (
    file: File | undefined | null,
    stopped: AutoStop | null = null,
    filmed = false
  ) => {
    if (!file) return;
    const run = ++takes.current;
    setError(null);
    setNote(null);
    setReading(true);
    try {
      const p = await prepareRevVideo(file);
      if (run !== takes.current) return releasePrepared(p);
      setShowing(false);
      setPrepared(p);
      setSentAs(null);
      setRecorded(filmed);
      setNote(stopped ? autoStopNote(stopped) : null);
      setStep('edit');
    } catch (e) {
      if (run !== takes.current) return;
      setError(errorText(e));
      setStep('pick');
    } finally {
      if (run === takes.current) setReading(false);
    }
  };

  // The video picked in the publish window before Rev was chosen there.
  useEffect(() => {
    if (!start) return;
    const timer = setTimeout(() => void take(start.file));
    return () => clearTimeout(timer);
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const record = () => {
    setError(null);
    if (recordsWithCameraApp()) capture.current?.click();
    else setStep('record');
  };

  const recordFailed = useMemo(
    () => (e: unknown) => {
      setStep('pick');
      const denied = (e as { name?: string })?.name === 'NotAllowedError';
      setError(
        denied
          ? 'The camera is blocked here. Allow it, or record with another app and choose the video.'
          : `The camera could not start (${errorText(e)}). Choose a video instead.`
      );
    },
    []
  );

  const post = async () => {
    if (!prepared) return;
    setError(null);
    setStep('posting');
    useQuickRev.setState({ posting: true });
    try {
      // The same prepared video keeps its identifier: posting again finishes this Rev.
      const r = await publishRev(prepared, caption, sentAs ?? name ?? undefined);
      closeQuickRev();
      toast.success(
        'Your Rev is posted',
        'It shows in Torq and on Q-Tube for a week.',
        {
          label: 'Open in Torq',
          onClick: () => openWebLink(revLink(r.name, r.identifier)),
        }
      );
    } catch (e) {
      useQuickRev.setState({ posting: false });
      setStep('edit');
      const sent = Boolean((e as { revSent?: boolean })?.revSent);
      if (sent) setSentAs(sentAs ?? name);
      if (isHubDecline(e) && !sent) return;
      const why = errorText(e);
      setError(
        sent
          ? `Your Rev wasn't fully posted (${why.replace(/\.$/, '')}). Press Post Rev again to finish it: it goes to the same Rev, so nothing is posted twice.`
          : why
      );
    }
  };

  const previewLayers = useMemo(() => {
    const l = captionLayer(caption, 'caption');
    return l ? [l] : [];
  }, [caption]);

  // A clip or words that are kept nowhere else are not dropped without asking.
  const holding = Boolean(prepared || caption.trim());
  useEffect(() => useQuickRev.setState({ holding }), [holding]);
  const mayDrop = async (title: string, body: string, confirmLabel: string) =>
    (
      await confirmDialog({
        title,
        body,
        confirmLabel,
        tone: 'danger',
      })
    ).ok;
  const unfinished =
    'Part of it is already published. Without posting it again, it stays unfinished.';
  const close = async () => {
    if (step === 'posting') return;
    if (
      holding &&
      !(await mayDrop(
        'Discard this Rev?',
        sentAs ? unfinished : 'The video and its caption are not kept.',
        'Discard'
      ))
    )
      return;
    closeQuickRev();
  };
  const changeVideo = async () => {
    if (
      (sentAs || recorded) &&
      !(await mayDrop(
        'Choose another video?',
        sentAs ? unfinished : 'The clip you recorded is not kept.',
        'Choose another'
      ))
    )
      return;
    setPrepared(null);
    setSentAs(null);
    setNote(null);
    setError(null);
    setStep('pick');
  };

  const inputs = (
    <>
      <input
        ref={pick}
        type="file"
        accept={REV_ACCEPT}
        hidden
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={capture}
        type="file"
        accept="video/*"
        capture="user"
        hidden
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </>
  );

  if (!name) {
    return (
      <Modal
        open
        onClose={() => void close()}
        title="Quick Rev"
        icon={<Clapperboard />}
        footer={
          !session && (
            <Button
              variant="primary"
              icon={<LogIn />}
              onClick={() => void signIn()}
            >
              Sign in
            </Button>
          )
        }
      >
        <p className="muted">
          {session
            ? noNameText(
                `Posting a Rev needs a Qortal name. Register one in ${HOST}, then come back.`
              )
            : 'Sign in to post a Rev.'}
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      wide={step === 'edit' || step === 'posting'}
      onClose={() => void close()}
      closeOnBackdrop={step === 'pick'}
      title="Quick Rev"
      icon={<Clapperboard />}
      footer={
        step === 'pick' || step === 'record' ? (
          <Button
            variant="ghost"
            onClick={() => {
              if (step !== 'record') return void close();
              // Back from the camera drops the clip, even one being checked.
              takes.current += 1;
              setReading(false);
              setStep('pick');
            }}
          >
            {step === 'record' ? 'Back' : 'Cancel'}
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              icon={<RefreshCw />}
              disabled={step === 'posting'}
              onClick={() => void changeVideo()}
            >
              Change video
            </Button>
            <Button
              variant="primary"
              loading={step === 'posting'}
              onClick={() => void post()}
            >
              {step === 'posting' ? 'Posting…' : 'Post Rev'}
            </Button>
          </>
        )
      }
    >
      {inputs}
      {step === 'pick' && (
        <div className="qrev-pick">
          <p className="muted">
            A short vertical video, up to 3 minutes. It shows in Torq&apos;s
            Revs and at the top of Q-Tube&apos;s home for a week.
          </p>
          <div className="qrev-choices">
            <button
              type="button"
              className="qrev-choice"
              disabled={reading}
              onClick={() => pick.current?.click()}
            >
              <FileVideo />
              <b>Choose a video</b>
              <span>MP4 or WebM, up to 3 min and 100 MB</span>
            </button>
            <button
              type="button"
              className="qrev-choice"
              disabled={reading}
              onClick={record}
            >
              <Video />
              <b>Record</b>
              <span>
                {recordsWithCameraApp()
                  ? 'With your camera app, up to 100 MB (about 1 min in Full HD)'
                  : 'With your camera, up to 3 min'}
              </span>
            </button>
          </div>
          {reading && <Checking />}
        </div>
      )}
      {step === 'record' && (
        <Recorder
          busy={reading}
          onDone={(f, stopped) => void take(f, stopped, true)}
          onFail={recordFailed}
        />
      )}
      {(step === 'edit' || step === 'posting') && prepared && (
        <div className="qrev-edit">
          <div className="qrev-preview">
            <RevStage
              media={prepared}
              frame={prepared.frame}
              layers={previewLayers}
              posterSrc={prepared.posterUrl}
              videoSrc={prepared.videoUrl}
              showing={showing}
              videoProps={{
                autoPlay: true,
                loop: true,
                muted,
                onPlaying: () => setShowing(true),
              }}
            >
              <button
                type="button"
                className="rev-round qrev-sound"
                aria-label={muted ? 'Sound on' : 'Sound off'}
                onClick={() => setMuted((m) => !m)}
              >
                {muted ? <VolumeX /> : <Volume2 />}
              </button>
            </RevStage>
          </div>
          <div className="qrev-side">
            <div className="field">
              <label htmlFor="qrev-caption">Caption (optional)</label>
              <MentionBox
                id="qrev-caption"
                className="input"
                peopleOnly
                rows={3}
                maxLength={500}
                value={caption}
                disabled={step === 'posting'}
                placeholder="Say something about it"
                onText={setCaption}
              />
              <div className="hint">
                Shown over the video. @names and #tags work as in Torq.
              </div>
            </div>
            <div className="qrev-facts">
              <span>{clock(prepared.durationMs)}</span>
              <span>{bytes(prepared.file.size)}</span>
              <span>
                {prepared.width}×{prepared.height}
              </span>
            </div>
            {note && <Banner tone="info">{note}</Banner>}
            <div className="qrev-as">
              <span>Post as</span>
              <NameSwitch
                value={sentAs ?? name ?? ''}
                names={session?.names ?? []}
                primary={session?.primaryName ?? null}
                recent={recentNames}
                heading="Post as"
                disabled={step === 'posting' || Boolean(sentAs)}
                onChange={pickName}
              />
            </div>
            <p className="faint qrev-note">
              Revs are public. After a week they leave the Revs rows; Torq keeps
              them on your profile.
            </p>
            {step === 'posting' && (
              <Banner tone="info">
                Approve the Rev in {HOST}. Large videos take a moment to send.
              </Banner>
            )}
          </div>
        </div>
      )}
      {error && <Banner tone="danger">{error}</Banner>}
    </Modal>
  );
}
