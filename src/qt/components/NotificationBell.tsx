// The bell in the top bar: how many notifications are new, a download going on, and the way to
// them: a short list under it (NotifyPanel), with See all for the Notifications page. Downloads
// show without a name or with the other notifications off. On the Notifications page it does nothing.
import { Bell } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { anyKindOn, useUnread } from '../lib/notify';
import { useSession } from '../lib/queries';
import { useRoute } from '../lib/router';
import { useSaveBadge } from '../lib/saveNotes';
import { useSettings } from '../lib/store';
import { NotifyPanel } from './NotifyPanel';

export function NotificationBell() {
  const session = useSession();
  const on = useSettings(anyKindOn);
  const notes = Boolean((session?.names.length || session?.namesUnread) && on);
  const unread = useUnread();
  const saves = useSaveBadge();
  const { path, nav } = useRoute();
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const [open, setOpen] = useState(false);
  // A page change closes the list, and so does the bell going away.
  const [navSeen, setNavSeen] = useState(nav);
  const shown = notes || saves.any;
  if (nav !== navSeen) {
    setNavSeen(nav);
    if (open) setOpen(false);
  } else if (open && !shown) setOpen(false);
  if (!shown) return null;
  const here = path === '/notifications';
  const count = (notes ? unread : 0) + saves.unseen;
  const going = saves.running > 1 ? `${saves.running} downloads going on` : saves.running ? 'a download going on' : '';
  const label = ['Notifications', count ? `${count} unread` : '', going].filter(Boolean).join(', ');
  return (
    <>
      <button
        ref={bell}
        className="icon-btn notify-bell"
        aria-label={label}
        aria-current={here ? 'page' : undefined}
        aria-haspopup={here ? undefined : 'dialog'}
        aria-expanded={here ? undefined : open}
        aria-controls={open ? panel : undefined}
        // Not over the open list.
        data-tip={open ? undefined : 'Notifications'}
        onClick={() => !here && setOpen((v) => !v)}
      >
        <Bell />
        {saves.running > 0 && (
          <span
            className={saves.progress == null ? 'notify-saving spin' : 'notify-saving'}
            style={saves.progress == null ? undefined : { ['--p' as string]: `${Math.round(saves.progress * 100)}%` }}
            aria-hidden="true"
          />
        )}
        {count > 0 && (
          <span className="notify-badge tabular" aria-hidden="true">
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>
      {open && <NotifyPanel id={panel} bell={bell} notes={notes} unread={notes ? unread : 0} onClose={() => setOpen(false)} />}
    </>
  );
}
