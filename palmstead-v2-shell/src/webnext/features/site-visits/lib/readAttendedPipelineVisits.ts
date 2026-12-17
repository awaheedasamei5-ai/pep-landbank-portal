import { readVisitRegister } from './readVisitRegister.ts';

type RegisterRow = { id: string };
export type AttendedPipelineVisitRange = { from: string; to: string };

export function isAttendedPipelineVisit(
  visit: { visitDate: string; attended?: boolean | null; deletedAt?: string | null; leadId?: string | null },
  range: AttendedPipelineVisitRange,
) {
  return !!visit.leadId && !visit.deletedAt && visit.attended === true &&
    visit.visitDate >= range.from && visit.visitDate <= range.to;
}

export function readAttendedPipelineVisits(
  db: ReturnType<typeof import('@/lib/supabase.client').requireSupabase>,
  period: AttendedPipelineVisitRange,
  signal: AbortSignal,
) {
  return readVisitRegister<RegisterRow>((start, end) => db.from('site_visits')
    .select('id,agent_key,agent_name,name,contact,site,plot,visit_date,visit_time,lead_id,client_pool,attended,deleted_at,rescheduled_at,status', { count: 'exact' })
    .is('deleted_at', null).eq('attended', true).not('lead_id', 'is', null)
    .gte('visit_date', period.from).lte('visit_date', period.to)
    .order('visit_date', { ascending: false }).order('id').range(start, end).abortSignal(signal),
  (row) => typeof row.id === 'string' ? row.id : '');
}
