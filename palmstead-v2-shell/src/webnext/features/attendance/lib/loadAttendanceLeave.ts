import { requireSupabase } from '@/lib/supabase.client';
import { loadSiteVisitAttendanceLeave } from './loadSiteVisitAttendanceLeave';
import { accraDay, siteVisitLeaveKey, type AttendanceLeave } from './siteVisitAttendanceLeave';

const PAGE = 250;

async function loadOrdinaryLeave(from: string, to: string, staffKey: string | null, signal?: AbortSignal) {
  const start = Date.parse(from + 'T00:00:00Z');
  const end = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end ||
    accraDay(new Date(start)) !== from || accraDay(new Date(end)) !== to) {
    throw new Error('Choose a valid attendance date range.');
  }
  const db = requireSupabase();
  const result = new Map<string, AttendanceLeave>();
  // The database enforces that every selected day belongs to the request's year.
  // Dates are JSON, so bound the query by year and match the exact days here.
  const seen = new Set<string>();
  let offset = 0;
  let expected: number | null = null;
  for (;;) {
    let query = db.from('leave_requests').select('id,agent_key,agent_name,dates', { count: 'exact' })
      .eq('status','approved').gte('year', Number(from.slice(0, 4))).lte('year', Number(to.slice(0, 4)))
      .order('id').range(offset,offset + PAGE - 1);
    if (staffKey) query = query.eq('agent_key',staffKey);
    if (signal) query = query.abortSignal(signal);
    const { data, count, error } = await query;
    if (error || !Array.isArray(data) || count === null || (expected !== null && expected !== count)) {
      throw new Error('Approved regular leave could not be verified.');
    }
    expected = count;
    for (const row of data) {
      if (typeof row.id !== 'string' || seen.has(row.id) || typeof row.agent_key !== 'string' ||
        !row.agent_key || (staffKey && row.agent_key !== staffKey) ||
        !Array.isArray(row.dates) || !row.dates.length || !row.dates.every((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))) {
        throw new Error('Approved regular leave changed while loading. Please retry.');
      }
      seen.add(row.id);
      for (const day of row.dates) if (day >= from && day <= to) {
        const key = siteVisitLeaveKey(row.agent_key, day);
        result.set(key, { staff_id: row.id, staff_key: row.agent_key, staff_name: row.agent_name || row.agent_key, leave_date: day, kind: 'regular' });
      }
    }
    offset += data.length;
    if (offset === expected) break;
    if (offset > expected || !data.length) throw new Error('Approved regular leave is incomplete. Please retry.');
  }
  return result;
}

export async function loadAttendanceLeave(from: string, to: string, staffKey: string | null, signal?: AbortSignal): Promise<AttendanceLeave[]> {
  const [ordinary, visits] = await Promise.all([
    loadOrdinaryLeave(from, to, staffKey, signal),
    loadSiteVisitAttendanceLeave(from, to, staffKey),
  ]);
  for (const visit of visits) {
    const key = siteVisitLeaveKey(visit.staff_key, visit.leave_date);
    ordinary.set(key, { ...visit, kind: ordinary.has(key) ? 'both' : 'siteVisit' });
  }
  return [...ordinary.values()];
}
