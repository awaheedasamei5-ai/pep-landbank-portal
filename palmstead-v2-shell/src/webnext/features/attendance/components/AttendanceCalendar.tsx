"use client";

import { useState } from 'react';
import type { EventInput } from '@fullcalendar/react';
import { MiniEventCalendar } from '@/components/mini-event-calendar';
import { classifyAttendanceDay, siteVisitLeaveLabel } from '../lib/siteVisitAttendanceLeave';
import type { DayCell } from '../hooks/useAttendanceMonth';

const STATUS_COLOR: Record<string, string> = {
  onTime: 'var(--color-emerald-500)',
  late: 'var(--destructive)',
  absent: 'var(--muted-foreground)',
  leave: 'var(--primary)',
  siteVisitLeave: 'var(--color-violet-500)',
  weekend: 'var(--muted)',
  closure: 'var(--color-amber-500)',
  timingUnknown: 'var(--color-sky-500)',
  noSchedule: 'var(--muted)',
};

// Leave-aware calendar heatmap (Attendance plan Part 3), rebuilt on the
// shell's own real FullCalendar integration (MiniEventCalendar ->
// src/components/calendar/event-calendar-views.tsx) after the
// 2026-10-09 correction -- the earlier hand-rolled grid (and, briefly,
// the bare shadcn date-picker primitive) were both rejected; this is
// the one real, already-polished calendar resource this repo ships
// with, used here as real background events, one per day.
export function AttendanceCalendar({ cells }: { cells: DayCell[] }) {
  const [title, setTitle] = useState('');
  if (!cells.length) return null;

  const events: EventInput[] = cells
    .filter((cell) => !cell.isFuture || cell.isOnLeave || cell.isCompanyClosure)
    .map((cell) => {
      const status = classifyAttendanceDay({...cell,hasCheckIn:!!cell.record?.signInAt});
      const title = cell.isCompanyClosure ? (cell.record?.signInAt ? 'Clock-in on a company closure' : 'Company closure') : undefined;
      return { title, start: cell.date, allDay: true, display: 'background', color: STATUS_COLOR[status] };
    });
  const closed = cells.filter((cell) => cell.isCompanyClosure);
  const closureClockIns = closed.filter((cell) => cell.record?.signInAt);
  const approvedOrdinary = cells.filter((cell) => cell.isOnLeave && !cell.isOnSiteVisitLeave).map((cell) => cell.dayOfMonth);
  const approvedDays = cells.filter((cell) => cell.isOnSiteVisitLeave).map((cell) => cell.dayOfMonth);
  const monthStart = cells[0].date;
  const [year, month] = monthStart.split('-').map(Number);
  const monthEndExclusive = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);

  return (
    <div>
      <MiniEventCalendar
        title={title}
        onPrev={() => {}}
        onNext={() => {}}
        events={events}
        initialDate={monthStart}
        validRange={{ start: monthStart, end: monthEndExclusive }}
        datesSet={(info) => setTitle(info.view.title)}
      />
      <div className="mt-3 flex flex-wrap justify-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-full bg-emerald-500" /> On time
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-full bg-destructive" /> Late
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-full bg-muted-foreground/50" /> Absent
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-full bg-primary" /> Approved leave
        </span>
        {cells.some((cell) => cell.timingStatus === 'unknown') && <span className="flex items-center gap-1.5"><i className="inline-block size-2 rounded-full bg-sky-500" /> Timing not verified</span>}
        {cells.some((cell) => cell.timingStatus === 'notScheduled') && <span className="flex items-center gap-1.5"><i className="inline-block size-2 rounded-full bg-muted" /> No scheduled cutoff</span>}
        {approvedDays.length > 0 && <span className="flex items-center gap-1.5">
          <i className="inline-block size-2 rounded-full bg-violet-500" /> {siteVisitLeaveLabel}
        </span>}
      </div>
      {closed.length > 0 && <p className="mt-2 text-center text-xs text-muted-foreground">Company closures: {closed.map((cell) => cell.dayOfMonth).join(', ')}</p>}
      {closureClockIns.length > 0 && <p className="mt-2 text-center text-xs text-muted-foreground">Clock-ins on company closures: {closureClockIns.map((cell) => cell.dayOfMonth).join(', ')}</p>}
      {approvedOrdinary.length > 0 && <p className="mt-2 text-center text-xs text-muted-foreground">Approved leave {approvedOrdinary.length === 1 ? 'day' : 'days'}: {approvedOrdinary.join(', ')}</p>}
      {approvedDays.length > 0 && <p className="mt-2 text-center text-xs text-muted-foreground">{siteVisitLeaveLabel} {approvedDays.length === 1 ? 'day' : 'days'}: {approvedDays.join(', ')}</p>}
    </div>
  );
}
