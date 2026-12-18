"use client";

import Link from 'next/link';
import { ClipboardEdit, Siren, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/page-header';
import { useAttendance } from '../hooks/useAttendance';
import { useAttendanceMonth } from '../hooks/useAttendanceMonth';
import { useAttendanceComparison } from '../hooks/useAttendanceComparison';
import { useSessionStore } from '../../../auth/useSessionStore';
import { AttendanceCheckInScreen } from './AttendanceCheckInScreen';
import { AttendanceMonthCard } from '../components/AttendanceMonthCard';
import { AttendanceCalendar } from '../components/AttendanceCalendar';
import { AttendanceComparison } from '../components/AttendanceComparison';
import { useState } from 'react';
import { siteVisitLeaveLabel } from '../lib/siteVisitAttendanceLeave';
import { ATTENDANCE_TIME_ZONE, formatAttendanceClock } from '../lib/attendanceGeo';

function hoursWorkedStr(signInAt: string | null, signOutAt: string | null): string {
  if (!signInAt) return '--:--';
  const mins = Math.max(0, Math.round((new Date(signOutAt || Date.now()).getTime() - new Date(signInAt).getTime()) / 60000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

// Staff Attendance dashboard, rebuilt on the shell's real shadcn
// components after the 2026-10-08/09 correction (same treatment as
// Leave) -- replaces the old view-state toggle with real routes
// (/attendance/management is its own page now). Check In/Out stays the
// primary, prominent element: a large circular button, not a corner
// overlay. The month KPI/calendar heatmap/comparison panels and the
// full-screen camera check-in flow are all real, unchanged logic --
// only their chrome is rebuilt here.
export function AttendanceScreen() {
  const isManager = useSessionStore((s) => s.profile?.role === 'manager');
  const { today, isLoadingToday, todayUnavailable, retryToday, reconcileMessage, dismissReconcileMessage } = useAttendance();
  const { monthStart, monthKey, cells, stats, isMonthLoading, monthHasError, retryMonth, isOnApprovedSiteVisitLeaveToday } = useAttendanceMonth();
  const { you, rank, teamCount, teamAvgOnTime, teamAvgAttended } = useAttendanceComparison(monthKey);
  const monthLabel = monthStart.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: ATTENDANCE_TIME_ZONE });
  const [checkingIn, setCheckingIn] = useState(false);

  if (checkingIn) return <AttendanceCheckInScreen onFinish={() => setCheckingIn(false)} />;

  const signedIn = !!today?.signInAt;
  const signedOut = !!today?.signOutAt;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Attendance"
        description="Sign in when you arrive, sign out when you leave — your location is captured automatically."
        action={
          isManager ? (
            <Button asChild variant="outline">
              <Link href="/dashboard/attendance/management">Management</Link>
            </Button>
          ) : undefined
        }
      />

      {reconcileMessage && (
        <Alert className="mb-6">
          <AlertDescription>{reconcileMessage}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={dismissReconcileMessage}>
              <X />
            </Button>
          </AlertAction>
        </Alert>
      )}

      <Card className="mb-6">
        <CardContent className="flex flex-col items-center gap-4 py-6 text-center">
          {todayUnavailable ? (
            <>
              <p role="alert" className="text-sm text-muted-foreground">Could not verify today’s attendance.</p>
              <Button variant="outline" size="sm" onClick={retryToday}>Retry Attendance</Button>
            </>
          ) : isLoadingToday ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              {isOnApprovedSiteVisitLeaveToday && <Badge variant="secondary">{siteVisitLeaveLabel}</Badge>}
              {(!isOnApprovedSiteVisitLeaveToday || signedIn) && <Badge variant={!signedIn ? 'outline' : !signedOut ? 'default' : 'secondary'}>{!signedIn ? 'Not signed in yet' : !signedOut ? 'Signed in' : 'Day complete'}</Badge>}
              {signedIn && (
                <p className="text-sm text-muted-foreground">
                  In {formatAttendanceClock(new Date(today!.signInAt!))}
                  {signedOut && ` · Out ${formatAttendanceClock(new Date(today!.signOutAt!))}`}
                  {' (Ghana time) · '}
                  {hoursWorkedStr(today!.signInAt, today!.signOutAt)}
                </p>
              )}
              {!signedOut && (
                <button
                  type="button"
                  onClick={() => setCheckingIn(true)}
                  className="flex size-36 flex-col items-center justify-center gap-1 rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95"
                >
                  <span className="font-heading text-lg font-semibold uppercase tracking-wide">{!signedIn ? 'Check In' : 'Check Out'}</span>
                  <span className="text-xs opacity-80">Tap to start</span>
                </button>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Exception requests</CardTitle>
          <CardDescription>Pre-authorize an errand, site visit, or field assignment ahead of time</CardDescription>
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <Link href="/dashboard/attendance/exceptions">
                <Siren />
                View / request
              </Link>
            </Button>
          </CardAction>
        </CardHeader>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Correction requests</CardTitle>
          <CardDescription>Dispute a wrong clock-in or clock-out from a past day</CardDescription>
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <Link href="/dashboard/attendance/corrections">
                <ClipboardEdit />
                View / request
              </Link>
            </Button>
          </CardAction>
        </CardHeader>
      </Card>

      {monthHasError ? <Alert className="mb-6" role="alert">
        <AlertDescription>Could not verify attendance and leave for this month. Absence counts are hidden until all records can be checked.</AlertDescription>
        <AlertAction><Button onClick={retryMonth} variant="outline" size="sm">Retry</Button></AlertAction>
      </Alert> : isMonthLoading ? <p role="status" className="mb-6 text-sm text-muted-foreground">Checking attendance and leave for this month…</p> : <>
      <div className="mb-6">
        <AttendanceMonthCard monthLabel={monthLabel} stats={stats} />
      </div>
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>This month</CardTitle>
        </CardHeader>
        <CardContent>
          <AttendanceCalendar key={monthKey} cells={cells} />
        </CardContent>
      </Card>
      </>}
      <AttendanceComparison you={you} rank={rank} teamCount={teamCount} teamAvgOnTime={teamAvgOnTime} teamAvgAttended={teamAvgAttended} />
    </div>
  );
}
