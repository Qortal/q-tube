import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  onRevImages,
  revImageKnown,
  revImageLoaded,
  revImageSrc,
  revPosterId,
  type Rev,
} from '../../lib/rev';

/** Quick tries first (about 25 s in all), then every 15 s, then every minute. */
const FAST_TRIES = 8;
const SLOW_AFTER = 300_000;
const GIVE_UP_AFTER = 900_000;

/**
 * A QDN picture of a Rev (its poster or drawing) once it loads. The node starts fetching on the
 * first ask and answers 404 until it has the file, so the picture is asked again: quickly at
 * first, then slowly for as long as it is wanted (never while the page is hidden), so a slow
 * node still fills it in. `slow` turns true when the quick tries are over, for a still
 * placeholder instead of a shimmer. A picture loaded anywhere shows everywhere at once.
 * Nothing is fetched unless `load` is set (a known picture still shows).
 */
export function useRevImage(
  name: string | null | undefined,
  identifier: string | null | undefined,
  load = true
): { src: string | null; slow: boolean } {
  const id = name && identifier ? identifier : null;
  const src = useSyncExternalStore(onRevImages, () =>
    id ? revImageKnown(id) : null
  );
  const [slowFor, setSlowFor] = useState<string | null>(null);
  const wanted = Boolean(id && load && !src);

  useEffect(() => {
    if (!wanted || !name || !id) return;
    const who = name;
    const key = id;
    // Time with the page hidden does not count towards giving up.
    let started = Date.now();
    let parkedAt = 0;
    let attempt = 0;
    let timer = 0;
    let dead = false;
    let parked = false;
    const img = new Image();
    img.decoding = 'async';
    const tryLoad = () => {
      if (dead || revImageKnown(key)) return;
      if (document.hidden) {
        parked = true;
        parkedAt = Date.now();
        return;
      }
      const url = revImageSrc(who, key, attempt);
      img.onload = () => {
        if (!dead) revImageLoaded(key, url);
      };
      img.onerror = () => {
        if (dead) return;
        attempt += 1;
        if (attempt === FAST_TRIES + 1) setSlowFor(key);
        const age = Date.now() - started;
        if (age > GIVE_UP_AFTER) {
          setSlowFor(key);
          return;
        }
        const wait =
          attempt <= FAST_TRIES
            ? 700 * attempt
            : age < SLOW_AFTER
              ? 15_000
              : 60_000;
        timer = window.setTimeout(tryLoad, wait);
      };
      img.src = url;
    };
    const onVisible = () => {
      if (!document.hidden && parked) {
        parked = false;
        started += Date.now() - parkedAt;
        tryLoad();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    tryLoad();
    return () => {
      dead = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
    };
  }, [wanted, name, id]);

  return { src, slow: !src && slowFor === id && id !== null };
}

/** A Rev's poster address once it loads (see useRevImage). */
export function useRevPoster(
  rev: Rev | null,
  load = true
): { src: string | null; slow: boolean } {
  return useRevImage(rev?.name, rev ? revPosterId(rev) : null, load);
}
