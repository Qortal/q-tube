import { useEffect, useState } from 'react';
import { useFilmPoster } from './films';
import type { Film } from './personLoad';

const made = new Map<string, string>();

/**
 * A poster as a small, already blurred picture (2 to 4 kB). Stretched over a large area it is
 * a soft wash of its colours, without the cost of a big blur filter on every scroll.
 * Null while it is not there, '' for a grey or nearly black one: that only makes a light page look dirty.
 */
function useSoftPicture(src: string | null | undefined): string | null {
  const [soft, setSoft] = useState<{ src: string; url: string } | null>(null);
  useEffect(() => {
    if (!src || made.has(src)) return;
    let live = true;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const url = soften(img);
      if (url === null) return;
      if (made.size > 40) made.clear();
      made.set(src, url);
      if (live) setSoft({ src, url });
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  if (!src) return null;
  return made.get(src) ?? (soft?.src === src ? soft.url : null);
}

/** The wash behind a person: from the first of these titles whose poster has some colour. */
export function useWash(films: Film[]): string | null {
  const [without, setWithout] = useState<string[]>([]);
  const film = films.slice(0, 4).find((f) => !without.includes(f.key));
  const art = useFilmPoster(film).data;
  const soft = useSoftPicture(art);
  // Not this one: the next (it leaves the list, so this ends).
  if (film && (art === null || soft === '')) setWithout([...without, film.key]);
  return soft || null;
}

/** How much colour a picture has (0 to 255): little in a grey one, and in one that is nearly black. */
function colour(c: CanvasRenderingContext2D, w: number, h: number): number {
  const { data } = c.getImageData(0, 0, w, h);
  let sum = 0;
  let seen = 0;
  // Every fourth point will do.
  for (let i = 0; i < data.length; i += 16) {
    sum += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
    seen++;
  }
  return sum / Math.max(1, seen);
}

function soften(img: HTMLImageElement): string | null {
  const w = 128;
  const h = Math.max(48, Math.min(192, Math.round((w * img.naturalHeight) / Math.max(1, img.naturalWidth))));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  if (!c) return null;
  try {
    c.filter = 'blur(11px) saturate(1.25)';
    // A little larger than the canvas, so the blur does not fade out at the edges.
    c.drawImage(img, -16, -16, w + 32, h + 32);
    if (colour(c, w, h) < 18) return '';
    return canvas.toDataURL('image/webp', 0.94);
  } catch {
    return null;
  }
}
