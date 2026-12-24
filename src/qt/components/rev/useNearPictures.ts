// The pictures of the Revs a few quick taps or swipes away are loaded and decoded before their turn:
// however fast one follows the other, each turns in with its picture.
import { useEffect, useRef } from 'react';
import {
  revImageKnown,
  revImageLoaded,
  revImageSrc,
  revPosterId,
  type Rev,
} from '../../lib/rev';

/** They wait for the Rev on screen to come to rest (ms). */
const REST = 250;

export function useNearPictures(near: readonly Rev[]): void {
  /** Kept while they are near, so the page shows them at once. */
  const kept = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const pictures = kept.current;
      const wanted = new Set(near.map(revPosterId));
      for (const id of pictures.keys())
        if (!wanted.has(id)) pictures.delete(id);
      for (const rev of near) {
        const id = revPosterId(rev);
        if (pictures.has(id)) continue;
        const url = revImageKnown(id) ?? revImageSrc(rev.name, id, 0);
        const img = new Image();
        pictures.set(id, img);
        img.src = url;
        img.decode().then(
          () => revImageLoaded(id, url),
          // The node does not have it yet: asked for again at the next Rev.
          () => pictures.delete(id)
        );
      }
    }, REST);
    return () => window.clearTimeout(timer);
  }, [near]);
}
