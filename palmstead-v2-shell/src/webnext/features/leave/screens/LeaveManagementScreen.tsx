"use client";

import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AlertTriangle, CalendarClock, FileText, Settings, Siren, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { SubmitButton } from '@/components/submit-button';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useDecideLeaveRequest, useLeaveRequests, useRescheduleLeaveRequest } from '../hooks/useLeaveRequests';
import { useDownloadLeaveLetterPdf } from '../hooks/useLeaveLetterPdf';
import { LeavePlanExport } from '../components/LeavePlanExport';
import { LeaveRequestsDataTable } from '../components/LeaveRequestsDataTable';
import { existingLeaveClosureDates } from '../lib/existingLeaveClosures';
import { companyClosuresForYear, leaveUpcomingForAll } from '../lib/leaveLogic';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { ghanaHolidayMapForYear, isWeekendIso } from '../../../shared/lib/ghanaHolidays';
import { exactLeaveCalendarDays, leavePlanningDay } from '../lib/leavePlanningDates';
import { leaveErrorMessage } from '../lib/leaveErrors';
import { fmtLongDate } from '../../../shared/lib/format';
import type { LeaveRequest } from '../../../types/domain';

function dateRangeLabel(r: LeaveRequest): string {
  const first = r.dates[0] ?? '';
  const last = r.dates[r.dates.length - 1] ?? '';
  if (!first) return '';
  return last && last !== first ? `${fmtLongDate(first)} to ${fmtLongDate(last)}` : fmtLongDate(first);
}

function useActiveAgentRoster() {
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    queryKey: ['leaveAgentRoster'],
    queryFn: async () => (await getDataSource(demoMode).staff.listAll()).filter((s) => s.role === 'agent' && s.active),
  });
}

// Plan Part 4, rebuilt on the shell's real shadcn components after the
// 2026-10-08 correction -- same AdminOverviewPage composition pattern
// (PageHeader + StatCard row + pending-decisions list) adapted from
// Shreyasmark1/leave-management-system's admin page.
export function LeaveManagementScreen() {
  const { data: roster } = useActiveAgentRoster();
  const requests = useLeaveRequests();
  const closures = useLeaveHolidays();
  const requestReadFailed = requests.isError || requests.isPaused;
  const requestsVerified = requests.isSuccess && !requestReadFailed;

  const ghanaToday = leavePlanningDay();
  const year = Number(ghanaToday.slice(0, 4));
  const all = requestsVerified ? requests.data : [];
  const visible = all.filter((r) => r.status !== 'planned');
  const reviewClosures = closures.isSuccess ? closures.data : undefined;
  const heldPlans = all.filter((r) => r.status === 'planned').map((request) => ({
    request, dates: existingLeaveClosureDates(request, reviewClosures),
  })).filter(({ dates }) => dates.length > 0);
  const pending = visible.filter((r) => r.status === 'pending').sort((a, b) => {
    if (a.isEmergency !== b.isEmergency) return a.isEmergency ? -1 : 1;
    if (Boolean(a.autoSubmittedAt) !== Boolean(b.autoSubmittedAt)) return a.autoSubmittedAt ? -1 : 1;
    return (a.dates[0] ?? '').localeCompare(b.dates[0] ?? '') || a.createdAt.localeCompare(b.createdAt);
  });

  const upcoming = useMemo(() => leaveUpcomingForAll(
    visible.filter((request) => existingLeaveClosureDates(request, reviewClosures).length === 0), ghanaToday, 7,
  ), [visible, ghanaToday, reviewClosures]);
  const emergencies = useMemo(
    () => [...visible.filter((r) => r.isEmergency)].sort((a, b) => (a.status === 'pending' ? -1 : b.status === 'pending' ? 1 : b.createdAt.localeCompare(a.createdAt))),
    [visible],
  );
  const pendingEmergencyCount = emergencies.filter((r) => r.status === 'pending').length;

  return (
    <div>
      <PageHeader
        title="Management"
        description={`Every staff member's ${year} leave plan, at a glance`}
        action={
          <div className="flex flex-wrap gap-2">
            <LeavePlanExport year={year} team />
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/management/reports">Reports</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/management/requests">Company-wide requests</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/management/calendar">Team calendar</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/management/reminders">Reminders</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/leave/management/settings">
                <Settings />
                Settings
              </Link>
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Staff" value={roster?.length ?? 0} icon={Users} />
        <StatCard label="Leave coming up" value={requestsVerified ? upcoming.length : "—"} icon={CalendarClock} />
        <StatCard label="Emergency pending" value={requestsVerified ? pendingEmergencyCount : "—"} icon={AlertTriangle} />
      </div>

      {requestReadFailed && <Alert className="mb-6">
        <AlertTriangle />
        <AlertTitle>Leave requests could not be verified</AlertTitle>
        <AlertDescription>
          Pending decisions and request totals are unavailable. This does not mean there are no requests.
          <Button className="mt-2 w-fit" size="sm" variant="outline" disabled={requests.isFetching || requests.isPaused} onClick={() => void requests.refetch()}>Retry leave requests</Button>
        </AlertDescription>
      </Alert>}
      {!requestsVerified && !requestReadFailed && <p role="status" className="mb-6 text-sm text-muted-foreground">Loading leave requests…</p>}
      {heldPlans.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>Planned leave needs new dates</CardTitle>
            <CardDescription>These plans are still saved and will not be sent for approval while they include a closure.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {heldPlans.map(({ request, dates }) => (
              <div key={request.id} className="rounded-lg border p-3 text-sm">
                <Link href={`/dashboard/leave/requests/${request.id}`} className="font-medium text-primary underline">
                  {request.agentName}
                </Link>
                <p className="mt-1 text-muted-foreground">Closure: {dates.map(fmtLongDate).join(', ')}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {pending.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Pending decisions</CardTitle>
            <CardDescription>Approve, decline, or reschedule</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {pending.map((r) => (
              <PendingRequestRow key={r.id} request={r} />
            ))}
          </CardContent>
        </Card>
      )}

      {upcoming.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Coming up in the next 7 days</CardTitle>
          </CardHeader>
          <CardContent>
            <LeaveRequestsDataTable requests={upcoming.map((u) => u.request)} showAgent emptyMessage="Nobody has leave coming up." />
          </CardContent>
        </Card>
      )}

      {emergencies.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Siren className="size-4 text-destructive" />
              Emergency leave
            </CardTitle>
          </CardHeader>
          <CardContent>
            <LeaveRequestsDataTable requests={emergencies} showAgent emptyMessage="No emergency leave on record." />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Every staff member</CardTitle>
          <CardDescription>{roster?.length ?? 0} active staff — per-person countdown, request history, and filters</CardDescription>
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <Link href="/dashboard/leave/management/requests">
                <FileText />
                Open full roster
              </Link>
            </Button>
          </CardAction>
        </CardHeader>
      </Card>
    </div>
  );
}

// One screen, one action -- Plan Part 4. Approve/decline/reschedule all
// live directly on the pending row itself, no separate review modal.
function PendingRequestRow({ request }: { request: LeaveRequest }) {
  const decide = useDecideLeaveRequest();
  const reschedule = useRescheduleLeaveRequest();
  const downloadLetter = useDownloadLeaveLetterPdf();
  const [pendingAction, setPendingAction] = useState<'decline' | 'reschedule' | null>(null);
  const [note, setNote] = useState('');
  const [deductQuota, setDeductQuota] = useState(request.deductQuota);
  const [rescheduleDates, setRescheduleDates] = useState<string[]>([]);
  const [newDateInput, setNewDateInput] = useState('');
  const [rescheduleMode, setRescheduleMode] = useState<'staff' | 'manager' | null>(null);
  const { data: config } = useConfig();
  const closures = useLeaveHolidays();
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const busy = decide.isPending || reschedule.isPending;
  const quotaCheckboxId = useId();
  const heldDates = existingLeaveClosureDates(request, closures.isSuccess ? closures.data : undefined);

  function approve() {
    decide.mutate({ id: request.id, outcome: 'approved', agentKey: request.agentKey, agentName: request.agentName, daysCount: request.daysCount, year: request.year, deductQuota });
  }
  function cancelPending() {
    setPendingAction(null);
    setNote('');
    setRescheduleDates([]);
    setNewDateInput('');
    setRescheduleMode(null);
    setRescheduleError(null);
  }
  function confirmDecline() {
    decide.mutate({ id: request.id, outcome: 'declined', agentKey: request.agentKey, agentName: request.agentName, daysCount: request.daysCount, year: request.year, note: note.trim() || undefined }, { onSuccess: cancelPending });
  }
  function replacementDateError(date: string): string | null {
    if (!exactLeaveCalendarDays([date]).length || date < leavePlanningDay()) return 'Choose today or a future date.';
    if (isWeekendIso(date)) return 'Choose a working day from Monday to Friday.';
    if (rescheduleDates[0] && !date.startsWith(rescheduleDates[0].slice(0, 4) + '-'))
      return 'Keep replacement dates in one calendar year.';
    if (!config || !closures.isSuccess || closures.isPaused) return 'The holiday calendar is unavailable. Try again before approving new dates.';
    const closure = closures.data.find((day) => day.holidayDate === date);
    if (request.isEmergency && closure) return `${closure.name} is not an available leave date.`;
    const year = Number(date.slice(0, 4));
    const holiday = ghanaHolidayMapForYear(year, config.eidWindows, companyClosuresForYear(closures.data, year)).get(date);
    if (holiday && !request.isEmergency && !(holiday.isEid && config.eidObservingStaff.includes(request.agentKey)))
      return `${holiday.name} is not an available leave date.`;
    return null;
  }
  function addRescheduleDate() {
    if (!newDateInput) return;
    const invalid = replacementDateError(newDateInput);
    if (invalid) return setRescheduleError(invalid);
    if (rescheduleDates.includes(newDateInput)) return setRescheduleError('This date is already selected.');
    if (rescheduleDates.length >= request.daysCount) return setRescheduleError('Remove a selected date before adding another.');
    setRescheduleError(null);
    setRescheduleDates((prev) => [...prev, newDateInput].sort());
    setNewDateInput('');
  }
  function confirmReschedule() {
    setRescheduleError(null);
    if (!rescheduleMode) return setRescheduleError('Choose who will select the replacement dates.');
    if (!note.trim()) return setRescheduleError('Please give a reason for the reschedule.');
    if (rescheduleMode === 'manager') {
      if (newDateInput) return setRescheduleError('Add or clear the date you typed before confirming.');
      if (rescheduleDates.length !== request.daysCount) {
        return setRescheduleError(`Choose exactly ${request.daysCount} replacement working day(s) to retain the reserved allowance.`);
      }
      const invalid = rescheduleDates.map(replacementDateError).find(Boolean);
      if (invalid) return setRescheduleError(invalid);
    }
    reschedule.mutate({
      id: request.id,
      note: note.trim(),
      newDates: rescheduleMode === 'manager' ? rescheduleDates : null,
      deductQuota,
      agentKey: request.agentKey,
      agentName: request.agentName,
      daysCount: request.daysCount,
      year: request.year,
    }, { onSuccess: cancelPending });
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border p-4">
      <div className="min-w-0 basis-56 flex-1">
        <div className="flex flex-wrap items-center gap-2 break-words font-medium">
          {request.agentName}
          {request.autoSubmittedAt && <Badge variant="secondary">Sent from leave plan</Badge>}
          {request.isEmergency && <Badge variant="destructive">Emergency</Badge>}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">
          {request.daysCount} day{request.daysCount === 1 ? '' : 's'} &middot; {dateRangeLabel(request)}
        </div>
        {request.letterText && (
          <Button variant="link" size="sm" className="mt-1 h-auto px-0" disabled={downloadLetter.isPending} onClick={() => downloadLetter.mutate(request)}>
            <FileText className="size-3.5" />
            {downloadLetter.isPending ? 'Preparing…' : 'Leave request letter'}
          </Button>
        )}
        {heldDates.length > 0 && (
          <p role="status" className="mt-2 text-sm font-medium text-destructive">
            Dates need review: {heldDates.map(fmtLongDate).join(', ')}. Reschedule before approving.
          </p>
        )}
        {(decide.isError || reschedule.isError) && (
          <Alert variant="destructive" className="mt-3">
            <AlertTriangle />
            <AlertTitle>The decision could not be saved</AlertTitle>
            <AlertDescription>{leaveErrorMessage(decide.error ?? reschedule.error)}</AlertDescription>
          </Alert>
        )}
        {request.isEmergency && (
          <label htmlFor={quotaCheckboxId} className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <Checkbox id={quotaCheckboxId} checked={deductQuota} onCheckedChange={(v) => setDeductQuota(v === true)} />
            Count against annual quota
          </label>
        )}
        {pendingAction === 'decline' && (
          <div className="mt-3 grid max-w-md gap-2">
            <Textarea aria-label="Reason for declining" placeholder="Reason for declining (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={cancelPending}>
                Cancel
              </Button>
              <SubmitButton size="sm" type="button" loading={decide.isPending} onClick={confirmDecline}>
                Confirm decline
              </SubmitButton>
            </div>
          </div>
        )}
        {pendingAction === 'reschedule' && (
          <div className="mt-3 grid max-w-md gap-2">
            <Textarea aria-label="Reason for reschedule" required placeholder="Reason for reschedule (required)" value={note} onChange={(e) => setNote(e.target.value)} />
            <fieldset className="grid gap-2 text-sm">
              <legend className="mb-2 font-medium">Who will choose the new dates?</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name={`replacement-${request.id}`} checked={rescheduleMode === 'staff'}
                  onChange={() => { setRescheduleMode('staff'); setRescheduleDates([]); setNewDateInput(''); setRescheduleError(null); }} />
                Ask staff to choose
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name={`replacement-${request.id}`} checked={rescheduleMode === 'manager'}
                  onChange={() => { setRescheduleMode('manager'); setRescheduleError(null); }} />
                Set dates and approve
              </label>
            </fieldset>
            {rescheduleMode === 'manager' && <>
              <p className="text-xs text-muted-foreground">Select exactly {request.daysCount} working day{request.daysCount === 1 ? '' : 's'}. The original letter is retained.</p>
              <div className="flex flex-wrap gap-2">
                <Input type="date" min={leavePlanningDay()} aria-label="Replacement leave date" className="min-w-36 flex-1"
                  value={newDateInput} onChange={(e) => { setNewDateInput(e.target.value); setRescheduleError(null); }} />
                <Button type="button" variant="outline" size="sm" onClick={addRescheduleDate} disabled={!newDateInput || busy}>Add date</Button>
              </div>
              {(closures.isError || closures.isPaused) && <p role="alert" className="text-sm text-destructive">
                The holiday calendar could not be checked. <Button size="sm" type="button" variant="link" disabled={closures.isPaused} onClick={() => void closures.refetch()}>Retry calendar</Button>
              </p>}
              <div className="flex flex-wrap gap-1.5" aria-label="Selected replacement dates">
                {rescheduleDates.map((d) => (
                  <Button key={d} type="button" size="sm" variant="outline"
                    onClick={() => { setRescheduleDates((prev) => prev.filter((x) => x !== d)); setRescheduleError(null); }}
                    aria-label={`Remove ${d}`}>{d} ×</Button>
                ))}
              </div>
            </>}
            {rescheduleError && <p role="alert" className="text-xs text-destructive">{rescheduleError}</p>}
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={cancelPending}>
                Cancel
              </Button>
              <SubmitButton size="sm" type="button" loading={reschedule.isPending} disabled={!rescheduleMode} onClick={confirmReschedule}>
                {rescheduleMode === 'manager' ? 'Reschedule & approve' : rescheduleMode === 'staff' ? 'Ask to reschedule' : 'Confirm reschedule'}
              </SubmitButton>
            </div>
          </div>
        )}
      </div>
      {!pendingAction && (
        <div className="flex flex-col gap-2">
          <SubmitButton size="sm" type="button" loading={busy} disabled={heldDates.length > 0} onClick={approve}>
            Approve
          </SubmitButton>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setPendingAction('decline')}>
            Decline
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setPendingAction('reschedule')}>
            Reschedule
          </Button>
        </div>
      )}
    </div>
  );
}
