// Continue watching: what you took off it (its X, or "Remove from Continue watching" in a video's
// actions), per account and on this device only. It stays in History, and comes back once it is
// watched again (lib/watched.ts).
import { useSyncExternalStore } from 'react';
import { currentSession, onSessionChange } from './service';
import { toast } from './store';
import { joinDismissed } from './takeOver.ts';
import { cleanDismissed, restoredDismissed, withDismissed, type Dismissed } from './watched.ts';

const SIGNED_OUT = 'qt.continueDismissed.anonymous';
const keyOf = (): string => (currentSession() ? `qt.continueDismissed.${currentSession()!.address}` : SIGNED_OUT);

let cache: { key: string; value: Dismissed } | null = null;
const subs = new Set<() => void>();

function read(key = keyOf()): Dismissed {
  if (cache?.key === key) return cache.value;
  let value: Dismissed = {};
  try {
    value = cleanDismissed(JSON.parse(localStorage.getItem(key) || 'null'));
  } catch {
    /* storage unavailable, or not ours */
  }
  cache = { key, value };
  return value;
}

function write(key: string, value: Dismissed): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: kept for this visit */
  }
  if (key === keyOf()) cache = { key, value };
  subs.forEach((f) => f());
}

/** What was taken off while signed out stays off for the account that signs in, like the history it goes with. */
function takeOver(): void {
  try {
    const kept = localStorage.getItem(SIGNED_OUT);
    if (!kept || !currentSession()) return;
    const key = keyOf();
    const value = joinDismissed(cleanDismissed(JSON.parse(kept)), read(key));
    localStorage.setItem(key, JSON.stringify(value));
    localStorage.removeItem(SIGNED_OUT);
    write(key, value);
  } catch {
    /* storage unavailable or full, or not ours: it stays where it is */
  }
}
onSessionChange(takeOver);
takeOver();

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  const off = onSessionChange(cb);
  return () => {
    subs.delete(cb);
    off();
  };
}

/** What the account signed in took off Continue watching. The same object until that changes. */
export const useDismissed = (): Dismissed => useSyncExternalStore(subscribe, () => read());

/**
 * Takes these off Continue watching (keys from watchKey), with a message whose Undo puts them
 * back. `title`: what the message names.
 */
export function removeFromContinue(keys: readonly string[], title: string): void {
  const key = keyOf();
  const before = read(key);
  write(key, withDismissed(before, keys, Date.now()));
  toast.info('Removed from Continue watching', title ? `“${title}” stays in History.` : 'It stays in History.', {
    label: 'Undo',
    onClick: () => write(key, restoredDismissed(read(key), before, keys)),
  });
}
