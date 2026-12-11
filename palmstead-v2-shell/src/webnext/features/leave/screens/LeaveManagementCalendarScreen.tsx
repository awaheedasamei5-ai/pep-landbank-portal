"use client";

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import type { EventInput } from '@fullcalendar/react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MiniEventCalendar } from '@/components/mini-event-calendar';
import { PageHeader } from '@/components/page-header';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useApprovedSiteVisitCalendar } from '../hooks/useApprovedSiteVisitCalendar';
import { exactLeaveCalendarDays, leavePlanningDay } from "../lib/leavePlanningDates";
import { useLeaveRequests } from '../hooks/useLeaveRequests';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { LeaveRequestsDataTable } from '../components/LeaveRequestsDataTable';
import { companyClosuresForYear } from '../lib/leaveLogic';
import { ghanaHolidayMapForYear } from '../../../shared/lib/ghanaHolidays';
import type { LeaveRequest } from '../../../types/domain';

// Real "who's out when" company-wide calendar, rebuilt on the shell's
// own real FullCalendar integration (MiniEventCalendar) after the
// 2026-10-09 correction -- each leave request is a genuine calendar
// event (title = staff name, spanning its real date range, colored by
// status), the natural FullCalendar use case, instead of a hand-rolled
// day-chip grid or per-day initials hack.
export function LeaveManagementCalendarScreen() {
  const { data: config } = useConfig();
  const requests = useLeaveRequests();
  const regularUnavailable = requests.isError || requests.isPaused;
  const regularVerified = requests.isSuccess && !regularUnavailable;
  const { data: companyClosures } = useLeaveHolidays();
  const ghanaToday = leavePlanningDay();
  const [year, setYear] = useState(Number(ghanaToday.slice(0, 4)));
  const [month, setMonth] = useState(Number(ghanaToday.slice(5, 7)) - 1);
  const [title, setTitle] = useState('');

  const siteVisitLeave = useApprovedSiteVisitCalendar(year, month, 'team');
  const approvedSiteVisits = siteVisitLeave.isSuccess ? siteVisitLeave.data : undefined;
  const all = regularVerified ? requests.data : undefined;
  const relevant = useMemo(() => (all ?? []).filter((r) => r.status === 'approved' || r.status === 'pending'), [all]);
  const holidays = config ? ghanaHolidayMapForYear(year, config.eidWindows, companyClosuresForYear(companyClosures ?? [], year)) : new Map();

  const events: EventInput[] = useMemo(() => {
    const out: EventInput[] = [];
    for (const [date, h] of holidays) out.push({ start: date, allDay: true, display: 'background', color: 'var(--color-amber-500)', title: h.name });
    for (const r of relevant) {
      for (const day of exactLeaveCalendarDays(r.dates)) {
        out.push({
          title: r.agentName + (r.isEmergency ? " 🚨" : ""),
          start: day,
          allDay: true,
          color: r.status === "pending" ? "var(--color-amber-500)" : "var(--primary)",
        });
      }
    }
    for (const day of approvedSiteVisits ?? []) {
      out.push({ title: `${day.staff_name} · Site Visit leave`, start: day.leave_date, allDay: true, color: '#6d45ac' });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- holidays is a Map rebuilt each render, iterated by value above
  }, [relevant, year, month, companyClosures, config, approvedSiteVisits]);

  const monthEntries = useMemo(() => {
    const monthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const nDays = new Date(year, month + 1, 0).getDate();
    const monthEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(nDays).padStart(2, '0')}`;
    const seen = new Map<string, LeaveRequest>();
    relevant.forEach((r) => {
      if ((r.dates || []).some((d) => d >= monthStart && d <= monthEnd)) seen.set(r.id, r);
    });
    return Array.from(seen.values()).sort((a, b) => (a.dates[0] ?? '').localeCompare(b.dates[0] ?? ''));
  }, [relevant, year, month]);

  function navMonth(delta: number) {
    let m = month + delta;
    let y = year;
    while (m < 0) {
      m += 12;
      y--;
    }
    while (m > 11) {
      m -= 12;
      y++;
    }
    setMonth(m);
    setYear(y);
  }

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/leave/management">
          <ArrowLeft />
          Management
        </Link>
      </Button>
      <PageHeader title="Team calendar" description="Who's out, company-wide" />

      <Card className="mb-6">
        <CardContent className="pt-6">
          <MiniEventCalendar
            title={title}
            onPrev={() => navMonth(-1)}
            onNext={() => navMonth(1)}
            initialDate={new Date(year, month, 1)}
            events={events}
            datesSet={(info) => setTitle(info.view.title)}
          />
          <div className="mt-3 flex flex-wrap justify-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <i className="inline-block size-2 rounded-full bg-primary" /> Approved regular leave
            </span>
            <span className="flex items-center gap-1.5">
              <i className="inline-block size-2 rounded-full bg-amber-500" /> Pending / holiday
            </span>
            <span className="flex items-center gap-1.5"><i className="inline-block size-2 rounded-full bg-[#6d45ac]" /> Approved Site Visit leave</span>
          </div>
          {regularUnavailable && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span>Regular leave could not be verified. Other calendar entries may still be visible.</span>
            <Button type="button" size="sm" variant="outline" disabled={requests.isFetching || requests.isPaused} onClick={() => void requests.refetch()}>Retry regular leave</Button>
          </div>}
          {!regularVerified && !regularUnavailable && <p role="status" className="mt-2 text-sm">Checking regular leave…</p>}
          {siteVisitLeave.isLoading && <p role="status" className="mt-2 text-sm text-muted-foreground">Checking approved Site Visit leave…</p>}
          {siteVisitLeave.isError && <p role="alert" className="mt-2 text-sm">Could not load Site Visit leave. <button type="button" className="underline" onClick={() => void siteVisitLeave.refetch()}>Retry</button></p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Regular leave this month</CardTitle>
        </CardHeader>
        <CardContent>
          {regularVerified ? <LeaveRequestsDataTable requests={monthEntries} showAgent emptyMessage="No regular leave falls in this month." /> : <p className="text-sm text-muted-foreground">Verified regular-leave requests are not available yet.</p>}
        </CardContent>
      </Card>
      {!!approvedSiteVisits?.length && <Card className="mt-6">
        <CardHeader><CardTitle>Approved Site Visit leave this month</CardTitle></CardHeader>
        <CardContent><ul className="divide-y">
          {approvedSiteVisits.map((day) => <li key={`${day.staff_id}:${day.leave_date}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{day.staff_name}</span><time dateTime={day.leave_date}>{day.leave_date}</time></li>)}
        </ul></CardContent>
      </Card>}
    </div>
  );
}
