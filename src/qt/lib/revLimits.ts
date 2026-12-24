// How long and how big a video Rev may be, as Torq sets it, and how Quick Rev records one that
// fits. Pure (no page, no node), so scripts/test-rev-limits.mjs tests it on its own; lib/rev.ts
// uses it when it reads Revs and when it checks a video before posting.

/** A video Rev is up to 3 minutes long. */
export const REV_MAX_MS = 180_000;
/** Torq lets half a second more through (a clip of 3:00 is rarely exactly 180 000 ms). */
export const REV_HARD_MAX_MS = REV_MAX_MS + 500;
/** ...and at most 100 MB. */
export const REV_MAX_BYTES = 100 * 1024 * 1024;

/** 0:07, 1:05, 3:00: a Rev's length, as Torq shows it. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * A Rev's length in seconds as it plays: its video's own (`duration`), or else the length the Rev
 * says (`knownMs`). A WebM recorded in a browser has no length in its header: its video says
 * Infinity until it has played to the end, yet it can be moved in. 0: not known.
 */
export function playLength(duration: number, knownMs: number): number {
  if (Number.isFinite(duration) && duration > 0) return duration;
  return Number.isFinite(knownMs) && knownMs > 0 ? knownMs / 1000 : 0;
}

/** A listed or published length a video Rev may have (0: the listing did not say). */
export const revLengthAllowed = (ms: number) =>
  Number.isFinite(ms) && ms >= 0 && ms <= REV_HARD_MAX_MS;

/**
 * A file's size for a message: 254.3 MB, 1.2 GB. Rounded up, so a file just over 100 MB never
 * reads as 100.0 MB.
 */
export function sizeText(size: number): string {
  const mb = Math.max(0, size) / (1024 * 1024);
  if (mb >= 1024) return `${(Math.ceil((mb / 1024) * 10) / 10).toFixed(1)} GB`;
  return `${(Math.ceil(mb * 10) / 10).toFixed(1)} MB`;
}

/**
 * How much of a video too big for a Rev fits in 100 MB at its quality, in whole seconds (0: less
 * than a second).
 */
export function revFitMs(v: { durationMs: number; size: number }): number {
  if (!(v.size > 0) || !(v.durationMs > 0)) return 0;
  const s = (v.durationMs * Math.min(1, REV_MAX_BYTES / v.size)) / 1000;
  return Math.floor(s) * 1000;
}

/**
 * Why a video cannot be posted as a Rev (null: it can). As in Torq, the length is checked first,
 * then the size. A video too big says how big it is and how much of it would fit: a phone's
 * camera app fills 100 MB in about a minute of Full HD.
 */
export function revVideoProblem(v: {
  durationMs: number;
  size: number;
}): string | null {
  if (!Number.isFinite(v.durationMs) || v.durationMs <= 0)
    return "This video's length couldn't be read. Try another video.";
  if (v.durationMs > REV_HARD_MAX_MS)
    return `This video is ${clock(v.durationMs)} long. A Rev can be up to ${clock(REV_MAX_MS)}.`;
  if (v.size > REV_MAX_BYTES) {
    const fit = revFitMs(v);
    const fits =
      fit >= 1000 ? `, which at this quality is about ${clock(fit)}` : '';
    return `This video is ${clock(v.durationMs)} long and ${sizeText(v.size)}. A Rev can be at most ${Math.round(REV_MAX_BYTES / 1024 / 1024)} MB${fits}. Record a shorter clip or a lower resolution.`;
  }
  return null;
}

// ---------------------------------------------------------------- recording (Quick Rev)

/**
 * What the camera records at: 2.5 Mbit/s of picture and 128 kbit/s of sound make about 60 MB for
 * a full 3 minutes, so a recording stays well under 100 MB even when the browser's encoder gives
 * a good deal more than it was asked for.
 */
export const REC_VIDEO_BPS = 2_500_000;
export const REC_AUDIO_BPS = 128_000;
/** The recorder hands over what it has this often (ms). */
export const REC_SLICE_MS = 250;
/** Stopped this much before 3:00, so the clip is never longer than a Rev may be. */
const REC_TIME_MARGIN_MS = 500;

/**
 * Room kept free for what comes out after the recorder is told to stop (its last piece and the
 * end of the file): 2 MB and two seconds of the biggest piece so far.
 */
export const recordingReserve = (biggestPiece: number) =>
  2 * 1024 * 1024 + 8 * Math.max(0, biggestPiece);

/**
 * Whether a recording must stop now, and why: 'time' at 3:00, 'size' when the next pieces could
 * take the file past 100 MB.
 */
export function recordingStop(r: {
  elapsedMs: number;
  bytes: number;
  biggestPiece: number;
}): 'time' | 'size' | null {
  if (r.bytes + recordingReserve(r.biggestPiece) >= REV_MAX_BYTES)
    return 'size';
  if (r.elapsedMs >= REV_MAX_MS - REC_TIME_MARGIN_MS) return 'time';
  return null;
}

/** How full a recording is (0-1): by its length or its size, whichever is nearer its limit. */
export function recordingFull(r: { elapsedMs: number; bytes: number }): {
  part: number;
  bySize: boolean;
} {
  const byTime = Math.max(0, r.elapsedMs) / REV_MAX_MS;
  const bySize = Math.max(0, r.bytes) / REV_MAX_BYTES;
  return {
    part: Math.min(1, Math.max(byTime, bySize)),
    bySize: bySize > byTime,
  };
}
