import type { SupabaseClient } from '@supabase/supabase-js';
import type { AttendancePolicy, AttendanceRecord, LeaveRequest } from '../../../types/domain';

const GHANA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function ghanaDateKey(date: Date): string {
  const parts = GHANA_DAY.formatToParts(date);
  return ['year', 'month', 'day']
    .map((name) => parts.find(({ type }) => type === name)?.value)
    .join('-');
}

export function attendanceMonthBounds(monthKey: string) {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(monthKey)) throw new Error('Invalid attendance month');
  const [year, month] = monthKey.split('-').map(Number);
  return {
    start: `${monthKey}-01`,
    end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

export async function listOwnAttendanceLeave(client: SupabaseClient, monthKey: string, staffKey: string) {
  const { start, end } = attendanceMonthBounds(monthKey);
  // Pin the same verified token to the data request. Even if a different
  // signed-in account has Management access, its token must not be used for
  // the previously displayed account's personal attendance read.
  const session = await client.auth.getSession();
  const token = session.data.session?.access_token;
  if (session.error || !token) throw new Error('Could not verify your attendance account');
  const identity = await client.auth.getUser(token);
  const user = identity.data.user;
  if (identity.error || !user?.id) throw new Error('Could not verify your attendance account');
  const authorization = `Bearer ${token}`;
  // Verify the actual profile association, including phone-only sign-ins
  // where auth email cannot safely be used as the identity check.
  const profile = await client
    .from('profiles')
    .select('agent_key')
    .eq('id', user.id)
    .eq('agent_key', staffKey)
    .eq('active', true)
    .setHeader('Authorization', authorization)
    .maybeSingle();
  if (profile.error || profile.data?.agent_key !== staffKey) throw new Error('Could not verify your attendance account');

  const [regular, siteVisit] = await Promise.all([
    client.from('leave_requests')
      .select('status,dates')
      .eq('agent_key', staffKey)
      .range(0, 999)
      .setHeader('Authorization', authorization),
    client.from('site_visit_comp_leave_requests')
      .select('leave_date')
      .eq('manager_id', user.id)
      .eq('status', 'approved')
      .gte('leave_date', start)
      .lte('leave_date', end)
      .setHeader('Authorization', authorization),
  ]);
  if (regular.error || !Array.isArray(regular.data) || regular.data.length >= 1000) throw new Error('Could not verify your regular leave');
  if (siteVisit.error || !Array.isArray(siteVisit.data)) throw new Error('Could not verify your approved Site Visit leave');
  return attendanceLeaveDates(
    regular.data.map((row) => ({ agentKey: staffKey, status: row.status ?? 'pending', dates: row.dates ?? [] })),
    siteVisit.data.map((row) => row.leave_date),
    staffKey,
    monthKey,
  );
}

export function attendanceLeaveDates(
  regular: Pick<LeaveRequest, 'agentKey' | 'status' | 'dates'>[],
  approvedSiteVisitDates: string[],
  staffKey: string,
  monthKey: string,
) {
  const { start, end } = attendanceMonthBounds(monthKey);
  const withinMonth = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= start && date <= end;
  const days = new Set(approvedSiteVisitDates.filter(withinMonth));
  for (const request of regular) {
    // Preserve Palmstead's existing treatment of ordinary pending leave.
    if (request.agentKey !== staffKey || (request.status !== 'approved' && request.status !== 'pending')) continue;
    for (const date of request.dates) {
      if (withinMonth(date)) days.add(date);
    }
  }
  return days;
}

export type DayCell = {
  date: string;
  dayOfMonth: number;
  isFuture: boolean;
  isWorkday: boolean;
  isOnLeave: boolean;
  record: AttendanceRecord | null;
  isLate: boolean;
};

// Real V1 rule (not this repo's): a workday with no attendance row and no
// covering leave request is an absence -- everything else (weekend,
// future, on-leave, has a record) is not. Reused by both the calendar
// heatmap and the month KPI counts so the two never disagree with each
// other about what counts as "absent".
export function buildMonthCells(monthStart: Date, today: string, policy: AttendancePolicy | null, records: AttendanceRecord[], leaveDates: Set<string>): DayCell[] {
  const cells: DayCell[] = [];
  const daysInMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
  const byDate = new Map(records.map((r) => [r.workDate, r]));
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), d));
    const iso = date.toISOString().slice(0, 10);
    const weekday = date.getUTCDay();
    const isFuture = iso > today;
    cells.push({
      date: iso,
      dayOfMonth: d,
      isFuture,
      isWorkday: policy ? policy.workDays.includes(weekday) : weekday >= 1 && weekday <= 5,
      isOnLeave: leaveDates.has(iso),
      record: byDate.get(iso) ?? null,
      isLate: !!byDate.get(iso)?.lateReason,
    });
  }
  return cells;
}

export function summarizeAttendanceMonth(cells: DayCell[]) {
  const past = cells.filter((c) => !c.isFuture);
  const workdaysPast = past.filter((c) => c.isWorkday && !c.isOnLeave);
  const attended = workdaysPast.filter((c) => c.record?.signInAt);
  const onTime = attended.filter((c) => !c.isLate);
  const absences = workdaysPast.filter((c) => !c.record?.signInAt);
  const leaveDaysCount = past.filter((c) => c.isOnLeave).length;
  const attendanceRate = workdaysPast.length ? Math.round((attended.length / workdaysPast.length) * 100) : 100;
  const onTimeRate = attended.length ? Math.round((onTime.length / attended.length) * 100) : 100;
  // V1's real rule (Plan Part 1) -- a strict pass/fail, not a sliding
  // scale: on-time rate >= 90% AND at most 1 absence this month is
  // "on track", anything short of that is "at risk". No amber middle
  // state -- deliberately binary, matching V1 exactly.
  const onTrack = onTimeRate >= 90 && absences.length <= 1;
  return {
    workdaysSoFar: workdaysPast.length,
    daysAttended: attended.length,
    onTimeDays: onTime.length,
    lateDays: attended.length - onTime.length,
    absences: absences.length,
    leaveDaysCount,
    attendanceRate,
    onTimeRate,
    onTrack,
  };
}
