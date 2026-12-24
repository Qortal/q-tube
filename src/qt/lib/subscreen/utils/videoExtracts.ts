// Ported from Subscreen src/utils/videoExtracts.ts @ ee4455e; keep in step with it.
import Compressor from 'compressorjs';
import { qualityFromDimensions } from './media';

const FRAME_COUNT = 4;
const DRAW_MAX_WIDTH = 800;
const COMPRESS_MAX_WIDTH = 750;

export function asImageDataUrl(value?: string) {
  if (!value) return undefined;
  if (value.startsWith('data:')) return value;
  return `data:image/webp;base64,${value}`;
}

export function normalizeExtracts(value?: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const frames: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const image = asImageDataUrl(entry);
    if (image) frames.push(image);
    if (frames.length === FRAME_COUNT) break;
  }
  return frames;
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(blob);
  });
}

function compressExtract(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const file = new File([blob], 'extract.png', {
      type: blob.type || 'image/png',
    });
    new Compressor(file, {
      quality: 0.8,
      maxWidth: COMPRESS_MAX_WIDTH,
      mimeType: 'image/webp',
      success(result) {
        void blobToDataUrl(result).then(resolve, reject);
      },
      error(error) {
        reject(error);
      },
    });
  });
}

function seekVideo(video: HTMLVideoElement, time: number) {
  return new Promise<void>((resolve) => {
    const target = Math.max(0, time);
    const finish = () => {
      video.removeEventListener('seeked', finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 4000);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = target;
    } catch {
      finish();
    }
  });
}

/** Four copies of the cover: Q-Tube's hover strip when no frame could be read. */
export function fallbackExtracts(cover?: string) {
  const image = asImageDataUrl(cover);
  return image ? [image, image, image, image] : [];
}

export interface HoverFrames {
  duration: number;
  quality?: number;
  extracts: string[];
  /** False when the browser could not decode the file (no runtime, no frames). */
  readable: boolean;
}

/** Hover snapshots taken while the form is filled in (before Publish). */
export interface VideoFrames extends HoverFrames {
  status: 'pending' | 'running' | 'done';
  /** Frames read so far, 0..4. */
  progress: number;
}

export const FRAME_TOTAL = FRAME_COUNT;

export async function extractVideoHoverFrames(
  file: File,
  cover?: string,
  onProgress?: (done: number, total: number) => void,
  /** Stops the read (and frees the decoder) early; the result is then unreadable. */
  signal?: AbortSignal
): Promise<HoverFrames> {
  if (signal?.aborted) return { duration: 0, extracts: [], readable: false };
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.src = objectUrl;
  video.setAttribute('playsinline', 'true');
  video.style.cssText =
    'position:fixed;left:0;top:0;width:8px;height:8px;opacity:0.01;pointer-events:none;z-index:-1';
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;z-index:-1';
  document.body.append(video, canvas);
  const checkAborted = () => {
    if (signal?.aborted) throw new Error('Snapshot read cancelled');
  };
  let onAbort: (() => void) | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video metadata timeout')), 20000);
      onAbort = () => {
        window.clearTimeout(timer);
        reject(new Error('Snapshot read cancelled'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not read video for snapshots'));
      };
      video.load();
    });
    checkAborted();

    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const quality = qualityFromDimensions(video.videoWidth, video.videoHeight);
    if (duration <= 0.05) {
      return {
        duration,
        quality,
        extracts: fallbackExtracts(cover),
        readable: false,
      };
    }

    const section = duration / FRAME_COUNT;
    const timestamps = Array.from({ length: FRAME_COUNT }, (_, index) =>
      Math.min(Math.random() * section + index * section, Math.max(0, duration - 0.05))
    );

    await new Promise((resolve) => window.setTimeout(resolve, 250));

    const extracts: string[] = [];
    for (const [index, time] of timestamps.entries()) {
      checkAborted();
      if (index > 0) onProgress?.(index, FRAME_COUNT);
      await seekVideo(video, time);
      checkAborted();
      const width = video.videoWidth || 1920;
      const height = video.videoHeight || 1080;
      const scale = Math.min(1, DRAW_MAX_WIDTH / width);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) continue;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) continue;
      try {
        extracts.push(await compressExtract(blob));
      } catch {
        extracts.push(await blobToDataUrl(blob));
      }
    }

    onProgress?.(FRAME_COUNT, FRAME_COUNT);
    return {
      duration,
      quality,
      extracts: extracts.length > 0 ? extracts : fallbackExtracts(cover),
      readable: true,
    };
  } catch {
    return { duration: 0, extracts: fallbackExtracts(cover), readable: false };
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    // Frees the decoder now, not when the element is garbage-collected.
    video.onerror = null;
    video.removeAttribute('src');
    video.load();
    video.remove();
    canvas.remove();
    URL.revokeObjectURL(objectUrl);
  }
}
