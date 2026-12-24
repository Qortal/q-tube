import { useEffect, useState } from 'react';
import { loadRevDoc, peekRevDoc, type Rev, type RevDoc } from '../../lib/rev';

/**
 * A Rev's document, at once when it was read before (undefined: on its way, or not asked for;
 * null: it cannot be had).
 */
export function useRevDoc(
  rev: Rev | null,
  load = true
): RevDoc | null | undefined {
  const [got, setGot] = useState<{ id: string; doc: RevDoc | null } | null>(
    null
  );
  const known = rev ? peekRevDoc(rev) : undefined;
  const wanted = Boolean(rev && load && !known);
  useEffect(() => {
    if (!rev || !wanted) return;
    let dead = false;
    void loadRevDoc(rev).then((doc) => {
      if (!dead) setGot({ id: rev.identifier, doc });
    });
    return () => {
      dead = true;
    };
  }, [rev, wanted]);
  if (known) return known;
  return got && got.id === rev?.identifier ? got.doc : undefined;
}
