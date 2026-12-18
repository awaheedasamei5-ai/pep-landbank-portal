"use client";

import { useQuery } from '@tanstack/react-query';
import { requireSupabase } from '@/lib/supabase.client';
import { readCompleteRows } from '../../../shared/lib/scopedEngagementRead';
import type { AttendanceTimingPolicy } from '../lib/attendanceTiming';

export function useAttendanceTimingPolicies(staffKey: string | undefined) {
  return useQuery({
    queryKey: ['attendanceTimingPolicies', staffKey],
    enabled: !!staffKey,
    retry: false,
    queryFn: ({ signal }) => readCompleteRows<AttendanceTimingPolicy & { id: string }>(async (offset, limit) => {
      const { data, count, error } = await requireSupabase().from('attendance_policy')
        .select('id,effective_from,work_start_time,grace_minutes,work_days', { count: 'exact' })
        .order('effective_from', { ascending: false })
        .order('id')
        .range(offset, offset + limit - 1)
        .abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error('Could not verify attendance policy history.');
      return { rows: data, total: count };
    }, (row) => typeof row.effective_from === 'string'),
  });
}
