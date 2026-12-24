// Who liked or Super Liked a video: the card beside the buttons, the counts and the amounts, the line
// under the buttons on phones, and the sheet it opens. What they show (LikersList.tsx) loads with
// their first opening.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { num } from '../lib/format';
import { loadLikersList, useLikerRows } from '../lib/likers';
import { useLikes } from '../lib/queries';
import { toast } from '../lib/store';
import type { VideoRefInput } from '../lib/types';
import type { LikersCardProps, LikersSheetProps } from './LikersList';
import { Avatar } from './ui';
import '../styles/likers.css';

type List = Awaited<ReturnType<typeof loadLikersList>>;
let loaded: List | null = null;

/**
 * The list's code. If it does not load (the node is away), nothing opens: passing over a like count
 * must not take the page down, as a failed React.lazy would.
 */
function useList(failed: () => void): List | null {
  const [list, setList] = useState(loaded);
  const latest = useRef(failed);
  useEffect(() => {
    latest.current = failed;
  });
  useEffect(() => {
    if (list) return;
    let here = true;
    loadLikersList().then(
      (m) => {
        loaded = m;
        if (here) setList(m);
      },
      () => here && latest.current(),
    );
    return () => {
      here = false;
    };
  }, [list]);
  return list;
}

/** The card of useLikersCard (lib/likers.ts), while it is open. */
export function LikersCard(props: LikersCardProps) {
  return props.card.open ? <OpenCard {...props} /> : null;
}

function OpenCard(props: LikersCardProps) {
  const list = useList(props.card.close);
  return list && <list.LikersCard {...props} />;
}

export function LikersSheet(props: LikersSheetProps) {
  const list = useList(() => {
    props.onClose();
    toast.error('Could not open the list', 'Is your node running? Reload Q-Tube to try again.');
  });
  return list && <list.LikersSheet {...props} />;
}

/** Touch screens (some Samsung phones say they can hover) and the phone layout. */
const touch = matchMedia('(hover: none), (pointer: coarse), (max-width: 760px)');
const onTouch = (cb: () => void) => {
  touch.addEventListener('change', cb);
  return () => touch.removeEventListener('change', cb);
};

/** Phones: "Liked by Tribal and 11 others" under the buttons. A tap shows everyone. */
export function LikersLine({ v }: { v: VideoRefInput }) {
  const shown = useSyncExternalStore(onTouch, () => touch.matches);
  const { data } = useLikes(shown ? v : null);
  const rows = useLikerRows(data?.likers);
  const [open, setOpen] = useState(false);
  // It opens up the page gently when it comes after the rest, and not at all when it was known.
  const [early] = useState(rows.length > 0);
  if (!shown || !rows.length) return null;
  const others = rows.length - 1;
  // With two of your names among them, "you and 3 others" would not add up.
  const you = rows[0].own && !rows[1]?.own;
  return (
    <>
      <button type="button" className="likers-line" data-late={!early || undefined} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="likers-faces" aria-hidden="true">
          {rows.slice(0, 3).map((r) => (
            <Avatar key={r.name} name={r.name} size={24} />
          ))}
        </span>
        <span className="likers-words">
          <span className="truncate">
            Liked by <b>{you ? 'you' : rows[0].name}</b>
          </span>
          {others > 0 && (
            <span>
              &nbsp;and {num(others)} {others === 1 ? 'other' : 'others'}
            </span>
          )}
        </span>
      </button>
      {open && <LikersSheet likers={data!.likers} onClose={() => setOpen(false)} />}
    </>
  );
}
