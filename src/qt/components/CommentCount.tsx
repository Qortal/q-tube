// "💬 5" beside the like count in a small list (drawn with an icon): how many comments the video has,
// as its Watch page counts them. It is counted only while it is on screen, from lists of the
// node's comments kept on this device (lib/commentIndex.ts), shows nothing at 0, and nothing when
// comments are turned off. With a mouse or the keyboard on it, or a finger held on it, the newest
// comments show in a card (CommentsCard.tsx, loaded with its first opening).
import { MessageSquare } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { commentIndexVersion, commentsNow, onCommentIndex, readComments, shownComments, videoComments, type VideoComments } from '../lib/commentIndex';
import { compact, num } from '../lib/format';
import { useHiddenKeys } from '../lib/hidden';
import { isHiddenName } from '../lib/hiddenNames.ts';
import { countPress, useHold, useLikersCard, type LikersCardControl } from '../lib/likers';
import { watchOnScreen } from '../lib/onScreen';
import { useSettings } from '../lib/store';
import type { QComment } from '../lib/types';
import '../styles/like-count.css';

/** The card's own code, fetched on the way to its first opening. */
const loadCard = () => import('./CommentsCard');
const warm = () => void loadCard().catch(() => undefined);
type Card = Awaited<ReturnType<typeof loadCard>>;
let loaded: Card | null = null;

/** How long the pointer or the focus rests on the count before the card opens. */
const WAIT = 300;

interface Video {
  name: string;
  metadataId: string;
  created?: number | null;
}

/** `sep` puts a "·" before it when nothing comes before it on its line (no like count). */
export function CommentCount({ v, sep }: { v: Video; sep?: boolean }) {
  const shown = useSettings((s) => s.showComments);
  return shown ? <Count v={v} sep={sep} /> : null;
}

function Count({ v, sep }: { v: Video; sep?: boolean }) {
  const { name, metadataId } = v;
  const created = v.created || null;
  const key = `${name}/${metadataId}/${created}`;
  const ref = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(false);
  const [found, setFound] = useState<VideoComments | null>(null);
  const thread = found?.key === key ? found : null;

  const version = useSyncExternalStore(onCommentIndex, commentIndexVersion);
  useEffect(() => watchOnScreen(ref.current!, setOn), []);
  useEffect(() => {
    if (!on || thread) return;
    let live = true;
    // A row that does not say when its video was published has it looked up: not one that only
    // rushes past. (Asked again when a failed lookup is due again.)
    const wait = setTimeout(
      () =>
        void videoComments({ name, metadataId, created }).then(
          (t) => live && t && setFound(t),
          () => undefined,
        ),
      created ? 0 : 150,
    );
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [on, thread, name, metadataId, created, version]);

  const items = useSyncExternalStore(onCommentIndex, () => (thread ? commentsNow(thread) : undefined));
  useEffect(() => {
    if (!on || !thread) return;
    // Rows that only rush past are not read.
    const gone = new AbortController();
    const t = setTimeout(() => void readComments(thread, gone.signal), 150);
    return () => {
      clearTimeout(t);
      gone.abort();
    };
  }, [on, thread, version]);

  const hide = useHiddenKeys();
  const comments = useMemo(() => items && shownComments(items, (n) => isHiddenName(hide, n)), [items, hide]);
  const count = comments?.count ?? 0;
  const card = useLikersCard(count > 0, { wait: WAIT, load: warm });
  const held = useHold(count > 0, card.show, warm);
  return (
    <span ref={ref} className="comment-count" data-sep={sep || undefined}>
      {count ? (
        <>
          <span
            className="comment-count-n"
            data-own-hold
            // The keyboard reaches it too: resting on it shows the newest comments, and Enter or Space
            // (or a screen reader's press) go into them.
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
            <MessageSquare aria-hidden />
            <span aria-hidden>{compact(count)}</span>
            <span className="sr-only">
              {num(count)} {count === 1 ? 'comment' : 'comments'}
            </span>
          </span>
          {card.open && <OpenCard card={card} v={v} count={count} newest={comments!.newest} />}
        </>
      ) : null}
    </span>
  );
}

export interface CommentsCardProps {
  card: LikersCardControl;
  v: Video;
  /** As the count says. */
  count: number;
  /** The newest first. */
  newest: QComment[];
}

/**
 * The card's code. If it does not load (the node is away), nothing opens: passing over a count must
 * not take the page down, as a failed React.lazy would.
 */
function OpenCard(props: CommentsCardProps) {
  const [mod, setMod] = useState(loaded);
  const { close } = props.card;
  useEffect(() => {
    if (mod) return;
    let here = true;
    loadCard().then(
      (m) => {
        loaded = m;
        if (here) setMod(m);
      },
      () => here && close(),
    );
    return () => {
      here = false;
    };
  }, [mod, close]);
  return mod && <mod.CommentsCard {...props} />;
}
