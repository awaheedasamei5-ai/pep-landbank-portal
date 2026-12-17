export type VisitLeadMatch = { id: string; name: string; contact: string | null; agent_key: string };
export const VISIT_LEAD_SEARCH_LIMIT = 30;

export function visitLeadOwners(recorder: string, personal: boolean, company: boolean): string[] {
  return [...new Set([
    ...(personal && recorder && recorder !== 'company' ? [recorder] : []),
    ...(company ? ['company'] : []),
  ])];
}

export function visitLeadSearchInput(input: string) {
  return input.trim().replace(/\s+/gu, ' ').slice(0, 70);
}

export function visitLeadSearchFilter(input: string): { field: 'name' | 'contact'; pattern: string } | null {
  const value = visitLeadSearchInput(input);
  if (/^[+\d ().-]+$/u.test(value)) {
    return value.replace(/\D/gu, '').length >= 3 ? { field: 'contact', pattern: `%${value}%` } : null;
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '.’-]*$/u.test(value)) return null;
  return { field: 'name', pattern: Array.from(value).length === 1 ? `${value}%` : `%${value}%` };
}

// Supabase's row-level permissions still apply. Search only active leads in the
// visit's existing owner scope and return only what the chooser needs.
export async function findVisitLeadMatches(
  db: ReturnType<typeof import('@/lib/supabase.client').requireSupabase>,
  owners: string[],
  filter: NonNullable<ReturnType<typeof visitLeadSearchFilter>>,
  signal: AbortSignal,
) {
  if (!owners.length) return { rows: [] as VisitLeadMatch[], more: false };
  const { data, error } = await db.from('leads')
    .select('id,name,contact,agent_key').in('agent_key', owners).is('deleted_at', null)
    .ilike(filter.field, filter.pattern).order('name').order('id')
    .limit(VISIT_LEAD_SEARCH_LIMIT + 1).abortSignal(signal);
  if (error) throw error;
  const rows = (data ?? []).filter((row) => row.id && row.name && owners.includes(row.agent_key)) as VisitLeadMatch[];
  return { rows: rows.slice(0, VISIT_LEAD_SEARCH_LIMIT), more: rows.length > VISIT_LEAD_SEARCH_LIMIT };
}
