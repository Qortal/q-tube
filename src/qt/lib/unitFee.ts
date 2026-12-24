import { useQuery } from '@tanstack/react-query';
import { getText } from './core';

/** QDN's fee for one publish, in QORT (0.01 when the node cannot say). */
export const useUnitFee = (): number =>
  useQuery({
    queryKey: ['unit-fee'],
    queryFn: async () => {
      const n = Number(
        await getText('/transactions/unitfee?txType=ARBITRARY', 8000).catch(
          () => null
        )
      );
      return Number.isFinite(n) && n > 0 ? n / 1e8 : 0.01;
    },
    staleTime: 30 * 60_000,
  }).data ?? 0.01;
