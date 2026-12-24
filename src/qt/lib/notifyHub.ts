// Qortal Hub (2.0 and later) and Qortal GO can show Q-Tube's notifications while it is closed: Hub
// watches the network for what Q-Tube tells it (comments and replies to the account's names,
// comments that mention them, and Super Likes for them) and shows them on the computer or phone.
// Asking whether Q-Tube may (NOTIFICATION_HAS_PERMISSION) never shows anything; an older Hub does
// not answer at all, so it is asked with a short timeout. Loaded only when Settings opens or the
// setting is on.
import { APP_NAME } from './appName';
import {
  HUB_IDS,
  hubIdOf,
  hubItems,
  type KindsOn,
  type Note,
} from './notifyRules.ts';

type Ask = (req: Record<string, unknown>, ms: number) => Promise<unknown>;

/** qortalRequest with a timeout; null outside Hub and GO. */
function asker(): Ask | null {
  if (typeof qortalRequestWithTimeout === 'function')
    return (req, ms) => qortalRequestWithTimeout(req as never, ms);
  const fn =
    typeof qortalRequest === 'function'
      ? qortalRequest
      : (
          window as unknown as {
            qortalRequest?: (r: unknown) => Promise<unknown>;
          }
        ).qortalRequest;
  if (typeof fn !== 'function') return null;
  return (req, ms) =>
    new Promise((resolve, reject) => {
      const t = window.setTimeout(
        () => reject(new Error('The request timed out')),
        ms
      );
      Promise.resolve(fn(req as never)).then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        }
      );
    });
}

/** An answer that is an error (some hosts answer one instead of failing). */
const isError = (a: unknown) =>
  Boolean(
    a &&
    typeof a === 'object' &&
    'error' in a &&
    (a as { error?: unknown }).error
  );

async function call(
  req: Record<string, unknown>,
  ms: number
): Promise<unknown> {
  const ask = asker();
  if (!ask)
    throw new Error('Open Q-Tube in Qortal Hub or Qortal GO to do this.');
  const a = await ask(req, ms);
  // The same shape as a refusal: store.ts's isHubDecline and errorText read it.
  if (isError(a)) throw a;
  return a;
}

export interface HubSupport {
  /** The host has notifications for Q-Apps. */
  supported: boolean;
  /** Q-Tube may show them (the person allowed it). */
  allowed: boolean;
}
let support: Promise<HubSupport> | null = null;

/** Once per visit; never prompts. */
export function hubSupport(): Promise<HubSupport> {
  return (support ??= (async () => {
    const ask = asker();
    if (!ask) return { supported: false, allowed: false };
    try {
      const a = await ask({ action: 'NOTIFICATION_HAS_PERMISSION' }, 4000);
      return typeof a === 'boolean'
        ? { supported: true, allowed: a }
        : { supported: false, allowed: false };
    } catch {
      return { supported: false, allowed: false };
    }
  })());
}

/** Given in this tab: not asked again. */
let granted = false;
/** Hub needs the permission asked for once per tab before it takes subscriptions (it shows nothing once given). */
async function permission(): Promise<boolean> {
  if (granted) return true;
  const a = await call({ action: 'NOTIFICATION_PERMISSION' }, 75_000);
  granted = a === true;
  return granted;
}

async function subscribe(names: string[], on: KindsOn): Promise<void> {
  const items = hubItems(names, on, APP_NAME);
  if (items.length)
    await call({ action: 'NOTIFICATION_ADD', notifications: items }, 20_000);
  const off = HUB_IDS.filter(
    (id) => !items.some((i) => i.notificationId === id)
  );
  if (off.length)
    await call(
      { action: 'NOTIFICATION_REMOVE', notificationIds: off },
      20_000
    ).catch(() => undefined);
}

/** Asks the person (the first time only). False: they said no. What Hub watches follows from the setting (hubSync). */
export async function hubTurnOn(): Promise<boolean> {
  if (!(await permission())) return false;
  support = Promise.resolve({ supported: true, allowed: true });
  return true;
}

export async function hubTurnOff(): Promise<void> {
  // Turned on again later: asked again (Hub's answer is remembered, so it shows nothing).
  granted = false;
  await call(
    { action: 'NOTIFICATION_REMOVE', notificationIds: [...HUB_IDS] },
    20_000
  );
}

/** Keeps Hub's watch in step with the names and kinds. Nothing when it was not allowed: no prompt. */
export async function hubSync(names: string[], on: KindsOn): Promise<void> {
  const s = await hubSupport();
  if (!s.supported || !s.allowed) return;
  if (await permission().catch(() => false)) await subscribe(names, on);
}

/** These were seen here: Hub does not show them again. */
export async function hubSeen(notes: Note[]): Promise<void> {
  const ids = notes.flatMap((n) => {
    const notificationId = hubIdOf(n);
    return notificationId && n.focus
      ? [{ notificationId, identifier: n.focus }]
      : [];
  });
  if (!ids.length || !(await hubSupport()).allowed) return;
  await call(
    { action: 'NOTIFICATION_MARK_SEEN', notificationIds: ids },
    10_000
  ).catch(() => undefined);
}
