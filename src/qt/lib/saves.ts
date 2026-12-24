// Saving a video or its sound on this device, from the Watch page, a title page or a video's
// actions: the node gets the file first (as for playing), then the host saves it (service.ts).
// The progress and the end go to Notifications (lib/saveNotes.ts), so the only message at the
// bottom is a short one at the start and, when it fails, why. A save goes on by itself when the
// connection breaks (saveWait.ts, steadyRead.ts) and when Q-Tube is opened again (saveRunning.ts).
import { addSave, finishSave, patchSave, type SaveStage, type SaveTarget } from './saveNotes';
import { dropRunning, forgetLeft, heldSaves, takeLeft, type RunningSave } from './saveRunning.ts';
import { waitForFile, type WaitState } from './saveWait.ts';
import * as svc from './service';
import { FileChanged, pauseUntilBack } from './steadyRead.ts';
import { errorText, isHubDecline, toast } from './store';

/** "MP4", "WebM", "MOV", … from a video's MIME type (MP4 when it is not known). */
export function containerOf(mimeType?: string | null): string {
  const t = (mimeType || '').toLowerCase();
  if (!t || t.includes('mp4') || t.includes('m4v')) return 'MP4';
  if (t.includes('webm')) return 'WebM';
  if (t.includes('quicktime')) return 'MOV';
  if (t.includes('matroska')) return 'MKV';
  if (t.includes('ogg')) return 'Ogg';
  if (t.includes('msvideo') || t.includes('avi')) return 'AVI';
  if (t.includes('3gpp')) return '3GP';
  const sub = t.split('/')[1]?.replace(/^x-/, '');
  return sub ? sub.toUpperCase() : 'MP4';
}

/** Null when the sound can be saved as .m4a (MP4 files, as on the Watch page); else why not. */
export function soundUnavailable(mimeType?: string | null): string | null {
  if (!mimeType || /mp4|m4v|quicktime/i.test(mimeType)) return null;
  return `Only MP4 videos have sound that can be saved as .m4a. This one is ${containerOf(mimeType)}.`;
}

// ---------------------------------------------------------------- the node gets the file

/** Resolves once the node has the whole file (it is asked to fetch it), as the Watch page waits before playing. */
function whenReady(ref: { service: string; name: string; identifier: string }, report: (s: WaitState) => void, signal: AbortSignal): Promise<void> {
  let built = false;
  return waitForFile({
    ask: () => svc.status(ref.service, ref.name, ref.identifier, false),
    fetchIt: () => {
      svc.startDownload(ref.service, ref.name, ref.identifier);
      void svc
        .buildStatus(ref.service, ref.name, ref.identifier)
        .then((b) => void (b.status === 'READY' && (built = true)))
        .catch(() => undefined);
    },
    isBuilt: () => built,
    report: (s) => !signal.aborted && report(s),
    wait: (ms) => pauseUntilBack(ms, signal),
    offline: () => navigator.onLine === false,
  });
}

// ---------------------------------------------------------------- one save

export interface SaveHooks {
  /** 0-1 while it is known, null when not (the node gathering pieces, the host saving). */
  onProgress?: (frac: number | null) => void;
  onStage?: (stage: SaveStage) => void;
}

type Ended = 'saved' | 'cancelled' | 'failed';

interface SaveOptions {
  quiet?: boolean;
  left?: RunningSave;
  first?: Promise<void>;
}

/** Ends (by a rejection) when `signal` does. */
const cancelled = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const stop = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });

/** The saves this page runs, by what they save: a second press joins the first. */
const running = new Map<string, { end: Promise<Ended>; hooks: Set<SaveHooks>; stage: SaveStage; progress: number | null }>();
const keyOf = (t: SaveTarget) => `${t.what}/${t.service}/${t.name}/${t.identifier}`;

/** The host lost its connection to the node while it fetched the file itself (GO's and Java's words). */
const BROKE = /connect|network|time[d-]?\s?out|reset|unexpected end|abort|unable to resolve|EOF|HTTP 5\d\d|HTTP 408/i;
const HOST_TRIES = 3;

/**
 * Saves `t` (video file, or its sound as .m4a) with an item in Notifications that follows it and
 * a short message at the start. Saved: the host took it. Cancelled: the person said no (in the
 * host's window, or Cancel in Notifications), quietly. Failed: a message says why. The one already
 * under way is joined, not started twice. `left`: one cut short when Q-Tube closed. `first`: its
 * subtitles being saved, which the host is asked about before the video.
 */
export function startSave(t: SaveTarget, hooks: SaveHooks = {}, opts: SaveOptions = {}): Promise<Ended> {
  const key = keyOf(t);
  const same = running.get(key);
  // The one cut short is this one: it is under way already.
  if (same && opts.left) dropRunning(opts.left.id);
  if (same) {
    if (!opts.quiet) toast.brief(`Already downloading · see Notifications`, t.title);
    same.hooks.add(hooks);
    hooks.onStage?.(same.stage);
    hooks.onProgress?.(same.progress);
    return same.end;
  }
  if (!opts.left) forgetLeft((x) => keyOf(x) === key);
  const job = { end: Promise.resolve<Ended>('failed'), hooks: new Set([hooks]), stage: 'wait' as SaveStage, progress: null as number | null };
  running.set(key, job);
  job.end = run(t, job, opts).finally(() => running.delete(key));
  return job.end;
}

async function run(t: SaveTarget, job: { hooks: Set<SaveHooks>; stage: SaveStage; progress: number | null }, opts: SaveOptions): Promise<Ended> {
  const ctl = new AbortController();
  const id = addSave(t, () => ctl.abort(), opts.left);
  const sound = t.what === 'audio';
  if (!opts.quiet) toast.brief(`Downloading the ${sound ? 'sound' : 'video'} · see Notifications`, t.title);
  // Hundredths are enough: a big file reports thousands of steps.
  let last = -2;
  const progress = (frac: number | null) => {
    const p = frac == null ? -1 : Math.floor(Math.min(1, Math.max(0, frac)) * 100);
    if (p === last) return;
    last = p;
    job.progress = p < 0 ? null : p / 100;
    patchSave(id, { progress: job.progress });
    for (const h of job.hooks) h.onProgress?.(job.progress);
  };
  const stage = (s: SaveStage) => {
    last = -2;
    job.stage = s;
    job.progress = null;
    // Once the host has the file, nothing here can stop it.
    patchSave(id, { stage: s, progress: null, note: undefined, detail: undefined, held: undefined, cancellable: s !== 'save' });
    for (const h of job.hooks) {
      h.onStage?.(s);
      h.onProgress?.(null);
    }
  };
  /** The node has the file: how far it is with it. While the file is read, the part read stays on the bar. */
  const ready = (reading: boolean) =>
    whenReady(
      t,
      ({ note, detail, frac, held }) => {
        patchSave(id, { note, detail, held });
        if (!reading) progress(frac);
      },
      ctl.signal,
    );
  try {
    if (sound) {
      const why = soundUnavailable(t.mimeType);
      if (why) throw new Error(why);
    }
    for (const h of job.hooks) h.onStage?.('wait');
    await ready(false);
    if (opts.first) {
      patchSave(id, { note: 'Saving its subtitles first', detail: undefined });
      await Promise.race([opts.first, cancelled(ctl.signal)]);
    }
    const req: svc.SaveRequest = {
      service: t.service,
      name: t.name,
      identifier: t.identifier,
      title: t.title,
      stem: t.stem,
      size: t.size,
      mimeType: t.mimeType,
      signal: ctl.signal,
      onProgress: progress,
      onSize: (size) => patchSave(id, { size }),
      onStage: stage,
      ready: () => ready(true),
      onHold: (held) => patchSave(id, held ? { held, note: 'The connection broke · goes on by itself' } : { held: undefined, note: undefined, detail: undefined }),
    };
    for (let tries = 1; ; tries++) {
      try {
        const r = sound ? await svc.saveAudioFile(req) : await svc.saveVideoFile(req);
        finishSave(id, { stage: 'saved', filename: r.filename, where: r.where, hostNotes: r.hostNotes, written: r.written });
        return 'saved';
      } catch (e) {
        if (ctl.signal.aborted || isHubDecline(e) || tries >= HOST_TRIES) throw e;
        // Published again while it was read: from its start. The host's own fetch broke off (a big
        // file it gets itself): the host is asked again once the node answers.
        const again = e instanceof FileChanged || (job.stage === 'save' && (navigator.onLine === false || BROKE.test(errorText(e))));
        if (!again) throw e;
        stage('wait');
        await pauseUntilBack(1000, ctl.signal);
        await ready(false);
      }
    }
  } catch (e) {
    if (ctl.signal.aborted || isHubDecline(e)) {
      finishSave(id, { stage: 'cancelled' });
      return 'cancelled';
    }
    const why = errorText(e);
    finishSave(id, { stage: 'failed', error: why });
    toast.error(sound ? 'Could not download the sound' : 'Could not download the video', why);
    return 'failed';
  }
}

/** The same save again, from Notifications (Try again, Download again): no message to look there. */
export const saveAgain = (t: SaveTarget) => void startSave(t, {}, { quiet: true });

/**
 * Goes on with the saves that were running when Q-Tube closed. One the host had already been asked
 * to save is the host's: it is shown as handed over, with a way to download it again, not asked for
 * twice.
 */
export async function resumeSaves(): Promise<void> {
  const { left, again } = takeLeft(await heldSaves());
  for (const x of left) {
    if (x.stage === 'save') {
      addSave(x.target, () => undefined, x);
      finishSave(x.id, { stage: 'saved', written: false, cut: true });
    } else void startSave(x.target, {}, { quiet: true, left: x });
  }
  if (again != null) window.setTimeout(() => void resumeSaves(), again + 500);
}
