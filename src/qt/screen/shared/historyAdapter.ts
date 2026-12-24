// Q-Tube's own watch history in the shape Subscreen's browse code reads (WatchEntry). Q-Tube never
// reads Subscreen's history key (subscreen.watchHistory.v1.*, see PORT-NOTES.md): every entry here
// is one Q-Tube video listing, keyed like Subscreen's titleWatchKey (DOCUMENT:<name>:<metadataId>).
import { isWatchComplete, type WatchEntry } from '../../lib/subscreen/utils/watchHistory';
import type { HistoryEntry } from '../../lib/types';

export function historyAdapter(entries: HistoryEntry[]): WatchEntry[] {
  const out: WatchEntry[] = [];
  for (const h of entries) {
    if (!h?.name || !h.metadataId) continue;
    const seconds = Math.max(0, h.position || 0);
    const duration = h.duration && h.duration > 0 ? h.duration : 0;
    out.push({
      service: 'DOCUMENT',
      name: h.name,
      identifier: h.metadataId,
      title: h.title,
      episodeIndex: 0,
      episodeCount: 1,
      seconds,
      duration,
      completed: isWatchComplete(seconds, duration),
      updatedAt: h.watchedAt,
    });
  }
  return out;
}
