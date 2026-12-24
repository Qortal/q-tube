import { APP_NAME, inThisApp, Q_TUBE } from '../lib/appName';
import { copyAndSay } from '../lib/clipboard';
import { hasQortal, HOST, qr } from '../lib/core';
import { seekActive } from '../lib/playerBus';
import { usePlayerHost } from '../lib/playerHost';
import { videoAt } from '../lib/startAt';
import { isHubDecline, toast } from '../lib/store';

/** The host opened a group link itself: its refusals are on purpose (a join already open), not age. */
let groupLinksOpen = false;
/** When a qortal:// link was last handed to the host to open in a tab of its own (0: none). */
let tabOpenedAt = 0;
/** The host is opening a tab for a link, so Q-Tube's own tab is being left (once; within 4 s). */
export function tabOpenedLately(): boolean {
  const lately = tabOpenedAt > 0 && performance.now() - tabOpenedAt < 4000;
  tabOpenedAt = 0;
  return lately;
}
const GROUP_LINK = /^qortal:\/\/use-group\//i;

const bare = (id: string) => id.replace(/_metadata$/, '');
/**
 * A link with a moment (t=) to the video playing on this watch page: the player goes there, and no
 * second tab of the app opens for it. False for any other link.
 */
function atThisVideo(url: string): boolean {
  const v = videoAt(url);
  if (!v || v.at == null || ![Q_TUBE, APP_NAME].some((a) => a.toLowerCase() === v.app.toLowerCase())) return false;
  const { place, session } = usePlayerHost.getState();
  const now = session?.item;
  if (place !== 'page' || !now?.metadataId || now.name.toLowerCase() !== v.name.toLowerCase() || bare(now.metadataId) !== bare(v.id)) return false;
  return seekActive(v.at);
}

/**
 * qortal:// links open in a Hub tab. Web links are copied instead: Hub's sandbox
 * blocks them, so the user pastes the link into a browser.
 */
export function openWebLink(url: string): void {
  if (/^qortal:\/\//i.test(url)) {
    if (atThisVideo(url)) return;
    if (hasQortal()) {
      // Older Hub and GO versions open only a lowercase "qortal://".
      const link = inThisApp(url.replace(/^qortal:\/\//i, 'qortal://'));
      tabOpenedAt = performance.now();
      void qr({ action: 'OPEN_NEW_TAB', qortalLink: link })
        .then(() => {
          if (GROUP_LINK.test(link)) groupLinksOpen = true;
        })
        .catch(async () => {
          tabOpenedAt = 0;
          // Those versions can't open a group link as a tab, but they can ask to join the group.
          const join = /^qortal:\/\/use-group\/action-join\/groupid-(\d+)\/?$/i.exec(link);
          if (join && !groupLinksOpen)
            try {
              await qr({ action: 'JOIN_GROUP', groupId: Number(join[1]) });
              return;
            } catch (err) {
              if (isHubDecline(err)) return;
            }
          copyAndSay(url, () => toast.info('Link copied', `Paste it into ${HOST}’s address bar.`));
        });
      return;
    }
  } else if (!hasQortal()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  copyAndSay(url, () => toast.info('Link copied', `${HOST} can’t open web pages. Paste it into your browser.`));
}

export function WebLink({ href, text }: { href: string; text: string }) {
  return (
    <a
      href={href}
      rel="noopener noreferrer nofollow"
      title={/^qortal:\/\//i.test(href) ? 'Open in Qortal' : 'Copy this link'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openWebLink(href);
      }}
    >
      {text}
    </a>
  );
}
