import type { AttendanceTiming } from './attendanceTiming';

export type SiteVisitAttendanceLeave = {
  staff_id: string;
  staff_key: string;
  staff_name: string;
  leave_date: string;
};

export const siteVisitLeaveLabel = 'Approved Site Visit leave';
export type AttendanceLeave = SiteVisitAttendanceLeave & {kind?: 'regular' | 'siteVisit' | 'both'};
export function attendanceLeaveLabel(leave: AttendanceLeave): string {
  if (leave.kind === 'regular') return 'Approved regular leave';
  if (leave.kind === 'both') return 'Approved regular and Site Visit leave';
  return siteVisitLeaveLabel;
}
export const accraDay = (date: Date) => date.toISOString().slice(0, 10);

type PageRead = (from: string, to: string, start: number, end: number)
  => PromiseLike<{data: SiteVisitAttendanceLeave[] | null; count: number | null; error: {message: string} | null}>;

/** Keep reads within the database's maximum window, with an exact-count guard. */
export async function readSiteVisitLeaveWindows(from: string, to: string, read: PageRead): Promise<SiteVisitAttendanceLeave[]> {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new Error('Choose a valid attendance date range.');
  const rows: SiteVisitAttendanceLeave[] = [];
  const day = 86_400_000;
  for (let chunk = start; chunk <= end; chunk += 366 * day) {
    const a = accraDay(new Date(chunk));
    const b = accraDay(new Date(Math.min(end, chunk + 365 * day)));
    let cursor = 0;
    let total: number | null = null;
    for (;;) {
      const result = await read(a, b, cursor, cursor + 499);
      if (result.error) throw new Error(result.error.message);
      if (!Array.isArray(result.data) || result.count === null || (total !== null && result.count !== total)) {
        throw new Error('Site Visit leave data is incomplete. Please retry.');
      }
      total = result.count;
      rows.push(...result.data);
      cursor += result.data.length;
      if (cursor === total) break;
      if (cursor > total || result.data.length === 0) throw new Error('Site Visit leave data is incomplete. Please retry.');
    }
  }
  // Guard against duplicate rows between pages rather than report an incomplete register.
  if (new Set(rows.map((row) => JSON.stringify([row.staff_id, row.leave_date]))).size !== rows.length) {
    throw new Error('Site Visit leave changed while loading. Please retry.');
  }
  return rows;
}

export function siteVisitLeaveKey(staffKey: string, date: string): string {
  return JSON.stringify([staffKey, date]);
}

/** Leave with a real clock-in keeps both facts. Leave without a clock-in is
 * a register entry, never a fake attendance_log record or worked shift. */
export function buildSiteVisitAwareRegister<Row extends {id: string; staff_key: string; staff_name: string; work_date: string}>(
  records: Row[],
  leave: AttendanceLeave[],
) {
  const leaveByStaffDate = new Map<string,AttendanceLeave>();
  for (const day of leave) leaveByStaffDate.set(siteVisitLeaveKey(day.staff_key, day.leave_date), day);
  const represented = new Set<string>();
  const entries = records.map((record) => {
    const key = siteVisitLeaveKey(record.staff_key, record.work_date);
    represented.add(key);
    return { key: record.id, day: record.work_date, staff: record.staff_name, record, leave: leaveByStaffDate.get(key) ?? null };
  }) as Array<{key:string; day:string; staff:string; record:Row|null; leave:AttendanceLeave|null}>;
  for (const [key, day] of leaveByStaffDate) {
    if (!represented.has(key)) entries.push({key: `leave:${day.staff_id}:${day.leave_date}`, day:day.leave_date, staff:day.staff_name, record:null, leave:day});
  }
  return entries.sort((a,b) => b.day.localeCompare(a.day) || a.staff.localeCompare(b.staff) || a.key.localeCompare(b.key));
}

export function classifyAttendanceDay(options: {
  isFuture: boolean; isWorkday: boolean; isCompanyClosure?: boolean; hasCheckIn: boolean; isLate: boolean; isOnLeave: boolean; isOnSiteVisitLeave: boolean; timingStatus?: AttendanceTiming['status'];
}): 'future'|'weekend'|'closure'|'onTime'|'late'|'absent'|'leave'|'siteVisitLeave'|'timingUnknown'|'noSchedule' {
  if (options.isOnSiteVisitLeave) return 'siteVisitLeave';
  if (options.isOnLeave) return 'leave';
  if (options.isFuture && !options.isCompanyClosure) return 'future';
  if (options.hasCheckIn && options.timingStatus) {
    if (options.timingStatus === 'late' || options.timingStatus === 'onTime') return options.timingStatus;
    if (options.timingStatus === 'notScheduled') return 'noSchedule';
    return 'timingUnknown';
  }
  if (options.isCompanyClosure) return options.hasCheckIn ? (options.isLate ? 'late' : 'onTime') : 'closure';
  if (!options.isWorkday) return 'weekend';
  if (!options.hasCheckIn) return 'absent';
  return options.isLate ? 'late' : 'onTime';
}
