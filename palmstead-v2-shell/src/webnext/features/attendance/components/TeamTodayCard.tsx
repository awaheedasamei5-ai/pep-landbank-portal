"use client";

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { siteVisitLeaveKey, attendanceLeaveLabel, type AttendanceLeave } from '../lib/siteVisitAttendanceLeave';
import { Button } from '@/components/ui/button';
import type { AttendanceRecord } from '../../../types/domain';
import { formatAttendanceClock } from '../lib/attendanceGeo';
import { attendanceTiming, type AttendanceTimingPolicy } from '../lib/attendanceTiming';

function statusOf(rec: AttendanceRecord): { label: string; variant: 'default' | 'secondary' | 'outline' } {
  if (rec.signOutAt) return { label: 'Done for the day', variant: 'secondary' };
  if (rec.signInAt) return { label: 'Signed in', variant: 'default' };
  return { label: 'Not signed in', variant: 'outline' };
}

function timeStr(iso: string | null): string {
  if (!iso) return '--:--';
  return formatAttendanceClock(new Date(iso));
}

// Management's real first question ("is anything wrong today, and who
// do I need to deal with") -- Attendance plan Part 4. Rebuilt on the
// shell's real Card/Badge after the 2026-10-08/09 correction.
export function TeamTodayCard({ records, isLoading, approvedLeave, leaveLoading, leaveUnavailable, retryLeave, workDate, unavailable, retryAttendance, timingHistory }: {
  records: AttendanceRecord[]; isLoading: boolean; approvedLeave: AttendanceLeave[];
  leaveLoading: boolean; leaveUnavailable: boolean; retryLeave: () => void;
  workDate: string; unavailable: boolean; retryAttendance: () => void;
  timingHistory?: readonly AttendanceTimingPolicy[];
}) {
  const byDay = new Map(approvedLeave.map((row) => [siteVisitLeaveKey(row.staff_key,row.leave_date), row]));
  const recordedKeys = new Set(records.map((row) => siteVisitLeaveKey(row.staffKey,row.workDate)));
  const leaveOnly = approvedLeave.filter((row) => !recordedKeys.has(siteVisitLeaveKey(row.staff_key,row.leave_date)));
  const signedIn = records.filter((r) => r.signInAt).length;
  const timing = new Map(records.map((r) => [r.id, attendanceTiming(r.workDate, r.signInAt, timingHistory ?? [])]));
  const lateCount = [...timing.values()].filter((punch) => punch.status === 'late').length;
  const timingUnknown = [...timing.values()].filter((punch) => punch.status === 'unknown').length;
  const offSiteCount = records.filter((r) => r.isOffSiteIn || r.isOffSiteOut).length;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Team today</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">Ghana time · {workDate}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!unavailable && !isLoading && <>
              <Badge variant="outline">{signedIn} in</Badge>
              {lateCount > 0 && <Badge variant="destructive">{lateCount} late</Badge>}
              {timingUnknown > 0 && <Badge variant="outline">{timingUnknown} timing unverified</Badge>}
              {offSiteCount > 0 && <Badge variant="secondary">{offSiteCount} off-site</Badge>}
            </>}
            {approvedLeave.length > 0 && <Badge variant="secondary">{approvedLeave.length} on approved leave</Badge>}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {leaveUnavailable && <p role="alert" className="mb-3 text-sm text-muted-foreground">Could not verify today’s approved leave. <Button variant="outline" size="sm" onClick={retryLeave}>Retry</Button></p>}
        {leaveLoading && !isLoading && <p role="status" className="mb-3 text-sm text-muted-foreground">Checking today’s approved leave…</p>}
        {unavailable ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Could not verify today’s check-ins. <Button variant="outline" size="sm" onClick={retryAttendance}>Retry check-ins</Button>
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !records.length && !leaveOnly.length ? (
          <p className="text-sm text-muted-foreground">Nobody has signed in yet today.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {records.map((rec) => {
              const st = statusOf(rec);
              const leave = byDay.get(siteVisitLeaveKey(rec.staffKey,rec.workDate));
              return (
                <div key={rec.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{rec.staffName ?? rec.staffKey}</span>
                    <span className="flex flex-wrap justify-end gap-1">
                      {leave && <Badge variant="secondary">{attendanceLeaveLabel(leave)}</Badge>}
                      {(rec.signInAt || !leave) && <Badge variant={st.variant}>{st.label}</Badge>}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {timeStr(rec.signInAt)}
                    {rec.signOutAt && ` — ${timeStr(rec.signOutAt)}`}
                    {timing.get(rec.id)?.status === 'late' && ' · Late'}
                    {timing.get(rec.id)?.status === 'unknown' && ' · Timing not verified'}
                    {(rec.isOffSiteIn || rec.isOffSiteOut) && ' · Off-site'}
                  </div>
                  {rec.signInReason && <div className="mt-1 text-xs text-muted-foreground italic">{rec.signInReason}</div>}
                  {rec.lateReason && <div className="mt-1 text-xs text-muted-foreground italic">Recorded late reason: {rec.lateReason}</div>}
                </div>
              );
            })}
            {leaveOnly.map((row) => <div key={siteVisitLeaveKey(row.staff_key,row.leave_date)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <span className="text-sm font-medium">{row.staff_name}</span>
              <Badge variant="secondary">{attendanceLeaveLabel(row)}</Badge>
            </div>)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
