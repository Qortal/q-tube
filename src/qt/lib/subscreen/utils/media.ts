// Ported from Subscreen src/utils/media.ts @ ee4455e; keep in step with it.
export function getVideoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      URL.revokeObjectURL(video.src);
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(video.src);
      resolve(0);
    };
    video.src = URL.createObjectURL(file);
  });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function normalizeDuration(value: unknown): number | undefined {
  const seconds =
    typeof value === 'string' && value.trim()
      ? Number(value)
      : typeof value === 'number'
        ? value
        : NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return seconds > 100_000 ? seconds / 1000 : seconds;
}

export const MIN_FEATURE_SECONDS = 10 * 60;

export function isShortVideo(duration?: number) {
  const seconds = normalizeDuration(duration);
  return Boolean(seconds && seconds < MIN_FEATURE_SECONDS);
}

/**
 * A short video left out as a clip or trailer. A numbered episode (S02E01) is part of its
 * series however short it runs: cartoon episodes can last a few minutes.
 */
export function isShortClip(duration: number | undefined, numberedEpisode: boolean) {
  return !numberedEpisode && isShortVideo(duration);
}

export function titleRuntime(
  item?: { duration?: number } | null,
  members?: Array<{ duration?: number } | null | undefined>
) {
  const own = normalizeDuration(item?.duration);
  if (own) return own;
  for (const member of members || []) {
    const next = normalizeDuration(member?.duration);
    if (next) return next;
  }
  return undefined;
}

export function formatDuration(seconds?: number) {
  const normalized = normalizeDuration(seconds);
  if (!normalized) return '';
  const total = Math.round(normalized);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) return `${minutes}m`;
  return `${rest}s`;
}

export function normalizeFileSize(value: unknown): number | undefined {
  const bytes =
    typeof value === 'string' && value.trim()
      ? Number(value)
      : typeof value === 'number'
        ? value
        : NaN;
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  return bytes;
}

export function formatFileSize(bytes?: number) {
  const size = normalizeFileSize(bytes);
  if (!size) return '';
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(1)} GB`;
}

export const QUALITY_STEPS = [360, 480, 720, 1080, 1440, 2160, 4320] as const;

// Common frame widths mapped to the height they actually encode.
// Treating 1280 or 1920 as a "height" used to label 720p as 1440p and 1080p as 4K.
const FRAME_WIDTH_TO_HEIGHT: Record<number, number> = {
  640: 360,
  854: 480,
  848: 480,
  960: 540,
  1280: 720,
  1920: 1080,
  2560: 1440,
  3840: 2160,
  7680: 4320,
};

export function qualityFromHeight(height?: number) {
  if (!height || !Number.isFinite(height) || height < 240) return undefined;
  const value = Math.round(height);
  if ((QUALITY_STEPS as readonly number[]).includes(value)) return value;
  const fromWidth = FRAME_WIDTH_TO_HEIGHT[value];
  if (fromWidth) return qualityFromHeight(fromWidth);
  if (value >= 3200) return 4320;
  if (value >= 1800) return 2160;
  if (value >= 1260) return 1440;
  if (value >= 900) return 1080;
  if (value >= 600) return 720;
  if (value >= 420) return 480;
  return 360;
}

// Each step's 16:9 frame as [step, long side, short side], largest first.
const QUALITY_FRAMES = [
  [4320, 7680, 4320],
  [2160, 3840, 2160],
  [1440, 2560, 1440],
  [1080, 1920, 1080],
  [720, 1280, 720],
  [480, 854, 480],
  [360, 640, 360],
] as const;
// A crop a little short of the frame (1916×800, 1280×532) still fills it.
const FRAME_FILL = 0.97;
const MIN_LINES = 240;

/**
 * A video's quality: the largest step whose 16:9 frame it fills on either side, turned for
 * a portrait video. A widescreen film counts by its width (1920×800 is 1080p), a 4:3 one by
 * its height (1440×1080 is 1080p). Under 240 lines has no step; from 240 it's at least 360p.
 */
export function qualityFromDimensions(width?: number, height?: number) {
  const wide = width && width > 0 ? width : 0;
  const tall = height && height > 0 ? height : 0;
  if (!wide || !tall) return qualityFromHeight(wide || tall);
  const long = Math.max(wide, tall);
  const short = Math.min(wide, tall);
  if (short < MIN_LINES) return undefined;
  for (const [step, frameLong, frameShort] of QUALITY_FRAMES) {
    if (long >= frameLong * FRAME_FILL || short >= frameShort * FRAME_FILL) return step;
  }
  return 360;
}

export function parseQualityFromText(text?: string) {
  if (!text) return undefined;
  const pMatch = text.match(/\b(\d{3,4})p\b/i);
  if (pMatch) {
    const value = Number(pMatch[1]);
    if (Number.isFinite(value) && value >= 240 && value <= 4320) {
      return qualityFromHeight(value) || value;
    }
  }
  const dim = text.match(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/i);
  if (dim) return qualityFromDimensions(Number(dim[1]), Number(dim[2]));
  if (/\b(?:8k)\b/i.test(text)) return 4320;
  if (/\b(?:4k|uhd|ultra\s*hd)\b/i.test(text)) return 2160;
  if (/\bqhd\b/i.test(text)) return 1440;
  if (/\b(?:fhd|full\s*hd)\b/i.test(text)) return 1080;
  return undefined;
}

/** A listing's own quality, read the same way from every publisher's fields. */
export function listingQuality(doc: {
  quality?: unknown;
  videoWidth?: unknown;
  videoHeight?: unknown;
  width?: unknown;
  height?: unknown;
  resolution?: string;
}) {
  return (
    normalizeQuality(doc.quality) ||
    framedQuality(doc.videoWidth, doc.videoHeight) ||
    framedQuality(doc.width, doc.height) ||
    parseQualityFromText(doc.resolution)
  );
}

function framedQuality(width: unknown, height: unknown) {
  const tall = Number(height);
  if (!(tall > 0)) return undefined;
  const wide = Number(width);
  return qualityFromDimensions(wide > 0 ? wide : undefined, tall);
}

const MIN_BITRATE_SECONDS = 45;
const MIN_BITRATE_BYTES = 2 * 1024 * 1024;

// The share of H.264's data each codec needs for the same picture.
const CODEC_BITRATE_SHARE: Array<[RegExp, number]> = [
  [/^(?:av1|av01)\b/, 0.6],
  [/^(?:hevc|h\.?265|hvc1|hev1|vp9|vp09)\b/, 0.7],
];

export function codecBitrateShare(codec?: string) {
  const name = codec?.trim().toLowerCase() || '';
  return CODEC_BITRATE_SHARE.find(([pattern]) => pattern.test(name))?.[1] ?? 1;
}

// Movie/TV encode bands (Mbps) sized for H.264. A named codec scales the file's rate to
// H.264's first; an unnamed HEVC or AV1 file still reads a step or two low.
export function qualityFromBitrate(fileSize?: number, duration?: number, codec?: string) {
  const bytes = normalizeFileSize(fileSize);
  const seconds = normalizeDuration(duration);
  if (!bytes || !seconds) return undefined;
  if (seconds < MIN_BITRATE_SECONDS || bytes < MIN_BITRATE_BYTES) return undefined;
  const mbps = (bytes * 8) / seconds / 1_000_000 / codecBitrateShare(codec);
  if (!Number.isFinite(mbps) || mbps <= 0) return undefined;
  if (mbps < 0.6) return 360;
  if (mbps < 1.05) return 480;
  if (mbps < 3.3) return 720;
  if (mbps < 8.2) return 1080;
  if (mbps < 16) return 1440;
  if (mbps < 40) return 2160;
  return 4320;
}

function qualityStepIndex(quality?: number) {
  if (!quality) return -1;
  return (QUALITY_STEPS as readonly number[]).indexOf(quality);
}

// Names often outlive a re-encode, so a label two or more steps above what the size and
// length allow is ignored. One step is HEVC's overlap; a lower label is just a high bitrate.
function labelOrEstimate(labeled?: number, estimated?: number) {
  const estimatedAt = qualityStepIndex(estimated);
  if (labeled && estimatedAt >= 0 && qualityStepIndex(labeled) - estimatedAt >= 2) {
    return estimated;
  }
  return labeled || estimated;
}

export function stripQualityTokens(text: string) {
  return text
    .replace(/\b(\d{3,4})p\b/gi, ' ')
    .replace(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/gi, ' ')
    .replace(/\b(?:8k|4k|uhd|ultra\s*hd|qhd|fhd|full\s*hd|hd)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeQuality(value: unknown): number | undefined {
  if (typeof value === 'number') return qualityFromHeight(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^\d{3,4}$/.test(trimmed)) return qualityFromHeight(Number(trimmed));
    return parseQualityFromText(trimmed);
  }
  return undefined;
}

export function formatQuality(quality?: number) {
  const value = normalizeQuality(quality);
  return value ? `${value}p` : '';
}

export function bestQuality(...values: Array<unknown>) {
  let best = 0;
  for (const value of values) {
    const next = normalizeQuality(value);
    if (next && next > best) best = next;
  }
  return best || undefined;
}

/**
 * The quality a card shows. The listing's own quality (its own, its video's or its
 * episodes') was measured from the picture by the app that published it, so it stands as
 * it is. Without one, a label in a name counts unless the file's size and length put it
 * two or more steps lower; with neither, the size and length give the quality.
 * `item.quality` is this function's earlier answer, so it's never read back.
 */
export function resolveCatalogQuality(
  item?: {
    listedQuality?: number;
    videoCodec?: string;
    title?: string;
    filename?: string;
    duration?: number;
    fileSize?: number;
    ref?: { identifier?: string };
    videoReference?: { quality?: number; identifier?: string };
    episodes?: Array<{
      quality?: number;
      identifier?: string;
      episodeTitle?: string;
      label?: string;
    }>;
  } | null,
  runtime?: { duration?: number; fileSize?: number }
) {
  const duration = normalizeDuration(runtime?.duration ?? item?.duration);
  const fileSize = normalizeFileSize(runtime?.fileSize ?? item?.fileSize);
  const estimated = qualityFromBitrate(fileSize, duration, item?.videoCodec);
  if (!item) return estimated;
  const listed = bestQuality(
    item.listedQuality,
    item.videoReference?.quality,
    ...(item.episodes || []).map((episode) => episode.quality)
  );
  if (listed) return listed;
  const labeled = bestQuality(
    parseQualityFromText(item.title),
    parseQualityFromText(item.filename),
    parseQualityFromText(item.ref?.identifier),
    parseQualityFromText(item.videoReference?.identifier),
    ...(item.episodes || []).flatMap((episode) => [
      parseQualityFromText(episode.episodeTitle),
      parseQualityFromText(episode.identifier),
      parseQualityFromText(episode.label),
    ])
  );
  return labelOrEstimate(labeled, estimated);
}

export function formatRuntimeMeta(
  duration?: number,
  fileSize?: number,
  options?: { perEpisode?: boolean; quality?: number }
) {
  const time = formatDuration(duration);
  const quality = formatQuality(
    options?.quality ?? qualityFromBitrate(fileSize, duration)
  );
  const size = formatFileSize(fileSize);
  const timed = time ? (options?.perEpisode ? `${time} / ep` : time) : '';
  return [timed, quality, size].filter(Boolean).join(' · ');
}

export function formatTimeLeft(seconds?: number) {
  if (!seconds || seconds <= 0) return '';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m left` : `${hours}h left`;
  }
  return `${minutes} min left`;
}

/** Headline for a QDN fetch status from qapp-core's useResourceStatus. */
export function fetchHeadline(status?: string, percent?: number) {
  if (status === 'NOT_PUBLISHED') return 'Video is not on QDN';
  if (status === 'FAILED_TO_DOWNLOAD') return 'Could not reach peers';
  if (status === 'REFETCHING') return 'Reconnecting to peers';
  if (status === 'DOWNLOADED' || status === 'BUILDING') {
    return 'Download finished — building video';
  }
  if (status === 'SEARCHING' || status === 'INITIAL') return 'Looking for peers on QDN';
  if (percent && percent > 0) return 'Fetching from QDN';
  return 'Fetching from QDN';
}

export function formatFetchEta(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    const rest = Math.ceil(seconds % 60);
    return rest ? `${minutes}m ${rest}s left` : `${minutes}m left`;
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.ceil((seconds % 3600) / 60);
  return minutes ? `${hours}h ${minutes}m left` : `${hours}h left`;
}
