import type { SupabaseClient } from '@supabase/supabase-js';
import { mapSiteVisitRow, mapWeeklyVisitFormRow } from '../../../data/mappers';

// Request a bounded page; compare the visible row count so a server cap,
// duplicate or incomplete response never masquerades as a complete report.
export async function readCompleteAuthorizationRows<Row extends { id: string }>(
  readPage: (start: number, end: number) => PromiseLike<{ data: Row[] | null; count: number | null; error: unknown }>,
): Promise<Row[]> {
  const pageSize = 250;
  const rows = new Map<string, Row>();
  let count: number | null = null;
  do {
    const offset = rows.size;
    const page = await readPage(offset, offset + pageSize - 1);
    if (page.error) throw page.error;
    if (page.count === null || !page.data || (count !== null && count !== page.count)) {
      throw new Error('The records changed or could not be verified. Try again.');
    }
    count = page.count;
    for (const row of page.data) {
      if (rows.has(row.id)) throw new Error('The records changed while loading. Try again.');
      rows.set(row.id, row);
    }
    if (rows.size > count || (rows.size < count && rows.size === offset)) {
      throw new Error('Only part of the records could be loaded. Try again.');
    }
  } while (rows.size < count);
  return [...rows.values()];
}

type Reader = Pick<SupabaseClient, 'from'>;
type DateRange = { start: string; end: string };
const visitReviewColumns = 'id,visit_date';
const formReviewColumns = 'id,week_start,visit_date,status,site_manager_name,estimate_approved_at,actual_submitted_at,vehicle_rental_est,drivers_tip_est,fuel_est,refreshment_est,tnt_est,vehicle_rental_act,drivers_tip_act,fuel_act,refreshment_act,tnt_act';

export async function readAuthorizationVisits(client: Reader, period?: DateRange) {
  const rows = await readCompleteAuthorizationRows(async (from, to) => {
    const query = client.from('site_visits').select(period ? '*' : visitReviewColumns, { count: 'exact' })
      .is('deleted_at', null).order('visit_date', { ascending: false }).order('id').range(from, to);
    const { data, count, error } = await (period ? query.gte('visit_date', period.start).lte('visit_date', period.end) : query);
    const raw: unknown = data;
    if (!error && (!Array.isArray(raw) || raw.some(row => !row || typeof row.id !== 'string'))) {
      throw new Error('The visit records could not be verified. Try again.');
    }
    return { data: raw as Array<Record<string, unknown> & {id:string}> | null, count, error };
  });
  return rows.map(mapSiteVisitRow);
}

export async function readAuthorizationForms(client: Reader, weekStart?: string) {
  const rows = await readCompleteAuthorizationRows((from, to) => {
    const query = client.from('weekly_visit_forms').select(formReviewColumns, { count: 'exact' })
      .order('week_start', { ascending: false }).order('id').range(from, to);
    return weekStart ? query.eq('week_start', weekStart) : query;
  });
  return rows.map(mapWeeklyVisitFormRow);
}

export async function readAuthorizationFormById(client: Reader, id: string) {
  const { data, error } = await client.from('weekly_visit_forms').select(formReviewColumns).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? mapWeeklyVisitFormRow(data) : null;
}

export function authorizationViewerScope(profile: { key: string; role: string } | null, demoMode: boolean) {
  return [profile?.key, profile?.role, demoMode] as const;
}
