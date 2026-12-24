import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  closeQuickRev,
  closeRevViewer,
  useQuickRev,
  useRevViewer,
} from '../../lib/rev';
import { REV_PENDING_KEY } from '../../lib/revPendingKey';
import { useRoute } from '../../lib/router';

const RevViewer = lazy(() => import('./RevViewer'));
const QuickRev = lazy(() => import('./QuickRev'));
const RevSummaryHost = lazy(() =>
  import('./RevSocialBits').then((m) => ({ default: m.RevSummaryHost }))
);

/** Likes or reactions given while watching wait on this device (lib/revPending.ts). */
function somethingWaits(): boolean {
  try {
    const v = localStorage.getItem(REV_PENDING_KEY);
    return Boolean(v && v !== '{}');
  } catch {
    return false;
  }
}

/**
 * The Rev viewer and the Quick Rev composer, loaded the first time they open. Both close when the
 * page changes under them (a link in a Rev, a link from a notification), so Back is never spent
 * on a page hidden behind them. A Rev being posted, or
 * one not posted yet, keeps its composer open.
 * Back (Qortal Hub's, GO's or the browser's) closes the viewer first, as it closes a menu, and the
 * page under it stays: the viewer is a layer of its own (RevViewer.tsx).
 * "From watching Revs" (saving the likes and reactions given while watching) loads once the
 * viewer has opened, or when some wait (from before, or given in another tab).
 */
export function RevHost() {
  const open = useRevViewer((s) => s.open);
  const seq = useRevViewer((s) => s.seq);
  const composing = useQuickRev((s) => s.open);
  const [social, setSocial] = useState(somethingWaits);
  if (open && !social) setSocial(true);
  // Some given in another tab of Q-Tube: the Revs row shows them waiting, and they can be saved here.
  useEffect(() => {
    if (social) return;
    const onStorage = (e: StorageEvent) => {
      if ((e.key === REV_PENDING_KEY || e.key === null) && somethingWaits())
        setSocial(true);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [social]);
  const { path } = useRoute();
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    if (useRevViewer.getState().open) closeRevViewer();
    const q = useQuickRev.getState();
    if (q.open && !q.posting && !q.holding) closeQuickRev();
  }, [path]);
  return (
    <>
      <Suspense fallback={null}>
        {open && <RevViewer key={seq} />}
        {composing && <QuickRev />}
      </Suspense>
      {social && (
        <Suspense fallback={null}>
          <RevSummaryHost />
        </Suspense>
      )}
    </>
  );
}
