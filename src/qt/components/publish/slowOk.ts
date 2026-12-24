// "Waiting for your OK in Qortal Hub" can last a while before Hub's window shows: Hub (and GO) first
// look up the account's names, its balance, the fee and the node's free space, one after another,
// and only then ask. On a busy or syncing node each of those answers slowly. After a few seconds
// the window says so, so the wait is not taken for Q-Tube hanging.
import { useEffect, useState } from 'react';
import { HOST } from '../../lib/core';

/** How long "Waiting for your OK" shows alone. */
const SLOW_MS = 6000;

export const SLOW_OK_HINT = `Before it asks, ${HOST} looks up your names, your balance, the fee and the node's free space. A busy or syncing node makes this slower.`;

/** True once `waiting` has lasted SLOW_MS for this `key` (the request in flight). */
export function useSlowOk(waiting: boolean, key: unknown): boolean {
  const [slowFor, setSlowFor] = useState<unknown>(null);
  useEffect(() => {
    if (!waiting) return;
    const t = window.setTimeout(() => setSlowFor(() => key), SLOW_MS);
    return () => window.clearTimeout(t);
  }, [waiting, key]);
  return waiting && key != null && slowFor === key;
}
