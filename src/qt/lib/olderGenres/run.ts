// How far publishing new genres for a channel's older titles is (publish.ts), for the page and the bar
// at its foot.
import { create } from 'zustand';

/** How it ended: everything was sent, or why it stopped. */
export interface End {
  /**
   * `taken`: a Stop in GO after some went out, which do not open until they are sent again. `quiet`:
   * no answer from Hub. `busy`: earlier transactions are still not confirmed. `away`: the node does
   * not answer.
   */
  why:
    | 'all'
    | 'stopped'
    | 'declined'
    | 'taken'
    | 'quiet'
    | 'busy'
    | 'away'
    | 'failed';
  /** Titles that got their genres. */
  published: number;
  /** Titles that had exact ones by now: left as they are. */
  already: number;
  /** Titles that are still as they were. */
  left: number;
  /** The reason, when something could not be read or published. */
  message?: string;
}

export interface Run {
  name: string;
  /** The titles it is about. */
  ids: ReadonlySet<string>;
  /** What it waits for: the node, earlier transactions, or a yes in Hub. Null once it has ended. */
  step: 'read' | 'room' | 'confirm' | null;
  /** Titles in all, how many it is done with, and which the request in Hub has (from 1). */
  of: number;
  done: number;
  from: number;
  to: number;
  /** Resources in that request, and those Hub reported sent. */
  count: number;
  through: number;
  /** Resources in all, and how many it is done with, without that request. */
  parts: number;
  partsDone: number;
  /** Nothing is left to ask about after this request. */
  last: boolean;
  /** It ends after this request all the same. */
  stopping: boolean;
  /** Why a title did not go through, by its id. */
  problems: Readonly<Record<string, string>>;
  end: End | null;
  /** The page need not say any more how it ended. */
  seen?: boolean;
}

export const useGenreRun = create<{ run: Run | null }>(() => ({ run: null }));
export const runNow = () => useGenreRun.getState().run;
export const setRun = (part: Partial<Run>) =>
  useGenreRun.setState(({ run }) => ({ run: run && { ...run, ...part } }));

export const isPublishing = () => Boolean(runNow()?.step);
/** What Hub is asked about now is still answered; nothing is sent after it. */
export function stopAfterThese(): void {
  if (isPublishing()) setRun({ stopping: true });
}

let open: string | null = null;
/**
 * The channel whose page is open, until the function this returns is called: then nothing more is
 * sent, so Hub asks nothing where you do not expect it.
 */
export function pageOpen(name: string): () => void {
  open = name;
  return () => {
    open = null;
    stopAfterThese();
  };
}
export const isPageOpen = (name: string): boolean => open === name;

/** How it ended was read. Why a title did not go through still stands beside it. */
export function endSeen(): void {
  if (runNow()?.end) setRun({ seen: true });
}
