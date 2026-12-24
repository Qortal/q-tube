// Subtitle tracks saved as files that go with a video (lib/downloadVideo.ts): read from the node,
// then handed to the host one after the other, which asks about each.
import { saveBlob } from '../service';
import { errorText, isHubDecline, toast } from '../store';
import { fetchBody, LOAD_FAIL, pool, readBody } from './body';
import { parseCues, shiftText, type SubFormat } from './cues';
import type { Track } from './describe';
import { trackName } from './languages';
import { videoChoice, videoKey } from './prefs';
import { subtitleStems } from './saveNames';

const TYPES: Record<SubFormat, string> = { srt: 'application/x-subrip', vtt: 'text/vtt', ass: 'text/x-ssa' };

/** A track's text, `shift` seconds later (the timing set in the player). */
async function read(t: Track, shift: number, signal: AbortSignal): Promise<{ text: string; format: SubFormat }> {
  const raw = await fetchBody(t, { wait: true, signal });
  if (raw == null) throw new Error(LOAD_FAIL);
  try {
    const { text, format } = readBody(raw);
    parseCues(text);
    const timed = shift ? shiftText(text, shift) : text;
    // Some players miss the last line of a file that does not end with a line break.
    return { text: timed.endsWith('\n') ? timed : `${timed}\n`, format };
  } catch {
    throw new Error('Couldn’t read these subtitles.');
  }
}

/**
 * Saves these tracks of the video `v` as "<stem>.<language>.srt" and the like. No to one of them in
 * the host's window means no to those after it. Never rejects: a message says what could not be saved.
 */
export async function saveSubtitles(v: { name: string; identifier: string }, stem: string, tracks: Track[], signal: AbortSignal): Promise<void> {
  const choice = videoChoice(videoKey(v));
  const names = subtitleStems(stem, tracks);
  const failed: { track: Track; why: unknown }[] = [];
  let declined = false;
  const over = () => declined || signal.aborted;
  const ask = async (file: Blob, name: string) => {
    if (over()) return;
    try {
      await saveBlob(file, name);
    } catch (e) {
      if (!isHubDecline(e)) throw e;
      declined = true;
    }
  };
  // The host is asked about one at a time, first about those the node has at hand.
  let turn = Promise.resolve();
  await pool(
    tracks,
    3,
    async (track) => {
      try {
        const { text, format } = await read(track, choice?.id === track.id ? choice.offset : 0, signal);
        const name = `${names[tracks.indexOf(track)]}.${format}`;
        turn = turn.catch(() => undefined).then(() => ask(new Blob([text], { type: TYPES[format] }), name));
        await turn;
      } catch (why) {
        failed.push({ track, why });
      }
    },
    over,
  );
  if (!failed.length || signal.aborted) return;
  const which = failed.map((f) => trackName(f.track.tag).name).join(', ');
  toast.error(failed.length === 1 ? 'Could not download the subtitles' : `Could not download ${failed.length} subtitle files`, `${which}: ${errorText(failed[0].why)}`);
}
