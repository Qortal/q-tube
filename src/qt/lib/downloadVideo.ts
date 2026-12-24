// Downloading a video file, from the Watch page, a title page or a video's actions. One that has
// subtitles asks first which of them to save with it. The host then asks about those before the
// video, which can take hours to get here, so the person is still there to answer; and all the
// files get the same name, by which video players find the subtitles.
import type { SaveTarget } from './saveNotes';
import { startSave, type SaveHooks } from './saves';
import { savedStem } from './service';
import { subtitleRows, type SubRow } from './subtitles/find';

/** The list of subtitles is waited for this long; then the video is downloaded without asking. */
const LOOK_MS = 15_000;

function look(t: SaveTarget): Promise<SubRow[]> {
  const late = new Promise<SubRow[]>((resolve) => window.setTimeout(() => resolve([]), LOOK_MS));
  return Promise.race([subtitleRows(t).catch(() => []), late]);
}

/** startSave for a video, asked about its subtitles first. Closing that window downloads nothing. */
export async function downloadVideo(t: SaveTarget, hooks: SaveHooks = {}): ReturnType<typeof startSave> {
  const rows = await look(t);
  const code = rows.length ? await Promise.all([import('../components/subtitles/SubsPicker'), import('./subtitles/save')]).catch(() => null) : null;
  if (!code) return startSave(t, hooks);
  const [{ pickSubtitles }, { saveSubtitles }] = code;
  const tracks = await pickSubtitles({ title: t.title, channel: t.listing?.name ?? t.name, rows });
  if (!tracks) return 'cancelled';
  if (!tracks.length) return startSave(t, hooks);
  const stem = savedStem(t);
  const stop = new AbortController();
  const end = startSave({ ...t, stem }, hooks, { first: saveSubtitles(t, stem, tracks, stop.signal) });
  // Cancelled: nothing more is asked about its subtitles either.
  void end.then((how) => how === 'cancelled' && stop.abort());
  return end;
}
