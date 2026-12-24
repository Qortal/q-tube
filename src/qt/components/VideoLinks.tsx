import { Globe } from 'lucide-react';
import { useMemo } from 'react';
import qortalLogo from '../../assets/img/qortal-logo-64.webp';
import { footerLinks, linkLabel } from '../lib/videoLinks';
import { openWebLink } from './WebLink';

/** Buttons shown at most: the last ones, where Q-Tube writes its "Link:" line. */
const SHOWN = 4;

/**
 * The links at the end of a video's description (its "Link:" line, LinQ's app line) as buttons
 * above it, seen without opening the description. LinQ's "Source:" web page is left out: More →
 * "Copy the original link" has it.
 */
export function VideoLinks({ text }: { text: string }) {
  const links = useMemo(() => footerLinks(text).filter((l) => !(l.kind === 'web' && l.label?.toLowerCase() === 'source')).slice(-SHOWN), [text]);
  if (!links.length) return null;
  return (
    <div className="desc-links">
      {links.map((l) => (
        <button key={l.url} type="button" className="chip desc-link" title={l.url} onClick={() => openWebLink(l.url)}>
          {l.kind === 'qortal' ? <img className="cat-logo" src={qortalLogo} alt="" aria-hidden draggable={false} /> : <Globe aria-hidden />}
          <span className="truncate">{linkLabel(l)}</span>
        </button>
      ))}
    </div>
  );
}
