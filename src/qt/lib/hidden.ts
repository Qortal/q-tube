// Hidden channels for the pages: the list as it applies to the account signed in (your own names
// never hidden: lib/hiddenNames.ts), and hiding or showing a channel again with one message.
import { useMemo, useSyncExternalStore } from 'react';
import {
  addHidden,
  hiddenKeys,
  hiddenWithout,
  isHiddenName,
  removeHidden,
} from './hiddenNames.ts';
import { currentSession, onSessionChange } from './service';
import { toast, useSettings } from './store';

/** Settings, opened at its list of hidden channels (pages/Settings.tsx). */
export const HIDDEN_CHANNELS_PATH = '/settings?show=hidden';

const NONE: readonly string[] = [];
const ownNow = (): readonly string[] => currentSession()?.names ?? NONE;

/** The hidden channels now, your own names left out (outside React). */
export const hiddenNamesNow = (): readonly string[] =>
  hiddenWithout(useSettings.getState().hidden, ownNow());

/** The hidden channels, your own names left out. The same array until the list or the account changes. */
export function useHiddenNames(): readonly string[] {
  const hidden = useSettings((s) => s.hidden);
  const own = useSyncExternalStore(onSessionChange, ownNow);
  return useMemo(() => hiddenWithout(hidden, own), [hidden, own]);
}

/** useHiddenNames as lower-case keys, for isHiddenName and dropHidden. */
export function useHiddenKeys(): ReadonlySet<string> {
  const names = useHiddenNames();
  return useMemo(() => hiddenKeys(names), [names]);
}

/** Whether this channel is hidden (never one of your own names). */
export function useChannelHidden(name: string | null | undefined): boolean {
  return isHiddenName(useHiddenKeys(), name);
}

/** Shows these channels again: their videos, Revs, playlists and comments come back everywhere. */
export function showChannel(...names: string[]): void {
  const s = useSettings.getState();
  const keys = hiddenKeys(s.hidden);
  const shown = names.filter((n) => isHiddenName(keys, n.trim()));
  if (!shown.length) return;
  s.update({ hidden: shown.reduce<string[]>((list, n) => removeHidden(list, n), [...s.hidden]) });
  toast.info(shown.length === 1 ? `${shown[0]} shows again` : `${shown.length} channels show again`);
}

/**
 * Hides the channel on this device (its videos, Revs, playlists and comments show nowhere), with
 * a message whose Undo shows it again. Settings lists it with "Show again". A video of it playing
 * in the bar stops. A video page of it stays as it is (under the Revs, say): it says the channel
 * is hidden, as when it is opened from a link. Its own Hide closes it and leaves.
 */
export function hideChannel(name: string): void {
  const s = useSettings.getState();
  s.update({ hidden: addHidden(s.hidden, name) });
  // The player is asked only here: what reads the hidden list does not load it.
  void import('./playerHost').then(({ close, usePlayerHost }) => {
    const { session, place } = usePlayerHost.getState();
    const playing = session?.item.name;
    if (place === 'mini' && playing && playing.toLowerCase() === name.trim().toLowerCase()) close();
  });
  toast.info(
    `${name} is hidden`,
    'Its videos, Revs, playlists and comments no longer show. Show it again from its page or Settings.',
    {
      label: 'Undo',
      onClick: () => showChannel(name),
    }
  );
}
