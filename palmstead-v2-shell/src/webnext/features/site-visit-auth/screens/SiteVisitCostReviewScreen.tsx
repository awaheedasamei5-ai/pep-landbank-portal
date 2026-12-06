"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CircleAlert, ClipboardCheck } from 'lucide-react';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getSupabaseClient } from '../../../data/client';
import { authorizationViewerScope, readAuthorizationForms, readAuthorizationVisits } from '../lib/siteVisitAuthReadPlan';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';
import { costTotal, fmtLongDate, weekEndIso } from '../lib/siteVisitAuthLogic';
import styles from './SiteVisitCostReviewScreen.module.css';

type ReviewKind = 'missing' | 'estimateDraft' | 'estimate' | 'upcoming' | 'actual' | 'approval' | 'legacy' | 'orphan' | 'complete';
type ReviewRow = { date: string; visits: SiteVisit[]; form: WeeklyVisitForm | null; kind: ReviewKind };
type UndatedForm = { form: WeeklyVisitForm; bookingDays: { date: string; count: number; hasDatedForm: boolean }[] };

function amount(form: WeeklyVisitForm | null, kind: 'estimate' | 'actual') {
  if (!form) return 0;
  return costTotal(form, kind === 'estimate' ? 'Est' : 'Act');
}

function classify(form: WeeklyVisitForm | null, date: string, today: string, bookings: number): ReviewKind {
  if (!form) return 'missing';
  if (form.status === 'Finalized') return form.actualSubmittedAt ? 'complete' : 'legacy';
  if (bookings === 0) return 'orphan';
  if (form.actualSubmittedAt) return 'approval';
  if (!form.estimateApprovedAt) return amount(form, 'estimate') > 0 ? 'estimate' : 'estimateDraft';
  return date > today ? 'upcoming' : 'actual';
}

const labels: Record<ReviewKind, string> = {
  missing: 'Estimate not started', estimateDraft: 'Estimate to prepare', estimate: 'Estimate awaiting approval', upcoming: 'Approved · visit upcoming',
  actual: 'Actual spending needed', approval: 'Actual awaiting approval',
  legacy: 'Legacy actual unconfirmed', orphan: 'No active booking · inspect', complete: 'Actual approved',
};

function buildRows(forms: WeeklyVisitForm[], visits: SiteVisit[], today: string) {
  const isDated = (date: string | null | undefined): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const active = visits.filter((visit) => !visit.deletedAt && isDated(visit.visitDate));
  const byDate = new Map<string, SiteVisit[]>();
  for (const visit of active) {
    const booked = byDate.get(visit.visitDate);
    if (booked) booked.push(visit);
    else byDate.set(visit.visitDate, [visit]);
  }
  const datedForms = forms.filter((form) => isDated(form.visitDate));
  const formByDate = new Map(datedForms.map((form) => [form.visitDate, form]));
  const undatedForms: UndatedForm[] = forms.filter((form) => !isDated(form.visitDate)).map((form) => {
    const end = isDated(form.weekStart) ? weekEndIso(form.weekStart) : '';
    const bookingDays = [...byDate.entries()].filter(([date]) => date >= form.weekStart && date <= end)
      .map(([date, dayVisits]) => ({ date, count: dayVisits.length, hasDatedForm: formByDate.has(date) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { form, bookingDays };
  }).sort((a, b) => b.form.weekStart.localeCompare(a.form.weekStart));
  const dates = new Set([...byDate.keys(), ...datedForms.filter((form) => form.status === 'Finalized' || amount(form, 'estimate') > 0 || amount(form, 'actual') > 0).map((form) => form.visitDate)]);
  const rows = [...dates].map((date): ReviewRow => {
    const form = formByDate.get(date) ?? null;
    const dayVisits = byDate.get(date) ?? [];
    return { date, form, visits: dayVisits, kind: classify(form, date, today, dayVisits.length) };
  }).sort((a, b) => b.date.localeCompare(a.date));
  const emptyHistoricalCount = datedForms.filter((form) => !byDate.has(form.visitDate) && form.status === 'Open' && amount(form, 'estimate') === 0 && amount(form, 'actual') === 0).length;
  return { rows, undatedForms, emptyHistoricalCount };
}

export function SiteVisitCostReviewScreen() {
  const profile = useSessionStore((state) => state.profile);
  const demoMode = useSessionStore((state) => state.demoMode);
  const [filter, setFilter] = useState<'action' | 'all' | 'exceptions'>('action');
  const [page, setPage] = useState(0);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['siteVisitCostReview', ...authorizationViewerScope(profile, demoMode)],
    enabled: profile?.role === 'manager',
    queryFn: async () => {
      const client = getSupabaseClient();
      if (!client) throw new Error('Sign in again to review visit costs.');
      const [forms, visits] = await Promise.all([readAuthorizationForms(client), readAuthorizationVisits(client)]);
      return { forms, visits };
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const { rows, undatedForms, emptyHistoricalCount } = useMemo(() => buildRows(data?.forms ?? [], data?.visits ?? [], today), [data, today]);
  const legacyFinalizedCount = undatedForms.filter(({ form }) => form.status === 'Finalized' && !form.actualSubmittedAt).length;
  const needsAction = rows.filter((row) => row.kind === 'missing' || row.kind === 'estimateDraft' || row.kind === 'estimate' || row.kind === 'actual' || row.kind === 'approval' || row.kind === 'legacy' || row.kind === 'orphan');
  const visible = filter === 'all' ? rows : filter === 'exceptions' ? rows.filter((row) => row.kind === 'legacy' || row.kind === 'orphan') : needsAction;

  const pageSize = 50;
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const pageRows = visible.slice(start, start + pageSize);

  return <main className={styles.wrap}>
    <Link href="/dashboard/site-visit-authorization" className={styles.back}><ArrowLeft size={16} /> Authorization calendar</Link>
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>Management · Site visits</p><h1>Cost review</h1><p>Review estimates before visits and actual spending afterward. Open a date to make a decision.</p></div>
      <ClipboardCheck size={30} aria-hidden="true" />
    </div>
    {profile?.role !== 'manager' ? <section className={styles.notice}>This review queue is available to Management. Staff can prepare costs in the authorization calendar.</section> : <>
      {isLoading && <p role="status">Loading visit costs…</p>}
      {error && <section role="alert" className={styles.notice}>Could not load the review queue. <button type="button" onClick={() => void refetch()}>Try again</button></section>}
      {data && !error && <>
        <div className={styles.metrics}>
          <div><strong>{needsAction.length}</strong><span>Dated records needing action</span></div>
          <div><strong>{rows.filter((row) => row.kind === 'approval').length}</strong><span>Actuals awaiting approval</span></div>
          <div><strong>{undatedForms.length}</strong><span>Undated forms to reconcile</span></div>
        </div>
        {legacyFinalizedCount > 0 && <div className={styles.warning}><CircleAlert size={18} /><span>{legacyFinalizedCount} older finalized form{legacyFinalizedCount === 1 ? '' : 's'} have no visit date or submitted actual spending. Their weekly estimates cannot be assigned to a day or client without evidence, and are not treated as approved actual costs.</span></div>}
        <div className={styles.filters} aria-label="Review filters">
          {([['action', 'Needs action'], ['all', 'All relevant dates'], ['exceptions', 'Exceptions']] as const).map(([value, label]) =>
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}>{label}</button>)}
        </div>
        <div className={styles.list}>
          {undatedForms.length > 0 && <section className={styles.undated} aria-label="Undated weekly forms">
            <h2>Undated weekly forms</h2><p>These records cover a week, not a confirmed visit day. Inspect the bookings below and create or review each day&apos;s authorization separately. Do not copy a weekly amount into one day without supporting receipts.</p>
            {undatedForms.map(({ form, bookingDays }) => <div key={form.id} className={styles.undatedRow}>
              <div className={styles.undatedHead}><strong>Week of {form.weekStart}</strong><span className={styles.status}>{form.status === 'Finalized' ? 'Legacy finalized · actual unconfirmed' : 'Open weekly record · no day assigned'}</span></div>
              <span>Weekly estimate GHS {amount(form, 'estimate').toLocaleString('en-GH')} · Actual {form.actualSubmittedAt ? 'submitted' : 'not submitted'} · Reference {form.id.slice(0, 8)}</span>
              <div className={styles.bookedDays}>{bookingDays.length > 0 ? bookingDays.map((day) =>
                <Link key={day.date} href={`/dashboard/site-visit-authorization?date=${day.date}&section=costs`}>
                  {fmtLongDate(day.date)} · {day.count} booking{day.count === 1 ? '' : 's'} · {day.hasDatedForm ? 'dated form exists' : 'dated form not started'} <ArrowUpRight size={13} aria-hidden="true" />
                </Link>) : <span>No active bookings in this week.</span>}</div>
              <Link href={`/dashboard/site-visit-authorization/review/${form.id}`} className={styles.evidenceLink}>
                Review source evidence <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </div>)}
          </section>}
          {pageRows.map((row) => <Link key={row.date} className={styles.row} href={`/dashboard/site-visit-authorization?date=${row.date}&section=costs`}>
            <div className={styles.rowMain}><strong>{fmtLongDate(row.date)}</strong><span>{row.visits.length} active booking{row.visits.length === 1 ? '' : 's'} · {row.form?.siteManagerName || 'Site manager not recorded'}</span></div>
            <div className={styles.money}><span>Estimate GHS {amount(row.form, 'estimate').toLocaleString('en-GH')}</span><span>Actual {row.kind === 'complete' || row.kind === 'approval' ? `GHS ${amount(row.form, 'actual').toLocaleString('en-GH')}` : 'not approved'}</span></div>
            <span className={`${styles.status} ${row.kind === 'legacy' || row.kind === 'orphan' ? styles.legacy : ''}`}>{labels[row.kind]}</span><ArrowUpRight size={17} aria-hidden="true" />
          </Link>)}
          {visible.length === 0 && undatedForms.length === 0 && <p className={styles.empty}>No dates match this filter.</p>}
        </div>
        {lastPage > 0 && <nav className={styles.pageControls} aria-label="Cost review pages">
          <button type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 0}>Previous</button>
          <span aria-live="polite">{start + 1}–{start + pageRows.length} of {visible.length} dates</span>
          <button type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === lastPage}>Next</button>
        </nav>}
        {emptyHistoricalCount > 0 && <p className={styles.footnote}>{emptyHistoricalCount} empty historical forms without active bookings are excluded from this working list. No records were deleted.</p>}
      </>}
    </>}
  </main>;
}
