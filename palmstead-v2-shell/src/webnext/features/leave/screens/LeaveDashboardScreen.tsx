"use client";

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, CalendarClock, CalendarDays, CalendarPlus, Hourglass, ListChecks, Siren } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useApprovedSiteVisitCalendar } from '../hooks/useApprovedSiteVisitCalendar';
import { useLeaveRequests } from '../hooks/useLeaveRequests';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { LeaveBalanceCard } from '../components/LeaveBalanceCard';
import { LeaveDashboardCalendar } from '../components/LeaveDashboardCalendar';
import { LeaveRequestsDataTable } from '../components/LeaveRequestsDataTable';
import { DueSoonBanner, UsageConfirmationBanner } from '../components/LeaveBanners';
import { leaveDaysConfirmedUsed, leaveDaysRemaining, leaveDaysReserved, leaveNeedingUsageConfirmation, leavePlannedDueSoon, leaveUpcomingForAll } from '../lib/leaveLogic';
import { leavePlanningDay } from '../lib/leavePlanningDates';

// Real Leave app home page, rebuilt on the shell's own real shadcn
// component system (Card/Badge/Table/Button -- the same primitives
// Finance/CRM already use) after a direct correction that the earlier
// hand-rolled CSS-module version read as generic AI-tile UI. PageHeader/
// StatCard are ported verbatim from Shreyasmark1/leave-management-system
// (same stack: Next.js App Router + shadcn/ui); LeaveRequestsDataTable
// and LeaveBalanceCard are adapted from that same repo's
// leave-requests-table.tsx / balance-list.tsx to Palmstead's real data
// shape (one company-wide annual-days policy applied separately to each
// staff member, not multiple leave types). Docs:
// docs/plans/04-leave-full-app-build-plan.md.
export function LeaveDashboardScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isManager = profile?.role === 'manager';
  const myKey = profile?.key ?? '';
  const requests = useLeaveRequests();
  const policy = useConfig();
  const requestsUnavailable = requests.isError || requests.isPaused;
  const policyUnavailable = policy.isError || policy.isPaused;
  const requestsVerified = requests.isSuccess && !requestsUnavailable;
  const config = policy.isSuccess && !policyUnavailable ? policy.data : undefined;
  const { data: companyClosures } = useLeaveHolidays();
  const ghanaToday = leavePlanningDay();
  const thisYear = Number(ghanaToday.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(Number(ghanaToday.slice(5, 7)) - 1);

  const siteVisitLeave = useApprovedSiteVisitCalendar(year, month, 'personal');
  const all = requestsVerified ? requests.data : [];
  const mine = all.filter((r) => r.agentKey === myKey);
  const visible = mine.filter((r) => r.status !== 'planned').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const dueSoon = leavePlannedDueSoon(all, myKey, ghanaToday);
  const needsUsageConfirmation = leaveNeedingUsageConfirmation(all, myKey, ghanaToday);

  const myReserved = leaveDaysReserved(all, myKey, thisYear);
  const myRemaining = config && requestsVerified ? leaveDaysRemaining(config, all, myKey, thisYear) : null;
  const myConfirmedUsed = leaveDaysConfirmedUsed(all, myKey, thisYear, ghanaToday);
  const myPending = mine.filter((r) => r.status === 'pending').length;

  const myMonthApproved = mine.filter((r) => r.status === 'approved');
  const viewedMonth = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const approvedDaysInView = new Set(myMonthApproved.flatMap((request) => request.dates.filter((date) => date.startsWith(viewedMonth)))).size;
  const companyUpcoming = isManager ? leaveUpcomingForAll(all.filter((r) => r.status !== 'planned'), ghanaToday, 7) : [];

  function navMonth(delta: number) {
    let m = month + delta;
    let y = year;
    if (m < 0) {
      m = 11;
      y--;
    } else if (m > 11) {
      m = 0;
      y++;
    }
    setMonth(m);
    setYear(y);
  }

  return (
    <div>
      <PageHeader
        title="Leave"
        description={`Your ${thisYear} leave at a glance`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/reports">My reports</Link>
            </Button>
            {isManager && (
              <Button asChild variant="outline">
                <Link href="/dashboard/leave/management">Management</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/plan">My leave plan</Link>
            </Button>
            <Button asChild variant="destructive">
              <Link href="/dashboard/leave/emergency">
                <Siren />
                Emergency leave
              </Link>
            </Button>
            <Button asChild>
              <Link href="/dashboard/leave/requests/new">
                <CalendarPlus />
                Request leave
              </Link>
            </Button>
          </div>
        }
      />

      {requestsUnavailable && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span>{requests.isPaused ? 'Reconnect to check leave requests.' : 'Leave requests could not be verified.'}</span>
          <Button type="button" variant="outline" size="sm" disabled={requests.isFetching} onClick={() => void requests.refetch()}>
            Retry requests
          </Button>
        </div>
      )}
      {policyUnavailable && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span>{policy.isPaused ? 'Reconnect to check your leave allowance.' : 'Annual leave allowance could not be verified.'}</span>
          <Button type="button" variant="outline" size="sm" disabled={policy.isFetching} onClick={() => void policy.refetch()}>
            Retry allowance
          </Button>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Days remaining" value={myRemaining ?? "—"} icon={CalendarDays} />
        <StatCard label="Pending requests" value={requestsVerified ? myPending : "—"} icon={Hourglass} />
        <StatCard label={`Confirmed used (${thisYear})`} value={requestsVerified ? myConfirmedUsed : "—"} icon={CalendarClock} />
      </div>

      <div className="mb-6">
        {config && myRemaining !== null && <LeaveBalanceCard total={config.leaveTotalDays} reserved={myReserved} remaining={myRemaining} confirmedUsed={myConfirmedUsed} />}
      </div>

      {(dueSoon.length > 0 || needsUsageConfirmation.length > 0) && (
        <div className="mb-6 grid gap-3">
          {dueSoon.map((r) => (
            <DueSoonBanner key={r.id} request={r} />
          ))}
          {needsUsageConfirmation.map((r) => (
            <UsageConfirmationBanner key={r.id} request={r} />
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Calendar</CardTitle>
            <CardDescription>
              {requestsVerified ? `${approvedDaysInView} approved regular leave day(s) this month` : 'Regular leave dates not verified'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {config ? (
              <LeaveDashboardCalendar year={year} month={month} onNavMonth={navMonth} approvedRequests={myMonthApproved} siteVisitDates={siteVisitLeave.isSuccess ? siteVisitLeave.data.map((day) => day.leave_date) : []} config={config} companyClosures={companyClosures} />
            ) : (
              <p className="text-sm text-muted-foreground">{policyUnavailable ? "Calendar settings unavailable." : "Loading calendar…"}</p>
            )}
            {siteVisitLeave.isLoading && <p role="status" className="mt-2 text-xs text-muted-foreground">Checking approved Site Visit leave…</p>}
            {siteVisitLeave.isError && <p role="alert" className="mt-2 text-xs">Could not load Site Visit leave. <button type="button" className="underline" onClick={() => void siteVisitLeave.refetch()}>Retry</button></p>}
            {siteVisitLeave.isSuccess && siteVisitLeave.data.length > 0 &&
              <p className="mt-2 text-xs text-muted-foreground">Approved Site Visit leave: {siteVisitLeave.data.map((day) => day.leave_date).join(', ')}. Annual balance unchanged.</p>}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent requests</CardTitle>
            <CardDescription>Your latest leave activity</CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/dashboard/leave/requests">
                  <ListChecks />
                  View all
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {requestsVerified ? (
              <LeaveRequestsDataTable requests={visible.slice(0, 5)} emptyMessage="You have no leave requests yet." />
            ) : (
              <p className="text-sm text-muted-foreground">
                {requestsUnavailable ? "Recent requests are unavailable." : "Loading recent requests…"}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {isManager && companyUpcoming.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Team leave coming up</CardTitle>
            <CardDescription>Next 7 days, company-wide</CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/dashboard/leave/management">
                  <AlertTriangle />
                  Open Management dashboard
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <LeaveRequestsDataTable requests={companyUpcoming.slice(0, 5).map((u) => u.request)} showAgent emptyMessage="Nobody has leave coming up." />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
