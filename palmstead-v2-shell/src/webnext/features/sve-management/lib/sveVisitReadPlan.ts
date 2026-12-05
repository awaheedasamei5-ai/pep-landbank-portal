import type { SupabaseClient } from '@supabase/supabase-js';

export type SveExperienceView = 'feedback' | 'reports' | 'conversion';

export function needsSveFeedbackRecords(
  view: SveExperienceView,
  hasAccess: boolean,
  canViewReports: boolean,
): boolean {
  return hasAccess && (view === 'feedback' || (view === 'reports' && canViewReports));
}

export function sveConversionVisitsKey(profileKey: string | undefined, role: string | undefined, demoMode: boolean) {
  return ['sveVisits', 'conversion', profileKey, role, demoMode] as const;
}

/** Keep the same visible visit cohort and ordering as the feedback source. */
export async function readSveConversionVisits(client: Pick<SupabaseClient, 'from'>) {
  const { data, error } = await client.from('site_visits').select('*').order('visit_date', { ascending: false });
  if (error) throw error;
  return data ?? [];
}
