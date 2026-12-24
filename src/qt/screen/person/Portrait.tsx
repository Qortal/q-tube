import clsx from 'clsx';
import { useEffect, useRef, useState, type JSX } from 'react';
import { avatarFailed, useAvatarAddress, watchAvatar } from '../../lib/avatars';
import { initials } from '../../lib/format';
import { useHasPicture } from './pictures';
import '../../styles/screen-person.css';

/**
 * A person's picture, as in Subscreen: the picture of the Qortal name equal to their name. Until it
 * is there (it can come seconds later, from other nodes) and for people without one: their initials
 * on the look's own neutral tone, or over `art` (a soft picture from one of their films). Fills its
 * parent's width; `shape` is the frame. `eager`: the page's own portrait, loaded without first
 * asking whether there is one.
 */
export function Portrait({ name, shape, art, eager }: { name: string; shape: 'round' | 'tall'; art?: string | null; eager?: boolean }): JSX.Element {
  const box = useRef<HTMLSpanElement>(null);
  const has = useHasPicture(name);
  const address = useAvatarAddress(name);
  const src = (has ?? eager) ? address : null;
  const [loaded, setLoaded] = useState<string | null>(null);
  // There is one, but it did not load: it is brought from other nodes (lib/avatars.ts).
  useEffect(() => (has && address === null && box.current ? watchAvatar(name, box.current) : undefined), [has, address, name]);
  const shown = src !== null && loaded === src;
  return (
    <span ref={box} className={clsx('prs-portrait', `is-${shape}`, shown ? 'has-photo' : 'no-photo', src !== null && !shown && 'is-waiting')} aria-hidden="true">
      {!shown && (
        <>
          {art && <span className="prs-portrait-art" style={{ backgroundImage: `url("${art}")` }} />}
          <span className="prs-portrait-letters">{initials(name)}</span>
        </>
      )}
      {src !== null && <img key={src} src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} onLoad={() => setLoaded(src)} onError={() => avatarFailed(name, src)} />}
    </span>
  );
}
