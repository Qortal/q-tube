import { Check, Clock, Keyboard, Link2, PictureInPicture2, Repeat } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { copyAndSay } from '../lib/clipboard';
import { duration } from '../lib/format';
import { videoLink } from '../lib/startAt';
import { toast } from '../lib/store';
import '../styles/player-menu.css';

// The page player's own menu (a right-click on the video, the keyboard's menu key or Shift+F10):
// Loop, the video's link, its link at this moment, picture in picture and the list of keys. Most
// visits never open it, and phones never do: it loads the first time it opens (QPlayer.tsx keeps
// whether it is open and what it was opened on).

/** Where it opened in the player, whether the keyboard opened it, and the moment it was opened at (its timed link). */
export interface PlayerMenuAt {
  x: number;
  y: number;
  keyboard: boolean;
  at: number;
}

export interface PlayerMenuProps {
  at: PlayerMenuAt;
  /** The player: the menu stays inside it. */
  box: RefObject<HTMLDivElement | null>;
  /** Set to the menu while it shows (the player's keys and presses leave it alone). */
  menuRef: RefObject<HTMLDivElement | null>;
  /** A press there closes the menu without also pausing or playing (the picture, the middle button). */
  isPicture: (t: Node) => boolean;
  /** The video playing, for its links. */
  video: { name: string; metadataId: string } | null;
  canLoop: boolean;
  looping: boolean;
  canPip: boolean;
  onLoop: () => void;
  onPip: () => void;
  onKeys: () => void;
  /** Closed; `back`: the keyboard goes on from the player (Escape, Tab, a choice made). */
  onClose: (back?: boolean) => void;
  /** A press on the picture closed it: the click that follows is not a pause. */
  onClosedOnPicture: () => void;
}

const clock = (s: number) => duration(Math.max(0, Math.floor(s))) || '0:00';

export default function PlayerMenu({ at, box, menuRef, isPicture, video, canLoop, looping, canPip, onLoop, onPip, onKeys, onClose, onClosedOnPicture }: PlayerMenuProps) {
  // Placed inside the player (it flips at the right and bottom edges). The keyboard's menu opens it
  // in the middle with its first item focused; a right-click's has the keys (↓ goes to the first).
  const [pos, setPos] = useState<{ left: number; top: number; max: number } | null>(null);
  useLayoutEffect(() => {
    const m = menuRef.current;
    const b = box.current;
    if (!m || !b) return setPos(null);
    const W = b.clientWidth;
    const H = b.clientHeight;
    const w = m.offsetWidth;
    const h = Math.min(m.scrollHeight, H - 16);
    const fit = (to: number, size: number, room: number) => Math.max(8, Math.min(to + size + 8 > room ? to - size : to, room - size - 8));
    setPos(at.keyboard ? { left: Math.max(8, (W - w) / 2), top: Math.max(8, (H - h) / 2), max: H - 16 } : { left: fit(at.x, w, W), top: fit(at.y, h, H), max: H - 16 });
  }, [at, box, menuRef]);
  const keyboard = at.keyboard;
  useEffect(() => {
    const m = menuRef.current;
    if (pos && m) (keyboard ? (m.querySelector<HTMLElement>('[role^="menuitem"]') ?? m) : m).focus({ preventScroll: true });
  }, [pos, keyboard, menuRef]);

  // A press anywhere else closes it (one on the picture does not also pause it); so do leaving the
  // window, a new size and full screen starting or ending.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && menuRef.current?.contains(t)) return;
      // A second right-click on the player: the player lets the browser's menu come.
      if (e.button === 2 && t && box.current?.contains(t)) return;
      if (t && isPicture(t)) onClosedOnPicture();
      onClose();
    };
    const close = () => onClose();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('fullscreenchange', close);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('fullscreenchange', close);
    };
  }, [box, menuRef, isPicture, onClose, onClosedOnPicture]);

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      return onClose(true);
    }
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i <= 0 ? items.length : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (next < 0 || !items.length) return;
    e.preventDefault();
    items[next].focus({ preventScroll: true });
  };
  /** A choice: the menu closes first, the keyboard goes back to the player. */
  const choose = (fn: () => void) => () => {
    onClose(true);
    fn();
  };
  const copyLink = (moment?: number) => {
    if (!video) return;
    copyAndSay(videoLink(video.name, video.metadataId, moment), () => {
      if (moment != null) toast.success(`Link at ${clock(moment)} copied`, 'It opens the video at this moment.');
      else toast.success('Link copied', 'Paste it in Q-Chat, a Q-App or a message.');
    });
  };

  return (
    <div
      ref={menuRef}
      className="qp-ctx"
      role="menu"
      aria-label="Video"
      tabIndex={-1}
      onKeyDown={onKey}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.max } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      {canLoop && (
        <button type="button" role="menuitemcheckbox" aria-checked={looping} tabIndex={-1} onClick={choose(onLoop)}>
          <Repeat />
          <span>Loop</span>
          {looping && <Check className="qp-ctx-check" />}
        </button>
      )}
      {video && (
        <>
          <button type="button" role="menuitem" tabIndex={-1} onClick={choose(() => copyLink())}>
            <Link2 />
            <span>Copy video link</span>
          </button>
          {at.at >= 1 && (
            <button type="button" role="menuitem" tabIndex={-1} onClick={choose(() => copyLink(at.at))}>
              <Clock />
              <span>Copy video link at {clock(at.at)}</span>
            </button>
          )}
        </>
      )}
      {canPip && (
        <button type="button" role="menuitem" tabIndex={-1} onClick={choose(onPip)}>
          <PictureInPicture2 />
          <span>Picture in picture</span>
        </button>
      )}
      <button type="button" role="menuitem" tabIndex={-1} onClick={choose(onKeys)}>
        <Keyboard />
        <span>Keyboard shortcuts</span>
        <kbd>?</kbd>
      </button>
    </div>
  );
}
