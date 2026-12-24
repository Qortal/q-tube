// Ported from Subscreen src/utils/posterPick.ts @ ee4455e; keep in step with it.
import type { TitleRef } from '../types/title';

export interface PosterChoice {
  poster?: string;
  posterRef?: TitleRef;
}

const sizeCache = new Map<string, { width: number; height: number } | null>();

function cacheKey(poster: string) {
  if (poster.length < 4000) return poster;
  return `${poster.slice(0, 48)}:${poster.length}:${poster.slice(-24)}`;
}

function decodeBase64(data: string): Uint8Array | null {
  const payload = data.includes(',') ? data.slice(data.indexOf(',') + 1) : data;
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(Math.min(binary.length, 65536));
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function imageBytes(poster: string): Uint8Array | null {
  if (poster.startsWith('data:')) return decodeBase64(poster);
  if (/^[A-Za-z0-9+/]+=*$/.test(poster.slice(0, 80)) && poster.length > 32) {
    return decodeBase64(poster);
  }
  return null;
}

function u16be(bytes: Uint8Array, offset: number) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function u16le(bytes: Uint8Array, offset: number) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u24le(bytes: Uint8Array, offset: number) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function u32be(bytes: Uint8Array, offset: number) {
  return (
    (bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  ) >>> 0;
}

function pngSize(bytes: Uint8Array) {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null;
  }
  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  return width && height ? { width, height } : null;
}

function gifSize(bytes: Uint8Array) {
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return null;
  const width = u16le(bytes, 6);
  const height = u16le(bytes, 8);
  return width && height ? { width, height } : null;
}

function jpegSize(bytes: Uint8Array) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }
    const length = u16be(bytes, offset + 2);
    if (length < 2) break;
    const sof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (sof && offset + 7 < bytes.length) {
      const height = u16be(bytes, offset + 5);
      const width = u16be(bytes, offset + 7);
      return width && height ? { width, height } : null;
    }
    offset += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array) {
  if (bytes.length < 30) return null;
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  const webp = String.fromCharCode(...bytes.subarray(8, 12));
  if (tag !== 'RIFF' || webp !== 'WEBP') return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  if (chunk === 'VP8X' && bytes.length >= 30) {
    return {
      width: u24le(bytes, 24) + 1,
      height: u24le(bytes, 27) + 1,
    };
  }
  if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return {
      width: u16le(bytes, 26) & 0x3fff,
      height: u16le(bytes, 28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

export function readImageSize(poster?: string) {
  if (!poster) return null;
  const key = cacheKey(poster);
  if (sizeCache.has(key)) return sizeCache.get(key) ?? null;
  const bytes = imageBytes(poster);
  const size = bytes ? pngSize(bytes) || jpegSize(bytes) || gifSize(bytes) || webpSize(bytes) : null;
  sizeCache.set(key, size);
  return size;
}

export function posterPortraitRank(poster?: string) {
  if (!poster) return -2;
  const size = readImageSize(poster);
  if (!size || size.width <= 0 || size.height <= 0) return 0;
  const ratio = size.height / size.width;
  if (size.height > size.width) return 2 + ratio;
  if (size.height === size.width) return 1;
  return ratio - 1;
}

function usableChoices(choices: PosterChoice[]) {
  return choices.filter((choice) => choice.poster);
}

export function pickVerticalPoster(choices: PosterChoice[]): PosterChoice {
  const usable = usableChoices(choices);
  if (usable.length === 0) return {};
  return usable.reduce((best, next) =>
    posterPortraitRank(next.poster) > posterPortraitRank(best.poster) ? next : best
  );
}

function loadImageSize(src: string) {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise<{ width: number; height: number } | null>((resolve) => {
    const image = new Image();
    const finish = (size: { width: number; height: number } | null) => {
      window.clearTimeout(timer);
      resolve(size);
    };
    const timer = window.setTimeout(() => finish(null), 4000);
    image.onload = () => {
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      finish(width && height ? { width, height } : null);
    };
    image.onerror = () => finish(null);
    image.src = src;
  });
}

async function posterPortraitRankAsync(poster?: string) {
  if (!poster) return -2;
  const parsed = readImageSize(poster);
  if (parsed) return posterPortraitRank(poster);
  const measured = await loadImageSize(poster);
  if (!measured) return 0;
  sizeCache.set(cacheKey(poster), measured);
  return posterPortraitRank(poster);
}

export async function pickVerticalPosterAsync(choices: PosterChoice[]): Promise<PosterChoice> {
  const usable = usableChoices(choices);
  if (usable.length <= 1) return usable[0] || {};
  const scored = await Promise.all(
    usable.map(async (choice) => ({
      choice,
      rank: await posterPortraitRankAsync(choice.poster),
    }))
  );
  return scored.reduce((best, next) => (next.rank > best.rank ? next : best)).choice;
}
