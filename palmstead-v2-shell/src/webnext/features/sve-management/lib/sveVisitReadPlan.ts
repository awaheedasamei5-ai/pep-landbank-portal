import type { SupabaseClient } from '@supabase/supabase-js';

export type SveExperienceView = 'feedback' | 'reports' | 'conversion';

export function needsSveFeedbackRecords(
  view: SveExperienceView,
  hasAccess: boolean,
  canManageReports: boolean,
  workOrEditor = false,
): boolean {
  return hasAccess && (view === 'feedback' || (view === 'reports' && canManageReports && workOrEditor));
}

export function sveFeedbackVisitsKey(profileKey: string | undefined, role: string | undefined, demoMode: boolean) {
  return ['sveVisits', 'feedback', profileKey, role, demoMode] as const;
}

export function sveConversionVisitsKey(profileKey: string | undefined, role: string | undefined, demoMode: boolean) {
  return ['sveVisits', 'conversion', profileKey, role, demoMode] as const;
}

// Read within the existing role/RLS scope. PostgREST limits every response;
// order by a unique tie-breaker so shared visit dates don't skip an entry.
export async function readAllSveRows<Row extends { id: string }>(
  readPage: (from: number, to: number, count: boolean) => PromiseLike<{ data: Row[] | null; error: unknown; count: number | null }>,
) {
  const pageSize = 500;
  const rows: Row[] = [];
  const ids = new Set<string>();
  let expected: number | null = null;
  do {
    const first = expected === null;
    const { data, error, count } = await readPage(rows.length, rows.length + pageSize - 1, first);
    if (error) throw error;
    if (first) expected = count;
    if (expected === null || !data || rows.length + data.length > expected || (!data.length && rows.length < expected)) {
      throw new Error('Could not verify the full Site Visit Experience list. Please retry.');
    }
    for (const row of data) {
      if (!row.id || ids.has(row.id)) throw new Error('The Site Visit Experience list changed while loading. Please retry.');
      ids.add(row.id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}

/** Keep the same visible visit cohort and ordering as the feedback source. */
export function readSveConversionVisits(client: Pick<SupabaseClient, 'from'>) {
  return readAllSveRows((from, to, count) => client.from('site_visits').select('*', count ? { count: 'exact' } : undefined)
    .order('visit_date', { ascending: false }).order('id').range(from, to));
}

/** Preserve submitted feedback if a legacy duplicate invite remains unanswered. */
export function joinSveFeedbackRecords<
  Visit extends { id: string },
  Invite extends { id: string; siteVisitId: string | null },
  Submission extends { inviteId: string | null },
>(visits: Visit[], invites: Invite[], submissions: Submission[]) {
  const visitToInvite = new Map<string, Invite>();
  const inviteToSubmission = new Map<string, Submission>();
  for (const submission of submissions) if (submission.inviteId && !inviteToSubmission.has(submission.inviteId)) inviteToSubmission.set(submission.inviteId, submission);
  for (const invite of invites) {
    if (!invite.siteVisitId) continue;
    // The input invite order is newest-first, matching the resend lookup.
    const current = visitToInvite.get(invite.siteVisitId);
    if (!current || (!inviteToSubmission.has(current.id) && inviteToSubmission.has(invite.id))) {
      visitToInvite.set(invite.siteVisitId, invite);
    }
  }

  return visits.map((siteVisit) => {
    const invite = visitToInvite.get(siteVisit.id) ?? null;
    return { siteVisit, invite, submission: invite ? inviteToSubmission.get(invite.id) ?? null : null };
  });
}
