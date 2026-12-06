import type { QueryClient } from '@tanstack/react-query';

const registerPrefixes = ['leads', 'leadsAll', 'companyLeads'] as const;

/**
 * Edits, transfers, archives and restores can change more than one register.
 * Mark all register prefixes stale; only mounted queries refetch immediately.
 * Each workspace still reads its own authorized rows, without cache seeding.
 */
export function invalidateLeadRegisters(queryClient: QueryClient): Promise<void> {
  return Promise.all(registerPrefixes.map((prefix) =>
    queryClient.invalidateQueries({ queryKey: [prefix] }),
  )).then(() => undefined);
}
