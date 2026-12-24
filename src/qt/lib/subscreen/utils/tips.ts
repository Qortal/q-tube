// Ported from Subscreen src/utils/tips.ts @ ee4455e; keep in step with it.
import { nodeFetch } from '../../nodeFetch.ts';
import { SUBSCREEN_TIP_BASE } from '../constants/qdn';
import type { TitleRef } from '../types/title';
import { mapLimited } from './async';
import { titleHash } from './hash';
import { samePublisher } from './publishers';
import { fetchResourceJson, searchPaged } from './qdn';

const MAX_TIP_PAGES = 5;
export const TIP_COMMENT_MAX = 200;

export function formatTipAmount(amount: number) {
  return `${Number(amount.toFixed(8))} QORT`;
}

/** A tip shown on a title: its record checked against the payment on the blockchain. */
export interface TitleTip {
  from: string;
  amount: number;
  signature: string;
  message?: string;
  commentIdentifier?: string;
  created?: number;
  /** Sending or being published: not on QDN yet, and gone if that fails. */
  pending?: boolean;
}

interface TipRecord {
  titleRef: TitleRef;
  to: string;
  amount: number;
  signature: string;
  message?: string;
  commentIdentifier?: string;
}

interface PaymentTransaction {
  type?: unknown;
  signature?: unknown;
  creatorAddress?: unknown;
  recipient?: unknown;
  amount?: unknown;
  timestamp?: unknown;
}

function tipPrefix(ref: TitleRef) {
  return `${SUBSCREEN_TIP_BASE}${titleHash(ref.service, ref.name, ref.identifier)}_`;
}

const owners = new Map<string, Promise<string | null>>();

/** The address that owns a Qortal name, or null. */
export function nameOwner(name: string) {
  const key = name.trim().toLowerCase();
  let task = owners.get(key);
  if (!task) {
    task = nodeFetch(`/names/${encodeURIComponent(name.trim())}`, { signal: AbortSignal.timeout(10000) })
      .then(async (response) => {
        if (!response.ok) return null;
        const owner = ((await response.json()) as { owner?: unknown }).owner;
        return typeof owner === 'string' ? owner : null;
      })
      .catch(() => {
        owners.delete(key);
        return null;
      });
    owners.set(key, task);
  }
  return task;
}

function sameAmount(left: unknown, right: unknown) {
  return Math.abs(Number(left) - Number(right)) < 1e-8;
}

/**
 * Only the blockchain says a tip happened: a record counts when its payment went from the
 * record's publisher to one of the title's publishers, for the amount it claims.
 */
async function verifiedTip(
  from: string,
  record: TipRecord,
  ref: TitleRef,
  publishers: string[]
): Promise<boolean> {
  if (record.titleRef?.identifier !== ref.identifier || record.titleRef?.name !== ref.name) {
    return false;
  }
  if (!publishers.some((name) => samePublisher(name, record.to))) return false;
  if (!Number.isFinite(record.amount) || record.amount <= 0 || !record.signature) return false;
  try {
    const response = await nodeFetch(`/transactions/signature/${encodeURIComponent(record.signature)}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return false;
    const payment = (await response.json()) as PaymentTransaction;
    if (payment.type !== 'PAYMENT' || !sameAmount(payment.amount, record.amount)) return false;
    const [sender, recipient] = await Promise.all([nameOwner(from), nameOwner(record.to)]);
    return Boolean(sender && recipient) && payment.creatorAddress === sender && payment.recipient === recipient;
  } catch {
    return false;
  }
}

/** The title's tips that check out, largest first. One payment counts once. */
export async function loadTitleTips(ref: TitleRef, publishers: string[]): Promise<TitleTip[]> {
  const { hits } = await searchPaged(
    { service: 'DOCUMENT', identifier: tipPrefix(ref), prefix: true },
    100,
    MAX_TIP_PAGES
  );
  const rows = await mapLimited(hits, 5, async (hit): Promise<TitleTip | null> => {
    const record = await fetchResourceJson<TipRecord>(hit).catch(() => null);
    if (!record || !(await verifiedTip(hit.name, record, ref, publishers))) return null;
    return {
      from: hit.name,
      amount: Number(record.amount),
      signature: record.signature,
      message:
        typeof record.message === 'string'
          ? record.message.trim().slice(0, TIP_COMMENT_MAX) || undefined
          : undefined,
      commentIdentifier:
        typeof record.commentIdentifier === 'string' ? record.commentIdentifier : undefined,
      created: hit.created,
    };
  });
  const seen = new Set<string>();
  return rows
    .filter((tip): tip is TitleTip => Boolean(tip))
    .sort((a, b) => (a.created || 0) - (b.created || 0))
    .filter((tip) => {
      if (seen.has(tip.signature)) return false;
      seen.add(tip.signature);
      return true;
    })
    .sort((a, b) => b.amount - a.amount || (a.created || 0) - (b.created || 0));
}

/** The signature in Hub's answer to a payment, when it gives one. */
export function sentSignature(result: unknown) {
  const signature = (result as { signature?: unknown } | null)?.signature;
  return typeof signature === 'string' && signature ? signature : null;
}
