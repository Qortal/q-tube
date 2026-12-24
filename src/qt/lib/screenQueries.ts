// React Query hooks for Movies and TV Series (screen mode), over the lazy facade in ./subscreen.ts.
// Static module: it must never import ./subscreen/utils/qdn itself (the facade loads it on demand).
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query';
import { useSession } from './queries';
import { noNameText } from './service';
import { toast } from './store';
import {
  loadMergedCredits,
  loadRatingIndex,
  loadRatingSummary,
  loadTitle,
  loadTitleTips,
  loadTrailer,
  publishRating,
  searchPeople,
  titleKey,
  type CatalogItem,
  type CreditEntry,
  type MergedPerson,
  type PersonRef,
  type RatingSummary,
  type TitleRef,
  type TitleTip,
  type TrailerDocument,
} from './subscreen';
import { applyScore } from './subscreen/utils/ratingFormat';

const lower = (list: string[]) => list.map((n) => n.trim().toLowerCase()).filter(Boolean).sort();

/** Query keys, all under ['scr', …]. */
export const sk = {
  title: (ref: TitleRef) => ['scr', 'title', titleKey(ref)] as const,
  /** Every viewer's summary of one title: ['scr', 'rating', key]; one viewer's adds the lower-cased name. */
  rating: (ref: TitleRef, viewer?: string | null) => (viewer === undefined ? (['scr', 'rating', titleKey(ref)] as const) : (['scr', 'rating', titleKey(ref), (viewer ?? '').toLowerCase()] as const)),
  ratingIndex: ['scr', 'ratingIndex'] as const,
  credits: (ref: TitleRef, owners: string[]) => ['scr', 'credits', titleKey(ref), lower(owners).join('|')] as const,
  trailer: (ref: TitleRef) => ['scr', 'trailer', titleKey(ref)] as const,
  tips: (ref: TitleRef, publishers: string[]) => ['scr', 'tips', titleKey(ref), lower(publishers).join('|')] as const,
  catalog: (o: { category: number; query?: string; subcategory?: number; limit?: number }) => ['scr', 'catalog', o] as const,
  series: ['scr', 'series'] as const,
  people: (q: string) => ['scr', 'people', q.trim().toLowerCase()] as const,
  person: (ref: PersonRef) => ['scr', 'person', ref.name, ref.identifier] as const,
  profile: (displayName: string) => ['scr', 'profile', displayName.trim().toLowerCase()] as const,
  filmography: (person: { name: string; identifier: string } | string, maxTitles?: number) =>
    ['scr', 'filmography', typeof person === 'string' ? person.trim().toLowerCase() : `${person.name}/${person.identifier}`, maxTitles ?? 0] as const,
};

const NO_RATING: RatingSummary = { average: 0, count: 0 };

/** The name ratings are read for and published under: the account's primary name. */
function useViewer(): string | null {
  const session = useSession();
  return session ? session.primaryName || session.names[0] || null : null;
}

export function useTitle(ref: TitleRef | null): UseQueryResult<CatalogItem | null> {
  return useQuery({
    queryKey: ref ? sk.title(ref) : ['scr', 'title', ''],
    queryFn: () => loadTitle(ref!),
    enabled: Boolean(ref),
    staleTime: 2 * 60_000,
  });
}

export function useRatingSummary(ref: TitleRef | null): UseQueryResult<RatingSummary> {
  const viewer = useViewer();
  return useQuery({
    queryKey: ref ? sk.rating(ref, viewer) : ['scr', 'rating', ''],
    queryFn: () => loadRatingSummary(ref!, viewer),
    enabled: Boolean(ref),
    staleTime: 2 * 60_000,
  });
}

/**
 * Rate a title (1-10; 0 clears your rating): one Hub confirmation under the primary name. The
 * summary changes at once and goes back if the publish fails or is declined.
 */
export function useRateTitle(ref: TitleRef): UseMutationResult<void, Error, number, { key: readonly unknown[]; before: RatingSummary | undefined }> {
  const qc = useQueryClient();
  const viewer = useViewer();
  const key = sk.rating(ref, viewer);
  return useMutation({
    mutationFn: async (score: number) => {
      if (!viewer) throw new Error(noNameText('Your account needs a Qortal name to rate.'));
      if (!Number.isInteger(score) || score < 0 || score > 10) throw new Error('A rating is a whole number from 1 to 10.');
      await publishRating(viewer, ref, score);
    },
    onMutate: async (score) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<RatingSummary>(key);
      qc.setQueryData<RatingSummary>(key, applyScore(before ?? NO_RATING, score));
      return { key, before };
    },
    onError: (err, _score, ctx) => {
      // setQueryData ignores undefined, so a summary that was not cached before is reset
      // instead (a shown one is read again from the node).
      if (ctx?.before !== undefined) qc.setQueryData<RatingSummary>(ctx.key, ctx.before);
      else if (ctx) void qc.resetQueries({ queryKey: ctx.key, exact: true });
      toast.fail('Could not save your rating', err);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: sk.rating(ref) });
    },
  });
}

export function useRatingIndex(enabled = true): UseQueryResult<Map<string, RatingSummary>> {
  return useQuery({ queryKey: sk.ratingIndex, queryFn: loadRatingIndex, enabled, staleTime: 2 * 60_000 });
}

/** Merged cast and crew; `owners` from creditOwners(ref, item). */
export function useCredits(ref: TitleRef | null, owners: string[]): UseQueryResult<CreditEntry[]> {
  return useQuery({
    queryKey: ref ? sk.credits(ref, owners) : ['scr', 'credits', ''],
    queryFn: () => loadMergedCredits(ref!, owners),
    enabled: Boolean(ref),
    staleTime: 2 * 60_000,
  });
}

export function useTrailer(ref: TitleRef | null): UseQueryResult<TrailerDocument | null> {
  return useQuery({
    queryKey: ref ? sk.trailer(ref) : ['scr', 'trailer', ''],
    queryFn: () => loadTrailer(ref!),
    enabled: Boolean(ref),
    staleTime: 2 * 60_000,
  });
}

/** Verified Subscreen tips on a title; `publishers` = the title's publishers (who may receive them). */
export function useTitleTips(ref: TitleRef | null, publishers: string[]): UseQueryResult<TitleTip[]> {
  return useQuery({
    queryKey: ref ? sk.tips(ref, publishers) : ['scr', 'tips', ''],
    queryFn: () => loadTitleTips(ref!, publishers),
    enabled: Boolean(ref) && publishers.length > 0,
    staleTime: 2 * 60_000,
  });
}

/** People matching `q` (2 characters or more; never the scan of everyone). */
export function usePeopleSearch(q: string, enabled = true): UseQueryResult<MergedPerson[]> {
  const text = q.trim();
  return useQuery({
    queryKey: sk.people(text),
    queryFn: () => searchPeople(text),
    enabled: enabled && text.length >= 2,
    staleTime: 2 * 60_000,
  });
}
