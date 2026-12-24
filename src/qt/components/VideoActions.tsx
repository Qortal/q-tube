// The actions of one listed video, opened by a long press, a right-click or the ContextMenu key
// (lib/longPress.ts): Save for later, Copy link, Download video, Download sound, on a Rev also Like
// and Reply, and on Continue watching's cards Remove from Continue watching. A sheet from the
// bottom on phones, a popover at the pointer on computers. Loaded on first use; it renders in a
// small React root of its own, so nothing in the page's tree changes until then.
// Loaded on demand and opened through showVideoActions, so its components are never hot-reloaded alone.
/* eslint-disable react-refresh/only-export-components */
import { QueryClientProvider } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, Clock, Film, Heart, Link2, ListPlus, MessageCircle, Music, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';
import { bytes, duration } from '../lib/format';
import { hostTop } from '../lib/hostBars';
import { REV_REPLY_EVENT, type VideoActionsRequest } from '../lib/longPress';
import { queryClient, useActiveName, useCard, usePoster } from '../lib/queries';
import { askRevReplies, clock, revAgo, revPosterId } from '../lib/rev';
import { useRevLike, useRevLikes } from '../lib/revQueries';
import { useRoute } from '../lib/router';
import { prettyTitle, titleHint } from '../lib/service';
import { errorText, useLayer } from '../lib/store';
import { containerOf, copyLink, download, resolveItem, soundUnavailable, useFileInfo, useSaveForLater, type ActionItem, type FileInfo } from '../lib/videoActions';
import { SaveMenuLazy } from './playlist/lazy';
import type { SaveTarget } from './playlist/SaveMenu';
import { useRevImage } from './rev/useRevPoster';
import { useLayerRoot } from './ui';
import '../styles/video-actions.css';

const PHONE = '(max-width: 760px)';
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

const useOpen = create<{ req: VideoActionsRequest | null; n: number }>(() => ({ req: null, n: 0 }));

let mounted = false;
/** Show the actions for a pressed item (called by lib/longPress.ts). */
export function showVideoActions(req: VideoActionsRequest): void {
  if (!mounted) {
    mounted = true;
    const host = document.createElement('div');
    host.className = 'va-root';
    document.body.appendChild(host);
    createRoot(host).render(
      <QueryClientProvider client={queryClient}>
        <Layer />
      </QueryClientProvider>,
    );
  }
  useOpen.setState((s) => ({ req, n: s.n + 1 }));
}

function Layer() {
  const req = useOpen((s) => s.req);
  const n = useOpen((s) => s.n);
  const close = useCallback(() => useOpen.setState({ req: null }), []);
  // "Save to…" for the video pressed. A page change closes it: this layer is in no page, so nothing else would.
  const { nav } = useRoute();
  const [save, setSave] = useState<{ video: SaveTarget; anchor: HTMLElement; nav: number } | null>(null);
  const openSave = (video: SaveTarget) => {
    if (req) setSave({ video, anchor: req.el, nav });
    close();
  };
  return (
    <>
      {req && <Actions key={n} req={req} onClose={close} onSave={openSave} />}
      {save && save.nav === nav && <SaveMenuLazy video={save.video} anchor={save.anchor} onClose={() => setSave(null)} />}
    </>
  );
}

/**
 * Drops the click that the press now going down ends in, so a press beside the popover only closes
 * it: in a list, what lies under it is nearly always another video. Off again at the next press,
 * when no click came of this one; the keyboard's clicks (no click count) pass.
 */
function dropClick() {
  const stop = () => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerdown', stop, true);
  };
  const onClick = (e: MouseEvent) => {
    if (!e.detail) return;
    stop();
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerdown', stop, true);
}

/** Where focus goes back to: the item itself, or the first thing in it that takes focus. */
function focusTarget(el: HTMLElement): HTMLElement | null {
  if (!el.isConnected) return null;
  return el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE);
}

/** The day of the <time> in the pressed item (a card's date: components/Ago.tsx), as "Mar 12, 2026"; '' for none. */
function dayOf(el: HTMLElement): string {
  const t = Date.parse(el.querySelector('time[datetime]')?.getAttribute('datetime') ?? '');
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

/** The header: picture, title, channel and length (from the cards' own caches), and the card's date (`day`). */
function useHead(item: ActionItem, info: FileInfo | null, day: string) {
  const video = item.kind === 'video';
  const metadataId = video ? item.metadataId : '';
  const card = useCard(item.name, metadataId, video).data;
  const poster = usePoster(item.name, metadataId, video).data;
  const revPicture = useRevImage(item.name, video ? null : revPosterId(item), !video).src;
  if (item.kind === 'video') {
    const length = card?.duration ? duration(card.duration) : '';
    return {
      title: info?.title || card?.title || titleHint(item.name, item.metadataId) || prettyTitle(item.metadataId),
      sub: [item.name, length, day].filter(Boolean).join(' · '),
      picture: poster ?? null,
      portrait: false,
    };
  }
  const ago = item.rev ? revAgo(item.rev.created) : '';
  return {
    title: `Rev by ${item.name}`,
    sub: item.rev ? `${clock(item.rev.durationMs)} · ${ago === 'now' ? 'just now' : `${ago} ago`}` : item.name,
    picture: revPicture,
    portrait: true,
  };
}

interface Entry {
  key: string;
  icon: ReactNode;
  label: string;
  note?: string;
  disabled?: boolean;
  on?: boolean;
  run: () => void;
}

function Actions({ req, onClose, onSave }: { req: VideoActionsRequest; onClose: () => void; onSave: (video: SaveTarget) => void }) {
  const item = useMemo(() => resolveItem(req.target), [req.target]);
  const [sheet] = useState(() => window.matchMedia(PHONE).matches);
  const titleId = useId();
  const noteId = useId();
  const box = useRef<HTMLDivElement>(null);
  const root = useLayerRoot();
  const file = useFileInfo(item);
  const [day] = useState(() => dayOf(req.el));
  const head = useHead(item, file.info, day);
  const later = useSaveForLater(item);
  const rev = item.kind === 'rev' ? (item.rev ?? item) : null;
  const me = useActiveName();
  const likes = useRevLikes(rev, true);
  const like = useRevLike(rev);
  // A card of Continue watching (a row or its page): its X is offered here too, and does the same.
  const [removeBtn] = useState(() => (req.el.closest('[data-continue]') ? (req.el.closest('.removable')?.querySelector<HTMLButtonElement>(':scope > .remove-btn') ?? null) : null));

  // Escape closes it (the top layer first), and so does a page change.
  useLayer(true, onClose);
  const { nav } = useRoute();
  const [navAt] = useState(nav);
  useEffect(() => {
    if (nav !== navAt) onClose();
  }, [nav, navAt, onClose]);

  // Focus goes to the first action, and once closed back to the item (or, when the item has left
  // the page, to what had the focus before), unless it moved on elsewhere. After a long press it
  // goes to the sheet itself and nowhere afterwards: the browser would draw its focus outline
  // around the first action and then the card, as if they were chosen.
  const touch = req.via === 'touch';
  useEffect(() => {
    const el = box.current;
    const before = document.activeElement;
    const raf = requestAnimationFrame(() => (touch ? el : el?.querySelector<HTMLElement>('[role="menuitem"]'))?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(raf);
      const now = document.activeElement;
      if (touch || (now && now !== document.body && now.isConnected && !el?.contains(now))) return;
      (focusTarget(req.el) ?? (before instanceof HTMLElement ? before : null))?.focus({ preventScroll: true });
    };
  }, [req.el, touch]);

  // The popover: at the pointer (or the item's corner), inside the window. Placed before it
  // paints, again when its size changes (the details arrive), and with the item when the page
  // scrolls; it stays where it is when the item leaves the page (a list that refreshed, search
  // suggestions that closed). It closes once the item has left the screen, on a press elsewhere,
  // a resize or when the window loses focus.
  useLayoutEffect(() => {
    const el = box.current;
    if (sheet || !el) return;
    const start = req.el.getBoundingClientRect();
    const dx = req.x - start.left;
    const dy = req.y - start.top;
    let { x, y } = req;
    const place = () => {
      const a = req.el.getBoundingClientRect();
      if (a.width || a.height) {
        x = a.left + dx;
        y = a.top + dy;
      }
      // Its layout size: it is scaled while it pops in.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = x + w > vw - 8 ? x - w : x;
      const top = y + h > vh - 8 ? y - h : y;
      el.style.left = `${Math.round(Math.max(8, Math.min(left, vw - w - 8)))}px`;
      el.style.top = `${Math.round(Math.max(8 + hostTop(), Math.min(top, vh - h - 8)))}px`;
    };
    place();
    let raf = 0;
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = req.el.getBoundingClientRect();
        if (!req.el.isConnected || a.bottom < 0 || a.top > window.innerHeight || a.right < 0 || a.left > window.innerWidth) onClose();
        else place();
      });
    };
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      // Not for a right-click: on another video that opens its actions.
      if (e.button === 0) dropClick();
      onClose();
    };
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    ro?.observe(el);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [sheet, req, onClose]);

  const info = file.info;
  const waiting = file.loading ? 'Reading the video’s details…' : !info ? errorText(file.error) || 'Its details are not available right now.' : undefined;
  const soundWhy = info ? soundUnavailable(info.mimeType) : null;
  const entries: Entry[] = [];
  if (removeBtn)
    entries.push({
      key: 'continue',
      icon: <X />,
      label: 'Remove from Continue watching',
      run: () => {
        onClose();
        if (removeBtn.isConnected) removeBtn.click();
      },
    });
  if (rev && !likes.own)
    entries.push({
      key: 'like',
      icon: <Heart className={likes.liked ? 'va-liked' : undefined} />,
      label: likes.liked ? 'Unlike' : 'Like',
      // Until it is known, a like could be one on top of another.
      disabled: Boolean(me) && (!likes.known || likes.saving),
      run: () => {
        onClose();
        like.mutate(!likes.liked);
      },
    });
  if (rev && me)
    entries.push({
      key: 'reply',
      icon: <MessageCircle />,
      label: 'Reply',
      run: () => {
        onClose();
        const ask = new CustomEvent(REV_REPLY_EVENT, { bubbles: true, cancelable: true, detail: rev.identifier });
        if (!req.el.dispatchEvent(ask)) return;
        askRevReplies(rev.identifier, undefined, true);
        req.el.click();
      },
    });
  if (item.kind === 'video') {
    entries.push({
      key: 'later',
      icon: later.saved ? <Check /> : <Clock />,
      label: later.saved ? 'Remove from Saved' : 'Save for later',
      on: later.saved,
      disabled: !later.ready,
      run: () => {
        later.toggle(head.title, info?.created);
        onClose();
      },
    });
    entries.push({
      key: 'playlist',
      icon: <ListPlus />,
      label: 'Save to playlist…',
      run: () => onSave({ name: item.name, identifier: item.identifier, metadataId: item.metadataId, title: head.title, created: info?.created }),
    });
  }
  entries.push({
    key: 'link',
    icon: <Link2 />,
    label: 'Copy link',
    run: () => {
      onClose();
      copyLink(item);
    },
  });
  entries.push({
    key: 'video',
    icon: <Film />,
    label: info ? `Download video (${containerOf(info.mimeType)})` : 'Download video',
    note: waiting ?? (info?.size ? bytes(info.size) : undefined),
    disabled: !info,
    run: () => {
      onClose();
      void download(item, 'video', info);
    },
  });
  entries.push({
    key: 'audio',
    icon: <Music />,
    label: 'Download sound (M4A)',
    note: waiting ?? soundWhy ?? undefined,
    disabled: !info || Boolean(soundWhy),
    run: () => {
      onClose();
      void download(item, 'audio', info);
    },
  });

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keys pressed here are not the player's (Space, f, m: it listens on the window). Escape goes on to the layers.
    if (e.key !== 'Escape') e.stopPropagation();
    const items = Array.from(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const back = (i <= 0 ? items.length : i) - 1;
    const fwd = (i + 1) % items.length;
    const next = e.key === 'ArrowDown' ? fwd : e.key === 'ArrowUp' ? back : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'Tab' ? (e.shiftKey ? back : fwd) : -1;
    if (next < 0) return;
    e.preventDefault();
    items[next].focus({ preventScroll: true });
  };

  const body = (
    <div
      ref={box}
      className={sheet ? 'va-sheet' : 'va-pop'}
      role="dialog"
      tabIndex={-1}
      aria-modal={sheet || undefined}
      aria-labelledby={titleId}
      data-video-actions=""
      onKeyDown={onKeyDown}
    >
      {sheet && <div className="va-grip" aria-hidden="true" />}
      <div className="va-head">
        <div className={clsx('va-thumb', head.portrait && 'portrait')}>{head.picture ? <img src={head.picture} alt="" draggable={false} /> : <Film aria-hidden="true" />}</div>
        <div className="va-head-text">
          <div id={titleId} className="va-title clamp-2">
            {head.title}
          </div>
          <div className="va-sub truncate">{head.sub}</div>
        </div>
      </div>
      <div className="va-list" role="menu" aria-labelledby={titleId}>
        {entries.map((x) => (
          <button
            key={x.key}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={clsx('va-item', x.on && 'on')}
            data-action={x.key}
            aria-disabled={x.disabled || undefined}
            aria-describedby={x.note ? `${noteId}-${x.key}` : undefined}
            onClick={() => !x.disabled && x.run()}
          >
            {x.icon}
            <span className="va-label">
              <span>{x.label}</span>
              {x.note && (
                <span id={`${noteId}-${x.key}`} className="va-note">
                  {x.note}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  return createPortal(
    sheet ? (
      <div
        className="va-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {body}
      </div>
    ) : (
      body
    ),
    root,
  );
}
