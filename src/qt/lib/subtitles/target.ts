// Which VIDEO resource a listing's subtitles hang on (small and static: the player needs it).
import { useMemo } from 'react';
import { useVideo } from '../queries';
import { videoIdOf } from '../service';

/** The VIDEO resource of a listing, null while its document still loads (Watch and the title page have it cached). */
export function useSubtitleTarget(video: { name: string; metadataId: string } | null | undefined): { name: string; identifier: string } | null {
  const doc = useVideo(video?.name ?? '', video?.metadataId ?? '', Boolean(video));
  const wait = doc.isPending && doc.fetchStatus === 'fetching';
  const name = doc.data?.videoRef?.name ?? video?.name ?? '';
  const identifier = doc.data?.videoRef?.identifier ?? (video ? videoIdOf(video.metadataId) : '');
  return useMemo(() => (name && identifier && !wait ? { name, identifier } : null), [name, identifier, wait]);
}
