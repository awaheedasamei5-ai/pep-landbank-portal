"use client";

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ClipboardEdit, ClipboardList, Settings, Siren } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { useAttendanceManagement } from '../hooks/useAttendanceManagement';
import { useGhanaAttendanceDay } from '../hooks/useGhanaAttendanceDay';
import { useAttendanceTimingPolicies } from '../hooks/useAttendanceTimingPolicies';
import { TeamTodayCard } from '../components/TeamTodayCard';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadAttendanceLeave } from '../lib/loadAttendanceLeave';
import { detectAttendancePatterns } from '../lib/attendanceRosterLogic';
import { accraDay, siteVisitLeaveKey } from '../lib/siteVisitAttendanceLeave';
import { AttendanceSuggestions } from '../components/AttendanceSuggestions';

// Attendance plan Part 4 -- "Management's real question is almost never
// 'show me a table' -- it's 'is anything wrong today, and who do I need
// to deal with.'" Rebuilt on the shell's real shadcn components after
// the 2026-10-08/09 correction: the old 4-way tab-state toggle
// (Today/Records/Exceptions/Policy&Locations) is now real routes
// (/management/records, /management/exceptions, /management/settings),
// same treatment Leave's Management screens already got.
export function AttendanceManagementScreen() {
  const profile = useSessionStore((state) => state.profile);
  if (profile?.role !== 'manager' || !profile.active) {
    return <p role="status">Only active Management accounts can open this Attendance page.</p>;
  }
  return <ManagementBody key={profile.key} />;
}

function ManagementBody() {
  const today = useGhanaAttendanceDay();
  const mgmt = useAttendanceManagement(today);
  const profile = useSessionStore((state) => state.profile);
  const timing = useAttendanceTimingPolicies(profile?.key);
  const demoMode = useSessionStore((state) => state.demoMode);
  const from = accraDay(new Date(Date.parse(`${today}T00:00:00Z`) - 31 * 86_400_000));
  const approvedLeave = useQuery({
    staleTime: 0,
    retry: false,
    queryKey: ['leaveRequests',profile?.key,'attendance-management',from,today],
    enabled: !!profile?.key && profile.role === 'manager' && !demoMode,
    refetchInterval: 30_000,
    queryFn: ({ signal }) => loadAttendanceLeave(from,today,null,signal),
  });
  const validLeave = !demoMode && approvedLeave.isSuccess ? approvedLeave.data : [];
  const excused = new Set(validLeave.map((day) => siteVisitLeaveKey(day.staff_key, day.leave_date)));
  const suggestions = demoMode ? mgmt.suggestions : approvedLeave.isSuccess && !approvedLeave.isFetching
    ? detectAttendancePatterns(mgmt.recent30.filter((row) => !excused.has(siteVisitLeaveKey(row.staffKey,row.workDate))),mgmt.notes,mgmt.policy)
    : null;
  const signedIn = mgmt.today.filter((r) => r.signInAt).length;

  return (
    <div>
      <PageHeader
        title="Attendance — Management"
        description="Who's in today, what needs your attention."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/dashboard/attendance/management/records">
                <ClipboardList />
                Records
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/attendance/management/exceptions">
                <Siren />
                Exceptions {mgmt.pendingExceptions.length > 0 ? `(${mgmt.pendingExceptions.length})` : ''}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/attendance/corrections">
                <ClipboardEdit />
                Corrections
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/attendance/management/settings">
                <Settings />
                Policy &amp; Locations
              </Link>
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Signed in today" value={mgmt.todayUnavailable || mgmt.isLoadingToday ? '—' : signedIn} />
        <StatCard label="Pending exceptions" value={mgmt.pendingExceptions.length} />
        <StatCard label="Records (30 days)" value={mgmt.recent30.length} />
      </div>

      <div className="mb-6">
        <TeamTodayCard records={mgmt.today} isLoading={mgmt.isLoadingToday}
          workDate={today} unavailable={mgmt.todayUnavailable} retryAttendance={mgmt.retryToday}
          timingHistory={timing.isSuccess && !timing.isPaused ? timing.data : undefined}
          approvedLeave={validLeave.filter((day) => day.leave_date === today)}
          leaveUnavailable={!demoMode && (approvedLeave.isError || approvedLeave.isPaused)}
          leaveLoading={!demoMode && approvedLeave.isPending && !approvedLeave.isPaused}
          retryLeave={() => void approvedLeave.refetch()} />
      </div>

      {suggestions ? <AttendanceSuggestions
        suggestions={suggestions}
        onIssue={async (s, reason) => {
          await mgmt.issueNote(s.staffKey, s.staffName, s.kind, reason, s.workDate);
        }}
      /> : <p className="text-sm text-muted-foreground">Attendance suggestions are hidden until approved leave is verified.</p>}
    </div>
  );
}
