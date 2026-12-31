import type { SupabaseClient } from '@supabase/supabase-js';
import { readCompleteRows } from '../../../shared/lib/scopedEngagementRead.ts';

export type AttendanceWindow = { from: string; to: string };

// Preserve the existing inclusive 30-day lower bound, but anchor it to
// Ghana's calendar day rather than the device timezone.
export function recentAttendanceWindow(today: string): AttendanceWindow {
  const end = Date.parse(today + 'T00:00:00Z');
  if (!Number.isFinite(end) || new Date(end).toISOString().slice(0, 10) !== today) {
    throw new Error('Choose a valid Ghana attendance date.');
  }
  return { from: new Date(end - 30 * 86400000).toISOString().slice(0, 10), to: today };
}

export const ATTENDANCE_RECORD_COLUMNS = 'id,staff_key,staff_name,work_date,sign_in_at,sign_in_lat,sign_in_lng,sign_out_at,sign_out_lat,sign_out_lng,notes,created_at,late_reason,sign_in_reason,sign_out_reason,is_off_site_in,is_off_site_out,sign_in_photo,sign_in_accuracy_meters,sign_out_accuracy_meters,device_info';
export const ATTENDANCE_NOTE_COLUMNS = 'id,staff_key,staff_name,kind,reason,work_date,created_by,created_by_name,created_at';

type AttendanceRow = Record<string, unknown> & { id: string; staff_key: string; work_date: string };

export async function readRecentAttendance(
  client: Pick<SupabaseClient, 'from'>,
  window: AttendanceWindow,
  kind: 'records' | 'notes',
  signal?: AbortSignal,
): Promise<AttendanceRow[]> {
  const exact = recentAttendanceWindow(window.to);
  if (exact.from !== window.from) throw new Error('Choose a valid Ghana attendance interval.');
  const table = kind === 'records' ? 'attendance_log' : 'attendance_notes';
  const columns = kind === 'records' ? ATTENDANCE_RECORD_COLUMNS : ATTENDANCE_NOTE_COLUMNS;
  let previous: AttendanceRow | undefined;
  const rows = await readCompleteRows<AttendanceRow>(async (offset, limit) => {
    signal?.throwIfAborted();
    const query = client.from(table).select(columns, { count: 'exact' })
      .gte('work_date', window.from).lte('work_date', window.to)
      .order('work_date').order('id').range(offset, offset + limit - 1);
    const { data, count, error } = await (signal ? query.abortSignal(signal) : query);
    signal?.throwIfAborted();
    if (error || !Array.isArray(data)) throw new Error('Could not verify complete attendance history. Please retry.');
    return { rows: data as unknown as AttendanceRow[], total: count };
  }, row => {
    const valid = typeof row.id === 'string' && typeof row.staff_key === 'string' && !!row.staff_key &&
      typeof row.work_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.work_date) &&
      row.work_date >= window.from && row.work_date <= window.to &&
      (!previous || row.work_date > previous.work_date ||
        (row.work_date === previous.work_date && row.id > previous.id)) &&
      (kind === 'records' || row.kind === 'praise' || row.kind === 'warning');
    previous = row;
    return valid;
  });
  signal?.throwIfAborted();
  return rows;
}
