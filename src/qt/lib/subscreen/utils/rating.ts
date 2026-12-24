// Ported from Subscreen src/utils/rating.ts @ ee4455e; keep in step with it.
import { qr } from '../../core';
import { objectToBase64 } from '../qapp';
import type { RatingDocument, RatingSummary, TitleRef } from '../types/title';
import { fetchResource, invalidateResource, ratingIdentifier } from './qdn';
import { RATING_MAX, RATING_WORDS } from './ratingFormat';

export {
  RATING_MAX,
  RATING_GOLD,
  RATING_GOLD_FILL,
  RATING_WORDS,
  formatAverage,
  applyScore,
} from './ratingFormat';

// Scores are whole numbers 1-10; 0 is a withdrawn rating (published with `cleared`).

export const RATING_GOLD_TEXT = '#1A1406';
export const RATING_GOLD_DIM = 'rgba(228, 194, 90, 0.14)';
export const RATING_GOLD_LINE = 'rgba(228, 194, 90, 0.5)';
export const RATING_GLOW = 'drop-shadow(0 0 6px rgba(228, 194, 90, 0.6))';

export const EMPTY_RATING: RatingSummary = Object.freeze({ average: 0, count: 0 });

export function clampScore(score: number) {
  return Math.min(RATING_MAX, Math.max(1, Math.round(score)));
}

/** "8/10 · Great" */
export function ratingLabel(score: number) {
  const n = clampScore(score);
  return `${n}/10 · ${RATING_WORDS[n]}`;
}

export function ratingDocument(ref: TitleRef, score: number): RatingDocument {
  const titleRef = { service: ref.service, name: ref.name, identifier: ref.identifier };
  return score ? { titleRef, score } : { titleRef, score: 0, cleared: true };
}

/** Search metadata in the format earlier Subscreen builds parse (`score:N`). */
export function ratingPublishFields(ref: TitleRef, score: number) {
  return {
    title: score ? `Rating ${score}/10` : 'Rating cleared',
    description: `title:${ref.name}:${ref.identifier} score:${score}${score ? '' : ' cleared'}`,
    filename: 'rating.json',
  };
}

/**
 * One PUBLISH_QDN_RESOURCE (one Hub dialog, no qapp-core progress modal). Rejects on
 * decline or timeout; callers classify with isDecline / isTimeout.
 */
export async function publishRating(publisher: string, ref: TitleRef, score: number) {
  // qr() throws on Hub's { error } answers (and on a decline); text or nothing is not a confirmation.
  const result: unknown = await qr({
    action: 'PUBLISH_QDN_RESOURCE',
    name: publisher,
    service: 'DOCUMENT',
    identifier: ratingIdentifier(ref),
    data64: await objectToBase64(ratingDocument(ref, score)),
    ...ratingPublishFields(ref, score),
  });
  // Some Hub versions resolve error text instead of rejecting.
  if (!result || typeof result === 'string') {
    throw new Error(typeof result === 'string' && result ? result : 'Hub did not confirm');
  }
  return result;
}

/** After a timeout: is the publisher's rating document now `score`? (fresh read) */
export async function ratingLanded(publisher: string, ref: TitleRef, score: number) {
  const doc = { service: 'DOCUMENT' as const, name: publisher, identifier: ratingIdentifier(ref) };
  invalidateResource(doc);
  const outcome = await fetchResource<Partial<RatingDocument>>(doc, { fresh: true });
  if (outcome.status === 'deleted') return score === 0;
  if (outcome.status !== 'ok') return false;
  const remote = Number(outcome.data.score);
  return score === 0 ? remote === 0 || outcome.data.cleared === true : remote === score;
}
