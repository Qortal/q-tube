import { toast } from './store';

/** How long the Clipboard API may take: a host can leave it unanswered, and nothing is copied then. */
const API_WAIT_MS = 1500;

/**
 * Copies `text` to the clipboard; true once it is there. The Clipboard API first; where the host
 * refuses it, leaves it unanswered or has none, the old way.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    let timer = 0;
    try {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('no answer')), API_WAIT_MS);
        }),
      ]);
      return true;
    } catch {
      // Refused or unanswered: the old way.
    } finally {
      window.clearTimeout(timer);
    }
  }
  return copyWithField(text);
}

/**
 * Copies `text`, then `copied` says so. When nothing could be copied, an error says that instead
 * and shows the text, to copy by hand.
 */
export function copyAndSay(text: string, copied: () => void, failed = 'Could not copy the link'): void {
  void copyText(text).then((ok) => (ok ? copied() : toast.error(failed, text)));
}

/**
 * The old way: the text selected in a hidden field and copied. The field is read-only, so a phone
 * shows no keyboard for it, and the focus goes back to what had it, so the keys go on from there.
 */
function copyWithField(text: string): boolean {
  const back = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '0';
  field.style.opacity = '0';
  document.body.appendChild(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus({ preventScroll: true });
  }
}
