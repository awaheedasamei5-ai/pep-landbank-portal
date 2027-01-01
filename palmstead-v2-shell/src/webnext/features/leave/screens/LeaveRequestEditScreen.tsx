"use client";

import { leaveErrorMessage } from '../lib/leaveErrors';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';
import { SubmitButton } from '@/components/submit-button';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { useLeaveConflictDates, useLeaveRequests, useSubmitRescheduledLeave, useUpdatePlannedLeave } from '../hooks/useLeaveRequests';
import { LeaveCalendar } from '../components/LeaveCalendar';
import { companyClosuresForYear, leaveDatesConflictReason } from '../lib/leaveLogic';
import { leaveSelectionYear } from '../lib/leaveDates';
import { fmtLongDate } from '../../../shared/lib/format';
import { leavePlanningDay, leaveRequestInitialPeriod } from '../lib/leavePlanningDates';
import { buildLeaveLetterText } from '../lib/leaveLetterPdf';
import { revisePlannedLeaveLetter, reviewedLetterMatchesDates, sameLeaveDates, samePlannedLeaveSnapshot, type PlannedLeaveSnapshot } from '../lib/leavePlanEdit';

// Edit a still-'planned' draft's dates -- only ever reachable from the
// detail page's own "Edit dates" link, which only shows while status is
// 'planned' (same scope as delete-planned). Reuses the same calendar
// picker as New Request.
export function LeaveRequestEditScreen() {
  const router = useRouter();
  const { id: requestId } = useParams<{ id: string }>();
  const profile = useSessionStore((s) => s.profile);
  const { data: config } = useConfig();
  const requestsQuery = useLeaveRequests();
  const requests = requestsQuery.data;
  const holidayQuery = useLeaveHolidays();
  const holidaysVerified = holidayQuery.isSuccess && !holidayQuery.isPaused;
  const companyClosures = holidayQuery.data ?? [];
  const update = useUpdatePlannedLeave();
  const submitReschedule = useSubmitRescheduledLeave();

  const request = (requests ?? []).find((r) => r.id === requestId);
  const agentKey = profile?.key ?? '';

  const [planningToday, setPlanningToday] = useState(leavePlanningDay);
  const [year, setYear] = useState(() => leaveRequestInitialPeriod(null, null).year);
  const [month, setMonth] = useState(() => leaveRequestInitialPeriod(null, null).month);
  const [snapshot, setSnapshot] = useState<PlannedLeaveSnapshot | null>(null);
  const [letterText, setLetterText] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [letterDates, setLetterDates] = useState<string[]>([]);
  const letterId = useId();
  const saveLock = useRef(false);
  useEffect(() => {
    const sync = () => setPlanningToday(leavePlanningDay());
    const timer = window.setInterval(sync, 15000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', sync); document.removeEventListener('visibilitychange', sync); };
  }, []);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const conflictQuery = useLeaveConflictDates(year, requestId);
  const conflictDates = conflictQuery.data ?? [];
  const selectionYear = leaveSelectionYear(selectedDates) ?? year;
  const selectedAvailability = useLeaveConflictDates(selectionYear, requestId);

  useEffect(() => {
    if (request && !initialized) {
      setSelectedDates(request.status === 'rescheduled' ? [] : request.dates);
      if (request.status === 'planned') {
        setSnapshot({ id: request.id, agentKey: request.agentKey, status: request.status, dates: [...request.dates], letterText: request.letterText });
        setLetterText(request.letterText ?? '');
        setLetterDates([...request.dates]);
      }
      const first = request.status === 'rescheduled' ? undefined : request.dates[0];
      if (first) {
        setYear(Number(first.slice(0, 4)));
        setMonth(Number(first.slice(5, 7)) - 1);
      }
      setInitialized(true);
    }
  }, [request, initialized]);

  const unchanged = !!snapshot && sameLeaveDates(snapshot.dates, selectedDates);
  const stale = !!snapshot && !samePlannedLeaveSnapshot(snapshot, request ?? null);
  const changingPlan = request?.status === 'planned' && !!snapshot && !unchanged;
  const busy = update.isPending || submitReschedule.isPending;

  function toggleDate(iso: string) {
    if (busy || saveLock.current) return;
    if (!selectedDates.includes(iso) && iso < leavePlanningDay()) { setError('That date has passed in Ghana.'); return; }
    if (!selectedDates.includes(iso) && leaveSelectionYear([...selectedDates, iso]) === null) {
      setError('Choose replacement dates from one calendar year. Clear your selection before choosing another year.');
      return;
    }
    const next = selectedDates.includes(iso) ? selectedDates.filter(d => d !== iso) : [...selectedDates, iso];
    if (snapshot && request?.status === 'planned') {
      setReviewed(false);
      if (next.length) {
        setLetterText(letterText.trim() ? revisePlannedLeaveLetter(letterText, letterDates, next) : buildLeaveLetterText(profile?.name ?? request.agentName, next, leaveSelectionYear(next) ?? year, config?.quoteCompanyName, leavePlanningDay()));
        setLetterDates(next);
      }
    }
    setSelectedDates(next);
    setError(null);
  }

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

  function save() {
    if (!config || !request || saveLock.current || busy) return;
    if (request.status === 'planned') {
      if (!snapshot || stale) { setError('The saved plan changed. Go back and reopen it before editing.'); return; }
      if (unchanged) { router.push(`/dashboard/leave/requests/${request.id}`); return; }
      if (!reviewed || !reviewedLetterMatchesDates(letterText, snapshot.dates, selectedDates)) { setError('Review the updated letter and confirm the selected dates before saving.'); return; }
      if (selectedDates.some(d => d < leavePlanningDay())) { setError('A selected date has passed in Ghana. Remove past dates before saving.'); return; }
    }
    if (!holidaysVerified) {
      setError('The holiday calendar must be checked before saving dates.');
      return;
    }
    if (request.isEmergency && companyClosures.some((holiday) => selectedDates.includes(holiday.holidayDate))) {
      setError('Remove the company closure from your selected dates before saving.');
      return;
    }
    if (!selectedDates.length) {
      setError('Pick at least one date.');
      return;
    }
    if (leaveSelectionYear(selectedDates) === null) {
      setError('Each request must contain valid dates from one calendar year.');
      return;
    }
    if (!request.isEmergency && (!selectedAvailability.isSuccess || selectedAvailability.isPaused)) {
      setError('Team availability could not be checked. Reconnect or retry availability before sending these dates.');
      return;
    }
    if (request.status === 'rescheduled' && selectedDates.length !== request.daysCount) {
      setError(`Choose ${request.daysCount} replacement working day${request.daysCount === 1 ? '' : 's'} to keep the reserved allowance unchanged.`);
      return;
    }
    const conflict = leaveDatesConflictReason(config, (requests ?? []).filter((r) => r.id !== request.id), selectedDates, agentKey, selectionYear, companyClosuresForYear(companyClosures ?? [], selectionYear), new Set(selectedAvailability.data ?? []));
    if (conflict && !request.isEmergency) {
      setError(`${conflict} Please adjust your selection.`);
      return;
    }
    saveLock.current = true;
    const callbacks = {
      onSuccess: () => router.push(`/dashboard/leave/requests/${request.id}`),
      onError: (error: unknown) => { saveLock.current = false; setError(leaveErrorMessage(error)); },
    };
    if (request.status === 'rescheduled') {
      submitReschedule.mutate({ id: request.id, dates: selectedDates }, callbacks);
    } else {
      update.mutate({ snapshot: snapshot!, dates: selectedDates.slice().sort(), letterText }, callbacks);
    }
  }

  if (!request || requestsQuery.isError || requestsQuery.isPaused) {
    if (requestsQuery.isPending && !requestsQuery.isPaused) return <p role="status">Loading this request…</p>;
    return <div className="space-y-2">
      <p role="alert">{requestsQuery.isError || requestsQuery.isPaused ? 'This request could not be verified.' : 'This request is not available.'}</p>
      {requestsQuery.isError && <Button variant="outline" onClick={() => void requestsQuery.refetch()}>Retry request</Button>}
      <Button asChild variant="ghost"><Link href="/dashboard/leave/requests">Back to My requests</Link></Button>
    </div>;
  }
  if (request.agentKey !== agentKey) return <p role="alert">Only the requester can edit these dates.</p>;
  if (request.status !== 'planned' && request.status !== 'rescheduled') {
    return (
      <div>
        <Button asChild variant="ghost" size="sm" className="mb-2">
          <Link href={`/dashboard/leave/requests/${request.id}`}>
            <ArrowLeft />
            Back
          </Link>
        </Button>
        <p className="text-sm text-muted-foreground">This request has already been sent and can no longer be edited.</p>
      </div>
    );
  }

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href={`/dashboard/leave/requests/${request.id}`}>
          <ArrowLeft />
          Back
        </Link>
      </Button>
      <PageHeader title={request.status === 'rescheduled' ? 'Choose replacement dates' : 'Edit planned dates'} description={request.status === 'rescheduled' ? `Choose ${request.daysCount} working day${request.daysCount === 1 ? '' : 's'} to send back to Management for a decision.` : 'Update the dates on your saved plan.'} />
      <Card>
        <CardContent>
          {request.status === 'rescheduled' && <p className="mb-4 text-sm text-muted-foreground">Your original letter and emergency reason are retained. Replacement dates are sent as a separate schedule for Management to review.</p>}
          {config && (
            <LeaveCalendar
              year={year}
              month={month}
              onNavMonth={navMonth}
              requests={(requests ?? []).filter((r) => r.id !== request.id)}
              agentKey={agentKey}
              config={config}
              selectedDates={selectedDates}
              onToggleDate={toggleDate}
              companyClosures={companyClosures}
              secureConflictDates={conflictDates}
              isEmergency={request.isEmergency}
              {...(request.status === 'planned' ? { ghanaDay: planningToday } : {})}
            />
          )}
          {!holidaysVerified && (
            <div role={holidayQuery.isError || holidayQuery.isPaused ? 'alert' : 'status'} className="mt-2 text-sm">
              {holidayQuery.isError || holidayQuery.isPaused ? 'The holiday calendar could not be checked. Your dates are still here.' : 'Checking the holiday calendar…'}
              {(holidayQuery.isError || holidayQuery.isPaused) && <Button type="button" size="sm" variant="outline" onClick={() => void holidayQuery.refetch()}>Retry holiday calendar</Button>}
            </div>
          )}
          {!request.isEmergency && (conflictQuery.isPending || selectedAvailability.isPending) && <p className="mt-2 text-sm text-muted-foreground">Checking team availability…</p>}
          {!request.isEmergency && (conflictQuery.isError || selectedAvailability.isError) && (
            <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive">
              Team availability could not be checked.
              <Button type="button" size="sm" variant="outline" onClick={() => {
                if (conflictQuery.isError) void conflictQuery.refetch();
                if (selectedAvailability.isError && selectionYear !== year) void selectedAvailability.refetch();
              }}>Retry availability</Button>
            </div>
          )}
          {selectedAvailability.isPaused && !request.isEmergency && <p role="status" className="mt-2 text-sm text-muted-foreground">Reconnect to check your selected dates before sending.</p>}
          {stale && <p role="alert" className="mt-2 text-sm text-destructive">The saved plan changed. Go back and reopen it before editing.</p>}
          {changingPlan && selectedDates.length > 0 && (
            <div className="mt-4 space-y-3 rounded-lg border p-3">
              <p className="text-sm font-medium">Review your updated leave letter</p>
              <p className="text-xs text-muted-foreground">Selected dates: {selectedDates.slice().sort().map(fmtLongDate).join(', ')}. Keep your handover details and update any custom date or day-count wording before saving.</p>
              {snapshot.letterText && <details className="text-sm"><summary className="cursor-pointer font-medium">View original saved letter</summary><p className="mt-2 whitespace-pre-wrap break-words">{snapshot.letterText}</p></details>}
              <label htmlFor={letterId} className="text-sm">Updated leave letter</label>
              <Textarea id={letterId} rows={10} value={letterText} disabled={busy || stale} onChange={e => { setLetterText(e.target.value); setReviewed(false); setError(null); }} />
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} disabled={busy || stale || !reviewedLetterMatchesDates(letterText, snapshot.dates, selectedDates)} onChange={e => setReviewed(e.target.checked)} className="mt-1" /> I have checked the dates, day count and letter wording.</label>
            </div>
          )}
          {request.status === 'planned' && unchanged && <p className="mt-3 text-sm text-muted-foreground">No date changes. Your saved letter will remain untouched.</p>}
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          <SubmitButton type="button" className="mt-4" disabled={!initialized || stale || (!unchanged && (!holidaysVerified || (!request.isEmergency && (!selectedAvailability.isSuccess || selectedAvailability.isPaused)) || (changingPlan && (!reviewed || !reviewedLetterMatchesDates(letterText, snapshot.dates, selectedDates)))))} loading={busy} onClick={save}>
            {request.status === 'rescheduled' ? 'Send dates to Management' : 'Save changes'}
          </SubmitButton>
        </CardContent>
      </Card>
    </div>
  );
}
