"use client";

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Archive, CalendarDays, Download, FileCheck2, FilePenLine, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { AssignedDraftFeedback } from '../components/AssignedDraftFeedback';
import { dutyReportFeedbackLine, makeAssignedDutyReportPdf, type AssignedDutyReport } from '../lib/assignedDutyReport';

type DutyItem = { duty_id: string; duty_date: string; site: string; state: 'draft' | 'archived' };

async function loadDutyReports(): Promise<DutyItem[]> {
  const { data, error } = await requireSupabase().rpc('site_visit_list_assigned_reports');
  if (error) throw new Error('Could not load duty reports.');
  return (data ?? []) as DutyItem[];
}

async function loadReport(dutyId: string): Promise<AssignedDutyReport> {
  const { data, error } = await requireSupabase().rpc('site_visit_get_assigned_report', { p_duty_id: dutyId });
  if (error?.code === '23514') throw new Error('Palmstead could not verify one exact outing for this duty. Check its site, time and attended bookings.');
  if (error || !data) throw new Error('This duty report is not available to your account.');
  return data as AssignedDutyReport;
}

function DutyEditor({ report, queryKey }: { report: AssignedDutyReport; queryKey: readonly string[] }) {
  const queryClient = useQueryClient();
  const [summary, setSummary] = useState(report.summary);
  const [exportError, setExportError] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const { facts } = report;
  const save = useMutation({
    mutationFn: async (action: 'save' | 'archive') => {
      const base = { p_duty_id: facts.dutyId, p_revision: report.revision };
      const call = action === 'save' ? 'site_visit_save_assigned_report' : 'site_visit_archive_assigned_report';
      const args = action === 'save' ? { ...base, p_summary: summary.trim() } : base;
      const { data, error } = await requireSupabase().rpc(call, args);
      if (error?.code === '40001') throw new Error('Another window changed this report. Copy your notes before reloading.');
      if (error) throw new Error(error.message);
      if (!data) throw new Error('Palmstead could not confirm the saved report. Reload before retrying.');
      return data as AssignedDutyReport;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      void queryClient.invalidateQueries({ queryKey: ['assigned-duty-reports'] });
      setConfirmArchive(false);
    },
  });
  const dirty = summary.trim() !== report.summary;
  function downloadReport() {
    setExportError('');
    try {
      const pdf = makeAssignedDutyReportPdf(report);
      pdf.save(`palmstead-site-visit-closeout-${facts.date}.pdf`);
    } catch {
      setExportError('The PDF could not be generated. The private archive is unchanged.');
    }
  }

  return (
    <section className="mt-5 min-w-0 space-y-5 rounded-2xl border bg-card p-4 sm:p-6" aria-labelledby="selected-duty-report">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="selected-duty-report" className="break-words text-xl font-semibold">{facts.site}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><CalendarDays aria-hidden="true" className="size-4 shrink-0"/> {facts.date} · {facts.visitTime} Ghana time</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold">
          {report.state === 'archived' ? <><FileCheck2 aria-hidden="true" className="size-3.5"/> Archived</> : <><FilePenLine aria-hidden="true" className="size-3.5"/> Draft</>}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Booked', facts.booked], ['Attended', facts.attended],
          ['Did not attend', facts.didNotAttend], ['Attendance unconfirmed', facts.unconfirmed],
        ].map(([label, value]) => <div key={label} className="min-w-0 space-y-1 rounded-xl border bg-muted/35 p-2.5 sm:p-3"><dt className="break-words text-xs text-muted-foreground">{label}</dt><dd className="text-xl font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      <p className="text-sm">{facts.feedbackReceived} attendee responses; {facts.feedbackMissing} attendees without feedback. {dutyReportFeedbackLine(facts)}</p>
      {report.state === 'archived' ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold" role="status">Private report archived.</p>
          <p className="whitespace-pre-wrap break-words text-sm">{report.summary}</p>
          <Button type="button" onClick={downloadReport}><Download aria-hidden="true" /> Download PDF</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <AssignedDraftFeedback dutyId={facts.dutyId} />
          <label htmlFor="assigned-duty-summary" className="block text-sm font-medium">Site manager closeout</label>
          <textarea id="assigned-duty-summary" value={summary} onChange={(event) => setSummary(event.target.value)}
            disabled={save.isPending} maxLength={3000} rows={7} aria-describedby="assigned-duty-summary-help"
            className="w-full rounded-lg border bg-background p-3" />
          <p id="assigned-duty-summary-help" className="text-sm text-muted-foreground">
            Summarize what happened, problems resolved and next actions. Leave out client names, phone numbers and payment information.
          </p>
          {report.revision > 0 && !dirty && <p className="text-sm" role="status">Draft saved.</p>}
          {facts.unconfirmed > 0 && <p className="text-sm" role="status">Record attendance for every booking before archiving.</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!dirty || summary.trim().length < 20 || save.isPending} onClick={() => save.mutate('save')}>Save draft</Button>
            <Button type="button" variant="outline" disabled={dirty || report.revision === 0 || facts.unconfirmed > 0 || save.isPending}
              onClick={() => setConfirmArchive(true)}><Archive aria-hidden="true" /> Archive private report</Button>
          </div>
          {confirmArchive && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm">Archive this exact report? It can be downloaded but not edited afterward. This does not send a message or approve leave.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={dirty || save.isPending} onClick={() => save.mutate('archive')}>Confirm archive</Button>
                <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setConfirmArchive(false)}>Keep draft</Button>
              </div>
            </div>
          )}
        </div>
      )}
      {(save.error || exportError) && <p className="text-sm text-destructive" role="alert">{save.error?.message || exportError}</p>}
    </section>
  );
}

export function AssignedDutyReportsScreen({ initialDuty = '' }: { initialDuty?: string }) {
  const profile = useSessionStore((state) => state.profile);
  const [chosen, setChosen] = useState(initialDuty);
  const list = useQuery({ queryKey: ['assigned-duty-reports',profile?.key,profile?.role], enabled: !!profile?.key, queryFn: loadDutyReports, retry: false });
  const selected = (list.data ?? []).find((duty) => duty.duty_id === chosen)?.duty_id ?? '';
  const queryKey = ['assigned-duty-report',profile?.key ?? '',profile?.role ?? '',selected];
  const report = useQuery({ queryKey, enabled: !!selected, queryFn: () => loadReport(selected), retry: false });
  return (
    <div className="mx-auto w-full max-w-3xl p-3 sm:p-6">
      <Link href="/dashboard/site-visits/duties" className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm font-medium">
        <ArrowLeft aria-hidden="true" className="size-4" /> Back to duty schedule
      </Link>
      <header className="rounded-2xl border border-[#20463a] bg-[#112d25] px-4 py-5 text-[#f4fff8] sm:px-7 sm:py-8">
        <p className="mb-3 inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#b4e9c8]"><LockKeyhole aria-hidden="true" className="size-4"/> Private report workspace</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Site Visit closeout reports</h1>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-[#c2d7cf]">
          Write the report for an assigned outing. Management can read the archive. Downloading a report doesn’t send messages or approve leave.
        </p>
      </header>
      {(list.isPending || !profile) && <p className="mt-4 text-sm" role="status">Loading assigned duties…</p>}
      {list.isError && <div className="mt-4"><p role="alert">{list.error.message}</p><Button type="button" onClick={() => void list.refetch()}>Retry</Button></div>}
      {list.data?.length === 0 && <p className="mt-4 text-sm">No submitted duties or archived reports are available.</p>}
      {!!list.data?.length && <label className="my-4 grid min-w-0 gap-2 rounded-xl border bg-card p-3 text-sm font-medium sm:p-4">
        Duty report
        <select className="min-h-11 w-full min-w-0 rounded-lg border bg-background p-2 focus-visible:outline-2 focus-visible:outline-offset-2" value={selected} onChange={(event) => setChosen(event.target.value)}>
          <option value="">Choose a submitted duty or archive</option>
          {list.data.map((duty) => <option key={duty.duty_id} value={duty.duty_id}>{duty.duty_date} · {duty.site} · {duty.state === 'archived' ? 'Archived' : 'Closeout'}</option>)}
        </select>
      </label>}
      {selected && report.isPending && <p role="status">Loading report and verified bookings…</p>}
      {selected && report.isError && <div><p role="alert">{report.error.message}</p><Button type="button" onClick={() => void report.refetch()}>Retry</Button></div>}
      {selected && report.data && <DutyEditor key={`${selected}:${report.data.revision}`} report={report.data} queryKey={queryKey} />}
    </div>
  );
}
