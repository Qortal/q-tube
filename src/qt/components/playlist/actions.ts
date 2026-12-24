// Playlist helpers shared by pages and cards (small, loaded with the app).
import { useSavedPlaylists, useToggleSavedPlaylist } from '../../lib/queries';
import { useUi, type PlaylistStudio } from '../../lib/store';

export interface PlaylistRef {
  name: string;
  identifier: string;
  title: string;
  created?: number | null;
}

/** Open the playlist editor: a new playlist (as `name`, starting with `addVideo`), or `identifier` of `name` to edit. */
export function openPlaylistEditor(s: Omit<PlaylistStudio, 'kind'>): void {
  useUi.getState().openStudio({ kind: 'playlist', ...s });
}

/** The link others can open: `qortal://APP/Q-Tube/playlist/<name>/<identifier>`. */
export const playlistLink = (p: { name: string; identifier: string }) => `qortal://APP/Q-Tube/playlist/${encodeURIComponent(p.name)}/${encodeURIComponent(p.identifier)}`;

/** Whether the playlist is in one of your saved lists, and a toggle (into Watch later's list when saving). */
export function useSavedPlaylist(p: PlaylistRef) {
  const saved = useSavedPlaylists();
  const toggle = useToggleSavedPlaylist();
  const entry = saved.data?.find((x) => x.name.toLowerCase() === p.name.toLowerCase() && x.identifier === p.identifier);
  return {
    saved: Boolean(entry),
    busy: toggle.isPending,
    toggle: () => toggle.mutate(entry ? { listId: entry.listId, playlist: p, on: false } : { playlist: p, on: true }),
  };
}
