import type { QueryClient } from '@tanstack/react-query';

export function invalidateHomeLeadPeriods(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['vision-home-leads-count'] });
}

// Mark existing lead projections stale, without touching Home's cash queries.
// Each mounted query refetches with its existing viewer and Ghana date window.
export function invalidateHomeLeadViews(queryClient: QueryClient): Promise<void> {
  return Promise.all([
    invalidateHomeLeadPeriods(queryClient),
    queryClient.invalidateQueries({
      queryKey: ['homeOverview'],
      predicate: (query) => query.queryKey[3] === 'leads',
    }),
  ]).then(() => undefined);
}
