// State helpers shared by the Movie and TV Series forms: edits of the draft that may come in
// quick succession or after a wait (snapshots), the background snapshot reader, and the
// "won't play in Hub" checks.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type DragEvent } from 'react';
import type { PublishDraft } from '../../../lib/subscreen/types/publish';
import type { VideoFrames } from '../../../lib/subscreen/utils/videoExtracts';
import type { PlaybackProblem } from '../../../lib/subscreen/utils/videoFormat';
import type { TitlePort } from './port';
import { currentYear, nextToExtract, settleYear, titleKey, withFrames, yearUiFor, type YearUi } from './util';

export type DraftUpdate = (change: (d: PublishDraft) => PublishDraft) => void;

/**
 * Edits the newest draft, not the one this render saw: two edits before the parent re-renders,
 * or one that lands after a snapshot read, both apply.
 */
export function useDraftUpdate(draft: PublishDraft, onDraft: (d: PublishDraft) => void): DraftUpdate {
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);
  return useCallback(
    (change) => {
      const next = change(latest.current);
      if (next === latest.current) return;
      latest.current = next;
      onDraft(next);
    },
    [onDraft],
  );
}

/** Years the publisher said are not a title's release year, by title: not suggested again when the form is back from the Review. */
const rejectedYears = new Map<string, number>();

/**
 * The release year as typed (with its confirmation state) and a setter that also sets the draft's
 * year; a guess stays out of the draft until it is confirmed.
 */
export function useYear(port: TitlePort, draft: PublishDraft, update: DraftUpdate): [YearUi, (ui: YearUi) => void] {
  const [state, setState] = useState<YearUi>(() => yearUiFor(draft.year));
  const title = titleKey(draft.title);
  const apply = useCallback(
    (ui: YearUi) => {
      const { ui: next, year } = settleYear(port, ui);
      if (next.rejected && title) rejectedYears.set(title, next.rejected);
      setState(next);
      update((d) => (d.year === year ? d : { ...d, year }));
    },
    [port, update, title],
  );
  const ui = currentYear(state, draft);
  return [{ ...ui, rejected: ui.rejected ?? rejectedYears.get(title) }, apply];
}

const noFrames = (): VideoFrames => ({ status: 'running', progress: 0, duration: 0, extracts: [], readable: true });

/**
 * Reads the hover snapshots (and with them runtime and quality) of each picked file, one file at a
 * time, while the form is filled in, as Subscreen does. Stops when the form closes.
 */
export function useFrameQueue(port: TitlePort, draft: PublishDraft, update: DraftUpdate) {
  const running = useRef<{ key: string; ctrl: AbortController } | null>(null);
  const [tick, setTick] = useState(0);
  const fileKey = port.episodes.fileKey;
  const next = nextToExtract(draft, fileKey);
  const nextKey = next?.key ?? null;
  const nextFile = next?.file ?? null;

  useEffect(() => {
    if (!nextFile || !nextKey || running.current) return;
    const ctrl = new AbortController();
    running.current = { key: nextKey, ctrl };
    const start = noFrames();
    update((d) => withFrames(d, nextKey, start, fileKey));
    void port.frames
      .extractVideoHoverFrames(nextFile, undefined, (done) => {
        if (!ctrl.signal.aborted) update((d) => withFrames(d, nextKey, { ...start, progress: done }, fileKey));
      }, ctrl.signal)
      .then(
        (result): VideoFrames => ({ ...result, status: 'done', progress: result.extracts.length }),
        (): VideoFrames => ({ ...start, status: 'done', readable: false }),
      )
      .then((frames) => {
        if (running.current?.ctrl === ctrl) running.current = null;
        if (ctrl.signal.aborted) return;
        update((d) => withFrames(d, nextKey, frames, fileKey));
        setTick((t) => t + 1);
      });
  }, [nextFile, nextKey, tick, port, update, fileKey]);

  // A file removed while it is read: stop reading it.
  const present = draft.kind === 'movie' ? (draft.file ? [fileKey(draft.file)] : []) : draft.episodes.map((e) => fileKey(e.file));
  const presentKey = present.join('\n');
  useEffect(() => {
    const r = running.current;
    if (r && !presentKey.split('\n').includes(r.key)) {
      r.ctrl.abort();
      running.current = null;
      setTick((t) => t + 1);
    }
  }, [presentKey]);

  useEffect(
    () => () => {
      running.current?.ctrl.abort();
      running.current = null;
    },
    [],
  );
}

/** Files read at a time for the check below, and how long its results are collected before one redraw. */
const CHECKS_AT_ONCE = 3;
const REDRAW_MS = 150;

/**
 * What won't play in Hub, per file: undefined while the file is checked, then the problems (often
 * none). A few files are read at a time and the results of many come in together, so adding
 * hundreds of episodes does not redraw the form for each one; removed files are not read.
 */
export function usePlaybackProblems(port: TitlePort, files: Array<File | undefined>) {
  const f = port.format;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const checks = useRef({ waiting: [] as File[], running: 0, timer: 0 });
  const list = useMemo(() => files.filter((x): x is File => Boolean(x)), [files]);
  useEffect(() => {
    const c = checks.current;
    c.waiting = list.filter((file) => !f.settledPlaybackProblems(file));
    const next = () => {
      while (c.running < CHECKS_AT_ONCE && c.waiting.length) {
        c.running += 1;
        void f.playbackProblems(c.waiting.shift()!).then(() => {
          c.running -= 1;
          c.timer ||= window.setTimeout(() => {
            c.timer = 0;
            redraw();
          }, REDRAW_MS);
          next();
        });
      }
    };
    next();
  }, [f, list]);
  useEffect(() => {
    const c = checks.current;
    return () => {
      c.waiting = [];
      window.clearTimeout(c.timer);
      c.timer = 0;
    };
  }, []);
  return (file?: File): PlaybackProblem[] | undefined => (file ? f.settledPlaybackProblems(file) : undefined);
}

/** Drag and drop of files onto an element (with a highlight while files are over it). */
export function useFileDrop(onFiles: (files: File[]) => void, disabled?: boolean) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const props = {
    onDragEnter: (e: DragEvent) => {
      if (disabled || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver: (e: DragEvent) => {
      if (disabled || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: () => {
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      depth.current = 0;
      setOver(false);
      const files = [...e.dataTransfer.files];
      if (files.length) onFiles(files);
    },
  };
  return { over, props };
}
