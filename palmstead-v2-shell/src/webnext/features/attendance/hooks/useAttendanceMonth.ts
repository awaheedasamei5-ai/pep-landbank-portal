"use client";

import { useEffect, useMemo, useState } from 'react';
import { requireSupabase } from '@/lib/supabase.client';
import { useQuery } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadSiteVisitAttendanceLeave } from '../lib/loadSiteVisitAttendanceLeave';
import { accraDay, classifyAttendanceDay } from '../lib/siteVisitAttendanceLeave';
import { isConfiguredWorkday } from '../lib/attendanceGeo';
import type { AttendancePolicy, AttendanceRecord } from '../../../types/domain';

function monthKeyOf(d: Date): string {
  return accraDay(d).slice(0, 7);
}

export type DayCell = {
  date: string;
  dayOfMonth: number;
  isFuture: boolean;
  isWorkday: boolean;
  isCompanyClosure: boolean;
  isOnLeave: boolean;
  isOnSiteVisitLeave: boolean;
  record: AttendanceRecord | null;
  isLate: boolean;
};

// Real V1 rule (not this repo's): a workday with no attendance row and no
// covering leave request is an absence -- everything else (weekend,
// future, on-leave, has a record) is not. Reused by both the calendar
// heatmap and the month KPI counts so the two never disagree with each
// other about what counts as "absent".
function buildMonthCells(monthStart: Date, today: string, policy: AttendancePolicy | null, records: AttendanceRecord[], leaveDates: Set<string>, siteVisitLeaveDates: Set<string>, closureDates: Set<string>): DayCell[] {
  const cells: DayCell[] = [];
  const daysInMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
  const byDate = new Map(records.map((r) => [r.workDate, r]));
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), d));
    const iso = `${monthKeyOf(monthStart)}-${String(d).padStart(2, '0')}`;
    const isFuture = iso > today;
    cells.push({
      date: iso,
      dayOfMonth: d,
      isFuture,
      isWorkday: isConfiguredWorkday(date, policy) && !closureDates.has(iso),
      isCompanyClosure: closureDates.has(iso),
      isOnLeave: leaveDates.has(iso) || siteVisitLeaveDates.has(iso),
      isOnSiteVisitLeave: siteVisitLeaveDates.has(iso),
      record: byDate.get(iso) ?? null,
      isLate: !!byDate.get(iso)?.lateReason,
    });
  }
  return cells;
}

function useGhanaAttendanceDay(): string {
  const [today, setToday] = useState(() => accraDay(new Date()));

  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const day = accraDay(new Date(now));
      setToday(day);
      // Ghana stays on UTC year-round; recheck after the next Ghana midnight.
      const nextMidnight = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
      timer = window.setTimeout(refresh, nextMidnight - now);
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);

  return today;
}

// Staff-facing month view -- Attendance plan Part 3 ("month KPIs/on-time
// ring, calendar heatmap") -- built from the same real data sources
// useAttendance() already queries (attendance_log via history(), the
// staff's own leave_requests, attendance_policy), just widened to a full
// calendar month instead of the last 14 days.
export function useAttendanceMonth(monthOffset = 0) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const staffKey = profile?.key ?? '';

  const today = useGhanaAttendanceDay();
  const monthStart = useMemo(() => {
    const day = new Date(`${today}T00:00:00Z`);
    return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + monthOffset, 1));
  }, [today, monthOffset]);
  const monthKey = monthKeyOf(monthStart);

  const policyRead = useQuery({
    queryKey: ['attendancePolicy'],
    queryFn: () => getDataSource(demoMode).attendancePolicy.current(),
  });

  const daysBack = useMemo(() => {
    const diffDays = (Date.parse(`${today}T00:00:00Z`) - monthStart.getTime()) / 86_400_000;
    return Math.max(35, diffDays + 35);
  }, [today, monthStart]);

  const recordsRead = useQuery({
    queryKey: ['attendanceHistory', staffKey, daysBack],
    enabled: !!staffKey,
    queryFn: () => getDataSource(demoMode).attendance.history(staffKey, daysBack),
  });

  const lastDay = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
  const closuresRead = useQuery({
    queryKey: ['leaveHolidays', 'attendance', monthKey, demoMode],
    enabled: !!staffKey,
    retry: false,
    queryFn: async ({ signal }) => {
      const from = `${monthKey}-01`;
      const to = `${monthKey}-${lastDay}`;
      if (demoMode) {
        const rows = await getDataSource(true).leaveHolidays.list();
        return rows.map((row) => row.holidayDate).filter((date) => date >= from && date <= to);
      }
      const { data, count, error } = await requireSupabase().from('leave_holidays')
        .select('holiday_date', { count: 'exact' }).gte('holiday_date', from)
        .lte('holiday_date', to).limit(31).abortSignal(signal);
      if (error || !Array.isArray(data) || count !== data.length ||
        data.some((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.holiday_date) || row.holiday_date < from || row.holiday_date > to)) {
        throw new Error('Company closures could not be verified.');
      }
      return data.map((row) => row.holiday_date);
    },
  });
  const regularLeave = useQuery({
    queryKey: ['leaveRequests', staffKey, 'attendance-approved-dates', monthKey, demoMode],
    enabled: !!staffKey,
    staleTime: 0,
    retry: false,
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      const days = Array.from({ length: lastDay }, (_, index) =>
        `${monthKey}-${String(index + 1).padStart(2, '0')}`);
      const inMonth = new Set(days);
      if (demoMode) {
        const rows = await getDataSource(true).leaveRequests.list();
        return rows.filter((r) => r.agentKey === staffKey && r.status === 'approved')
          .flatMap((r) => r.dates.filter((day) => inMonth.has(day)));
      }
      const { data, count, error } = await requireSupabase().from('leave_requests')
        .select('dates', { count: 'exact' }).eq('agent_key', staffKey)
        .eq('status', 'approved').eq('year', Number(monthKey.slice(0, 4))).limit(500).abortSignal(signal);
      if (error || !Array.isArray(data) || count !== data.length)
        throw new Error('Approved leave could not be verified.');
      const dates = new Set<string>();
      for (const row of data) {
        if (!Array.isArray(row.dates) || !row.dates.length || !row.dates.every((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)))
          throw new Error('Approved leave dates could not be verified.');
        for (const day of row.dates) if (inMonth.has(day)) dates.add(day);
      }
      return [...dates];
    },
  });

  const siteVisitLeave = useQuery({
    staleTime: 0,
    retry: false,
    queryKey: ['attendanceSiteVisitLeave', staffKey, monthKey],
    enabled: !!staffKey && !demoMode,
    queryFn: () => loadSiteVisitAttendanceLeave(`${monthKey}-01`, `${monthKey}-${lastDay}`, staffKey),
  });
  const { data: approvedDates } = regularLeave;
  const { data: records } = recordsRead;
  const { data: policy } = policyRead;
  const isMonthLoading = closuresRead.isPending || recordsRead.isPending || policyRead.isPending || regularLeave.isPending || (!demoMode && (siteVisitLeave.isPending || siteVisitLeave.isFetching));
  const monthHasError = closuresRead.isError || closuresRead.isPaused || recordsRead.isError || policyRead.isError || regularLeave.isError || (!demoMode && siteVisitLeave.isError);
  const retryMonth = () => {
    void Promise.all([closuresRead.refetch(),recordsRead.refetch(),policyRead.refetch(),regularLeave.refetch(),...(demoMode ? [] : [siteVisitLeave.refetch()])]);
  };
  const siteVisitLeaveDates = useMemo(() => new Set((!demoMode ? siteVisitLeave.data ?? [] : []).map((day) => day.leave_date)), [demoMode,siteVisitLeave.data]);

  const leaveDates = useMemo(() => new Set(approvedDates ?? []), [approvedDates]);

  const monthRecords = useMemo(() => {
    const monthPrefix = monthKey;
    return (records ?? []).filter((r) => r.workDate.startsWith(monthPrefix));
  }, [records, monthKey]);

  const closureDates = useMemo(() => new Set(closuresRead.data ?? []), [closuresRead.data]);
  const cells = useMemo(() => buildMonthCells(monthStart, today, policy ?? null, monthRecords, leaveDates, siteVisitLeaveDates, closureDates), [monthStart, today, policy, monthRecords, leaveDates, siteVisitLeaveDates, closureDates]);

  const stats = useMemo(() => {
    const past = cells.filter((c) => !c.isFuture);
    const workdaysPast = past.filter((c) => c.isWorkday && !c.isOnLeave);
    const attended = workdaysPast.filter((c) => c.record?.signInAt);
    const onTime = attended.filter((c) => !c.isLate);
    const absences = past.filter((c) => classifyAttendanceDay({...c, hasCheckIn: !!c.record?.signInAt}) === 'absent');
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
  }, [cells]);

  return { monthStart, monthKey, cells, stats, policy: policy ?? null, isMonthLoading, monthHasError, retryMonth, isOnApprovedSiteVisitLeaveToday: !siteVisitLeave.isError && siteVisitLeaveDates.has(today) };
}
