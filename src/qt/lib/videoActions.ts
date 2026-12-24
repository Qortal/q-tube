// What the actions of one listed video do (opened by a long press, a right-click or the ContextMenu
// key: lib/longPress.ts): which video it is, its file (read through the same query key as the Watch
// page, so once), Save for later, Copy link and the two downloads. Loaded on demand with
// components/VideoActions.tsx.
import { useQuery } from '@tanstack/react-query';
import { copyAndSay } from './clipboard';
import { downloadVideo } from './downloadVideo';
import type { VideoTarget } from './longPress';
import { qk, queryClient, useToggleSaved, useVideo, useWatchLater } from './queries';
import { loadRevDoc, revLink, revVideoId, useRevs, type Rev } from './rev';
import { watchPath } from './router';
import { startSave } from './saves';
import * as svc from './service';
import { toast } from './store';
import type { VideoDetail } from './types';

export type ActionItem =
  | { kind: 'video'; name: string; metadataId: string; identifier: string }
  | { kind: 'rev'; name: string; identifier: string; rev: Rev | null };

/** The pressed item as the actions need it: a video by its listing (`…_metadata`), or a Rev. */
export function resolveItem(t: VideoTarget): ActionItem {
  if (t.kind === 'rev') {
    const rev = useRevs.getState().revs.find((r) => r.identifier === t.id && r.name.toLowerCase() === t.name.toLowerCase()) ?? null;
    return { kind: 'rev', name: rev?.name ?? t.name, identifier: t.id, rev };
  }
  const metadataId = t.id.endsWith('_metadata') ? t.id : `${t.id}_metadata`;
  return { kind: 'video', name: t.name, metadataId, identifier: svc.videoIdOf(metadataId) };
}

// ---------------------------------------------------------------- the file

export interface FileInfo {
  ref: { service: string; name: string; identifier: string };
  title: string;
  size?: number;
  mimeType?: string;
  created?: number | null;
}

/** The Watch page's own query: a video opened later (or before) reads its details only once. */
const videoQuery = (name: string, metadataId: string) => ({ queryKey: qk.video(name, metadataId), queryFn: () => svc.video(name, metadataId), staleTime: 5 * 60_000 });
const revQuery = (name: string, identifier: string) => ({
  queryKey: ['rev-doc', name, identifier] as const,
  queryFn: async () => {
    const doc = await loadRevDoc({ name, identifier, created: 0, durationMs: 0 });
    if (!doc) throw new Error('This Rev could not be read from the network right now.');
    return doc;
  },
  staleTime: Infinity,
});

const fromVideo = (v: VideoDetail): FileInfo => ({ ref: v.videoRef, title: v.title, size: v.fileSize ?? undefined, mimeType: v.videoType || undefined, created: v.created });
const revTitle = (name: string) => `Rev by ${name}`;
const fromRev = (name: string, identifier: string, doc: { media: { identifier: string; mimeType: string } }): FileInfo => ({
  ref: { service: 'VIDEO', name, identifier: doc.media.identifier || revVideoId({ identifier }) },
  title: revTitle(name),
  mimeType: doc.media.mimeType,
});

/** The item's file, once its details are read (they load when the actions open). */
export function useFileInfo(item: ActionItem): { info: FileInfo | null; error: unknown; loading: boolean } {
  const video = useVideo(item.name, item.kind === 'video' ? item.metadataId : '', item.kind === 'video');
  const rev = useQuery({ ...revQuery(item.name, item.identifier), enabled: item.kind === 'rev', retry: 1 });
  if (item.kind === 'video') return { info: video.data ? fromVideo(video.data) : null, error: video.error, loading: video.isPending };
  return { info: rev.data ? fromRev(item.name, item.identifier, rev.data) : null, error: rev.error, loading: rev.isPending };
}

export async function fileInfo(item: ActionItem): Promise<FileInfo> {
  if (item.kind === 'video') return fromVideo(await queryClient.fetchQuery(videoQuery(item.name, item.metadataId)));
  return fromRev(item.name, item.identifier, await queryClient.fetchQuery(revQuery(item.name, item.identifier)));
}

export { containerOf, soundUnavailable } from './saves';

// ---------------------------------------------------------------- Save for later, Copy link

/** Watch later: whether the video is in it, and the switch (the toast says what happened). */
export function useSaveForLater(item: ActionItem) {
  const later = useWatchLater();
  const toggle = useToggleSaved();
  const saved = item.kind === 'video' && Boolean(later.data?.some((x) => x.name === item.name && x.metadataId === item.metadataId));
  return {
    saved,
    ready: !later.isPending,
    toggle(title: string, created?: number | null) {
      if (item.kind !== 'video') return;
      toggle.mutate({ video: { name: item.name, identifier: item.identifier, metadataId: item.metadataId, title, created: created ?? null }, on: !saved });
    },
  };
}

/** The link Share under a video copies (Torq's for a Rev). */
export function linkOf(item: ActionItem): string {
  return item.kind === 'rev' ? revLink(item.name, item.identifier) : `qortal://APP/Q-Tube/video/${encodeURIComponent(item.name)}/${item.metadataId}`;
}

export function copyLink(item: ActionItem): void {
  copyAndSay(linkOf(item), () => toast.success('Link copied', 'Paste it in Q-Chat, a Q-App or a message.'));
}

// ---------------------------------------------------------------- downloads

/**
 * Save the video file or its sound as .m4a (lib/saves.ts): followed in Notifications, with a short
 * message at the start; a failure says why, a decline in the host stays quiet.
 */
export async function download(item: ActionItem, what: 'video' | 'audio', known?: FileInfo | null): Promise<void> {
  let info: FileInfo;
  try {
    info = known ?? (await fileInfo(item));
  } catch (e) {
    toast.fail(what === 'audio' ? 'Could not download the sound' : 'Could not download the video', e);
    return;
  }
  // Subtitles belong to listed videos; a Rev has none.
  await (what === 'video' && item.kind === 'video' ? downloadVideo : startSave)({
    what,
    ...info.ref,
    title: info.title,
    size: info.size,
    mimeType: info.mimeType,
    listing: item.kind === 'video' ? { name: item.name, metadataId: item.metadataId } : undefined,
    open: item.kind === 'video' ? watchPath(item.name, item.metadataId) : undefined,
  });
}
