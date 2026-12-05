"use client";

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { requireSupabase } from '@/lib/supabase.client';
import { buildMonthCells, ghanaDateKey, listOwnAttendanceLeave, summarizeAttendanceMonth } from '../lib/attendanceLeave';
export type { DayCell } from '../lib/attendanceLeave';

// Staff-facing month view -- Attendance plan Part 3 ("month KPIs/on-time
// ring, calendar heatmap") -- built from the same real data sources
// useAttendance() already queries (attendance_log via history(), the
// staff's own leave_requests, attendance_policy), just widened to a full
// calendar month instead of the last 14 days.
export function useAttendanceMonth(monthOffset = 0) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const staffKey = profile?.key ?? '';

  const today = ghanaDateKey(new Date());
  const [year, month] = today.split('-').map(Number);
  const monthStart = useMemo(() => new Date(Date.UTC(year, month - 1 + monthOffset, 1)), [year, month, monthOffset]);
  const monthKey = monthStart.toISOString().slice(0, 7);

  const policy = useQuery({
    queryKey: ['attendancePolicy'],
    queryFn: () => getDataSource(demoMode).attendancePolicy.current(),
  });

  const daysBack = Math.max(35, Math.round((Date.parse(today) - monthStart.getTime()) / 86400000) + 35);
  const records = useQuery({
    queryKey: ['attendanceHistory', staffKey, daysBack],
    enabled: !!staffKey,
    queryFn: () => getDataSource(demoMode).attendance.history(staffKey, daysBack),
  });

  const leave = useQuery({
    queryKey: ['attendanceOwnLeave', staffKey, profile?.email, monthKey],
    enabled: !!staffKey,
    queryFn: () => demoMode ? Promise.resolve(new Set<string>()) : listOwnAttendanceLeave(requireSupabase(), monthKey, staffKey),
    retry: 1,
  });

  const failed = [policy, records, leave].some((query) => query.isError);
  const ready = !!staffKey && [policy, records, leave].every((query) => query.isSuccess);
  const cells = useMemo(() => {
    if (!ready || !leave.data) return [];
    return buildMonthCells(monthStart, today, policy.data ?? null, records.data ?? [], leave.data);
  }, [ready, records.data, leave.data, monthStart, today, policy.data]);

  const stats = useMemo(() => ready ? summarizeAttendanceMonth(cells) : null, [cells, ready]);

  return {
    monthStart, monthKey, cells, stats,
    readState: failed ? 'error' as const : ready ? 'ready' as const : 'loading' as const,
    retry: () => Promise.all([policy.refetch(), records.refetch(), leave.refetch()]),
  };
}
