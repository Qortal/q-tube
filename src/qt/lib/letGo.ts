// A <video> taken off the page goes on loading: the browser keeps its connection to the node until
// it clears the element away, and that can take minutes. On a slow or distant node it loads only
// a few videos and pictures at once, so a handful of those left over keep every later one waiting.
// So each is told to stop.
import { useEffect, type RefCallback } from 'react';

/** By then nobody listens to it: its last "pause" and "timeupdate" are not the viewer's doing. */
const SOON_MS = 50;

/** Stops a video that has left the page from loading (one that only moved in it goes on). */
export function letGo(v: HTMLVideoElement): void {
  window.setTimeout(() => {
    if (v.isConnected) return;
    // Still in the floating window until the next video takes it over: it plays on there.
    if (v === document.pictureInPictureElement) {
      v.addEventListener('leavepictureinpicture', () => letGo(v), {
        once: true,
      });
      return;
    }
    v.removeAttribute('src');
    v.load();
  }, SOON_MS);
}

/** As a <video>'s ref: it stops loading once it is gone. */
export const letGoRef: RefCallback<HTMLVideoElement> = (v) =>
  v ? () => letGo(v) : undefined;

/** The same for a video kept in a state. */
export function useLetGo(video: HTMLVideoElement | null): void {
  useEffect(() => (video ? () => letGo(video) : undefined), [video]);
}
