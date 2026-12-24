// Ticks in "Save to…": which changes to your published playlists are waiting or being published.
// Kept outside the menu, so closing it, or opening it on another video, shows the same state.
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { limiter } from '../../lib/core';
import { playlistChanged, queryClient } from '../../lib/queries';
import { inPlaylistOrder, playlistBodyNow, playlistSource, publishPlaylist } from '../../lib/service';
import { errorText, isHubDecline, toast } from '../../lib/store';
import { lists, withVideo } from './playlistDoc';

interface PlaylistId {
  name: string;
  identifier: string;
}
interface VideoId {
  name: string;
  metadataId: string;
}

const playlistKey = (p: PlaylistId) => `${p.name.toLowerCase()}/${p.identifier}`;
const videoKey = (v: VideoId) => `${v.name.toLowerCase()}/${v.metadataId}`;

/** Playlist → video → what it is being changed to (true: added, false: taken out). */
const useRunning = create<Record<string, Record<string, boolean>>>(() => ({}));

function mark(p: PlaylistId, v: VideoId, to: boolean | null): void {
  useRunning.setState((all) => {
    const one = { ...all[playlistKey(p)] };
    if (to === null) delete one[videoKey(v)];
    else one[videoKey(v)] = to;
    return { [playlistKey(p)]: one };
  });
}

/** The change of this video in the playlist that is waiting or being published (undefined: none), and whether another video's is. */
export function useRunningChange(p: PlaylistId, v: VideoId): { to: boolean | undefined; others: boolean } {
  const to = useRunning((all) => all[playlistKey(p)]?.[videoKey(v)]);
  const n = useRunning((all) => Object.keys(all[playlistKey(p)] ?? {}).length);
  return { to, others: n > (to === undefined ? 0 : 1) };
}

/** True while a change to the playlist from "Save to…" is waiting or being published. */
export const usePlaylistBusy = (p: PlaylistId) => useRunning((all) => Object.keys(all[playlistKey(p)] ?? {}).length > 0);

/** What a row of "Save to…" needs of a playlist (its picture is not kept). */
interface Contents {
  title: string;
  removed: boolean;
  videos: string[];
}

function contentsOf(doc: Record<string, unknown> | null): Contents {
  const videos = (Array.isArray(doc?.videos) ? (doc.videos as Record<string, unknown>[]) : []).flatMap((e) => {
    const name = typeof e?.name === 'string' ? e.name.trim() : '';
    const id = typeof e?.identifier === 'string' ? e.identifier.trim() : '';
    return name && id ? [videoKey({ name, metadataId: id.endsWith('_metadata') ? id : `${id}_metadata` })] : [];
  });
  return { title: typeof doc?.title === 'string' ? doc.title.trim() : '', removed: !doc, videos };
}

const contentsKey = (p: PlaylistId) => ['playlist-now', p.name, p.identifier] as const;
const readSlot = limiter(3);

/** A playlist's title and videos, read while its row is in view, three playlists at a time. */
export function usePlaylistContents(p: PlaylistId, visible: boolean) {
  return useQuery({
    queryKey: contentsKey(p),
    queryFn: ({ signal }) =>
      readSlot(async () => {
        // Its turn may come after the row is gone (the menu closed, the filter changed).
        if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
        return contentsOf((await playlistBodyNow(p.name, p.identifier)).doc);
      }),
    enabled: visible,
    staleTime: 60_000,
  });
}

export const listsVideo = (c: Contents | undefined, v: VideoId) => Boolean(c?.videos.includes(videoKey(v)));

/** Add a video to one of your published playlists, or take it out: the playlist is published again, after the changes to it before this one. */
export async function setInPlaylist(p: PlaylistId & { title: string }, v: VideoId, on: boolean): Promise<void> {
  if (useRunning.getState()[playlistKey(p)]?.[videoKey(v)] !== undefined) return;
  mark(p, v, on);
  try {
    const { doc, published } = await inPlaylistOrder(p.name, p.identifier, async () => {
      const src = await playlistSource(p.name, p.identifier);
      if (!src.removed && lists(src.doc, v) === on) return { doc: src.doc, published: false };
      const r = await withVideo(src, v, on);
      await publishPlaylist(r);
      return { doc: r.body, published: true };
    });
    queryClient.setQueryData(contentsKey(p), contentsOf(doc));
    if (published) {
      playlistChanged(p.name, p.identifier);
      toast.success(on ? `Added to “${p.title}”` : `Removed from “${p.title}”`, 'The playlist was published again. Others see it within a minute or so.');
    } else toast.info(on ? `Already in “${p.title}”` : `Not in “${p.title}”`, 'Nothing was published.');
  } catch (e) {
    if (!isHubDecline(e)) toast.error(on ? `Could not add it to “${p.title}”` : `Could not take it out of “${p.title}”`, errorText(e));
  } finally {
    mark(p, v, null);
  }
}
