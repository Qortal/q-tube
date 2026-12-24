// Home's Revs row can be put away (Hide Revs in its head, or Settings). Then the row under it is the
// first one, and its last card is this one: small pictures of people's newest Revs in one thumbnail.
// Pressing it, or Show Revs in that row's head, brings the Revs row back.
import clsx from 'clsx';
import { Clapperboard, Eye, EyeOff } from 'lucide-react';
import { useMemo } from 'react';
import { useRecentRevs, useRevs, type Rev } from '../../lib/rev';
import { mixOfRevs } from '../../lib/revMix';
import { pageScroll } from '../../lib/router';
import { scrollMotion } from '../../lib/motion';
import { toast, useSettings } from '../../lib/store';
import { useVisible } from '../VideoCard';
import { useRevPoster } from './useRevPoster';

function showRevs() {
  useSettings.getState().update({ homeRevs: true });
  // The row comes in at the very top.
  requestAnimationFrame(() => pageScroll()?.scrollTo({ top: 0, behavior: scrollMotion() }));
}

function hideRevs() {
  useSettings.getState().update({ homeRevs: false });
  toast.brief('Revs are hidden', 'Show Revs, at the end of the first row, brings them back');
}

export function HideRevsButton() {
  return (
    <button type="button" className="btn btn-sm btn-ghost rev-shelf-add rev-hide" onClick={hideRevs} aria-label="Hide Revs" title="Take the Revs row off Home">
      <EyeOff />
      <span>Hide Revs</span>
    </button>
  );
}

export function ShowRevsButton() {
  return (
    <button type="button" className="btn btn-sm btn-ghost rev-shelf-add" onClick={showRevs} title="Bring the Revs row back to the top of Home">
      <Eye />
      <span>Show Revs</span>
    </button>
  );
}

function Piece({ rev, load }: { rev?: Rev; load: boolean }) {
  return <i>{rev && <Picture rev={rev} load={load} />}</i>;
}

function Picture({ rev, load }: { rev: Rev; load: boolean }) {
  const { src } = useRevPoster(rev, load);
  return src ? <img src={src} alt="" decoding="async" draggable={false} /> : null;
}

export function ShowRevsCard() {
  const { revs, loaded } = useRecentRevs();
  const seen = useRevs((s) => s.seen);
  const [ref, visible] = useVisible<HTMLDivElement>('500px');
  const some = useMemo(() => mixOfRevs(revs, 12), [revs]);
  const fresh = revs.reduce((n, r) => n + (seen[r.identifier] ? 0 : 1), 0);
  if (loaded && !revs.length) return null;
  // Two rows of six stand as upright as Revs do; with a few of them, three big ones.
  const many = some.length > 3 || !loaded;
  return (
    <div ref={ref} className="shelf-item">
      <button type="button" className="vcard rev-reveal" onClick={showRevs}>
        <span className={clsx('vthumb rev-reveal-pics', !many && 'few')} aria-hidden="true">
          {Array.from({ length: many ? 12 : 3 }, (_, i) => (
            <Piece key={some[i]?.identifier ?? i} rev={some[i]} load={visible} />
          ))}
          <span className="rev-reveal-mark">
            <Eye />
            Show Revs
          </span>
        </span>
        <span className="vmeta">
          <span className="rev-reveal-icon" aria-hidden="true">
            <Clapperboard />
          </span>
          <span className="grow">
            <span className="vtitle">Show Revs</span>
            <span className="vsub">{fresh ? `${fresh} new this week` : 'Short videos from Torq'}</span>
          </span>
        </span>
      </button>
    </div>
  );
}
