"use client";

import { useQuery } from '@tanstack/react-query';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadSiteVisitAttendanceLeave } from '../../attendance/lib/loadSiteVisitAttendanceLeave';

export function useApprovedSiteVisitCalendar(year: number, month: number, scope: 'personal' | 'team') {
  const profile = useSessionStore((state) => state.profile);
  const first = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  const staffKey = scope === 'team' ? null : profile?.key ?? null;
  return useQuery({
    queryKey: ['attendanceSiteVisitLeave', 'leave-calendar', profile?.key, profile?.role, scope, first, last],
    enabled: !!profile?.key && profile.active === true && (scope !== 'team' || profile.role === 'manager'),
    queryFn: () => loadSiteVisitAttendanceLeave(first, last, staffKey),
    retry: false,
  });
}
