"use client";

import { leaveErrorMessage } from '../lib/leaveErrors';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { SubmitButton } from '@/components/submit-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useCreateLeaveRequest, useLeaveConflictDates, useLeaveRequests } from '../hooks/useLeaveRequests';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { LeaveCalendar } from './LeaveCalendar';
import { LeaveBalanceCard } from './LeaveBalanceCard';
import { buildLeaveLetterText } from '../lib/leaveLetterPdf';
import { leaveSelectionYear } from '../lib/leaveDates';
import { companyClosuresForYear, leaveDatesConflictReason, leaveDaysConfirmedUsed, leaveDaysRemaining, leaveDaysReserved } from '../lib/leaveLogic';
import { fmtLongDate } from '../../../shared/lib/format';
import { leavePlanningDay, leaveRequestInitialPeriod, scheduledLeaveSubmission } from '../lib/leavePlanningDates';

// Extracted from LeaveScreen.tsx's real NewLeaveForm -- same logic, now its
// own route (/dashboard/leave/requests/new), rebuilt on the shell's real
// shadcn Card/Button after the 2026-10-08 correction. LeaveCalendar stays
// a genuinely custom widget (no equivalent in the reference repo or the
// shell's own component library).
export function LeaveNewRequestForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const create = useCreateLeaveRequest();
  const letterReviewId = useId();
  const profile = useSessionStore((s) => s.profile);
  const { data: config } = useConfig();
  const { data: requests } = useLeaveRequests();
  const { data: companyClosures } = useLeaveHolidays();
  const monthParam = searchParams.get('month');
  const yearParam = searchParams.get('year');
  const fromPlanner = searchParams.get('intent') === 'plan';
  const [planningToday, setPlanningToday] = useState(() => leavePlanningDay());
  const [period, setPeriod] = useState(() => leaveRequestInitialPeriod(yearParam, monthParam, planningToday));
  const { year, month } = period;
  const [calendarVersion, setCalendarVersion] = useState(0);
  const [letterDay, setLetterDay] = useState(planningToday);
  // Advance the Ghana-day reference while this tab stays open or returns
  // from the background, without overwriting the deliberately viewed month,
  // chosen dates or edited letter.
  useEffect(() => {
    const sync = () => setPlanningToday(leavePlanningDay());
    const interval = window.setInterval(sync, 15_000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [letterText, setLetterText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const all = requests ?? [];
  const conflictQuery = useLeaveConflictDates(year);
  const conflictDates = conflictQuery.data ?? [];
  const selectionYear = leaveSelectionYear(selectedDates) ?? year;
  const selectedAvailability = useLeaveConflictDates(selectionYear);
  const secureConflicts = new Set(selectedAvailability.data ?? []);

  function toggleDate(iso: string) {
    // Check the fresh Ghana day even if a sleeping tab's timer has not run.
    if (!selectedDates.includes(iso) && iso < leavePlanningDay()) {
      setError('That date has passed in Ghana. Choose today or another future date.');
      return;
    }
    if (!selectedDates.includes(iso) && leaveSelectionYear([...selectedDates, iso]) === null) {
      setError('Choose dates from one calendar year. Clear your selected dates before planning another year.');
      return;
    }
    setLetterDay(leavePlanningDay());
    setSelectedDates((prev) => (prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso]));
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
    setPeriod({ year: y, month: m });
  }

  const agentKey = profile?.key ?? '';
  const remaining = config ? leaveDaysRemaining(config, all, agentKey, selectionYear) : null;
  const reserved = config ? leaveDaysReserved(all, agentKey, selectionYear) : 0;
  const confirmedUsed = leaveDaysConfirmedUsed(all, agentKey, selectionYear, planningToday);
  const sortedDates = selectedDates.slice().sort();
  const submission = fromPlanner ? scheduledLeaveSubmission(sortedDates, planningToday) : null;
  const generatedLetter = profile && sortedDates.length
    ? buildLeaveLetterText(profile.name, sortedDates, selectionYear, config?.quoteCompanyName, letterDay)
    : '';

  useEffect(() => {
    setLetterText(generatedLetter);
  }, [generatedLetter]);

  async function submit(asDraft: boolean) {
    if (!config || !profile) return;
    if (!selectedDates.length) {
      setError('Pick at least one date first');
      return;
    }
    if (sortedDates[0] < leavePlanningDay()) {
      setPlanningToday(leavePlanningDay());
      setError('A selected date has passed in Ghana. Remove past dates before saving or sending.');
      return;
    }
    if (leaveSelectionYear(selectedDates) === null) {
      setError('Each request must contain valid dates from one calendar year.');
      return;
    }
    if (!selectedAvailability.isSuccess) {
      setError('Team availability could not be checked. Retry availability before submitting.');
      return;
    }
    if (selectedDates.length > (remaining ?? 0)) {
      setError(`That's ${selectedDates.length} day(s), but you only have ${remaining} left for ${selectionYear}.`);
      return;
    }
    const conflict = leaveDatesConflictReason(config, all, selectedDates, agentKey, selectionYear, companyClosuresForYear(companyClosures ?? [], selectionYear), secureConflicts);
    if (conflict) {
      setError(`${conflict} Please adjust your selection.`);
      return;
    }
    const dates = sortedDates;
    try {
      await create.mutateAsync({ dates, letterText: letterText || generatedLetter, asDraft });
      router.push(asDraft && fromPlanner ? `/dashboard/leave/plan?year=${selectionYear}` : '/dashboard/leave/requests');
    } catch (error) {
      setError(leaveErrorMessage(error));
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Ghana date: {fmtLongDate(planningToday)}</span>
        {(year !== Number(planningToday.slice(0, 4)) || month !== Number(planningToday.slice(5, 7)) - 1) &&
          <Button type="button" variant="outline" size="sm" onClick={() => {
            const current = leavePlanningDay();
            setPlanningToday(current);
            setPeriod(leaveRequestInitialPeriod(null, null, current));
            setCalendarVersion(v => v + 1);
          }}>Go to current Ghana month</Button>}
      </div>
      <p className="text-sm text-muted-foreground">Annual allowance for {selectionYear}. Submit separate requests for different calendar years.</p>
      {config && <LeaveBalanceCard total={config.leaveTotalDays} reserved={reserved} remaining={remaining ?? 0} confirmedUsed={confirmedUsed} />}
      <Card>
        <CardContent>
          {config ? (
            <LeaveCalendar key={calendarVersion} ghanaDay={planningToday} year={year} month={month} onNavMonth={navMonth} requests={all} agentKey={agentKey} config={config} selectedDates={selectedDates} onToggleDate={toggleDate} companyClosures={companyClosures} secureConflictDates={conflictDates} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
          {(conflictQuery.isPending || selectedAvailability.isPending) && <p className="mt-2 text-sm text-muted-foreground">Checking team availability…</p>}
          {(conflictQuery.isError || selectedAvailability.isError) && (
            <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive">
              Team availability could not be checked.
              <Button type="button" size="sm" variant="outline" onClick={() => {
                if (conflictQuery.isError) void conflictQuery.refetch();
                if (selectedAvailability.isError && selectionYear !== year) void selectedAvailability.refetch();
              }}>Retry availability</Button>
            </div>
          )}
          {selectedDates.length > 0 && (
            <div className="mt-4 grid gap-2">
              <div>
                <label htmlFor={letterReviewId} className="text-sm font-medium">Review your leave letter</label>
                <p className="text-xs text-muted-foreground">The letter is prepared from your selected dates. Review or correct it before saving or sending.</p>
              </div>
              <Textarea
                id={letterReviewId}
                className="min-h-64 leading-6"
                value={letterText}
                onChange={(event) => setLetterText(event.target.value)}
                aria-describedby={`${letterReviewId}-help`}
              />
              <p id={`${letterReviewId}-help`} className="sr-only">This is your generated leave request letter. You can edit it before submitting.</p>
            </div>
          )}
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          {fromPlanner && <div className="mt-4 grid gap-1 text-sm">
            <p className="text-muted-foreground">The letter stays with your plan. Leave is not granted until Management approves.</p>
            <p role="status" aria-atomic="true" className={submission?.state === 'due' && submission.target < planningToday ? 'font-medium text-foreground' : 'text-muted-foreground'}>
              {!submission ? 'Select your dates to see when the plan can go to Management.'
                : submission.state === 'expired' ? 'The first date has passed. Choose new dates.'
                : submission.target < planningToday
                  ? `Less than seven days’ notice. To give Management a full week, save by ${fmtLongDate(submission.target)}. A plan saved now can be picked up on the next scheduled check.`
                : submission.state === 'due'
                  ? 'Today is the seven-day mark. A saved plan can be picked up on the next scheduled check.'
                  : `Scheduled submission: ${fmtLongDate(submission.target)}. Management reviews your plan before leave starts.`}
            </p>
          </div>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" disabled={create.isPending || !config || !selectedAvailability.isSuccess} onClick={() => submit(true)}>
              {fromPlanner ? "Save to annual plan" : "Save as Draft"}
            </Button>
            <SubmitButton type="button" loading={create.isPending} disabled={!config || !selectedAvailability.isSuccess} onClick={() => submit(false)}>
              Send request
            </SubmitButton>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
