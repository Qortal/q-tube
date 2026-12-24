// Saved videos and sounds in Notifications: one item per save, updated as it goes (getting the
// file ready, reading it, the host saving it), then Downloaded, Could not download or Cancelled.
// Finished ones are kept on this device (the last 20, for a week), and what is still running too
// (lib/saveRunning.ts), so it goes on the next time Q-Tube opens. The saving itself is lib/saves.ts.
import { useMemo } from 'react';
import { create } from 'zustand';
import { dropRunning, keepRunning } from './saveRunning.ts';

export type SaveStage = 'wait' | 'fetch' | 'save' | 'saved' | 'failed' | 'cancelled';

/** What a save is of: enough to show it, open its page and save it again. */
export interface SaveTarget {
  what: 'video' | 'audio';
  service: string;
  name: string;
  identifier: string;
  title: string;
  /** The file's name without its ending, when its subtitles were saved with it (service.ts savedStem). */
  stem?: string;
  size?: number;
  mimeType?: string;
  /** Its listing (a video's `…_metadata`), for the picture. */
  listing?: { name: string; metadataId: string };
  /** The page it was saved from, to open it again. */
  open?: string;
}

export interface SaveNote {
  id: string;
  target: SaveTarget;
  stage: SaveStage;
  /** 0-1, or null when not known. */
  progress: number | null;
  /** What it waits for, in words ("Fetching from the network"). */
  note?: string;
  /** More about that ("479 of 630 pieces"). */
  detail?: string;
  /** The file's size in bytes. */
  size?: number;
  /** No connection: it stands still and goes on by itself once it is back. */
  held?: boolean;
  /** Cancel works now (not once the host has the file). */
  cancellable?: boolean;
  filename?: string;
  where?: string | null;
  /** The host lists it in its own notifications (Qortal GO). */
  hostNotes?: boolean;
  /** The host said it is written (else only that it took it). */
  written?: boolean;
  /** Q-Tube closed while the host was saving it: how that ended is not known. */
  cut?: boolean;
  error?: string;
  at: number;
  end?: number;
  /** Seen in Notifications (or a cancel, which needs no notice). */
  seen: boolean;
}

const KEY = 'qt.saves.v1';
const KEEP = 20;
const KEEP_MS = 7 * 24 * 3600_000;
export const isRunning = (n: SaveNote) => n.stage === 'wait' || n.stage === 'fetch' || n.stage === 'save';

function load(): SaveNote[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    const since = Date.now() - KEEP_MS;
    return Array.isArray(raw) ? raw.filter((n: SaveNote) => n && typeof n.id === 'string' && n.target && !isRunning(n) && (n.end ?? n.at) > since).slice(0, KEEP) : [];
  } catch {
    return [];
  }
}

/** Newest first. */
export const useSaveNotes = create<{ notes: SaveNote[] }>(() => ({ notes: load() }));

function store(notes: SaveNote[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(notes.filter((n) => !isRunning(n)).slice(0, KEEP)));
  } catch {
    // Private mode or full: kept until the page closes.
  }
}

const cancels = new Map<string, () => void>();
let n = 0;

/** A new save, shown at once as getting ready; `left`: one that was cut short when Q-Tube closed, which goes on. */
export function addSave(target: SaveTarget, cancel: () => void, left?: { id: string; at: number }): string {
  const id = left?.id ?? `${Date.now().toString(36)}-${++n}`;
  const at = left?.at ?? Date.now();
  cancels.set(id, cancel);
  keepRunning({ id, target, at, stage: 'wait' });
  useSaveNotes.setState((s) => ({
    notes: [{ id, target, stage: 'wait' as const, progress: null, cancellable: true, at, seen: false }, ...s.notes.filter((x) => x.id !== id)].sort((a, b) => b.at - a.at),
  }));
  return id;
}

export function patchSave(id: string, patch: Partial<SaveNote>): void {
  useSaveNotes.setState((s) => ({ notes: s.notes.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  if (patch.stage) {
    const x = useSaveNotes.getState().notes.find((y) => y.id === id);
    if (x) keepRunning({ id, target: x.target, at: x.at, stage: patch.stage });
  }
}

/** The end of a save: kept on this device. */
export function finishSave(id: string, patch: Partial<SaveNote> & { stage: 'saved' | 'failed' | 'cancelled' }): void {
  cancels.delete(id);
  dropRunning(id);
  const end = Date.now();
  useSaveNotes.setState((s) => {
    const notes = s.notes
      .map((x) => (x.id === id ? { ...x, progress: null, note: undefined, detail: undefined, held: undefined, cancellable: false, ...patch, end, seen: x.seen || patch.stage === 'cancelled' } : x))
      .filter((x, i) => isRunning(x) || i < KEEP);
    store(notes);
    return { notes };
  });
}

export function cancelSave(id: string): void {
  cancels.get(id)?.();
}

export function dismissSave(id: string): void {
  useSaveNotes.setState((s) => {
    const notes = s.notes.filter((x) => x.id !== id || isRunning(x));
    store(notes);
    return { notes };
  });
}

/** Clears the finished ones. */
export function clearSaves(): void {
  useSaveNotes.setState((s) => {
    const notes = s.notes.filter(isRunning);
    store(notes);
    return { notes };
  });
}

/** Seen in Notifications: the bell stops counting them. */
export function markSavesSeen(): void {
  const { notes } = useSaveNotes.getState();
  if (!notes.some((x) => !x.seen && !isRunning(x))) return;
  const next = notes.map((x) => (x.seen || isRunning(x) ? x : { ...x, seen: true }));
  store(next);
  useSaveNotes.setState({ notes: next });
}

/** For the bell: how many run (and how far, when known), how many ended unseen. */
export function useSaveBadge(): { running: number; progress: number | null; unseen: number; any: boolean } {
  const notes = useSaveNotes((s) => s.notes);
  return useMemo(() => {
    const running = notes.filter(isRunning);
    const known = running.filter((x) => x.progress != null);
    return {
      running: running.length,
      progress: running.length && known.length === running.length ? known.reduce((a, x) => a + (x.progress ?? 0), 0) / known.length : null,
      unseen: notes.filter((x) => !x.seen && !isRunning(x)).length,
      any: notes.length > 0,
    };
  }, [notes]);
}
