// "👍 12" for a video in a small list (drawn with an icon), where other apps show views. It looks
// its likes up only while it is on screen, shows nothing at 0, and counts as the Watch page does.
// With a mouse or the keyboard on it, or a finger held on it, it says who they are (Likers.tsx).
import { ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { compact, num } from '../lib/format';
import { likeIndexVersion, likersNow, onLikeIndex, readLikes } from '../lib/likeIndex';
import { countPress, useHold, useLikersCard } from '../lib/likers';
import { watchOnScreen } from '../lib/onScreen';
import { likeIdentifier } from '../lib/service';
import { LikersCard } from './Likers';
import '../styles/like-count.css';

/**
 * Where the video's likes can be. Which of the two kinds of identifier a video uses depends on when
 * it was published; the rows of the Library do not know that, so there the newer kind is looked up
 * first, then the older one.
 */
async function identifiersOf(name: string, metadataId: string, created: number | null): Promise<string[]> {
  const id = await likeIdentifier({ name, metadataId, created });
  return created ? [id] : [id, await likeIdentifier({ name, metadataId, created: 0 })];
}

/** `sep` puts a "·" before it, for use after a date. */
export function LikeCount({ v, sep }: { v: { name: string; metadataId: string; created?: number | null }; sep?: boolean }) {
  const { name, metadataId } = v;
  const created = v.created || null;
  const key = `${name}/${metadataId}/${created}`;
  const ref = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(false);
  const [found, setFound] = useState<{ key: string; ids: string[] } | null>(null);
  const ids = found?.key === key ? found.ids : null;

  useEffect(() => watchOnScreen(ref.current!, setOn), []);
  useEffect(() => {
    if (!on || ids) return;
    let live = true;
    void identifiersOf(name, metadataId, created).then((list) => live && setFound({ key, ids: list }));
    return () => {
      live = false;
    };
  }, [on, ids, key, name, metadataId, created]);

  const version = useSyncExternalStore(onLikeIndex, likeIndexVersion);
  const likers = useSyncExternalStore(onLikeIndex, () => (ids ? likersNow(ids, created) : undefined));
  const likes = likers?.length;
  useEffect(() => {
    if (!on || !ids) return;
    // Rows that only rush past are not read.
    const gone = new AbortController();
    const t = setTimeout(() => void readLikes(ids, created, gone.signal), 150);
    return () => {
      clearTimeout(t);
      gone.abort();
    };
  }, [on, ids, created, version]);

  const card = useLikersCard(Boolean(likes));
  const held = useHold(Boolean(likes), card.show);
  return (
    <span ref={ref} className="like-count" data-sep={sep || undefined}>
      {likes ? (
        <>
          <span
            className="like-count-n"
            data-own-hold
            // The keyboard reaches it too: resting on it shows who liked, and Enter or Space (or a
            // screen reader's press) go into the list.
            tabIndex={0}
            role="button"
            aria-expanded={card.open}
            {...card.anchorProps}
            {...held}
            {...countPress(card)}
            onPointerDown={(e) => {
              card.anchorProps.onPointerDown(e);
              held.onPointerDown(e);
            }}
          >
            <ThumbsUp aria-hidden />
            <span aria-hidden>{compact(likes)}</span>
            <span className="sr-only">
              {num(likes)} {likes === 1 ? 'like' : 'likes'}
            </span>
          </span>
          <LikersCard card={card} likers={likers} />
        </>
      ) : null}
    </span>
  );
}
