import { requireSupabase } from '@/lib/supabase.client';
import { readSiteVisitLeaveWindows, type SiteVisitAttendanceLeave } from './siteVisitAttendanceLeave';

function isLeaveRow(value: unknown): value is SiteVisitAttendanceLeave {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.staff_id === 'string' && typeof row.staff_key === 'string' &&
    typeof row.staff_name === 'string' && typeof row.leave_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.leave_date);
}

export function loadSiteVisitAttendanceLeave(from: string, to: string, staffKey: string | null) {
  const db = requireSupabase();
  return readSiteVisitLeaveWindows(from,to,async (a,b,start,end) => {
    const {data,count,error}=await db.rpc('attendance_site_visit_leave_dates', {
      p_from:a, p_to:b, p_staff_key:staffKey,
    }, {count:'exact'}).order('leave_date',{ascending:false}).order('staff_id').range(start,end);
    return {data:Array.isArray(data)&&data.every(isLeaveRow)?data:null,count,error};
  });
}
